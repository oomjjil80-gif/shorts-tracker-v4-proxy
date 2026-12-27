// 새 캐릭터 등록: 원본 GLB + 신청서(JSON) → 엔진이 읽는 MASTER(master.glb + character.json). 엔진 소스는 고치지 않는다.
//   ① 원본의 관절 이름을 엔진 관절에 잇고(이름을 보고 찾거나 신청서의 rig.map) ② 키·방향·선 자세(팔을 내린 자세)를 맞추고 ③ 없는 관절은 보이지 않는 관절로 채우고
//   ④ 표정이 모자라면 눈·입 모양에서 만들고 ⑤ 접촉 자리와 회전 범위를 적는다. 원본 파일은 읽기만 한다.
import { Matrix3, Matrix4, Quaternion, Vector3 } from 'three';
import { EXPRESSION_LIST } from './engine/emotion.mjs';
import { BODIES, CHARACTER_SCHEMA, checkPack } from './engine/registry.mjs';
import { readGlb, readPng, writer } from './glb.mjs';

const V = (x, y, z) => new Vector3(x, y, z), clamp = (x, a, b) => Math.min(b, Math.max(a, x)), ease = (t) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); }, r5 = (x) => Math.round(x * 1e5) / 1e5;
const FACES = EXPRESSION_LIST.map(([id]) => id).filter((id) => id !== 'default');

// ── 관절 이름 찾기 ── 흔히 쓰는 뼈대(Mixamo·VRM·Rigify·Unity·Blender)의 이름을 엔진 관절로. 앞에 적은 것을 먼저 고른다
const side = (s) => (s === 'L' ? '(?:left|l)' : '(?:right|r)');
const either = (s, list) => list.flatMap((n) => [`^${side(s)}${n}$`, `^${n}${side(s)}$`]);
const NAMES = {
  human: {
    body: ['^hips?$', '^pelvis$', '^jbipchips$', '^waist$'], torso: ['^spine$', '^spine0*1?$', '^jbipcspine$', '^chest$', '^torso$', '^upperbody$'], head: ['^neck0*1?$', '^jbipcneck$', '^head$', '^jbipchead$'],
    ...Object.fromEntries(['L', 'R'].flatMap((s) => [[`shoulder_${s}`, either(s, ['arm', 'upperarm', 'uparm', 'upperarm001', 'shoulder'])], [`elbow_${s}`, either(s, ['forearm', 'lowerarm', 'elbow'])], [`wrist_${s}`, either(s, ['hand', 'wrist'])], [`hip_${s}`, either(s, ['upleg', 'thigh', 'upperleg', 'hip'])], [`knee_${s}`, either(s, ['leg', 'shin', 'calf', 'lowerleg', 'knee'])], [`foot_${s}`, either(s, ['foot', 'ankle'])]])),
  },
  quad: {
    body: ['^hips?$', '^pelvis$', '^body$', '^spine$', '^spine0*1$', '^torso$'], head: ['^neck0*1?$', '^head$'], tail: ['^tail0*1?$', '^tailbase$', '^tail$'],
    ...Object.fromEntries(['L', 'R'].flatMap((s) => [[`ear_${s}`, either(s, ['ear', 'ear0*1'])], [`leg_F${s}`, either(s, ['frontleg', 'legfront', 'foreleg', 'frontupleg', 'arm', 'upperarm', 'frontthigh', 'shoulder']).concat([`^front${side(s)}(?:leg)?$`, `^f${s.toLowerCase()}(?:leg)?$`])], [`leg_B${s}`, either(s, ['backleg', 'legback', 'hindleg', 'backupleg', 'rearleg', 'upleg', 'thigh', 'backthigh', 'hindthigh']).concat([`^(?:back|hind|rear)${side(s)}(?:leg)?$`, `^b${s.toLowerCase()}(?:leg)?$`])]])),
  },
};
NAMES.robot = NAMES.human;
const flat = (name) => name.toLowerCase().replace(/^.*[:|]/, '').replace(/^(mixamorig\d*[\s_.-]*|(bip0*1|def|org|armature|character|rig)[\s_.-]+)/, '').replace(/[^a-z0-9]/g, '');
const PARENT = { torso: 'body', head: 'torso', shoulder: 'torso', elbow: 'shoulder', wrist: 'elbow', hip: 'body', knee: 'hip', foot: 'knee', ear: 'head', leg: 'body', tail: 'body', body: 'root' };
const parentOf = (short, body) => { if (short === 'root') return null; const [n, s] = short.split('_'), p = body === 'quad' && n === 'head' ? 'body' : PARENT[n]; return ['shoulder', 'elbow', 'hip', 'knee'].includes(p) ? `${p}_${s}` : p; };
const PART = { body: 'pelvis', shoulder: 'upperarm', elbow: 'forearm', wrist: 'hand', hip: 'thigh', knee: 'shin' };
const partName = (short, body) => { const [n, s] = short.split('_'); return `${body === 'quad' ? n : PART[n] ?? n}${s ? `_${s}` : ''}`; };

