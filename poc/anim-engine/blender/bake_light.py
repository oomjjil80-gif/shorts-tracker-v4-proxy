"""배경의 간접광을 한 번 구워 실시간 렌더러가 쓰게 한다(원본 배경·소품 GLB 는 바꾸지 않는다). 모든 배경이 같은 설정을 쓴다.
  .venv/bin/python blender/bake_light.py <assets> <배경> <출력 폴더> [배율]      RICH=1 이면 꾸밈 확장판(rich)을 굽는다. 세계관이 가져온 배경은 이름 대신 entry.json 의 경로
결과: room | front | props(제자리 가구 전부) 의 .npy + 두 번째 UV 를 가진 GLB, probe(둘러본 풍경). 실내는 낮(이름) 과 실내등(이름_lamp) 두 벌"""
import bpy, json, math, os, sys, time
import numpy as np
from mathutils import Vector
A, BG, OUT, SCALE = sys.argv[1], sys.argv[2], sys.argv[3], float(sys.argv[4]) if len(sys.argv) > 4 else 1
os.makedirs(OUT, exist_ok=True); reg = json.load(open(f'{A}/env/registry.json')); bg = json.load(open(BG)) if BG.endswith('.json') else reg['backgrounds'][BG]; more = bg.get('more', {}); t0 = time.time()
OUTDOOR = bool(bg.get('outdoor')) or BG == 'house_yard'
L = dict(key=dict(az=32, el=52, color=(1, .955, .87), power=3.4, soft=2.2), sky=dict(color=(.50, .72, 1), low=(.86, .93, 1), power=.95), window=dict(color=(.70, .86, 1), power=0), lamp=dict(color=(1, .83, .60), power=0)) if OUTDOOR else \
    dict(key=dict(az=-36, el=43, color=(1, .965, .91), power=3.0, soft=9), sky=dict(color=(.80, .89, 1), power=.55), window=dict(color=(.70, .86, 1), power=8.0), lamp=dict(color=(1, .83, .60), power=13))
B = lambda p: Vector((p[0], -p[2], p[1]))
bpy.ops.wm.read_factory_settings(use_empty=True); sc = bpy.context.scene; groups = {}
def load(path, group, pos=(0, 0, 0), yaw=0):
    before = set(bpy.data.objects); bpy.ops.import_scene.gltf(filepath=f'{A}/{path}', merge_vertices=False); new = [o for o in bpy.data.objects if o not in before]
    for o in new:
        if o.parent is None and (yaw or any(pos)): o.rotation_mode = 'XYZ'; o.location = B(pos); o.rotation_euler = (0, 0, math.radians(yaw))
    groups.setdefault(group, []).extend(new); return new
rich = bg['rich'] if os.environ.get('RICH') else {}
load(rich.get('glb', bg['glb']), 'room')
if more.get('front'): load(rich.get('front', more['front']), 'front')
for p in rich.get('plain', []): load(p, 'plain')  # 나무: 그늘만 드리우고 굽지는 않는다
ids = []
for p in bg['placements']: load(reg['props'][p['asset']]['glb'], p['id'], p['pos'], p.get('yaw', 0)); ids.append(p['id'])
for g in (more.get('gates') or bg.get('gates') or {}).values():
    if g['prop'] not in ids and g.get('wall') != 'wall_front': load(reg['props'][g['asset']]['glb'], 'gate', g['pos'], g['yaw'])
bpy.context.view_layer.update()
hexof = lambda m: m.name.split('_')[1].lower() if m.name.startswith('env_') else None
WINDOW, LAMP = '#aee0ff', ('#ffe9a8', '#fff0c2', '#fff6de', '#fff6d8')
def glow(window, lamp):
    for m in bpy.data.materials:
        b = next((x for x in m.node_tree.nodes if x.type == 'BSDF_PRINCIPLED'), None) if m.use_nodes else None; hx = hexof(m)
        if b and hx == WINDOW: b.inputs['Emission Color'].default_value = (*L['window']['color'], 1); b.inputs['Emission Strength'].default_value = window
        if b and hx in LAMP: b.inputs['Emission Color'].default_value = (*L['lamp']['color'], 1); b.inputs['Emission Strength'].default_value = lamp
