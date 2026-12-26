"""가지와 잎이 있는 나무. 가지 구조·잎 자리는 ez-tree(MIT) 로 만든 자료(trees.json)를 쓰고, 잎은 투명 그림 대신 얇은 잎 모양 면으로 심는다.
같은 나무는 메시를 함께 쓴다(인스턴싱). 잎 법선은 수관 바깥을 향하게 해 덩어리 음영이 부드럽고, 안쪽 잎은 정점 색으로 어둡게 한다."""
import json
import math
import struct

import numpy as np

LEAF = ("#4f9d5b", "#5aa865", "#63b06a")
BARK = "#8a5a3b"


def _linear(h):
    c = [int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    return [v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c]


def _smooth(verts, faces):
    n = np.zeros_like(verts)
    f = np.asarray(faces)
    k = np.cross(verts[f[:, 1]] - verts[f[:, 0]], verts[f[:, 2]] - verts[f[:, 0]])
    for i in range(3):
        np.add.at(n, f[:, i], k)
    return n / np.maximum(np.linalg.norm(n, axis=1), 1e-9)[:, None]


def _mesh(name, verts, faces, mat, normals=None, tone=None):
    verts = np.asarray(verts, "float64")
    t = np.ones((len(verts), 3)) if tone is None else (np.repeat(tone.reshape(-1, 1), 3, 1) if tone.ndim == 1 else tone)
    return dict(name=name, mat=mat, v=verts, f=np.asarray(faces), n=_smooth(verts, faces) if normals is None else normals, c=np.clip(t, 0, 1.4))


def _branches(verts, idx, keep):
    """가지에서 굵은 것만 남긴다(잎 속에 묻히는 잔가지는 빼서 가볍게)"""
    f = np.array(idx).reshape(-1, 3)
    parent = np.arange(len(verts))

    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a
    for a, b, c in f:
        for q in (b, c):
            ra, rb = find(a), find(q)
            if ra != rb:
                parent[rb] = ra
    root = np.array([find(i) for i in range(len(verts))])
    out = []
    for r in np.unique(root):
        at = np.where(root == r)[0]
        out.append((np.linalg.norm(np.ptp(verts[at], axis=0)), r))
    out.sort(reverse=True)
    ok = {r for _, r in out[:keep]}
    f = f[[root[a] in ok for a in f[:, 0]]]
    used = np.unique(f)
    at = np.full(len(verts), -1)
    at[used] = np.arange(len(used))
    return verts[used], at[f].tolist()


def species(name, src, box, trunk_top, leaf=0.12, count=6000, seed=1, keep=24, girth=1.0, dome=0.42, round_=0.7):
    """한 그루의 메시 묶음(높이 1 단위의 s=1 크기). box: 수관 [반지름, 아래, 위]"""
    rng = np.random.default_rng(seed)
    v = np.array(src["verts"], "float64").reshape(-1, 3)
    cards = np.array(src["leaves"], "float64").reshape(-1, 4, 3)
    mid = cards.mean(1)
    lo, hi = np.percentile(mid, 1, axis=0), np.percentile(mid, 99, axis=0)
    r, y0, y1 = box
    half = max(hi[0] - lo[0], hi[2] - lo[2]) / 2
    cx, cz = (lo[0] + hi[0]) / 2 * 0.5, (lo[2] + hi[2]) / 2 * 0.5
    ky, kr = (y1 - y0) / (hi[1] - lo[1]), r / half

    def warp(p):
        q = np.array(p, "float64")
        up = np.where(q[:, 1] > lo[1], y0 + (q[:, 1] - lo[1]) * ky, q[:, 1] / lo[1] * y0)
        w = np.clip(q[:, 1] / lo[1], 0, 1) if lo[1] > 0 else np.ones(len(q))
        return np.stack([(q[:, 0] - cx * w) * kr, up, (q[:, 2] - cz * w) * kr], 1)
    bv, bf = _branches(v, src["idx"], keep)
    bw = warp(bv)
    axis = np.exp(-((bw[:, 1] - 0.02) / 0.10) ** 2) * 0.55                          # 뿌리 쪽은 조금 퍼진다
    stem = np.hypot(bw[:, 0], bw[:, 2]) < 0.2
    bw[stem, 0] *= (girth * (1 + axis))[stem] if not np.isscalar(girth) else girth * (1 + axis[stem])
    bw[stem, 2] *= girth * (1 + axis[stem])
    low = np.clip((bw[:, 1] - y0) / max(0.01, (y1 - y0)), 0, 1)
    meshes = [_mesh(f"T_{name}_trunk", bw, bf, (BARK, 86), tone=1 - 0.45 * low)]
    # 잎: 카드 한 장(잔가지)마다 여러 장. 수관 표면 가까운 곳에 더 많이
    c0 = warp(mid)
    centre = np.array([c0[:, 0].mean(), y0 + (y1 - y0) * 0.42, c0[:, 2].mean()])
    span = np.array([r, (y1 - y0) / 2, r])
    # 수관을 둥글게: 방향마다 가장 먼 잔가지가 타원 껍질에 가깝게 오도록 절반쯤 민다
    q = (c0 - centre) / span
    far = np.linalg.norm(q, axis=1)
    way = q / np.maximum(far, 1e-6)[:, None]
    top = np.array([np.percentile(far[way @ w > 0.86], 95) if (way @ w > 0.86).sum() > 6 else 1 for w in way])
    c0 = centre + way * (far * (1 + round_ * (1 / np.maximum(top, 0.35) - 1)))[:, None] * span
    n = count
    at = c0[rng.integers(0, len(c0), n)] + rng.normal(0, 0.075, (n, 3)) * np.array([r, (y1 - y0) / 2, r]) * 1.35
    # 무리에서 떨어져 공중에 뜬 잎은 가장 가까운 무리 속으로 옮긴다
    gap = np.concatenate([np.partition(((at[i:i + 500, None] - at[None]) ** 2).sum(2), 6, axis=1)[:, 6] for i in range(0, n, 500)]) ** 0.5
    lone = gap > max(np.median(gap) * 2.2, leaf * 0.9)
    if lone.any():
        full = at[~lone]
        at[lone] = full[np.argmin(((at[lone][:, None] - full[None]) ** 2).sum(2), 1)] + rng.normal(0, leaf * 0.3, (int(lone.sum()), 3))
    d = (at - centre) / np.array([r, (y1 - y0) / 2, r])
    deep = np.linalg.norm(d, axis=1)
    out = d / np.maximum(deep, 1e-6)[:, None]
    # 잎이 뭉친 덩어리: 가까운 잔가지 묶음 중심을 향한 법선을 섞는다
    k = 26
    hub = c0[rng.choice(len(c0), k, replace=False)]
    for _ in range(4):
        near = np.argmin(((at[:, None] - hub[None]) ** 2).sum(2), 1)
        hub = np.array([at[near == i].mean(0) if (near == i).any() else hub[i] for i in range(k)])
    puff = at - hub[near]
    puff /= np.maximum(np.linalg.norm(puff, axis=1), 1e-6)[:, None]
    nor = out * 0.62 + puff * 0.6 + np.array([0, 0.18, 0])
    nor /= np.linalg.norm(nor, axis=1)[:, None]
    hang = rng.normal(0, 1, (n, 3))
    tip = out * 0.55 + hang * 0.42 + np.array([0, -0.38, 0])                        # 잎 끝은 바깥·아래로
    tip -= (tip * nor).sum(1)[:, None] * nor * 0.55
    tip /= np.linalg.norm(tip, axis=1)[:, None]
    side = np.cross(tip, nor + rng.normal(0, 0.28, (n, 3)))
    side /= np.linalg.norm(side, axis=1)[:, None]
    face = np.cross(side, tip)
    L = leaf * rng.uniform(0.72, 1.25, n)[:, None]
    W = L * rng.uniform(0.27, 0.36, n)[:, None]
    p0, p1, p2, p3 = at, at + tip * L * 0.46 + side * W + face * L * 0.07, at + tip * L, at + tip * L * 0.46 - side * W + face * L * 0.07
    bright = np.clip(0.30 + 0.78 * np.clip(deep, 0, 1.15) ** 1.5, 0.3, 1.15) * (0.86 + 0.2 * np.clip(d[:, 1], -1, 1)) * rng.uniform(0.84, 1.14, n)
    warm = rng.uniform(-1, 1, n)
    pick = rng.integers(0, 3, n)
    for i, color in enumerate(LEAF):
        s = np.where(pick == i)[0]
        verts = np.stack([p0[s], p1[s], p2[s], p3[s]], 1).reshape(-1, 3)
        q = np.arange(len(s))[:, None] * 4
        front = np.concatenate([q + [0, 1, 2], q + [0, 2, 3]])
        faces = np.concatenate([front, ]).tolist()
        # 뒷면은 같은 법선의 정점을 한 벌 더 써서 어두워지지 않게 한다
        back = (front[:, ::-1] + len(verts)).tolist()
        tone = np.stack([bright[s] * (1 + 0.10 * warm[s]), bright[s], bright[s] * (1 - 0.14 * warm[s])], 1)
        tone = np.repeat(tone, 4, 0) * np.tile([0.82, 1.0, 1.1, 1.0], len(s))[:, None]
        normals = np.repeat(nor[s], 4, 0)
        meshes.append(_mesh(f"T_{name}_leaf{i}", np.concatenate([verts, verts]), faces + back, (color, 71), np.concatenate([normals, normals]), np.concatenate([tone, tone])))
    # 속: 비쳐 보이지 않게 어두운 덩어리
    a, b = np.linspace(0, math.pi, 7), np.linspace(0, 2 * math.pi, 11)[:-1]
    ball = np.array([[math.sin(i) * math.cos(j), math.cos(i), math.sin(i) * math.sin(j)] for i in a for j in b])
    ring = np.array([q for i in range(6) for j in range(10) for q in ((i * 10 + j, i * 10 + (j + 1) % 10, i * 10 + 10 + j), (i * 10 + (j + 1) % 10, i * 10 + 10 + (j + 1) % 10, i * 10 + 10 + j))])
    cv, cf = [], []
    for h in hub:
        cv.append(ball * r * dome * rng.uniform(0.40, 0.56) * [1, 0.9, 1] + (h - centre) * 0.58 + centre)
        cf.append(ring + 70 * len(cf))
    cv, cf = np.concatenate(cv), np.concatenate(cf)
    meshes.append(_mesh(f"T_{name}_core", cv, cf, (LEAF[0], 71), tone=np.full(len(cv), 0.26)))
    return meshes


def export(path, root, kinds, spots):
    """spots: [(종류, x, z, 크기, 회전°)]. 같은 종류는 메시 하나를 여러 노드가 함께 쓴다"""
    blob, views, acc, meshes, mats, nodes = b"", [], [], [], [], [dict(name=root, children=[])]

    def put(a, kind, comp, target):
        nonlocal blob
        blob += b"\0" * (-len(blob) % 4)
        views.append(dict(buffer=0, byteOffset=len(blob), byteLength=a.nbytes, target=target))
        blob += a.tobytes()
        acc.append(dict(bufferView=len(views) - 1, componentType=comp, count=len(a) if kind != "SCALAR" else a.size, type=kind))
        return len(acc) - 1
    index = {}
    for kind in dict.fromkeys(s[0] for s in spots):
        for me in kinds[kind]:
            if me["mat"] not in mats:
                mats.append(me["mat"])
            v = me["v"].astype("float32")
            p = put(v, "VEC3", 5126, 34962)
            acc[p].update(min=v.min(0).tolist(), max=v.max(0).tolist())
            attr = dict(POSITION=p, NORMAL=put(me["n"].astype("float32"), "VEC3", 5126, 34962), COLOR_0=put(me["c"].astype("float32"), "VEC3", 5126, 34962))
            meshes.append(dict(name=me["name"], primitives=[dict(attributes=attr, indices=put(me["f"].astype("uint32").ravel(), "SCALAR", 5125, 34963), material=mats.index(me["mat"]))]))
            index.setdefault(kind, []).append(len(meshes) - 1)
    for i, (kind, x, z, s, yaw) in enumerate(spots):
        a = math.radians(yaw) / 2
        nodes[0]["children"].append(len(nodes))
        nodes.append(dict(name=f"{root}_t{i}", translation=[x, 0, z], rotation=[0, math.sin(a), 0, math.cos(a)], scale=[s] * 3, children=[]))
        t = nodes[-1]
        for k in index[kind]:
            t["children"].append(len(nodes))
            nodes.append(dict(name=f"{root}_t{i}_{k}", mesh=k))
    j = dict(asset=dict(version="2.0", generator="trees.py"), scene=0, scenes=[dict(nodes=[0])], nodes=nodes, meshes=meshes, accessors=acc, bufferViews=views, buffers=[dict(byteLength=len(blob))],
             materials=[dict(name=f"env_{c}_{r}", pbrMetallicRoughness=dict(baseColorFactor=[*_linear(c), 1], roughnessFactor=r / 100, metallicFactor=0)) for c, r in mats])
    t = json.dumps(j, separators=(",", ":")).encode()
    t += b" " * (-len(t) % 4)
    blob += b"\0" * (-len(blob) % 4)
    with open(path, "wb") as fh:
        fh.write(b"glTF" + struct.pack("<II", 2, 28 + len(t) + len(blob)) + struct.pack("<II", len(t), 0x4E4F534A) + t + struct.pack("<II", len(blob), 0x004E4942) + blob)
    return sum(len(me["f"]) for s in spots for me in kinds[s[0]])


def load(path):
    return json.load(open(path))