// ── 표정 만들기 ── 표정이 없는 모델도 눈·입 모양만 있으면 14가지를 만든다. 값은 눈·입의 크기에 대한 비율이라 비율이 다른 얼굴에도 맞는다
// 눈: h 높이, w 너비, tilt 안쪽이 내려가는 각도(도), arc 웃는 눈처럼 휘기 / 입: curve 입꼬리, open 벌림, w 너비 / 눈썹: up 올림, tilt
const FORM = {
  smile: { eye: { h: 0.86 }, mouth: { curve: 0.42, w: 1.12 }, brow: { up: 0.1 } }, happy: { eye: { h: 0.4, arc: 0.55 }, mouth: { curve: 0.5, open: 2.6, w: 1.2 }, brow: { up: 0.25 } }, surprise: { eye: { h: 1.2, w: 1.1 }, mouth: { curve: 0, open: 4, w: 0.55 }, brow: { up: 0.6 } },
  flustered: { eye: { h: 0.85, tilt: -8 }, mouth: { curve: -0.12, open: 1.4, w: 0.8 }, brow: { up: 0.25, tilt: -12 } }, sad: { eye: { h: 0.78, tilt: -12 }, mouth: { curve: -0.45, w: 0.9 }, brow: { up: 0.1, tilt: -18 } }, cry: { eye: { h: 0.42, tilt: -12, arc: -0.25 }, mouth: { curve: -0.5, open: 2.6 }, brow: { up: 0.15, tilt: -22 } },
  angry: { eye: { h: 0.72, tilt: 16 }, mouth: { curve: -0.42, w: 0.92 }, brow: { up: -0.3, tilt: 20 } }, sulky: { eye: { h: 0.62, tilt: 9 }, mouth: { curve: -0.4, w: 0.62 }, brow: { up: -0.2, tilt: 10 } }, suspicious: { eye: { h: 0.46, tilt: 4 }, mouth: { curve: -0.1, w: 0.72 }, brow: { up: -0.25, tilt: 8 } },
  scared: { eye: { h: 1.14, tilt: -6 }, mouth: { curve: -0.3, open: 2.2, w: 0.75 }, brow: { up: 0.45, tilt: -16 } }, tired: { eye: { h: 0.4, tilt: -5 }, mouth: { curve: -0.12, w: 0.8 }, brow: { up: -0.1, tilt: -8 } }, disappointed: { eye: { h: 0.58, tilt: -9 }, mouth: { curve: -0.36, w: 0.82 }, brow: { up: -0.05, tilt: -14 } },
  playful: { eye: { h: 0.92 }, mouth: { curve: 0.55, open: 1.5, w: 1.05 }, brow: { up: 0.3, tilt: 5 } }, satisfied: { eye: { h: 0.34, arc: 0.45 }, mouth: { curve: 0.4 }, brow: { up: 0.15 } },
};
const spanOf = (p, ids) => { const lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]; for (const i of ids) for (let c = 0; c < 3; c++) { lo[c] = Math.min(lo[c], p[i * 3 + c]); hi[c] = Math.max(hi[c], p[i * 3 + c]); } return { lo, hi, mid: lo.map((v, c) => (v + hi[c]) / 2), half: lo.map((v, c) => Math.max(1e-5, (hi[c] - v) / 2)) }; };
function morphFor(kind, form, p) {
  const n = p.length / 3, out = new Float32Array(p.length), sets = kind === 'mouth' ? [[...Array(n).keys()]] : [0, 1].map((k) => [...Array(n).keys()].filter((i) => (p[i * 3] >= 0 ? 0 : 1) === k)).filter((x) => x.length);
  for (const ids of sets) {
    const b = spanOf(p, ids), s = b.mid[0] >= 0 ? 1 : -1;
    for (const i of ids) {
      const x = p[i * 3] - b.mid[0], y = p[i * 3 + 1] - b.mid[1], u = x / b.half[0]; let nx = x, ny = y;
      if (kind === 'eyes') { const f = form.eye ?? {}; nx = x * (f.w ?? 1); ny = y * (f.h ?? 1) + (f.arc ?? 0) * b.half[1] * (0.5 - u * u); const a = ((f.tilt ?? 0) * Math.PI) / 180 * s, c = Math.cos(a), d = Math.sin(a); [nx, ny] = [nx * c - ny * d, nx * d + ny * c]; }
      else if (kind === 'mouth') { const f = form.mouth ?? {}; nx = x * (f.w ?? 1); ny = y * (f.open ?? 1) + (f.curve ?? 0) * b.half[0] * (u * u - 0.35); }
      else { const f = form.brow ?? {}, a = ((f.tilt ?? 0) * Math.PI) / 180 * s; nx = x * Math.cos(a) - y * Math.sin(a); ny = x * Math.sin(a) + y * Math.cos(a) + (f.up ?? 0) * b.half[0] * 0.6; }
      out[i * 3] = nx - x; out[i * 3 + 1] = ny - y;
    }
  }
  return out;
}

/** 캐릭터의 부위 점: 모든 방향에서 가장 바깥에 있는 점만 남긴다(접지·충돌·화면 크기 계산용) */
const DIRS = Array.from({ length: 160 }, (_, i) => { const y = 1 - (2 * (i + 0.5)) / 160, r = Math.sqrt(1 - y * y), a = Math.PI * (3 - Math.sqrt(5)) * i; return [r * Math.cos(a), y, r * Math.sin(a)]; });
function support(points) { const pick = new Set(); for (const d of DIRS) { let b = -1, m = -Infinity; for (let i = 0; i < points.length; i++) { const p = points[i], v = p[0] * d[0] + p[1] * d[1] + p[2] * d[2]; if (v > m) { m = v; b = i; } } pick.add(b); } return [...pick].sort((a, b) => a - b).map((i) => points[i].map(r5)); }
const sizeOf = (points) => [0, 1, 2].map((c) => Math.round((Math.max(...points.map((p) => p[c])) - Math.min(...points.map((p) => p[c]))) * 1e4) / 1e4);
const toLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4), lin = (h) => [1, 3, 5].map((i) => toLinear(parseInt(h.slice(i, i + 2), 16) / 255));

