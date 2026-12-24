"""MASTER 1.1.0 이 1.0.0 의 외형을 보존하는지 검사 + 구비 눈 방향 회귀 검사.

python master_regress.py <out.json>
"""
import json
import math
import os
import sys

import bpy

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OLD, NEW = os.path.join(ROOT, "assets"), os.path.join(ROOT, "assets", "masters-1.1.0-rc1")


def load(base, key):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=os.path.join(base, key, f"{key}_master.glb"))
    out = {}
    for ob in bpy.data.objects:
        if ob.type != "MESH":
            continue
        keys = ob.data.shape_keys.key_blocks if ob.data.shape_keys else []
        out[ob.name] = {
            "verts": [tuple(ob.matrix_world @ v.co) for v in ob.data.vertices],
            "color": [round(c, 5) for c in ob.data.materials[0].node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value],
            "morphs": {k.name: [tuple(ob.matrix_world @ d.co) for d in k.data] for k in list(keys)[1:]},
        }
    return out


def centroid(v):
    return [sum(p[i] for p in v) / len(v) for i in range(3)]


def eye_axes(verts):
    """눈 두 개의 장축 기울기(도, 수직 기준). + = 위쪽이 화면 오른쪽."""
    out = []
    for side in (-1, 1):
        pts = [(p[0], p[2]) for p in verts if p[0] * side > 0]
        cx, cz = sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts)
        xx = sum((p[0] - cx) ** 2 for p in pts)
        zz = sum((p[1] - cz) ** 2 for p in pts)
        xz = sum((p[0] - cx) * (p[1] - cz) for p in pts)
        a = 0.5 * math.atan2(2 * xz, xx - zz)  # 장축(가로 기준)
        deg = math.degrees(a)
        out.append(round(90 - deg if deg > 0 else -90 - deg, 1))
    return out  # [화면 왼쪽 눈, 오른쪽 눈]


result = {"ok": True, "characters": {}}
for key in ("noob", "gubby"):
    a, b = load(OLD, key), load(NEW, key)
    diff, color_diff, old_morph, drift = 0.0, 0, 0.0, 0.0
    assert set(a) == set(b), "mesh set differs"
    for name, m in a.items():
        n = b[name]
        assert len(m["verts"]) == len(n["verts"]), name
        diff = max(diff, max(math.dist(p, q) for p, q in zip(m["verts"], n["verts"])))
        color_diff += m["color"] != n["color"]
        for mk, v in m["morphs"].items():  # 기존 표정 4종도 그대로여야 한다
            old_morph = max(old_morph, max(math.dist(p, q) for p, q in zip(v, n["morphs"][mk])))
        base = centroid(n["verts"])
        for v in n["morphs"].values():
            drift = max(drift, math.dist(centroid(v), base))
    eyes = eye_axes(next(m["verts"] for n, m in b.items() if n.endswith("_m_eyes")))
    row = {"meshes": len(a), "maxVertexDiffM": round(diff, 6), "colorChanged": color_diff,
           "maxExistingMorphDiffM": round(old_morph, 6), "maxFaceCentroidShiftM": round(drift, 4),
           "expressions": 1 + len(next(m["morphs"] for n, m in b.items() if n.endswith("_m_eyes"))), "defaultEyeTiltDeg": eyes}
    row["ok"] = diff < 1e-5 and not color_diff and old_morph < 1e-5 and drift < 0.08 and row["expressions"] == 15
    if key == "gubby":  # 원본: 위쪽이 바깥으로 벌어짐 "\ /" → 왼쪽 눈 -, 오른쪽 눈 +
        row["ok"] = row["ok"] and eyes[0] < -10 and eyes[1] > 10
    result["ok"] &= row["ok"]
    result["characters"][key] = row
json.dump(result, open(sys.argv[-1], "w"), indent=1)
print("REGRESS", json.dumps(result))
