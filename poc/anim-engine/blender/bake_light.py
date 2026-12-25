"""배경의 간접광을 한 번 구워 실시간 렌더러가 쓰게 한다(원본 배경·소품 GLB 는 바꾸지 않는다).
  .venv/bin/python blender/bake_light.py <assets> living_room <출력 폴더> [size] [samples] [part]
part: room | front | props | probe. 결과: <part>.glb(두 번째 UV 포함) + <part>.f16(RGBA half) + 정보 json"""
import bpy, json, math, os, sys, time
import numpy as np
from mathutils import Vector
A, BG, OUT, SIZE, SPP, PART = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4]), int(sys.argv[5]), sys.argv[6]
os.makedirs(OUT, exist_ok=True); reg = json.load(open(f'{A}/env/registry.json')); bg = reg['backgrounds'][BG]; t0 = time.time()
L = dict(key=dict(az=-36, el=43, color=(1, .965, .91), power=3.0, soft=9), sky=dict(color=(.80, .89, 1), power=.55), window=dict(color=(.70, .86, 1), power=8.0), lamp=dict(color=(1, .83, .60), power=13))
B = lambda p: Vector((p[0], -p[2], p[1]))
bpy.ops.wm.read_factory_settings(use_empty=True); sc = bpy.context.scene; groups = {}
def load(path, group, pos=(0, 0, 0), yaw=0):
    before = set(bpy.data.objects); bpy.ops.import_scene.gltf(filepath=f'{A}/{path}', merge_vertices=False); new = [o for o in bpy.data.objects if o not in before]
    for o in new:
        if o.parent is None and (yaw or any(pos)): o.rotation_mode = 'XYZ'; o.location = B(pos); o.rotation_euler = (0, 0, math.radians(yaw))
    groups.setdefault(group, []).extend(new); return new
load(bg['glb'], 'room'); load(bg['more']['front'], 'front')
for p in bg['placements']: load(reg['props'][p['asset']]['glb'], p['id'], p['pos'], p.get('yaw', 0))
for g in bg['more'].get('gates', {}).values(): load(reg['props'][g['asset']]['glb'], g['prop'], g['pos'], g['yaw'])
bpy.context.view_layer.update()
def lin(h): return [(lambda c: c / 12.92 if c <= .04045 else ((c + .055) / 1.055) ** 2.4)(int(h[i:i + 2], 16) / 255) for i in (1, 3, 5)]
for m in bpy.data.materials:
    n = m.node_tree.nodes; b = n.get('Principled BSDF') or next(x for x in n if x.type == 'BSDF_PRINCIPLED'); hx = m.name.split('_')[1] if m.name.startswith('env_') else None
    if hx == '#aee0ff': b.inputs['Emission Color'].default_value = (*L['window']['color'], 1); b.inputs['Emission Strength'].default_value = L['window']['power']
    if hx == '#ffe9a8': b.inputs['Emission Color'].default_value = (*L['lamp']['color'], 1); b.inputs['Emission Strength'].default_value = 2.2
sc.render.engine = 'CYCLES'; sc.cycles.device = 'CPU'; sc.cycles.samples = SPP; sc.cycles.max_bounces = 6; sc.cycles.diffuse_bounces = 5; sc.cycles.sample_clamp_indirect = 4; sc.render.threads_mode = 'AUTO'
w = bpy.data.worlds.new('w'); sc.world = w; w.use_nodes = True; wb = w.node_tree.nodes['Background']; wb.inputs[0].default_value = (*L['sky']['color'], 1); wb.inputs[1].default_value = L['sky']['power']
def light(kind, name, color, power, pos=None, **k):
    d = bpy.data.lights.new(name, kind); d.color = color; d.energy = power; o = bpy.data.objects.new(name, d); sc.collection.objects.link(o)
    for a, v in k.items(): setattr(d, a, v)
    if pos: o.location = B(pos)
    return o
key = light('SUN', 'key', L['key']['color'], L['key']['power'], angle=math.radians(L['key']['soft'])); az, el = math.radians(L['key']['az']), math.radians(L['key']['el'])
kd = Vector((math.sin(az) * math.cos(el), math.sin(el), math.cos(az) * math.cos(el))); key.rotation_euler = B(kd).to_track_quat('Z', 'Y').to_euler()
lamps = [light('POINT', f'lamp{i}', L['lamp']['color'], L['lamp']['power'] * (.8 if i else 1), l['pos'], shadow_soft_size=.18) for i, l in enumerate(bg['more']['lights'][:1])]
# 주광은 앞벽·옆벽에 막히지 않는다(촬영 조명처럼 방 밖에서 들어온다)
for o in groups['front'] + [o for o in groups['room'] if any(q.name.startswith(('BG_' + BG + '_wall_left', 'BG_' + BG + '_wall_right', 'BG_' + BG + '_wall_front')) for q in (o, o.parent) if q)]:
    if o.type == 'MESH': o['wall'] = 1
# 앞벽은 촬영 때 치워지므로 바닥에 벽 밑자국이 남지 않게 구울 때만 살짝 들어 올린다
front_wall = next((o for o in groups['front'] if o.name.endswith('_wall_front')), None); LIFT = .4
if front_wall and PART != 'front': front_wall.location.z += LIFT
def info(): return dict(light=L, keyDir=[kd.x, kd.y, kd.z])
def f16(a, path):
    h, w_, c = a.shape; q = np.ones((h, w_, 4), 'float16'); q[..., :3] = a[..., :3]; q.tofile(path); return [w_, h]
