// motion 2 씬의 배경·소품·효과·접지 음영·조명 (Three.js)
import * as THREE from 'three';
import { isQuad } from '../engine/characters.mjs';
import { plantGrass, sharedState } from './look.js';

const deg = THREE.MathUtils.degToRad;

/** 위는 밝고 아래는 따뜻한 반사광 + 소프트박스 2개: 장난감 광택이 살아나는 환경맵 */
export function softEnvironment(renderer, ambient) {
  const scene = new THREE.Scene();
  const geo = new THREE.SphereGeometry(20, 32, 24);
  const top = new THREE.Color(ambient.color).multiplyScalar(1.12), bottom = new THREE.Color('#a7a6ae');
  const colors = [];
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const t = THREE.MathUtils.smoothstep(pos.getY(i) / 20, -0.6, 0.7);
    const c = bottom.clone().lerp(top, t);
    colors.push(c.r, c.g, c.b);
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  scene.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
  for (const [x, y, z, s, k] of [[-9, 9, 8, 6, 1.9], [11, 5, 3, 4, 1.3]]) {
    const box = new THREE.Mesh(new THREE.PlaneGeometry(s, s * 0.7), new THREE.MeshBasicMaterial({ color: new THREE.Color(k, k, k * 0.96), side: THREE.DoubleSide }));
    box.position.set(x, y, z);
    box.lookAt(0, 1, 0);
    scene.add(box);
  }
  return new THREE.PMREMGenerator(renderer).fromScene(scene, 0.03).texture;
}

function blobTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 4, 64, 64, 63);
  grad.addColorStop(0, 'rgba(40,30,45,1)');
  grad.addColorStop(0.55, 'rgba(40,30,45,0.55)');
  grad.addColorStop(1, 'rgba(40,30,45,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}

/** 소품의 위치·개폐·먹힌 정도를 메시에 옮긴다 */
function poseProp(p, st) {
  p.holder.visible = st.visible;
  p.holder.position.set(...st.p);
  p.holder.quaternion.set(...st.q);
  const whole = st.squash?.node === '*' ? st.squash.v : 1; // 소품 전체가 먹혀 짧아진다
  p.holder.scale.set(1 - (1 - whole) * 0.3, whole, 1 - (1 - whole) * 0.3);
  if (st.scale) p.holder.scale.setScalar(st.scale); // 쓴 안대는 머리 크기에 맞춘다
  const o = p.info.openable;
  for (const [name, node] of Object.entries(p.nodes)) {
    node.visible = !st.hide.includes(name);
    node.quaternion.identity();
    node.position.copy(p.rest[name]);
    if (name === 'liquid' && st.level !== undefined) { node.visible = st.level > 0.02; node.scale.set(1, Math.max(0.02, st.level), 1); continue; } // 병과 컵에 남은 음료
    const k = st.squash?.node === name ? st.squash.v : 1; // 먹을수록 낮아지는 음식
    node.scale.set(1 - (1 - k) * 0.3, k, 1 - (1 - k) * 0.3);
    if (o?.node === name && st.open) {
      if (o.axis === 'lift') node.position.y += 0.3 * st.open;
      else node.quaternion.setFromAxisAngle(new THREE.Vector3(o.axis === 'x' ? 1 : 0, o.axis === 'y' ? 1 : 0, 0), deg(st.open * o.openDeg));
    }
  }
}

const FX = {
  tear: { color: '#58b8ff', scale: [0.8, 1.35, 0.6], roughness: 0.1 },
  sweat: { color: '#8fd4ff', scale: [0.75, 1.3, 0.6], roughness: 0.1 },
  bead: { color: '#a5deff', scale: [0.8, 1.15, 0.6], roughness: 0.06 }, // 땀방울: 눈물보다 작고 옅다
  cream: { color: '#fffaf2', scale: [1.25, 0.85, 0.32], roughness: 0.5 },
  // 청소로봇: 배터리 칸, 불꽃, 연기, 먼지
  cell_on: { color: '#35e06f', scale: [1, 1.3, 0.5], roughness: 0.4, glow: 0.7 },
  cell_low: { color: '#ff3b30', scale: [1, 1.3, 0.5], roughness: 0.4, glow: 0.8 },
  cell_off: { color: '#8a919c', scale: [1, 1.3, 0.5], roughness: 0.6 },
  spark: { color: '#ffd23e', scale: [1, 1, 1], roughness: 0.4, glow: 1 },
  smoke: { color: '#7d8087', scale: [1, 0.9, 1], roughness: 1 },
  dust: { color: '#b39b7c', scale: [1, 0.7, 1], roughness: 1 },
};

// scene.world 장면의 효과: 부드러운 연기·먼지(카메라를 보는 원판)와 방울·부스러기
const FX2 = {
  water: { color: '#bfe4fa', roughness: 0.05 }, drool: { color: '#dff2fb', roughness: 0.05 }, crumb: { color: '#c98d47', roughness: 0.8 }, sauce: { color: '#c22a1c', roughness: 0.3 },
  juice: { color: '#f5a02c', roughness: 0.2 }, cola: { color: '#4a2413', roughness: 0.2 }, milk: { color: '#fbf6ea', roughness: 0.4 },
  star: { color: '#ffd84a', roughness: 0.4, glow: 0.9 }, snow: { color: '#f3f7fc' }, dust: { color: '#cbb591' }, smoke: { color: '#8b8d94' },
};

/** look: 화면 품질 모듈(scene.world 장면). background: 이어진 배경까지 합친 정보 */
export async function createEnvironment({ scene, data, registry, loadAsset, loader, look = null, background = null, renderer = null, studio = null }) {
  if (look) return createWorld({ scene, data, registry, loadAsset, loader, look, background, renderer, studio });
  const bg = data.background ? registry.backgrounds[data.background] : null;
  const shadowsOn = (root, cast) => root.traverse((o) => { if (o.isMesh) { o.receiveShadow = true; o.castShadow = cast; } });

  const walls = [];
  if (bg) {
    const gltf = await loader.parseAsync(await loadAsset(bg.glb), '');
    shadowsOn(gltf.scene, true);
    // 바닥·깔개처럼 바닥면에 붙은 판은 그림자를 드리우지 않는다(자기 그림자 띠 방지)
    gltf.scene.traverse((o) => {
      if (!o.isMesh) return;
      o.geometry.computeBoundingBox();
      if (o.geometry.boundingBox.max.y < 0.06) o.castShadow = false;
    });
    gltf.scene.traverse((o) => {
      const wall = bg.walls.find((w) => o.name === `${bg.root}_${w.node}`);
      if (wall) { walls.push({ ...wall, object: o }); shadowsOn(o, false); }
    });
    scene.add(gltf.scene);
    // 먼 컷에서 바닥 끝이 화면에 들어오지 않게 같은 재질의 바닥을 바깥으로 이어 깐다
    let ground = null;
    gltf.scene.traverse((o) => {
      const b = o.isMesh && o.geometry.boundingBox;
      if (b && b.max.y <= 0.001 && (!ground || b.max.x - b.min.x > ground.geometry.boundingBox.max.x - ground.geometry.boundingBox.min.x)) ground = o;
    });
    if (ground) {
      const apron = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), ground.material);
      apron.rotation.x = -Math.PI / 2;
      apron.position.y = -0.012;
      apron.receiveShadow = true;
      scene.add(apron);
    }
  }

  const library = new Map();
  const load = async (key) => {
    if (!library.has(key)) {
      const gltf = await loader.parseAsync(await loadAsset(registry.props[key].glb), '');
      shadowsOn(gltf.scene, true);
      library.set(key, gltf.scene);
    }
    return library.get(key);
  };

  const blob = blobTexture();
  const makeBlob = (w, d, opacity) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshBasicMaterial({ map: blob, transparent: true, depthWrite: false, opacity }));
    m.rotation.x = -Math.PI / 2;
    m.renderOrder = 1;
    scene.add(m);
    return m;
  };

  const props = new Map();
  const ids = new Map();
  for (const p of bg?.placements ?? []) ids.set(p.id, p.asset);
  for (const p of data.props ?? []) ids.set(p.id, p.asset ?? ids.get(p.id));
  for (const [id, key] of ids) {
    const info = registry.props[key];
    const object = (await load(key)).clone(true);
    const holder = new THREE.Group();
    holder.add(object);
    scene.add(holder);
    const nodes = Object.fromEntries(info.nodes.map((n) => [n, object.getObjectByName(`${info.root}_${n}`)]));
    const rest = Object.fromEntries(info.nodes.map((n) => [n, nodes[n].position.clone()]));
    const shade = makeBlob(info.size[0] * 1.25 + 0.08, info.size[2] * 1.25 + 0.08, 0.34);
    props.set(id, { holder, nodes, rest, info, shade });
  }

  const actorShade = new Map(data.actors.map((a) => [a.id, makeBlob(isQuad(a.master) ? 0.92 : 1.0, isQuad(a.master) ? 0.98 : 0.72, 0.42)]));

  const fxGeo = new THREE.SphereGeometry(1, 16, 12);
  const fxMat = Object.fromEntries(Object.entries(FX).map(([k, v]) => [k, new THREE.MeshStandardMaterial({ color: v.color, roughness: v.roughness, emissive: v.color, emissiveIntensity: v.glow ?? 0.12 })]));
  const pool = [];

  function apply(fr) {
    for (const [id, st] of Object.entries(fr.props)) {
      const p = props.get(id);
      if (!p) continue;
      poseProp(p, st);
      // 굴러간 공은 원점이 돌아가 있으므로 중심 기준으로 그림자를 둔다
      const c = st.center;
      const low = c ? c[1] - p.info.size[1] / 2 < 0.08 : st.p[1] < 0.06;
      p.shade.visible = st.visible && low;
      p.shade.position.set(c ? c[0] : st.p[0], 0.013, c ? c[2] : st.p[2]);
      p.shade.quaternion.setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));
      p.shade.rotateZ(2 * Math.atan2(st.q[1], st.q[3]));
    }
    for (const [id, st] of Object.entries(fr.actors)) {
      const shade = actorShade.get(id);
      const root = Object.entries(st.nodes).find(([n]) => n.endsWith('_j_root'))[1].p;
      const air = Math.max(0, st.lift);
      shade.visible = !fr.camera.hide?.includes(id);
      shade.position.set(root[0], 0.015, root[2]);
      shade.material.opacity = 0.42 / (1 + air * 4);
      shade.scale.setScalar(1 + air * 0.5);
    }
    const list = fr.fx ?? [];
    while (pool.length < list.length) {
      const m = new THREE.Mesh(fxGeo, fxMat.tear);
      pool.push(m);
      scene.add(m);
    }
    pool.forEach((m, i) => {
      const f = list[i];
      m.visible = Boolean(f);
      if (!f) return;
      m.material = fxMat[f.kind];
      m.position.set(...f.p);
      m.scale.set(...FX[f.kind].scale.map((v) => v * f.s));
    });
    const cam = new THREE.Vector3(...fr.camera.pos);
    for (const w of walls) w.object.visible = cam.clone().sub(new THREE.Vector3(...w.point)).dot(new THREE.Vector3(...w.normal)) > 0;
  }

  return { apply };
}