sc.render.engine = 'CYCLES'; sc.cycles.device = 'CPU'; sc.cycles.max_bounces = 6; sc.cycles.diffuse_bounces = 5; sc.cycles.sample_clamp_indirect = 4; sc.render.threads_mode = 'AUTO'
w = bpy.data.worlds.new('w'); sc.world = w; w.use_nodes = True; wn = w.node_tree; wb = wn.nodes['Background']; wb.inputs[0].default_value = (*L['sky']['color'], 1)
if OUTDOOR:  # 하늘: 위는 파랗고 지평선은 밝다
    tc, sp, rp = wn.nodes.new('ShaderNodeTexCoord'), wn.nodes.new('ShaderNodeSeparateXYZ'), wn.nodes.new('ShaderNodeValToRGB'); wn.links.new(tc.outputs['Generated'], sp.inputs[0]); wn.links.new(sp.outputs[2], rp.inputs[0]); wn.links.new(rp.outputs[0], wb.inputs[0])
    rp.color_ramp.elements[0].color = (*L['sky']['low'], 1); rp.color_ramp.elements[1].color = (*L['sky']['color'], 1); rp.color_ramp.elements[1].position = .55
def light(kind, name, color, power, pos=None, **k):
    d = bpy.data.lights.new(name, kind); d.color = color; d.energy = power; o = bpy.data.objects.new(name, d); sc.collection.objects.link(o)
    for a, v in k.items(): setattr(d, a, v)
    if pos: o.location = B(pos)
    return o
key = light('SUN', 'key', L['key']['color'], L['key']['power'], angle=math.radians(L['key']['soft'])); az, el = math.radians(L['key']['az']), math.radians(L['key']['el'])
kd = Vector((math.sin(az) * math.cos(el), math.sin(el), math.cos(az) * math.cos(el))); key.rotation_euler = B(kd).to_track_quat('Z', 'Y').to_euler()
spots = [] if OUTDOOR else (more.get('lights') or bg.get('lights') or [])
day_lamp = [light('POINT', f'day{i}', L['lamp']['color'], L['lamp']['power'], l['pos'], shadow_soft_size=.18) for i, l in enumerate(spots[:1])]
half = lambda h: [(1 + (int(h[i:i + 2], 16) / 255) ** 2.2) / 2 for i in (1, 3, 5)]
night_lamp = [light('POINT', f'night{i}', half(l.get('color', '#ffd9a0')), 2.4 * l['power'], l['pos'], shadow_soft_size=.22) for i, l in enumerate(spots)]
# 주광은 앞벽·옆벽에 막히지 않는다(촬영 조명처럼 방 밖에서 들어온다)
side = tuple(f'{bg["root"]}_wall_{s}' for s in ('left', 'right', 'front'))
for o in groups.get('front', []) + [o for o in groups['room'] if any(q.name.startswith(side) for q in (o, o.parent) if q)]:
    if o.type == 'MESH' and not OUTDOOR: o['wall'] = 1
# 앞벽은 촬영 때 치워지므로 바닥에 벽 밑자국이 남지 않게 구울 때만 살짝 들어 올린다
front_wall = next((o for o in groups.get('front', []) if o.name.endswith('_wall_front')), None); LIFT = .4
def state(step):
    """key: 주광의 반사된 빛만, rest: 하늘·창·등, lamp: 실내등만"""
    key.hide_render = step != 'key'; wb.inputs[1].default_value = L['sky']['power'] if step == 'rest' else 0
    for l in day_lamp: l.hide_render = step != 'rest'
    for l in night_lamp: l.hide_render = step != 'lamp'
    glow(L['window']['power'] if step == 'rest' else 0, {'rest': 0 if OUTDOOR else 2.2, 'lamp': 3}.get(step, 0))
    for o in bpy.data.objects:
        if o.get('wall'): o.visible_shadow = step != 'key'