if PART == 'probe':
    # 방 한가운데에서 본 전체 풍경: 캐릭터의 주변광과 반사에 쓴다. 주광 자리에는 부드러운 조명판을 둔다
    key.hide_render = True; cam = bpy.data.cameras.new('c'); co = bpy.data.objects.new('c', cam); sc.collection.objects.link(co); sc.camera = co; cam.type = 'PANO'; cam.panorama_type = 'EQUIRECTANGULAR'
    co.location = B((0, 1.25, .75)); co.rotation_euler = (math.pi / 2, 0, math.pi)      # 앞(+Z)을 본다
    bpy.ops.mesh.primitive_plane_add(size=1); pl = bpy.context.object; pl.scale = (1.5, 1.0, 1); pl.location = co.location + B(kd) * 2.3; pl.rotation_euler = B(kd).to_track_quat('Z', 'Y').to_euler()
    m = bpy.data.materials.new('soft'); m.use_nodes = True; e = m.node_tree.nodes.new('ShaderNodeEmission'); e.inputs[0].default_value = (1, .95, .88, 1); e.inputs[1].default_value = 5.5; m.node_tree.links.new(e.outputs[0], m.node_tree.nodes['Material Output'].inputs[0]); pl.data.materials.append(m); pl.visible_diffuse = False
    # 주광이 방에 부딪혀 되돌아온 빛도 풍경에 담는다
    key.hide_render = False
    for o in bpy.data.objects:
        if o.get('wall'): o.visible_shadow = True
    r = sc.render; r.resolution_x, r.resolution_y = 512, 256; r.resolution_percentage = 100; r.image_settings.file_format = 'OPEN_EXR'; r.filepath = f'{OUT}/probe.exr'; sc.cycles.use_denoising = True; sc.view_settings.view_transform = 'Raw'
    bpy.ops.render.render(write_still=True); im = bpy.data.images.load(f'{OUT}/probe.exr'); im.colorspace_settings.name = 'Non-Color'; a = np.array(im.pixels[:], 'float32').reshape(256, 512, 4)
    json.dump(dict(size=f16(a, f'{OUT}/probe.f16'), **info()), open(f'{OUT}/probe.json', 'w')); print('PROBE', a[..., :3].mean((0, 1)), a.max(), round(time.time() - t0, 1)); sys.exit()
def bake(name, objs):
    ms = [o for o in objs if o.type == 'MESH']; bpy.ops.object.select_all(action='DESELECT')
    for o in ms:
        while o.data.uv_layers: o.data.uv_layers.remove(o.data.uv_layers[0])
        o.data.uv_layers.new(name='uv0'); o.data.uv_layers.new(name='light'); o.data.uv_layers.active_index = 1; o.data.uv_layers[1].active_render = True; o.select_set(True)
    bpy.context.view_layer.objects.active = ms[0]; size = SIZE
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=0, area_weight=0, scale_to_bounds=False); bpy.ops.uv.select_all(action='SELECT')
    bpy.ops.uv.average_islands_scale(); bpy.ops.uv.pack_islands(margin=2.5 / size, margin_method='FRACTION', rotate=False, shape_method='AABB'); bpy.ops.object.mode_set(mode='OBJECT')
    img = bpy.data.images.new(name, size, size, float_buffer=True); img.colorspace_settings.name = 'Non-Color'; mats = {s.material for o in ms for s in o.material_slots}
    for m in mats:
        t = m.node_tree.nodes.new('ShaderNodeTexImage'); t.image = img; m.node_tree.nodes.active = t; t.select = True
    acc = 0
    # ① 주광은 반사된 빛만, ② 나머지 조명은 전부
    for step in ('key', 'rest'):
        key.hide_render = step != 'key'; wb.inputs[1].default_value = 0 if step == 'key' else L['sky']['power']
        for l in lamps: l.hide_render = step == 'key'
        for m in bpy.data.materials:
            b = next((x for x in m.node_tree.nodes if x.type == 'BSDF_PRINCIPLED'), None)
            if b and m.name.split('_')[1] in ('#aee0ff', '#ffe9a8'): b.inputs['Emission Strength'].default_value = 0 if step == 'key' else (L['window']['power'] if '#aee0ff' in m.name else 2.2)
        for o in bpy.data.objects:
            if o.get('wall'): o.visible_shadow = step != 'key'
        sc.render.bake.margin = 3; sc.render.bake.use_clear = True
        bpy.ops.object.bake(type='DIFFUSE', pass_filter={'INDIRECT'} if step == 'key' else {'DIRECT', 'INDIRECT'}, margin=3, use_clear=True)
        acc = acc + np.array(img.pixels[:], 'float32').reshape(size, size, 4)
    a = acc[..., :3]; np.save(f'{OUT}/{name}.npy', a.astype('float16'))
    for m in mats:
        for t in [t for t in m.node_tree.nodes if t.type == 'TEX_IMAGE' and t.image == img]: m.node_tree.nodes.remove(t)
    for o in objs:   # 소품은 원래 자리(원점)로 되돌려 저장한다
        if o.parent is None: o.location = (0, 0, 0); o.rotation_euler = (0, 0, 0)
    bpy.ops.object.select_all(action='DESELECT'); [o.select_set(True) for o in objs]; bpy.ops.export_scene.gltf(filepath=f'{OUT}/{name}.glb', use_selection=True, export_yup=True, export_apply=False, export_texcoords=True, export_normals=True, export_animations=False, export_extras=False)
    json.dump(dict(size=[size, size], **info()), open(f'{OUT}/{name}.json', 'w')); print('BAKED', name, size, 'mean', a[a.sum(2) > 0].mean(0), 'max', a.max(), round(time.time() - t0, 1))
if PART == 'props':
    for p in bg['placements']: bake(p['id'], groups[p['id']])
else: bake(PART, groups[PART])
