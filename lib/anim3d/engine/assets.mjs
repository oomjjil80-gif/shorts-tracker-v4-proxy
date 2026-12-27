// Node 쪽 자산 위치 규칙. 1.0.0-rc1 은 assets/, 그 뒤 버전은 assets/masters-<버전>/ (기존 MASTER 를 덮어쓰지 않는다)
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isAbsolute, join, resolve } from 'node:path';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { isMotion } from './mocap.mjs';
import { backgroundOf } from './world.mjs';
import { CHAR_KEY, CHARACTERS } from './characters.mjs';
import { BUILTIN, builtinFile } from './builtin.mjs';
import { checkUniverse, GLOBLOANI, HOME, isBuiltIn, pickAssets } from './registry.mjs';

// 캐릭터·배경 자산은 공개 저장소에 없다. 운영에서는 ANIM3D_ASSETS_DIR(비공개 저장소에서 받은 폴더), 개발에서는 PoC 의 assets/.
const assetRoot = (dir) => resolve(dir) + '/';
export let ASSETS = process.env.ANIM3D_ASSETS_DIR
  ? assetRoot(process.env.ANIM3D_ASSETS_DIR)
  : fileURLToPath(new URL('../../../poc/anim-engine/assets/', import.meta.url));
export function setAssetsDir(dir) { ASSETS = assetRoot(dir); meshes.clear(); }
/** 자산 폴더의 파일(또는 코드로 만드는 기본 소품)의 내용 */
export const readAsset = (path) => builtinFile(path) ?? readFileSync(isAbsolute(path) ? path : join(ASSETS, path));
export const sha = (x) => createHash('sha256').update(x).digest('hex').slice(0, 16);

export function mastersDir(scene) {
  const versions = [...new Set(scene.actors.map((a) => a.master.split('@')[1]))];
  if (versions.length > 1) throw new Error(`한 씬에는 MASTER 버전 하나만: ${versions}`);
  return versions[0] === '1.0.0-rc1' || !versions[0] ? ASSETS : join(ASSETS, `masters-${versions[0]}`);
}

export function loadAssets(scene) {
  if (scene.universe && scene.universe !== HOME) return loadUniverse(scene.universe, scene.actors?.map((a) => CHAR_KEY[a.master.split('@')[0]] ?? a.master.split('@')[0]));
  const dir = mastersDir(scene);
  const masters = JSON.parse(readFileSync(join(dir, 'masters.json')));
  // 이전 버전에서 바뀌지 않고 넘어온 캐릭터는 옛 버전 이름이 남아 있을 수 있다. 폴더가 버전별이므로 묶음의 버전으로 읽는다
  for (const m of Object.values(masters.characters ?? {})) if (masters.version && m.version !== masters.version) Object.assign(m, { carriedFrom: m.version, version: masters.version });
  const registry = sharedRegistry();
  return { dir, masters, registry, triangles: (background) => backgroundTriangles(registry, background) };
}

/** 모든 세계관이 함께 쓰는 배경·소품·동작 목록 */
function sharedRegistry() {
  const regFile = join(ASSETS, 'env/registry.json');
  const registry = existsSync(regFile) ? JSON.parse(readFileSync(regFile)) : null;
  if (registry) registry.props = { ...registry.props, ...BUILTIN };
  // 모션 캡처 동작(비공개). 없으면 기존 동작만 쓴다
  const motionFile = join(ASSETS, 'env/motions.json');
  if (registry && existsSync(motionFile)) registry.motions = JSON.parse(readFileSync(motionFile));
  // 캐릭터별 동작 등급(PASS·WARNING·FAIL). 점검 도구(tools/motions/grade.mjs)가 만든다
  const qualityFile = join(ASSETS, 'env/motion_quality.json');
  if (registry?.motions && existsSync(qualityFile)) registry.motions.quality = JSON.parse(readFileSync(qualityFile)).grades;
  return registry;
}