// ── 얼굴 조각 ── 눈·입이 몸과 한 메시로 붙은 모델(색 지도 한 장을 쓰는 저폴리 묶음에 흔하다)은 서로 떨어진 조각으로 나눠 신청서의 face.pick 이 가리키는 조각을 떼어 낸다
/** 메시 하나를 서로 닿지 않은 조각들로: [{ids(면 번호), mid, size}] */
function islands(m) {
  let ext = 0; for (const x of m.pos) ext = Math.max(ext, Math.abs(x)); const step = ext * 1e-4 || 1, at = new Map(), root = [], find = (a) => { while (root[a] !== a) a = root[a] = root[root[a]]; return a; };
  const weld = Array.from({ length: m.pos.length / 3 }, (_, i) => { const k = [0, 1, 2].map((c) => Math.round(m.pos[i * 3 + c] / step)).join(); if (!at.has(k)) { at.set(k, root.length); root.push(root.length); } return at.get(k); });
  for (let i = 0; i < m.index.length; i += 3) for (const k of [1, 2]) root[find(weld[m.index[i + k]])] = find(weld[m.index[i]]);
  const out = new Map(); for (let i = 0; i < m.index.length; i += 3) { const r = find(weld[m.index[i]]); if (!out.has(r)) out.set(r, []); out.get(r).push(i); }
  return [...out.values()].map((ids) => { const b = spanOf(m.pos, ids.flatMap((i) => [m.index[i], m.index[i + 1], m.index[i + 2]])); return { ids, mid: b.mid.map(r5), size: b.half.map((x) => r5(x * 2)) }; });
}
const COUNT = { VEC2: 2, VEC3: 3, VEC4: 4 }, cut = (list, size, map) => { const o = new list.constructor(map.length * size); map.forEach((from, to) => { for (let c = 0; c < size; c++) o[to * size + c] = list[from * size + c]; }); return o; };
/** 메시에서 적힌 삼각형(점 번호 셋씩)만 남긴 메시 */
function part(m, list) { const at = new Map(), map = [], index = Uint32Array.from(list, (i) => { if (!at.has(i)) { at.set(i, map.length); map.push(i); } return at.get(i); }); return { ...m, pos: cut(m.pos, 3, map), nor: cut(m.nor, 3, map), W: map.map((i) => m.W[i]), index, targets: m.targets.map((t) => cut(t, 3, map)), uv: m.uv && { data: cut(m.uv.data, 2, map), type: m.uv.type }, color: m.color && { data: cut(m.color.data, COUNT[m.color.type], map), type: m.color.type } }; }
/** 입이 없는 모델에 붙이는 얇은 입. 얼굴 겉면(가장 앞)을 따라 놓는다. at·w·h 는 원본 좌표 */
function drawMouth(meshes, { at: [cx, cy], w, h = w * 0.12, curve = 0.12, color = '#7a3b34' }) {
  const front = (x, y) => { let z = -Infinity; for (const m of meshes) for (let i = 0; i < m.index.length; i += 3) { const [a, b, c] = [0, 1, 2].map((k) => m.index[i + k] * 3), p = m.pos, d = (p[b] - p[a]) * (p[c + 1] - p[a + 1]) - (p[c] - p[a]) * (p[b + 1] - p[a + 1]); if (Math.abs(d) < 1e-12) continue; const u = ((x - p[a]) * (p[c + 1] - p[a + 1]) - (p[c] - p[a]) * (y - p[a + 1])) / d, v = ((p[b] - p[a]) * (y - p[a + 1]) - (x - p[a]) * (p[b + 1] - p[a + 1])) / d; if (u >= -1e-6 && v >= -1e-6 && u + v <= 1 + 1e-6) z = Math.max(z, p[a + 2] + u * (p[b + 2] - p[a + 2]) + v * (p[c + 2] - p[a + 2])); } return z; };
  const N = 16, pos = [], index = []; for (let k = 0; k <= N; k++) { const u = (k / N) * 2 - 1, r = (h / 2) * Math.sqrt(Math.max(0, 1 - u * u * 0.96)), y = cy + curve * w * (u * u - 0.35), z = Math.max(...[-0.12, 0, 0.12].map((d) => front(cx + (u * w) / 2, cy + d * w))); if (!Number.isFinite(z)) throw new Error('face.draw.mouth.at: 얼굴 앞면에 닿지 않는 자리입니다'); for (const s of [-1, 0, 1]) pos.push(cx + (u * w) / 2, y + s * r, z + w * 0.03); if (k) { const b = k * 3, a = b - 3; for (const q of [0, 1]) index.push(a + q, b + q, b + q + 1, a + q, b + q + 1, a + q + 1); } }
  const n = pos.length / 3, tint = Float32Array.from({ length: n * 3 }, (_, i) => lin(color)[i % 3]);
  return { name: 'mouth', label: 'mouth', kind: 'mouth', pos: Float64Array.from(pos), nor: Float64Array.from({ length: n * 3 }, (_, i) => (i % 3 === 2 ? 1 : 0)), W: Array.from({ length: n }, () => ({ head: 1 })), index: Uint32Array.from(index), material: undefined, uv: null, color: null, targets: [], targetNames: [], tint };
}

/**
 * @param {Buffer} data 원본 GLB  @param {object} form 신청서(캐릭터 자료 + rig.map·face)
 * @param {(uri: string) => Buffer} [file] GLB 바깥에 있는 그림을 읽는 함수
 * @returns {{pack, master, glb: Buffer, report}}  form.inspect 가 참이면 {pieces}: 신청서의 face.pick 에 적을 조각 목록
 */
