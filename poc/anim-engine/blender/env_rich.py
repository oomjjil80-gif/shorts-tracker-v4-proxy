"""배경 꾸밈 확장판(rich). 원본 배경 GLB 는 그대로 두고, 같은 자리에 무료 에셋으로 만든 나무·건물·가구·생활 소품을 넣은 새 GLB 를 따로 만든다.
걷는 곳·가구 자리·문·카메라 범위·가림 상자는 원본 등록 정보를 그대로 쓰므로 새 물건은 그 바깥(벽·울타리 쪽)에만 놓는다.

실행: python env_rich.py <assets 디렉터리> <에셋 모음 디렉터리> <배경 이름들(쉼표)>
에셋 모음: tt(Tiny Treats) kf(KayKit Furniture) kr(KayKit Restaurant) kc(KayKit City) kn(Kenney Furniture) lib(Quaternius·Kenney) ez(ez-tree) 폴더와 trees.json
출력: env/rich-1.0.0/<배경>.glb, <배경>_front.glb, <배경>_trees.glb. 등록은 register() 가 registry.json 의 backgrounds[이름].rich 에만 쓴다."""
import json
import math
import os
import sys

import build_env as base
from build_env import (BACK, BLUE, DARK, FRONT, GREEN, HALF, MINT, PINK, RED, STEEL, WALL_H, WHITE, WOOD, WOOD_D, YEL, Model)

sys.modules.setdefault("build_env", base)
import bmesh  # noqa: E402  (bpy 뒤에)
import env_more as more  # noqa: E402
import kit  # noqa: E402
import trees  # noqa: E402

V = "1.0.0"
OUT, SRC = os.path.abspath(sys.argv[1]), os.path.abspath(sys.argv[2])
WINDOW = "#aee0ff"


def path(name):
    k, n = name.split("/", 1)
    return os.path.join(SRC, k, n + (".gltf" if k in ("kc", "kr") else ".glb"))


def put(m, name, x, z, yaw=0, s=1.0, y=0.0, node=None, **kw):
    """바닥(또는 y 높이)에 놓기. node 를 주면 그 벽과 함께 숨는다"""
    if node:
        m.joint(node, (0, 0, 0))
    n = kit.add(m, path(name), (x, y, z), yaw, s, **kw)
    if node:
        m.root()
    return n


# ══════════════════════════════════════════════════════════ 나무
_SRC = None


BLOCKS = []  # 원본 배경에 없던 높은 것들의 상자: 카메라와 사람 사이에 오면 그 컷에서만 비운다(engine/shotplan.mjs)
CROWN = {"bush": (0.52, 0.62), "tuft": (0.36, 0.78)}


def forest(kinds, spots, name):
    global _SRC
    for kind, x, z, s, _ in spots:
        r, top = CROWN.get(kind, (0.86, 2.46))
        if top * s > 0.55:
            BLOCKS.append([[round(v, 2) for v in (x - r * s, 0.36, z - r * s)], [round(v, 2) for v in (x + r * s, top * s, z + r * s)]])
    _SRC = _SRC or trees.load(os.path.join(SRC, "trees.json"))
    box = (0.86, 0.82, 2.46)
    make = {
        "oak": lambda: trees.species("oak", _SRC["oakA"], box, 1, seed=3),
        "oakb": lambda: trees.species("oakb", _SRC["oakB"], box, 1, seed=4),
        "ash": lambda: trees.species("ash", _SRC["ashA"], box, 1, seed=5),
        "bush": lambda: trees.species("bush", _SRC["bush1"], (0.52, 0.02, 0.62), 1, leaf=0.085, count=1300, seed=6, keep=1, round_=0.9),
        "tuft": lambda: trees.species("tuft", _SRC["bush2"], (0.36, 0.34, 0.78), 1, leaf=0.07, count=700, seed=7, keep=1, round_=0.9),
    }
    n = trees.export(os.path.join(OUT, "env", f"rich-{V}", f"{name}_trees.glb"), f"BG_{name}", {k: make[k]() for k in kinds}, spots)
    return n


# ══════════════════════════════════════════════════════════ 건물
DOOR = {"#c66632", "#a54e2b", "#b47031", "#a04a2a", "#9d5c46", "#a05f48", "#a8664c", "#8f4f3b", "#c3805c", "#c5825d", "#d3dadd"}


def glass(color, mid, normal, span):
    """KayKit 건물의 유리: 벽보다 한 단 들어간 면(원본 치수로 정해져 있다) 가운데 문짝이 아닌 것. 밤에 불이 켜지는 창 색으로 바꾼다"""
    return WINDOW if normal[2] > 0.95 and any(abs(mid[2] - z) < 0.003 for z in (0.467, 0.542, 0.342, 0.267)) and color not in DOOR else None


def block(m, name, x, z, w, h, d, yaw=0, colors=None, rough=0.86):
    """먼 건물: 에셋을 정해진 너비·높이·깊이에 맞춘다(원본 상자와 같은 크기라 카메라 가림이 같다)"""
    lo, hi = kit.size(path(name))
    s = (w / (hi[0] - lo[0]), h / (hi[2] - lo[2]), d / (hi[1] - lo[1]))
    return kit.add(m, path(name), (x, 0, z), yaw, s, colors=colors, rough=rough, roughs={WINDOW: 0.1}, pick=glass if name.startswith("kc/") else None)


def blossoms(m, x, z, n=6, r=0.35):
    kinds = ("flower_yellow", "flower_white", "flower_blue")
    leaf = {"#01530c": "#3f8a4a", "#3c7002": "#5aa865", "#149200": "#4f9d5b", "#073500": "#3f8a4a", "#a5bd1d": "#5aa865", "#c0d671": "#5aa865"}
    tint = ({"#fbeb02": "#ffd45c", "#7c0c25": "#f2a93b", "#f1c000": "#ffd45c"}, {"#e7e7e7": "#fbf6ee"}, {"#633aff": "#f59ab5", "#e7e7e7": "#fbd3df"})
    for i in range(n):
        a = i * 2.4
        k = i % 3
        kit.add(m, path(f"ez/{kinds[k]}"), (x + r * math.sqrt(i / n) * math.cos(a), 0, z + r * math.sqrt(i / n) * math.sin(a)), i * 77, 0.135 + 0.03 * ((i * 7) % 3), colors={**leaf, **tint[k]}, rough=0.72, smooth=60)