// ── 등록한 세계관(engine/registry.mjs) ──────────────────────────────────────
//   universes/index.json              {"universes": {"<id>": "<지금 쓰는 버전>"}}
//   universes/<id>/<버전>.json        세계관 자료
//   characters/<key>/<버전>/          character.json {pack, master, grades} + master.glb
const json = (file) => JSON.parse(readFileSync(file, 'utf8'));
const NAME = /^[a-z][a-z0-9_]*$/, VERSION = /^\d+\.\d+\.\d+(-[\w.]+)?$/;
/** 등록된 세계관 목록 {id: 버전}. GlobloAni 는 언제나 있다 */
export function universes() { const f = join(ASSETS, 'universes/index.json'); return { [HOME]: GLOBLOANI.version, ...(existsSync(f) ? json(f).universes : {}) }; }
/** 이름(id 또는 id@버전) → 세계관 자료 */
export function readUniverse(ref) {
  const [id, version = universes()[id]] = String(ref).split('@');
  if (id === HOME) return GLOBLOANI;
  if (!NAME.test(id) || !VERSION.test(version ?? '')) throw new Error(`없는 세계관: ${ref} (있는 것: ${Object.keys(universes()).join(', ')})`);
  const file = join(ASSETS, 'universes', id, `${version}.json`); if (!existsSync(file)) throw new Error(`없는 세계관: ${ref}`);
  return checkUniverse(json(file));
}
/** 등록한 캐릭터 한 명의 자료 */
export function readCharacter(ref) {
  const [key, version] = String(ref).split('@'); if (!NAME.test(key) || !VERSION.test(version ?? '')) throw new Error(`캐릭터는 key@버전 으로 적습니다: ${ref}`);
  const file = join(ASSETS, 'characters', key, version, 'character.json'); if (!existsSync(file)) throw new Error(`등록되지 않은 캐릭터: ${ref}`);
  return json(file);
}
/**
 * 세계관 하나의 자산: 그 세계관에 적힌 캐릭터·배경·소품만 보인다. 다른 세계관의 것은 목록에 없으므로 이야기·연출·화면 어디에서도 쓸 수 없다.
 * GLB·질감은 복사하지 않고 공통 폴더의 파일을 가리킨다. only(캐릭터 key 또는 번호)를 주면 그 캐릭터만 싣는다(장면에 없는 캐릭터가 바뀌어도 이 장면의 결과 파일 이름은 그대로다).
 */