info = dict(light=L, keyDir=[kd.x, kd.y, kd.z], outdoor=OUTDOOR)
def bake(name, objs, size, spp):
    size = int(size * SCALE); sc.cycles.samples = max(8, int(spp * SCALE)); ms = [o for o in objs if o.type == 'MESH']; bpy.ops.object.select_all(action='DESELECT')
    for d in {o.data for o in ms}:
        if d.users > 1:
            for o in ms:
                if o.data == d: o.data = d.copy()
    for o in ms:
        while o.data.uv_layers: o.data.uv_layers.remove(o.data.uv_layers[0])
        o.data.uv_layers.new(name='uv0'); o.data.uv_layers.new(name='light'); o.data.uv_layers.active_index = 1; o.data.uv_layers[1].active_render = True; o.select_set(True)
    bpy.context.view_layer.objects.active = ms[0]
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=0, area_weight=0, scale_to_bounds=False); bpy.ops.uv.select_all(action='SELECT')
    bpy.ops.uv.average_islands_scale()
    if OUTDOOR:  # 넓은 땅은 성기게, 작은 물건은 촘촘하게 나눠 쓴다(그림자는 실시간이라 땅은 완만한 밝기만 담으면 된다)
        bpy.ops.object.mode_set(mode='OBJECT')
        for o in ms:
            d = o.dimensions
            if max(d) > 12 and min(d) < .4: uv = o.data.uv_layers[1].data; q = np.empty(len(uv) * 2, 'float32'); uv.foreach_get('uv', q); uv.foreach_set('uv', q * .4)
        bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.uv.select_all(action='SELECT')
    bpy.ops.uv.pack_islands(margin=2.5 / size, margin_method='FRACTION', rotate=False, shape_method='AABB'); bpy.ops.object.mode_set(mode='OBJECT'); t1 = time.time()
    img = bpy.data.images.new(name, size, size, float_buffer=True); img.colorspace_settings.name = 'Non-Color'; mats = {s.material for o in ms for s in o.material_slots}
    for m in mats: t = m.node_tree.nodes.new('ShaderNodeTexImage'); t.image = img; m.node_tree.nodes.active = t; t.select = True
    if front_wall and name != 'front': front_wall.location.z += LIFT
    def run(step):
        state(step); bpy.ops.object.bake(type='DIFFUSE', pass_filter={'INDIRECT'} if step == 'key' else {'DIRECT', 'INDIRECT'}, margin=3, use_clear=True); return np.array(img.pixels[:], 'float32').reshape(size, size, 4)[..., :3]
    a = run('key') + run('rest'); np.save(f'{OUT}/{name}.npy', a.astype('float16'))
    if spots: np.save(f'{OUT}/{name}_lamp.npy', run('lamp').astype('float16'))
    if front_wall and name != 'front': front_wall.location.z -= LIFT
    for m in mats:
        for t in [t for t in m.node_tree.nodes if t.type == 'TEX_IMAGE' and t.image == img]: m.node_tree.nodes.remove(t)
    json.dump(dict(size=[size, size], lamp=bool(spots), **info), open(f'{OUT}/{name}.json', 'w')); print('BAKED', name, size, 'mean', a[a.sum(2) > 0].mean(0).round(3), 'uv', round(t1 - t0, 1), 'total', round(time.time() - t0, 1), flush=True)
def save(name, objs):
    keep = [(o, o.location.copy(), o.rotation_euler.copy()) for o in objs if o.parent is None]
    for o, *_ in keep: o.location = (0, 0, 0); o.rotation_euler = (0, 0, 0)          # 소품은 원점 기준으로 저장한다
    bpy.ops.object.select_all(action='DESELECT'); [o.select_set(True) for o in objs]; bpy.ops.export_scene.gltf(filepath=f'{OUT}/{name}.glb', use_selection=True, export_yup=True, export_apply=False, export_texcoords=True, export_normals=True, export_animations=False, export_extras=False)
    for o, l, r in keep: o.location, o.rotation_euler = l, r
