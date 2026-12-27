"""전 프레임 품질 검사 (렌더 없이 Blender 기하로 계산).

python validate.py <baked.json> <out.json>
  - 크기 유지: 모든 관절·메시의 월드 스케일, 메시 정점 수
  - 접지: 캐릭터 최저점(지면 관통 / 의도하지 않은 부양)
  - 순간이동: 프레임 간 몸통 이동량, 관절 회전 변화량
  - 캐릭터 간 관통: 메시 교차와 최대 침투 깊이
  - 화면 이탈: 캐릭터 정점 중 화면 안에 있는 비율
"""
import json
import math
import os
import sys

import bpy
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Vector
from mathutils.bvhtree import BVHTree

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import render  # noqa: E402

baked_path, out_path = sys.argv[-2], sys.argv[-1]
with open(baked_path) as fh:
    baked = json.load(fh)
stage = render.Stage(baked)
meta = baked["scene"]["meta"]
render.configure("cycles", 1, meta["width"], meta["height"])
sc = bpy.context.scene


def mesh_data(ob):
    m = ob.matrix_world
    verts = [m @ v.co for v in ob.data.vertices]
    polys = [tuple(p.vertices) for p in ob.data.polygons]
    lo = Vector(map(min, zip(*verts)))
    hi = Vector(map(max, zip(*verts)))
    return verts, polys, lo, hi


def inside(tree, p):
    """광선 교차 횟수 패리티로 내부 판정."""
    votes = 0
    for d in (Vector((0.57, 0.62, 0.54)), Vector((-0.71, 0.11, 0.69)), Vector((0.13, -0.93, -0.34))):
        o, hits = p, 0
        while True:
            loc, _, _, _ = tree.ray_cast(o, d)
            if loc is None:
                break
            hits += 1
            o = loc + d * 1e-5
        votes += hits % 2
    return votes >= 2


def penetration(a, b):
    """두 캐릭터(파트 목록) 사이 최대 침투 깊이(m)."""
    depth = 0.0
    for va, pa, lo_a, hi_a, ta in a:
        for vb, pb, lo_b, hi_b, tb in b:
            if any(lo_a[i] > hi_b[i] or lo_b[i] > hi_a[i] for i in range(3)):
                continue
            for verts, lo, hi, tree in ((va, lo_b, hi_b, tb), (vb, lo_a, hi_a, ta)):
                for p in verts[::3]:
                    if all(lo[i] <= p[i] <= hi[i] for i in range(3)) and inside(tree, p):
                        near = tree.find_nearest(p)
                        depth = max(depth, near[3])
    return depth


ids = list(stage.actors)
base_counts = {a: [len(stage.actors[a]["objects"][p["name"]].data.vertices) for p in stage.actors[a]["master"]["parts"]]
               for a in ids}
rep = {a: {"minZ": math.inf, "maxGroundedGap": 0.0, "maxBodyStep": 0.0, "maxJointDegPerFrame": 0.0,
           "minOnScreenRatio": 1.0, "offScreenFrames": []} for a in ids}
scale_dev, pen_max, pen_frames, count_ok = 0.0, 0.0, [], True
prev, last_body = None, {}
for f, frame in enumerate(baked["frames"]):
    stage.apply(frame)
    bpy.context.view_layer.update()
    chars = {}
    for a in ids:
        objs, master = stage.actors[a]["objects"], stage.actors[a]["master"]
        for name, ob in objs.items():
            s = ob.matrix_world.to_scale()
            scale_dev = max(scale_dev, max(abs(c - 1) for c in s))
        parts = []
        for i, part in enumerate(master["parts"]):
            ob = objs[part["name"]]
            count_ok &= len(ob.data.vertices) == base_counts[a][i]
            if part["morphs"]:
                continue  # 눈·입은 열린 면이라 내부 판정 대상이 아니다
            verts, polys, lo, hi = mesh_data(ob)
            # glTF 는 날 선 모서리에서 정점을 분리하므로, 닫힌 면이 되도록 용접한 뒤 트리를 만든다
            index, weld, remap = {}, [], []
            for v in verts:
                key = (round(v.x, 5), round(v.y, 5), round(v.z, 5))
                if key not in index:
                    index[key] = len(weld)
                    weld.append(v)
                remap.append(index[key])
            polys = [tuple(remap[i] for i in p) for p in polys]
            parts.append((weld, polys, lo, hi, BVHTree.FromPolygons(weld, polys)))
        chars[a] = parts
        low = min(p[2].z for p in parts)
        r = rep[a]
        r["minZ"] = min(r["minZ"], low)
        if frame["actors"][a]["lift"] < 1e-4:
            r["maxGroundedGap"] = max(r["maxGroundedGap"], low)
        on = total = 0
        for verts, *_ in parts:
            for v in verts[::12]:
                c = world_to_camera_view(sc, stage.camera, v)
                total += 1
                on += 0 <= c.x <= 1 and 0 <= c.y <= 1 and c.z > 0
        ratio = on / total
        r["minOnScreenRatio"] = min(r["minOnScreenRatio"], ratio)
        if ratio < 0.97:
            r["offScreenFrames"].append(f)
        body = objs[f"{master['prefix']}_j_body"].matrix_world.translation.copy()
        if a in last_body:
            r["maxBodyStep"] = max(r["maxBodyStep"], (body - last_body[a]).length)
        last_body[a] = body
        if prev:
            now, was = frame["actors"][a]["nodes"], prev["actors"][a]["nodes"]
            for j in master["joints"]:
                dot = abs(sum(x * y for x, y in zip(now[j["name"]]["q"], was[j["name"]]["q"])))
                r["maxJointDegPerFrame"] = max(r["maxJointDegPerFrame"], math.degrees(2 * math.acos(min(dot, 1))))
    for i, a in enumerate(ids):
        for b in ids[i + 1:]:
            d = penetration(chars[a], chars[b])
            pen_max = max(pen_max, d)
            if d > 0.02:
                pen_frames.append([f, round(d, 3)])
    prev = frame

for r in rep.values():
    for k, v in r.items():
        if isinstance(v, float):
            r[k] = round(v, 4)
result = {
    "scene": meta["id"], "frames": len(baked["frames"]),
    "maxScaleDeviation": round(scale_dev, 6), "vertexCountStable": bool(count_ok),
    "maxPenetrationM": round(pen_max, 4), "penetrationFramesOver2cm": pen_frames, "actors": rep,
}
with open(out_path, "w") as fh:
    json.dump(result, fh, indent=1)


def span(xs):
    out = []
    for x in xs:
        if out and x == out[-1][1] + 1:
            out[-1][1] = x
        else:
            out.append([x, x])
    return out


brief = dict(result, penetrationFramesOver2cm=span([f for f, _ in pen_frames]),
             actors={a: dict(r, offScreenFrames=span(r["offScreenFrames"])) for a, r in rep.items()})
print("VALID " + json.dumps(brief), file=sys.stderr)