export function loadUniverse(ref, only = null) {
  const u = readUniverse(ref), characters = {}, packs = [], grades = {}, shared = new Map();
  for (const ref2 of u.characters) {
    const [key, version] = ref2.split('@'); if (isBuiltIn(key)) {
      if (only && !only.includes(key)) continue; // 기존 캐릭터를 불러 쓰는 세계관
      if (!shared.has(version)) shared.set(version, json(join(ASSETS, `masters-${version}`, 'masters.json')).characters);
      const m = shared.get(version)[key]; if (!m) throw new Error(`${u.id}: 없는 캐릭터 ${ref2}`);
      characters[key] = { ...m, version, glb: `masters-${version}/${m.glb}` };
    } else { const c = readCharacter(ref2); if (only && !only.includes(key) && !only.includes(c.pack.id)) continue; characters[key] = { ...c.master, glb: `characters/${key}/${version}/${c.master.glb}` }; packs.push(c.pack); if (c.grades) grades[`${key}@${version}`] = c.grades; }
  }
  if (Object.keys(characters).some(isBuiltIn)) for (const m of Object.values(characters)) m.size ??= CHARACTERS[Object.keys(characters).find((k) => characters[k] === m)].body === 'quad' ? 1 : m.height / 2; // NOOB(2.0m) 기준 크기
  const all = sharedRegistry(), registry = { ...all, backgrounds: pickAssets(all.backgrounds, u.backgrounds.use ?? u.backgrounds, u.backgrounds.own), props: null };
  const placed = new Set(); (function names(x) { if (typeof x === 'string') { if (all.props[x]) placed.add(x); } else if (x && typeof x === 'object') Object.values(x).forEach(names); })(registry.backgrounds); // 배경 자료가 가리키는 물건(가구·문)
  const picked = pickAssets(all.props, u.props.use ?? u.props, u.props.own);
  registry.props = { ...picked, ...Object.fromEntries([...placed].filter((k) => !picked[k]).map((k) => [k, all.props[k]])) }; // 배경에 놓인 가구는 함께 온다
  if (registry.motions) registry.motions = { ...registry.motions, quality: { ...registry.motions.quality, ...grades } };
  registry.words = u.vocabulary ?? {};
  const { characters: _c, backgrounds: _b, props: _p, vocabulary: _v, ...traits } = u;
  return { dir: ASSETS, masters: { schema: 'globloani.masters/1', characters, packs: { characters: packs, universe: traits } }, registry, universe: u, triangles: (background) => backgroundTriangles(registry, background) };
}
/** 등록한 캐릭터 한 명만 있는 자산(동작 점검용) */
export function loadCharacter(ref) {
  const c = readCharacter(ref), key = c.pack.key, registry = sharedRegistry();
  return { dir: ASSETS, masters: { characters: { [key]: { ...c.master, glb: `characters/${key}/${c.master.version}/${c.master.glb}` } }, packs: { characters: [c.pack], universe: null } }, registry };
}
/** 등록된 캐릭터(버전별) 목록 */
export function registered() {
  const root = join(ASSETS, 'characters'); if (!existsSync(root)) return [];
  return readdirSync(root).filter((k) => NAME.test(k)).flatMap((k) => readdirSync(join(root, k)).filter((v) => VERSION.test(v) && existsSync(join(root, k, v, 'character.json'))).map((v) => `${k}@${v}`));
}

const meshes = new Map();
/** 배경 GLB 의 삼각형(월드 좌표, 9개씩). 카메라가 울타리·벽 뒤에 놓이는지 확인할 때 쓴다. */
export function backgroundTriangles(registry, id) {
  const bg = id && registry?.backgrounds?.[id];
  if (!bg) return null;
  if (meshes.has(bg.glb)) return meshes.get(bg.glb);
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
  meshes.set(bg.glb, out);
  return out;
}

/** 프레임 밖의 렌더 입력(환경·소품 형상·GLB)이 바뀌면 전체 프레임이 무효가 되는 키 */
export function staticKey(scene, { dir, masters, registry }) {
  const files = Object.values(masters.characters).map((m) => join(dir, m.glb));
  const extra = [];
  if ((scene.meta.motion ?? 1) >= 2) {
    const bg = scene.background ? registry.backgrounds[scene.background] : null;
    const ids = [...(bg?.placements ?? []), ...(scene.props ?? [])].map((p) => p.asset).filter(Boolean);
    for (const k of [...new Set(ids)].sort()) files.push(registry.props[k].glb);
    if (bg) files.push(join(ASSETS, bg.glb));
    if (scene.world) { // 이어진 배경·앞벽·문과 시간·날씨·색까지
      const all = backgroundOf(scene, registry);
      for (const path of all.zones.flatMap((z) => [...z.glbs, ...(z.rich?.plain ?? [])])) files.push(join(ASSETS, path));
      for (const k of [...new Set(all.placements.map((p) => p.asset))].sort()) files.push(registry.props[k].glb);
      extra.push(scene.world, all.zones, all.placements, (scene.props ?? []).map((p) => p.paint ?? null));
    }
    const used = [...new Set(scene.actors.flatMap((a) => a.clips.map((c) => c.action)).filter(isMotion))].sort();
    if (used.length) extra.push(used.map((id) => registry.motions?.clips?.[id] ?? null));
    extra.push(scene.background ?? null, bg && [bg.sky, bg.ambient, bg.sun, bg.walls]);
  }
  return sha(JSON.stringify([scene.environment, (scene.props ?? []).map((p) => p.parts), files.map((f) => sha(readAsset(f))), ...extra]));
}
