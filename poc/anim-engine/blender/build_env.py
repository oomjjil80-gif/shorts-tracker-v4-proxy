"""배경·소품 MASTER 생성기 (자체 절차적 디자인, 외부 자산 없음).

실행: python build_env.py <assets 디렉터리>            등록부에 없는 것만 만든다(이미 있는 파일은 다시 쓰지 않는다)
      python build_env.py --remake a,b <assets 디렉터리>  이름을 준 것만 다시 만든다(1.1.0 추가분만)
추가분(소품·배경·문·앞벽)은 env_more.py 에 있다.
출력: env/props/<key>.glb, env/bg/<key>.glb, env/registry.json
좌표는 glTF(Y-up, +Z 정면, 미터). Blender(Z-up)로 변환해 만들고 glTF 로 내보낸다.
"""
import json
import math
import os
import sys

import bpy  # noqa: I001
import bmesh
from mathutils import Matrix, Quaternion, Vector

OUT = os.path.join(os.path.abspath(sys.argv[-1]), "env")
VERSION = "1.0.0"


def B(p):
    return Vector((p[0], -p[2], p[1]))


def G(v):
    return (v.x, v.z, -v.y)


def linear(h):
    out = []
    for i in (1, 3, 5):
        c = int(h[i:i + 2], 16) / 255
        out.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return out


def quat(rot):
    """glTF YXZ 오일러(도) → Blender 쿼터니언."""
    rx, ry, rz = (math.radians(d) for d in rot)
    q = Quaternion((0, 1, 0), ry) @ Quaternion((1, 0, 0), rx) @ Quaternion((0, 0, 1), rz)
    return Quaternion((q.w, q.x, -q.z, q.y))