export function buildCharacter(data, form, file = null) {
  const src = readGlb(data), { rig, face = {} } = form, body = rig?.body, B = BODIES[body]; if (!B) throw new Error(`rig.body: ${Object.keys(BODIES).join('·')} 가운데 하나`);
  const prefix = form.key.toUpperCase(), notes = [], byName = (name) => src.nodes.find((x) => x.name === name);
  // ① 관절 잇기
  const at = {}, taken = new Set(), bare = !src.nodes.some((x) => x.mesh === undefined && B.need.some((n) => (NAMES[body][n] ?? []).some((re) => new RegExp(re).test(flat(x.name))))); // 뼈대가 따로 없으면 모양이 달린 부품이 곧 관절이다
  for (const short of B.joints.slice(1)) {
    const asked = rig.map?.[short]; if (asked === null) continue;
    let node = asked ? byName(asked) : null; if (asked && !node) throw new Error(`rig.map.${short}: 원본에 없는 관절 ${asked}`);
    const find = (ok) => { for (const re of NAMES[body][short] ?? []) { const x = src.nodes.find((q) => ok(q) && !taken.has(q.i) && new RegExp(re).test(flat(q.name))); if (x) return x; } return null; };
    if (!asked) node = find((x) => x.mesh === undefined) ?? (bare ? find((x) => x.mesh !== undefined && x.skin === undefined) : null);
    if (node) { at[short] = node; taken.add(node.i); }
  }
  const lack = B.need.filter((s) => !at[s]); if (lack.length) throw new Error(`찾지 못한 관절: ${lack.join(', ')} — 신청서의 rig.map 에 원본 관절 이름을 적으세요. 원본의 이름: ${src.nodes.filter((x) => x.skin === undefined).map((x) => x.name).slice(0, 80).join(', ')}`);
  const place = (n) => new Vector3().setFromMatrixPosition(n.world), P = Object.fromEntries(Object.entries(at).map(([s, n]) => [s, rig.at?.[s] ? V(...rig.at[s]) : place(n)]));
  // 방향: 엔진은 앞이 +Z, 왼쪽이 +X
  const pair = body === 'quad' ? ['leg_FL', 'leg_FR'] : ['hip_L', 'hip_R'], across = P[pair[0]].clone().sub(P[pair[1]]).setY(0).normalize(), yaw = rig.front !== undefined ? -rig.front * Math.PI / 180 : Math.atan2(across.z, across.x);
  const spin = new Quaternion().setFromAxisAngle(V(0, 1, 0), yaw);
  // ② 정점을 선 자세의 원본 좌표로 모은다
  const owner = new Map(Object.entries(at).map(([s, n]) => [n.i, s])), chain = (i) => { for (let n = src.all[i]; n; n = n.parent === null ? null : src.all[n.parent]) if (owner.has(n.i)) return owner.get(n.i); return 'body'; };
  const faceKinds = ['eyes', 'mouth', 'brows', 'teeth', 'tongue', 'tears'], faceOf = (name) => faceKinds.find((k) => face[k] && [face[k]].flat().some((re) => new RegExp(re, 'i').test(name)));
  const shift = (uv, t) => { if (uv && t) { const [ox, oy] = t.offset ?? [0, 0], [sx, sy] = t.scale ?? [1, 1], c = Math.cos(t.rotation ?? 0), d = Math.sin(t.rotation ?? 0); for (let i = 0; i < uv.data.length; i += 2) { const x = uv.data[i] * sx, y = uv.data[i + 1] * sy; uv.data[i] = x * c + y * d + ox; uv.data[i + 1] = y * c - x * d + oy; } } return uv; };
  const imageOf = (i) => { const im = src.json.images[src.json.textures[i].source]; if (im.bufferView !== undefined) return { data: src.view(im.bufferView), type: im.mimeType }; if (!file || /^data:/.test(im.uri ?? '')) throw new Error('그림이 GLB 안이나 같은 폴더의 파일로 있어야 합니다'); return { data: file(decodeURIComponent(im.uri)), type: /\.jpe?g$/i.test(im.uri) ? 'image/jpeg' : 'image/png' }; };
  let meshes = []; const skip = [form.hide ?? []].flat().map((re) => new RegExp(re, 'i'));
  for (const node of src.nodes.filter((x) => x.mesh !== undefined)) {
    const mesh = src.json.meshes[node.mesh], skin = node.skin !== undefined ? src.json.skins[node.skin] : null, label = `${node.name} ${mesh.name ?? ''}`; if (skip.some((re) => re.test(label))) continue;
    const ibm = skin && (skin.inverseBindMatrices !== undefined ? src.read(skin.inverseBindMatrices) : null), bones = skin?.joints.map((j, k) => ({ short: chain(j), m: src.all[j].world.clone().multiply(ibm ? new Matrix4().fromArray(ibm, k * 16) : new Matrix4()) }));
    mesh.primitives.forEach((prim, pi) => {
      if ((prim.mode ?? 4) !== 4) return;
      const p = src.read(prim.attributes.POSITION), nrm = prim.attributes.NORMAL !== undefined ? src.read(prim.attributes.NORMAL) : null, count = p.length / 3, pos = new Float64Array(p.length), nor = new Float64Array(p.length), W = Array.from({ length: count }, () => null);
      const ji = skin ? src.read(prim.attributes.JOINTS_0) : null, wi = skin ? src.read(prim.attributes.WEIGHTS_0) : null, own = skin ? null : chain(node.i), v = V(0, 0, 0), t = V(0, 0, 0), s = V(0, 0, 0), M = new Matrix4(), turnOf = new Map(), normalOf = (m, k) => { if (!turnOf.has(k)) turnOf.set(k, new Matrix3().getNormalMatrix(m)); return turnOf.get(k); };
      const targets = (prim.targets ?? []).map((x) => src.read(x.POSITION)), moved = targets.map(() => new Float64Array(p.length));
      for (let i = 0; i < count; i++) {
        const put = (from, out, dir) => { v.fromArray(from, i * 3); if (!skin) { if (dir) v.applyMatrix3(new Matrix3().setFromMatrix4(node.world)); else v.applyMatrix4(node.world); } else { s.set(0, 0, 0); for (let k = 0; k < 4; k++) { const w = wi[i * 4 + k]; if (w) { t.copy(v); if (dir) t.applyMatrix3(new Matrix3().setFromMatrix4(bones[ji[i * 4 + k]].m)); else t.applyMatrix4(bones[ji[i * 4 + k]].m); s.addScaledVector(t, w); } } v.copy(s); } v.applyQuaternion(spin).toArray(out, i * 3); };
        put(p, pos); targets.forEach((x, k) => put(x, moved[k], true));
        if (nrm) { v.fromArray(nrm, i * 3); if (!skin) v.applyMatrix3(normalOf(node.world, 'n')); else { s.set(0, 0, 0); for (let k = 0; k < 4; k++) { const w = wi[i * 4 + k], b = ji[i * 4 + k]; if (w) s.addScaledVector(t.copy(v).applyMatrix3(normalOf(bones[b].m, b)), w); } v.copy(s); } v.applyQuaternion(spin).normalize().toArray(nor, i * 3); }
        W[i] = {}; if (skin) { let sum = 0; for (let k = 0; k < 4; k++) sum += wi[i * 4 + k]; for (let k = 0; k < 4; k++) { const w = wi[i * 4 + k] / (sum || 1); if (w > 1e-4) W[i][bones[ji[i * 4 + k]].short] = (W[i][bones[ji[i * 4 + k]].short] ?? 0) + w; } } else W[i][own] = 1;
      }
      const index = prim.indices !== undefined ? Uint32Array.from(src.read(prim.indices)) : Uint32Array.from({ length: count }, (_, i) => i);
      if (!skin && node.world.determinant() < 0) for (let i = 0; i < index.length; i += 3) [index[i], index[i + 1]] = [index[i + 1], index[i]];
      if (!nrm) { const a = V(0, 0, 0), b = V(0, 0, 0), c = V(0, 0, 0); for (let i = 0; i < index.length; i += 3) { a.fromArray(pos, index[i] * 3); b.fromArray(pos, index[i + 1] * 3).sub(a); c.fromArray(pos, index[i + 2] * 3).sub(a); b.cross(c); for (const k of [0, 1, 2]) for (const q of [0, 1, 2]) nor[index[i + k] * 3 + q] += b.toArray()[q]; } for (let i = 0; i < count; i++) v.fromArray(nor, i * 3).normalize().toArray(nor, i * 3); }
      const slot = src.json.materials?.[prim.material]?.pbrMetallicRoughness?.baseColorTexture, move = slot?.extensions?.KHR_texture_transform; // 그림의 자리 옮김은 UV 에 미리 넣는다
      const extra = (k) => (prim.attributes[k] !== undefined ? { data: src.read(prim.attributes[k]), type: src.json.accessors[prim.attributes[k]].type } : null);
      meshes.push({ name: node.name + (mesh.primitives.length > 1 ? `_${pi}` : ''), label, kind: faceOf(label), pos, nor, W, index, material: prim.material, uv: shift(extra(`TEXCOORD_${move?.texCoord ?? slot?.texCoord ?? 0}`), move), color: extra('COLOR_0'), targets: moved, targetNames: mesh.extras?.targetNames ?? targets.map((_, k) => String(k)) });
    });
  }
  if (!meshes.length) throw new Error('원본에 그릴 메시가 없습니다');
  if (form.inspect) return { pieces: meshes.flatMap((m) => islands(m).map((x) => ({ mesh: m.name, triangles: x.ids.length, mid: x.mid, size: x.size }))) };
  if (face.pick) { // 가리킨 자리에서 가장 가까운 조각을 떼어 눈·입·눈썹으로 쓴다
    const all = meshes.flatMap((m) => islands(m).map((x) => ({ m, ...x }))), took = new Map();
    for (const [kind, spots] of Object.entries(face.pick)) for (const p of spots) { const [best] = [...all].sort((a, b) => a.mid.reduce((s, v, c) => s + (v - p[c]) ** 2, 0) - b.mid.reduce((s, v, c) => s + (v - p[c]) ** 2, 0)); if (took.has(best)) throw new Error(`face.pick.${kind}: 이미 고른 조각입니다 ${JSON.stringify(p)}`); took.set(best, kind); }
    const listed = (xs, m) => xs.flatMap((x) => x.ids.flatMap((i) => [m.index[i], m.index[i + 1], m.index[i + 2]]));
    meshes = meshes.flatMap((m) => { const mine = all.filter((x) => x.m === m), gone = mine.filter((x) => took.has(x)); if (!gone.length) return [m]; const rest = mine.filter((x) => !took.has(x)); return [...(rest.length ? [part(m, listed(rest, m))] : []), ...gone.map((x) => ({ ...part(m, listed([x], m)), kind: took.get(x) }))]; });
  }
  if (face.draw?.mouth) meshes.push(drawMouth(meshes.filter((m) => !m.kind), face.draw.mouth));
  const pictures = new Map(), picture = (i) => { if (!pictures.has(i)) { const im = imageOf(i); pictures.set(i, im.type === 'image/png' ? readPng(im.data) : null); } return pictures.get(i); };
  for (const m of meshes) if (m.kind && !m.tint && m.uv) { // 그림으로 칠한 눈·입: 점마다 그 자리의 색을 적는다
    const q = src.json.materials?.[m.material]?.pbrMetallicRoughness, png = q?.baseColorTexture ? picture(q.baseColorTexture.index) : null; if (!png) continue;
    m.tint = Float32Array.from(m.W.flatMap((_, i) => png.at(m.uv.data[i * 2], m.uv.data[i * 2 + 1]).map((c, k) => toLinear(c) * (q.baseColorFactor?.[k] ?? 1))));
  }
  for (const s of Object.keys(P)) P[s].applyQuaternion(spin);
  // ③ 없는 관절: 이웃 관절 사이에 만들고 그 구간의 정점을 부드럽게 나눠 맡긴다
  const made = [], ghost = [], limbs = body === 'quad' ? [] : ['L', 'R'];
  /** a 관절이 맡던 정점 가운데 a→b 길의 k 너머를 새 관절에게 */
  const splitAt = (a, fresh, from, to, k, soft = 0.12) => { const d = to.clone().sub(from), L2 = d.lengthSq(); for (const m of meshes) for (let i = 0; i < m.W.length; i++) { const w = m.W[i][a]; if (!w) continue; const t = V(m.pos[i * 3], m.pos[i * 3 + 1], m.pos[i * 3 + 2]).sub(from).dot(d) / L2, f = ease((t - k + soft) / (2 * soft)); if (f > 0) { m.W[i][fresh] = (m.W[i][fresh] ?? 0) + w * f; m.W[i][a] = w * (1 - f); } } };
  const tipOf = (short, far) => { let best = null, m = -Infinity; for (const x of meshes) for (let i = 0; i < x.W.length; i++) if ((x.W[i][short] ?? 0) > 0.5) { const p = V(x.pos[i * 3], x.pos[i * 3 + 1], x.pos[i * 3 + 2]), d = p.distanceTo(far); if (d > m) { m = d; best = p; } } return best; };
  /** 기계형: 부품을 휘지 않고 통째로 맡긴다(부품의 가운데가 a→b 길의 k 를 넘으면 새 관절 것) */
  const handOver = (a, fresh, from, to, k) => { const d = to.clone().sub(from); for (const m of meshes) { const ids = m.W.map((w, i) => (w[a] ? i : -1)).filter((i) => i >= 0); if (!ids.length) continue; const c = V(...spanOf(m.pos, ids).mid); if (c.sub(from).dot(d) / d.lengthSq() > k) for (const i of ids) { m.W[i][fresh] = (m.W[i][fresh] ?? 0) + m.W[i][a]; delete m.W[i][a]; } } };
  if (body !== 'quad' && !P.torso) { P.torso = P.body.clone().lerp(P.head, 0.05); made.push('torso'); if (body === 'robot') handOver('body', 'torso', P.body, P.head, 0.05); else splitAt('body', 'torso', P.body, P.head, 0.05, 0.08); }
  for (const s of limbs) {
    const [sh, el, wr, hi, kn, ft] = ['shoulder', 'elbow', 'wrist', 'hip', 'knee', 'foot'].map((n) => `${n}_${s}`);
    if (!P[kn]) { P[kn] = P[hi].clone().lerp(P[ft], 0.5); made.push(kn); splitAt(hi, kn, P[hi], P[ft], 0.5); }
    if (!P[sh]) { const e = P.torso.clone().lerp(P.head, 0.75), w = Math.max(0.04, ...meshes.flatMap((m) => m.W.map((x, i) => ((x.torso ?? 0) > 0.5 ? Math.abs(m.pos[i * 3]) : 0)))); P[sh] = V((s === 'L' ? 1 : -1) * w, e.y, e.z); ghost.push(sh, el, wr); const h = P[sh].y - P[hi].y; P[el] = P[sh].clone().add(V(0, -h * 0.5, 0)); P[wr] = P[sh].clone().add(V(0, -h * 0.9, 0)); continue; }
    if (!P[wr]) { const tip = P[el] ? tipOf(el, P[sh]) : tipOf(sh, P[sh]); const end = tip ?? P[sh].clone().add(V(0, -0.3, 0)); if (!P[el]) { P[el] = P[sh].clone().lerp(end, 0.44); made.push(el); splitAt(sh, el, P[sh], end, 0.44); } P[wr] = P[sh].clone().lerp(end, 0.8); made.push(wr); splitAt(el, wr, P[sh], end, 0.8, 0.05); }
    else if (!P[el]) { P[el] = P[sh].clone().lerp(P[wr], 0.52); made.push(el); splitAt(sh, el, P[sh], P[wr], 0.52); }
  }
  if (body === 'quad' && !meshes.some((m) => !m.kind && m.W.some((w) => (w.body ?? 0) > 0.5))) { // 머리와 몸통이 한 덩어리인 동물: 앞은 머리, 뒤는 몸통이 맡고 사이는 부드럽게 휜다
    let lo = Infinity, hi = -Infinity; const own = meshes.filter((m) => !m.kind), each = (fn) => { for (const m of own) m.W.forEach((w, i) => { if (w.head) fn(w, m.pos[i * 3 + 2]); }); };
    each((_, z) => { lo = Math.min(lo, z); hi = Math.max(hi, z); }); each((w, z) => { const f = ease(((z - lo) / (hi - lo || 1) - 0.25) / 0.5), h = w.head; w.head = h * f; w.body = (w.body ?? 0) + h * (1 - f); }); notes.push('머리와 몸통이 한 덩어리라 앞쪽을 머리, 뒤쪽을 몸통으로 나눴습니다');
  }
  if (body === 'quad') for (const [s, k] of [['ear_L', 1], ['ear_R', -1], ['tail', 0]]) if (!P[s]) { P[s] = k ? P.head.clone().add(V(0.08 * k, 0.12, 0)) : P.body.clone().add(V(0, 0.05, -0.2)); ghost.push(s); }
  // ④ 선 자세: 팔을 몸 옆으로 내린다(T·A 포즈). 다리는 많이 벌어졌을 때만 세운다
  const turn = Object.fromEntries(B.joints.map((s) => [s, new Quaternion()])), N = Object.fromEntries(Object.entries(P).map(([s, p]) => [s, p.clone()]));
  const hang = rig.armAngle ?? 9;
  for (const s of limbs) {
    const k = s === 'L' ? 1 : -1, aim = (deg) => V(Math.sin(deg * Math.PI / 180) * k, -Math.cos(deg * Math.PI / 180), 0);
    const straighten = (a, b, c, da, db) => { const u = P[b].clone().sub(P[a]), w = P[c].clone().sub(P[b]), A = new Quaternion().setFromUnitVectors(u.clone().normalize(), da), E = new Quaternion().setFromUnitVectors(w.clone().applyQuaternion(A).normalize(), db).multiply(A); turn[a] = A; turn[b] = E; turn[c] = E; N[b] = N[a].clone().add(u.applyQuaternion(A)); N[c] = N[b].clone().add(w.applyQuaternion(E)); };
    if (!ghost.includes(`shoulder_${s}`)) straighten(`shoulder_${s}`, `elbow_${s}`, `wrist_${s}`, aim(hang), aim(hang * 0.7));
    const leg = P[`foot_${s}`].clone().sub(P[`hip_${s}`]), tilt = Math.atan2(leg.x * k, -leg.y) * 180 / Math.PI; if (Math.abs(tilt) > 14) { const foot = turn[`foot_${s}`].clone(); straighten(`hip_${s}`, `knee_${s}`, `foot_${s}`, aim(5), aim(5)); turn[`foot_${s}`] = foot; notes.push(`다리를 ${tilt.toFixed(0)}° → 5° 로 세웠습니다(${s})`); }
  }
  const v = V(0, 0, 0), acc = V(0, 0, 0);
  for (const m of meshes) for (let i = 0; i < m.W.length; i++) {
    const w = Object.entries(m.W[i]).filter(([, x]) => x > 1e-4), all = [[m.pos, false], [m.nor, true], ...m.targets.map((x) => [x, true])]; if (w.every(([s]) => turn[s].w > 0.999999 && N[s].distanceToSquared(P[s]) < 1e-12)) continue;
    for (const [list, dir] of all) { acc.set(0, 0, 0); for (const [s, x] of w) { v.fromArray(list, i * 3); if (dir) v.applyQuaternion(turn[s]); else v.sub(P[s]).applyQuaternion(turn[s]).add(N[s]); acc.addScaledVector(v, x); } if (list === m.nor) acc.normalize(); acc.toArray(list, i * 3); }
  }
  // 키와 바닥, 좌우 가운데
  let low = Infinity, high = -Infinity; for (const m of meshes) for (let i = 1; i < m.pos.length; i += 3) { low = Math.min(low, m.pos[i]); high = Math.max(high, m.pos[i]); }
  const scale = rig.height / (high - low), mid = body === 'quad' ? N.body.clone() : N.body.clone(), move = V(-mid.x, -low, -mid.z);
  for (const m of meshes) { for (let i = 0; i < m.pos.length; i += 3) { m.pos[i] = (m.pos[i] + move.x) * scale; m.pos[i + 1] = (m.pos[i + 1] + move.y) * scale; m.pos[i + 2] = (m.pos[i + 2] + move.z) * scale; } for (const x of m.targets) for (let i = 0; i < x.length; i++) x[i] *= scale; }
  for (const s of Object.keys(N)) N[s].add(move).multiplyScalar(scale);
  N.root = V(0, 0, 0);
  for (const s of B.joints) for (const c of ['x', 'y', 'z']) N[s][c] = r5(N[s][c]);

  // ── MASTER 쓰기 ──
  const out = writer(), J = B.joints, nodes = J.map((s) => { const p = parentOf(s, body); return { name: `${prefix}_j_${s}`, translation: N[s].clone().sub(p ? N[p] : V(0, 0, 0)).toArray().map(r5), children: [] }; });
  J.forEach((s, i) => { const p = parentOf(s, body); if (p) nodes[J.indexOf(p)].children.push(i); });
  const ibm = new Float32Array(J.length * 16); J.forEach((s, i) => { const w = V(0, 0, 0); for (let k = s; k; k = parentOf(k, body)) w.add(V(...nodes[J.indexOf(k)].translation)); new Matrix4().makeTranslation(-w.x, -w.y, -w.z).toArray(ibm, i * 16); N[s] = w; });
  const skins = [{ joints: J.map((_, i) => i), inverseBindMatrices: out.add(ibm, 'MAT4'), skeleton: 0 }], images = [], textures = [], samplers = src.json.samplers, texOf = new Map();
  const texture = (i) => { if (!texOf.has(i)) { const t = src.json.textures[i], im = imageOf(i); images.push({ bufferView: out.image(im.data), mimeType: im.type }); textures.push({ source: images.length - 1, ...(t.sampler !== undefined ? { sampler: t.sampler } : {}) }); texOf.set(i, textures.length - 1); } return texOf.get(i); };
  const materials = (src.json.materials ?? [{}]).map((m, i) => { const q = m.pbrMetallicRoughness ?? {}, name = m.name ?? `m${i}`, over = Object.entries(form.materials ?? {}).find(([re]) => new RegExp(re, 'i').test(name))?.[1] ?? {}; return { name: `${form.key}_${name}`, ...(m.doubleSided ? { doubleSided: true } : {}), ...(m.alphaMode ? { alphaMode: m.alphaMode, ...(m.alphaCutoff !== undefined ? { alphaCutoff: m.alphaCutoff } : {}) } : {}), pbrMetallicRoughness: { baseColorFactor: over.color ? [...lin(over.color), 1] : q.baseColorFactor ?? [1, 1, 1, 1], metallicFactor: over.metal ?? 0, roughnessFactor: over.rough ?? Math.max(0.3, q.roughnessFactor ?? 0.6), ...(q.baseColorTexture && !over.color ? { baseColorTexture: { index: texture(q.baseColorTexture.index) } } : {}) }, ...(m.normalTexture ? { normalTexture: { index: texture(m.normalTexture.index), ...(m.normalTexture.scale !== undefined ? { scale: m.normalTexture.scale } : {}) } } : {}), ...(over.surface ? { extras: { surface: over.surface } } : {}) }; });
  const gm = [], parts = [], lump = Object.fromEntries(J.map((s) => [s, []])), used = new Map(), hand = form.rig.hand ?? 'fixed'; let vertices = 0;
  const clean = (m) => { let n = m.name.toLowerCase().replace(/^.*[:|]/, '').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'mesh'; if (hand === 'fixed') n = n.replace(/hand/g, 'palm'); const k = used.get(n) ?? 0; used.set(n, k + 1); return k ? `${n}_${k + 1}` : n; };
  const drawn = Object.fromEntries(faceKinds.map((k) => [k, meshes.filter((m) => m.kind === k)])), found = new Set(), auto = new Set();
  // 얼굴에만 하는 처리(볼 붉힘·반창고·흙이 눈을 가리지 않게)가 붙도록 머리에 속한 면은 따로 나눠 머리라고 적는다. 점의 자리와 결은 그대로라 이음새가 없다
  const ofHead = (w) => (w.head ?? 0) > 0.5, pieces = (m) => {
    const tri = [[], []]; for (let i = 0; i < m.index.length; i += 3) tri[[0, 1, 2].every((k) => ofHead(m.W[m.index[i + k]])) ? 1 : 0].push(m.index[i], m.index[i + 1], m.index[i + 2]);
    if (!tri[0].length || !tri[1].length) return [{ ...m, head: !tri[0].length }];
    return tri.map((list, h) => ({ ...part(m, list), head: h === 1 }));
  };
  const worn = Object.entries(rig.wear ?? {}).map(([name, x]) => ({ name, re: typeof x === 'string' ? new RegExp(x, 'i') : null, above: x.above, joint: x.joint ?? 'head', at: new Map() })), wornOf = (m) => worn.find((w) => w.re?.test(m.label)); // 걸친 것(모자·망토)이나 위로 솟은 귀: 보이고 화면에 담기지만 몸이 닿는 자리로는 세지 않는다
  const face3 = [], scaleOf = rig.height; // 머리 앞면의 점(머리 관절 기준)
  for (const m of meshes.filter((x) => !x.kind).flatMap(pieces)) {
    const base = clean(m), name = `${prefix}_s_${m.head && !base.startsWith('head') ? 'head_' : ''}${base}`, own = wornOf(m); if (m.head && !own) for (let i = 0; i < m.pos.length; i += 3) if (m.pos[i + 2] > N.head.z) face3.push([m.pos[i] - N.head.x, m.pos[i + 1] - N.head.y, m.pos[i + 2] - N.head.z]);
    const n = m.W.length, ji = new Uint8Array(n * 4), wi = new Float32Array(n * 4); vertices += n;
    for (let i = 0; i < n; i++) { const w = Object.entries(m.W[i]).sort((a, b) => b[1] - a[1]).slice(0, 4), sum = w.reduce((x, [, y]) => x + y, 0); w.forEach(([s, x], k) => { ji[i * 4 + k] = J.indexOf(s); wi[i * 4 + k] = x / sum; }); const s = w[0][0], c = N[s], off = own ?? worn.find((x) => x.above !== undefined && x.joint === s && m.pos[i * 3 + 1] > x.above); if (off && !off.at.has(s)) off.at.set(s, []); (off ? off.at.get(s) : lump[s]).push([m.pos[i * 3] - c.x, m.pos[i * 3 + 1] - c.y, m.pos[i * 3 + 2] - c.z]); }
    gm.push({ name, primitives: [{ attributes: { POSITION: out.add(Float32Array.from(m.pos), 'VEC3', { target: 34962, range: true }), NORMAL: out.add(Float32Array.from(m.nor), 'VEC3', { target: 34962 }), JOINTS_0: out.add(ji, 'VEC4', { target: 34962 }), WEIGHTS_0: out.add(wi, 'VEC4', { target: 34962 }), ...(m.uv ? { TEXCOORD_0: out.add(Float32Array.from(m.uv.data), 'VEC2', { target: 34962 }) } : {}), ...(m.color ? { COLOR_0: out.add(Float32Array.from(m.color.data), m.color.type, { target: 34962 }) } : {}) }, indices: out.add(m.index, 'SCALAR', { target: 34963 }), ...(m.material !== undefined ? { material: m.material } : {}) }] });
    nodes[0].children.push(nodes.length); nodes.push({ name, mesh: gm.length - 1, skin: 0 });
  }
  for (const s of J.slice(1)) { const ghostly = !lump[s].length, p = ghostly ? [[-0.01, -0.01, -0.01], [0.01, 0.01, 0.01], [0.01, -0.01, 0.01], [-0.01, 0.01, -0.01]] : lump[s]; if (ghostly && !/shoulder|elbow|wrist|knee|foot/.test(s)) continue; parts.push({ name: `${prefix}_m_${partName(s, body)}`, joint: `${prefix}_j_${s}`, vertices: ghostly ? 0 : p.length, size: sizeOf(p), color: '', morphs: [], points: support(p) }); if (ghostly && !ghost.includes(s)) ghost.push(s); }
  for (const w of worn) for (const [s, p] of w.at) parts.push({ name: `${prefix}_m_wear_${w.name}_${s}`, joint: `${prefix}_j_${s}`, vertices: p.length, size: sizeOf(p), color: '', morphs: [], points: support(p) });
  // 얼굴: 같은 종류의 메시를 하나로 모으고 표정 14가지를 붙인다. 원본에 있는 표정은 그대로, 없는 표정은 눈·입 모양에서 만든다
  const H = N.head, lookup = (names, id) => { const want = face.expressions?.[id]; const i = names.findIndex((x) => (want ? x === want : flat(x) === id)); return i; };
  for (const kind of faceKinds) {
    const list = drawn[kind]; if (!list.length) continue;
    const base = [], nor = [], idx = [], mats = new Set(list.map((m) => m.material)), tint = mats.size > 1 || list.some((m) => m.tint) ? Float32Array.from(list.flatMap((m) => (m.tint ? [...m.tint] : m.W.flatMap(() => materials[m.material].pbrMetallicRoughness.baseColorFactor.slice(0, 3))))) : null; // 색이 여럿이면(눈동자와 반짝임) 점마다 색을 적는다
    for (const m of list) { const off = base.length / 3; for (let i = 0; i < m.pos.length; i += 3) base.push(m.pos[i] - H.x, m.pos[i + 1] - H.y, m.pos[i + 2] - H.z); nor.push(...m.nor); idx.push(...m.index.map((i) => i + off)); }
    const bp = Float32Array.from(base), targets = FACES.map((id) => {
      const own = list.map((m) => lookup(m.targetNames, id)); let delta;
      if (own.some((i) => i >= 0)) { found.add(id); delta = Float32Array.from(list.flatMap((m, k) => (own[k] >= 0 ? [...m.targets[own[k]]] : new Array(m.pos.length).fill(0)))); }
      else if (['eyes', 'mouth', 'brows'].includes(kind)) { auto.add(id); const f = { ...FORM[id], ...face.forms?.[id] }; delta = morphFor(kind, f, bp); }
      else delta = new Float32Array(bp.length); // 눈물·이·혀는 원본에 모양이 있을 때만 움직인다
      return { POSITION: out.add(delta, 'VEC3', { target: 34962, range: true }) };
    });
    const name = `${prefix}_m_${kind}`, pts = Array.from({ length: bp.length / 3 }, (_, i) => [bp[i * 3], bp[i * 3 + 1], bp[i * 3 + 2]]); vertices += pts.length;
    gm.push({ name, weights: FACES.map(() => 0), extras: { targetNames: FACES }, primitives: [{ attributes: { POSITION: out.add(bp, 'VEC3', { target: 34962, range: true }), NORMAL: out.add(Float32Array.from(nor), 'VEC3', { target: 34962 }), ...(tint ? { COLOR_0: out.add(tint, 'VEC3', { target: 34962 }) } : {}) }, indices: out.add(Uint32Array.from(idx), 'SCALAR', { target: 34963 }), targets, ...(tint ? { material: materials.push({ name: `${form.key}_${kind}`, pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0, roughnessFactor: 0.4 } }) - 1 } : list[0].material !== undefined ? { material: list[0].material } : {}) }] });
    nodes[J.indexOf('head')].children.push(nodes.length); nodes.push({ name, mesh: gm.length - 1 });
    parts.push({ name, joint: `${prefix}_j_head`, vertices: pts.length, size: sizeOf(pts), color: '', morphs: FACES, points: support(pts) });
  }
  for (const kind of ['eyes', 'mouth']) if (!drawn[kind].length) { // 그림으로 그린 얼굴: 자리만 적는다
    const head = lump.head, top = Math.max(...head.map((p) => p[1])), bot = Math.min(...head.map((p) => p[1])), y = face.at?.[kind]?.[1] ?? bot + (top - bot) * (kind === 'eyes' ? 0.5 : 0.3), x = kind === 'eyes' ? face.at?.eyes?.[0] ?? 0.1 * rig.height : 0.03, z = face.at?.[kind]?.[2] ?? Math.max(...head.filter((p) => Math.abs(p[1] - y) < 0.1 * (top - bot)).map((p) => p[2]));
    parts.push({ name: `${prefix}_m_${kind}`, joint: `${prefix}_j_head`, vertices: 0, size: [2 * x, 0.02, 0.02], color: '', morphs: [], points: [[x, y - 0.01, z], [-x, y - 0.01, z], [x, y + 0.01, z], [-x, y + 0.01, z]] }); notes.push(`${kind} 메시를 찾지 못해 자리만 적었습니다(표정은 몸짓으로만 나타납니다)`);
  }
  for (const n of nodes) if (n.children && !n.children.length) delete n.children;
  const glb = out.finish({ scene: 0, scenes: [{ nodes: [0] }], nodes, meshes: gm, materials, skins, ...(images.length ? { images, textures, ...(samplers ? { samplers } : {}) } : {}) });

  // ── 엔진이 읽는 값 ──
  const height = Math.round((high - low) * scale * 1e4) / 1e4, mouthY = N.head.y + parts.find((p) => p.name.endsWith('_m_mouth')).points.reduce((s, p, _, a) => s + p[1] / a.length, 0);
  const { map: _m, front: _f, hand: _h, armAngle: _a, at: _t, wear: _w, ...rest } = rig, pack = checkPack({ schema: CHARACTER_SCHEMA, key: form.key, id: form.id, name: form.name ?? form.key, version: form.version, words: form.words, rig: rest, ...Object.fromEntries(['persona', 'finish', 'finishes', 'motion', 'note', 'rights'].filter((k) => form[k] !== undefined).map((k) => [k, form[k]])) });
  const master = {
    id: form.id, name: form.name ?? form.key, height, provisional: Boolean(form.provisional), version: form.version, glb: 'master.glb', prefix,
    joints: J.map((s, i) => ({ name: nodes[i].name, short: s, parent: parentOf(s, body) ? `${prefix}_j_${parentOf(s, body)}` : null, t: nodes[i].translation })),
    parts, expressions: ['default', ...FACES], meshCount: gm.length, vertexCount: vertices,
    size: Math.round((body === 'quad' ? mouthY / 0.61 : height / 2) * 1e3) / 1e3, // 접촉 높이의 기준 배율(사람 2.0m, 네발 입 높이 0.61m)
    ...(body === 'quad' ? { ...(face.still ? {} : { freeFace: true }), stride: (() => { const leg = r5(N.leg_FL.y), gap = N.leg_FL.z - N.leg_BL.z; return { leg, swing: clamp(Math.round((gap / leg / 1.7) * 100) / 100, 0.5, 1) }; })(), pace: clamp(Math.round((N.body.y / 0.362) * 100) / 100, 0.6, 1.6) } : { hand }), ...(ghost.length ? { virtual: ghost } : {}), ...(rig.limits ? { limits: rig.limits } : {}), ...(form.contact ? { contact: form.contact } : {}),
  };
  // 볼 자리: 눈과 입 사이 높이에서 눈 바깥쪽, 얼굴 밖으로 나가지 않게
  { const pt = (k) => parts.find((p) => p.name.endsWith(`_m_${k}`)).points, y = (pt('eyes').reduce((n, p) => n + p[1], 0) / pt('eyes').length + mouthY - N.head.y) / 2, half = Math.max(...pt('eyes').map((p) => p[0])), near = face3.filter((p) => Math.abs(p[1] - y) < 0.04 * scaleOf), band = near.length ? near : face3, wide = Math.max(...band.map((p) => Math.abs(p[0])));
    if (band.length) { const x = Math.min(half * 1.6, wide * 0.72); master.cheek = [x, y, Math.max(...band.filter((p) => Math.abs(Math.abs(p[0]) - x) < 0.05 * scaleOf).map((p) => p[2]), 0) || Math.max(...band.map((p) => p[2]))].map(r5); } }
  return { pack, master, glb, report: { joints: Object.fromEntries(Object.entries(at).map(([s, n]) => [s, n.name])), made, ghost, scale, yaw: Math.round((yaw * 180) / Math.PI), meshes: gm.map((m) => m.name.replace(`${prefix}_`, '')), expressions: { source: [...found], made: [...auto].filter((x) => !found.has(x)) }, notes } };
}