/** 땅 바깥으로 이어 붙인 바닥은 땅 가장자리와 같은 구운 빛을 쓴다 */
function farLight(apron, ground) {
  const p = ground.attributes.position, uv = ground.attributes.uv1;
  if (!uv) return;
  let far = 0; for (let i = 1; i < p.count; i++) if (p.getX(i) - p.getZ(i) > p.getX(far) - p.getZ(far)) far = i;
  apron.setAttribute('uv1', new THREE.Float32BufferAttribute(Array.from({ length: apron.attributes.position.count }, () => [uv.getX(far), uv.getY(far)]).flat(), 2));
}

/** scene.world 장면의 배경·소품: 이어진 배경 여러 개, 부분 변경, 등불, 상태, 풀잎 */
async function createWorld({ scene, data, registry, loadAsset, loader, look, background: bg, renderer, studio }) {
  const cache = new Map(), read = async (path) => { if (!cache.has(path)) cache.set(path, loader.parseAsync(await loadAsset(path), '')); return (await cache.get(path)).scene; };
  const cast = (root, on) => root.traverse((o) => { if (o.isMesh) { o.receiveShadow = true; o.castShadow = on; } });
  const walls = [], trees = [], sets = [], still = sharedState(), shadeOnly = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, side: THREE.DoubleSide });
  for (const [index, zone] of bg.zones.entries()) {
    const light = look.lights[index], group = new THREE.Group(), state = sharedState();
    state.uWater.value.set(0, light.wet, light.snow, 0);
    let ground = null;
    const baked = studio?.zones[index]; // 구운 빛이 있는 배경
    const paths = baked ? zone.glbs.map((_, k) => `${baked.info.dir}/${k ? 'front' : 'room'}.glb`) : zone.glbs;
    for (const [n, path] of [...paths, ...(zone.rich?.plain ?? [])].entries()) { // plain: 구운 빛 없이 쓰는 것(잎이 많은 나무처럼 같은 메시를 여러 번 쓰는 것)
      const root = (await read(path)).clone(true);
      if (baked && n < paths.length) root.traverse((o) => { if (o.isMesh) o.userData.lightMap = baked.maps[n ? 'front' : 'room']; });
      cast(root, true);
      root.traverse((o) => {
        if (!o.isMesh) return;
        o.geometry.computeBoundingBox();
        const b = o.geometry.boundingBox;
        if (b.max.y < 0.06 || (baked && !zone.outdoor && b.min.y > 3)) o.castShadow = false; // 스튜디오 화면: 천장에 매단 등은 벽에 그림자를 만들지 않는다
        if (b.max.y <= 0.001 && (!ground || b.max.x - b.min.x > ground.geometry.boundingBox.max.x - ground.geometry.boundingBox.min.x)) ground = o;
      });
      root.traverse((o) => { const w = zone.walls.find((k) => o.name === `${zone.root}_${k.node}`); if (w) { walls.push({ ...w, object: o }); cast(o, false); } });
      if (n >= paths.length) root.traverse((o) => { if (/_t\d+$/.test(o.name)) trees.push({ object: o, x: o.position.x + zone.dx, z: o.position.z }); });
      group.add(root);
    }
    group.position.x = zone.dx;
    scene.add(group);
    const dressed = new Map();
    const grass = plantGrass({ renderer, scene, group: Object.assign(group), zone, look, index });
    if (grass) sets.push({ index, object: grass });
    group.traverse((o) => { if (o.isMesh) { const k = `${o.material.uuid}${o.userData.lightMap?.uuid}`; if (!dressed.has(k)) dressed.set(k, look.thing(o.material, index, state, { scenery: true, lightMap: o.userData.lightMap })); o.material = dressed.get(k); } });
    if (ground && (!baked || zone.outdoor)) {
      const apron = new THREE.Mesh(new THREE.PlaneGeometry(90, 90), ground.material);
      if (baked) farLight(apron.geometry, ground.geometry);
      apron.rotation.x = -Math.PI / 2; apron.position.set(zone.dx, -0.014, 0); apron.receiveShadow = true;
      scene.add(apron); sets.push({ index, object: apron });
    }
    if (grass) scene.add(grass);
    sets.push({ index, object: group });
    for (const l of zone.lights) look.lamp(l.pos, l, index);
  }

  const blob = blobTexture();
  const makeBlob = (w, d, opacity) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshBasicMaterial({ map: blob, transparent: true, depthWrite: false, opacity })); m.rotation.x = -Math.PI / 2; m.renderOrder = 1; scene.add(m); return m; };
  const props = new Map(), given = new Map((data.props ?? []).map((p) => [p.id, p])), merged = new Map(bg.placements.map((p) => [p.id, p]));
  for (const p of given.values()) merged.set(p.id, { ...(merged.get(p.id) ?? {}), ...p });
  for (const [id, p] of merged) {
    const info = registry.props[p.asset], zone = look.zone(p.pos?.[0] ?? 0), light = look.lights[zone], track = p.track ?? [];
    const still0 = bg.placements.find((q) => q.id === id), home = studio?.zones[zone], own = id.slice(bg.zones[zone].prefix.length), fixed = home?.props.has(own) && still0 && still0.asset === p.asset && !track.length && JSON.stringify(p.pos) === JSON.stringify(still0.pos); // 제자리에 있는 가구만 구운 빛을 쓴다
    const object = (await read(fixed ? `${home.info.dir}/${own}.glb` : info.glb)).clone(true), holder = new THREE.Group(), bites = track.some((e) => e.bite);
    cast(object, true);
    holder.add(object); scene.add(holder); holder.updateMatrixWorld(true);
    const state = bites || track.some((e) => e.state) ? sharedState() : light.outdoor && (light.wet || light.snow) ? sharedState() : still;
    if (state !== still) state.uWater.value.set(0, light.outdoor ? light.wet : 0, light.outdoor && !info.movable ? light.snow : 0, 0);
    const dressed = new Map();
    object.traverse((o) => {
      if (!o.isMesh) return;
      const key = bites ? o : o.material; // 베어 문 음식은 조각마다 소품 좌표를 따로 안다
      if (!dressed.has(key)) { const m = look.thing(o.material, zone, state, { bites, paint: p.paint, asset: p.asset, lightMap: fixed ? home.maps.props : null }); if (bites) m.userData.uRoot = { value: o.matrixWorld.clone() }; dressed.set(key, m); }
      o.material = dressed.get(key);
    });
    const nodes = Object.fromEntries(info.nodes.map((n) => [n, object.getObjectByName(`${info.root}_${n}`)]));
    const rest = Object.fromEntries(info.nodes.map((n) => [n, nodes[n].position.clone()]));
    const flat = info.size[1] < 0.03;
    props.set(id, { moves: track.length > 0, holder, nodes, rest, info, state, shade: flat || fixed ? null : makeBlob(info.size[0] * 1.2 + 0.06, info.size[2] * 1.2 + 0.06, 0.2), wall: p.wall ? bg.walls.find((w) => w.node === p.wall && w.zone === zone) : null });
    if (info.light) { const v = new THREE.Vector3(...info.light).applyAxisAngle(new THREE.Vector3(0, 1, 0), deg(p.yaw ?? 0)); look.lamp([v.x + p.pos[0], v.y + p.pos[1], v.z + p.pos[2]], { power: p.asset === 'car' ? 5 : 12, range: 9 }, zone); }
  }
  const actorShade = new Map(data.actors.map((a) => [a.id, makeBlob(isQuad(a.master) ? 0.9 : 0.95, isQuad(a.master) ? 0.95 : 0.7, 0.26)]));

  const ball = new THREE.SphereGeometry(1, 14, 10), disc = new THREE.PlaneGeometry(2, 2), star = new THREE.ExtrudeGeometry(new THREE.Shape(Array.from({ length: 10 }, (_, i) => { const a = (Math.PI * i) / 5, r = i % 2 ? 0.45 : 1; return new THREE.Vector2(r * Math.sin(a), r * Math.cos(a)); })), { depth: 0.3, bevelEnabled: false });
  const puffTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'), k = g.createRadialGradient(32, 32, 2, 32, 32, 31); k.addColorStop(0, 'rgba(255,255,255,1)'); k.addColorStop(0.5, 'rgba(255,255,255,0.62)'); k.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = k; g.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c); })();
  const solid = Object.fromEntries(Object.entries({ ...FX, ...FX2 }).map(([k, v]) => [k, new THREE.MeshStandardMaterial({ color: v.color, roughness: v.roughness ?? 0.6, emissive: v.color, emissiveIntensity: v.glow ?? 0.1 })]));
  const pool = [], tint = new THREE.Color();

  const skin = data.world?.acting === 'full' ? 0.35 : 0; // 연기 장면: 카메라가 벽이나 문 속에 들어가지 않게, 바짝 붙으면 그 벽도 비운다
  function apply(fr, camera) {
    const cam = new THREE.Vector3(...fr.camera.pos), here = look.zone(fr.camera.target[0]);
    for (const s of sets) s.object.visible = s.index === here;
    for (const w of walls) w.object.visible = w.zone === here && cam.clone().sub(new THREE.Vector3(...w.point)).dot(new THREE.Vector3(...w.normal)) > skin;
    // 카메라를 막는 나무는 통째로 비운다(상자 밖 잎이 공중에 남지 않게). 그늘은 남긴다
    for (const o of trees) { const off = Boolean(fr.camera.gone?.some(([lo, hi]) => o.x > lo[0] && o.x < hi[0] && o.z > lo[2] && o.z < hi[2])); if (off !== o.off) { o.off = off; o.object.traverse((m) => { if (m.isMesh) { m.userData.own ??= m.material; m.material = off ? shadeOnly : m.userData.own; } }); } }
    for (const [id, st] of Object.entries(fr.props)) {
      const p = props.get(id);
      if (!p) continue;
      poseProp(p, st);
      if (p.wall) p.holder.visible = st.visible && cam.clone().sub(new THREE.Vector3(...p.wall.point)).dot(new THREE.Vector3(...p.wall.normal)) > skin; // 벽과 함께 숨는 문
      if (st.look) { p.state.uMud.value.set(st.look.dirt ?? 0, st.look.stain ?? 0, 0, st.look.snow ?? 0); p.state.uWater.value.x = st.look.wet ?? 0; }
      if (st.bites) p.state.uBite.value.forEach((v, i) => v.set(...(st.bites[i] ?? [0, 0, 0, 0])));
      if (!p.shade) continue;
      const c = st.center, low = c ? c[1] - Math.min(p.info.size[0], p.info.size[1]) / 2 < 0.08 : st.p[1] < 0.06;
      p.shade.visible = p.holder.visible && low;
      p.shade.position.set(c ? c[0] : st.p[0], 0.017, c ? c[2] : st.p[2]);
      p.shade.quaternion.setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));
      p.shade.rotateZ(2 * Math.atan2(st.q[1], st.q[3]));
    }
    for (const [id, st] of Object.entries(fr.actors)) {
      const shade = actorShade.get(id), root = Object.entries(st.nodes).find(([n]) => n.endsWith('_j_root'))[1].p, air = Math.max(0, st.lift);
      shade.visible = !studio && !fr.camera.hide?.includes(id); // 스튜디오 화면은 바닥 재질이 접촉 그늘을 직접 셈한다
      shade.position.set(root[0], 0.019, root[2]);
      shade.material.opacity = 0.26 / (1 + air * 4);
    }
    const list = fr.fx ?? [];
    while (pool.length < list.length) { const m = new THREE.Mesh(ball, solid.tear); m.userData.puff = new THREE.MeshBasicMaterial({ map: puffTex, transparent: true, depthWrite: false }); pool.push(m); scene.add(m); }
    pool.forEach((m, i) => {
      const f = list[i];
      m.visible = Boolean(f);
      if (!f) return;
      m.position.set(...f.p); m.scale.setScalar(f.s); m.quaternion.identity(); m.castShadow = false;
      if (f.puff) { // 먼지·연기·입김: 카메라를 바라보는 부드러운 원판, 배경 밝기에 맞춘다
        const l = look.lights[here], k = 0.35 + 0.65 * Math.min(1, l.sun.intensity * 0.35 + l.ambient.intensity * 0.6);
        m.geometry = disc; m.material = m.userData.puff; m.quaternion.copy(camera.quaternion).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), f.r ?? 0));
        m.material.opacity = f.a; m.material.color.copy(tint.set(FX2[f.kind].color)).multiplyScalar(k);
      } else {
        m.geometry = f.kind === 'star' ? star : ball; m.material = solid[f.kind];
        if (f.kind === 'star') m.quaternion.copy(camera.quaternion).multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), f.r ?? 0));
        else m.scale.set(...(FX[f.kind]?.scale ?? (f.kind === 'water' || f.kind === 'drool' ? [0.85, 1.35, 0.85] : f.stream ? [0.9, 1.9, 0.9] : [1.1, 0.8, 1])).map((v) => v * f.s));
      }
    });
  }
  /** 그림자 재사용(player.js): 움직이지 않는 것과 그 상태를 적은 글. 글이 같으면 배경 그림자를 다시 그리지 않는다 */
  const rest3 = { roots: [...sets.map((s) => s.object), ...[...props.values()].filter((p) => !p.moves).map((p) => p.holder)] };
  rest3.key = (fr) => JSON.stringify([sets.map((s) => s.object.visible), trees.map((o) => Boolean(o.off)), [...props].filter(([, p]) => !p.moves).map(([id, p]) => [p.holder.visible, fr.props[id]])]);
  return { apply, still: rest3 };
}
