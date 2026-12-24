// Three.js 렌더러. 동작은 engine/motion.mjs 가 계산하고 여기서는 그리기만 한다.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createEvaluator } from '../engine/motion.mjs';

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
export async function createPlayer({ canvas, scene: data, masters, loadGlb, width, height }) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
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
  const pmrem = new THREE.PMREMGenerator(renderer);
  const envScene = new THREE.Scene();
  envScene.background = new THREE.Color(env.ambient.color);
  scene.environment = pmrem.fromScene(envScene).texture;
  scene.environmentIntensity = env.ambient.intensity;

  const sun = new THREE.DirectionalLight(new THREE.Color(env.sun.color), env.sun.intensity);
  const az = deg(env.sun.azimuth), el = deg(env.sun.elevation);
  sun.position.set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)).multiplyScalar(14);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -8, right: 8, top: 8, bottom: -8, near: 1, far: 40 });
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.02;
  sun.shadow.radius = 3;
  scene.add(sun);

  const ground = new THREE.Mesh(new THREE.PlaneGeometry(env.ground.size, env.ground.size), material(env.ground));
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  scene.add(ground);
  for (const item of env.static) scene.add(group(item.parts, item.pos));
  const props = {};
  for (const p of data.props ?? []) scene.add((props[p.id] = group(p.parts)));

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
    });
    scene.add(gltf.scene);
    actors[a.id] = { byName, master: masters.characters[key] };
  }

  const camera = new THREE.PerspectiveCamera(35, width / height, 0.1, 200);
  const evaluator = createEvaluator(data, masters);

  function apply(fr) {
    for (const [id, st] of Object.entries(fr.actors)) {
      const { byName, master } = actors[id];
      for (const [name, t] of Object.entries(st.nodes)) {
        byName[name].position.set(...t.p);
        byName[name].quaternion.set(...t.q);
      }
      for (const part of master.parts) {
        if (!part.morphs.length) continue;
        byName[part.name].traverse((o) => {
          if (o.morphTargetDictionary) for (const m of part.morphs) o.morphTargetInfluences[o.morphTargetDictionary[m]] = st.morph[m];
        });
      }
    }
    for (const [id, st] of Object.entries(fr.props)) {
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
    frames: evaluator.frames,
    fps: evaluator.fps,
    renderFrame,
    gpu: info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
    stats: () => ({ calls: renderer.info.render.calls, triangles: renderer.info.render.triangles }),
  };
}
