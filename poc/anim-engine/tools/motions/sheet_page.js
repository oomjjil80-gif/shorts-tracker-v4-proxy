// 한 줄 연속 장면: 같은 캐릭터를 시각마다 옆으로 세운다. 약간 비스듬한 각도(30도)로 몸의 앞뒤가 함께 보이게 한다
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { softEnvironment } from '../../../../lib/anim3d/three/env.js';
import { fastEnvironment } from '../../../../lib/anim3d/three/fastenv.js';
const r = new THREE.WebGLRenderer({ canvas: document.getElementById('c'), antialias: true, preserveDrawingBuffer: true });
r.outputColorSpace = THREE.SRGBColorSpace; r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFShadowMap;
const env = fastEnvironment(r, softEnvironment(r, { color: '#e2e8f6', intensity: 0.72 }));
const scene = new THREE.Scene(); scene.background = new THREE.Color('#e6ebf1'); scene.environment = env; scene.environmentIntensity = 0.82;
const sun = new THREE.DirectionalLight('#fffaf3', 1.75); sun.position.set(4, 11, 8); sun.castShadow = true; sun.shadow.mapSize.set(2048, 1024);
Object.assign(sun.shadow.camera, { left: -9, right: 9, top: 5, bottom: -5, near: 1, far: 40 }); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.02; scene.add(sun);
const g = new THREE.Mesh(new THREE.PlaneGeometry(80, 80), new THREE.MeshStandardMaterial({ color: '#dfe4ea', roughness: 0.95 })); g.rotation.x = -Math.PI / 2; g.receiveShadow = true; scene.add(g);
const pool = [];
window.shoot = async ({ glb, w, h, H, items }) => {
  r.setPixelRatio(1); r.setSize(w, h, false);
  for (let i = pool.length; i < items.length; i++) {
    const gltf = await new GLTFLoader().parseAsync(await fetch('/asset/' + glb).then((x) => x.arrayBuffer()), ''), by = {}, holder = new THREE.Group();
    gltf.scene.traverse((o) => { if (o.name) by[o.name] = o; if (o.isMesh) { o.castShadow = o.receiveShadow = true; o.frustumCulled = false; for (const m of [o.material].flat()) m.roughness = Math.max(m.roughness, 0.46); } });
    holder.add(gltf.scene); holder.rotation.y = -Math.PI / 6; scene.add(holder); pool.push({ by, holder });
  }
  items.forEach((it, i) => { const { by, holder } = pool[i]; holder.position.x = it.x; for (const [n, t] of Object.entries(it.nodes)) { by[n].position.set(...t.p); by[n].quaternion.set(...t.q); } });
  const half = (H * 1.32) / 2, c = new THREE.OrthographicCamera((-half * w) / h, (half * w) / h, half, -half, 0.1, 60); c.position.set(0, H * 0.5 + 3.2, 14); c.lookAt(0, H * 0.53, 0); r.render(scene, c);
  return r.domElement.toDataURL('image/jpeg', 0.9);
};