class Model:
    """(노드, 재질)별로 조각을 모아 메시 하나로 만든다. 노드는 개폐 관절·숨김 단위."""

    def __init__(self, name):
        bpy.ops.wm.read_factory_settings(use_empty=True)
        self.name = name
        self.mats = {}
        self.nodes = {"": (0, 0, 0)}
        self.buf = {}
        self.node = ""

    def mat(self, color, rough=0.45):
        key = f"{color}_{int(rough * 100)}"
        if key not in self.mats:
            m = bpy.data.materials.new(f"env_{key}")
            m.use_nodes = True
            b = m.node_tree.nodes["Principled BSDF"]
            b.inputs["Base Color"].default_value = (*linear(color), 1)
            b.inputs["Roughness"].default_value = rough
            b.inputs["Metallic"].default_value = 0.0
            b.inputs["Specular IOR Level"].default_value = 0.4
            m["hex"] = color
            m["rough"] = rough
            self.mats[key] = m
        return key

    def joint(self, name, pivot):
        self.nodes[name] = pivot
        self.node = name

    def root(self):
        self.node = ""

    def _add(self, bm, mat, pos, rot, smooth):
        q = quat(rot)
        t = B(pos) - B(self.nodes[self.node])
        verts = [q @ v.co + t for v in bm.verts]
        bm.verts.index_update()
        faces = [[v.index for v in f.verts] for f in bm.faces]
        bm.free()
        buf = self.buf.setdefault((self.node, mat, smooth), ([], []))
        base = len(buf[0])
        buf[0].extend(verts)
        buf[1].extend([[i + base for i in f] for f in faces])

    # ── 기본 도형 (치수는 glTF 기준: w=x, h=y, d=z) ──
    def box(self, size, pos, color, r=0.025, rough=0.45, rot=(0, 0, 0), seg=2):
        w, h, d = size
        bm = bmesh.new()
        bmesh.ops.create_cube(bm, size=1)
        bmesh.ops.scale(bm, vec=(w, d, h), verts=bm.verts)
        r = min(r, min(size) * 0.45)
        if r > 0.001:
            bmesh.ops.bevel(bm, geom=bm.edges[:], offset=r, segments=seg, affect="EDGES", profile=0.5)
        self._add(bm, self.mat(color, rough), pos, rot, 40)

    def cyl(self, rt, rb, h, pos, color, r=0.012, rough=0.45, rot=(0, 0, 0), seg=24):
        bm = bmesh.new()
        bmesh.ops.create_cone(bm, cap_ends=True, segments=seg, radius1=rb, radius2=max(rt, 0.001), depth=h)
        r = min(r, h * 0.45, max(rb, rt) * 0.45)
        if r > 0.001 and rt > 0.01 and rb > 0.01:
            edges = [e for e in bm.edges if len(e.link_faces) == 2 and e.calc_face_angle(0) > math.radians(45)]
            bmesh.ops.bevel(bm, geom=edges, offset=r, segments=2, affect="EDGES", profile=0.5)
        self._add(bm, self.mat(color, rough), pos, rot, 45)

    def sph(self, r, pos, color, rough=0.45, scale=(1, 1, 1), seg=20):
        bm = bmesh.new()
        bmesh.ops.create_uvsphere(bm, u_segments=seg, v_segments=seg * 2 // 3, radius=r)
        bmesh.ops.scale(bm, vec=(scale[0], scale[2], scale[1]), verts=bm.verts)
        self._add(bm, self.mat(color, rough), pos, (0, 0, 0), 60)

    def lathe(self, profile, pos, color, rough=0.45, seg=28, rot=(0, 0, 0), scale=(1, 1)):
        """profile: [(y, radius)] 를 Y축으로 회전."""
        bm = bmesh.new()
        rings = []
        for y, r in profile:
            rings.append([bm.verts.new((r * math.cos(2 * math.pi * k / seg) * scale[0],
                                        -r * math.sin(2 * math.pi * k / seg) * scale[1], y)) for k in range(seg)])
        for a, b in zip(rings, rings[1:]):
            for k in range(seg):
                bm.faces.new((a[k], a[(k + 1) % seg], b[(k + 1) % seg], b[k]))
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        self._add(bm, self.mat(color, rough), pos, rot, 50)

    def torus(self, R, r, pos, color, rough=0.45, rot=(0, 0, 0), arc=360, seg=32, sub=8):
        bm = bmesh.new()
        closed = arc >= 360
        n = seg if closed else seg + 1
        rings = []
        for i in range(n):
            a = math.radians(arc) * i / seg
            rings.append([bm.verts.new(((R + r * math.cos(2 * math.pi * k / sub)) * math.cos(a),
                                        -(R + r * math.cos(2 * math.pi * k / sub)) * math.sin(a),
                                        r * math.sin(2 * math.pi * k / sub))) for k in range(sub)])
        for i in range(seg):
            a, b = rings[i], rings[(i + 1) % n]
            for k in range(sub):
                bm.faces.new((a[k], b[k], b[(k + 1) % sub], a[(k + 1) % sub]))
        if not closed:
            bm.faces.new(rings[0][::-1])
            bm.faces.new(rings[-1])
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        self._add(bm, self.mat(color, rough), pos, rot, 60)

    def wedge(self, r, pos, color, start, span, rough=0.45, seg=8, rings=20):
        """구의 세로 조각(경도 start~start+span 도)."""
        bm = bmesh.new()
        rows = []
        for j in range(rings + 1):
            t = math.pi * j / rings
            rows.append([bm.verts.new((r * math.sin(t) * math.cos(math.radians(start + span * k / seg)),
                                       -r * math.sin(t) * math.sin(math.radians(start + span * k / seg)),
                                       r * math.cos(t))) for k in range(seg + 1)])
        for a, b in zip(rows, rows[1:]):
            for k in range(seg):
                bm.faces.new((a[k], b[k], b[k + 1], a[k + 1]))
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        self._add(bm, self.mat(color, rough), pos, (0, 0, 0), 60)

    # ── 내보내기 ──
    def export(self, path, root_name):
        col = bpy.context.scene.collection
        root = bpy.data.objects.new(root_name, None)
        col.objects.link(root)
        empties = {"": root}
        for n, pivot in self.nodes.items():
            if n:
                e = bpy.data.objects.new(f"{root_name}_{n}", None)
                col.objects.link(e)
                e.parent = root
                e.location = B(pivot)
                empties[n] = e
        lo, hi, tris = [1e9] * 3, [-1e9] * 3, 0
        for i, ((node, mat, smooth), (verts, faces)) in enumerate(sorted(self.buf.items(), key=lambda kv: str(kv[0]))):
            me = bpy.data.meshes.new(f"{root_name}_m{i}")
            me.from_pydata(verts, [], faces)
            me.validate()
            me.shade_smooth()
            me.set_sharp_from_angle(angle=math.radians(smooth))
            me.materials.append(self.mats[mat])
            ob = bpy.data.objects.new(f"{root_name}_m{i}", me)
            col.objects.link(ob)
            ob.parent = empties[node]
            off = B(self.nodes[node])
            for v in verts:
                g = G(v + off)
                lo = [min(lo[k], g[k]) for k in range(3)]
                hi = [max(hi[k], g[k]) for k in range(3)]
            tris += sum(len(f) - 2 for f in faces)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        bpy.ops.export_scene.gltf(filepath=path, export_format="GLB", export_yup=True, export_apply=False,
                                  export_animations=False, export_extras=True)
        colors = sorted({(m["hex"], round(m["rough"], 2)) for m in self.mats.values()})
        return {"min": [round(v, 4) for v in lo], "max": [round(v, 4) for v in hi], "triangles": tris,
                "materials": [{"color": c, "roughness": r} for c, r in colors], "bytes": os.path.getsize(path)}


# ══════════════════════════════════════════════════════════ 소품 30종
WOOD, WOOD_D, WHITE, STEEL, DARK = "#d9a066", "#a8713f", "#f4f2ee", "#b9c2cc", "#2b2f36"
RED, BLUE, YEL, PINK, MINT, GREEN = "#e4564f", "#4a86d8", "#ffd45c", "#f59ab5", "#8fd3bd", "#63b06a"

PROPS = []  # (key, 이름, 생성 함수, 메타)


def prop(key, name, **meta):
    def deco(fn):
        PROPS.append((key, name, fn, meta))
        return fn
    return deco


def legs(m, w, d, h, color=WOOD_D, r=0.04):
    for sx in (-1, 1):
        for sz in (-1, 1):
            m.cyl(r, r * 0.8, h, (sx * (w / 2 - r * 1.8), h / 2, sz * (d / 2 - r * 1.8)), color)


@prop("sofa", "소파", movable=False, use=[0, 0.5, 0.15],
      collision=[[[-1.1, 0, -0.45], [1.1, 0.5, 0.45]], [[-1.1, 0.5, -0.45], [1.1, 0.98, -0.18]]])
def sofa(m):
    m.box((2.2, 0.32, 0.9), (0, 0.23, 0), "#6fa8dc", 0.1, 0.8, seg=3)
    for sx in (-1, 1):
        m.box((0.86, 0.16, 0.66), (sx * 0.45, 0.44, 0.08), "#85bbe8", 0.07, 0.85, seg=3)
        m.box((0.26, 0.42, 0.9), (sx * 0.98, 0.48, 0), "#6fa8dc", 0.11, 0.8, seg=3)
        m.box((0.83, 0.48, 0.22), (sx * 0.44, 0.72, -0.3), "#85bbe8", 0.1, 0.85, rot=(-7, 0, 0), seg=3)
    m.box((2.2, 0.55, 0.18), (0, 0.62, -0.38), "#6fa8dc", 0.08, 0.8, seg=3)
    for sx in (-1, 1):
        for sz in (-1, 1):
            m.cyl(0.05, 0.035, 0.08, (sx * 0.95, 0.04, sz * 0.33), WOOD_D)


@prop("living_table", "거실 테이블", movable=True, use=[0, 0.47, 0], collision=[[[-0.55, 0.38, -0.3], [0.55, 0.46, 0.3]]])
def living_table(m):
    m.box((1.1, 0.08, 0.6), (0, 0.42, 0), WOOD, 0.035)
    m.box((0.9, 0.04, 0.44), (0, 0.19, 0), WOOD_D, 0.015)
    legs(m, 1.1, 0.6, 0.39)


@prop("tv", "TV", movable=False, use=[0, 0.95, 0.1])
def tv(m):
    m.box((1.6, 0.42, 0.42), (0, 0.23, 0), "#efe3cf", 0.04)
    for sx in (-0.4, 0.4):
        m.box((0.72, 0.3, 0.02), (sx, 0.23, 0.215), WOOD, 0.01)
        m.sph(0.025, (sx, 0.23, 0.235), WOOD_D)
    m.box((0.3, 0.04, 0.22), (0, 0.46, 0), DARK, 0.012)
    m.box((0.08, 0.14, 0.06), (0, 0.54, -0.03), DARK, 0.02)
    m.box((1.45, 0.82, 0.08), (0, 1.02, 0), DARK, 0.03, 0.3)
    m.box((1.34, 0.71, 0.012), (0, 1.02, 0.042), "#3f6f9e", 0.004, 0.15)
    m.box((0.5, 0.05, 0.004), (-0.3, 1.24, 0.05), "#8fc0ea", 0.001, 0.15, rot=(0, 0, 28))


@prop("chair", "의자", movable=True, use=[0, 0.52, 0], grip=[0, 1.02, -0.24])
def chair(m):
    m.box((0.54, 0.09, 0.52), (0, 0.48, 0), MINT, 0.04)
    legs(m, 0.54, 0.52, 0.45)
    for sx in (-1, 1):
        m.cyl(0.03, 0.03, 0.62, (sx * 0.2, 0.82, -0.22), WOOD_D)
    m.box((0.54, 0.26, 0.08), (0, 1.02, -0.22), MINT, 0.04)


@prop("dining_table", "식탁", movable=False, use=[0, 0.86, 0], collision=[[[-0.7, 0.73, -0.425], [0.7, 0.83, 0.425]]])
def dining_table(m):
    m.box((1.4, 0.09, 0.85), (0, 0.78, 0), WOOD, 0.04)
    legs(m, 1.4, 0.85, 0.74, r=0.055)


@prop("fridge", "냉장고", movable=False, grip=[0.33, 1.3, 0.47], use=[0, 1.05, 0.1],
      openable={"node": "door", "axis": "y", "openDeg": -112},
      collision=[[[-0.49, 0, -0.38], [-0.41, 2.1, 0.34]], [[0.41, 0, -0.38], [0.49, 2.1, 0.34]],
                 [[-0.49, 0, -0.38], [0.49, 2.1, -0.3]], [[-0.49, 0, -0.38], [0.49, 0.16, 0.34]], [[-0.49, 2.0, -0.38], [0.49, 2.11, 0.34]]])
def fridge(m):
    white, inner = "#eef4f7", "#d5ecf4"
    m.box((0.98, 0.14, 0.72), (0, 0.07, -0.02), STEEL, 0.02)
    m.box((0.08, 1.96, 0.72), (-0.45, 1.12, -0.02), white, 0.035)
    m.box((0.08, 1.96, 0.72), (0.45, 1.12, -0.02), white, 0.035)
    m.box((0.98, 0.1, 0.72), (0, 2.06, -0.02), white, 0.045)
    m.box((0.86, 1.94, 0.07), (0, 1.1, -0.34), inner, 0.01)
    for y in (0.17, 0.68, 1.5):
        m.box((0.83, 0.035, 0.62), (0, y, -0.02), "#bfe3ee", 0.012, 0.25)
    m.box((0.3, 0.18, 0.22), (-0.2, 0.28, -0.1), GREEN, 0.07)
    m.cyl(0.07, 0.07, 0.28, (0.24, 1.66, -0.12), "#ffb347", 0.03)
    m.cyl(0.035, 0.035, 0.06, (0.24, 1.83, -0.12), WHITE)
    m.box((0.16, 0.24, 0.16), (-0.24, 1.64, -0.12), WHITE, 0.03)
    m.box((0.3, 0.05, 0.02), (0, 1.99, -0.29), "#fff6c8", 0.008, 0.2)
    m.joint("door", (-0.49, 0, 0.36))
    m.box((0.98, 1.98, 0.09), (0, 1.11, 0.385), white, 0.045, 0.3, seg=3)
    m.box((0.055, 0.6, 0.05), (0.33, 1.3, 0.47), STEEL, 0.022, 0.25)
    for y in (1.04, 1.56):
        m.box((0.05, 0.05, 0.06), (0.33, y, 0.44), STEEL, 0.015)
    m.box((0.2, 0.16, 0.012), (-0.18, 1.6, 0.434), YEL, 0.004)
    m.sph(0.03, (-0.18, 1.7, 0.444), RED)
    m.root()


@prop("microwave", "전자레인지", movable=False, grip=[0.12, 0.18, 0.25], use=[0, 0.17, 0],
      openable={"node": "door", "axis": "y", "openDeg": -105})
def microwave(m):
    body = "#e9ecef"
    m.box((0.64, 0.05, 0.4), (0, 0.035, 0), body, 0.012)
    m.box((0.64, 0.05, 0.4), (0, 0.335, 0), body, 0.012)
    m.box((0.05, 0.3, 0.4), (-0.295, 0.185, 0), body, 0.012)
    m.box((0.19, 0.3, 0.4), (0.225, 0.185, 0), body, 0.012)
    m.box((0.45, 0.28, 0.03), (-0.09, 0.185, -0.185), DARK, 0.005)
    m.cyl(0.14, 0.14, 0.015, (-0.09, 0.068, 0), "#cfe9f2", 0.004, 0.2)
    for y in (0.26, 0.19, 0.12):
        m.cyl(0.025, 0.025, 0.02, (0.23, y, 0.205), STEEL, rot=(90, 0, 0))
    for x, z in ((-0.25, -0.14), (0.25, -0.14), (-0.25, 0.14), (0.25, 0.14)):
        m.cyl(0.03, 0.03, 0.012, (x, 0.006, z), DARK)
    m.joint("door", (-0.32, 0, 0.21))
    m.box((0.45, 0.3, 0.035), (-0.095, 0.185, 0.22), "#4a5560", 0.015, 0.25)
    m.box((0.33, 0.2, 0.006), (-0.11, 0.185, 0.24), "#7fa3bd", 0.002, 0.1)
    m.box((0.03, 0.22, 0.035), (0.09, 0.185, 0.255), STEEL, 0.012)
    m.root()


def counter(m, w, color="#f6d7a7"):
    m.box((w, 0.84, 0.62), (0, 0.44, 0), color, 0.03)
    m.box((w + 0.06, 0.08, 0.68), (0, 0.9, 0), WHITE, 0.03, 0.3)
    n = max(1, round(w / 0.5))
    for i in range(n):
        x = -w / 2 + (i + 0.5) * w / n
        m.box((w / n - 0.07, 0.62, 0.02), (x, 0.42, 0.315), "#fbe6c2", 0.01)
        m.box((0.14, 0.03, 0.035), (x, 0.66, 0.338), WOOD_D, 0.012)


@prop("sink", "싱크대", movable=False, use=[0, 0.96, 0.05],
      collision=[[[-0.63, 0, -0.34], [0.63, 0.94, 0.34]]])
def sink(m):
    counter(m, 1.2)
    m.box((0.56, 0.02, 0.4), (0, 0.944, 0.02), STEEL, 0.008, 0.25)
    m.box((0.46, 0.012, 0.3), (0, 0.956, 0.02), "#8b97a5", 0.005, 0.25)
    m.cyl(0.028, 0.028, 0.26, (0, 1.07, -0.24), STEEL, rough=0.2)
    m.torus(0.1, 0.026, (0, 1.19, -0.14), STEEL, 0.2, rot=(0, 90, 90), arc=180)
    for sx in (-1, 1):
        m.cyl(0.035, 0.035, 0.05, (sx * 0.13, 0.965, -0.24), BLUE if sx < 0 else RED)


@prop("stove", "가스레인지", movable=False, use=[-0.2, 1.0, 0.05], openable={"node": "oven", "axis": "x", "openDeg": 80},
      grip=[0, 0.66, 0.39], collision=[[[-0.46, 0, -0.34], [0.46, 0.96, 0.36]]])
def stove(m):
    m.box((0.9, 0.86, 0.62), (0, 0.45, -0.01), "#dfe4ea", 0.035)
    m.box((0.94, 0.05, 0.66), (0, 0.9, 0), DARK, 0.02, 0.3)
    for x in (-0.22, 0.22):
        for z in (-0.15, 0.15):
            m.torus(0.1, 0.018, (x, 0.935, z), "#5b6370", 0.4)
            m.cyl(0.035, 0.04, 0.02, (x, 0.932, z), "#8a93a0")
    for i, x in enumerate((-0.3, -0.1, 0.1, 0.3)):
        m.cyl(0.035, 0.035, 0.045, (x, 0.79, 0.315), RED if i == 0 else DARK, rot=(90, 0, 0))
    m.joint("oven", (0, 0.14, 0.31))
    m.box((0.78, 0.56, 0.035), (0, 0.42, 0.318), "#c9d0d8", 0.015)
    m.box((0.56, 0.3, 0.008), (0, 0.4, 0.338), "#3a434e", 0.003, 0.15)
    m.box((0.6, 0.045, 0.05), (0, 0.66, 0.37), STEEL, 0.02, 0.25)
    m.root()


@prop("bed", "침대", movable=False, use=[0, 0.55, 0.1],
      collision=[[[-0.8, 0, -1.08], [0.8, 0.52, 1.08]], [[-0.82, 0.5, -1.12], [0.82, 1.15, -0.96]]])
def bed(m):
    m.box((1.6, 0.24, 2.16), (0, 0.22, 0), WOOD, 0.05)
    legs(m, 1.6, 2.16, 0.12, r=0.07)
    m.box((1.5, 0.2, 2.06), (0, 0.42, 0), WHITE, 0.08, 0.9, seg=3)
    m.box((1.56, 0.08, 1.35), (0, 0.53, 0.38), "#ffb3a7", 0.035, 0.9)
    m.box((1.57, 0.05, 0.24), (0, 0.555, -0.3), "#ff9688", 0.02, 0.9)
    m.box((1.64, 0.9, 0.13), (0, 0.66, -1.04), WOOD, 0.06)
    m.box((1.64, 0.4, 0.12), (0, 0.36, 1.06), WOOD, 0.05)


@prop("pillow", "베개", movable=True, grip=[0, 0.09, 0], use=[0, 0.15, 0])
def pillow(m):
    m.box((0.66, 0.17, 0.42), (0, 0.085, 0), "#fff7e0", 0.075, 0.95, seg=3)
    m.box((0.5, 0.012, 0.28), (0, 0.172, 0), "#ffe9a8", 0.005, 0.95)


@prop("desk", "책상", movable=False, use=[0, 0.82, 0],
      collision=[[[-0.65, 0.72, -0.32], [0.65, 0.82, 0.32]], [[0.25, 0, -0.3], [0.63, 0.72, 0.3]],
                 [[-0.63, 0, -0.3], [-0.53, 0.72, 0.3]]])
def desk(m):
    m.box((1.3, 0.08, 0.64), (0, 0.77, 0), WOOD, 0.035)
    m.box((0.38, 0.72, 0.58), (0.44, 0.37, 0), "#9fc9f0", 0.03)
    for y in (0.22, 0.45, 0.62):
        m.box((0.3, 0.015, 0.008), (0.44, y, 0.296), "#6f9fd0", 0.002)
        m.sph(0.022, (0.44, y + 0.05, 0.305), WHITE)
    for z in (-0.25, 0.25):
        m.cyl(0.04, 0.035, 0.73, (-0.58, 0.365, z), WOOD_D)


@prop("computer", "컴퓨터", movable=True, grip=[0, 0.3, 0.1], use=[0, 0.4, 0.26])
def computer(m):
    m.box((0.24, 0.5, 0.48), (0, 0.25, 0), "#e8eaee", 0.035)
    m.box((0.18, 0.04, 0.01), (0, 0.4, 0.244), DARK, 0.003)
    m.cyl(0.028, 0.028, 0.015, (0, 0.31, 0.245), BLUE, rot=(90, 0, 0), rough=0.2)
    for y in (0.08, 0.12, 0.16):
        m.box((0.17, 0.012, 0.006), (0, y, 0.243), STEEL, 0.001)


@prop("monitor", "모니터", movable=True, grip=[0, 0.3, 0], use=[0, 0.36, 0.05])
def monitor(m):
    m.box((0.28, 0.03, 0.2), (0, 0.015, 0), DARK, 0.012)
    m.box((0.06, 0.16, 0.04), (0, 0.1, -0.03), DARK, 0.015)
    m.box((0.7, 0.43, 0.05), (0, 0.39, 0), DARK, 0.02, 0.3)
    m.box((0.63, 0.36, 0.008), (0, 0.39, 0.027), "#62b0e8", 0.002, 0.15)
    m.sph(0.045, (-0.14, 0.4, 0.034), YEL, scale=(1, 1, 0.1))
    m.box((0.2, 0.03, 0.004), (0.1, 0.34, 0.034), WHITE, 0.001)


@prop("game_console", "게임기", movable=True, grip=[0.3, 0.04, 0.06], use=[0.3, 0.06, 0.06])
def game_console(m):
    m.box((0.34, 0.09, 0.26), (-0.06, 0.05, 0), "#f4f2ee", 0.03)
    m.box((0.2, 0.008, 0.02), (-0.06, 0.097, 0.04), BLUE, 0.002)
    m.cyl(0.02, 0.02, 0.012, (-0.18, 0.097, 0.07), GREEN)
    m.box((0.24, 0.05, 0.12), (0.3, 0.035, 0.06), "#5a5fd0", 0.024, seg=3)
    for sx in (-1, 1):
        m.box((0.07, 0.05, 0.1), (0.3 + sx * 0.1, 0.035, 0.11), "#5a5fd0", 0.024, rot=(0, sx * 16, 0), seg=3)
        m.cyl(0.017, 0.017, 0.018, (0.3 + sx * 0.06, 0.066, 0.045), DARK)
    m.sph(0.012, (0.37, 0.062, 0.085), RED)


@prop("toy_box", "장난감 상자", movable=True, grip=[0, 0.52, 0.27], use=[0, 0.45, 0],
      openable={"node": "lid", "axis": "x", "openDeg": -105},
      collision=[[[-0.42, 0, -0.27], [0.42, 0.55, 0.27]]])
def toy_box(m):
    for x, s in ((0, (0.82, 0.06, 0.52)),):
        m.box(s, (x, 0.04, 0), "#ffb347", 0.02)
    for sx in (-1, 1):
        m.box((0.07, 0.42, 0.52), (sx * 0.375, 0.26, 0), "#ffb347", 0.025)
    for sz in (-1, 1):
        m.box((0.82, 0.42, 0.07), (0, 0.26, sz * 0.225), "#ffb347", 0.025)
    m.sph(0.09, (0, 0.26, 0.262), BLUE, scale=(1, 1, 0.2))
    m.box((0.14, 0.14, 0.14), (-0.18, 0.44, 0), RED, 0.025, rot=(12, 30, 8))
    m.sph(0.1, (0.18, 0.42, -0.02), GREEN)
    m.joint("lid", (0, 0.48, -0.26))
    m.box((0.88, 0.09, 0.56), (0, 0.52, 0), "#ff8f5c", 0.04, seg=3)
    m.root()


@prop("toilet", "변기", movable=False, use=[0, 0.5, 0.08], openable={"node": "lid", "axis": "x", "openDeg": -100},
      grip=[0, 0.5, 0.33], collision=[[[-0.28, 0, -0.38], [0.28, 0.5, 0.34]], [[-0.3, 0.45, -0.4], [0.3, 0.92, -0.18]]])
def toilet(m):
    m.lathe([(0, 0.0), (0, 0.18), (0.05, 0.17), (0.2, 0.14), (0.34, 0.22), (0.44, 0.26), (0.46, 0.22), (0.42, 0.16), (0.34, 0.0)],
            (0, 0, 0.05), WHITE, 0.15, scale=(1, 1.12))
    m.box((0.56, 0.42, 0.2), (0, 0.7, -0.29), WHITE, 0.06, 0.15, seg=3)
    m.box((0.6, 0.06, 0.23), (0, 0.93, -0.29), WHITE, 0.028, 0.15)
    m.cyl(0.03, 0.03, 0.02, (0, 0.97, -0.29), STEEL)
    m.joint("lid", (0, 0.48, -0.19))
    m.cyl(0.27, 0.27, 0.035, (0, 0.485, 0.07), "#dbeef5", 0.014, 0.2)
    m.root()


@prop("washbasin", "세면대", movable=False, use=[0, 0.92, 0.1],
      collision=[[[-0.34, 0, -0.26], [0.34, 0.92, 0.26]]])
def washbasin(m):
    m.cyl(0.11, 0.14, 0.72, (0, 0.36, -0.05), WHITE, rough=0.15)
    m.lathe([(0.7, 0.0), (0.7, 0.16), (0.8, 0.3), (0.9, 0.33), (0.92, 0.29), (0.87, 0.22), (0.83, 0.0)],
            (0, 0, 0), WHITE, 0.15, scale=(1, 0.78))
    m.cyl(0.025, 0.025, 0.16, (0, 0.98, -0.2), STEEL, rough=0.2)
    m.box((0.05, 0.04, 0.16), (0, 1.05, -0.13), STEEL, 0.018, 0.2)
    m.box((0.12, 0.04, 0.07), (0.22, 0.93, -0.16), PINK, 0.018)


@prop("bathtub", "욕조", movable=False, use=[0, 0.55, 0],
      collision=[[[-0.88, 0, -0.45], [0.88, 0.66, 0.45]]])
def bathtub(m):
    m.box((1.66, 0.1, 0.8), (0, 0.16, 0), WHITE, 0.045, 0.15)
    for sz in (-1, 1):
        m.box((1.76, 0.5, 0.13), (0, 0.39, sz * 0.385), WHITE, 0.064, 0.15, seg=3)
    for sx in (-1, 1):
        m.box((0.13, 0.5, 0.78), (sx * 0.815, 0.39, 0), WHITE, 0.064, 0.15, seg=3)
        for sz in (-1, 1):
            m.sph(0.075, (sx * 0.7, 0.075, sz * 0.3), YEL)
    m.box((1.52, 0.02, 0.66), (0, 0.5, 0), "#a9ddf2", 0.008, 0.05)
    for x, z, r in ((-0.4, 0.05, 0.09), (-0.27, -0.08, 0.07), (-0.48, -0.1, 0.06), (0.35, 0.1, 0.055)):
        m.sph(r, (x, 0.53, z), WHITE, 0.3)
    m.sph(0.08, (0.2, 0.55, 0), YEL, scale=(1.2, 0.9, 1))
    m.sph(0.05, (0.27, 0.63, 0), YEL)
    m.cyl(0.001, 0.02, 0.05, (0.33, 0.62, 0), "#ff8a1f", rot=(0, 0, -90))


@prop("bath_door", "화장실 문", movable=False, grip=[0.3, 1.0, 0.1], use=[0, 1.0, 0],
      openable={"node": "door", "axis": "y", "openDeg": -100},
      collision=[[[-0.62, 0, -0.06], [-0.48, 2.2, 0.06]], [[0.48, 0, -0.06], [0.62, 2.2, 0.06]]])
def bath_door(m):
    for sx in (-1, 1):
        m.box((0.1, 2.2, 0.12), (sx * 0.53, 1.1, 0), WOOD_D, 0.025)
    m.box((1.16, 0.1, 0.12), (0, 2.23, 0), WOOD_D, 0.025)
    m.joint("door", (-0.47, 0, 0))
    m.box((0.94, 2.14, 0.06), (0, 1.09, 0), "#9fd6c8", 0.02)
    m.box((0.6, 0.5, 0.012), (0, 1.62, 0.033), "#d7f1f7", 0.004, 0.1)
    m.box((0.6, 0.7, 0.012), (0, 0.55, 0.033), "#8cc7b9", 0.004)
    for sz in (-1, 1):
        m.sph(0.045, (0.32, 1.0, sz * 0.085), YEL, 0.2)
        m.cyl(0.018, 0.018, 0.05, (0.32, 1.0, sz * 0.05), YEL, rot=(90, 0, 0))
    m.root()


@prop("cup", "컵", movable=True, grip=[0.12, 0.09, 0], use=[0, 0.18, 0.07])
def cup(m):
    m.lathe([(0, 0.0), (0, 0.072), (0.02, 0.08), (0.18, 0.085), (0.19, 0.075), (0.17, 0.07), (0.04, 0.065), (0.035, 0.0)],
            (0, 0, 0), BLUE, 0.3)
    m.cyl(0.068, 0.068, 0.008, (0, 0.15, 0), "#fff4dc", 0.002)
    m.torus(0.048, 0.014, (0.09, 0.095, 0), BLUE, 0.3, rot=(90, 0, 0), seg=20)


@prop("plate", "접시", movable=True, grip=[0.16, 0.025, 0], use=[0, 0.03, 0])
def plate(m):
    m.lathe([(0, 0.0), (0, 0.11), (0.012, 0.13), (0.035, 0.19), (0.045, 0.185), (0.025, 0.125), (0.018, 0.0)],
            (0, 0, 0), WHITE, 0.2)
    m.torus(0.155, 0.006, (0, 0.034, 0), BLUE, 0.3, rot=(0, 0, 0))


@prop("spoon", "숟가락", movable=True, grip=[0, 0.015, -0.08], use=[0, 0.02, 0.11])
def spoon(m):
    m.sph(0.042, (0, 0.016, 0.09), STEEL, 0.2, scale=(1, 0.4, 1.35))
    m.box((0.026, 0.014, 0.2), (0, 0.016, -0.04), STEEL, 0.006, 0.2)


@prop("pot", "냄비", movable=True, grip=[0.27, 0.16, 0], use=[0, 0.22, 0], openable={"node": "lid", "axis": "lift", "openDeg": 0})
def pot(m):
    m.lathe([(0, 0.0), (0, 0.17), (0.02, 0.2), (0.2, 0.21), (0.21, 0.195), (0.19, 0.19), (0.03, 0.18), (0.025, 0.0)],
            (0, 0, 0), RED, 0.25)
    for sx in (-1, 1):
        m.box((0.1, 0.03, 0.12), (sx * 0.245, 0.17, 0), DARK, 0.012)
    m.joint("lid", (0, 0.215, 0))
    m.lathe([(0.21, 0.215), (0.23, 0.2), (0.26, 0.1), (0.268, 0.0)], (0, 0, 0), RED, 0.25)
    m.sph(0.035, (0, 0.29, 0), DARK)
    m.root()


@prop("ramen", "라면", movable=True, grip=[0.18, 0.08, 0], use=[0, 0.15, 0])
def ramen(m):
    m.lathe([(0, 0.0), (0, 0.09), (0.02, 0.11), (0.12, 0.19), (0.135, 0.195), (0.13, 0.178), (0.1, 0.16), (0.095, 0.0)],
            (0, 0, 0), "#d9483f", 0.3)
    m.cyl(0.165, 0.165, 0.012, (0, 0.105, 0), "#f0a23c", 0.004, 0.2)
    for i in range(7):
        a = i * 2.399
        rr = 0.03 + 0.012 * (i % 3)
        m.torus(rr, 0.011, (0.06 * math.cos(a), 0.115 + 0.004 * (i % 3), 0.06 * math.sin(a)), "#ffe08a", 0.4,
                rot=(8 * (i % 3 - 1), 0, 7 * (i % 2)), seg=16, sub=6)
    m.sph(0.045, (0.07, 0.13, 0.03), WHITE, scale=(1, 0.45, 1.2))
    m.sph(0.02, (0.07, 0.148, 0.03), "#ffb020", scale=(1, 0.5, 1))
    for i in (0, 1):
        m.cyl(0.006, 0.009, 0.4, (-0.06 + i * 0.04, 0.155, -0.02), WOOD, rot=(90, 62, 0), seg=10)


@prop("cake", "케이크", movable=True, grip=[0.17, 0.02, 0], use=[0, 0.14, 0.1], openable=None)
def cake(m):
    m.lathe([(0, 0.0), (0, 0.19), (0.015, 0.215), (0.03, 0.21), (0.022, 0.19), (0.018, 0.0)], (0, 0, 0), "#cfe6f5", 0.2)
    m.joint("cake", (0, 0.02, 0))
    m.cyl(0.165, 0.165, 0.13, (0, 0.085, 0), "#ffe3c2", 0.02, 0.6)
    m.cyl(0.168, 0.168, 0.02, (0, 0.085, 0), "#e8707c", 0.004, 0.5)
    m.cyl(0.172, 0.172, 0.04, (0, 0.165, 0), "#fff6fa", 0.018, 0.35)
    for i in range(10):
        a = 2 * math.pi * i / 10
        m.sph(0.028, (0.155 * math.cos(a), 0.148, 0.155 * math.sin(a)), "#fff6fa", 0.35, scale=(1, 1.3, 1), seg=12)
    for i in range(5):
        a = 2 * math.pi * i / 5 + 0.3
        m.cyl(0.004, 0.032, 0.05, (0.095 * math.cos(a), 0.212, 0.095 * math.sin(a)), RED, seg=12)
        m.sph(0.009, (0.095 * math.cos(a), 0.24, 0.095 * math.sin(a)), GREEN, seg=8)
    m.cyl(0.011, 0.011, 0.11, (0, 0.24, 0), YEL, seg=10)
    m.sph(0.018, (0, 0.315, 0), "#ff9b2f", 0.2, scale=(1, 1.5, 1), seg=10)
    m.root()


@prop("icecream", "아이스크림", movable=True, grip=[0, 0.1, 0], use=[0, 0.29, 0.05])
def icecream(m):
    m.cyl(0.072, 0.008, 0.2, (0, 0.1, 0), "#d79b57", rough=0.6)
    for y in (0.09, 0.14, 0.19):
        m.torus(0.009 + y * 0.32, 0.005, (0, y, 0), "#b97f3f", 0.6, seg=20, sub=6)
    m.sph(0.084, (0, 0.235, 0), PINK, 0.4)
    m.sph(0.064, (0, 0.325, 0), "#fff1c9", 0.4)
    m.sph(0.018, (0, 0.395, 0), RED, 0.2)


@prop("carrot", "당근", movable=True, grip=[0, 0.07, 0], use=[0, 0.02, 0])
def carrot(m):
    m.cyl(0.075, 0.006, 0.34, (0, 0.17, 0), "#ff8a1f", rough=0.5)
    for y in (0.14, 0.22, 0.28):
        m.torus(0.02 + y * 0.175, 0.004, (0, y, 0), "#e06f10", 0.5, seg=20, sub=6)
    for x, h, a in ((-0.045, 0.16, 25), (0.0, 0.2, 0), (0.045, 0.16, -25)):
        m.cyl(0.004, 0.032, h, (x, 0.34 + h / 2 - 0.01, 0), "#48ab4c", rot=(0, 0, a), seg=10)


@prop("gift_box", "선물 상자", movable=True, grip=[0.21, 0.18, 0], use=[0, 0.36, 0],
      openable={"node": "lid", "axis": "lift", "openDeg": 0})
def gift_box(m):
    m.box((0.38, 0.3, 0.38), (0, 0.15, 0), "#7c6ee6", 0.025)
    m.box((0.075, 0.305, 0.39), (0, 0.153, 0), YEL, 0.008)
    m.box((0.39, 0.305, 0.075), (0, 0.153, 0), YEL, 0.008)
    m.joint("lid", (0, 0.3, 0))
    m.box((0.42, 0.08, 0.42), (0, 0.33, 0), "#9488f0", 0.02)
    m.box((0.08, 0.085, 0.43), (0, 0.332, 0), YEL, 0.008)
    m.box((0.43, 0.085, 0.08), (0, 0.332, 0), YEL, 0.008)
    for sx in (-1, 1):
        m.torus(0.055, 0.022, (sx * 0.055, 0.4, 0), YEL, 0.4, rot=(90, 0, sx * 28), seg=20)
    m.sph(0.032, (0, 0.385, 0), YEL)
    m.root()


@prop("ball", "공", movable=True, grip=[0, 0.16, 0], use=[0, 0.16, 0], collision=[])
def ball(m):
    # 비치볼 무늬: 세로 여섯 조각 + 위·아래 마개
    for i, color in enumerate((RED, WHITE, BLUE, WHITE, YEL, WHITE)):
        m.wedge(0.16, (0, 0.16, 0), color, i * 60, 60, 0.3)
    for y in (0.316, 0.004):
        m.sph(0.036, (0, y, 0), GREEN, 0.3, scale=(1, 0.25, 1), seg=14)


# ══════════════════════════════════════════════════════════ 배경 6종
BACK, FRONT, HALF, WALL_H = -2.2, 2.6, 3.1, 5.2
FLOOR_END = FRONT + 6.0


def floor_tiles(m, a, b, step, x0=-HALF, x1=HALF, z0=BACK, z1=FLOOR_END):
    m.box((x1 - x0, 0.1, z1 - z0), ((x0 + x1) / 2, -0.052, (z0 + z1) / 2), a, 0.0, 0.85)
    nx, nz = int((x1 - x0) / step) + 1, int((z1 - z0) / step) + 1
    for i in range(nx):
        for j in range(nz):
            if (i + j) % 2:
                w = min(step, x1 - (x0 + i * step))
                d = min(step, z1 - (z0 + j * step))
                if w > 0.02 and d > 0.02:
                    m.box((w, 0.004, d), (x0 + i * step + w / 2, -0.0008, z0 + j * step + d / 2), b, 0.0, 0.85)


def floor_planks(m, a, b, step=0.42):
    m.box((2 * HALF, 0.1, FLOOR_END - BACK), (0, -0.052, (FLOOR_END + BACK) / 2), a, 0.0, 0.6)
    i, x = 0, -HALF + step
    while x < HALF - 0.05:
        # 긴 선 하나로 만들면 카메라 뒤까지 뻗은 가는 삼각형이 캐릭터 위에 그려질 수 있어 1 m 안팎으로 나눈다
        n = max(1, round(FLOOR_END - BACK))
        for j in range(n):
            d = (FLOOR_END - BACK) / n
            m.box((0.014, 0.004, d), (x, -0.0008, BACK + d * (j + 0.5)), b, 0.0, 0.7)
        m.box((step, 0.004, 0.014), (x - step / 2, -0.0008, BACK + 0.9 + (i * 1.37) % 3.2), b, 0.0, 0.7)
        x += step
        i += 1


def walls(m, color, trim=WHITE, wainscot=None):
    for node, size, pos in (("wall_back", (2 * HALF + 0.3, WALL_H, 0.14), (0, WALL_H / 2, BACK - 0.07)),
                            ("wall_left", (0.14, WALL_H, FRONT - BACK), (-HALF - 0.07, WALL_H / 2, (FRONT + BACK) / 2)),
                            ("wall_right", (0.14, WALL_H, FRONT - BACK), (HALF + 0.07, WALL_H / 2, (FRONT + BACK) / 2))):
        m.joint(node, (0, 0, 0))
        m.box(size, pos, color, 0.0, 0.9)
        back = node == "wall_back"
        sx = -1 if node == "wall_left" else 1
        strip = (lambda h, y, t, c: m.box((2 * HALF, h, t), (0, y, BACK + t / 2), c, 0.01, 0.6)) if back else \
                (lambda h, y, t, c: m.box((t, h, FRONT - BACK), (sx * (HALF - t / 2), y, (FRONT + BACK) / 2), c, 0.01, 0.6))
        strip(0.14, 0.07, 0.04, trim)
        if wainscot:
            strip(0.85, 0.56, 0.022, wainscot)
            strip(0.06, 1.0, 0.035, trim)
    m.root()


def window(m, x, y, w=1.1, h=1.0, curtain="#ffd45c"):
    m.joint("wall_back", (0, 0, 0))
    z = BACK + 0.03
    m.box((w + 0.14, h + 0.14, 0.05), (x, y, z), WHITE, 0.025)
    m.box((w, h, 0.02), (x, y, z + 0.022), "#aee0ff", 0.004, 0.1)
    m.box((0.04, h, 0.03), (x, y, z + 0.034), WHITE, 0.008)
    m.box((w, 0.04, 0.03), (x, y, z + 0.034), WHITE, 0.008)
    m.sph(0.12, (x - w * 0.22, y - h * 0.18, z + 0.025), WHITE, 0.8, scale=(1.5, 0.7, 0.08))
    for sx in (-1, 1):
        for k in range(3):
            m.cyl(0.055, 0.075, h + 0.22, (x + sx * (w / 2 + 0.06 + k * 0.085), y - 0.02, z + 0.08), curtain, rough=0.95, seg=12)
    m.box((w + 0.66, 0.05, 0.05), (x, y + h / 2 + 0.13, z + 0.08), WOOD_D, 0.02)
    m.root()


def picture(m, x, y, color, w=0.52, h=0.4):
    m.joint("wall_back", (0, 0, 0))
    m.box((w, h, 0.04), (x, y, BACK + 0.025), WOOD_D, 0.015)
    m.box((w - 0.08, h - 0.08, 0.01), (x, y, BACK + 0.05), color, 0.003, 0.7)
    m.sph(0.07, (x - 0.06, y + 0.02, BACK + 0.056), YEL, 0.7, scale=(1, 1, 0.1))
    m.box((w - 0.14, 0.07, 0.008), (x, y - h / 2 + 0.11, BACK + 0.056), GREEN, 0.002, 0.8)
    m.root()


def rug(m, x, z, r, a, b):
    m.cyl(r, r, 0.012, (x, 0.0045, z), a, 0.004, 0.98, seg=48)
    m.cyl(r * 0.72, r * 0.72, 0.004, (x, 0.011, z), b, 0.001, 0.98, seg=48)


def plant(m, x, z, s=1.0):
    m.cyl(0.19 * s, 0.14 * s, 0.34 * s, (x, 0.17 * s, z), "#e07a5f")
    for dx, dy, dz, r in ((0, 0.6, 0, 0.24), (-0.15, 0.46, 0.05, 0.16), (0.16, 0.5, -0.03, 0.17), (0.02, 0.82, 0, 0.14)):
        m.sph(r * s, (x + dx * s, dy * s, z + dz * s), GREEN, 0.8, seg=16)


def tree(m, x, z, s):
    m.cyl(0.11 * s, 0.16 * s, 0.9 * s, (x, 0.45 * s, z), "#8a5a3b", rough=0.8)
    m.sph(0.62 * s, (x, 1.35 * s, z), "#4f9d5b", 0.8)
    m.sph(0.42 * s, (x + 0.3 * s, 1.8 * s, z + 0.1 * s), "#63b06a", 0.8)
    m.sph(0.34 * s, (x - 0.34 * s, 1.62 * s, z + 0.12 * s), "#5aa865", 0.8)


def bg_house_yard(m):
    m.box((14, 0.1, 12), (0, -0.052, 0), "#a9d672", 0.0, 0.95)
    for i in range(34):
        x, z = ((i * 2.618) % 6.4) - 3.2, ((i * 1.732) % 4.6) - 2.0
        if abs(z - 0.15) > 0.75:
            m.sph(0.07, (x, -0.012, z), "#95c862", 0.95, scale=(1.4, 0.55, 1.4), seg=8)
    m.box((7.4, 0.006, 1.25), (0, 0.0, 0.15), "#e9d8a6", 0.0, 0.95)
    m.box((0.95, 0.006, 2.2), (-0.9, 0.0005, -1.4), "#e9d8a6", 0.0, 0.95)
    # 집 외관
    m.box((3.7, 2.5, 0.5), (-0.7, 1.25, -2.75), "#fbe3b4", 0.04, 0.8)
    for sx in (-1, 1):
        m.box((2.35, 0.17, 0.85), (-0.7 + sx * 0.96, 2.92, -2.72), "#d9604f", 0.05, 0.6, rot=(0, 0, -sx * 27))
    for k in range(6):
        m.box((3.3 - k * 0.54, 0.16, 0.44), (-0.7, 2.56 + k * 0.14, -2.78), "#fbe3b4", 0.01, 0.8)
    m.box((0.98, 1.72, 0.08), (-0.9, 0.86, -2.48), WHITE, 0.03)
    m.box((0.82, 1.6, 0.06), (-0.9, 0.8, -2.45), "#8ab6d6", 0.03)
    m.sph(0.05, (-0.62, 0.8, -2.4), YEL, 0.2)
    m.box((1.2, 0.09, 0.42), (-0.9, 0.04, -2.3), "#c9c4bb", 0.025, 0.9)
    for x in (-2.05, 0.45):
        m.box((0.78, 0.7, 0.07), (x, 1.38, -2.49), WHITE, 0.03)
        m.box((0.64, 0.56, 0.03), (x, 1.38, -2.455), "#aee0ff", 0.008, 0.1)
        m.box((0.035, 0.56, 0.02), (x, 1.38, -2.432), WHITE, 0.006)
        m.box((0.64, 0.035, 0.02), (x, 1.38, -2.432), WHITE, 0.006)
        m.box((0.84, 0.13, 0.16), (x, 0.96, -2.4), WOOD_D, 0.03)
        for i in range(5):
            m.sph(0.065, (x - 0.3 + i * 0.15, 1.06, -2.38), PINK if i % 2 else YEL, 0.8, seg=12)
    # 울타리
    for sx in (-1, 1):
        for i in range(12):
            z = -2.3 + i * 0.4
            m.box((0.09, 0.72, 0.2), (sx * 3.35, 0.36, z), WHITE, 0.035)
        for y in (0.24, 0.55):
            m.box((0.05, 0.08, 4.7), (sx * 3.4, y, -0.1), WHITE, 0.02)
    for i in range(6):
        x = 1.45 + i * 0.36
        m.box((0.22, 0.72, 0.08), (x, 0.36, -2.4), WHITE, 0.035)
    for y in (0.24, 0.55):
        m.box((2.2, 0.08, 0.05), (2.36, y, -2.45), WHITE, 0.02)
    tree(m, 2.3, -3.2, 1.4)
    tree(m, -3.6, -3.4, 1.2)
    tree(m, 4.4, -1.4, 1.1)
    m.cyl(0.045, 0.045, 0.62, (1.95, 0.31, -1.75), WOOD_D)
    m.box((0.34, 0.24, 0.24), (1.95, 0.72, -1.75), RED, 0.07)
    for x, z, s in ((-2.55, -1.75, 1.0), (2.75, -1.1, 0.8)):
        for dx, r in ((0, 0.3), (0.3, 0.22), (-0.28, 0.2)):
            m.sph(r * s, (x + dx * s, r * s * 0.75, z), "#63b06a", 0.85, seg=14)
    for i, (x, y, z) in enumerate(((-3.0, 4.2, -6), (2.6, 4.8, -6.5), (0.4, 5.6, -7))):
        for dx, r in ((0, 0.5), (0.55, 0.36), (-0.55, 0.34)):
            m.sph(r, (x + dx, y, z), WHITE, 1.0, scale=(1, 0.65, 0.5), seg=14)


def bg_living_room(m):
    floor_planks(m, "#e0b882", "#c89a63")
    walls(m, "#fde8c8", wainscot="#f6d3a0")
    window(m, 0.55, 1.95, 1.15, 1.0, "#f59a7a")
    picture(m, -1.0, 2.05, "#bfe0f5", 0.7, 0.52)
    rug(m, 0.0, 0.25, 1.55, "#7fb8d8", "#a8d5e8")
    plant(m, 2.6, -1.75, 1.2)
    m.cyl(0.025, 0.025, 1.45, (-2.65, 0.72, -1.8), DARK)
    m.cyl(0.14, 0.26, 0.3, (-2.65, 1.55, -1.8), "#ffe9a8", rough=0.9)


def bg_kitchen(m):
    floor_tiles(m, "#f3ead8", "#d8c9ab", 0.56)
    walls(m, "#cfeadf", wainscot="#fbf8f0")
    m.joint("wall_back", (0, 0, 0))
    for i in range(10):
        for j in range(3):
            m.box((0.27, 0.2, 0.012), (-2.55 + i * 0.3, 1.14 + j * 0.23, BACK + 0.03), "#ffffff" if (i + j) % 3 else "#aedbc9", 0.004, 0.25)
    for x in (-2.1, -1.3):
        m.box((0.76, 0.7, 0.34), (x, 2.3, BACK + 0.19), "#f6d7a7", 0.03)
        m.sph(0.028, (x + 0.26, 2.12, BACK + 0.375), WOOD_D)
    m.root()
    window(m, 0.05, 2.25, 0.85, 0.72, "#f59a7a")
    m.joint("wall_left", (0, 0, 0))
    m.cyl(0.24, 0.24, 0.04, (-HALF + 0.03, 2.2, -0.5), WHITE, rot=(0, 0, 90))
    m.box((0.014, 0.14, 0.025), (-HALF + 0.055, 2.26, -0.5), DARK, 0.004)
    m.box((0.014, 0.025, 0.1), (-HALF + 0.055, 2.2, -0.45), DARK, 0.004)
    m.root()
    rug(m, -0.35, 0.55, 0.8, "#f5b06a", "#ffd29a")


def bg_bedroom(m):
    floor_planks(m, "#cfa275", "#b3855a")
    walls(m, "#c9d4f2", wainscot=None)
    window(m, 0.45, 1.95, 1.0, 0.95, "#7c6ee6")
    picture(m, -0.9, 2.2, "#ffd6e0", 0.56, 0.44)
    rug(m, 0.35, 0.45, 1.25, "#b9a6e8", "#d6c9f5")
    m.box((0.5, 0.55, 0.45), (-0.25, 0.28, -1.9), WOOD, 0.035)
    m.box((0.38, 0.015, 0.008), (-0.25, 0.38, -1.67), WOOD_D, 0.002)
    m.cyl(0.02, 0.06, 0.24, (-0.25, 0.67, -1.9), STEEL)
    m.cyl(0.1, 0.18, 0.2, (-0.25, 0.86, -1.9), "#ffe9a8", rough=0.9)
    m.box((1.1, 2.1, 0.55), (1.95, 1.05, -1.9), "#e8c99a", 0.04)
    for sx in (-1, 1):
        m.box((0.48, 1.9, 0.02), (1.95 + sx * 0.26, 1.08, -1.615), "#f3dcb4", 0.012)
        m.sph(0.028, (1.95 + sx * 0.07, 1.08, -1.585), WOOD_D)


def bg_kids_room(m):
    floor_planks(m, "#f0cf9c", "#d9ae74")
    walls(m, "#ffe6ee", wainscot="#bfe3f5")
    window(m, -1.55, 2.0, 0.95, 0.9, "#8fd3bd")
    rug(m, 0.0, 0.4, 1.4, "#ffd45c", "#ff9aa9")
    m.joint("wall_back", (0, 0, 0))
    for x, y, c in ((0.25, 2.3, YEL), (0.75, 2.65, PINK), (1.35, 2.35, BLUE), (1.95, 2.7, MINT)):
        m.sph(0.14, (x, y, BACK + 0.02), c, 0.8, scale=(1, 1, 0.15))
        m.box((0.012, 0.3, 0.008), (x, y - 0.27, BACK + 0.02), DARK, 0.002)
    m.box((1.2, 0.07, 0.28), (0.2, 1.55, BACK + 0.14), WOOD_D, 0.025)
    for i, c in enumerate((RED, BLUE, GREEN, YEL, "#7c6ee6", PINK)):
        m.box((0.09, 0.3 - 0.03 * (i % 3), 0.2), (-0.26 + i * 0.105, 1.74 - 0.015 * (i % 3), BACK + 0.13), c, 0.012)
    m.sph(0.12, (0.62, 1.71, BACK + 0.15), "#c98f5a", 0.9)
    m.sph(0.085, (0.62, 1.89, BACK + 0.15), "#c98f5a", 0.9)
    for sx in (-1, 1):
        m.sph(0.035, (0.62 + sx * 0.065, 1.97, BACK + 0.15), "#c98f5a", 0.9, seg=10)
    m.root()
    for x, z, c, a in ((-2.45, 0.2, RED, 15), (-2.25, 0.42, BLUE, -20), (-2.4, 0.26, YEL, 40)):
        m.box((0.2, 0.2, 0.2), (x, 0.1 if c != YEL else 0.3, z), c, 0.03, rot=(0, a, 0))


def bg_bathroom(m):
    floor_tiles(m, "#e8f4f8", "#a9d6e5", 0.4)
    walls(m, "#e3f4fb", wainscot="#a9dccb")
    m.joint("wall_back", (0, 0, 0))
    for i in range(20):
        m.box((0.012, 1.0, 0.006), (-HALF + 0.3 * i + 0.2, 0.55, BACK + 0.026), "#8cc9b6", 0.001)
    m.box((0.72, 0.92, 0.05), (-0.25, 1.75, BACK + 0.03), STEEL, 0.024, 0.2)
    m.box((0.62, 0.82, 0.012), (-0.25, 1.75, BACK + 0.062), "#d8f1fb", 0.004, 0.05)
    m.box((0.05, 0.5, 0.004), (-0.4, 1.85, BACK + 0.072), WHITE, 0.001, 0.05, rot=(0, 0, -30))
    m.box((0.6, 0.05, 0.05), (0.75, 1.65, BACK + 0.05), STEEL, 0.02, 0.2)
    m.box((0.34, 0.55, 0.04), (0.7, 1.4, BACK + 0.07), PINK, 0.018, 0.95)
    m.root()
    window(m, -1.35, 2.45, 0.7, 0.6, "#8fd3bd")
    rug(m, 0.1, 0.35, 0.75, "#8fd3bd", "#bfe8da")


def place(key, pid, x, z, yaw=0, y=0, **state):
    return dict(asset=key, id=pid, pos=[x, y, z], yaw=yaw, **state)


SUN = {"color": "#fffaf3", "intensity": 1.75, "azimuth": 24, "elevation": 50}
AMB = {"color": "#e2e8f6", "intensity": 0.72}

BACKGROUNDS = {
    "house_yard": dict(name="집 외관 및 마당", build=bg_house_yard, sky="#bfe4fb", walls=[], outdoor=True,
                       walk=[-2.9, 2.9, -1.3, 1.9], doors={"front": [-0.9, 0, -2.25]},
                       paths={"front_to_center": [[-0.9, -2.0], [-0.9, -0.8], [0, 0.2]], "across": [[-2.9, 0.15], [2.9, 0.15]]},
                       slots={"center": [0, 0, 0.2], "left": [-1.4, 0, 0.3], "right": [1.4, 0, 0.3], "far_right": [2.3, 0, -0.6]},
                       placements=[]),
    "living_room": dict(name="거실", build=bg_living_room, sky="#fde8c8", walk=[-2.6, 2.6, -0.45, 1.9],
                        doors={"hall": [3.0, 0, 1.2]}, paths={"across": [[-2.5, 0.6], [2.5, 0.6]]},
                        slots={"center": [0, 0, 0.5], "table_top": [0.15, 0.46, -0.25], "sofa_seat": [-1.15, 0.5, -1.45]},
                        placements=[place("sofa", "sofa", -1.3, -1.7), place("tv", "tv", 1.55, -1.95),
                                    place("living_table", "living_table", 0.15, -0.85)]),
    "kitchen": dict(name="주방", build=bg_kitchen, sky="#cfeadf", walk=[-1.45, 2.4, -1.2, 1.9],
                    doors={"dining": [3.0, 0, 1.0]}, paths={"to_fridge": [[-1.6, 0.6], [0.6, -0.4], [1.3, -0.6]]},
                    slots={"center": [0, 0, 0.5], "counter": [-1.05, 0.95, -1.82], "fridge_shelf": [1.45, 0.7, -1.62],
                           "table_top": [-2.2, 0.83, -0.2]},
                    placements=[place("sink", "sink", -1.95, -1.84), place("stove", "stove", -0.83, -1.84),
                                place("microwave", "microwave", -2.3, -1.9, y=0.94), place("fridge", "fridge", 1.45, -1.62),
                                place("pot", "pot", -1.05, -1.98, y=0.94),
                                place("dining_table", "dining_table", -2.45, -0.15, yaw=90),
                                place("chair", "chair1", -1.85, -0.55, yaw=-90), place("chair", "chair2", -1.85, 0.3, yaw=-90)]),
    "bedroom": dict(name="침실", build=bg_bedroom, sky="#c9d4f2", walk=[-0.55, 2.4, -0.9, 1.9],
                    doors={"hall": [3.0, 0, 1.2]}, paths={"to_bed": [[1.8, 0.8], [-0.5, 0.2]]},
                    slots={"center": [0.4, 0, 0.4], "bed_top": [-1.45, 0.55, -0.9]},
                    placements=[place("bed", "bed", -1.45, -1.05), place("pillow", "pillow", -1.45, -1.72, y=0.52),
                                place("toy_box", "toy_box", 1.0, -1.85)]),
    "kids_room": dict(name="아이방", build=bg_kids_room, sky="#ffe6ee", walk=[-1.9, 2.0, -0.7, 1.9],
                      doors={"hall": [-3.0, 0, 1.4]}, paths={"to_desk": [[-0.5, 0.8], [1.3, -0.4]]},
                      slots={"center": [0, 0, 0.4], "desk_top": [1.5, 0.82, -1.7], "floor_play": [-0.4, 0, -0.2]},
                      placements=[place("desk", "desk", 1.7, -1.85), place("monitor", "monitor", 1.55, -2.0, y=0.81),
                                  place("game_console", "game_console", 1.7, -1.7, y=0.81),
                                  place("computer", "computer", 2.55, -1.8), place("chair", "chair1", 1.5, -1.15, yaw=180),
                                  place("toy_box", "toy_box", -1.45, -1.75, yaw=8), place("ball", "ball", -0.7, -1.45)]),
    "bathroom": dict(name="화장실", build=bg_bathroom, sky="#e3f4fb", walk=[-1.1, 1.7, -0.8, 1.9],
                     doors={"hall": [1.9, 0, -1.9]}, paths={"to_door": [[0, 0.6], [2.3, -1.2]]},
                     slots={"center": [0, 0, 0.4], "basin": [-0.25, 0.93, -1.8]},
                     placements=[place("bathtub", "bathtub", -1.6, -1.05, yaw=90), place("washbasin", "washbasin", -0.25, -1.9),
                                 place("toilet", "toilet", 0.8, -1.75), place("bath_door", "bath_door", 1.9, -2.08)]),
}



def prop_entry(key, name, fn, meta):
    m = Model(key)
    fn(m)
    nodes = [n for n in m.nodes if n]
    info = m.export(os.path.join(OUT, "props", key + ".glb"), f"P_{key}")
    openable = meta.get("openable")
    if openable:
        openable = dict(openable, pivot=list(m.nodes[openable["node"]]))
    collision = meta.get("collision")
    return dict(
        id=f"GA-PROP-{key.upper()}", version=meta.get("version", VERSION), name=name, glb=f"env/props/{key}.glb", root=f"P_{key}",
        size=[round(info["max"][i] - info["min"][i], 4) for i in range(3)], bounds=[info["min"], info["max"]],
        pivot="floor-center", materials=info["materials"],
        collision=collision if collision is not None else [[info["min"], info["max"]]],
        grip=meta.get("grip"), use=meta.get("use"), openable=openable, movable=meta.get("movable", True),
        nodes=nodes, nodePivots={n: list(m.nodes[n]) for n in nodes}, triangles=info["triangles"], bytes=info["bytes"],
        **{k: meta[k] for k in ("light", "pendulum") if k in meta})


def background_entry(key, b):
    m = Model(key)
    b["build"](m)
    info = m.export(os.path.join(OUT, "bg", key + ".glb"), f"BG_{key}")
    wall_planes = b.get("walls") if b.get("outdoor") or b.get("walls") else [
        {"node": "wall_back", "point": [0, 0, BACK], "normal": [0, 0, 1]},
        {"node": "wall_left", "point": [-HALF, 0, 0], "normal": [1, 0, 0]},
        {"node": "wall_right", "point": [HALF, 0, 0], "normal": [-1, 0, 0]}]
    return {
        "id": f"GA-BG-{key.upper()}", "version": b.get("version", VERSION), "name": b["name"], "status": "임시 디자인(사용자 검수 전)",
        "glb": f"env/bg/{key}.glb", "root": f"BG_{key}", "sky": b["sky"], "ambient": AMB, "sun": SUN,
        "walk": b["walk"], "walls": wall_planes,
        "camera": {"azimuth": b.get("azimuth", [-55, 55]), "elevation": [2, 32], "maxDistance": 14, **b.get("camera", {})},
        "doors": b["doors"], "paths": b["paths"], "slots": b["slots"], "placements": b["placements"],
        "triangles": info["triangles"], "bytes": info["bytes"], **({"occluders": m.occ} if hasattr(m, "occ") else {}),
        **{k: b[k] for k in ("outdoor", "areas", "gates", "lights") if k in b and b.get("version")}}


def main():
    sys.modules["build_env"] = sys.modules[__name__]  # env_more 가 이 파일의 도구를 가져다 쓴다
    from env_more import EXTRA, FRONTS, MORE_BACKGROUNDS, V
    remake = set(sys.argv[sys.argv.index("--remake") + 1].split(",")) if "--remake" in sys.argv else set()
    path = os.path.join(OUT, "registry.json")
    registry = json.load(open(path)) if os.path.exists(path) else {"schema": "globloani.env/1", "version": VERSION, "props": {}, "backgrounds": {}}
    locked = {k for part in ("props", "backgrounds") for k, v in registry[part].items() if v["version"] == VERSION}
    if remake & locked:
        sys.exit(f"1.0.0 MASTER 는 다시 만들지 않습니다: {sorted(remake & locked)}")
    made = []
    for key, name, fn, meta in PROPS:
        if key not in registry["props"] or key in remake:
            registry["props"][key] = prop_entry(key, name, fn, meta)
            made.append(key)
    for key, b in {**BACKGROUNDS, **MORE_BACKGROUNDS}.items():
        if key not in registry["backgrounds"] or key in remake:
            registry["backgrounds"][key] = background_entry(key, b)
            made.append(key)
    # 1.0.0 배경에 덧붙이는 정보. 원래 항목은 그대로 두고 more 안에만 넣는다
    for key, more in EXTRA.items():
        more = dict(more)
        if key in FRONTS:
            glb = f"env/bg/{key}_front.glb"
            if not os.path.exists(os.path.join(OUT, "bg", f"{key}_front.glb")) or f"{key}_front" in remake:
                m = Model(f"{key}_front")
                FRONTS[key](m)
                m.export(os.path.join(OUT, "bg", f"{key}_front.glb"), f"BG_{key}")
                made.append(f"{key}_front")
            more.update(front=glb, walls=[{"node": "wall_front", "point": [0, 0, FRONT], "normal": [0, 0, -1]}], azimuth=[-180, 180])
        registry["backgrounds"][key]["more"] = more
    registry["version"] = V
    with open(path, "w") as fh:
        json.dump(registry, fh, ensure_ascii=False, separators=(",", ":"))
    print("새로 만든 것", len(made), made, "| 소품", len(registry["props"]), "배경", len(registry["backgrounds"]))


if __name__ == "__main__":
    main()
