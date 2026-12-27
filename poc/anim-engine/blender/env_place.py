"""새 배경을 배치표(JSON)만으로 만든다. 세계관이 가져오는 배경(universe.backgrounds.own)용이며 공통 등록부(env/registry.json)는 건드리지 않는다.
실행: python env_place.py <assets 폴더> <원본 에셋 폴더> <배치표.json>
배치표: {"key", "id", "name", "version", "sky", "walk": [x0,x1,z0,z1], "azimuth", "maxDistance", "slots", "doors", "paths",
  "ground": {"size", "color"}, "trail": [{"points": [[x,z]…], "r", "color", "round": [[x,z,반지름]…]}], "clouds": [[x,y,z]…],
  "props": [{"key", "id", "name", "src", "h", "ramp": ["#어두운 색", …, "#밝은 색"] | "colors", "rough", "soft"}] 이 세계관만의 들 수 있는 소품,
  "items": [{"src": "폴더/이름", "at": [x,z] 또는 [[x,z]…], "h": 높이(m) | "w": 너비(m), "yaw", "y", "colors": {"#원본": "#새 색"}, "rough", "soft": 1, "plain": true, "solid": false}]}
plain 은 구운 빛을 쓰지 않는 것(나무·꽃·작은 물건). 낮은 것은 자동으로 plain 이다.
출력: env/own/<key>-<version>/ 의 all.glb(가림 검사용 전체) room.glb(빛을 굽는 것) bits.glb(나머지) entry.json(세계관 자료의 backgrounds.own 항목) props.json(props.own 항목)"""
import json
import math
import os
import struct
import sys
import tempfile

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_env as base  # noqa: E402

sys.modules.setdefault("build_env", base)
import env_more as more  # noqa: E402
import kit  # noqa: E402
import bmesh  # noqa: E402  (bpy 를 불러온 뒤)

OUT, SRC, SHEET = os.path.abspath(sys.argv[1]), os.path.abspath(sys.argv[2]), json.load(open(sys.argv[3]))
KEY, VER = SHEET["key"], SHEET["version"]
TMP = tempfile.mkdtemp()


def clean(path):
    """장면에 쓰이지 않는 부모 노드가 자식을 겹쳐 가진 GLB(three.js 로 묶은 파일에 흔하다)를 Blender 가 읽게 고친 사본"""
    b = open(path, "rb").read()
    n = struct.unpack("<I", b[12:16])[0]
    j = json.loads(b[20:20 + n])
    live, todo = set(), list(j["scenes"][j.get("scene", 0)]["nodes"])
    while todo:
        i = todo.pop()
        live.add(i)
        todo += j["nodes"][i].get("children", [])
    dead = [i for i, o in enumerate(j["nodes"]) if i not in live and o.get("children")]
    if not dead:
        return path
    for i in dead:
        j["nodes"][i].pop("children")
    t = json.dumps(j).encode()
    t += b" " * (-len(t) % 4)
    rest = b[20 + n:]
    out = os.path.join(TMP, os.path.basename(path))
    open(out, "wb").write(b[:8] + struct.pack("<III", 20 + len(t) + len(rest), len(t), 0x4E4F534A) + t + rest)
    return out


FILES = {}


def file(name, soft):
    if (name, soft) not in FILES:
        p = clean(os.path.join(SRC, name + ".glb"))
        kit.read(p)
        FILES[name, soft] = kit.soft(p, soft) if soft else p
    return FILES[name, soft]


def spots(it):
    at = it["at"]
    return at if isinstance(at[0], list) else [at]


