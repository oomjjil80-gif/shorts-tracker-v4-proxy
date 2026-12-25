// Three.js 렌더러. 동작은 engine/motion.mjs 가 계산하고 여기서는 그리기만 한다.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createEvaluator } from '../engine/stage.mjs';
import { isMotion } from '../engine/mocap.mjs';
import { createEnvironment, softEnvironment } from './env.js';
import { fastEnvironment } from './fastenv.js';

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
export async function createPlayer({ canvas, scene: data, masters, registry, loadGlb, loadAsset, width, height, antialias = true }) {
  const v2 = (data.meta.motion ?? 1) >= 2;
  // 모션 캡처 동작을 쓰는 장면만 동작 자료를 내려받는다
  if (v2 && !registry.motions && data.actors.some((a) => a.clips.some((c) => isMotion(c.action)))) registry = { ...registry, motions: JSON.parse(new TextDecoder().decode(await loadAsset('env/motions.json'))) };
  const renderer = new THREE.WebGLRenderer({ canvas, antialias, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(width, height, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;

  const env = data.environment;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(env.background);
  // Blender 의 균일 환경광과 같은 값: 단색 환경맵(확산+반사)
  if (v2) scene.environment = softEnvironment(renderer, env.ambient);
  else {
    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color(env.ambient.color);
    scene.environment = new THREE.PMREMGenerator(renderer).fromScene(envScene).texture;
  }
  scene.environment = fastEnvironment(renderer, scene.environment);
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
  scene.add(sun);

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
    const key = a.master.split('@')[0].split('-').pop().toLowerCase();
    const gltf = await loader.parseAsync(await loadGlb(key), '');
    const byName = {};
    gltf.scene.traverse((o) => {
      // 재질이 여러 개인 메시는 Group 으로 들어오므로 이름은 상위 노드 기준
      if (o.name) byName[o.name] = o;
      if (o.isMesh) o.castShadow = o.receiveShadow = true;
      // 평평한 블록 얼굴에 조명판이 통째로 비쳐 하얗게 날아가지 않도록 최소 거칠기를 둔다(v2 전용)
      if (v2 && o.isMesh) for (const m of [o.material].flat()) m.roughness = Math.max(m.roughness, 0.46);
    });
    scene.add(gltf.scene);
    actors[a.id] = { byName, master: masters.characters[key] };
  }

  const camera = new THREE.PerspectiveCamera(35, width / height, 0.1, 200);
  let evaluator = createEvaluator(data, masters, registry);
  const stage = v2 ? await createEnvironment({ scene, data, registry, loadAsset, loader }) : null;

  function apply(fr) {
    for (const [id, st] of Object.entries(fr.actors)) {
      const { byName, master } = actors[id];
      for (const [name, t] of Object.entries(st.nodes)) {
        byName[name].position.set(...t.p);
        byName[name].quaternion.set(...t.q);
      }
      byName[Object.keys(st.nodes).find((n) => n.endsWith('_j_root'))].visible = !fr.camera.hide?.includes(id);
      for (const part of master.parts) {
        if (!part.morphs.length) continue;
        byName[part.name].traverse((o) => {
          if (o.morphTargetDictionary) for (const m of part.morphs) o.morphTargetInfluences[o.morphTargetDictionary[m]] = st.morph[m];
        });
      }
    }
    stage?.apply(fr);
    for (const [id, st] of v2 ? [] : Object.entries(fr.props)) {
      props[id].visible = st.visible;
      props[id].position.set(...st.p);
      props[id].quaternion.set(...st.q);
    }
    camera.position.set(...fr.camera.pos);
    camera.fov = fr.camera.fov;
    camera.updateProjectionMatrix();
    camera.lookAt(...fr.camera.target);
  }

  const renderFrame = (f) => {
    apply(evaluator.frame(f));
    renderer.render(scene, camera);
  };
  const gl = renderer.getContext();
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  return {
    get frames() { return evaluator.frames; },
    get fps() { return evaluator.fps; },
    renderFrame,
    /** 같은 캐릭터·배경·소품으로 동작·카메라만 바뀐 장면: 메시와 재질은 그대로 쓰고 계산만 새로 한다 */
    setScene(next) { evaluator = createEvaluator(next, masters, registry); },
    setSize(w, h) { renderer.setSize(w, h, false); },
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
      scene.environment?.dispose();
      sun.shadow.map?.dispose();
      renderer.dispose();
    },
    memory: () => ({ ...renderer.info.memory }),
    gpu: info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
    stats: () => ({ calls: renderer.info.render.calls, triangles: renderer.info.render.triangles }),
  };
}
