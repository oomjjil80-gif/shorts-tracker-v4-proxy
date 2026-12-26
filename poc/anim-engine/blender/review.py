"""MASTER 검수 렌더: 원본 시점 비교 + 정면·측면·후면.

실행: python review.py <poc 디렉터리> [--expressions]
"""
import math
import os
import sys

import bpy
from mathutils import Vector

args = [a for a in sys.argv[1:] if not a.startswith("--")]
ROOT = os.path.abspath(args[-1])
OUT = os.path.join(ROOT, "out", "review")
os.makedirs(OUT, exist_ok=True)


def setup(key, res, samples=48):
    bpy.ops.wm.open_mainfile(filepath=os.path.join(ROOT, "assets", key, f"{key}_master.blend"))
    sc = bpy.context.scene
    sc.render.engine = "CYCLES"
    sc.cycles.samples = samples
    sc.cycles.use_denoising = True
    sc.render.resolution_x, sc.render.resolution_y = res
    sc.view_settings.view_transform = "Standard"
    world = bpy.data.worlds.new("w")
    sc.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes["Background"]
    bg.inputs["Color"].default_value = (0.55, 0.55, 0.57, 1)
    bg.inputs["Strength"].default_value = 0.95
    sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
    sun.data.energy = 2.1
    sun.data.angle = math.radians(25)
    sun.rotation_euler = (math.radians(48), 0, math.radians(-28))
    sc.collection.objects.link(sun)
    bpy.ops.mesh.primitive_plane_add(size=40)
    floor = bpy.context.object
    m = bpy.data.materials.new("floor")
    m.use_nodes = True
    m.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.66, 0.66, 0.68, 1)
    m.node_tree.nodes["Principled BSDF"].inputs["Roughness"].default_value = 0.9
    floor.data.materials.append(m)
    return sc


def camera(sc, yaw_deg, elev_deg, center_z, frame_h, vfov=18):
    cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
    sc.collection.objects.link(cam)
    sc.camera = cam
    cam.data.sensor_fit = "VERTICAL"
    cam.data.angle = math.radians(vfov)
    dist = frame_h / 2 / math.tan(math.radians(vfov) / 2)
    y, e = math.radians(yaw_deg), math.radians(elev_deg)
    target = Vector((0, 0, center_z))
    d = Vector((math.sin(y) * math.cos(e), -math.cos(y) * math.cos(e), math.sin(e)))
    cam.location = target + d * dist
    cam.rotation_euler = (-d).to_track_quat("-Z", "Y").to_euler()
    return cam


def shoot(sc, name):
    sc.render.filepath = os.path.join(OUT, name + ".png")
    bpy.ops.render.render(write_still=True)


def set_expression(expr):
    for ob in bpy.context.scene.objects:
        if ob.type == "MESH" and ob.data.shape_keys:
            for k in ob.data.shape_keys.key_blocks[1:]:
                k.value = 1.0 if k.name == expr else 0.0


# 원본과 같은 시점 (yaw: 음수면 캐릭터가 화면 오른쪽을 향해 보인다)
MATCH = {"noob": (0, 4, (683, 1024)), "gubby": (-29, 14, (720, 1280))}
HEIGHT = {"noob": 2.0, "gubby": 1.15}

for key in ("noob", "gubby"):
    yaw, elev, res = MATCH[key]
    sc = setup(key, res)
    camera(sc, yaw, elev, HEIGHT[key] / 2, HEIGHT[key] * 1.3)
    shoot(sc, f"{key}_match")
    # 실루엣 비교용 알파 마스크
    sc.render.film_transparent = True
    sc.cycles.samples = 4
    for ob in sc.objects:
        if ob.type == "MESH" and not ob.name.startswith(key.upper()):
            ob.hide_render = True
    shoot(sc, f"{key}_mask")
    for view, vyaw in (("front", 0), ("side", 90), ("back", 180)):
        sc = setup(key, (720, 960))
        camera(sc, vyaw, 6, HEIGHT[key] / 2, HEIGHT[key] * 1.3)
        shoot(sc, f"{key}_{view}")
    if "--expressions" in sys.argv:
        for expr in ("default", "happy", "surprise", "sad", "angry"):
            sc = setup(key, (360, 360), samples=24)
            top = {"noob": (1.74, 0.72), "gubby": (0.70, 0.55)}[key]
            camera(sc, 0, 2, top[0], top[1])
            set_expression(expr)
            shoot(sc, f"{key}_expr_{expr}")
