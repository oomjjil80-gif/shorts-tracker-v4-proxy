"""공개 무료 에셋(CC0·MIT)을 우리 배경·소품 형식으로 바꾼다. 원본 색 지도(atlas)를 면마다 읽어 단색 재질 몇 개로 줄이므로,
기존 재질 이름 규칙(env_#색_거칠기) → 질감·계절·야간 창문·구운 빛이 그대로 적용된다."""
import math
import os

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Vector

from build_env import B, quat

_cache = {}


def _hex(rgb):
    return "#%02x%02x%02x" % tuple(int(round(max(0, min(1, v)) * 255)) for v in rgb)


def _lab(c):
    c = np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
    m = c @ np.array([[0.4122, 0.2119, 0.0883], [0.5363, 0.6807, 0.2817], [0.0514, 0.1074, 0.63]])
    return np.cbrt(m) @ np.array([[0.2105, 1.978, 0.0259], [0.7936, -2.4286, 0.7828], [-0.0041, 0.4506, -0.8087]])


def _image(mat):
    for n in mat.node_tree.nodes if mat and mat.use_nodes else ():
        if n.type == "TEX_IMAGE" and n.image:
            k = n.image.filepath or n.image.name
            w, h = n.image.size
            return np.array(n.image.pixels[:], "float32").reshape(h, w, 4)
    return None


def read(path, merge=0.075):
    """GLB/GLTF → [(색, 정점, 면)] (glTF 좌표, 미터). 비슷한 색은 넓이가 큰 쪽으로 합친다"""
    if path in _cache:
        return _cache[path]
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    new = [o for o in bpy.data.objects if o not in before]
    bpy.context.view_layer.update()
    verts, faces, cols, areas = [], [], [], []
    images = {}
    for o in new:
        if o.type != "MESH":
            continue
        me, base = o.data, len(verts)
        verts += [o.matrix_world @ v.co for v in me.vertices]
        uv = me.uv_layers.active.data if me.uv_layers else None
        for p in me.polygons:
            mat = me.materials[p.material_index] if me.materials else None
            if mat not in images:
                images[mat] = _image(mat)
            img = images[mat]
            if img is not None and uv:
                q = np.mean([uv[i].uv for i in p.loop_indices], axis=0)
                h, w = img.shape[:2]
                c = img[int(q[1] % 1 * h) % h, int(q[0] % 1 * w) % w, :3]
            else:
                b = mat.node_tree.nodes.get("Principled BSDF") if mat else None
                c = np.array(b.inputs["Base Color"].default_value[:3]) if b else np.array([0.8] * 3)
                c = np.where(c <= 0.0031308, c * 12.92, 1.055 * np.power(np.maximum(c, 1e-9), 1 / 2.4) - 0.055)
            faces.append([base + i for i in p.vertices])
            cols.append(c)
            areas.append(p.area)
    for o in new:
        bpy.data.objects.remove(o)
    cols, areas = np.array(cols, "float64"), np.array(areas)
    keys, inv = np.unique((cols * 255).round().astype(int), axis=0, return_inverse=True)
    inv = inv.reshape(-1)
    w = np.bincount(inv, weights=areas)
    lab, order, kept, to = _lab(keys / 255), np.argsort(-w), [], {}
    for k in order:
        near = min(kept, key=lambda j: np.linalg.norm(lab[k] - lab[j]), default=None)
        if near is not None and np.linalg.norm(lab[k] - lab[near]) < merge:
            to[k] = near
        else:
            kept.append(k)
            to[k] = k
    parts = {}
    for f, i in zip(faces, inv):
        parts.setdefault(_hex(keys[to[i]] / 255), []).append(f)
    out = []
    for c, fs in parts.items():
        used = sorted({i for f in fs for i in f})
        at = {i: n for n, i in enumerate(used)}
        out.append((c, [verts[i].copy() for i in used], [[at[i] for i in f] for f in fs]))
    _cache[path] = out
    return out


