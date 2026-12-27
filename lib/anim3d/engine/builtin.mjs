// 코드로 만드는 기본 소품: 안대·음료 병·투명 컵. 형상을 여기서 바로 만들므로 비공개 자산 묶음이나 서버 설정을 바꾸지 않아도 어디서나 쓸 수 있다.
// 병과 컵은 liquid 부품의 높이(level 0~1)로 차 있는지 비었는지 보여 주고, 안대는 접힌 모습(loose)과 쓴 모습(worn)을 바꿔 보여 준다.
import { writer } from '../glb.mjs';
import { MASK } from './masks.mjs';

const TAU = Math.PI * 2, r4 = (x) => Math.round(x * 1e4) / 1e4;
const srgb = (hex) => [1, 3, 5].map((i) => { const c = parseInt(hex.slice(i, i + 2), 16) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
/** 격자 면(행 u × 열 v) → {position, normal, index}. 법선은 이웃한 점으로 잰다 */
function grid(rows, cols, at) {
  const position = [], normal = [], index = [], sub = (a, b) => a.map((v, i) => v - b[i]), cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  for (let i = 0; i <= rows; i++) for (let j = 0; j <= cols; j++) {
    const e = 1e-3, u = i / rows, v = j / cols, du = sub(at(Math.min(1, u + e), v), at(Math.max(0, u - e), v)), dv = sub(at(u, v + e), at(u, v - e)), n = cross(dv, du), l = Math.hypot(...n) || 1;
    position.push(...at(u, v)); normal.push(...(Math.hypot(...n) < 1e-12 ? [0, 1, 0] : n.map((x) => x / l)));
    if (i < rows && j < cols) { const a = i * (cols + 1) + j, b = a + cols + 1; index.push(a, a + 1, b, b, a + 1, b + 1); }
  }
  return { position, normal, index };
}
/** 돌림판 형상: [반지름, 높이] 를 잇는 선을 세로축으로 돌린다. 모서리가 또렷하도록 선분마다 따로 만든다 */
const lathe = (line, seg = 32) => line.slice(1).map((b, i) => { const a = line[i]; return grid(1, seg, (u, v) => { const r = Math.max(1e-5, a[0] + (b[0] - a[0]) * u), t = v * TAU; return [r * Math.sin(t), a[1] + (b[1] - a[1]) * u, r * Math.cos(t)]; }); });
const curve = (from, to, n, f) => Array.from({ length: n + 1 }, (_, i) => f(from + ((to - from) * i) / n));

/** 부품 [{node, color, rough, alpha?, at?, faces}] → GLB. 이름 규칙은 다른 소품과 같다(P_<이름>_<부품>, env_#색_거칠기) */
function build(id, parts) {
  const w = writer(), materials = [], meshes = [], nodes = [], root = `P_${id}`;
  for (const [i, p] of parts.entries()) {
    materials.push({ name: `env_${p.color}_${Math.round(p.rough * 100)}`, doubleSided: true, pbrMetallicRoughness: { baseColorFactor: [...srgb(p.color), p.alpha ?? 1], metallicFactor: 0, roughnessFactor: p.rough }, ...(p.alpha ? { alphaMode: 'BLEND' } : {}) });
    const primitives = p.faces.map((f) => ({ attributes: { POSITION: w.add(new Float32Array(f.position), 'VEC3', { target: 34962, range: true }), NORMAL: w.add(new Float32Array(f.normal), 'VEC3', { target: 34962 }) }, indices: w.add(new Uint16Array(f.index), 'SCALAR', { target: 34963 }), material: i }));
    meshes.push({ name: `${root}_m${i}`, primitives });
    nodes.push({ name: p.node ? `${root}_${p.node}` : `${root}_m${i}`, mesh: i, ...(p.at ? { translation: p.at } : {}) });
  }
  nodes.push({ name: root, children: parts.map((_, i) => i) });
  return w.finish({ scene: 0, scenes: [{ nodes: [nodes.length - 1] }], nodes, meshes, materials });
}

export const LIQUID = '#f5a02c'; // 기본 음료 색(paint 로 바꾼다)
const GLASS = { color: '#dcebf2', rough: 0.12, alpha: 0.34 };

function blindfold() {
  const { radius: R, eye } = MASK, wide = 0.72; // wide: 눈을 덮는 천의 반폭(라디안)
  const half = (a) => 0.02 + 0.054 * Math.max(0, 1 - (a / wide) ** 4) ** 0.5 - 0.012 * Math.exp(-((a / 0.12) ** 2)); // 가운데(코)는 조금 파인다
  const pad = (r, lift = 0) => grid(10, 28, (u, v) => { const a = (v * 2 - 1) * wide, h = half(a) + lift; return [r * Math.sin(a), eye + h * (u * 2 - 1), r * Math.cos(a)]; });
  const flat = (z, lift = 0) => grid(10, 28, (u, v) => { const a = (v * 2 - 1) * wide, h = half(a) + lift; return [R * a, eye + h * (u * 2 - 1), z - 0.03 * (a / wide) ** 2]; });
  const strap = grid(2, 48, (u, v) => { const a = v * TAU; return [(R + 0.004) * Math.sin(a), eye + 0.02 * (u * 2 - 1), (R + 0.004) * Math.cos(a)]; });
  const loop = grid(2, 28, (u, v) => { const k = v * 2 - 1; return [R * wide * k, eye - 0.13 * (1 - k * k) + 0.016 * (u * 2 - 1), -0.03 - 0.05 * (1 - k * k)]; });
  const cloth = { color: '#2f3558', rough: 0.85 }, trim = { color: '#7f8fd0', rough: 0.8 };
  return build('blindfold', [
    { ...cloth, node: 'worn', faces: [pad(R + 0.017), strap] }, { ...trim, node: 'wornedge', faces: [pad(R + 0.012, 0.008)] },
    { ...cloth, node: 'loose', faces: [flat(0.012), flat(-0.008), loop] }, { ...trim, node: 'looseedge', faces: [flat(0.002, 0.008)] },
  ]);
}
function bottle() {
  const neck = curve(0, 1, 8, (k) => [0.07 - 0.043 * (k * k * (3 - 2 * k)), 0.205 + 0.075 * k]);
  return build('bottle_drink', [
    { color: LIQUID, rough: 0.25, node: 'liquid', at: [0, 0.012, 0], faces: lathe([[0, 0], [0.06, 0], [0.063, 0.01], [0.063, 0.185], [0, 0.185]]) },
    { color: '#fff4dc', rough: 0.6, faces: lathe([[0.0712, 0.075], [0.0712, 0.135]]) }, { color: '#e4564f', rough: 0.6, faces: lathe([[0.0718, 0.095], [0.0718, 0.115]]) },
    { ...GLASS, faces: lathe([[0, 0], [0.066, 0], [0.07, 0.008], [0.07, 0.205], ...neck.slice(1), [0.027, 0.33], [0.032, 0.332], [0.032, 0.35], [0.024, 0.35]]) },
  ]);
}
function cup() {
  return build('cup_clear', [
    { color: LIQUID, rough: 0.25, node: 'liquid', at: [0, 0.018, 0], faces: lathe([[0, 0], [0.055, 0], [0.068, 0.145], [0, 0.145]]) },
    { ...GLASS, faces: lathe([[0, 0], [0.062, 0], [0.079, 0.2], [0.073, 0.2], [0.057, 0.016], [0, 0.016]]) },
  ]);
}

const entry = (id, name, size, grip, more = {}) => ({ id: `GA-PROP-${id.toUpperCase()}`, version: '1.0.0', name, category: '연출 소품', role: 'use', glb: `builtin/${id}.glb`, root: `P_${id}`, size, bounds: [[-size[0] / 2, 0, -size[2] / 2].map(r4), [size[0] / 2, size[1], size[2] / 2].map(r4)], pivot: 'floor-center', materials: [], collision: [[[-size[0] / 2, 0, -size[2] / 2].map(r4), [size[0] / 2, size[1], size[2] / 2].map(r4)]], grip, use: [0, size[1], 0], openable: null, movable: true, nodes: [], nodePivots: {}, oneHand: true, source: 'code', ...more });
/** 소품 목록에 더하는 항목 */
export const BUILTIN = {
  blindfold: entry('blindfold', '안대', [0.41, 0.15, 0.06], [0.19, 0.075, 0], { nodes: ['worn', 'wornedge', 'loose', 'looseedge'], wear: 'eyes', hidden: ['worn', 'wornedge'] }),
  bottle_drink: entry('bottle_drink', '음료 병', [0.14, 0.35, 0.14], [0, 0.12, 0], { nodes: ['liquid'], fill: 1, pours: true }),
  cup_clear: entry('cup_clear', '투명 컵', [0.158, 0.2, 0.158], [0, 0.09, 0], { nodes: ['liquid'], fill: 1 }),
};
const MAKE = { blindfold, bottle_drink: bottle, cup_clear: cup }, made = new Map();
/** 'builtin/<이름>.glb' → GLB 바이트. 다른 경로면 null */
export function builtinFile(path) {
  const id = /^\/?builtin\/(\w+)\.glb$/.exec(path)?.[1]; if (!MAKE[id]) return null;
  if (!made.has(id)) made.set(id, MAKE[id]()); return made.get(id);
}