def skyline(m, spots):
    for name, x, z, w, h, d, tint in spots:
        block(m, f"lib/{name}", x, z, w, h, d, colors={"#87aee5": WINDOW, "#89afe5": WINDOW, "#afcef3": WINDOW, "#86ade4": WINDOW, "#777c93": tint, "#5a6078": tint, "#646981": tint, "#81869c": tint}, rough=0.95)


def park(m, bits):
    spots, bushes = [], []
    more.bg_park(m, tree=lambda _, x, z, s: spots.append((("oak", "ash", "oakb")[len(spots) % 3], x, z, s, len(spots) * 97)), bush=lambda _, x, z, s=1.0, c=None: bushes.append(("bush", x, z, s, len(bushes) * 71)),
                 flowers=lambda _, x, z, n=9, r=0.5: bits.append(lambda b: blossoms(b, x, z, 7, 0.45)),
                 fence=lambda _, *a: bits.append(lambda b: more.fence(b, *a)), far=lambda _: None)
    # 원경: 상자 대신 창문·지붕이 있는 건물. 앞줄은 원본 상자와 같은 자리·크기
    names = ("building_D", "building_F", "building_B", "building_H", "building_E", "building_G")
    for i, (x, w, h) in enumerate(((-12, 3, 4.6), (-7.5, 3.4, 6.0), (-2.5, 3, 5.0), (3, 3.6, 6.6), (8.5, 3.2, 5.2), (13, 3, 6.2))):
        block(m, f"kc/{names[i]}_withoutBase", x, -14 - (i % 2), w, h, 2)
    names = ("building_G", "building_C", "building_F", "building_A")
    for i, (x, w, h) in enumerate(((-10, 3.2, 5.4), (-4, 3, 4.6), (2, 3.4, 6), (8, 3, 5))):
        block(m, f"kc/{names[i]}_withoutBase", x, 15 + (i % 2), w, h, 2, 180)
    skyline(m, (("skyscraper_a", -5, -27, 4.4, 10.5, 4, "#a9b8c9"), ("skyscraper_b", 6, -29, 4, 13.5, 4, "#b8c2d4"), ("skyscraper_c", 15, -26, 4, 11, 4, "#c4bccb"), ("skyscraper_c", -15, -28, 4.2, 12, 4, "#b2c0c6"),
                ("skyscraper_b", -7, 28, 4, 12.5, 4, "#b8c2d4"), ("skyscraper_a", 6, 27, 4.4, 10, 4, "#a9b8c9")))
    # 울타리 안쪽 관목 줄과 쉬는 자리
    for i in range(9):
        bushes.append(("bush", -8.6 + i * 2.15, -6.95, 1.05 + 0.2 * ((i * 5) % 3), i * 53))
    for x, z, s in ((-8.7, -2.2, 1.2), (-8.8, 2.0, 1.1), (8.8, -1.0, 1.2), (8.7, 3.3, 1.1), (-3.2, 7.7, 1.2), (4.7, 7.8, 1.3), (1.0, 7.9, 1.0)):
        bushes.append(("bush", x, z, s, x * 40))
    put(m, "tt/picnic-table", -6.5, 1.5, 78, 1.25)
    put(m, "tt/mailbox", 9.0, 1.9, -90, 1.0)
    put(m, "tt/watering-can", 5.95, -0.55, 40, 0.8)
    put(m, "kc/firehydrant", -8.9, 0.4, 30, 3.4)
    return forest(("oak", "ash", "oakb", "bush"), spots + bushes, "park")


# ══════════════════════════════════════════════════════════ 실내 도구
def woods(name):
    """갈색 계열은 우리 나무 색 두 가지로 모아 나뭇결 질감을 받게 한다"""
    import colorsys
    out = {}
    for c, *_ in kit.read(path(name)):
        h, l, s = colorsys.rgb_to_hls(*(int(c[i:i + 2], 16) / 255 for i in (1, 3, 5)))
        if 0.03 < h < 0.12 and 0.25 < s < 0.82 and 0.25 < l < 0.76:
            out[c] = WOOD if l > 0.56 else WOOD_D
    return out


SIDE = {"back": 0, "left": 90, "right": -90, "front": 180}


def against(m, name, wall, u, y=0.0, s=1.0, gap=0.0, wood=True, colors=None, turn=0, **kw):
    """벽에 붙여 놓기: u 는 벽을 따라가는 자리(뒤·앞벽은 x, 옆벽은 z). 벽이 숨으면 함께 숨는다"""
    lo, hi = kit.size(path(name))
    k = s if isinstance(s, tuple) else (s, s, s)
    d = (hi[1] - lo[1]) * k[2] / 2 + gap if turn % 180 == 0 else (hi[0] - lo[0]) * k[0] / 2 + gap
    x, z = {"back": (u, BACK + d), "front": (u, FRONT - d), "left": (-HALF + d, u), "right": (HALF - d, u)}[wall]
    return put(m, name, x, z, SIDE[wall] + turn, s, y, node=f"wall_{wall}", colors={**(woods(name) if wood else {}), **(colors or {})}, **kw)


def on(m, name, wall, u, d, y, s=1.0, yaw=0, wood=False, colors=None, **kw):
    """선반·가구 위에 얹기: d 는 벽에서 물건 가운데까지 거리"""
    x, z = {"back": (u, BACK + d), "front": (u, FRONT - d), "left": (-HALF + d, u), "right": (HALF - d, u)}[wall]
    return put(m, name, x, z, SIDE[wall] + yaw, s, y, node=f"wall_{wall}", colors={**(woods(name) if wood else {}), **(colors or {})}, **kw)