def soft(path, levels=2):
    """각진 음식·자연물을 곡면으로: 색 조각을 한 덩어리로 이어 곡면 분할한 뒤 다시 색별로 가른다. add 에 path + "#soft" 로 쓴다"""
    key = path + "#soft"
    if key in _cache:
        return key
    bm, colors = bmesh.new(), []
    for color, vs, fs in read(path):
        made = [bm.verts.new(v) for v in vs]
        for f in fs:
            try:
                bm.faces.new([made[i] for i in f]).material_index = len(colors)
            except ValueError:
                pass
        colors.append(color)
    lo, hi = size(path)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=float(max(hi - lo)) * 1e-3)
    bmesh.ops.join_triangles(bm, faces=bm.faces, angle_face_threshold=0.35, angle_shape_threshold=0.9)
    me = bpy.data.meshes.new("soft")
    bm.to_mesh(me)
    bm.free()
    o = bpy.data.objects.new("soft", me)
    bpy.context.scene.collection.objects.link(o)
    mod = o.modifiers.new("s", "SUBSURF")
    mod.levels = levels
    done = bpy.data.meshes.new_from_object(o.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    parts = {}
    for p in done.polygons:
        parts.setdefault(colors[p.material_index], []).append(list(p.vertices))
    out = []
    for c, fs in parts.items():
        used = sorted({i for f in fs for i in f})
        at = {i: n for n, i in enumerate(used)}
        out.append((c, [done.vertices[i].co.copy() for i in used], [[at[i] for i in f] for f in fs]))
    bpy.data.objects.remove(o)
    _cache[key] = out
    return key


def _picked(path, pick):
    key = (path, pick)
    if key not in _cache:
        lo, hi = size(path)
        c, out = Vector(((lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, lo[2])), {}
        for color, vs, fs in read(path):
            for f in fs:
                p = [vs[i] - c for i in f]
                n = (p[1] - p[0]).cross(p[-1] - p[0]).normalized()
                mid, span = sum(p, Vector()) / len(p), [max(q[i] for q in p) - min(q[i] for q in p) for i in range(3)]
                to = pick(color, (mid.x, mid.z, -mid.y), (n.x, n.z, -n.y), (span[0], span[2], span[1])) or color
                v, g = out.setdefault(to, ([], []))
                g.append([len(v) + i for i in range(len(f))])
                v += [vs[i] for i in f]
        _cache[key] = [(k, v, g) for k, (v, g) in out.items()]
    return _cache[key]


def size(path, keep=None):
    p = np.array([v for c, vs, _ in read(path) for v in vs if not keep or c in keep])
    return p.min(0), p.max(0)


def add(m, path, pos=(0, 0, 0), yaw=0.0, scale=1.0, colors=None, rough=0.55, roughs=None, drop=(), smooth=38, center=True, rot=None, drop_if=None, pick=None):
    """모델 m 에 에셋을 놓는다. pos 는 바닥 가운데. colors: 원본색→바꿀 색, roughs: (바꾼)색→거칠기, drop: 뺄 색
    drop_if(중심점 glTF 좌표) 가 참인 면은 뺀다. pick(색, 중심, 법선, 크기) 는 면마다 색을 다시 정한다(유리처럼 같은 색을 쓰는 다른 부분을 가를 때)"""
    parts = read(path) if not pick else _picked(path, pick)
    lo, hi = size(path)
    c = Vector(((lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, lo[2])) if center else Vector((0, 0, 0))
    s = scale if isinstance(scale, (tuple, list)) else (scale,) * 3  # glTF x,y,z
    S = Matrix.Diagonal((s[0], s[2], s[1]))
    q = quat(rot or (0, yaw, 0))
    tris = 0
    for color, vs, fs in parts:
        if color in drop:
            continue
        to = (colors or {}).get(color, color)
        bm = bmesh.new()
        made = [bm.verts.new(S @ (v - c)) for v in vs]
        for f in fs:
            if drop_if:
                g = sum(((vs[i] - c) for i in f), Vector()) / len(f)
                if drop_if((g.x, g.z, -g.y)):
                    continue
            try:
                bm.faces.new([made[i] for i in f])
            except ValueError:
                pass
        bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context="VERTS")
        if not bm.faces:
            bm.free()
            continue
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-4)
        tris += sum(len(f.verts) - 2 for f in bm.faces)
        t = B(pos)
        for v in bm.verts:
            v.co = q @ v.co
        k = m.mat(to, (roughs or {}).get(to, rough))
        m._add(bm, k, (t.x, t.z, -t.y), (0, 0, 0), smooth)
    return tris
