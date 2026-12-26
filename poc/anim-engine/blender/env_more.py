"""배경·소품 MASTER 추가분(1.1.0). build_env.py 의 도형 도구와 등록 형식을 그대로 쓴다(외부 자산 없음).

기존 배경 6종·소품 30종 파일은 건드리지 않는다. build_env.py 가 등록부에 없는 것만 만든다.
"""
import math

from build_env import (AMB, BLUE, DARK, GREEN, MINT, PINK, RED, STEEL, SUN, WHITE, WOOD, WOOD_D, YEL,
                       BACK, FLOOR_END, FRONT, HALF, WALL_H, floor_tiles, legs, place, plant, prop, rug)

V = "1.1.0"
CARD, CARD_D = "#c99a62", "#a97b47"
ASPHALT, PAVE, CURB, BRICK = "#6d7280", "#cfc9bd", "#aaa598", "#c9745c"


# ══════════════════════════════════════════════════════════ 소품
@prop("washing_machine", "세탁기", movable=False, version=V, grip=[0.2, 0.62, 0.43], use=[0, 0.58, 0.2],
      openable={"node": "door", "axis": "y", "openDeg": -115},
      collision=[[[-0.42, 0, -0.38], [0.42, 1.12, 0.38]]])
def washing_machine(m):
    m.box((0.84, 1.06, 0.72), (0, 0.55, -0.01), "#eef2f6", 0.05, 0.35, seg=3)
    m.box((0.86, 0.06, 0.76), (0, 1.09, 0), WHITE, 0.025, 0.3)
    m.box((0.78, 0.16, 0.02), (0, 0.98, 0.355), "#cfd8e2", 0.008, 0.35)
    m.cyl(0.055, 0.055, 0.04, (0.27, 0.98, 0.375), WHITE, rot=(90, 0, 0), rough=0.3)
    m.box((0.2, 0.08, 0.01), (0.05, 0.98, 0.367), "#1f2d3d", 0.003, 0.2)
    m.box((0.24, 0.1, 0.02), (-0.25, 0.98, 0.366), "#b9c6d4", 0.006)
    for i, c in enumerate((RED, YEL, GREEN)):
        m.cyl(0.013, 0.013, 0.02, (0.14 + 0.035 * i, 0.94, 0.37), c, rot=(90, 0, 0), seg=10)
    m.torus(0.27, 0.035, (0, 0.55, 0.355), "#9fb0c2", 0.3, rot=(90, 0, 0), seg=40)
    m.cyl(0.255, 0.255, 0.02, (0, 0.55, 0.352), "#33404f", 0.004, 0.4, rot=(90, 0, 0), seg=40)
    for i, c in enumerate((BLUE, PINK, YEL, WHITE)):
        a = i * 1.6 + 0.4
        m.sph(0.1, (0.11 * math.cos(a), 0.5 + 0.09 * math.sin(a), 0.33), c, 0.9, scale=(1.1, 0.9, 0.5), seg=14)
    m.box((0.76, 0.05, 0.02), (0, 0.1, 0.355), "#cfd8e2", 0.008)
    m.joint("door", (-0.3, 0.55, 0.39))
    m.torus(0.255, 0.045, (0, 0.55, 0.405), "#dfe6ee", 0.25, rot=(90, 0, 0), seg=40, sub=10)
    m.sph(0.22, (0, 0.55, 0.39), "#9ccbe6", 0.08, scale=(1, 1, 0.2), seg=28)
    m.box((0.05, 0.14, 0.05), (0.25, 0.55, 0.45), STEEL, 0.02, 0.25)
    m.root()