def probe(name, steps):
    """캐릭터 자리에서 본 전체 풍경: 캐릭터의 주변광과 반사에 쓴다. 실내의 주광 자리에는 부드러운 조명판을 둔다"""
    cam = bpy.data.cameras.new('c'); co = bpy.data.objects.new('c', cam); sc.collection.objects.link(co); sc.camera = co; cam.type = 'PANO'; cam.panorama_type = 'EQUIRECTANGULAR'; made = [co]
    co.location = B((0, 1.25, .75)); co.rotation_euler = (math.pi / 2, 0, math.pi); state('rest'); hide = []      # 앞(+Z)을 본다
    for o in bpy.data.objects:                                                          # 살펴보는 자리를 막는 물건은 뺀다
        if o.type == 'MESH' and not o.hide_render:
            q = [o.matrix_world @ Vector(c) for c in o.bound_box]; lo, hi = [min(v[i] for v in q) for i in range(3)], [max(v[i] for v in q) for i in range(3)]
            if all(lo[i] - .15 < co.location[i] < hi[i] + .15 for i in range(3)) and max(hi[i] - lo[i] for i in range(3)) < 2.5: o.hide_render = True; hide.append(o)
    if steps == 'day':
        key.hide_render = False
        for o in bpy.data.objects:
            if o.get('wall'): o.visible_shadow = True
        if not OUTDOOR:
            bpy.ops.mesh.primitive_plane_add(size=1); pl = bpy.context.object; made.append(pl); pl.scale = (1.5, 1.0, 1); pl.location = co.location + B(kd) * 2.3; pl.rotation_euler = B(kd).to_track_quat('Z', 'Y').to_euler()
            m = bpy.data.materials.new('soft'); m.use_nodes = True; e = m.node_tree.nodes.new('ShaderNodeEmission'); e.inputs[0].default_value = (1, .95, .88, 1); e.inputs[1].default_value = 5.5; m.node_tree.links.new(e.outputs[0], m.node_tree.nodes['Material Output'].inputs[0]); pl.data.materials.append(m)
    else: state('lamp')
    r = sc.render; r.resolution_x, r.resolution_y = 512, 256; r.resolution_percentage = 100; r.image_settings.file_format = 'OPEN_EXR'; r.filepath = f'{OUT}/{name}.exr'; sc.cycles.samples = 96; sc.cycles.use_denoising = True; sc.view_settings.view_transform = 'Raw'
    bpy.ops.render.render(write_still=True); im = bpy.data.images.load(f'{OUT}/{name}.exr'); im.colorspace_settings.name = 'Non-Color'; a = np.array(im.pixels[:], 'float32').reshape(256, 512, 4); q = np.ones((256, 512, 4), 'float16'); q[..., :3] = np.minimum(a[..., :3], 60); q.tofile(f'{OUT}/{name}.f16')
    json.dump(dict(size=[512, 256], lamp=bool(spots), **info), open(f'{OUT}/{name}.json', 'w')); print('PROBE', name, a[..., :3].mean((0, 1)).round(3), round(time.time() - t0, 1), flush=True)
    for o in made: bpy.data.objects.remove(o)
    for o in hide: o.hide_render = False
probe('probe', 'day')
if spots: probe('probe_lamp', 'lamp')
bake('room', groups['room'], 2048 if OUTDOOR else 1024, 24 if OUTDOOR else 56); save('room', groups['room'])
if groups.get('front'): bake('front', groups['front'], 512, 32); save('front', groups['front'])
if ids:
    bake('props', [o for i in ids for o in groups[i]], 1024 if len(ids) > 4 else 512, 40)
    for i in ids: save(i, groups[i])
print('DONE', BG, round(time.time() - t0, 1), flush=True)
