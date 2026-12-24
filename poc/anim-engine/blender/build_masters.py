"""뉴비·구비 MASTER 생성기.

모든 치수는 첨부 MASTER 이미지의 픽셀 좌표에서 환산한다.
기하는 glTF 좌표(Y-up, +Z 정면, 미터)로 기술하고 Blender(Z-up, -Y 정면)로 변환한다.

실행: python build_masters.py <assets 디렉터리>
출력: <id>/<id>_master.blend, <id>_master.glb, masters.json
"""
import json
import math
import os
import sys

import bpy  # noqa: I001  (bpy 를 먼저 불러야 bmesh 가 등록된다)
import bmesh
from mathutils import Vector

OUT = os.path.abspath(sys.argv[-1])
VERSION = "1.0.0-rc1"  # 사용자 검수 전


def B(p):
    """glTF(x,y,z) -> Blender(x,-z,y)"""
    return Vector((p[0], -p[2], p[1]))


def G(v):
    """Blender -> glTF"""
    return (v.x, v.z, -v.y)


def lerp(a, b, t):
    return a + (b - a) * t


def smooth(t):
    t = max(0.0, min(1.0, t))
    return t * t * (3 - 2 * t)


def srgb_to_linear(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def material(name, hexcolor, roughness):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes["Principled BSDF"]
    rgb = [srgb_to_linear(int(hexcolor[i:i + 2], 16) / 255) for i in (1, 3, 5)]
    bsdf.inputs["Base Color"].default_value = (*rgb, 1)
    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = 0.0
    bsdf.inputs["Specular IOR Level"].default_value = 0.4
    m["hex"] = hexcolor
    return m


# ---------------------------------------------------------------- 메시 생성
def axis_samples(half, r, corner=7, flat=6):
    inner = max(half - r, 0.0)
    out = [-(inner + r * math.tan(math.radians(45 * i / corner))) for i in range(corner, 0, -1)]
    out += [lerp(-inner, inner, i / flat) for i in range(flat + 1)]
    out += [inner + r * math.tan(math.radians(45 * i / corner)) for i in range(1, corner + 1)]
    return out


def rounded_box(half, r, r_top=None, warp=None):
    """모서리가 둥근 상자. r_top 지정 시 위쪽 모서리 반경을 따로 둔다."""
    a, b, c = half
    rmax = max(r, r_top or r)
    samples = [axis_samples(h, min(rmax, h)) for h in half]
    n = [len(s) - 1 for s in samples]
    verts, index, faces = [], {}, []

    def vert(i, j, k):
        key = (i, j, k)
        if key not in index:
            p = [samples[0][i], samples[1][j], samples[2][k]]
            rr = r if r_top is None else lerp(r, r_top, smooth((p[1] / b + 0.35) / 0.7))
            rr = min(rr, a, b, c)
            # 격자를 실제 반경에 맞게 재배치한 뒤 반경 구면으로 투영
            q = []
            for d in range(3):
                h = half[d]
                base_inner = max(h - min(rmax, h), 0.0)
                inner = max(h - rr, 0.0)
                x = p[d]
                if abs(x) <= base_inner + 1e-9:
                    x = x * (inner / base_inner) if base_inner > 0 else 0.0
                else:
                    s = math.copysign(1, x)
                    x = s * (inner + (abs(x) - base_inner) / (h - base_inner) * (h - inner))
                p[d] = x
                q.append(max(-inner, min(inner, x)))
            diff = Vector((p[0] - q[0], p[1] - q[1], p[2] - q[2]))
            if diff.length > 1e-12:
                diff.normalize()
                p = [q[d] + diff[d] * rr for d in range(3)]
            if warp:
                p = warp(*p)
            index[key] = len(verts)
            verts.append(tuple(p))
        return index[key]

    for axis in range(3):
        u, v = (axis + 1) % 3, (axis + 2) % 3
        for side in (0, n[axis]):
            for i in range(n[u]):
                for j in range(n[v]):
                    quad = []
                    for di, dj in ((0, 0), (1, 0), (1, 1), (0, 1)):
                        key = [0, 0, 0]
                        key[axis], key[u], key[v] = side, i + di, j + dj
                        quad.append(vert(*key))
                    faces.append(quad if side else quad[::-1])
    return verts, faces


def sweep(path, radius_u, radius_v, up=(0, 0, 1), seg=20, cap=5, power=2.0):
    """경로를 따라 초타원 단면을 훑고 양 끝을 둥글게 닫는다."""
    pts = [Vector(p) for p in path]
    tans = []
    for i in range(len(pts)):
        d = pts[min(i + 1, len(pts) - 1)] - pts[max(i - 1, 0)]
        tans.append(d.normalized() if d.length > 1e-12 else Vector((1, 0, 0)))
    rings = []

    def ring(center, tan, scale):
        w = Vector(up)
        s = tan.cross(w).normalized()
        w = s.cross(tan).normalized()
        out = []
        for k in range(seg):
            a = 2 * math.pi * k / seg
            ca, sa = math.cos(a), math.sin(a)
            cu = math.copysign(abs(ca) ** (2 / power), ca)
            sv = math.copysign(abs(sa) ** (2 / power), sa)
            out.append(center + s * cu * radius_u * scale + w * sv * radius_v * scale)
        return out

    for i in range(cap, 0, -1):
        t = math.pi / 2 * i / cap
        rings.append(ring(pts[0] - tans[0] * radius_u * math.sin(t) * 0.8, tans[0], max(math.cos(t), 0.04)))
    for p, t in zip(pts, tans):
        rings.append(ring(p, t, 1.0))
    for i in range(1, cap + 1):
        t = math.pi / 2 * i / cap
        rings.append(ring(pts[-1] + tans[-1] * radius_u * math.sin(t) * 0.8, tans[-1], max(math.cos(t), 0.04)))
    verts = [tuple(v) for r in rings for v in r]
    faces = []
    for i in range(len(rings) - 1):
        for k in range(seg):
            a, b = i * seg + k, i * seg + (k + 1) % seg
            faces.append([a, b, b + seg, a + seg])
    faces.append([k for k in range(seg)][::-1])
    faces.append([(len(rings) - 1) * seg + k for k in range(seg)])
    return verts, faces


def lathe(profile, seg=32):
    """(y, radius) 프로파일을 Y축 회전."""
    verts, faces = [], []
    for y, r in profile:
        for k in range(seg):
            a = 2 * math.pi * k / seg
            verts.append((r * math.cos(a), y, r * math.sin(a)))
    for i in range(len(profile) - 1):
        for k in range(seg):
            a, b = i * seg + k, i * seg + (k + 1) % seg
            faces.append([a, a + seg, b + seg, b])
    faces.append([k for k in range(seg)])
    faces.append([(len(profile) - 1) * seg + k for k in range(seg)][::-1])
    return verts, faces


def mesh_object(name, parts, mat, parent, offset=(0, 0, 0), smooth_angle=40):
    """parts: [(verts, faces)] 를 하나의 메시로. 좌표는 parent 관절 기준 glTF."""
    verts, faces = [], []
    for v, f in parts:
        base = len(verts)
        verts += [B((p[0] + offset[0], p[1] + offset[1], p[2] + offset[2])) for p in v]
        faces += [[i + base for i in face] for face in f]
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
    me.validate()
    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(me)
    bm.free()
    me.shade_smooth()
    me.set_sharp_from_angle(angle=math.radians(smooth_angle))
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    ob.data.materials.append(mat)
    ob.parent = parent
    return ob


class Rig:
    def __init__(self, prefix):
        self.prefix = prefix
        self.joints = {}
        self.order = []
        self.meshes = []

    def joint(self, name, parent, world):
        """world: 기본 자세에서 관절의 캐릭터 좌표(glTF)."""
        e = bpy.data.objects.new(f"{self.prefix}_j_{name}", None)
        bpy.context.scene.collection.objects.link(e)
        e.empty_display_size = 0.05
        local = world
        if parent:
            e.parent = self.joints[parent][0]
            pw = self.joints[parent][1]
            local = tuple(world[i] - pw[i] for i in range(3))
        e.location = B(local)
        self.joints[name] = (e, world, parent, local)
        self.order.append(name)
        return e

    def mesh(self, name, joint, parts, mat, world_space=True, **kw):
        ob_j, w = self.joints[joint][0], self.joints[joint][1]
        offset = tuple(-x for x in w) if world_space else (0, 0, 0)
        ob = mesh_object(f"{self.prefix}_m_{name}", parts, mat, ob_j, offset=offset, **kw)
        self.meshes.append((ob, joint))
        return ob


def move(part, t):
    v, f = part
    return [(p[0] + t[0], p[1] + t[1], p[2] + t[2]) for p in v], f


def transform(part, fn):
    v, f = part
    return [fn(*p) for p in v], f


# ---------------------------------------------------------------- 표정(모프)
def face_mesh(rig, name, joint, center, shapes, surface, mat, kind, lift=0.0045):
    """shapes: {표정: 파라미터}. 모든 표정이 같은 위상을 갖도록 생성한다."""

    def conform(pts, depth):
        out = []
        for (x, y), d in zip(pts, depth):
            out.append((center[0] + x, center[1] + y, center[2] + surface(x, y) + lift + d))
        return out

    def eye(p):
        verts2, depth, faces = [], [], []
        rings, seg = 6, 36
        for side in (-1, 1):
            base = len(verts2)
            for i in range(rings + 1):
                rr = i / rings
                for k in range(seg):
                    a = 2 * math.pi * k / seg
                    ex, ey = math.cos(a) * rr * p["rx"], math.sin(a) * rr * p["ry"]
                    inner = max(0.0, -side * math.cos(a) * rr)  # 코 쪽
                    outer = max(0.0, side * math.cos(a) * rr)
                    if ey > 0:
                        ey *= 1 - p.get("cutIn", 0) * (0.35 + inner * 0.65) - p.get("cutOut", 0) * (0.35 + outer * 0.65)
                    if p.get("arc", 0):
                        u = ex / p["rx"]
                        ey = ey * 0.3 + p["arc"] * (1 - u * u) - p["arc"] * 0.5
                    ang = math.radians(p.get("tilt", 0)) * -side
                    rx_, ry_ = ex * math.cos(ang) - ey * math.sin(ang), ex * math.sin(ang) + ey * math.cos(ang)
                    if "lid" in p:  # (높이, 기울기): 회전 뒤 화면 기준 눈꺼풀 선. 기울기 +면 코 쪽이 낮다
                        h0, slope = p["lid"]
                        ry_ = min(ry_, h0 * p["ry"] + slope * side * rx_)
                    x = rx_ + side * p["sep"] + p.get("cx", 0)
                    y = ry_ + p["y"]
                    verts2.append((x, y))
                    depth.append(0.0028 * (1 - rr * rr))
            for i in range(rings):
                for k in range(seg):
                    a0 = base + i * seg + k
                    a1 = base + i * seg + (k + 1) % seg
                    faces.append([a0, a0 + seg, a1 + seg, a1])
        return conform(verts2, depth), faces

    def mouth(p):
        n, m, sw = 48, 6, 8
        top = [p["top"](i / n * 2 - 1) for i in range(n + 1)]
        bot = [p["bot"](i / n * 2 - 1) for i in range(n + 1)]
        verts2, depth, faces = [], [], []
        for j in range(m + 1):  # 입 안 채움
            for i in range(n + 1):
                t = j / m
                verts2.append((lerp(top[i][0], bot[i][0], t), lerp(top[i][1], bot[i][1], t)))
                depth.append(0.0008)
        for j in range(m):
            for i in range(n):
                a = j * (n + 1) + i
                faces.append([a, a + n + 1, a + n + 2, a + 1])
        for curve in (top, bot):  # 윤곽선
            base = len(verts2)
            rad = p["stroke"]
            for i in range(n + 1):
                q = Vector(curve[min(i + 1, n)]) - Vector(curve[max(i - 1, 0)])
                q = q.normalized() if q.length > 1e-9 else Vector((1, 0))
                nx, ny = -q.y, q.x
                cap = 1.0
                for k in range(sw):
                    a = 2 * math.pi * k / sw
                    verts2.append((curve[i][0] + nx * math.cos(a) * rad * cap,
                                   curve[i][1] + ny * math.cos(a) * rad * cap))
                    depth.append(0.0012 + math.sin(a) * 0.0022)
            for i in range(n):
                for k in range(sw):
                    a0 = base + i * sw + k
                    a1 = base + i * sw + (k + 1) % sw
                    faces.append([a0, a1, a1 + sw, a0 + sw])
            for end, i in ((0, 0), (1, n)):  # 둥근 끝
                c = curve[i]
                ci = len(verts2)
                verts2.append(c)
                depth.append(0.0036)
                disc = []
                for k in range(12):
                    a = 2 * math.pi * k / 12
                    disc.append(len(verts2))
                    verts2.append((c[0] + math.cos(a) * rad, c[1] + math.sin(a) * rad))
                    depth.append(0.0012)
                for k in range(12):
                    faces.append([ci, disc[k], disc[(k + 1) % 12]])
        return conform(verts2, depth), faces

    fn = eye if kind == "eyes" else mouth
    verts, faces = fn(shapes["default"])
    ob = rig.mesh(name, joint, [(verts, faces)], mat, smooth_angle=60)
    ob.shape_key_add(name="Basis", from_mix=False)
    jw = rig.joints[joint][1]
    for expr, p in shapes.items():
        if expr == "default":
            continue
        key = ob.shape_key_add(name=expr, from_mix=False)
        v2, _ = fn(p)
        for i, pos in enumerate(v2):
            key.data[i].co = B(tuple(pos[d] - jw[d] for d in range(3)))
    return ob


def curve_points(points):
    """u∈[-1,1] -> Catmull-Rom 곡선 위의 점 (호 길이 근사)."""
    def cr(p0, p1, p2, p3, t):
        return tuple(0.5 * ((2 * p1[d]) + (-p0[d] + p2[d]) * t + (2 * p0[d] - 5 * p1[d] + 4 * p2[d] - p3[d]) * t * t
                            + (-p0[d] + 3 * p1[d] - 3 * p2[d] + p3[d]) * t ** 3) for d in range(2))

    def f(u):
        s = (u + 1) / 2 * (len(points) - 1)
        i = min(int(s), len(points) - 2)
        ext = [points[0]] + points + [points[-1]]
        return cr(ext[i], ext[i + 1], ext[i + 2], ext[i + 3], s - i)
    return f


# ---------------------------------------------------------------- 뉴비
def build_noob():
    s = 2.0 / (1418 - 135)  # m / px (전신 2.0 m)

    def X(px):
        return (px - 511) * s

    def Y(py):
        return (1418 - py) * s

    rig = Rig("NOOB")
    yellow = material("noob_yellow", "#ffcb05", 0.27)
    blue = material("noob_blue", "#0060d2", 0.46)
    green = material("noob_green", "#94bc2b", 0.46)
    black = material("noob_black", "#0c0c0d", 0.35)

    rig.joint("root", None, (0, 0, 0))
    rig.joint("body", "root", (0, 0.80, 0))
    rig.joint("torso", "body", (0, 0.82, 0))
    head_c = (0, (Y(135) + Y(460)) / 2, 0.0)
    rig.joint("head", "torso", (0, Y(457), 0))

    hh = (338 * s / 2, 325 * s / 2, 0.245)
    r_bot, r_top = 0.115, 0.150
    rig.mesh("head", "head", [move(rounded_box(hh, r_bot, r_top), head_c)], yellow)

    def head_surface(x, y):
        a, b, c = hh
        r = lerp(r_bot, r_top, smooth((y / b + 0.35) / 0.7))
        dx, dy = max(abs(x) - (a - r), 0), max(abs(y) - (b - r), 0)
        return (c - r) + math.sqrt(max(r * r - dx * dx - dy * dy, 0))

    # 몸통: 위 457px ~ 아래 915px, 아래 단(hem)
    th = (453 * s / 2, (Y(457) - Y(915)) / 2, 0.20)
    tc = (0, (Y(457) + Y(915)) / 2, 0)
    hem_h = (Y(843) - Y(915)) / 2
    rig.mesh("torso", "torso", [
        move(rounded_box(th, 0.048), tc),
        move(rounded_box((th[0] + 0.006, hem_h, th[2] + 0.006), 0.024), (0, Y(915) + hem_h, 0)),
    ], blue)

    for side, sx in (("L", 1), ("R", -1)):
        sh = (sx * 306 * s, Y(510), 0)
        el = (sx * 336 * s, Y(718), 0)
        wr = (sx * 362 * s, Y(885), 0)
        rig.joint(f"shoulder_{side}", "torso", sh)
        rig.joint(f"elbow_{side}", f"shoulder_{side}", el)
        rig.joint(f"wrist_{side}", f"elbow_{side}", wr)

        def segment(y0, y1, cx0, cx1, w0, w1, depth, r, r_top):
            """y0(위)~y1(아래), 중심 x 와 폭이 선형으로 변하는 둥근 블록."""
            hy = (y0 - y1) / 2

            def warp(x, y, z):
                t = (hy - y) / (2 * hy)
                return (x * lerp(w0, w1, t) / max(w0, w1) + sx * lerp(cx0, cx1, t), y + (y0 + y1) / 2, z)

            return rounded_box((max(w0, w1) / 2, hy, depth / 2), r, r_top, warp=warp)

        rig.mesh(f"upperarm_{side}", f"shoulder_{side}",
                 [segment(Y(459), Y(728), 312 * s, 340 * s, 182 * s, 214 * s, 0.27, 0.022, 0.080)], yellow)
        rig.mesh(f"forearm_{side}", f"elbow_{side}",
                 [segment(Y(708), Y(892), 339 * s, 367 * s, 222 * s, 214 * s, 0.285, 0.055, 0.016)], yellow)

        # C자형 손: 열린 쪽이 아래-안쪽
        hc = (sx * 383 * s, Y(968), 0.0)
        gap_dir = 242 if sx > 0 else 298
        gap = 96
        path = []
        for i in range(33):
            a = math.radians(gap_dir + gap / 2 + (360 - gap) * i / 32)
            path.append((hc[0] + math.cos(a) * 64 * s, hc[1] + math.sin(a) * 64 * s, hc[2]))
        rig.mesh(f"hand_{side}", f"wrist_{side}",
                 [sweep(path, 39 * s, 0.075, seg=24, power=3.0),
                  move(rounded_box((0.075, 0.030, 0.075), 0.028), (sx * 364 * s, Y(893), 0))], yellow)

        # 다리 + 발
        hip = (sx * 121 * s, 0.775, 0)
        ankle = (sx * 159 * s, Y(1350), 0)
        rig.joint(f"hip_{side}", "body", hip)
        rig.joint(f"foot_{side}", f"hip_{side}", ankle)
        y_top, y_bot = Y(917), Y(1372)
        hy = (y_top - y_bot) / 2

        def leg_warp(x, y, z, sx=sx, y_top=y_top, y_bot=y_bot, hy=hy):
            t = (hy - y) / (2 * hy)
            w = lerp(230, 258, t) / 258
            return (x * w + sx * lerp(121, 158, t) * s, y + (y_top + y_bot) / 2, z * lerp(0.95, 1.0, t))

        rig.mesh(f"leg_{side}", f"hip_{side}",
                 [rounded_box((129 * s, hy, 0.20), 0.045, warp=leg_warp)], green)
        fh = (Y(1350) - 0) / 2
        rig.mesh(f"foot_{side}", f"foot_{side}",
                 [move(rounded_box((133 * s, fh, 0.210), 0.040), (sx * 161 * s, fh, 0.004))], green)

    ey = Y(251) - head_c[1]
    eye = dict(rx=12.6 * s, ry=27.5 * s, sep=33.5 * s, y=ey)
    face_mesh(rig, "eyes", "head", head_c, {
        "default": eye,
        "happy": dict(eye, rx=19 * s, ry=20 * s, arc=17 * s),
        "surprise": dict(eye, rx=17 * s, ry=34 * s, sep=36 * s, y=ey + 4 * s),
        "sad": dict(eye, ry=25 * s, cutOut=0.62, tilt=-14, y=ey - 6 * s),
        "angry": dict(eye, rx=17 * s, cutIn=0.72, tilt=12),
    }, head_surface, black, "eyes")

    ym = head_c[1]
    stroke = 6.4 * s

    def U(half, y_end, depth, power=0.8):
        return lambda u: (u * half, y_end - depth * max(1 - u * u, 0) ** power)

    smile = U(59 * s, Y(338) - ym, 47 * s)
    face_mesh(rig, "mouth", "head", head_c, {
        "default": dict(top=smile, bot=smile, stroke=stroke),
        "happy": dict(top=U(68 * s, Y(331) - ym, 8 * s), bot=U(68 * s, Y(331) - ym, 68 * s), stroke=stroke),
        "surprise": dict(top=lambda u: (u * 27 * s, Y(362) - ym + math.sqrt(max(1 - u * u, 0)) * 33 * s),
                         bot=lambda u: (u * 27 * s, Y(362) - ym - math.sqrt(max(1 - u * u, 0)) * 33 * s),
                         stroke=stroke),
        "sad": dict(top=U(42 * s, Y(378) - ym, -28 * s), bot=U(42 * s, Y(378) - ym, -28 * s), stroke=stroke),
        "angry": dict(top=U(50 * s, Y(374) - ym, -20 * s, 0.6), bot=U(50 * s, Y(380) - ym, -6 * s), stroke=stroke),
    }, head_surface, black, "mouth")

    provisional = ["머리·몸통·팔·다리의 전후 깊이", "후면 형상(정면 외형을 연장)", "팔꿈치 위치(상완/전완 이음선 기준)",
                   "손의 두께"]
    return rig, {"id": "GA-CHAR-NOOB", "name": "뉴비(NOOB)", "height": 2.0, "provisional": provisional}


# ---------------------------------------------------------------- 구비
def build_gubby():
    g = 1.15 / 1270  # m / px (귀끝 1.15 m, 뉴비 대비 크기는 임시 설계값)

    def P(l, v, f):
        return (l * g, v * g, f * g)

    rig = Rig("GUBBY")
    white = material("gubby_white", "#e6e5e2", 0.40)
    black = material("gubby_black", "#0d0d0e", 0.35)

    rig.joint("root", None, (0, 0, 0))
    rig.joint("body", "root", P(0, 400, 0))

    def body_warp(x, y, z):
        t = y / (232 * g)  # -1(아래) ~ 1(위)
        k = 1.0 - 0.07 * max(-t, 0) ** 2
        return (x * k, y + 432 * g, z * k)

    rig.mesh("body", "body", [rounded_box((318 * g, 232 * g, 312 * g), 178 * g, 162 * g, warp=body_warp)], white)

    head_c = P(0, 757, 232)
    hh = (232 * g, 200 * g, 208 * g)
    hr = 156 * g
    rig.joint("head", "body", P(0, 610, 175))
    rig.mesh("head", "head", [move(rounded_box(hh, hr, 164 * g), head_c)], white)

    def head_surface(x, y):
        a, b, c = hh
        r = lerp(hr, 164 * g, smooth((y / b + 0.35) / 0.7))
        dx, dy = max(abs(x) - (a - r), 0), max(abs(y) - (b - r), 0)
        return (c - r) + math.sqrt(max(r * r - dx * dx - dy * dy, 0))

    # 귀: 옆에서 보면 직각삼각형인 쐐기(뒤 모서리 수직, 앞면 경사)
    for side, sx in (("L", 1), ("R", -1)):
        base = P(sx * 130, 920, 232 - 85)
        rig.joint(f"ear_{side}", "head", base)
        profile = [(-108, -30), (158, -30), (158, 20), (-52, 282), (-108, 272)]  # (f, v)
        half_t = 52 * g
        bm = bmesh.new()
        left = [bm.verts.new((-half_t, v * g, f * g)) for f, v in profile]
        right = [bm.verts.new((half_t, v * g, f * g)) for f, v in profile]
        bm.faces.new(left)
        bm.faces.new(right[::-1])
        n = len(profile)
        for i in range(n):
            bm.faces.new((left[i], right[i], right[(i + 1) % n], left[(i + 1) % n]))
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bmesh.ops.bevel(bm, geom=bm.edges[:], offset=9 * g, segments=3, affect="EDGES", profile=0.5)
        bm.verts.index_update()
        v = [tuple(x.co) for x in bm.verts]
        f = [[x.index for x in face.verts] for face in bm.faces]
        bm.free()
        roll = math.radians(-13 * sx)  # 바깥으로 벌어짐

        def rolled(x, y, z, roll=roll, base=base):
            return (x * math.cos(roll) - y * math.sin(roll) + base[0],
                    x * math.sin(roll) + y * math.cos(roll) + base[1], z + base[2])

        rig.mesh(f"ear_{side}", f"ear_{side}", [transform((v, f), rolled)], white, smooth_angle=35)

    for name, sx, sf in (("FL", 1, 1), ("FR", -1, 1), ("BL", 1, -1), ("BR", -1, -1)):
        l, f = sx * 196, sf * 200
        rig.joint(f"leg_{name}", "body", P(l, 262, f))
        prof = []
        for i in range(8):
            a = math.pi / 2 * i / 7
            prof.append((58 - 58 * math.cos(a), 63 * math.sin(a) if i else 4))
        prof += [(120, 64), (200, 63), (262, 52), (286, 26)]
        rig.mesh(f"leg_{name}", f"leg_{name}", [move(lathe([(y * g, r * g) for y, r in prof]), P(l, 0, f))], white)

    tail_c = P(0, 640, -292)
    rig.joint("tail", "body", P(0, 615, -262))
    ball = rounded_box((64 * g,) * 3, 64 * g)
    rig.mesh("tail", "tail", [move(ball, tail_c)], white)

    ey = 52 * g
    eye = dict(rx=19 * g, ry=29 * g, sep=47 * g, y=ey, tilt=36, cx=7 * g)
    # tilt 부호: 양수 = 위쪽이 바깥으로 벌어짐 "\\ /" (원본), 음수 = 위쪽이 모임 "/ \\"
    face_mesh(rig, "eyes", "head", head_c, {
        "default": eye,
        "happy": dict(eye, rx=30 * g, ry=26 * g, sep=56 * g, tilt=0, arc=26 * g),
        "surprise": dict(eye, rx=30 * g, ry=40 * g, sep=60 * g, tilt=0),
        "sad": dict(eye, ry=30 * g, tilt=-28, lid=(0.3, -0.8), y=ey - 8 * g),
        "angry": dict(eye, rx=23 * g, tilt=36, lid=(0.12, 0.75), sep=52 * g),
    }, head_surface, black, "eyes")

    ym = -83 * g
    stroke = 7.6 * g
    wavy = curve_points([(x * 0.93 * g, ym + y * g) for x, y in
                         [(-108, -3), (-76, -16), (-40, -13), (5, 2), (46, 15), (63, 14), (71, -1), (86, -4), (108, 3)]])

    def U(half, y_end, depth, power=0.8):
        return lambda u: (u * half, y_end - depth * max(1 - u * u, 0) ** power)

    face_mesh(rig, "mouth", "head", head_c, {
        "default": dict(top=wavy, bot=wavy, stroke=stroke),
        "happy": dict(top=U(78 * g, ym + 20 * g, 10 * g), bot=U(78 * g, ym + 20 * g, 80 * g), stroke=stroke),
        "surprise": dict(top=lambda u: (u * 34 * g, ym + math.sqrt(max(1 - u * u, 0)) * 40 * g),
                         bot=lambda u: (u * 34 * g, ym - math.sqrt(max(1 - u * u, 0)) * 40 * g), stroke=stroke),
        "sad": dict(top=U(56 * g, ym - 26 * g, -34 * g), bot=U(56 * g, ym - 26 * g, -34 * g), stroke=stroke),
        "angry": dict(top=curve_points([(x * g, ym + y * g) for x, y in [(-90, -20), (-45, 6), (0, -8), (45, 6), (90, -20)]]),
                      bot=curve_points([(x * g, ym + y * g) for x, y in [(-90, -20), (-45, 6), (0, -8), (45, 6), (90, -20)]]),
                      stroke=stroke),
    }, head_surface, black, "mouth")

    provisional = ["뉴비 대비 상대 크기(전고 1.15 m)", "후면 형상과 꼬리 위치", "좌우 대칭 가정(원본은 3/4 시점 1장)",
                   "귀 두께·벌어짐 각도"]
    return rig, {"id": "GA-CHAR-GUBBY", "name": "구비(GUBBY)", "height": 1.15, "provisional": provisional}


# ---------------------------------------------------------------- 내보내기
def support_points(ob, count=160):
    """지면 접촉 계산용 지지점(관절 로컬, glTF)."""
    verts = [v.co for v in ob.data.vertices]
    picked = {}
    for i in range(count):
        y = 1 - 2 * (i + 0.5) / count
        r = math.sqrt(1 - y * y)
        a = math.pi * (3 - math.sqrt(5)) * i
        d = Vector((r * math.cos(a), r * math.sin(a), y))
        k = max(range(len(verts)), key=lambda j: verts[j].dot(d))
        picked[k] = verts[k]
    return [[round(c, 5) for c in G(v)] for v in picked.values()]


def export(builder, key):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    rig, info = builder()
    bpy.context.view_layer.update()
    parts, total_verts = [], 0
    for ob, joint in rig.meshes:
        xs = [G(v.co) for v in ob.data.vertices]
        lo = [min(p[i] for p in xs) for i in range(3)]
        hi = [max(p[i] for p in xs) for i in range(3)]
        total_verts += len(xs)
        parts.append({
            "name": ob.name, "joint": f"{rig.prefix}_j_{joint}", "vertices": len(xs),
            "polygons": len(ob.data.polygons), "size": [round(hi[i] - lo[i], 4) for i in range(3)],
            "material": ob.data.materials[0].name, "color": ob.data.materials[0]["hex"],
            "morphs": [k.name for k in ob.data.shape_keys.key_blocks][1:] if ob.data.shape_keys else [],
            "points": support_points(ob),
        })
    joints = [{"name": f"{rig.prefix}_j_{n}", "short": n,
               "parent": f"{rig.prefix}_j_{rig.joints[n][2]}" if rig.joints[n][2] else None,
               "t": [round(c, 5) for c in rig.joints[n][3]]} for n in rig.order]

    d = os.path.join(OUT, key)
    os.makedirs(d, exist_ok=True)
    root = rig.joints["root"][0]
    root["master_id"] = info["id"]
    root["master_version"] = VERSION
    bpy.context.scene["master_id"] = info["id"]
    bpy.context.scene["master_version"] = VERSION
    bpy.ops.wm.save_as_mainfile(filepath=os.path.join(d, f"{key}_master.blend"), compress=True)
    bpy.ops.export_scene.gltf(filepath=os.path.join(d, f"{key}_master.glb"), export_format="GLB",
                              export_yup=True, export_apply=False, export_animations=False,
                              export_morph=True, export_morph_normal=True, export_extras=True)
    info.update(version=VERSION, glb=f"{key}/{key}_master.glb", prefix=rig.prefix, joints=joints, parts=parts,
                expressions=["default", "happy", "surprise", "sad", "angry"], meshCount=len(parts),
                vertexCount=total_verts)
    print(info["id"], "meshes", len(parts), "joints", len(joints), "verts", total_verts)
    return info


masters = {
    "schema": "globloani.masters/1",
    "coordinates": {"up": "+Y", "front": "+Z", "unit": "m", "handedness": "right", "format": "glTF 2.0"},
    "characters": {"noob": export(build_noob, "noob"), "gubby": export(build_gubby, "gubby")},
}
with open(os.path.join(OUT, "masters.json"), "w") as fh:
    json.dump(masters, fh, ensure_ascii=False, separators=(",", ":"))