def put(m, it, occ=None):
    p = file(it["src"], it.get("soft"))
    lo, hi = kit.size(p)
    ext = [float(hi[0] - lo[0]), float(hi[2] - lo[2]), float(hi[1] - lo[1])]
    for i, (x, z, *more_) in enumerate(spots(it)):  # [x, z, 크기 배율, 방향]
        k = more_[0] if more_ else 1
        yaw = more_[1] if len(more_) > 1 else it.get("yaw", 0) + (i * 137 if len(spots(it)) > 1 else 0)
        s = (it["h"] / ext[1] if "h" in it else it["w"] / ext[0]) * k
        c = {**it.get("colors", {}), **(it["mix"][i % len(it["mix"])] if it.get("mix") else {})}
        kit.add(m, p, (x, it.get("y", 0), z), yaw, s, colors=c, rough=it.get("rough", 0.8), smooth=it.get("smooth", 38))
        if occ is not None and ext[1] * s > 0.55 and it.get("solid", True):
            r, a = [ext[0] * s / 2, ext[2] * s / 2], math.radians(yaw)
            w, d = abs(r[0] * math.cos(a)) + abs(r[1] * math.sin(a)), abs(r[0] * math.sin(a)) + abs(r[1] * math.cos(a))
            occ.append([[round(x - w, 2), 0.0, round(z - d, 2)], [round(x + w, 2), round(ext[1] * s, 2), round(z + d, 2)]])


def ground(m):
    g = SHEET["ground"]
    m.box((g["size"], 0.1, g["size"]), (0, -0.056, 0), g["color"], 0.0, 0.95)
    for t in SHEET.get("trail", []):
        ribbon(m, t["points"], t["r"], t["color"], t.get("round", []))


def ribbon(m, pts, r, color, rounds):
    """길과 둥근 마당을 한 장의 면으로. 원판을 겹쳐 깔면 서로 가려 구운 빛이 까맣게 된다"""
    step, blobs = 0.12, [(x, z, k) for x, z, k in rounds]
    for a, b in zip(pts, pts[1:]):
        n = max(1, round(math.dist(a, b) / 0.2))
        blobs += [(a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n, r) for i in range(n + 1)]
    wob = lambda x, z: 1 + 0.07 * math.sin(x * 2.3 + z * 1.1) + 0.05 * math.sin(z * 3.7 - x * 1.9)
    f = lambda x, z: max(k * wob(x, z) - math.dist((x, z), (a, b)) for a, b, k in blobs)
    x0, x1, z0, z1 = min(b[0] - b[2] for b in blobs) - 0.3, max(b[0] + b[2] for b in blobs) + 0.3, min(b[1] - b[2] for b in blobs) - 0.3, max(b[1] + b[2] for b in blobs) + 0.3
    nx, nz = math.ceil((x1 - x0) / step), math.ceil((z1 - z0) / step)
    val = [[f(x0 + i * step, z0 + j * step) for j in range(nz + 1)] for i in range(nx + 1)]
    bm, made = bmesh.new(), {}

    def vert(x, z):
        key = (round(x, 4), round(z, 4))
        if key not in made:
            made[key] = bm.verts.new((x, -z, 0.0))
        return made[key]

    for i in range(nx):
        for j in range(nz):  # 칸마다 안쪽만 잘라 낸다
            c = [(i, j), (i, j + 1), (i + 1, j + 1), (i + 1, j)]
            poly = []
            for p, q in zip(c, c[1:] + c[:1]):
                a, b = val[p[0]][p[1]], val[q[0]][q[1]]
                if a > 0:
                    poly.append(vert(x0 + p[0] * step, z0 + p[1] * step))
                if (a > 0) != (b > 0):
                    t = a / (a - b)
                    poly.append(vert(x0 + (p[0] + (q[0] - p[0]) * t) * step, z0 + (p[1] + (q[1] - p[1]) * t) * step))
            poly = list(dict.fromkeys(poly))
            if len(poly) > 2:
                try:
                    bm.faces.new(poly)
                except ValueError:
                    pass
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if sum(g.normal.z for g in bm.faces) < 0:
        bmesh.ops.reverse_faces(bm, faces=bm.faces)
    m._add(bm, m.mat(color, 0.95), (0, 0.006, 0), (0, 0, 0), 40)