def flat(m, wall):
    """벽에 붙은 얇은 판(벽지·그림): 앞면만 만든다. 옆면이 있으면 그 얇은 띠에 어두운 빛이 구워져 점선으로 보인다"""
    m.joint(f"wall_{wall}", (0, 0, 0))

    def put_(u, y, d, w, h, color, rough=0.9, shape="box"):
        bm = bmesh.new()
        if shape == "box":
            pts = [(-w / 2, -h / 2), (w / 2, -h / 2), (w / 2, h / 2), (-w / 2, h / 2)]
        elif shape == "oval":
            pts = [(w / 2 * math.cos(i * math.pi / 14), h / 2 * math.sin(i * math.pi / 14)) for i in range(28)]
        else:  # hill: 아래가 평평한 언덕
            pts = [(w / 2 * math.cos(i * math.pi / 14), h * math.sin(i * math.pi / 14) - h / 2) for i in range(15)]
        bm.faces.new([bm.verts.new((a, 0, b)) for a, b in pts])
        x, z = {"back": (u, BACK + d), "front": (u, FRONT - d), "left": (-HALF + d, u), "right": (HALF - d, u)}[wall]
        m._add(bm, m.mat(color, rough), (x, y, z), (0, SIDE[wall], 0), 0)
    return put_


def paper(m, walls, stripe, trim=WHITE, y0=1.03, step=0.36, width=0.17, panel=None, rail=2.98, skip=()):
    """벽 꾸밈: 세로 줄무늬 벽지, 징두리판 몰딩, 액자 걸이 몰딩, 걸레받이 위 얇은 줄"""
    for w in walls:
        put_ = more.on_wall(m, f"wall_{w}", HALF, BACK, FRONT)
        lo, hi = (-HALF, HALF) if w in ("back", "front") else (BACK, FRONT)
        n, strip = int((hi - lo) / step), flat(m, w)
        for i in range(n + 1):
            u = lo + (hi - lo - n * step) / 2 + i * step
            if lo + 0.1 < u < hi - 0.1 and stripe:
                strip(u, (y0 + rail) / 2, 0.003, width, rail - y0, stripe)
        put_((lo + hi) / 2, rail, 0.02, (hi - lo, 0.07, 0.04), trim, 0.012, 0.55)
        put_((lo + hi) / 2, rail + 0.044, 0.012, (hi - lo, 0.034, 0.024), trim, 0.008, 0.55)
        if panel:  # 징두리판: 액자 모양 테두리
            k = round((hi - lo) / 0.78)
            for i in range(k):
                u = lo + (hi - lo) * (i + 0.5) / k
                if any(a < u < b and v == w for v, a, b in skip):
                    continue
                g = (hi - lo) / k - 0.2
                for dy in (-0.27, 0.27):
                    put_(u, 0.56 + dy, 0.028, (g, 0.035, 0.018), panel, 0.007, 0.6)
                for sx in (-1, 1):
                    put_(u + sx * (g / 2 - 0.0175), 0.56, 0.028, (0.035, 0.54, 0.018), panel, 0.007, 0.6)
    m.root()


