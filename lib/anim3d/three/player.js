// Three.js 렌더러. 동작은 engine/motion.mjs 가 계산하고 여기서는 그리기만 한다.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createEvaluator } from '../engine/stage.mjs';
import { isMotion } from '../engine/mocap.mjs';
import { CHAR_KEY, isRobot } from '../engine/characters.mjs';
import { connect } from '../engine/registry.mjs';
import { createEnvironment, softEnvironment } from './env.js';
import { fastEnvironment } from './fastenv.js';
import { createLimbs } from './limb.js';
import { createHands } from './hands.js';
import { isActed } from '../engine/acting.mjs';
import { isFilm } from '../engine/cinematography.mjs';
import { createLook, sharedState, skyEnvironment } from './look.js';
import { loadStudio, placeBalls } from './studio.js';
import { reuseShadows } from './shade.js';
import { createPacker } from './pack.js';
import { createCoarse } from './coarse.js';
import { backgroundOf, isStudio } from '../engine/world.mjs';

const deg = THREE.MathUtils.degToRad;

function material(p) {
  return new THREE.MeshStandardMaterial({ color: new THREE.Color(p.color), roughness: p.roughness ?? 0.6, metalness: 0 });
}

function primitive(p) {
  const s = p.size;
  const geo =
    p.shape === 'box' ? new THREE.BoxGeometry(s[0], s[1], s[2])
    : p.shape === 'sphere' ? new THREE.SphereGeometry(s[0], 32, 20)
    : p.shape === 'cylinder' ? new THREE.CylinderGeometry(s[0], s[1], s[2], 32)
    : new THREE.ConeGeometry(s[0], s[1], 32);
  const m = new THREE.Mesh(geo, material(p));
  m.position.set(...p.pos);
  const r = (p.rot ?? [0, 0, 0]).map(deg);
  m.rotation.set(r[0], r[1], r[2], 'YXZ');
  m.castShadow = m.receiveShadow = true;
  return m;
}

function group(parts, pos = [0, 0, 0]) {
  const g = new THREE.Group();
  g.position.set(...pos);
  for (const p of parts) g.add(primitive(p));
  return g;
}

/**
 * @param {{canvas, scene, masters, loadGlb:(key)=>Promise<ArrayBuffer>, width, height}} opts
 */
