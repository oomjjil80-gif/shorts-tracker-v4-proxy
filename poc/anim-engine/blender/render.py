"""baked Scene → PNG 프레임 (Blender / bpy).

python render.py <baked.json> <frames_dir> [--engine cycles|eevee] [--samples N]
                 [--res WxH] [--frames 0-239,250] [--stats out.json]

frames_dir/manifest.json 에 프레임 해시를 남긴다. 해시와 렌더 설정이 같은 프레임은 다시 그리지 않는다.
"""
import argparse
import json
import math
import os
import resource
import sys
import time

import bpy
from mathutils import Quaternion, Vector

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def B(p):
    return Vector((p[0], -p[2], p[1]))


def BQ(q):  # glTF (x,y,z,w) -> Blender (w,x,-z,y)
    return Quaternion((q[3], q[0], -q[2], q[1]))


def euler_yxz(deg):
    rx, ry, rz = (math.radians(d) for d in deg)
    q = Quaternion((0, 1, 0), ry) @ Quaternion((1, 0, 0), rx) @ Quaternion((0, 0, 1), rz)
    return [q.x, q.y, q.z, q.w]


def linear(hexcolor):
    out = []
    for i in (1, 3, 5):
        c = int(hexcolor[i:i + 2], 16) / 255
        out.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return out


_materials = {}


def material(color, roughness):
    key = (color, roughness)
    if key not in _materials:
        m = bpy.data.materials.new(f"env_{color}_{roughness}")
        m.use_nodes = True
        b = m.node_tree.nodes["Principled BSDF"]
        b.inputs["Base Color"].default_value = (*linear(color), 1)
        b.inputs["Roughness"].default_value = roughness
        b.inputs["Specular IOR Level"].default_value = 0.4
        _materials[key] = m
    return _materials[key]


def primitive(p):
    s = p["size"]
    if p["shape"] == "box":
        bpy.ops.mesh.primitive_cube_add(size=1)
        ob = bpy.context.object
        for v in ob.data.vertices:
            v.co = Vector((v.co.x * s[0], v.co.y * s[2], v.co.z * s[1]))
    elif p["shape"] == "sphere":
        bpy.ops.mesh.primitive_uv_sphere_add(radius=s[0], segments=32, ring_count=20)
        ob = bpy.context.object
        ob.data.shade_smooth()
    else:
        top, bottom, h = (s[0], s[1], s[2]) if p["shape"] == "cylinder" else (0, s[0], s[1])
        bpy.ops.mesh.primitive_cone_add(vertices=32, radius1=bottom, radius2=top, depth=h)
        ob = bpy.context.object
        ob.data.shade_smooth()
        ob.data.set_sharp_from_angle(angle=math.radians(40))
    ob.data.materials.append(material(p["color"], p.get("roughness", 0.6)))
    ob.location = B(p["pos"])
    ob.rotation_mode = "QUATERNION"
    ob.rotation_quaternion = BQ(euler_yxz(p.get("rot", [0, 0, 0])))
    return ob


def group(name, parts, pos=(0, 0, 0)):
    e = bpy.data.objects.new(name, None)
    bpy.context.scene.collection.objects.link(e)
    e.location = B(pos)
    e.rotation_mode = "QUATERNION"
    for p in parts:
        primitive(p).parent = e
    return e


class Stage:
    """씬 데이터로 Blender 장면을 구성하고 프레임 상태를 적용한다."""

    def __init__(self, baked):
        bpy.ops.wm.read_factory_settings(use_empty=True)
        _materials.clear()
        self.scene_data = baked["scene"]
        with open(os.path.join(ROOT, "assets", "masters.json")) as fh:
            masters = json.load(fh)
        self.actors = {}
        for actor in self.scene_data["actors"]:
            key = actor["master"].split("@")[0].split("-")[-1].lower()
            before = set(bpy.data.objects)
            bpy.ops.import_scene.gltf(filepath=os.path.join(ROOT, "assets", masters["characters"][key]["glb"]))
            objs = {o.name.split(".")[0]: o for o in set(bpy.data.objects) - before}
            for j in masters["characters"][key]["joints"]:
                objs[j["name"]].rotation_mode = "QUATERNION"
            self.actors[actor["id"]] = {"objects": objs, "master": masters["characters"][key]}
        env = self.scene_data["environment"]
        sc = bpy.context.scene
        g = env["ground"]
        bpy.ops.mesh.primitive_plane_add(size=g["size"])
        bpy.context.object.data.materials.append(material(g["color"], g.get("roughness", 0.95)))
        for item in env["static"]:
            group(item["id"], item["parts"], item["pos"])
        self.props = {p["id"]: group(p["id"], p["parts"]) for p in self.scene_data.get("props", [])}

        # 조명: 태양 + 균일 환경광(카메라에 보이는 배경색은 분리)
        sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
        sun.data.energy = env["sun"]["intensity"]
        sun.data.color = linear(env["sun"]["color"])
        sun.data.angle = math.radians(6)
        az, el = math.radians(env["sun"]["azimuth"]), math.radians(env["sun"]["elevation"])
        toward = B((math.sin(az) * math.cos(el), math.sin(el), math.cos(az) * math.cos(el)))
        sun.rotation_euler = toward.to_track_quat("Z", "Y").to_euler()
        sc.collection.objects.link(sun)
        world = bpy.data.worlds.new("world")
        sc.world = world
        world.use_nodes = True
        nt = world.node_tree
        nt.nodes.clear()
        out = nt.nodes.new("ShaderNodeOutputWorld")
        mix = nt.nodes.new("ShaderNodeMixShader")
        path = nt.nodes.new("ShaderNodeLightPath")
        amb = nt.nodes.new("ShaderNodeBackground")
        sky = nt.nodes.new("ShaderNodeBackground")
        amb.inputs["Color"].default_value = (*linear(env["ambient"]["color"]), 1)
        amb.inputs["Strength"].default_value = env["ambient"]["intensity"]
        sky.inputs["Color"].default_value = (*linear(env["background"]), 1)
        nt.links.new(path.outputs["Is Camera Ray"], mix.inputs["Fac"])
        nt.links.new(amb.outputs["Background"], mix.inputs[1])
        nt.links.new(sky.outputs["Background"], mix.inputs[2])
        nt.links.new(mix.outputs["Shader"], out.inputs["Surface"])

        self.camera = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
        self.camera.data.sensor_fit = "VERTICAL"
        sc.collection.objects.link(self.camera)
        sc.camera = self.camera
        sc.view_settings.view_transform = "Standard"

    def apply(self, frame):
        for aid, state in frame["actors"].items():
            objs = self.actors[aid]["objects"]
            for name, t in state["nodes"].items():
                objs[name].location = B(t["p"])
                objs[name].rotation_quaternion = BQ(t["q"])
            for part in self.actors[aid]["master"]["parts"]:
                if part["morphs"]:
                    keys = objs[part["name"]].data.shape_keys.key_blocks
                    for m in part["morphs"]:
                        keys[m].value = state["morph"][m]
        for pid, state in frame["props"].items():
            ob = self.props[pid]
            ob.location = B(state["p"])
            ob.rotation_quaternion = BQ(state["q"])
            for child in ob.children:
                child.hide_render = not state["visible"]
        cam = frame["camera"]
        pos, target = B(cam["pos"]), B(cam["target"])
        self.camera.location = pos
        self.camera.rotation_euler = (target - pos).to_track_quat("-Z", "Y").to_euler()
        self.camera.data.angle = math.radians(cam["fov"])