def sash(m, wall, u, y, w, h, curtain, tie=WHITE, pleats=5):
    """창: 창틀·창턱·바깥 풍경(하늘, 언덕)·주름 커튼과 끈"""
    p = more.on_wall(m, f"wall_{wall}", HALF, BACK, FRONT)
    p(u, y, 0.02, (w + 0.2, h + 0.2, 0.04), WHITE, 0.018)
    p(u, y, 0.042, (w, h, 0.012), WINDOW, 0.003, 0.1)
    for dx in (-w / 2 - 0.02, 0, w / 2 + 0.02):
        p(u + dx, y, 0.062, (0.05, h + 0.06, 0.04), WHITE, 0.012)
    for dy in (-h / 2 - 0.02, 0.12, h / 2 + 0.02):
        p(u, y + dy, 0.06, (w + 0.06, 0.045, 0.036), WHITE, 0.01)
    p(u, y - h / 2 - 0.1, 0.09, (w + 0.36, 0.05, 0.18), WHITE, 0.018)
    top = y + h / 2 + 0.2
    m.root()
    m.joint(f"wall_{wall}", (0, 0, 0))
    at = {"back": lambda a, d: (a, BACK + d), "front": lambda a, d: (a, FRONT - d), "left": lambda a, d: (-HALF + d, a), "right": lambda a, d: (HALF - d, a)}[wall]
    for sx in (-1, 1):
        for i in range(pleats):  # 위는 모이고 아래는 끈에 묶였다 퍼진다
            a = u + sx * (w / 2 + 0.30 - i * 0.075)
            b = u + sx * (w / 2 + 0.30 - i * 0.030)
            x, z = at(a, 0.13 + 0.018 * (i % 2))
            x2, z2 = at(b, 0.13 + 0.018 * (i % 2))
            tie_y = y - h * 0.22
            for y0, y1, x0, z0, x1, z1, r0, r1 in ((tie_y, top - 0.03, x2, z2, x, z, 0.03, 0.05), (y - h / 2 - 0.24, tie_y, x, z, x2, z2, 0.055, 0.03)):
                L = math.dist((x0, y0, z0), (x1, y1, z1))
                lean = math.degrees(math.asin(max(-1, min(1, ((x1 - x0) if wall in ("back", "front") else (z1 - z0)) / L))))
                m.cyl(r1, r0, L, ((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2), curtain, rough=0.95, seg=10, rot=(0, 0, -lean) if wall in ("back", "front") else (lean, 0, 0))
        x, z = at(u + sx * (w / 2 + 0.24), 0.14)
        m.torus(0.085, 0.02, (x, y - h * 0.22, z), tie, 0.8, seg=14, sub=6)
    x, z = at(u, 0.14)
    m.cyl(0.022, 0.022, w + 0.95, (x, top, z), WOOD_D, rough=0.45, seg=14, rot=(0, 0, 90) if wall in ("back", "front") else (90, 0, 0))
    for sx in (-1, 1):
        x, z = at(u + sx * (w + 0.95) / 2, 0.14)
        m.sph(0.045, (x, top, z), WOOD_D, 0.45, seg=14)
    m.root()


def art(m, wall, u, y, w, h, kind, frame=WOOD_D):
    """액자 그림(단순한 풍경·과일·동물 발자국 등 직접 그린 도형)"""
    p = more.on_wall(m, f"wall_{wall}", HALF, BACK, FRONT)
    for dx, dy, a, b in ((0, h / 2, w + 0.05, 0.05), (0, -h / 2, w + 0.05, 0.05), (-w / 2, 0, 0.05, h + 0.05), (w / 2, 0, 0.05, h + 0.05)):
        p(u + dx, y + dy, 0.025, (a, b, 0.045), frame, 0.012, 0.45)
    q = flat(m, wall)
    q(u, y, 0.012, w, h, "#fbf6ee", 0.85)
    if kind == "hill":
        q(u, y + h * 0.05, 0.016, w * 0.8, h * 0.66, "#bfe0f5", 0.85)
        q(u + w * 0.2, y + h * 0.2, 0.019, h * 0.17, h * 0.17, YEL, 0.85, "oval")
        q(u - w * 0.1, y - h * 0.13, 0.022, w * 0.6, h * 0.30, "#8fc98a", 0.85, "hill")
        q(u + w * 0.13, y - h * 0.18, 0.025, w * 0.54, h * 0.20, "#5fae6b", 0.85, "hill")
    elif kind == "abstract":
        for k, (dx, dy, a, b, c, f) in enumerate(((-0.14, 0.08, 0.5, 0.5, "#f59a7a", "oval"), (0.15, -0.1, 0.42, 0.46, "#7fb8d8", "box"), (0.06, 0.22, 0.24, 0.2, YEL, "oval"))):
            q(u + dx * w, y + dy * h, 0.016 + 0.004 * k, a * w, b * h, c, 0.85, f)
    elif kind == "leaf":
        q(u, y - h * 0.04, 0.016, 0.014, h * 0.68, "#4f8a55", 0.85)
        for i in range(6):
            q(u + (i % 2 * 2 - 1) * w * 0.13, y - h * 0.26 + i * h * 0.105, 0.019, w * 0.27, h * 0.1, "#5fae6b" if i % 3 else "#7cc487", 0.85, "oval")
        q(u, y + h * 0.33, 0.019, w * 0.12, h * 0.14, "#5fae6b", 0.85, "oval")
    elif kind == "star":
        for dx, dy, k, c in ((-0.2, 0.16, 0.2, YEL), (0.2, 0.2, 0.15, PINK), (0.05, -0.1, 0.24, BLUE), (-0.25, -0.24, 0.14, MINT), (0.27, -0.25, 0.17, "#f2a93b")):
            q(u + dx * w, y + dy * h, 0.016, k * h, k * h, c, 0.85, "oval")
    m.root()


def books(m, wall, u, y, d, n=6, seed=0, s=1.0):
    p = more.on_wall(m, f"wall_{wall}", HALF, BACK, FRONT)
    hue = (RED, BLUE, "#f2a93b", GREEN, "#7c6ee6", "#f4e3c2", "#3f6f9e", PINK, "#c9745c", MINT)
    x = 0
    for i in range(n):
        w, h = 0.035 + 0.012 * ((i * 7 + seed) % 3), (0.2 + 0.025 * ((i * 5 + seed) % 4)) * s
        p(u + x + w / 2, y + h / 2, d, (w - 0.003, h, 0.15), hue[(i * 3 + seed) % len(hue)], 0.006, 0.75)
        x += w
    m.root()
    return x


# ══════════════════════════════════════════════════════════ 거실
def living_room(m, bits):
    base.floor_planks(m, "#e0b882", "#c89a63")
    base.walls(m, "#fde8c8", wainscot="#f6d3a0")
    paper(m, ("back", "left", "right"), "#f8dcb2", panel=WHITE, skip=(("right", 0.3, 1.7),))
    sash(m, "back", 0.55, 1.98, 1.1, 0.98, "#f59a7a")
    art(m, "back", -1.72, 2.2, 0.5, 0.62, "leaf")
    art(m, "back", -1.02, 2.27, 0.66, 0.48, "hill")
    art(m, "back", -1.02, 1.72, 0.44, 0.36, "abstract")
    against(m, "kf/shelf-b-large-decorated", "back", 1.98, 2.02, 0.8)
    # 러그: 테두리와 술
    m.cyl(1.62, 1.62, 0.010, (0, 0.0035, 0.25), "#5f9fc4", 0.004, 0.98, seg=64)
    m.cyl(1.50, 1.50, 0.004, (0, 0.0105, 0.25), "#7fb8d8", 0.001, 0.98, seg=64)
    for r, c in ((1.18, "#a8d5e8"), (0.86, "#7fb8d8"), (0.54, "#d5ecf4")):
        m.cyl(r, r, 0.003, (0, 0.0125 + 0.0012 * (1.2 - r), 0.25), c, 0.001, 0.98, seg=64)
    # 소파 옆 스탠드와 협탁, 창 아래 화분
    against(m, "tt/floor-lamp", "back", -2.72, 0, 0.8, gap=0.02, colors={"#f8e4d5": "#ffe9a8"}, roughs={"#ffe9a8": 0.9})
    put(m, "tt/side-table", -2.75, -1.12, 0, 0.72, colors=woods("tt/side-table"))
    put(m, "tt/flower-vase", -2.72, -1.14, 20, 0.6, 0.402)
    put(m, "tt/book-stack", 0.28, -1.95, 12, 0.62)
    put(m, "tt/snake-plant", 0.06, -1.86, 30, 0.62, colors={"#c3875e": "#e07a5f", "#9e5a3d": "#c9745c"})
    put(m, "tt/monstera", 2.72, -1.70, 60, 0.70, colors={"#d38355": "#f4f2ee"})
    # 왼쪽 벽: 책장
    against(m, "tt/bookcase", "left", -0.05, 0, (1.0, 0.98, 0.86))
    for i, y in enumerate((0.42, 0.79, 1.16, 1.53)):
        n = books(m, "left", -0.5 + 0.08 * (i % 2), y, 0.2, 7 + i % 3, i * 3)
        if i == 0:
            on(m, "tt/teddy-bear", "left", 0.27, 0.2, y, 0.5)
        elif i == 1:
            on(m, "kf/photo-frame-a", "left", 0.3, 0.18, y, 0.55, wood=True)
        elif i == 2:
            on(m, "tt/cactus-pot", "left", 0.27, 0.2, y, 0.36)
        else:
            on(m, "tt/alarm-clock", "left", 0.26, 0.2, y, 0.5)
    on(m, "tt/pothos", "left", -0.3, 0.2, 2.1, 0.62)
    against(m, "tt/standing-clock", "left", 1.35, 0, 0.78)
    art(m, "left", -1.32, 1.98, 0.5, 0.64, "abstract")
    against(m, "tt/radiator", "left", -1.35, 0.06, 0.72, gap=0.04, wood=False)
    # 오른쪽 벽: 낮은 장과 소품
    against(m, "tt/low-shelf", "right", -0.42, 0, (0.95, 0.76, 0.95))
    on(m, "tt/table-lamp", "right", -0.88, 0.18, 0.905, 0.62, colors={"#f39932": "#ffe9a8", "#f8e9b9": "#fff0c2"}, roughs={"#ffe9a8": 0.9})
    on(m, "kf/photo-frame-b", "right", -0.42, 0.16, 0.905, 0.6, wood=True)
    on(m, "tt/flower-vase", "right", -0.02, 0.18, 0.905, 0.6)
    books(m, "right", -0.95, 0.50, 0.2, 9, 4)
    books(m, "right", -0.2, 0.50, 0.2, 6, 1)
    on(m, "tt/towel-stack", "right", -0.7, 0.2, 0.11, 0.55)
    on(m, "tt/teddy-bear", "right", -0.15, 0.2, 0.11, 0.5)
    art(m, "right", -0.45, 1.9, 0.86, 0.6, "hill")


# ══════════════════════════════════════════════════════════ 주방
def shelf(m, wall, u, y, w, d=0.26):
    p = more.on_wall(m, f"wall_{wall}", HALF, BACK, FRONT)
    p(u, y, d / 2, (w, 0.045, d), WOOD, 0.014, 0.45)
    for sx in (-1, 1):
        p(u + sx * (w / 2 - 0.12), y - 0.07, 0.07, (0.035, 0.11, 0.13), WOOD_D, 0.01, 0.45)
    m.root()


def jars(m, wall, u, y, d, kinds, s=0.27, step=0.17):
    for i, k in enumerate(kinds):
        on(m, f"kr/jar_{k}", wall, u + i * step, d, y, s, wood=False)


FOOD = 0.42


def kitchen(m, bits):
    base.floor_tiles(m, "#f3ead8", "#d8c9ab", 0.56)
    base.walls(m, "#cfeadf", wainscot="#fbf8f0")
    paper(m, ("left", "right"), "#c3e3d5", panel="#e6efe8", skip=(("right", 0.3, 1.7),))
    paper(m, ("back",), None)
    p = more.on_wall(m, "wall_back", HALF, BACK, FRONT)
    for i in range(21):                                                           # 타일 벽: 싱크대에서 냉장고 옆까지
        for j in range(5):
            if -2.66 + i * 0.185 < 1.0:
                p(-2.66 + i * 0.185 + (0.09 if j % 2 else 0), 1.0 + j * 0.115, 0.03, (0.176, 0.106, 0.014), ("#ffffff", "#f3faf6", "#d8eee4")[(i * 5 + j * 3) % 7 % 3], 0.004, 0.2)
    m.root()
    for x in (-2.32, -1.6):                                                       # 위 찬장: 문짝 테두리와 손잡이
        p = more.on_wall(m, "wall_back", HALF, BACK, FRONT)
        p(x, 2.18, 0.18, (0.70, 0.72, 0.36), "#f6d7a7", 0.02, 0.5)
        p(x, 2.18, 0.368, (0.64, 0.66, 0.02), "#fbe6c4", 0.01, 0.5)
        for dx, dy, a, b in ((0, 0.28, 0.6, 0.07), (0, -0.28, 0.6, 0.07), (-0.27, 0, 0.07, 0.6), (0.27, 0, 0.07, 0.6)):
            p(x + dx, 2.18 + dy, 0.382, (a, b, 0.014), "#f6d7a7", 0.006, 0.5)
        p(x + 0.2, 1.93, 0.4, (0.03, 0.12, 0.03), STEEL, 0.012, 0.25)
        m.root()
    p = more.on_wall(m, "wall_back", HALF, BACK, FRONT)
    p(-1.96, 2.57, 0.2, (1.5, 0.06, 0.42), "#f6d7a7", 0.015, 0.5)
    m.root()
    against(m, "kr/extractorhood", "back", -0.83, 1.62, (0.44, 0.52, 0.34), wood=False, colors={"#848f94": "#b9c2cc", "#9aa7ac": "#dfe6ea", "#636b6f": "#8b97a5"}, rough=0.3)
    # 싱크대와 냉장고 사이 조리대
    against(m, "tt/kitchen-drawers", "back", 0.31, 0, (0.98, 1.34, 0.62), colors={"#d6dfe5": WHITE, "#ecf0f3": WHITE})
    m.joint("wall_back", (0, 0, 0))
    m.box((1.44, 0.05, 0.70), (0.31, 0.925, BACK + 0.35), "#f4f2ee", 0.014, 0.3)
    m.root()
    top = 0.951
    put(m, "kr/cuttingboard", 0.12, -1.72, 8, 0.27, top, colors=woods("kr/cuttingboard"))
    for i, (n, x, z, s, y) in enumerate((("kr/food_ingredient_tomato", 0.02, -1.74, 0.15, 0.04), ("kr/food_ingredient_carrot", 0.24, -1.70, 0.17, 0.04), ("kr/food_ingredient_onion", -0.12, -1.66, 0.15, 0.0), ("lib/apple", 0.66, -1.72, 0.55, 0.0))):
        if n.endswith("carrot"):
            kit.add(m, path(n), (x, top + 0.075, z), 0, s, rot=(0, 20, 84), rough=0.5)
        else:
            put(m, n, x, z, i * 50, s, top + y, rough=0.4)
    on(m, "tt/toaster", "back", 0.72, 0.2, top, 0.62, wood=False, rough=0.3)
    on(m, "tt/kettle", "back", -0.18, 0.2, top, 0.58, wood=False, colors={"#acb8d3": "#e4564f", "#8995b6": "#c9443e"}, rough=0.25)
    on(m, "kr/papertowel", "back", 0.36, 0.16, top, 0.32, wood=True)
    # 창과 선반
    sash(m, "back", 0.18, 2.32, 0.72, 0.62, "#f59a7a", pleats=4)
    shelf(m, "back", 0.32, 1.62, 1.16)
    jars(m, "back", -0.14, 1.645, 0.13, ("A_medium", "C_medium", "B_medium", "D_medium"), 0.26)
    on(m, "tt/cactus-pot", "back", 0.62, 0.13, 1.645, 0.28)
    on(m, "kr/bowl_small" if os.path.exists(path("kr/bowl_small")) else "kr/bowl", "back", 0.8, 0.13, 1.645, 0.24)
    # 오른쪽 구석: 식료품 선반과 채소 상자
    against(m, "tt/bookcase", "back", 2.55, 0, (0.8, 0.92, 0.95))
    for y, row in ((0.39, ("crate_lettuce", "crate_tomatoes")), (0.74, ("jar_C_large", "jar_A_large", "jar_D_large")), (1.09, ("jar_B_medium", "jar_A_small", "jar_C_small", "jar_D_medium")), (1.44, ("bowl", "pot_A", "jar_A_medium"))):
        for i, k in enumerate(row):
            s = {"cr": 0.2, "ja": 0.25, "bo": 0.24, "po": 0.2}[k[:2]]
            on(m, f"kr/{k}", "back", 2.55 + (i - (len(row) - 1) / 2) * 0.8 / len(row), 0.22, y, s, wood=False)
    on(m, "tt/pothos", "back", 2.42, 0.2, 1.98, 0.55)
    put(m, "kr/crate_carrots", 2.72, -1.4, -12, 0.27, colors=woods("kr/crate"))
    put(m, "kr/crate_potatoes", 2.74, -1.4, 6, 0.27, 0.255, colors=woods("kr/crate"))
    # 왼쪽 벽: 시계·메뉴판·수건걸이
    m.joint("wall_left", (0, 0, 0))
    m.cyl(0.25, 0.25, 0.05, (-HALF + 0.035, 2.3, -0.15), RED, rot=(0, 0, 90), seg=40)
    m.cyl(0.21, 0.21, 0.02, (-HALF + 0.055, 2.3, -0.15), "#fbf6ee", rot=(0, 0, 90), seg=40)
    for i in range(12):
        a = i * math.pi / 6
        m.box((0.008, 0.03, 0.012), (-HALF + 0.068, 2.3 + 0.17 * math.cos(a), -0.15 + 0.17 * math.sin(a)), DARK, 0.002, rot=(-math.degrees(a), 0, 0))
    m.box((0.012, 0.14, 0.022), (-HALF + 0.074, 2.36, -0.15), DARK, 0.004)
    m.box((0.012, 0.022, 0.1), (-HALF + 0.074, 2.3, -0.10), DARK, 0.004)
    m.root()
    art(m, "left", 0.72, 1.95, 0.46, 0.58, "leaf")
    art(m, "left", -1.05, 1.95, 0.46, 0.58, "abstract")
    against(m, "tt/radiator", "left", 1.55, 0.06, 0.72, gap=0.04, wood=False)
    # 오른쪽 벽: 서랍장
    against(m, "kf/cabinet-medium", "right", -0.62, 0, (0.86, 1.05, 0.66))
    on(m, "kn/coffee-machine", "right", -0.95, 0.24, 0.84, 1.0, wood=False, colors={"#a3b6b6": "#3a434e", "#dfeaec": "#b9c2cc"}, rough=0.3)
    on(m, "tt/flower-vase", "right", -0.3, 0.22, 0.84, 0.62)
    on(m, "kf/mug-a", "right", -0.62, 0.24, 0.84, 0.5)
    art(m, "right", -0.6, 1.95, 0.7, 0.52, "hill")
    m.cyl(0.86, 0.86, 0.010, (-0.35, 0.0035, 0.55), "#e08f4a", 0.004, 0.98, seg=56)
    m.cyl(0.78, 0.78, 0.004, (-0.35, 0.0105, 0.55), "#f5b06a", 0.001, 0.98, seg=56)
    m.cyl(0.52, 0.52, 0.003, (-0.35, 0.0128, 0.55), "#ffd29a", 0.001, 0.98, seg=56)


# ══════════════════════════════════════════════════════════ 아이 방
def kids_room(m, bits):
    lo, hi = kit.size(path("tt/chest-of-drawers"))
    TOP = (hi[2] - lo[2]) * 0.82  # 서랍장 윗면
    base.floor_planks(m, "#f0cf9c", "#d9ae74")
    base.walls(m, "#ffe6ee", wainscot="#bfe3f5")
    paper(m, ("back", "left", "right"), "#fdd9e5", panel=WHITE, skip=(("left", 0.5, 1.9),))
    sash(m, "back", -1.55, 2.0, 0.95, 0.9, "#8fd3bd", tie=YEL)
    p = more.on_wall(m, "wall_back", HALF, BACK, FRONT)
    for i in range(15):                                                           # 깃발 장식
        u = -0.72 + i * 0.255
        y = 2.80 - 0.10 * math.sin(math.pi * ((i % 5) + 0.5) / 5)
        for k in range(4):
            p(u, y - 0.02 - k * 0.035, 0.03, (0.17 - k * 0.045, 0.036, 0.008), (RED, YEL, BLUE, MINT, PINK)[i % 5], 0.002, 0.9)
        p(u, y, 0.03, (0.262, 0.012, 0.012), WHITE, 0.003, 0.9)
    m.root()
    art(m, "back", 0.72, 2.28, 0.42, 0.42, "star", WHITE)
    art(m, "back", 1.35, 2.28, 0.42, 0.42, "hill", WHITE)
    against(m, "kf/shelf-b-large-decorated", "back", 0.25, 1.42, 0.82)
    shelf(m, "back", 2.05, 1.78, 1.1)
    on(m, "lib/tractor", "back", 1.68, 0.14, 1.80, 0.17, yaw=70, rough=0.35)
    on(m, "tt/rubber-duck", "back", 2.0, 0.14, 1.80, 0.75)
    on(m, "tt/teddy-bear", "back", 2.36, 0.15, 1.80, 0.42)
    # 오른쪽: 벽에 붙는 얕은 가구만(걷는 곳 가까이 나온 침대는 사람을 가리고, 벽과 함께 숨으면 그림자만 남는다)
    against(m, "tt/chest-of-drawers", "right", 0.45, 0, (0.92, 0.82, 0.62))
    on(m, "tt/teddy-bear", "right", 0.2, 0.19, TOP, 0.62, yaw=10)
    on(m, "tt/rubber-duck", "right", 0.62, 0.17, TOP, 0.9, yaw=-15)
    art(m, "right", 0.45, 1.9, 0.72, 0.52, "star", WHITE)
    against(m, "tt/nightstand", "right", 1.86, 0, 0.72)
    on(m, "tt/bedside-lamp", "right", 1.86, 0.25, 0.5, 0.62, colors={"#dde5ea": "#ffe9a8", "#fec345": PINK, "#f7e6b3": "#fff0c2"}, roughs={"#ffe9a8": 0.9})
    # 왼쪽: 장난감 선반과 놀이 텐트
    against(m, "tt/low-shelf", "left", 0.05, 0, (0.98, 0.74, 0.95))
    books(m, "left", -0.5, 0.49, 0.2, 8, 2)
    on(m, "tt/teddy-bear", "left", 0.3, 0.2, 0.49, 0.56)
    on(m, "lib/firetruck", "left", -0.25, 0.2, 0.11, 0.13, yaw=65, rough=0.3)
    on(m, "tt/rubber-duck", "left", 0.36, 0.2, 0.11, 0.9)
    on(m, "tt/alarm-clock", "left", -0.4, 0.18, 0.885, 0.6)
    on(m, "lib/taxi", "left", 0.05, 0.18, 0.885, 0.13, yaw=60, rough=0.3)
    on(m, "tt/cactus-pot", "left", 0.42, 0.18, 0.885, 0.38)
    art(m, "left", 0.05, 1.86, 0.8, 0.56, "hill", WHITE)
    put(m, "lib/tent", -2.42, -1.25, 38, (1.5, 1.75, 1.4), colors={"#f19398": "#f59ab5", "#ffc5a7": WOOD}, roughs={"#f59ab5": 0.95})
    # 바닥: 러그와 블록
    m.cyl(1.46, 1.46, 0.010, (0, 0.0035, 0.4), "#f2a93b", 0.004, 0.98, seg=60)
    m.cyl(1.36, 1.36, 0.004, (0, 0.0105, 0.4), "#ffd45c", 0.001, 0.98, seg=60)
    m.cyl(1.0, 1.0, 0.003, (0, 0.0126, 0.4), "#ff9aa9", 0.001, 0.98, seg=60)
    m.cyl(0.66, 0.66, 0.003, (0, 0.0142, 0.4), "#ffe6ee", 0.001, 0.98, seg=60)
    for x, y, z, c, a in ((-2.62, 0.09, 0.98, RED, 15), (-2.42, 0.09, 0.86, BLUE, -20), (-2.55, 0.27, 0.92, YEL, 40), (-2.36, 0.09, 1.08, MINT, 5)):
        m.box((0.18, 0.18, 0.18), (x, y, z), c, 0.025, rot=(0, a, 0))
        m.box((0.11, 0.11, 0.186), (x, y, z), WHITE, 0.02, rot=(0, a, 0))


# ══════════════════════════════════════════════════════════ 거리
STREET = [("A", {"#435f72": "#d98f6a", "#0a4644": "#a9705a", "#095e51": "#a9705a", "#00847d": RED}), ("B", {"#c66632": "#8fb6cc", "#a54e2b": "#7fa3bd", "#3e5969": "#7b9db5", "#ea7835": "#ffd45c"}),
          ("A", {"#435f72": "#c9745c", "#0a4644": "#6d9c8c", "#095e51": "#6d9c8c", "#00847d": "#4f9d8a"}), ("B", {"#c66632": "#c4b1d8", "#3e5969": "#9c8bbd", "#a54e2b": "#a795c2"}),
          ("B", {"#c66632": "#a9c08f", "#3e5969": "#8dab6f", "#a54e2b": "#93ad78"}), ("D", {}),
          ("A", {"#435f72": "#e8b8c4", "#0a4644": "#c08c9d", "#095e51": "#c08c9d", "#00847d": "#7c6ee6"}), ("A", {"#435f72": "#f0d08a", "#0a4644": "#b8935a", "#095e51": "#b8935a", "#00847d": GREEN}), ("A", {"#435f72": "#a9d3ca", "#0a4644": "#72a89f", "#095e51": "#72a89f", "#00847d": "#ff9b52"})]


def street(m, bits):
    n = [0]
    plants = []

    def house(_, x, z, w, h, d, color, face=1, **k):
        kind, tint = STREET[n[0]]
        n[0] += 1
        block(m, f"kc/building_{kind}_withoutBase", x, z, w, h, d * (1.0 if kind == "B" else 1.06), 0 if face > 0 else 180, colors=tint)

    def planter(_, x, z, s=1.0, c=None):
        plants.append(("bush", x, z, s, x * 50))
    more.bg_street(m, building=house, bush=planter, clouds=lambda _, s: more.clouds(m, s))
    # 뒤쪽 건물과 먼 고층
    for i, (k, x, z, w, h, d, yaw) in enumerate((("E", -6.2, -9.6, 5.4, 7.2, 4, 0), ("F", 7.2, -9.8, 5.2, 7.6, 4, 0), ("G", -12.6, -4.4, 4.6, 6.4, 4, 0), ("H", 13.2, -4.4, 4.6, 7.4, 4, 0),
                                                 ("C", -12.6, 16, 3.6, 5.6, 3.4, 180), ("G", 13.0, 16, 5.0, 6.2, 3.4, 180), ("E", -4.0, 15.5, 5.4, 6.8, 4, 180), ("F", 4.6, 16, 5.4, 7.2, 4, 180))):
        block(m, f"kc/building_{k}_withoutBase", x, z, w, h, d, yaw)
    skyline(m, (("skyscraper_a", -3.5, -19, 4.4, 12, 4, "#a9b8c9"), ("skyscraper_b", 4.5, -22, 4, 15, 4, "#b8c2d4"), ("skyscraper_c", 12, -20, 4, 12.5, 4, "#c4bccb"), ("skyscraper_c", -13, -21, 4.2, 13, 4, "#b2c0c6"),
                ("skyscraper_b", -10, 25, 4, 14, 4, "#b8c2d4"), ("skyscraper_a", 9, 24, 4.4, 11, 4, "#a9b8c9")))
    # 가게 앞 띠(보도 안쪽 z -1.55~-1.2): 화분, 메뉴판, 소화전, 상자
    for x, s in ((-5.35, 0.9), (-0.95, 0.75), (3.25, 0.8), (6.15, 0.9)):
        bits.append(lambda b, x=x, s=s: (b.box((0.42 * s + 0.1, 0.34, 0.3), (x, 0.18, -1.44), "#b98f6a", 0.03, 0.8), b.box((0.42 * s + 0.14, 0.05, 0.34), (x, 0.35, -1.44), WOOD_D, 0.015, 0.5)))
        plants.append(("tuft", x, -1.44, s, x * 90))
    bits.append(lambda b: put(b, "kr/menu", -4.5, -1.36, 10, 0.95, colors={"#838e93": "#5a4634", "#687175": "#2b2f36", "#a1afb4": WOOD_D}))
    bits.append(lambda b: put(b, "kc/firehydrant", 5.65, -1.36, 0, 3.1))
    bits.append(lambda b: put(b, "kr/crate_tomatoes", -3.84, -1.42, 0, 0.24, colors=woods("kr/crate")))
    bits.append(lambda b: put(b, "kr/crate_lettuce", -3.82, -1.42, 6, 0.23, 0.222, colors=woods("kr/crate")))
    bits.append(lambda b: put(b, "kc/dumpster", 2.55, -5.2, -90, 2.6))
    bits.append(lambda b: put(b, "kc/trafficlight_B", -5.75, 0.55, 90, 3.6))
    bits.append(lambda b: put(b, "kc/trafficlight_A", 7.9, 0.5, -90, 3.7))
    bits.append(lambda b: put(b, "tt/mailbox", -6.6, -1.2, 0, 0.95))
    # 주차한 차(걷는 곳 밖)
    for name, x, z, yaw in (("taxi", -8.6, 1.75, 90), ("delivery_van", 11.2, 1.75, -90), ("sedan", -12.6, 3.45, -90), ("police_car", 10.2, 3.45, 90)):
        bits.append(lambda b, name=name, x=x, z=z, yaw=yaw: put(b, f"lib/{name}", x, z, yaw, 1.15, 0.01, rough=0.3))
    spots = [("oak", -7.4, -0.75, 1.25, 20), ("ash", 8.2, -0.7, 1.2, 80), ("oakb", -8.6, 5.3, 1.3, 140), ("oak", 8.4, 5.3, 1.25, 200), ("ash", -11.8, -0.75, 1.25, 260), ("oakb", 12.6, -0.75, 1.3, 310)]
    for _, x, z, *_r in spots:
        m.box((0.9, 0.02, 0.9), (x, 0.02, z), "#8a6f52", 0.0, 0.95)
    return forest(("oak", "ash", "oakb", "bush", "tuft"), spots + plants, "street")



# ── 앞벽(뒤로 돌아 찍을 때만 보인다): 원본 앞벽에 벽지·몰딩·가구를 더한다
def back_side(name, stripe, panel, extra):
    def build(m):
        more.FRONTS[name](m)
        paper(m, ("front",), stripe, panel=panel)
        extra(m)
    return build


ROOMS = {
    "living_room": back_side("living_room", "#f8dcb2", WHITE, lambda m: (against(m, "tt/fireplace", "front", -0.1, 0, (0.95, 0.85, 0.42), wood=False), against(m, "tt/yucca", "front", -2.5, 0, 1.05, wood=False))),
    "kitchen": back_side("kitchen", "#c3e3d5", "#e6efe8", lambda m: (against(m, "kf/cabinet-medium-decorated", "front", -0.2, 0, 0.8), against(m, "tt/yucca", "front", -2.5, 0, 1.0, wood=False))),
    "kids_room": back_side("kids_room", "#fdd9e5", WHITE, lambda m: (against(m, "tt/chest-of-drawers", "front", -1.2, 0, (0.85, 0.85, 0.5)), against(m, "tt/yucca", "front", 2.5, 0, 0.9, wood=False))),
}
BUILDERS = {"park": park, "living_room": living_room, "kitchen": kitchen, "kids_room": kids_room, "street": street}


def main():
    names = sys.argv[3].split(",")
    os.makedirs(os.path.join(OUT, "env", f"rich-{V}"), exist_ok=True)
    for name in names:
        m = Model(name)
        BLOCKS.clear()
        bits = []  # 구운 빛을 쓰지 않는 자잘한 것(꽃·울타리·화분): 작은 조각이 많으면 빛 지도에서 어둡게 뭉개진다
        n = BUILDERS[name](m, bits)
        info = m.export(os.path.join(OUT, "env", f"rich-{V}", f"{name}.glb"), f"BG_{name}")
        entry = dict(version=V, glb=f"env/rich-{V}/{name}.glb", triangles=info["triangles"] + (n or 0), bytes=info["bytes"])
        entry["plain"] = [f"env/rich-{V}/{name}_trees.glb"] if n else []
        if bits:
            b = Model(f"{name}_bits")
            for f in bits:
                had = {k: len(v[0]) for k, v in b.buf.items()}
                f(b)
                new = [v for k, buf in b.buf.items() for v in buf[0][had.get(k, 0):]]  # Blender 축: 높이는 z, 앞은 -y
                lo, hi = ([fn(v[i] for v in new) for i in range(3)] for fn in (min, max))
                if hi[2] > 0.55 and hi[0] - lo[0] < 5 and hi[1] - lo[1] < 5:
                    BLOCKS.append([[round(lo[0], 2), 0.36, round(-hi[1], 2)], [round(hi[0], 2), round(hi[2], 2), round(-lo[1], 2)]])
            entry["triangles"] += b.export(os.path.join(OUT, "env", f"rich-{V}", f"{name}_bits.glb"), f"BG_{name}")["triangles"]
            entry["plain"].append(f"env/rich-{V}/{name}_bits.glb")
        entry["bytes"] += sum(os.path.getsize(os.path.join(OUT, p)) for p in entry["plain"])
        if BLOCKS:
            entry["blocks"] = list(BLOCKS)
        if name in ROOMS:
            f = Model(f"{name}_front")
            ROOMS[name](f)
            i2 = f.export(os.path.join(OUT, "env", f"rich-{V}", f"{name}_front.glb"), f"BG_{name}")
            entry.update(front=f"env/rich-{V}/{name}_front.glb", triangles=entry["triangles"] + i2["triangles"], bytes=entry["bytes"] + i2["bytes"])
        json.dump(entry, open(os.path.join(OUT, "env", f"rich-{V}", f"{name}.json"), "w"))
        print("RICH", name, entry, "재질", len(info["materials"]), flush=True)


if __name__ == "__main__":
    main()
