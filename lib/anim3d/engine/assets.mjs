// Node 쪽 자산 위치 규칙. 1.0.0-rc1 은 assets/, 그 뒤 버전은 assets/masters-<버전>/ (기존 MASTER 를 덮어쓰지 않는다)
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { isMotion } from './mocap.mjs';
import { backgroundOf } from './world.mjs';

// 캐릭터·배경 자산은 공개 저장소에 없다. 운영에서는 ANIM3D_ASSETS_DIR(비공개 저장소에서 받은 폴더), 개발에서는 PoC 의 assets/.
const assetRoot = (dir) => resolve(dir) + '/';
export let ASSETS = process.env.ANIM3D_ASSETS_DIR
  ? assetRoot(process.env.ANIM3D_ASSETS_DIR)
  : fileURLToPath(new URL('../../../poc/anim-engine/assets/', import.meta.url));
export function setAssetsDir(dir) { ASSETS = assetRoot(dir); meshes.clear(); }
export const sha = (x) => createHash('sha256').update(x).digest('hex').slice(0, 16);

export function mastersDir(scene) {
  const versions = [...new Set(scene.actors.map((a) => a.master.split('@')[1]))];
  if (versions.length > 1) throw new Error(`한 씬에는 MASTER 버전 하나만: ${versions}`);
  return versions[0] === '1.0.0-rc1' || !versions[0] ? ASSETS : join(ASSETS, `masters-${versions[0]}`);
}

export function loadAssets(scene) {
  const dir = mastersDir(scene);
  const masters = JSON.parse(readFileSync(join(dir, 'masters.json')));
  // 이전 버전에서 바뀌지 않고 넘어온 캐릭터는 옛 버전 이름이 남아 있을 수 있다. 폴더가 버전별이므로 묶음의 버전으로 읽는다
  for (const m of Object.values(masters.characters ?? {})) if (masters.version && m.version !== masters.version) Object.assign(m, { carriedFrom: m.version, version: masters.version });
  const regFile = join(ASSETS, 'env/registry.json');
  const registry = existsSync(regFile) ? JSON.parse(readFileSync(regFile)) : null;
  // 모션 캡처 동작(비공개). 없으면 기존 동작만 쓴다
  const motionFile = join(ASSETS, 'env/motions.json');
  if (registry && existsSync(motionFile)) registry.motions = JSON.parse(readFileSync(motionFile));
  // 캐릭터별 동작 등급(PASS·WARNING·FAIL). 점검 도구(tools/motions/grade.mjs)가 만든다
  const qualityFile = join(ASSETS, 'env/motion_quality.json');
  if (registry?.motions && existsSync(qualityFile)) registry.motions.quality = JSON.parse(readFileSync(qualityFile)).grades;
  return { dir, masters, registry, triangles: (background) => backgroundTriangles(registry, background) };
}

const meshes = new Map();
/** 배경 GLB 의 삼각형(월드 좌표, 9개씩). 카메라가 울타리·벽 뒤에 놓이는지 확인할 때 쓴다. */
export function backgroundTriangles(registry, id) {
  const bg = id && registry?.backgrounds?.[id];
  if (!bg) return null;
  if (meshes.has(id)) return meshes.get(id);
  const data = readFileSync(join(ASSETS, bg.glb));
  const jsonLength = data.readUInt32LE(12);
  const gltf = JSON.parse(data.subarray(20, 20 + jsonLength));
  const bin = data.subarray(28 + jsonLength);
  const read = (index) => {
    const a = gltf.accessors[index], v = gltf.bufferViews[a.bufferView];
    const size = { SCALAR: 1, VEC3: 3 }[a.type];
    const [bytes, get] = { 5126: [4, 'readFloatLE'], 5125: [4, 'readUInt32LE'], 5123: [2, 'readUInt16LE'], 5121: [1, 'readUInt8'] }[a.componentType];
    const start = (v.byteOffset ?? 0) + (a.byteOffset ?? 0), stride = v.byteStride ?? size * bytes;
    return Array.from({ length: a.count }, (_, i) => Array.from({ length: size }, (_, k) => bin[get](start + i * stride + k * bytes)));
  };
  const out = [];
  const walk = (index, parent) => {
    const node = gltf.nodes[index];
    const local = node.matrix ? new Matrix4().fromArray(node.matrix) : new Matrix4().compose(new Vector3(...(node.translation ?? [0, 0, 0])), new Quaternion(...(node.rotation ?? [0, 0, 0, 1])), new Vector3(...(node.scale ?? [1, 1, 1])));
    const world = parent.clone().multiply(local);
    for (const prim of node.mesh !== undefined ? gltf.meshes[node.mesh].primitives : []) {
      const points = read(prim.attributes.POSITION).map((p) => new Vector3(...p).applyMatrix4(world).toArray());
      const order = prim.indices !== undefined ? read(prim.indices).map((x) => x[0]) : points.map((_, i) => i);
      for (let i = 0; i + 2 < order.length; i += 3) {
        const t = [...points[order[i]], ...points[order[i + 1]], ...points[order[i + 2]]];
        if (Math.max(t[1], t[4], t[7]) > 0.15) out.push(t); // 바닥은 가릴 수 없다
      }
    }
    for (const c of node.children ?? []) walk(c, world);
  };
  for (const root of gltf.scenes[gltf.scene ?? 0].nodes) walk(root, new Matrix4());
  meshes.set(id, out);
  return out;
}

/** 프레임 밖의 렌더 입력(환경·소품 형상·GLB)이 바뀌면 전체 프레임이 무효가 되는 키 */
export function staticKey(scene, { dir, masters, registry }) {
  const files = Object.values(masters.characters).map((m) => join(dir, m.glb));
  const extra = [];
  if ((scene.meta.motion ?? 1) >= 2) {
    const bg = scene.background ? registry.backgrounds[scene.background] : null;
    const ids = [...(bg?.placements ?? []), ...(scene.props ?? [])].map((p) => p.asset).filter(Boolean);
    for (const k of [...new Set(ids)].sort()) files.push(join(ASSETS, registry.props[k].glb));
    if (bg) files.push(join(ASSETS, bg.glb));
    if (scene.world) { // 이어진 배경·앞벽·문과 시간·날씨·색까지
      const all = backgroundOf(scene, registry);
      for (const path of all.zones.flatMap((z) => [...z.glbs, ...(z.rich?.plain ?? [])])) files.push(join(ASSETS, path));
      for (const k of [...new Set(all.placements.map((p) => p.asset))].sort()) files.push(join(ASSETS, registry.props[k].glb));
      extra.push(scene.world, all.zones, all.placements, (scene.props ?? []).map((p) => p.paint ?? null));
    }
    const used = [...new Set(scene.actors.flatMap((a) => a.clips.map((c) => c.action)).filter(isMotion))].sort();
    if (used.length) extra.push(used.map((id) => registry.motions?.clips?.[id] ?? null));
    extra.push(scene.background ?? null, bg && [bg.sky, bg.ambient, bg.sun, bg.walls]);
  }
  return sha(JSON.stringify([scene.environment, (scene.props ?? []).map((p) => p.parts), files.map((f) => sha(readFileSync(f))), ...extra]));
}