@prop("hamburger", "햄버거", movable=True, version=V, grip=[0, 0.12, 0], use=[0, 0.13, 0.15])
def hamburger(m):
    m.lathe([(0, 0.0001), (0, 0.15), (0.02, 0.172), (0.06, 0.176), (0.075, 0.165), (0.075, 0.0001)], (0, 0, 0), "#dd9a4c", 0.6, seg=36)
    n = 48
    m.lathe([(0.072, 0.0001), (0.072, 0.17), (0.085, 0.192), (0.115, 0.192), (0.128, 0.17), (0.128, 0.0001)], (0, 0, 0), "#6f3f24", 0.75, seg=36)
    for i in range(n // 3):  # 물결치는 상추
        a = 2 * math.pi * i / (n // 3)
        m.sph(0.045, (0.165 * math.cos(a), 0.135 + 0.008 * (i % 2), 0.165 * math.sin(a)), "#7cc75a" if i % 2 else "#69b64a", 0.6, scale=(1, 0.32, 1), seg=10)
    m.cyl(0.165, 0.165, 0.02, (0, 0.142, 0), "#7cc75a", 0.006, 0.6, seg=32)
    m.box((0.31, 0.014, 0.31), (0, 0.158, 0), "#ffc83d", 0.006, 0.4, rot=(0, 20, 0))
    m.cyl(0.155, 0.155, 0.022, (0, 0.176, 0), "#e2513f", 0.008, 0.35, seg=32)
    m.lathe([(0.186, 0.0001), (0.186, 0.17), (0.2, 0.183), (0.23, 0.178), (0.27, 0.15), (0.3, 0.105), (0.318, 0.05), (0.322, 0.0001)], (0, 0, 0), "#e3a052", 0.45, seg=40)
    for i in range(22):  # 참깨
        r, a = 0.028 + 0.112 * math.sqrt(i / 22), i * 2.39996
        y = 0.322 - 2.75 * r * r
        m.sph(0.0085, (r * math.cos(a), y, r * math.sin(a)), "#fff1cf", 0.5, scale=(1.3, 0.6, 0.9), seg=8)


def _slice(m, a0, span, r=0.32, y=0.03):
    """피자 한 조각: 도우·치즈·테두리·토핑"""
    seg, pts = 8, []
    a1 = a0 + span
    import bmesh
    for h, rr, c, rough, y0 in ((0.026, r, "#dca052", 0.7, y), (0.014, r * 0.9, "#ffcf4d", 0.35, y + 0.026)):
        bm = bmesh.new()
        ring = lambda yy: [bm.verts.new((0, 0, yy))] + [bm.verts.new((rr * math.cos(math.radians(a0 + 1.2 + (span - 2.4) * k / seg)), -rr * math.sin(math.radians(a0 + 1.2 + (span - 2.4) * k / seg)), yy)) for k in range(seg + 1)]
        lo, hi = ring(0), ring(h)
        bm.faces.new(lo[::-1])
        bm.faces.new(hi)
        for k in range(len(lo)):
            q = (k + 1) % len(lo)
            bm.faces.new((lo[k], lo[q], hi[q], hi[k]))
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        m._add(bm, m.mat(c, rough), (0, y0, 0), (0, 0, 0), 30)
    for k in range(5):
        a = math.radians(a0 + 5 + (span - 10) * k / 4)
        m.sph(0.036, ((r - 0.012) * math.cos(a), y + 0.03, (r - 0.012) * math.sin(a)), "#d3924a", 0.6, scale=(1, 0.85, 1), seg=10)
    mid = math.radians(a0 + span / 2)
    for rr, da, c, s in ((0.2, -0.22, "#c93f33", 0.036), (0.15, 0.2, "#c93f33", 0.034), (0.24, 0.24, "#c93f33", 0.032)):
        m.cyl(s, s, 0.012, (rr * math.cos(mid + da), y + 0.045, rr * math.sin(mid + da)), c, 0.004, 0.4, seg=16)
    for rr, da in ((0.24, 0.0), (0.1, 0.05), (0.19, 0.02)):
        m.box((0.035, 0.008, 0.012), (rr * math.cos(mid + da), y + 0.045, rr * math.sin(mid + da)), "#4f9d4a", 0.003, 0.5, rot=(0, rr * 900, 0))


@prop("pizza", "피자", movable=True, version=V, grip=[0, 0.03, 0.3], use=[0.2, 0.08, 0.1])
def pizza(m):
    m.cyl(0.37, 0.36, 0.025, (0, 0.0125, 0), WOOD, 0.008, 0.55, seg=48)
    m.box((0.1, 0.022, 0.2), (0, 0.0125, -0.42), WOOD, 0.008, 0.55)
    for i in range(6):
        m.joint(f"s{i}", (0, 0, 0))
        _slice(m, i * 60, 60)
    m.root()


@prop("pizza_slice", "피자 조각", movable=True, version=V, grip=[0, 0.02, -0.2], use=[0, 0.04, 0.12])
def pizza_slice(m):
    m.joint("slice", (0, 0, 0))
    _slice(m, -120, 60, y=0.0)
    m.root()
    # 뾰족한 쪽이 앞(+z)이 되게: 꼭짓점을 [0,0,.16] 으로 옮긴다
    for key, (verts, _faces) in m.buf.items():
        for v in verts:
            v.y -= 0.16


@prop("bag", "가방", movable=True, version=V, grip=[0, 0.5, -0.02], use=[0, 0.3, 0.1],
      openable={"node": "flap", "axis": "x", "openDeg": -100})
def bag(m):
    m.box((0.38, 0.42, 0.2), (0, 0.22, 0), "#e4564f", 0.075, 0.85, seg=4)
    m.box((0.3, 0.19, 0.07), (0, 0.15, 0.115), "#c9443e", 0.03, 0.85, seg=3)
    m.box((0.22, 0.014, 0.012), (0, 0.225, 0.152), YEL, 0.004, 0.4)
    m.torus(0.05, 0.013, (0, 0.445, -0.03), "#8f2f2b", 0.8, rot=(90, 0, 0), seg=20)
    for sx in (-1, 1):
        m.box((0.05, 0.36, 0.03), (sx * 0.11, 0.22, -0.115), "#8f2f2b", 0.012, 0.85)
    m.joint("flap", (0, 0.4, -0.07))
    m.box((0.37, 0.07, 0.2), (0, 0.405, 0.015), "#f06a62", 0.032, 0.85, seg=3)
    m.box((0.05, 0.13, 0.02), (0, 0.35, 0.118), YEL, 0.008, 0.6)
    m.root()


@prop("phone", "휴대폰", movable=True, version=V, grip=[0, 0.12, -0.01], use=[0, 0.15, 0.02])
def phone(m):
    m.box((0.14, 0.27, 0.022), (0, 0.135, 0), "#2f3a55", 0.01, 0.3, seg=3)
    m.box((0.122, 0.24, 0.003), (0, 0.137, 0.0115), "#7fd0f5", 0.001, 0.1)
    for i, c in enumerate((RED, GREEN, YEL, BLUE, PINK, WHITE)):
        m.box((0.026, 0.026, 0.002), (-0.036 + 0.036 * (i % 3), 0.17 - 0.036 * (i // 3), 0.014), c, 0.0008, 0.3)
    m.box((0.05, 0.05, 0.008), (-0.032, 0.225, -0.0135), "#1c2436", 0.003, 0.25)
    m.cyl(0.013, 0.013, 0.006, (-0.032, 0.225, -0.019), "#0d1420", rot=(90, 0, 0), rough=0.1, seg=14)


@prop("teddy", "곰 인형", movable=True, version=V, grip=[0, 0.2, 0], use=[0, 0.4, 0.1])
def teddy(m):
    f, b = "#c98f5a", "#ecc79b"
    m.sph(0.13, (0, 0.15, 0), f, 0.95, scale=(1, 1.08, 0.85))
    m.sph(0.085, (0, 0.15, 0.055), b, 0.95, scale=(1, 1.1, 0.75))
    m.sph(0.118, (0, 0.355, 0.01), f, 0.95, scale=(1.08, 0.95, 0.95))
    m.sph(0.048, (0, 0.33, 0.115), b, 0.95, scale=(1.15, 0.85, 0.8))
    m.sph(0.017, (0, 0.348, 0.155), DARK, 0.3, seg=12)
    for sx in (-1, 1):
        m.sph(0.044, (sx * 0.09, 0.455, 0), f, 0.95, seg=14)
        m.sph(0.014, (sx * 0.043, 0.385, 0.113), DARK, 0.2, seg=12)
        m.sph(0.055, (sx * 0.145, 0.2, 0.04), f, 0.95, scale=(0.95, 1.4, 0.95), seg=14)
        m.sph(0.06, (sx * 0.085, 0.055, 0.1), f, 0.95, scale=(0.95, 0.9, 1.35), seg=14)
        m.sph(0.034, (sx * 0.085, 0.057, 0.175), b, 0.95, scale=(1, 1, 0.35), seg=12)
        m.sph(0.034, (sx * 0.04, 0.262, 0.1), RED, 0.6, scale=(1.3, 0.8, 0.5), seg=12)
    m.sph(0.016, (0, 0.262, 0.112), "#b93a34", 0.6, seg=10)


@prop("toy_car", "장난감 자동차", movable=True, version=V, grip=[0, 0.14, 0], use=[0, 0.14, 0], wheels=True)
def toy_car(m):
    m.box((0.2, 0.09, 0.4), (0, 0.095, 0), RED, 0.035, 0.25, seg=3)
    m.box((0.17, 0.09, 0.2), (0, 0.175, -0.02), "#ff8a80", 0.035, 0.25, seg=3)
    m.box((0.174, 0.05, 0.14), (0, 0.178, -0.02), "#bfe8ff", 0.012, 0.1)
    m.box((0.14, 0.05, 0.204), (0, 0.178, -0.02), "#bfe8ff", 0.012, 0.1)
    for sx in (-1, 1):
        m.sph(0.022, (sx * 0.065, 0.105, 0.198), "#fff3b0", 0.2, seg=10)
        for z in (-0.12, 0.12):
            m.cyl(0.052, 0.052, 0.04, (sx * 0.1, 0.052, z), DARK, 0.01, 0.7, rot=(0, 0, 90), seg=20)
            m.cyl(0.024, 0.024, 0.044, (sx * 0.1, 0.052, z), WHITE, 0.004, 0.3, rot=(0, 0, 90), seg=14)


@prop("trash_can", "쓰레기통", movable=True, version=V, grip=[0, 0.62, 0.2], use=[0, 0.72, 0],
      openable={"node": "lid", "axis": "x", "openDeg": -95})
def trash_can(m):
    m.lathe([(0, 0.0001), (0, 0.19), (0.02, 0.205), (0.6, 0.255), (0.63, 0.262), (0.65, 0.25), (0.6, 0.235), (0.06, 0.185), (0.05, 0.0001)], (0, 0, 0), "#5f8fb8", 0.45, seg=36)
    for y in (0.2, 0.42):
        m.torus(0.21 + y * 0.075, 0.012, (0, y, 0), "#4c779c", 0.45, seg=36)
    m.box((0.1, 0.03, 0.07), (0, 0.04, 0.215), DARK, 0.012)
    m.sph(0.1, (0.06, 0.52, 0.02), "#f3efe6", 0.9, scale=(1, 0.7, 1), seg=12)
    m.sph(0.09, (-0.09, 0.51, -0.04), YEL, 0.9, scale=(1, 0.7, 1), seg=12)
    m.joint("lid", (0, 0.65, -0.24))
    m.lathe([(0.64, 0.27), (0.66, 0.272), (0.7, 0.23), (0.735, 0.13), (0.745, 0.0001)], (0, 0, 0), "#4c779c", 0.4, seg=36)
    m.box((0.12, 0.035, 0.035), (0, 0.76, 0), "#355672", 0.014)
    m.root()


@prop("box", "종이 상자", movable=True, version=V, grip=[0.24, 0.24, 0], use=[0, 0.42, 0],
      openable={"node": "lid", "axis": "x", "openDeg": -120})
def box(m):
    t, w, h, d = 0.018, 0.5, 0.4, 0.42
    m.box((w, t, d), (0, t / 2, 0), CARD, 0.003, 0.85)
    for sx in (-1, 1):
        m.box((t, h, d), (sx * (w - t) / 2, h / 2, 0), CARD, 0.004, 0.85)
        m.box((0.16, 0.05, 0.003), (0, 0.24, sx * (d / 2 + 0.001)), CARD_D, 0.001, 0.85)
    for sz in (-1, 1):
        m.box((w, h, t), (0, h / 2, sz * (d - t) / 2), CARD, 0.004, 0.85)
        m.box((0.07, 0.16, 0.004), (0, h - 0.08, sz * (d / 2 + 0.001)), "#ecd9a8", 0.001, 0.4)
    m.joint("lid", (0, h, -d / 2))
    m.box((w + 0.004, t, d + 0.004), (0, h + t / 2, 0), "#d2a46c", 0.004, 0.85)
    m.box((0.07, 0.004, d + 0.006), (0, h + t + 0.001, 0), "#ecd9a8", 0.001, 0.4)
    m.root()


@prop("snowman", "눈사람", movable=False, version=V, grip=[0, 0.8, 0.3], use=[0, 1.1, 0.2],
      collision=[[[-0.42, 0, -0.42], [0.42, 1.5, 0.42]]])
def snowman(m):
    s = "#f3f8fd"
    m.sph(0.42, (0, 0.36, 0), s, 0.9, scale=(1, 0.9, 1), seg=32)
    for y in (0.5, 0.34):
        m.sph(0.026, (0, y, 0.405 if y > 0.4 else 0.418), DARK, 0.4, seg=12)
    for sx in (-1, 1):
        m.cyl(0.013, 0.018, 0.42, (sx * 0.52, 0.72, 0.02), "#7a5236", rough=0.8, rot=(0, 0, -sx * 58), seg=8)
        m.cyl(0.008, 0.011, 0.13, (sx * 0.64, 0.84, 0.02), "#7a5236", rough=0.8, rot=(0, 0, -sx * 12), seg=8)
    m.joint("head", (0, 0.72, 0))
    m.sph(0.29, (0, 0.92, 0), s, 0.9, scale=(1, 0.95, 1), seg=28)
    m.cyl(0.006, 0.034, 0.24, (0, 0.92, 0.38), "#ff8a1f", rough=0.5, rot=(90, 0, 0), seg=14)
    for sx in (-1, 1):
        m.sph(0.03, (sx * 0.1, 1.0, 0.262), DARK, 0.25, seg=14)
    for i in range(5):
        a = math.radians(-36 + 18 * i)
        m.sph(0.016, (0.13 * math.sin(a), 0.86 - 0.06 * math.cos(a) + 0.03, 0.275 - 0.01 * abs(i - 2)), DARK, 0.4, seg=10)
    m.torus(0.235, 0.055, (0, 0.7, 0), RED, 0.95, seg=32, sub=10)
    m.box((0.11, 0.3, 0.045), (0.16, 0.55, 0.3), RED, 0.02, 0.95, rot=(-12, 14, 6))
    m.cyl(0.2, 0.17, 0.2, (0, 1.24, 0), "#3a4a78", 0.02, 0.9, seg=28)
    m.torus(0.175, 0.04, (0, 1.15, 0), "#5a6fae", 0.95, seg=28)
    m.sph(0.055, (0, 1.37, 0), WHITE, 0.95, seg=14)
    m.root()


@prop("banana_peel", "바나나 껍질", movable=True, version=V, grip=[0, 0.05, 0], use=[0, 0.05, 0], collision=[])
def banana_peel(m):
    m.cyl(0.02, 0.028, 0.07, (0, 0.06, 0), "#b98a2a", rough=0.6, seg=12)
    for i in range(4):
        a = math.radians(45 + 90 * i + (8 if i % 2 else -6))
        for k, (r, y, s) in enumerate(((0.03, 0.045, 0.036), (0.07, 0.036, 0.04), (0.115, 0.02, 0.038), (0.155, 0.012, 0.028), (0.18, 0.012, 0.014))):
            m.sph(s, (r * math.cos(a), y, r * math.sin(a)), "#ffd93d" if k < 4 else "#8f6a22", 0.5, scale=(1, 0.36, 1), seg=12)


@prop("puddle", "물웅덩이", movable=False, version=V, grip=[0, 0, 0], use=[0, 0, 0], collision=[])
def puddle(m):
    for x, z, r in ((0, 0, 0.38), (0.28, 0.1, 0.22), (-0.27, -0.08, 0.24), (0.05, 0.24, 0.2)):
        m.cyl(r, r, 0.006, (x, 0.0052 + r * 0.004, z), "#9fd2ee", 0.002, 0.04, seg=40)


@prop("bench", "벤치", movable=False, version=V, use=[0, 0.5, 0.02], grip=[0, 0.8, -0.2],
      collision=[[[-0.8, 0, -0.28], [0.8, 0.48, 0.28]], [[-0.8, 0.48, -0.3], [0.8, 0.98, -0.18]]])
def bench(m):
    for i in range(4):
        m.box((1.6, 0.045, 0.115), (0, 0.465, -0.18 + i * 0.128), WOOD, 0.015, 0.6)
    for y in (0.66, 0.8, 0.94):
        m.box((1.6, 0.11, 0.04), (0, y, -0.25 - (y - 0.66) * 0.14), WOOD, 0.015, 0.6)
    for sx in (-0.66, 0.66):
        m.box((0.06, 0.44, 0.06), (sx, 0.22, 0.17), "#3f5a52", 0.02, 0.4)
        m.box((0.06, 0.98, 0.06), (sx, 0.49, -0.21), "#3f5a52", 0.02, 0.4, rot=(-6, 0, 0))
        m.box((0.06, 0.05, 0.5), (sx, 0.42, 0), "#3f5a52", 0.02, 0.4)


@prop("slide", "미끄럼틀", movable=False, version=V, use=[0, 1.35, -0.75], grip=[0.3, 1.8, -0.75],
      collision=[[[-0.42, 0, -1.25], [0.42, 1.35, 0.2]], [[-0.4, 0, 0.2], [0.4, 0.75, 1.5]]])
def slide(m):
    m.box((0.76, 0.07, 0.62), (0, 1.32, -0.78), YEL, 0.02, 0.5)
    for sx in (-1, 1):
        for z in (-1.05, -0.5):
            m.cyl(0.04, 0.04, 1.32, (sx * 0.34, 0.66, z), BLUE, rough=0.4)
            m.cyl(0.03, 0.03, 0.62, (sx * 0.34, 1.64, z), BLUE, rough=0.4)
        m.cyl(0.032, 0.032, 0.6, (sx * 0.34, 1.94, -0.78), RED, rough=0.4, rot=(90, 0, 0))
        m.box((0.05, 0.06, 1.4), (sx * 0.3, 0.68, -1.32), BLUE, 0.015, 0.4, rot=(-70, 0, 0))
    for i in range(5):
        m.cyl(0.026, 0.026, 0.6, (0, 0.18 + i * 0.255, -1.52 + i * 0.093), RED, rough=0.4, rot=(0, 0, 90))
    n = 14  # 완만하게 휘어 내려오는 미끄럼판
    pts = [(1.34 * (1 - (i / n)) ** 1.35 + 0.16 * (i / n), -0.48 + 1.95 * (i / n)) for i in range(n + 1)]
    for (y0, z0), (y1, z1) in zip(pts, pts[1:]):
        ln, a = math.hypot(y1 - y0, z1 - z0), math.degrees(math.atan2(y0 - y1, z1 - z0))
        c = (0, (y0 + y1) / 2, (z0 + z1) / 2)
        m.box((0.6, 0.04, ln + 0.03), c, RED, 0.008, 0.25, rot=(a, 0, 0))
        for sx in (-1, 1):
            m.box((0.05, 0.17, ln + 0.03), (sx * 0.31, c[1] + 0.06, c[2]), "#c9443e", 0.015, 0.3, rot=(a, 0, 0))
    m.box((0.5, 0.16, 0.06), (0, 0.08, 1.4), BLUE, 0.02, 0.4)


@prop("swing", "그네", movable=False, version=V, use=[0, 0.55, 0], grip=[0.24, 1.2, 0],
      collision=[[[-1.25, 0, -0.75], [-1.05, 2.4, 0.75]], [[1.05, 0, -0.75], [1.25, 2.4, 0.75]]], pendulum="seat")
def swing(m):
    for sx in (-1, 1):
        for sz in (-1, 1):
            m.cyl(0.05, 0.05, 2.52, (sx * 1.15, 1.22, sz * 0.36), GREEN, rough=0.4, rot=(-sz * 16.5, 0, 0))
        m.sph(0.08, (sx * 1.15, 2.42, 0), YEL, 0.4)
    m.cyl(0.05, 0.05, 2.4, (0, 2.42, 0), GREEN, rough=0.4, rot=(0, 0, 90))
    m.joint("seat", (0, 2.42, 0))
    m.box((0.62, 0.05, 0.28), (0, 0.53, 0), RED, 0.02, 0.6)
    for sx in (-1, 1):
        m.cyl(0.013, 0.013, 1.86, (sx * 0.27, 1.48, 0), STEEL, rough=0.3, seg=10)
    m.root()


@prop("school_desk", "학생 책상", movable=True, version=V, use=[0, 0.78, 0], grip=[0, 0.74, 0.24],
      collision=[[[-0.42, 0.55, -0.27], [0.42, 0.76, 0.27]]])
def school_desk(m):
    m.box((0.84, 0.05, 0.54), (0, 0.735, 0), "#e6bd86", 0.02, 0.5)
    m.box((0.76, 0.13, 0.46), (0, 0.64, 0), "#8fa7bd", 0.02, 0.5)
    for sx in (-1, 1):
        for sz in (-1, 1):
            m.cyl(0.022, 0.022, 0.6, (sx * 0.36, 0.3, sz * 0.2), STEEL, rough=0.3)
        m.cyl(0.018, 0.018, 0.4, (sx * 0.36, 0.09, 0), STEEL, rough=0.3, rot=(90, 0, 0))


@prop("shop_shelf", "상품 진열대", movable=False, version=V, use=[0, 0.95, 0.2], grip=[0, 0.95, 0.3],
      collision=[[[-0.8, 0, -0.3], [0.8, 1.75, 0.3]]])
def shop_shelf(m):
    m.box((1.6, 1.75, 0.05), (0, 0.88, -0.26), "#f3efe6", 0.015)
    for sx in (-1, 1):
        m.box((0.05, 1.75, 0.56), (sx * 0.78, 0.88, 0), "#e2dccf", 0.015)
    cols = (RED, YEL, BLUE, GREEN, PINK, "#7c6ee6", "#ff9b52", MINT)
    for r, y in enumerate((0.12, 0.52, 0.92, 1.32)):
        m.box((1.56, 0.04, 0.54), (0, y, 0), WHITE, 0.012, 0.4)
        m.box((1.56, 0.06, 0.012), (0, y - 0.005, 0.275), RED if r % 2 else BLUE, 0.004, 0.5)
        for i in range(8):
            x, c = -0.68 + i * 0.195, cols[(i // 2 + r * 3) % 8]
            if (r + i // 2) % 3 == 0:
                m.cyl(0.05, 0.055, 0.2, (x, y + 0.125, 0.1), c, 0.01, 0.35, seg=14)
                m.cyl(0.022, 0.03, 0.05, (x, y + 0.245, 0.1), WHITE, 0.004, seg=10)
            elif (r + i // 2) % 3 == 1:
                m.box((0.14, 0.24, 0.12), (x, y + 0.14, 0.1), c, 0.012, 0.6)
                m.box((0.09, 0.08, 0.004), (x, y + 0.16, 0.162), WHITE, 0.001, 0.6)
            else:
                m.sph(0.08, (x, y + 0.09, 0.1), c, 0.45, scale=(1, 0.9, 1), seg=12)


@prop("register_counter", "계산대", movable=False, version=V, use=[0.3, 1.0, 0.1], grip=[0, 0.96, 0.33],
      collision=[[[-0.85, 0, -0.32], [0.85, 0.97, 0.32]]])
def register_counter(m):
    m.box((1.7, 0.88, 0.6), (0, 0.45, 0), "#7fb8a8", 0.04, 0.6)
    m.box((1.5, 0.5, 0.02), (0, 0.45, 0.305), "#a9d8ca", 0.008, 0.6)
    m.box((1.78, 0.08, 0.7), (0, 0.93, 0), WOOD, 0.025, 0.45)
    m.box((0.42, 0.16, 0.36), (-0.4, 1.05, -0.04), "#e9ecef", 0.03, 0.4)
    m.box((0.36, 0.26, 0.04), (-0.4, 1.27, -0.08), DARK, 0.014, 0.3, rot=(-14, 0, 0))
    m.box((0.3, 0.2, 0.006), (-0.4, 1.272, -0.055), "#7fd0f5", 0.002, 0.1, rot=(-14, 0, 0))
    for i in range(12):
        m.box((0.05, 0.02, 0.04), (-0.5 + 0.066 * (i % 4), 1.138, 0.0 + 0.05 * (i // 4)), WHITE if i % 5 else RED, 0.006)
    for i, c in enumerate((RED, YEL, GREEN, PINK)):
        m.cyl(0.05, 0.045, 0.14, (0.35 + i * 0.13, 1.04, -0.14), "#dff1f6", 0.01, 0.15, seg=16)
        m.sph(0.036, (0.35 + i * 0.13, 1.09, -0.14), c, 0.3, seg=10)


@prop("round_table", "둥근 식탁", movable=False, version=V, use=[0, 0.8, 0], grip=[0, 0.78, 0.44],
      collision=[[[-0.42, 0.66, -0.42], [0.42, 0.78, 0.42]], [[-0.1, 0, -0.1], [0.1, 0.7, 0.1]]])
def round_table(m):
    m.cyl(0.46, 0.46, 0.05, (0, 0.755, 0), WHITE, 0.02, 0.35, seg=48)
    m.lathe([(0.725, 0.47), (0.735, 0.485), (0.6, 0.5), (0.58, 0.495)], (0, 0, 0), RED, 0.9, seg=48)
    m.cyl(0.05, 0.06, 0.7, (0, 0.37, 0), DARK, rough=0.4)
    m.lathe([(0, 0.0001), (0, 0.27), (0.02, 0.27), (0.05, 0.08), (0.06, 0.0001)], (0, 0, 0), DARK, 0.4, seg=32)


@prop("street_lamp", "가로등", movable=False, version=V, use=[0, 1.2, 0], grip=[0.06, 1.1, 0.06],
      collision=[[[-0.14, 0, -0.14], [0.14, 3.2, 0.14]]], light=[0, 3.05, 0])
def street_lamp(m):
    c = "#3f5a52"
    m.lathe([(0, 0.0001), (0, 0.17), (0.06, 0.17), (0.12, 0.1), (0.3, 0.075), (0.34, 0.06), (0.34, 0.0001)], (0, 0, 0), c, 0.4)
    m.cyl(0.042, 0.055, 2.5, (0, 1.55, 0), c, rough=0.4)
    m.cyl(0.13, 0.07, 0.1, (0, 2.84, 0), c, rough=0.4)
    m.lathe([(2.88, 0.115), (2.95, 0.16), (3.08, 0.18), (3.2, 0.15), (3.24, 0.0001)], (0, 0, 0), "#fff0c2", 0.25, seg=24)
    m.cyl(0.02, 0.21, 0.13, (0, 3.29, 0), c, rough=0.4)
    m.sph(0.035, (0, 3.38, 0), c, 0.4, seg=12)


@prop("car", "자동차", movable=False, version=V, use=[0, 1.0, 1.0], grip=[-0.9, 0.95, 0.1],
      collision=[[[-0.86, 0, -1.75], [0.86, 0.95, 1.75]], [[-0.72, 0.95, -1.05], [0.72, 1.5, 0.75]]], light=[0, 0.7, 1.8])
def car(m):
    c, d = "#4fa3d8", "#3a86b8"
    m.box((1.68, 0.56, 3.4), (0, 0.62, 0), c, 0.2, 0.25, seg=5)
    m.box((1.72, 0.2, 3.44), (0, 0.4, 0), d, 0.09, 0.4, seg=3)
    m.box((1.42, 0.62, 1.86), (0, 1.13, -0.16), c, 0.24, 0.25, seg=5)
    m.box((1.46, 0.36, 1.3), (0, 1.16, -0.16), "#20303f", 0.12, 0.08, seg=3)
    m.box((1.16, 0.36, 1.9), (0, 1.16, -0.16), "#20303f", 0.12, 0.08, seg=3)
    m.box((0.07, 0.42, 1.36), (0, 1.16, -0.16), c, 0.02, 0.25)
    for sx in (-1, 1):
        m.box((0.08, 0.4, 0.1), (sx * 0.7, 1.16, -0.1), c, 0.02, 0.25)
        m.sph(0.13, (sx * 0.58, 0.68, 1.62), "#fff6d8", 0.12, scale=(1, 1, 0.6))
        m.box((0.24, 0.12, 0.06), (sx * 0.62, 0.7, -1.7), RED, 0.03, 0.2)
        m.box((0.16, 0.1, 0.1), (sx * 0.86, 0.98, 0.55), c, 0.04, 0.25)
        m.box((0.02, 0.035, 0.16), (sx * 0.845, 0.72, -0.05), STEEL, 0.008, 0.2)
        for z in (-1.05, 1.05):
            m.cyl(0.33, 0.33, 0.22, (sx * 0.74, 0.33, z), "#23262c", 0.05, 0.85, rot=(0, 0, 90), seg=32)
            m.cyl(0.18, 0.18, 0.235, (sx * 0.74, 0.33, z), "#d7dde4", 0.02, 0.2, rot=(0, 0, 90), seg=24)
    m.box((0.9, 0.12, 0.05), (0, 0.42, 1.71), WHITE, 0.03, 0.3)
    m.box((0.5, 0.1, 0.02), (0, 0.5, -1.73), WHITE, 0.01, 0.4)


def _door(m, w, h, leaf, trim, back, glass=None, mat=None):
    """문틀 + 여닫는 문짝 + 뒤편 복도(열었을 때 벽이 보이지 않게)"""
    m.box((w, h, 0.012), (0, h / 2, -0.01), back, 0.0, 0.95)
    m.box((w, 0.012, 0.16), (0, 0.004, 0.06), "#b9a88c", 0.002, 0.8)
    for sx in (-1, 1):
        m.box((0.11, h + 0.1, 0.14), (sx * (w / 2 + 0.05), h / 2 + 0.05, 0.05), trim, 0.025, 0.5)
    m.box((w + 0.21, 0.11, 0.14), (0, h + 0.05, 0.05), trim, 0.025, 0.5)
    m.joint("leaf", (-w / 2, 0, 0.07))
    m.box((w - 0.015, h - 0.02, 0.055), (0, h / 2, 0.07), leaf, 0.012, 0.5)
    for y, ph in ((h * 0.27, h * 0.36), (h * 0.72, h * 0.38)):
        for z in (0.1, 0.04):
            if glass and y > h / 2:
                m.box((w * 0.62, ph, 0.008), (0, y, z), glass, 0.004, 0.1)
            else:
                m.box((w * 0.66, ph, 0.012), (0, y, z), leaf, 0.006, 0.55)
                m.box((w * 0.54, ph - w * 0.12, 0.016), (0, y, z), trim, 0.006, 0.6)
    for z in (0.135, 0.005):
        m.sph(0.045, (w / 2 - 0.1, h * 0.46, z), "#e5bd4f", 0.2, seg=14)
    m.root()


@prop("room_door", "방문", movable=False, version=V, grip=[0.45, 1.06, 0.15], use=[0, 1.2, 0.1], openable={"node": "leaf", "axis": "y", "openDeg": -122}, collision=[])
def room_door(m):
    _door(m, 1.12, 2.35, "#e9c792", WHITE, "#8d8577")


@prop("front_door", "현관문", movable=False, version=V, grip=[0.45, 1.06, 0.15], use=[0, 1.2, 0.1], openable={"node": "leaf", "axis": "y", "openDeg": -122}, collision=[])
def front_door(m):
    _door(m, 1.12, 2.35, "#5f94bd", WHITE, "#7a6a55", glass="#aee0ff")
    m.box((1.5, 0.05, 0.6), (0, 0.022, 0.42), "#c9c4bb", 0.015, 0.9)


@prop("umbrella", "우산", movable=True, version=V, grip=[0, 0.16, 0], use=[0, 0.16, 0], collision=[])
def umbrella(m):
    m.cyl(0.013, 0.013, 1.12, (0, 0.6, 0), STEEL, rough=0.3, seg=12)
    m.torus(0.045, 0.017, (0.045, 0.045, 0), WOOD_D, 0.5, rot=(90, 0, 0), arc=180, seg=14)
    m.cyl(0.02, 0.02, 0.14, (0, 0.12, 0), WOOD_D, rough=0.5, seg=12)
    n = 8
    import bmesh
    for i in range(n):
        bm = bmesh.new()
        rows = []
        for j in range(7):
            t = j / 6 * 1.12
            rows.append([bm.verts.new((0.78 * math.sin(t) * math.cos(2 * math.pi * (i + k / 4) / n) * (1 - 0.045 * math.sin(math.pi * k / 4) * j / 6),
                                       -0.78 * math.sin(t) * math.sin(2 * math.pi * (i + k / 4) / n) * (1 - 0.045 * math.sin(math.pi * k / 4) * j / 6),
                                       0.56 * math.cos(t) - 0.24 + (0.02 * math.sin(math.pi * k / 4) * j / 6))) for k in range(5)])
        for a, b in zip(rows, rows[1:]):
            for k in range(4):
                bm.faces.new((a[k], b[k], b[k + 1], a[k + 1]))
        for f in list(bm.faces):  # 안쪽 면(아래에서 보이는 쪽)
            bm.faces.new([bm.verts.new(v.co - v.co.normalized() * 0.004) for v in f.verts][::-1])
        m._add(bm, m.mat(RED if i % 2 else "#fff3e0", 0.6), (0, 0.86, 0), (0, 0, 0), 40)
    m.cyl(0.006, 0.016, 0.07, (0, 1.2, 0), STEEL, rough=0.3, seg=10)


# ══════════════════════════════════════════════════════════ 배경 도구
def room(m, half, back, front, h, color, trim=WHITE, wainscot=None):
    """벽 네 면. 카메라가 뒤로 가면 렌더러가 그 벽만 숨기므로 어느 방향에서도 찍을 수 있다."""
    for node, size, pos in (("wall_back", (2 * half + 0.3, h, 0.14), (0, h / 2, back - 0.07)),
                            ("wall_front", (2 * half + 0.3, h, 0.14), (0, h / 2, front + 0.07)),
                            ("wall_left", (0.14, h, front - back), (-half - 0.07, h / 2, (front + back) / 2)),
                            ("wall_right", (0.14, h, front - back), (half + 0.07, h / 2, (front + back) / 2))):
        m.joint(node, (0, 0, 0))
        m.box(size, pos, color, 0.0, 0.9)
        strips(m, node, half, back, front, trim, wainscot)
    m.root()


def strips(m, node, half, back, front, trim, wainscot):
    s = {"wall_back": 1, "wall_front": -1, "wall_left": 1, "wall_right": -1}[node]
    def strip(h, y, t, c):
        if node in ("wall_back", "wall_front"):
            m.box((2 * half, h, t), (0, y, (back if s > 0 else front) + s * t / 2), c, 0.01, 0.6)
        else:
            m.box((t, h, front - back), (-s * half + s * t / 2, y, (front + back) / 2), c, 0.01, 0.6)
    strip(0.14, 0.07, 0.04, trim)
    if wainscot:
        strip(0.85, 0.56, 0.022, wainscot)
        strip(0.06, 1.0, 0.035, trim)


def on_wall(m, node, half, back, front):
    """벽 위 좌표 (가로 u, 높이 y, 벽에서 나온 거리 d, 크기 w×h×t) → 상자"""
    m.joint(node, (0, 0, 0))
    def put(u, y, d, size, color, r=0.012, rough=0.5):
        w, h, t = size
        if node == "wall_back":
            m.box((w, h, t), (u, y, back + d), color, r, rough)
        elif node == "wall_front":
            m.box((w, h, t), (u, y, front - d), color, r, rough)
        elif node == "wall_left":
            m.box((t, h, w), (-half + d, y, u), color, r, rough)
        else:
            m.box((t, h, w), (half - d, y, u), color, r, rough)
    return put


def window_on(put, u, y, w=1.3, h=1.2, curtain=None):
    put(u, y, 0.03, (w + 0.14, h + 0.14, 0.05), WHITE, 0.025)
    put(u, y, 0.05, (w, h, 0.02), "#aee0ff", 0.004, 0.1)
    put(u, y, 0.064, (0.045, h, 0.03), WHITE, 0.008)
    put(u, y, 0.064, (w, 0.045, 0.03), WHITE, 0.008)
    if curtain:
        for sx in (-1, 1):
            put(u + sx * (w / 2 + 0.02), y - 0.05, 0.11, (0.26, h + 0.3, 0.07), curtain, 0.03, 0.95)
        put(u, y + h / 2 + 0.14, 0.12, (w + 0.6, 0.05, 0.05), WOOD_D, 0.02)


def solid(m, lo, hi):
    """카메라가 뒤로 들어가면 안 되는 덩어리(건물·나무). 자동 카메라가 이 앞까지만 물러난다"""
    m.__dict__.setdefault("occ", []).append([[round(v, 3) for v in lo], [round(v, 3) for v in hi]])


def tree(m, x, z, s):
    """잎 덩어리 여러 개로 된 나무"""
    m.cyl(0.1 * s, 0.17 * s, 1.0 * s, (x, 0.5 * s, z), "#8a5a3b", rough=0.85, seg=14)
    for a in (0.6, 2.6, 4.6):
        m.cyl(0.035 * s, 0.06 * s, 0.5 * s, (x + 0.13 * s * math.cos(a), 1.02 * s, z + 0.13 * s * math.sin(a)), "#8a5a3b", rough=0.85, seg=8, rot=(28 * math.sin(a), 0, -28 * math.cos(a)))
    k = 16
    for i in range(k):
        t = (i + 0.5) / k
        y, a = 1 - 2 * t, i * 2.39996 + x * 1.7
        r = math.sqrt(1 - y * y)
        size = (0.36 + 0.1 * math.sin(i * 4.1 + z)) * s
        m.sph(size, (x + 0.5 * s * r * math.cos(a), (1.55 + 0.5 * y) * s, z + 0.5 * s * r * math.sin(a)), ("#4f9d5b", "#5aa865", "#63b06a")[(i * 7) % 3], 0.85, scale=(1, 0.88, 1), seg=12)
    solid(m, (x - 0.8 * s, 0.9 * s, z - 0.8 * s), (x + 0.8 * s, 2.4 * s, z + 0.8 * s))
    solid(m, (x - 0.16 * s, 0, z - 0.16 * s), (x + 0.16 * s, 1.0 * s, z + 0.16 * s))


def bush(m, x, z, s=1.0, c="#63b06a"):
    for dx, r in ((0, 0.3), (0.3, 0.22), (-0.28, 0.2)):
        m.sph(r * s, (x + dx * s, r * s * 0.75, z + 0.06 * dx), c, 0.85, seg=14)


def flowers(m, x, z, n=6, r=0.35):
    for i in range(n):
        a = i * 2.4
        px, pz = x + r * math.sqrt(i / n) * math.cos(a), z + r * math.sqrt(i / n) * math.sin(a)
        m.cyl(0.008, 0.008, 0.16, (px, 0.08, pz), "#5aa865", rough=0.8, seg=6)
        m.sph(0.045, (px, 0.17, pz), (PINK, YEL, WHITE, "#b9a6e8")[i % 4], 0.7, scale=(1, 0.6, 1), seg=10)


def clouds(m, spots):
    for x, y, z in spots:
        for dx, r in ((0, 0.9), (0.95, 0.62), (-0.95, 0.6)):
            m.sph(r, (x + dx, y, z), WHITE, 1.0, scale=(1, 0.6, 0.6), seg=14)


def building(m, x, z, w, h, d, color, face=1, door=None, awning=None, windows=2, floors=2, roof="#8a6f62"):
    """상자형 건물. face=1 이면 +z 쪽이 앞."""
    m.box((w, h, d), (x, h / 2, z), color, 0.04, 0.85)
    solid(m, (x - w / 2, 0, z - d / 2 - 0.1), (x + w / 2, h, z + d / 2 + 0.1))
    m.box((w + 0.16, 0.16, d + 0.16), (x, h + 0.06, z), roof, 0.04, 0.7)
    fz = z + face * d / 2
    for f in range(floors):
        y = h * (f + 0.62) / floors
        if f == 0 and (door or awning):
            continue
        for i in range(windows):
            wx = x + (i - (windows - 1) / 2) * w / windows
            m.box((0.82, 0.95, 0.07), (wx, y, fz + face * 0.02), WHITE, 0.03)
            m.box((0.68, 0.8, 0.03), (wx, y, fz + face * 0.055), "#aee0ff", 0.008, 0.1)
            m.box((0.035, 0.8, 0.02), (wx, y, fz + face * 0.075), WHITE, 0.006)
            m.box((0.94, 0.09, 0.16), (wx, y - 0.54, fz + face * 0.06), WHITE, 0.025)
    if door:
        m.box((1.06, 2.2, 0.08), (x + w * 0.28, 1.1, fz + face * 0.02), WHITE, 0.03)
        m.box((0.88, 2.06, 0.06), (x + w * 0.28, 1.05, fz + face * 0.05), door, 0.03)
        m.sph(0.045, (x + w * 0.28 + 0.32, 1.05, fz + face * 0.1), YEL, 0.2, seg=12)
    if awning:
        ww = w * (0.52 if door else 0.86)
        cx = x - (w * 0.2 if door else 0)
        m.box((ww, 1.5, 0.05), (cx, 1.25, fz + face * 0.03), WHITE, 0.03)
        m.box((ww - 0.16, 1.34, 0.03), (cx, 1.25, fz + face * 0.06), "#aee0ff", 0.01, 0.1)
        n = max(4, round(ww / 0.32))
        for i in range(n):
            m.box((ww / n, 0.05, 0.75), (cx - ww / 2 + (i + 0.5) * ww / n, 2.3, fz + face * 0.32), awning if i % 2 else WHITE, 0.012, 0.8, rot=(face * 24, 0, 0))
        m.box((ww * 0.8, 0.36, 0.08), (cx, 2.72, fz + face * 0.05), awning, 0.04, 0.6)
        for i in range(4):  # 글자 대신 도형 간판(특정 상호 없음)
            m.sph(0.07, (cx - 0.3 + i * 0.2, 2.72, fz + face * 0.1), WHITE, 0.5, scale=(1, 1 if i % 2 else 0.5, 0.3), seg=10)


def fence(m, x0, z0, x1, z1, color="#f4f2ee", h=0.6, gap=0.42):
    n = max(1, round(math.hypot(x1 - x0, z1 - z0) / gap))
    yaw = math.degrees(math.atan2(-(z1 - z0), x1 - x0))
    for i in range(n + 1):
        m.box((0.16, h, 0.06), (x0 + (x1 - x0) * i / n, h / 2, z0 + (z1 - z0) * i / n), color, 0.025, 0.6, rot=(0, yaw, 0))
    for y in (h * 0.35, h * 0.75):
        m.box((math.hypot(x1 - x0, z1 - z0), 0.07, 0.04), ((x0 + x1) / 2, y, (z0 + z1) / 2), color, 0.015, 0.6, rot=(0, yaw, 0))


# ══════════════════════════════════════════════════════════ 배경
def bg_street(m, building=building, bush=bush, clouds=clouds):
    m.box((34, 0.1, 40), (0, -0.056, 0), "#a9b08f", 0.0, 0.95)
    m.box((30, 0.012, 3.6), (0, 0.0, 2.6), ASPHALT, 0.0, 0.92)          # 차도 z .8~4.4
    for z0, z1 in ((-1.5, 0.8), (4.4, 6.1)):
        m.box((30, 0.03, z1 - z0), (0, 0.0, (z0 + z1) / 2), PAVE, 0.0, 0.9)
        for i in range(30):
            m.box((0.014, 0.004, z1 - z0), (-14.5 + i, 0.0155, (z0 + z1) / 2), CURB, 0.0, 0.9)
    for z in (0.8, 4.4):
        for i in range(24):
            m.box((1.2, 0.09, 0.14), (-14.4 + i * 1.25, 0.015, z), CURB, 0.03, 0.8)
    for i in range(12):                                                   # 중앙선
        m.box((1.1, 0.004, 0.1), (-13.6 + i * 2.4, 0.0075, 2.6), "#f6d55c", 0.0, 0.8)
    for i in range(6):                                                    # 건널목
        m.box((0.32, 0.005, 3.1), (-3.6 + i * 0.6, 0.0085, 2.6), WHITE, 0.0, 0.8)
    m.cyl(0.36, 0.36, 0.006, (2.5, 0.009, 2.0), "#555a66", 0.002, 0.6, seg=36)
    m.torus(0.27, 0.012, (2.5, 0.011, 2.0), "#474b55", 0.6)
    # 골목 바닥
    m.box((1.9, 0.02, 6.6), (2.05, 0.0, -4.7), "#bcb5a6", 0.0, 0.92)
    for i in range(9):
        m.box((1.9, 0.004, 0.014), (2.05, 0.011, -1.7 - i * 0.7), CURB, 0.0, 0.9)
    building(m, -3.4, -3.6, 4.2, 4.6, 4.0, "#f2cfa0", awning=RED, door="#7a9a6a", floors=2, windows=3)
    building(m, -0.2, -3.7, 2.4, 3.7, 4.0, "#cfe0ea", door="#c9745c", awning=None, floors=2, windows=2, roof="#5f7f95")
    building(m, 4.75, -3.7, 3.3, 4.9, 4.0, BRICK, awning="#4f9d8a", floors=2, windows=2, roof="#7c4d40")
    building(m, 8.6, -3.5, 4.0, 3.6, 4.0, "#e6d3ef", door=BLUE, floors=2, windows=3, roof="#7a6a95")
    building(m, -7.9, -3.6, 4.4, 3.9, 4.0, "#d8e6c4", door="#a8713f", floors=2, windows=3, roof="#6f8a55")
    building(m, 2.05, -9.6, 5.5, 4.4, 2.6, "#e8dcc6", floors=2, windows=3)
    # 건너편(뒤로 돌아 찍을 때 보인다)
    building(m, -5.2, 8.6, 5.0, 3.8, 3.4, "#f6dfe4", face=-1, awning="#7c6ee6", floors=2, windows=3, roof="#a06f80")
    building(m, 0.6, 8.7, 4.6, 4.6, 3.4, "#fbe8b8", face=-1, door="#4a86d8", awning=GREEN, floors=2, windows=3, roof="#b08a4a")
    building(m, 5.8, 8.6, 4.6, 3.5, 3.4, "#cfe8e2", face=-1, awning="#ff9b52", floors=2, windows=3, roof="#5f8f88")
    # 전봇대와 전선, 골목 담장 소품
    m.cyl(0.075, 0.095, 5.0, (0.94 + 0.02, 2.5, -1.28), "#8d8a84", rough=0.85)
    m.box((1.1, 0.09, 0.09), (0.96, 4.6, -1.28), "#8d8a84", 0.02, 0.8)
    m.box((0.02, 1.1, 0.5), (1.08, 1.5, -3.4), YEL, 0.004, 0.8)
    m.sph(0.14, (1.095, 1.55, -3.4), RED, 0.8, scale=(0.1, 1, 1))
    for x, z in ((-5.9, 5.4), (3.4, 5.4)):
        m.box((0.9, 0.36, 0.5), (x, 0.18, z), "#b98f6a", 0.03, 0.8)
        bush(m, x, z, 0.9)
    clouds(m, ((-9, 11, -22), (7, 12.5, -24), (0, 13, 24), (18, 11, 6), (-18, 11, 4)))


def park_far(m):
    for i, (x, w, h, c) in enumerate(((-12, 3, 4.6, "#dfe6ea"), (-7.5, 3.4, 6.0, "#ead9d2"), (-2.5, 3, 5.0, "#dbe5d6"), (3, 3.6, 6.6, "#e6dfee"), (8.5, 3.2, 5.2, "#efe5cf"), (13, 3, 6.2, "#d6e2ea"))):
        m.box((w, h, 2), (x, h / 2, -14 - (i % 2)), c, 0.05, 0.95)
    for i, (x, w, h, c) in enumerate(((-10, 3.2, 5.4, "#ead9d2"), (-4, 3, 4.6, "#dfe6ea"), (2, 3.4, 6, "#efe5cf"), (8, 3, 5, "#dbe5d6"))):
        m.box((w, h, 2), (x, h / 2, 15 + (i % 2)), c, 0.05, 0.95)
        solid(m, (x - w / 2, 0, 14 + (i % 2)), (x + w / 2, h, 16 + (i % 2)))


def bg_park(m, tree=tree, bush=bush, flowers=flowers, fence=fence, far=park_far):
    m.box((44, 0.1, 44), (0, -0.056, 0), "#a9d672", 0.0, 0.95)
    for i in range(110):
        r, a = 1.5 + 9.5 * math.sqrt(i / 110), i * 2.39996
        m.sph(0.08, (r * math.cos(a), -0.012, r * math.sin(a)), "#95c862", 0.95, scale=(1.5, 0.55, 1.5), seg=8)
    n = 46                                                                # 굽은 산책로
    for i in range(n):
        x = -11 + 22 * i / (n - 1)
        z = 1.35 + 0.7 * math.sin(x * 0.38)
        m.cyl(0.72, 0.72, 0.012, (x, 0.0 + 0.0002 * (i % 3), z), "#e9d8a6", 0.0, 0.95, seg=20)
    m.cyl(1.75, 1.75, 0.02, (-3.0, 0.004, -2.3), "#f3dfae", 0.0, 0.98, seg=48)   # 모래밭
    for i in range(26):
        a = 2 * math.pi * i / 26
        m.box((0.36, 0.13, 0.13), (-3.0 + 1.8 * math.cos(a), 0.05, -2.3 + 1.8 * math.sin(a)), WOOD_D, 0.04, 0.8, rot=(0, 90 - math.degrees(a), 0))
    m.box((3.2, 0.014, 2.2), (2.7, 0.002, -2.6), "#e8a06a", 0.0, 0.95)          # 그네 밑 고무 바닥
    for x, z, s in ((-6.4, -3.6, 1.7), (-4.6, -5.8, 1.5), (-1.2, -5.6, 1.8), (1.6, -6.2, 1.5), (4.8, -5.4, 1.75), (6.9, -3.2, 1.5),
                    (7.6, 1.0, 1.6), (6.4, 5.6, 1.7), (2.8, 7.0, 1.5), (-1.4, 6.8, 1.8), (-5.0, 6.2, 1.5), (-7.6, 3.6, 1.7), (-8.2, 0.0, 1.5)):
        tree(m, x, z, s)
    for x, z, s in ((-0.4, -3.4, 1.1), (4.9, -3.6, 1.0), (-5.4, -1.2, 1.0), (5.4, 3.7, 1.1), (-3.6, 4.6, 1.1), (0.6, 4.9, 1.0)):
        bush(m, x, z, s)
    for x, z in ((0.3, -2.7), (-5.2, 1.9), (4.6, -0.9), (2.2, 4.2), (-1.9, 4.0)):
        flowers(m, x, z, 9, 0.5)
    fence(m, -9.5, -7.4, 9.5, -7.4)
    fence(m, 9.5, -7.4, 9.5, 8.4)
    fence(m, -9.5, 8.4, 9.5, 8.4)
    fence(m, -9.5, -7.4, -9.5, 8.4)
    m.cyl(1.0, 1.06, 0.26, (5.2, 0.13, 6.9 - 4.9 - 3.8), "#cfc9bd", 0.05, 0.8, seg=40)  # 작은 분수
    m.cyl(0.88, 0.88, 0.02, (5.2, 0.24, -1.8), "#8fd0ee", 0.004, 0.06, seg=40)
    m.lathe([(0.2, 0.12), (0.62, 0.08), (0.66, 0.34), (0.7, 0.36), (0.68, 0.0001)], (5.2, 0, -1.8), "#cfc9bd", 0.7)
    far(m)
    clouds(m, ((-8, 9.5, -19), (5, 11, -20), (-2, 11.5, 21), (17, 10, 5), (-17, 10, -3)))


def bg_school_yard(m):
    m.box((44, 0.1, 44), (0, -0.056, 0), "#a9d672", 0.0, 0.95)
    m.box((15, 0.014, 10), (0, 0.0, 1.8), "#e3c496", 0.0, 0.95)          # 흙 운동장
    for r in (0.0,):
        m.torus(1.2, 0.03, (0, -0.012, 1.9), WHITE, 0.9, seg=48)
    for x in (-6.6, 6.6):
        m.box((0.07, 0.006, 8.6), (x, 0.0085, 1.9), WHITE, 0.0, 0.9)
    for z in (-2.4, 6.2):
        m.box((13.2, 0.006, 0.07), (0, 0.0085, z), WHITE, 0.0, 0.9)
    m.box((13.4, 5.2, 2.6), (0, 2.6, -5.8), "#f3dcb8", 0.05, 0.85)
    solid(m, (-6.7, 0, -7.1), (6.7, 5.3, -3.8))
    m.box((13.7, 0.22, 2.9), (0, 5.28, -5.8), "#b5563f", 0.05, 0.7)
    m.box((13.42, 0.3, 2.62), (0, 0.15, -5.8), "#b9ab95", 0.02, 0.9)
    for f in range(2):
        for i in range(6):
            x = -5.5 + i * 2.2
            if f == 0 and i in (2, 3):
                continue
            m.box((1.5, 1.24, 0.08), (x, 1.5 + f * 2.3, -4.49), WHITE, 0.03)
            m.box((1.36, 1.1, 0.03), (x, 1.5 + f * 2.3, -4.45), "#aee0ff", 0.008, 0.1)
            for dx in (-0.23, 0.23):
                m.box((0.04, 1.1, 0.02), (x + dx, 1.5 + f * 2.3, -4.43), WHITE, 0.006)
    m.box((3.0, 3.2, 0.9), (0, 1.6, -4.3), "#e8c791", 0.05, 0.85)
    m.box((3.4, 0.2, 1.3), (0, 3.28, -4.2), "#b5563f", 0.05, 0.7)
    m.cyl(0.42, 0.42, 0.06, (0, 4.4, -4.46), WHITE, 0.02, 0.4, rot=(90, 0, 0), seg=40)
    m.box((0.035, 0.28, 0.02), (0, 4.5, -4.42), DARK, 0.006)
    m.box((0.2, 0.035, 0.02), (0.09, 4.4, -4.42), DARK, 0.006)
    m.cyl(0.05, 0.06, 5.6, (4.0, 2.8, -3.5), STEEL, rough=0.3)
    m.box((1.3, 0.8, 0.03), (4.68, 5.1, -3.5), "#7c6ee6", 0.01, 0.8)
    m.sph(0.2, (4.68, 5.1, -3.48), YEL, 0.8, scale=(1, 1, 0.12))
    for sx in (-1, 1):                                                    # 축구 골대
        for z in (0.9, 2.9):
            m.cyl(0.045, 0.045, 1.7, (sx * 6.4, 0.85, z), WHITE, rough=0.4)
        m.cyl(0.045, 0.045, 2.09, (sx * 6.4, 1.7, 1.9), WHITE, rough=0.4, rot=(90, 0, 0))
    for x, z, s in ((-8.4, -4.4, 1.7), (8.4, -4.6, 1.7), (-9, 0.5, 1.6), (9.2, 1.4, 1.6), (-8.6, 5.4, 1.7), (8.6, 6.0, 1.6), (-4, 9.0, 1.7), (0.5, 9.4, 1.6), (4.6, 9.0, 1.7)):
        tree(m, x, z, s)
    fence(m, -10.5, 7.6, 10.5, 7.6, h=0.75)
    clouds(m, ((-9, 10, -20), (6, 11.5, -21), (0, 12, 22), (17, 10, 4), (-17, 10, 2)))


CLASS = dict(half=4.1, back=-3.0, front=4.4)


def bg_classroom(m):
    h, b, f = CLASS["half"], CLASS["back"], CLASS["front"]
    planks(m, "#dcb483", "#bf9260", -h - 5, h + 5, b - 5, f + 5)
    room(m, h, b, f, 4.6, "#f6efd9", wainscot="#bcd9cf")
    put = on_wall(m, "wall_back", h, b, f)
    put(0, 1.95, 0.04, (4.3, 1.5, 0.05), WOOD_D, 0.02)
    put(0, 1.95, 0.07, (4.14, 1.34, 0.02), "#2f6b55", 0.004, 0.85)
    put(0, 1.21, 0.12, (4.2, 0.05, 0.14), WOOD, 0.015)
    for i, c in enumerate((WHITE, YEL, PINK)):
        put(-0.4 + i * 0.22, 1.25, 0.12, (0.12, 0.025, 0.03), c, 0.008, 0.9)
    put(1.1, 1.26, 0.12, (0.24, 0.05, 0.08), BLUE, 0.015, 0.9)
    for u, y, w, hh in ((-1.35, 2.2, 0.5, 0.03), (-1.35, 2.02, 0.7, 0.03), (-1.35, 1.84, 0.6, 0.03), (1.2, 2.2, 0.42, 0.03), (1.2, 1.78, 0.42, 0.03)):
        put(u, y, 0.083, (w, hh, 0.004), "#eef4ee", 0.001, 0.95)
    for u in (1.0, 1.4):
        put(u, 1.99, 0.083, (0.03, 0.44, 0.004), "#eef4ee", 0.001, 0.95)
    put(0, 3.15, 0.05, (0.56, 0.56, 0.05), WHITE, 0.24, 0.4)
    put(0, 3.22, 0.082, (0.025, 0.18, 0.012), DARK, 0.004)
    put(0.06, 3.15, 0.082, (0.14, 0.025, 0.012), DARK, 0.004)
    for u, c in ((-3.2, "#ffd6a0"), (3.1, "#cfe3f7")):
        put(u, 2.0, 0.03, (1.1, 1.2, 0.03), WOOD, 0.01)
        put(u, 2.0, 0.05, (1.0, 1.1, 0.015), c, 0.004, 0.9)
        for i in range(6):
            put(u - 0.32 + 0.32 * (i % 3), 2.25 - 0.5 * (i // 3), 0.064, (0.24, 0.32, 0.006), (WHITE, PINK, YEL, MINT, "#b9a6e8", WHITE)[i], 0.002, 0.9)
    put = on_wall(m, "wall_left", h, b, f)
    for u in (-1.4, 0.7, 2.8):
        window_on(put, u, 2.1, 1.5, 1.5, "#f5e6b8")
    put = on_wall(m, "wall_right", h, b, f)
    for i in range(6):                                                    # 사물함
        for j in range(2):
            put(-2.4 + i * 0.46, 0.42 + j * 0.68, 0.2, (0.44, 0.66, 0.38), (BLUE, MINT, YEL)[(i + j) % 3], 0.02, 0.5)
            put(-2.26 + i * 0.46, 0.42 + j * 0.68, 0.4, (0.03, 0.1, 0.03), STEEL, 0.01, 0.3)
    put = on_wall(m, "wall_front", h, b, f)
    put(0, 2.2, 0.03, (3.6, 1.3, 0.04), "#7fb8a8", 0.012, 0.95)
    for i in range(10):
        put(-1.5 + 0.34 * i, 2.35 - 0.3 * (i % 2), 0.055, (0.26, 0.36, 0.006), (WHITE, PINK, YEL, "#cfe3f7")[i % 4], 0.002, 0.9)
    m.root()


def planks(m, a, b, x0, x1, z0, z1, step=0.42, phase=0.0):
    """마루: 방 밖까지 이어 깐다(뒤나 옆에서 찍어도 바닥 끝이 보이지 않게)"""
    m.box((x1 - x0, 0.1, z1 - z0), ((x0 + x1) / 2, -0.052, (z0 + z1) / 2), a, 0.0, 0.6)
    x, i, n = x0 + step, 0, max(1, round(z1 - z0))
    while x < x1 - 0.05:
        for j in range(n):
            d = (z1 - z0) / n
            m.box((0.014, 0.004, d), (x, -0.0008, z0 + d * (j + 0.5)), b, 0.0, 0.7)
        for k in range(int((z1 - z0) / 3.2) + 1):
            z = z0 + 0.9 + (i * 1.37 + phase) % 3.2 + k * 3.2
            if z < z1:
                m.box((step, 0.004, 0.014), (x - step / 2, -0.0008, z), b, 0.0, 0.7)
        x += step
        i += 1


SHOP = dict(half=3.8, back=-2.8, front=3.4)


def bg_shop(m):
    h, b, f = SHOP["half"], SHOP["back"], SHOP["front"]
    floor_tiles(m, "#f1efe9", "#dfe7ea", 0.6, -h - 4.8, h + 4.8, b - 4.8, f + 5)
    room(m, h, b, f, 4.4, "#eaf3f0", wainscot="#bfe0d6")
    put = on_wall(m, "wall_back", h, b, f)                                 # 음료 냉장 진열장
    put(1.75, 1.2, 0.36, (3.2, 2.4, 0.66), "#dfe6ea", 0.03, 0.4)
    put(1.75, 2.24, 0.7, (3.1, 0.26, 0.04), "#4f9d8a", 0.015, 0.4)
    for i in range(4):
        x = 0.6 + i * 0.77
        put(x, 1.1, 0.7, (0.72, 1.86, 0.02), "#21323b", 0.006, 0.2)
        for r in range(4):
            for k in range(4):
                put(x - 0.24 + k * 0.16, 0.36 + r * 0.44, 0.72, (0.1, 0.28, 0.02), (RED, GREEN, YEL, BLUE, "#ff9b52", PINK)[(r * 2 + k // 2 + i) % 6], 0.02, 0.2)
            put(x, 0.2 + r * 0.44, 0.73, (0.7, 0.03, 0.03), WHITE, 0.006, 0.3)
        put(x + 0.32, 1.1, 0.75, (0.03, 0.6, 0.04), STEEL, 0.012, 0.25)
    for u, c in ((-2.7, YEL), (-1.6, PINK)):
        put(u, 2.6, 0.03, (0.86, 0.6, 0.03), c, 0.012, 0.8)
        put(u, 2.6, 0.05, (0.5, 0.12, 0.012), WHITE, 0.004, 0.8)
    put = on_wall(m, "wall_front", h, b, f)
    window_on(put, -1.9, 1.7, 2.6, 1.9)
    put(-1.9, 2.95, 0.05, (2.9, 0.3, 0.06), "#4f9d8a", 0.02)
    put = on_wall(m, "wall_left", h, b, f)
    put(0.4, 2.7, 0.03, (3.4, 0.5, 0.03), RED, 0.012, 0.7)
    for i in range(6):
        put(-0.9 + i * 0.52, 2.7, 0.05, (0.26, 0.26, 0.012), WHITE, 0.1, 0.7)
    m.root()
    for x in (-1.9, 1.9):
        for z in (-0.9, 1.5):
            m.box((1.5, 0.07, 0.28), (x, 4.1, z), "#fff6de", 0.02, 0.4)
            m.box((0.02, 0.5, 0.02), (x, 4.36, z), DARK, 0.004)


REST = dict(half=4.0, back=-3.0, front=3.8)


def bg_restaurant(m):
    h, b, f = REST["half"], REST["back"], REST["front"]
    floor_tiles(m, "#d98f6a", "#f1dcc0", 0.55, -h - 4.95, h + 4.95, b - 4.95, f + 5)
    room(m, h, b, f, 4.4, "#fbe6c4", trim=WOOD_D, wainscot="#b5694a")
    put = on_wall(m, "wall_back", h, b, f)                                 # 주방 창과 메뉴판
    put(-1.6, 2.0, 0.03, (3.6, 1.3, 0.05), WOOD_D, 0.02)
    put(-1.6, 2.0, 0.055, (3.4, 1.1, 0.03), "#4a3a33", 0.006, 0.9)
    for i, c in enumerate((STEEL, "#d98a4a", STEEL)):
        put(-2.7 + i * 0.5, 2.28, 0.09, (0.3, 0.3, 0.05), c, 0.12, 0.3)
    put(-1.6, 1.36, 0.25, (3.7, 0.08, 0.5), WOOD, 0.025, 0.5)
    for i, c in enumerate((RED, YEL, GREEN)):
        put(-0.9 + i * 0.24, 1.47, 0.26, (0.09, 0.2, 0.09), c, 0.03, 0.3)
    for u in (1.15, 2.05, 2.95):
        put(u, 2.25, 0.04, (0.78, 1.0, 0.04), WOOD_D, 0.015)
        put(u, 2.25, 0.065, (0.68, 0.9, 0.012), "#2f4a44", 0.004, 0.9)
        for k in range(4):
            put(u - 0.06, 2.5 - k * 0.16, 0.075, (0.4 - 0.05 * (k % 2), 0.028, 0.004), "#f4efe0", 0.001, 0.9)
            put(u + 0.24, 2.5 - k * 0.16, 0.075, (0.08, 0.028, 0.004), YEL, 0.001, 0.9)
    put = on_wall(m, "wall_left", h, b, f)
    for u in (-1.0, 1.4):
        window_on(put, u, 2.0, 1.5, 1.3, "#d9604f")
    put = on_wall(m, "wall_front", h, b, f)
    for u, c in ((-2.2, "#bfe0f5"), (-1.0, "#ffd6a0"), (0.2, "#d6ecd0")):
        put(u, 2.2, 0.03, (0.8, 0.62, 0.04), WOOD_D, 0.015)
        put(u, 2.2, 0.055, (0.68, 0.5, 0.012), c, 0.004, 0.8)
        put(u, 2.15, 0.066, (0.3, 0.2, 0.01), RED, 0.05, 0.7)
    m.root()
    m.box((3.0, 1.0, 0.55), (-1.6, 0.5, b + 0.85), "#8d4f38", 0.04, 0.6)      # 주문대
    m.box((3.14, 0.08, 0.68), (-1.6, 1.04, b + 0.85), WOOD, 0.025, 0.4)
    for x, z in ((-1.7, 0.5), (1.6, 0.4)):                                   # 갓등
        m.cyl(0.012, 0.012, 1.2, (x, 3.8, z), DARK, seg=8)
        m.lathe([(3.2, 0.26), (3.22, 0.27), (3.4, 0.12), (3.48, 0.03), (3.48, 0.0001)], (x, 0, z), RED, 0.4, seg=28)
        m.sph(0.08, (x, 3.24, z), "#fff0c2", 0.3, seg=14)
    plant(m, 3.4, -2.4, 1.3)
    plant(m, -3.5, 3.1, 1.2)


# ── 기존 방 5종의 앞벽: 원본 파일은 그대로 두고, 뒤로 돌아 찍을 때만 함께 불러온다
def front_wall(color, trim, wainscot, picture, floor):
    def build(m):
        for x0, x1, z0, z1 in ((-HALF - 5, HALF + 5, BACK - 5.04, BACK), (-HALF - 5, -HALF, BACK, FLOOR_END), (HALF, HALF + 5, BACK, FLOOR_END)):
            if floor[0] == "planks":
                planks(m, floor[1], floor[2], x0, x1, z0, z1)
            else:
                floor_tiles(m, floor[1], floor[2], floor[3], x0, x1, z0, z1)
        m.joint("wall_front", (0, 0, 0))
        m.box((2 * HALF + 0.3, WALL_H, 0.14), (0, WALL_H / 2, FRONT + 0.07), color, 0.0, 0.9)
        strips(m, "wall_front", HALF, BACK, FRONT, trim, wainscot)
        put = on_wall(m, "wall_front", HALF, BACK, FRONT)
        put(-1.2, 1.95, 0.03, (0.9, 0.66, 0.04), WOOD_D, 0.015)
        put(-1.2, 1.95, 0.055, (0.78, 0.54, 0.012), picture, 0.004, 0.8)
        put(-1.34, 1.98, 0.066, (0.2, 0.2, 0.01), YEL, 0.09, 0.7)
        put(1.2, 1.35, 0.13, (1.3, 0.06, 0.24), WOOD_D, 0.02)
        for i, c in enumerate((RED, BLUE, YEL, GREEN, PINK)):
            put(0.8 + i * 0.12, 1.53, 0.13, (0.09, 0.28 - 0.03 * (i % 3), 0.18), c, 0.012, 0.7)
        put(1.62, 1.5, 0.13, (0.2, 0.24, 0.2), MINT, 0.07, 0.5)
        m.root()
    return build


FRONTS = {
    "living_room": front_wall("#fde8c8", WHITE, "#f6d3a0", "#bfe0f5", ("planks", "#e0b882", "#c89a63")),
    "kitchen": front_wall("#cfeadf", WHITE, "#fbf8f0", "#ffd6a0", ("tiles", "#f3ead8", "#d8c9ab", 0.56)),
    "bedroom": front_wall("#c9d4f2", WHITE, None, "#ffd6e0", ("planks", "#cfa275", "#b3855a")),
    "kids_room": front_wall("#ffe6ee", WHITE, "#bfe3f5", "#d6ecd0", ("planks", "#f0cf9c", "#d9ae74")),
    "bathroom": front_wall("#e3f4fb", WHITE, "#a9dccb", "#cfe3f7", ("tiles", "#e8f4f8", "#a9d6e5", 0.4)),
}


def rect_walls(half, back, front):
    return [{"node": "wall_back", "point": [0, 0, back], "normal": [0, 0, 1]}, {"node": "wall_front", "point": [0, 0, front], "normal": [0, 0, -1]},
            {"node": "wall_left", "point": [-half, 0, 0], "normal": [1, 0, 0]}, {"node": "wall_right", "point": [half, 0, 0], "normal": [-1, 0, 0]}]


def gate(prop_key, pid, pos, yaw, inside, to, wall=None):
    """여닫는 문: pos 문 가운데, inside 문 앞에 서는 자리, to [배경, 문 이름]"""
    return dict(prop=pid, asset=prop_key, pos=pos, yaw=yaw, inside=inside, to=to, **({"wall": wall} if wall else {}))


LAMP = "#ffd9a0"
# 기존 배경에 덧붙이는 정보(새 화면 품질 설정을 켠 장면에서만 쓴다)
EXTRA = {
    "house_yard": dict(gates={"front": gate("front_door", "front_door", [-0.9, 0, -2.42], 0, [-0.9, -1.25], ["living_room", "hall"])},
                       lights=[dict(pos=[-0.1, 2.1, -2.0], color=LAMP, power=5, range=7)], azimuth=[-55, 55],
                       occluders=[[[-2.7, 0, -3.1], [1.3, 3.7, -2.5]], [[1.4, 1.2, -4.1], [3.3, 3.2, -2.3]], [[-4.4, 1.0, -4.2], [-2.8, 2.7, -2.6]], [[3.7, 0.9, -2.1], [5.1, 2.5, -0.7]]]),
    "living_room": dict(gates={"hall": gate("room_door", "hall_door", [3.08, 0, 1.0], -90, [2.2, 1.0], ["house_yard", "front"], "wall_right"),
                               },
                        lights=[dict(pos=[-2.65, 1.75, -1.6], color=LAMP, power=7, range=8), dict(pos=[0.2, 3.6, 0.6], color="#ffeccb", power=16, range=11)]),
    "kitchen": dict(gates={"dining": gate("room_door", "hall_door", [3.08, 0, 1.0], -90, [2.1, 1.0], ["living_room", "hall"], "wall_right")},
                    lights=[dict(pos=[0.1, 3.5, 0.5], color="#fff0d6", power=17, range=11)]),
    "bedroom": dict(gates={"hall": gate("room_door", "hall_door", [3.08, 0, 1.0], -90, [2.1, 1.0], ["living_room", "hall"], "wall_right")},
                    lights=[dict(pos=[-0.25, 1.05, -1.6], color=LAMP, power=6, range=7), dict(pos=[0.3, 3.5, 0.6], color="#ffe9cf", power=13, range=11)]),
    "kids_room": dict(gates={"hall": gate("room_door", "hall_door", [-3.08, 0, 1.2], 90, [-1.75, 1.2], ["living_room", "hall"], "wall_left")},
                      lights=[dict(pos=[0, 3.5, 0.6], color="#ffefd6", power=16, range=11)]),
    "bathroom": dict(gates={"hall": gate("bath_door", "bath_door", [1.9, 0, -2.08], 0, [1.55, -0.7], ["living_room", "hall"])},
                     lights=[dict(pos=[-0.2, 3.3, 0.2], color="#f3f7ff", power=15, range=10)]),
}

FREE = [-180, 180]
OUT = dict(sky="#bfe4fb", outdoor=True, version=V, azimuth=FREE)
MORE_BACKGROUNDS = {
    "street": dict(OUT, name="도로 및 골목", build=bg_street, walls=[], walk=[-5.2, 5.2, -1.15, 3.9],
                   areas=[dict(rect=[1.45, 2.65, -7.2, -1.15], gate=[2.05, -1.0])],
                   gates={}, doors={"alley": [2.05, 0, -6.5]}, paths={"across": [[-5, 0], [5, 0]], "crosswalk": [[-2.1, 0], [-2.1, 3.8]]},
                   slots={"center": [0, 0, 0.1], "road": [0, 0, 2.4], "alley": [2.05, 0, -3.2], "lamp": [-1.6, 0, -0.6]},
                   lights=[], camera=dict(maxDistance=16),
                   placements=[place("street_lamp", "lamp1", -4.6, 0.55), place("street_lamp", "lamp2", 3.35, 0.55), place("trash_can", "alley_can", 1.38, -2.2, open=0),
                               place("box", "alley_box1", 2.72, -2.6, yaw=12), place("box", "alley_box2", 2.68, -3.2, yaw=-20),
                               place("car", "car", 6.4, 1.75, yaw=-90), place("bench", "bench", -2.6, -1.22)]),
    "park": dict(OUT, name="공원 및 놀이터", build=bg_park, walls=[], walk=[-4.6, 4.4, -0.55, 3.6],
                 areas=[], gates={}, doors={}, paths={"walkway": [[-4.5, 0.7], [0, 1.35], [4.4, 2.0]]},
                 slots={"center": [0, 0, 1.2], "sandpit": [-3.0, 0, -1.2], "bench_seat": [0.9, 0.5, -1.2]},
                 lights=[], camera=dict(maxDistance=18),
                 placements=[place("slide", "slide", -3.0, -2.5, yaw=22), place("swing", "swing", 2.7, -2.6), place("bench", "bench", 0.6, -1.25),
                             place("street_lamp", "lamp1", -1.25, -1.35), place("street_lamp", "lamp2", 4.7, 3.0), place("trash_can", "can", 1.75, -1.3)]),
    "school_yard": dict(OUT, name="학교 외관 및 운동장", build=bg_school_yard, walls=[], walk=[-5.8, 5.8, -2.2, 5.6], areas=[],
                        gates={"entrance": gate("front_door", "school_door", [0, 0, -3.83], 0, [0, -2.1], ["classroom", "hall"])}, doors={"entrance": [0, 0, -3.8]},
                        paths={"across": [[-5.5, 1], [5.5, 1]]}, slots={"center": [0, 0, 1.0]}, lights=[dict(pos=[0, 2.8, -3.3], color=LAMP, power=6, range=8)],
                        camera=dict(maxDistance=18), placements=[place("bench", "bench1", -4.2, -3.1), place("trash_can", "can", 2.2, -3.4)]),
    "classroom": dict(name="교실", version=V, build=bg_classroom, sky="#f6efd9", walls=rect_walls(**CLASS), walk=[-3.6, 3.5, -1.75, 0.6], azimuth=FREE,
                      areas=[dict(rect=[-3.7, -2.95, 0.6, 3.9], gate=[-3.3, 0.5]), dict(rect=[-0.95, -0.25, 0.6, 3.9], gate=[-0.6, 0.5]), dict(rect=[2.2, 3.4, 0.6, 3.9], gate=[2.8, 0.5])],
                      gates={"hall": gate("room_door", "hall_door", [4.08, 0, 0.9 - 0.3], -90, [3.2, 0.5], ["school_yard", "entrance"], "wall_right")}, doors={"hall": [4.0, 0, 0.6]},
                      paths={"front": [[-3.4, -0.6], [3.4, -0.6]]}, slots={"center": [0, 0, -0.6], "blackboard": [0, 0, -1.7], "desk1_top": [-1.95, 0.77, 1.3]},
                      lights=[dict(pos=[-1.6, 3.9, 0.8], color="#fff4de", power=20, range=13), dict(pos=[2.0, 3.9, 0.8], color="#fff4de", power=20, range=13)],
                      camera=dict(maxDistance=16),
                      placements=[place("desk", "teacher_desk", 2.55, -2.2)] +
                      [place("school_desk", f"desk{r * 2 + c + 1}", x, z) for r, z in enumerate((1.3, 2.75)) for c, x in enumerate((-1.95, 0.75))] +
                      [place("chair", f"seat{r * 2 + c + 1}", x, z + 0.55, yaw=180) for r, z in enumerate((1.3, 2.75)) for c, x in enumerate((-1.95, 0.75))]),
    "shop": dict(name="상점", version=V, build=bg_shop, sky="#eaf3f0", walls=rect_walls(**SHOP), walk=[-2.4, 3.2, -0.7, 2.7], azimuth=FREE, areas=[],
                 gates={"street": gate("front_door", "shop_door", [1.5, 0, 3.38], 180, [1.5, 2.4], ["street", "alley"], "wall_front")}, doors={"street": [1.5, 0, 3.3]},
                 paths={"aisle": [[-2.3, 0.6], [3.1, 0.6]]}, slots={"center": [0, 0, 0.8], "counter_top": [-2.2, 0.97, -1.2], "shelf": [-3.2, 0.95, 0.4]},
                 lights=[dict(pos=[-1.7, 3.8, 0.4], color="#fdfaf0", power=20, range=12), dict(pos=[1.9, 3.8, 0.4], color="#fdfaf0", power=20, range=12)],
                 camera=dict(maxDistance=15),
                 placements=[place("shop_shelf", "shelf1", -3.42, 0.35, yaw=90), place("shop_shelf", "shelf2", -3.42, 2.05, yaw=90),
                             place("register_counter", "register", -1.55, -1.45), place("box", "stock", 0.05, -2.1, yaw=8)]),
    "restaurant": dict(name="식당", version=V, build=bg_restaurant, sky="#fbe6c4", walls=rect_walls(**REST), walk=[-3.3, 3.3, -1.45, 3.1], azimuth=FREE, areas=[],
                       gates={"street": gate("front_door", "rest_door", [2.6, 0, 3.78], 180, [2.6, 2.8], ["street", "alley"], "wall_front")}, doors={"street": [2.6, 0, 3.7]},
                       paths={"aisle": [[-3.2, -0.9], [3.2, -0.9]]}, slots={"center": [0, 0, 0.6], "table1_top": [-1.7, 0.79, 0.5], "table2_top": [1.6, 0.79, 0.4], "order_top": [-1.6, 1.09, -2.1]},
                       lights=[dict(pos=[-1.7, 3.05, 0.5], color="#ffdca8", power=13, range=9), dict(pos=[1.6, 3.05, 0.4], color="#ffdca8", power=13, range=9), dict(pos=[-1.6, 3.4, -1.4], color="#fff0d6", power=8, range=8)],
                       camera=dict(maxDistance=16),
                       placements=[place("round_table", "table1", -1.7, 0.5), place("round_table", "table2", 1.6, 0.4)] +
                       [place("chair", f"chair{i + 1}", x, z, yaw=y) for i, (x, z, y) in enumerate(((-2.62, 0.5, 90), (-0.78, 0.5, -90), (0.68, 0.4, 90), (2.52, 0.4, -90)))]),
}