export async function createPlayer({ canvas, scene: data, masters, registry, loadGlb, loadAsset, width, height, antialias = true, quality = 'final' }) {
  connect(masters); // 등록한 캐릭터·세계관(기존 장면에는 없다)
  const v2 = (data.meta.motion ?? 1) >= 2;
  // 모션 캡처 동작을 쓰는 장면만 동작 자료를 내려받는다
  if (v2 && !registry.motions && data.actors.some((a) => a.clips.some((c) => isMotion(c.action)))) registry = { ...registry, motions: JSON.parse(new TextDecoder().decode(await loadAsset('env/motions.json'))) };
  // scene.world 가 있는 장면만 새 화면 품질을 쓴다. 기존 장면의 화면은 그대로다
  const world = v2 && data.world && data.world.style !== 'basic' ? backgroundOf(data, registry) : null;
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: antialias && !world, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(width, height, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const env = { ...data.environment };
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(env.background);
  const studio = world && isStudio(data.world) ? await loadStudio({ renderer, background: world, registry, loadAsset, world: data.world }) : null;
  const look = world ? createLook({ renderer, scene, data, background: world, width, height, quality, studio }) : null;
  if (look) Object.assign(env, { ambient: look.light.ambient, sun: look.light.sun }); // 시간·날씨가 정한 빛
  // Blender 의 균일 환경광과 같은 값: 단색 환경맵(확산+반사)
  if (studio) scene.environment = studio.zones[0].environment;
  else if (look) scene.environment = skyEnvironment(renderer, look.light, env.background);
  else if (v2) scene.environment = softEnvironment(renderer, env.ambient);
  else {
    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color(env.ambient.color);
    scene.environment = new THREE.PMREMGenerator(renderer).fromScene(envScene).texture;
  }
  scene.environment = fastEnvironment(renderer, scene.environment);
  // 이어진 배경마다 하늘빛이 다르다(실내 ↔ 실외)
  const skies = look?.lights.map((l, i) => (studio ? (i ? fastEnvironment(renderer, studio.zones[i].environment) : scene.environment) : i && JSON.stringify(l) !== JSON.stringify(look.light) ? fastEnvironment(renderer, skyEnvironment(renderer, l, env.background)) : scene.environment));
  scene.environmentIntensity = env.ambient.intensity * (v2 ? 1.14 : 1);

  const sun = new THREE.DirectionalLight(new THREE.Color(env.sun.color), env.sun.intensity);
  const az = deg(env.sun.azimuth), el = deg(env.sun.elevation);
  sun.position.set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)).multiplyScalar(14);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -8, right: 8, top: 8, bottom: -8, near: 1, far: 40 });
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.02;
  sun.shadow.radius = 3;
  if (v2) {
    Object.assign(sun.shadow.camera, { left: -5.5, right: 5.5, top: 5.5, bottom: -5.5 });
    sun.shadow.radius = 5;
  }
  if (look) {
    sun.shadow.mapSize.setScalar(look.q.shadow);
    sun.shadow.radius = 3.2;
    sun.shadow.normalBias = 0.03;
    scene.add(sun.target, ...look.domes);
  }
  if (studio) { // 주광: 구울 때와 같은 방향·색·세기
    sun.shadow.radius = 0.034; sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.012;
  }
  scene.add(sun);
  // 넓은 배경: 그림자 범위가 카메라가 보는 곳을 따라간다. 그림자 점 단위로만 옮겨 떨림을 없앤다
  const rays = (look?.lights ?? [env]).map((l, i) => { const a = deg(l.sun.azimuth), e = deg(l.sun.elevation), dir = studio ? studio.zones[i].key.dir.clone() : new THREE.Vector3(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)), x = new THREE.Vector3(0, 1, 0).cross(dir).normalize(); return { dir, x, y: dir.clone().cross(x) }; });
  let clock = 0; // 지금 그리는 시각(초): 분위기 조명이 CUT 을 따라간다
  const followSun = (target, distance) => {
    const zone = look.zone(target[0]), light = look.lights[zone], { dir: sunDir, x: sunX, y: sunY } = rays[zone];
    sun.color.set(light.sun.color); sun.intensity = light.sun.intensity;
    scene.environment = skies[zone]; scene.environmentIntensity = light.ambient.intensity * 1.14;
    if (studio) { const { key } = studio.zones[zone]; sun.color.copy(key.color); sun.intensity = key.power; scene.environmentIntensity = 1; if (look.rigs) { const rig = look.rigNow(zone, clock); sun.color.setRGB(...rig.keyColor); sun.intensity *= rig.key; } }
    const reach = studio && !light.outdoor ? 5 : Math.min(11, Math.max(4.5, Math.ceil(distance * 0.75 * 2) / 2)), cam = sun.shadow.camera, cell = ((reach * 2) / look.q.shadow) * (shade ? 64 : 1); // 배경 그림자를 다시 쓰려고 64점 단위로 옮긴다(점의 자리는 그대로 맞는다)
    if (cam.right !== reach) { Object.assign(cam, { left: -reach, right: reach, top: reach, bottom: -reach }); cam.updateProjectionMatrix(); }
    studio?.enter(zone, reach);
    const c = new THREE.Vector3(target[0], 0, target[2]), snap = (axis) => axis.clone().multiplyScalar(Math.round(c.dot(axis) / cell) * cell);
    sun.target.position.copy(snap(sunX)).add(snap(sunY)).add(shade ? snap(sunDir) : sunDir.clone().multiplyScalar(c.dot(sunDir)));
    sun.position.copy(sun.target.position).addScaledVector(sunDir, 16);
  };

  if (env.ground) {
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(env.ground.size, env.ground.size), material(env.ground));
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    scene.add(ground);
  }
  for (const item of env.static) scene.add(group(item.parts, item.pos));
  const props = {};
  if (!v2) for (const p of data.props ?? []) scene.add((props[p.id] = group(p.parts)));

  const actors = {};
  const loader = new GLTFLoader();
  for (const a of data.actors) {
    const key = CHAR_KEY[a.master.split('@')[0]];
    const gltf = await loader.parseAsync(await loadGlb(key), '');
    const byName = {};
    gltf.scene.traverse((o) => {
      // 재질이 여러 개인 메시는 Group 으로 들어오므로 이름은 상위 노드 기준
      if (o.name) byName[o.name] = o;
      if (o.isMesh) o.castShadow = o.receiveShadow = true;
      // 평평한 블록 얼굴에 조명판이 통째로 비쳐 하얗게 날아가지 않도록 최소 거칠기를 둔다(v2 전용)
      if (v2 && !studio && o.isMesh) for (const m of [o.material].flat()) m.roughness = Math.max(m.roughness, 0.46);
    });
    scene.add(gltf.scene);
    const master = masters.characters[key], state = look ? dressActor(gltf, master, key) : null;
    actors[a.id] = { byName, master, state, limbs: createLimbs(gltf.scene, master.joints, byName, isActed(data.world), isFilm(data.world)), hands: isActed(data.world) ? createHands(gltf.scene, master) : null, eyes: isActed(data.world) ? eyesOf(master, byName) : null };
  }

  /** 눈: 가운데를 기준으로 납작하게(깜빡임) 만들고 조금 옮긴다(눈동자) */
  function eyesOf(master, byName) {
    const part = master.parts.find((p) => /_m_eyes$/.test(p.name)), o = part && byName[part.name];
    if (!o) return null;
    const y = part.points.map((p) => p[1]);
    return { o, home: o.position.clone(), mid: (Math.min(...y) + Math.max(...y)) / 2 };
  }

  /** 재질을 부위 이름으로 나눠 질감과 상태(오염·젖음·볼 붉힘)를 받을 수 있게 한다. 색과 형상은 MASTER 그대로다 */
  function dressActor(gltf, master, key) {
    const state = sharedState(), json = gltf.parser.json, quad = !master.joints.some((j) => j.short === 'shoulder_R'), mean = (re) => { const pts = master.parts.filter((p) => re.test(p.name)).flatMap((p) => p.points); return [0, 1, 2].map((i) => pts.reduce((s, p) => s + p[i], 0) / Math.max(1, pts.length)); };
    const mouth = mean(/_m_mouth$/), eyes = mean(/_m_eyes$/), half = Math.max(...master.parts.find((p) => /_m_eyes$/.test(p.name)).points.map((p) => p[0]));
    state.uMouth.value.set(...mouth);
    state.uCheek.value.set(half * 2.05, (mouth[1] + eyes[1]) / 2 - 0.01, mouth[2] - 0.02);
    if (master.cheek) state.uCheek.value.set(...master.cheek); // 등록한 캐릭터: 얼굴에서 잰 자리
    gltf.scene.traverse((o) => {
      if (!o.isMesh) return;
      const at = gltf.parser.associations.get(o)?.meshes, own = at === undefined ? o.name : json.meshes[at].name;
      const bone = o.isSkinnedMesh ? o.skeleton.bones.findIndex((b) => /_j_head$/.test(b.name)) : -1;
      const faceAt = bone >= 0 ? new THREE.Vector3().setFromMatrixPosition(o.skeleton.boneInverses[bone].clone().invert()) : null;
      const textured = Boolean([o.material].flat()[0].map); // 그림을 입힌 재질의 uv 는 머리카락 결이 아니다
      o.material = look.body(o.material, `${own} ${o.name}`.includes('_s_') ? own : `${o.name} ${own}${master.cheek ? ' _m_head' : ''}`, quad, isRobot(key), state, faceAt, Boolean(o.userData.limb ?? o.parent?.userData.limb), Boolean(o.geometry.attributes.uv) && !textured, key);
      if (o.geometry.attributes.uv && !textured) { // 머리카락 결 좌표 + 흔들림 무게(두피 쪽 0 → 바깥 끝 1)
        const pos = o.geometry.attributes.position, w = new Float32Array(pos.count); o.geometry.computeBoundingBox();
        const mid = o.geometry.boundingBox.getCenter(new THREE.Vector3()), half = o.geometry.boundingBox.getSize(new THREE.Vector3()).multiplyScalar(0.5);
        for (let i = 0; i < pos.count; i++) { const x = (pos.getX(i) - mid.x) / half.x, y = (pos.getY(i) - mid.y) / half.y, z = (pos.getZ(i) - mid.z) / half.z, out = Math.min(1, Math.max(0, (Math.hypot(x, z) - 0.5) / 0.5)); w[i] = out * out * (3 - 2 * out) * (0.25 + 0.75 * Math.min(1, Math.max(0, 0.45 - 0.75 * y))) + 0.35 * Math.max(0, y - 0.6); }
        o.geometry.setAttribute('aStrand', o.geometry.attributes.uv); o.geometry.setAttribute('aSway', new THREE.BufferAttribute(w, 1)); state.uSwayAt.value.copy(mid);
      }
    });
    return state;
  }

  const camera = new THREE.PerspectiveCamera(35, width / height, 0.1, 200);
  let evaluator = createEvaluator(data, masters, registry);
  const stage = v2 ? await createEnvironment({ scene, data, registry, loadAsset, loader, look, background: world, renderer, studio }) : null;

  // 정해 둔 화면(studio·cinema): 앞의 것부터 그려 가려진 점을 셈하지 않고, 배경 그림자를 다시 쓴다
  const shade = studio ? reuseShadows({ renderer, scene, sun, still: stage.still, coarse: createCoarse(renderer, studio.coarse) }) : null;
  if (studio) renderer.setOpaqueSort((a, b) => a.groupOrder - b.groupOrder || a.renderOrder - b.renderOrder || a.z - b.z || a.id - b.id);

  function apply(fr) {
    for (const [id, st] of Object.entries(fr.actors)) {
      const { byName, master, eyes, hands } = actors[id];
      for (const [name, t] of Object.entries(st.nodes)) {
        byName[name].position.set(...t.p);
        byName[name].quaternion.set(...t.q);
        if (st.face) byName[name].scale.set(...(t.s ?? [1, 1, 1]));
      }
      if (eyes && st.face) {
        const open = (1 - 0.9 * st.face.blink) * st.face.wide;
        eyes.o.scale.y = open; eyes.o.position.set(eyes.home.x + st.face.x, eyes.home.y + eyes.mid * (1 - open) + st.face.y, eyes.home.z);
      }
      if (st.hands) hands?.update(st.hands);
      byName[Object.keys(st.nodes).find((n) => n.endsWith('_j_root'))].visible = !fr.camera.hide?.includes(id);
      for (const part of master.parts) {
        if (!part.morphs.length) continue;
        byName[part.name].traverse((o) => {
          if (o.morphTargetDictionary) for (const m of part.morphs) o.morphTargetInfluences[o.morphTargetDictionary[m]] = (/_m_(mouth|teeth|tongue)$/.test(part.name) && st.mouth ? st.mouth : st.morph)[m] ?? 0;
        });
      }
    }
    for (const id of Object.keys(fr.actors)) actors[id].limbs?.update();
    for (const [id, st] of look ? Object.entries(fr.actors) : []) {
      const { state, byName } = actors[id], k = st.look ?? {}, light = look.lights[look.zone(fr.camera.target[0])], root = byName[Object.keys(st.nodes).find((n) => n.endsWith('_j_root'))];
      state.uSway.value.set(...(st.hair ? st.hair.slice(0, 3) : [0, 0, 0])); state.uPush.value.set(...(st.hair ? st.hair.slice(3) : [0, 0, 0]));
      state.uMud.value.set(k.dirt ?? 0, k.stain ?? 0, k.food ?? 0, k.snow ?? 0);
      state.uWater.value.set(Math.max(k.wet ?? 0, 0.55 * light.wet, 0.3 * (k.sweat ?? 0)), 0, 0, root.position.y);
      state.uWorn.value.set(k.mud ?? 0, k.worn ?? 0, k.plaster ?? 0, 0);
      state.uFeel.value.set(k.cold ?? 0, k.hot ?? 0, k.blush ?? 0, 0);
      state.uFeelHead.value.set(k.cold ?? 0, k.hot ?? 0, Math.max(k.blush ?? 0, 0.5 * (st.morph.cry ?? 0)), 1);
    }
    for (const [id, st] of v2 ? [] : Object.entries(fr.props)) {
      props[id].visible = st.visible;
      props[id].position.set(...st.p);
      props[id].quaternion.set(...st.q);
    }
    camera.position.set(...fr.camera.pos);
    camera.fov = fr.camera.fov;
    camera.updateProjectionMatrix();
    camera.lookAt(...fr.camera.target);
    camera.updateMatrixWorld();
    stage?.apply(fr, camera); shade?.frame(fr);
    if (studio) { scene.updateMatrixWorld(); placeBalls(studio.balls, Object.keys(fr.actors).filter((id) => !fr.camera.hide?.includes(id)).map((id) => { const { byName, master } = actors[id]; return { scale: master.height / 2, joint: (n) => byName[master.joints.find((j) => j.short === n)?.name] }; })); }
    if (look) followSun(fr.camera.target, camera.position.distanceTo(new THREE.Vector3(...fr.camera.target)));
  }

  if (look) renderer.info.autoReset = false; // 여러 번 나눠 그리므로 한 프레임의 합을 센다
  const renderFrame = (f) => {
    if (look) renderer.info.reset();
    const fr = evaluator.frame(f); clock = f / evaluator.fps;
    apply(fr);
    if (look) look.render(camera, fr, f / evaluator.fps);
    else renderer.render(scene, camera);
  };
  const gl = renderer.getContext();
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  return {
    get frames() { return evaluator.frames; },
    get fps() { return evaluator.fps; },
    renderFrame,
    /** 화면을 yuv420p 로 꺼내는 함수(크기가 맞지 않으면 null) */
    packer: () => createPacker(renderer, width, height),
    /** 같은 캐릭터·배경·소품으로 동작·카메라만 바뀐 장면: 메시와 재질은 그대로 쓰고 계산만 새로 한다 */
    setScene(next) { evaluator = createEvaluator(next, masters, registry); },
    setSize(w, h) { renderer.setSize(w, h, false); look?.setSize(w, h); },
    /** 0 이면 그림자 끔 */
    setShadow(size) {
      sun.castShadow = size > 0;
      if (size > 0 && sun.shadow.mapSize.x !== size) {
        sun.shadow.mapSize.set(size, size);
        sun.shadow.map?.dispose();
        sun.shadow.map = null;
      }
    },
    dispose() {
      scene.traverse((o) => {
        o.geometry?.dispose();
        for (const m of [o.material ?? []].flat()) { m.map?.dispose(); m.dispose(); }
      });
      for (const t of [...Object.values(studio?.tex ?? {}), ...(studio?.zones ?? []).flatMap((z) => [...Object.values(z.maps), z.environment])]) t.dispose(); // 구운 빛·풍경·질감(장면을 다시 열 때 쌓이지 않게)
      scene.environment?.dispose();
      shade?.dispose(); sun.shadow.map?.dispose();
      look?.dispose();
      renderer.dispose();
    },
    memory: () => ({ ...renderer.info.memory }),
    gpu: info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
    stats: () => ({ calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, ...(shade ? { shadow: shade.stats } : {}) }),
  };
}