def configure(engine, samples, w, h):
    sc = bpy.context.scene
    sc.render.resolution_x, sc.render.resolution_y = w, h
    sc.render.image_settings.file_format = "PNG"
    sc.render.image_settings.color_mode = "RGB"
    sc.render.image_settings.compression = 15
    sc.render.use_persistent_data = True
    if engine == "cycles":
        sc.render.engine = "CYCLES"
        sc.cycles.device = "CPU"
        sc.cycles.samples = samples
        sc.cycles.use_adaptive_sampling = True
        sc.cycles.use_denoising = True
        sc.cycles.max_bounces = 4
        sc.cycles.seed = 0
    else:
        sc.render.engine = "BLENDER_EEVEE_NEXT"
        sc.eevee.taa_render_samples = samples
        sc.eevee.use_shadows = True


def parse_frames(spec, n):
    if not spec:
        return list(range(n))
    out = []
    for chunk in spec.split(","):
        a, _, b = chunk.partition("-")
        out += range(int(a), int(b or a) + 1)
    return [f for f in out if f < n]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("baked")
    ap.add_argument("frames_dir")
    ap.add_argument("--engine", default="cycles", choices=["cycles", "eevee"])
    ap.add_argument("--samples", type=int, default=24)
    ap.add_argument("--res", default=None)
    ap.add_argument("--frames", default=None)
    ap.add_argument("--stats", default=None)
    args = ap.parse_args()

    t0 = time.time()
    with open(args.baked) as fh:
        baked = json.load(fh)
    meta = baked["scene"]["meta"]
    w, h = (int(v) for v in args.res.split("x")) if args.res else (meta["width"], meta["height"])
    stage = Stage(baked)
    configure(args.engine, args.samples, w, h)
    load_s = time.time() - t0

    os.makedirs(args.frames_dir, exist_ok=True)
    manifest_path = os.path.join(args.frames_dir, "manifest.json")
    settings = f"{args.engine}/{args.samples}/{w}x{h}/{bpy.app.version_string}"
    manifest = {}
    if os.path.exists(manifest_path):
        with open(manifest_path) as fh:
            manifest = json.load(fh)
    times, reused = [], 0
    wanted = parse_frames(args.frames, len(baked["frames"]))
    for f in wanted:
        path = os.path.join(args.frames_dir, f"f_{f:04d}.png")
        key = f"{settings}/{baked['hashes'][f]}"
        if manifest.get(str(f)) == key and os.path.exists(path):
            reused += 1
            continue
        t = time.time()
        stage.apply(baked["frames"][f])
        bpy.context.scene.render.filepath = path
        bpy.ops.render.render(write_still=True)
        times.append(time.time() - t)
        manifest[str(f)] = key
        if len(times) % 20 == 1:
            with open(manifest_path, "w") as fh:
                json.dump(manifest, fh)
            print(f"PROGRESS {f} rendered={len(times)} last={times[-1]:.2f}s", file=sys.stderr, flush=True)
    with open(manifest_path, "w") as fh:
        json.dump(manifest, fh)
    stats = {
        "engine": args.engine, "blender": bpy.app.version_string, "samples": args.samples, "resolution": f"{w}x{h}",
        "framesRequested": len(wanted), "framesRendered": len(times), "framesReused": reused,
        "loadSeconds": round(load_s, 2), "renderSeconds": round(sum(times), 2),
        "firstFrameSeconds": round(times[0], 2) if times else 0,
        "meanFrameSeconds": round(sum(times[1:]) / max(len(times) - 1, 1), 3) if times else 0,
        "peakRssMB": round(resource.getrusage(resource.RUSAGE_SELF).ru_maxrss / 1024),
    }
    print("STATS " + json.dumps(stats), file=sys.stderr, flush=True)
    if args.stats:
        with open(args.stats, "w") as fh:
            json.dump(stats, fh, indent=1)


if __name__ == "__main__":
    main()