def ramp(path, colors):
    """원본 색을 어두운 것부터 차례로 새 색들에 나눠 잇는다"""
    lum = lambda c: sum(int(c[i:i + 2], 16) * k for i, k in ((1, .3), (3, .59), (5, .11)))
    own = sorted((c for c, *_ in kit.read(path)), key=lum)
    return {c: colors[min(len(colors) - 1, i * len(colors) // len(own))] for i, c in enumerate(own)}


def prop(d, p):
    path = file(p["src"], p.get("soft"))
    lo, hi = kit.size(path)
    m = base.Model(p["key"])
    kit._cache.clear()
    FILES.clear()
    path = file(p["src"], p.get("soft"))
    kit.add(m, path, (0, 0, 0), p.get("yaw", 0), p["h"] / float(hi[2] - lo[2]), colors=ramp(path, p["ramp"]) if p.get("ramp") else p.get("colors"), rough=p.get("rough", 0.5), smooth=p.get("smooth", 38))
    i = m.export(os.path.join(OUT, d, p["key"] + ".glb"), f"P_{p['key']}")
    a, b = i["min"], i["max"]
    size = [round(b[k] - a[k], 4) for k in range(3)]
    return dict(id=p["id"], version=VER, name=p["name"], category="세계관 소품", role="use", glb=f"{d}/{p['key']}.glb", root=f"P_{p['key']}", size=size, bounds=[a, b], pivot="floor-center", materials=i["materials"], collision=[[a, b]],
                grip=[0, round(size[1] / 2, 3), 0], use=[0, round(size[1] * 0.6, 3), 0], openable=None, movable=True, nodes=[], nodePivots={}, triangles=i["triangles"], bytes=i["bytes"], source=p["src"], **({"oneHand": True} if size[0] <= 0.34 and size[1] <= 0.45 else {}))


def main():
    d = f"env/own/{KEY}-{VER}"
    if os.path.exists(os.path.join(OUT, d, "entry.json")) and "--again" not in sys.argv:
        raise SystemExit(f"이미 있는 버전입니다: {d}")
    small = lambda it: it.get("plain", it.get("h", it.get("w", 0)) < 0.5)
    occ, info = [], {}
    for part in ("room", "bits", "all"):
        m = base.Model(f"{KEY}_{part}")
        kit._cache.clear()
        FILES.clear()
        if part != "bits":
            ground(m)
        for it in SHEET["items"]:
            if part == "all" or small(it) == (part == "bits"):
                put(m, it, occ if part == "all" else None)
        if part != "room":
            more.clouds(m, SHEET.get("clouds", []))
        info[part] = m.export(os.path.join(OUT, d, f"{part}.glb"), f"BG_{KEY}")
    e = dict(id=SHEET["id"], version=VER, name=SHEET["name"], glb=f"{d}/all.glb", root=f"BG_{KEY}", sky=SHEET.get("sky", "#bfe4fb"), ambient=base.AMB, sun=base.SUN, walk=SHEET["walk"], walls=[],
             camera=dict(azimuth=SHEET.get("azimuth", [-70, 70]), elevation=[2, 32], maxDistance=SHEET.get("maxDistance", 14)), doors=SHEET.get("doors", {}), paths=SHEET.get("paths", {}), slots=SHEET.get("slots", {}),
             placements=SHEET.get("placements", []), triangles=info["all"]["triangles"], bytes=info["all"]["bytes"], occluders=occ, outdoor=True, areas=[], gates={}, lights=[],
             studio=dict(dir=f"{d}/light", parts=["room"], props=[]),
             rich=dict(version=VER, glb=f"{d}/room.glb", plain=[f"{d}/bits.glb"], triangles=info["room"]["triangles"] + info["bits"]["triangles"], bytes=info["room"]["bytes"] + info["bits"]["bytes"], studio=dict(dir=f"{d}/light", parts=["room"], props=[])))
    json.dump(e, open(os.path.join(OUT, d, "entry.json"), "w"), ensure_ascii=False, indent=1)
    if SHEET.get("props"):
        json.dump({p["key"]: prop(d, p) for p in SHEET["props"]}, open(os.path.join(OUT, d, "props.json"), "w"), ensure_ascii=False, indent=1)
    print("BG", KEY, VER, "삼각형", {k: v["triangles"] for k, v in info.items()}, "가림", len(occ))


if __name__ == "__main__":
    main()
