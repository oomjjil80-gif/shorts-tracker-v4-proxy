// 손 모양: 집게 모양(C자) 손을 그 자리에서 휘어 주먹·편 손·가리키는 손을 만든다. MASTER 의 형상 파일은 바꾸지 않는다.
// C 자는 손등에서 시작해 한쪽은 손가락, 다른 쪽은 엄지로 이어지는 띠다. 띠의 가운데 선을 다른 곡률로 다시 그리고 점마다 그 선에 다시 얹는다.
import * as THREE from 'three';
import { OPEN_HAND, openHand } from '../engine/acting.mjs';

// 곡률 배수(1 이면 원래 모양). finger·thumb: 손바닥을 지난 뒤의 굽힘, reach: 길이, thin: 끝으로 갈수록 가늘어지는 정도, shift: 가운데로 당기는 양(반지름 비율), slim: 엄지 쪽을 납작하게 누르는 정도, side: 편 손(open)의 모양을 쓰는 정도, curl: 편 손가락이 손바닥 쪽으로 굽은 정도
const SHAPES = {
  rest: { palm: 1, finger: 1, thumb: 1, reach: 1, tip: 1, thin: 0, thick: 0, shift: 0, slim: 0, side: 0, curl: 0 },
  fist: { palm: 1.02, finger: 1.75, thumb: 1.5, reach: 0.98, tip: 0.92, thin: 0, thick: 0, shift: 0, slim: 0, side: 0, curl: 0 },
  flat: { palm: 1.14, finger: 0.1, thumb: 0.05, reach: 1, tip: 0.62, thin: 0.12, thick: 0.34, shift: 0.8, slim: 0, side: 1, curl: 0.2 },
  palm: { palm: 1.15, finger: 0.02, thumb: 0.02, reach: 1, tip: 0.6, thin: 0.12, thick: 0.38, shift: 0.95, slim: 0, side: 1, curl: 0 }, // 손바닥을 맞대는 손(박수·악수·쓰다듬기)
  point: { palm: 1.16, finger: 0.02, thumb: 1.7, reach: 1.12, tip: 0.9, thin: 0.52, thick: 0.42, shift: 0.5, slim: 0, side: 0, curl: 0 },
};
/** 손목에서 손끝까지의 길이 한도(아래팔 길이에 대한 비율). 말린 손을 그대로 펴면 띠의 길이만큼 길어져 아래팔보다 길어진다. 쉬는 손은 MASTER 그대로 둔다 */
export const REACH = { fist: 0.6, flat: OPEN_HAND, palm: OPEN_HAND, point: 0.74 };
const LEVEL = 0.2; // 띠 두께가 이만큼 들쭉날쭉한 손만 가운데 선으로 다시 잰다
const KEYS = Object.keys(SHAPES.rest), PALM = 0.95, LIFT = 0.42; // 손바닥(굽힘이 그대로인 구간, rad), 손등을 소매 속으로 올리는 정도(MASTER 의 손 메시에 extras.lift 가 있으면 그 값: 손등이 보이는 손)
const ease = (t) => { const c = Math.min(1, Math.max(0, t)); return c * c * (3 - 2 * c); };

/** 이어진 덩어리 번호와 점의 이웃 */
function pieces(geo, n) {
  const up = Int32Array.from({ length: n }, (_, i) => i), find = (i) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; }, pos = geo.attributes.position, seen = new Map(), idx = geo.index?.array ?? up.slice();
  for (let i = 0; i < n; i++) { const k = [0, 1, 2].map((a) => Math.round(pos.getComponent(i, a) * 2e4)).join(); if (seen.has(k)) up[find(i)] = find(seen.get(k)); else seen.set(k, i); }
  for (let t = 0; t + 2 < idx.length; t += 3) for (const k of [1, 2]) { const a = find(idx[t]), b = find(idx[t + k]); if (a !== b) up[a] = b; }
  const weld = Array.from({ length: n }, (_, i) => seen.get([0, 1, 2].map((a) => Math.round(pos.getComponent(i, a) * 2e4)).join())), near = new Map(); // 같은 자리의 점은 하나로 센다
  for (let t = 0; t + 2 < idx.length; t += 3) for (let k = 0; k < 3; k++) { const a = weld[idx[t + k]], b = weld[idx[t + ((k + 1) % 3)]]; for (const [x, y] of [[a, b], [b, a]]) { if (!near.has(x)) near.set(x, new Set()); near.get(x).add(y); } }
  return { piece: Array.from({ length: n }, (_, i) => find(i)), weld, near };
}

/** 각진 손(안쪽이 네모나게 파인 손)은 원으로 재면 안쪽 면이 들쭉날쭉해진다. 손가락 끝에서 엄지 끝까지 면을 따라 걸어 진짜 가운데 선을 찾고, 점마다 그 선을 따라간 길이(along)와 선에서 벗어난 거리(off)를 적어 둔다. 고른 손은 그대로 쓴다 */
function spine(rows, R, weld, near) {
  const N = 72, lo = Math.min(...rows.map((r) => r.th)), hi = Math.max(...rows.map((r) => r.th)), a = new Array(N).fill(Infinity), b = new Array(N).fill(-Infinity);
  for (const r of rows) { const k = Math.round(((r.th - lo) / (hi - lo)) * (N - 1)); for (const j of [k - 1, k, k + 1]) if (j >= 0 && j < N) { a[j] = Math.min(a[j], r.r); b[j] = Math.max(b[j], r.r); } }
  const wide = b.map((v, i) => v - a[i]).slice(6, N - 6).filter((v) => v > -Infinity).sort((x, y) => x - y), at = (q) => wide[Math.floor(wide.length * q)];
  if ((at(0.9) - at(0.1)) / at(0.5) < LEVEL) return false;
  for (const r of rows) { r.x = Math.sin(r.th) * (r.r + R); r.y = Math.cos(r.th) * (r.r + R); }
  const node = new Map(); for (const r of rows) if (!node.has(weld[r.i])) node.set(weld[r.i], r);
  const keys = [...node.keys()], id = new Map(keys.map((k, i) => [k, i])), P = keys.map((k) => node.get(k)), link = keys.map((k) => [...(near.get(k) ?? [])].filter((j) => id.has(j)).map((j) => id.get(j)));
  const walk = (from) => { // 면을 따라 잰 거리
    const d = new Float64Array(P.length).fill(Infinity); let edge = from; for (const i of from) d[i] = 0;
    while (edge.length) { const next = new Set(); for (const i of edge) for (const j of link[i]) { const e = d[i] + Math.hypot(P[i].x - P[j].x, P[i].y - P[j].y, P[i].z - P[j].z); if (e < d[j] - 1e-9) { d[j] = e; next.add(j); } } edge = [...next]; }
    return d;
  };
  const span = hi - lo, end = (f) => P.map((r, i) => (f(r.th) ? i : -1)).filter((i) => i >= 0), f = walk(end((t) => t > hi - 0.03 * span)), t = walk(end((x) => x < lo + 0.03 * span));
  let u = P.map((_, i) => t[i] / (t[i] + f[i])); for (let k = 0; k < 40; k++) u = u.map((v, i) => (link[i].length ? 0.5 * v + (0.5 * link[i].reduce((s, j) => s + u[j], 0)) / link[i].length : v));
  // 가운데 선: 같은 자리(u)에 있는 점들의 안팎 가장자리 가운데
  const M = 26, line = []; const u0 = Math.min(...u), u1 = Math.max(...u);
  for (let k = 0; k <= M; k++) { let x = 0, y = 0, w = 0; for (const [i, r] of P.entries()) { const g = Math.max(0, 1 - Math.abs(((u[i] - u0) / (u1 - u0)) * M - k) / 1.6); x += r.x * g; y += r.y * g; w += g; } line.push(w ? [x / w, y / w] : null); }
  let C = line.filter(Boolean); for (let k = 0; k < 6; k++) C = C.map((c, i) => (i && i < C.length - 1 ? [0, 1].map((a) => 0.5 * c[a] + 0.25 * (C[i - 1][a] + C[i + 1][a])) : c));
  const L = [0]; for (let i = 1; i < C.length; i++) L.push(L[i - 1] + Math.hypot(C[i][0] - C[i - 1][0], C[i][1] - C[i - 1][1]));
  let zero = 0, best = Infinity; for (let i = 0; i < C.length; i++) { const d = Math.abs(Math.atan2(C[i][0], C[i][1])); if (d < best) { best = d; zero = L[i]; } }
  P.forEach((r, n) => { // 가까운 선 토막에 내린다. 끝을 지난 점은 끝 방향으로 이어 잰다
    const mid = ((u[n] - u0) / (u1 - u0)) * (C.length - 1); let near = Infinity;
    for (let i = Math.max(0, Math.floor(mid) - 5); i < Math.min(C.length - 1, Math.ceil(mid) + 5); i++) {
      const [ax, ay] = C[i], l = L[i + 1] - L[i] || 1e-6, tx = (C[i + 1][0] - ax) / l, ty = (C[i + 1][1] - ay) / l, q = (r.x - ax) * tx + (r.y - ay) * ty, k = Math.min(i === C.length - 2 ? Infinity : l, Math.max(i ? 0 : -Infinity, q)), side = (r.x - ax) * -ty + (r.y - ay) * tx, d = Math.hypot(r.x - ax - tx * k, r.y - ay - ty * k);
      if (d < near) { near = d; r.along = L[i] + k - zero; r.off = Math.sign(side) * d; }
    }
  });
  // 선 토막이 바뀌는 자리에 줄무늬가 남지 않게 이웃끼리 고르게 한다
  for (const [key, n] of [['along', 24], ['off', 4]]) for (let k = 0; k < n; k++) { const v = P.map((r, i) => (link[i].length ? 0.5 * r[key] + (0.5 * link[i].reduce((s, j) => s + P[j][key], 0)) / link[i].length : r[key])); P.forEach((r, i) => { r[key] = v[i]; }); }
  for (const r of rows) { const q = node.get(weld[r.i]); r.along = q.along; r.off = q.off; }
  return true;
}

/** 띠의 두께를 바꾼 손: 바뀐 면에서 법선을 다시 잰다. 같은 자리의 점은 함께 쓴다 */
function refresh(m) {
  m.faces ??= (() => { const own = new Set(m.rows.map((r) => r.i)), idx = m.geo.index?.array ?? Uint32Array.from({ length: m.pos.count }, (_, i) => i), out = []; for (let t = 0; t + 2 < idx.length; t += 3) if (own.has(idx[t]) && own.has(idx[t + 1]) && own.has(idx[t + 2])) out.push(idx[t], idx[t + 1], idx[t + 2]); return out; })();
  const sum = new Map(), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  for (let t = 0; t < m.faces.length; t += 3) { const f = m.faces; a.fromBufferAttribute(m.pos, f[t]); b.fromBufferAttribute(m.pos, f[t + 1]).sub(a); c.fromBufferAttribute(m.pos, f[t + 2]).sub(a); b.cross(c); for (let k = 0; k < 3; k++) { const j = m.weld[f[t + k]]; if (!sum.has(j)) sum.set(j, new THREE.Vector3()); sum.get(j).add(b); } }
  for (const r of m.rows) { const v = sum.get(m.weld[r.i]); if (v && v.lengthSq() > 1e-18) { a.copy(v).normalize(); m.nor.setXYZ(r.i, a.x, a.y, a.z); } }
}

/** 띠의 점마다 단면 자리(o: 두께 방향, w: 폭 방향, 각각 -1~1)와 손등에서 끝까지의 비율(t)을 적어 둔다. 편 손은 이 자리를 새 단면에 그대로 얹어 만든다 */
function section(m) {
  const own = (r) => (m.boxy ? r.along / m.R : r.th), off = (r) => (m.boxy ? r.off : r.r), N = 14;
  for (const thumb of [false, true]) {
    const part = m.rows.filter((r) => own(r) < 0 === thumb), long = Math.max(1e-6, ...part.map((r) => Math.abs(own(r)))), lo = new Array(N + 1).fill(Infinity), hi = new Array(N + 1).fill(-Infinity);
    for (const r of part) { r.t = Math.abs(own(r)) / long; const c = Math.round(r.t * N); for (const j of [c - 1, c, c + 1]) if (j >= 0 && j <= N) { lo[j] = Math.min(lo[j], off(r)); hi[j] = Math.max(hi[j], off(r)); } }
    for (const r of part) { const x = r.t * N, j = Math.min(N - 1, Math.floor(x)), u = x - j, a = lo[j] + (lo[j + 1] - lo[j]) * u, b = hi[j] + (hi[j + 1] - hi[j]) * u; r.o = Math.max(-1, Math.min(1, (2 * off(r) - a - b) / Math.max(1e-6, b - a))); r.w = (r.z - m.zmid) / m.wide; }
  }
}
/** 편 손: 손목에서 곧게 뻗은 납작한 손바닥과, 앞쪽 가장자리에서 비스듬히 갈라지는 엄지(손목 좌표, x 는 손등 쪽이 +) */
function open(m, r, thumb, curl, out) {
  const W = m.wide, L = m.long, up = m.top, t = r.t, h = ease(t / 0.16), side = thumb ? -1 : 1;
  let y = up - (up + L * (thumb ? 0.6 : 1)) * t, z = r.w * W, T = W * (0.5 - 0.14 * ease((-y / L) / 0.35) - 0.1 * ease((-y / L - 0.35) / 0.65)), x = 0;
  const down = Math.max(0, -y / L); x -= curl * L * down * down;
  if (thumb) { const e = ease((t - 0.1) / 0.45); z = W * (r.w * (1 - 0.62 * e) + e * (0.5 + 0.62 * down)); T *= 0.86 - 0.1 * e; const tip = ease((t - 0.72) / 0.28); y += tip * 0.05 * L * r.w * r.w; }
  else { const tip = ease((t - 0.72) / 0.28); z *= 0.94 + 0.06 * ease(down / 0.4) - 0.14 * tip; y += tip * L * (0.1 * r.w * r.w + 0.03 * r.o * r.o); }
  return out.set((x + side * Math.sin((h * Math.PI) / 2) * r.o * T) * m.g + m.cx, y + Math.cos((h * Math.PI) / 2) * r.o * T * 0.5, z + m.zmid);
}

export function createHands(root, master) {
  const list = [];
  root.traverse((o) => {
    if (!o.isMesh || !/_(m|s)_hands?(_[LR])?(_\d+)?$/.test(`${o.name}`) && !/_(m|s)_hands?(_[LR])?$/.test(`${o.parent?.name}`)) return;
    const n = o.geometry.attributes.position.count, side = /_hand_([LR])/.exec(`${o.name} ${o.parent?.name}`)?.[1];
    o.geometry = o.geometry.clone();
    const geo = o.geometry, pos = geo.attributes.position, nor = geo.attributes.normal, { piece, weld, near } = pieces(geo, n);
    for (const s of side ? [side] : ['L', 'R']) {
      // 손목 좌표계로 옮기는 행렬: 스킨 메시는 뼈의 기준 행렬, 아니면 그대로
      const bone = o.isSkinnedMesh ? o.skeleton.bones.findIndex((b) => b.name.endsWith(`_j_wrist_${s}`)) : -1;
      if (o.isSkinnedMesh && bone < 0) continue;
      const to = bone >= 0 ? o.skeleton.boneInverses[bone].clone().multiply(o.bindMatrix) : new THREE.Matrix4(), back = to.clone().invert(), turn = new THREE.Matrix3().setFromMatrix4(to), unturn = new THREE.Matrix3().setFromMatrix4(back);
      const own = []; for (let i = 0; i < n; i++) { if (bone < 0) { own.push(i); continue; } let w = 0; for (let k = 0; k < 4; k++) if (geo.attributes.skinIndex.getComponent(i, k) === bone) w += geo.attributes.skinWeight.getComponent(i, k); if (w > 0.5) own.push(i); }
      const p = own.map((i) => new THREE.Vector3().fromBufferAttribute(pos, i).applyMatrix4(to)), q = own.map((i) => new THREE.Vector3().fromBufferAttribute(nor, i).applyMatrix3(turn).normalize());
      // 손목 고리(작은 덩어리)는 빼고 가장 낮은 점이 있는 덩어리만 휜다
      const lowest = own[p.reduce((b, v, i) => (v.y < p[b].y ? i : b), 0)], use = own.map((i) => piece[i] === piece[lowest]);
      const hand = p.filter((_, i) => use[i]), g = s === 'R' ? -1 : 1; // 손가락은 몸 바깥쪽(R 은 -x)
      const xs = hand.map((v) => v.x), low = Math.min(...hand.map((v) => v.y)), out = (Math.max(...xs) - Math.min(...xs)) / 2, cx = (Math.max(...xs) + Math.min(...xs)) / 2;
      const cy = low + out * 0.98, hole = Math.min(...hand.map((v) => Math.hypot(v.x - cx, v.y - cy))), R = (out + Math.min(hole, out * 0.45)) / 2;
      const rows = []; p.forEach((v, i) => { if (!use[i]) return; const x = (v.x - cx) * g, y = v.y - cy, th = Math.atan2(x, y); rows.push({ i: own[i], th, r: Math.hypot(x, y) - R, z: v.z, n: q[i].clone().set(q[i].x * g, q[i].y, q[i].z), }); });
      // 각도는 손등에서 면을 따라 걸어가며 센다: 손가락 끝이 맨 아래를 지나 안쪽까지 와도 엄지와 섞이지 않는다
      const node = new Map(rows.map((r) => [weld[r.i], r])), seen = new Set(), top = rows.reduce((m, r) => (Math.abs(r.th) + Math.abs(r.r) < Math.abs(m.th) + Math.abs(m.r) ? r : m)), queue = [weld[top.i]];
      const angle = new Map(rows.map((r) => [weld[r.i], r.th])); seen.add(queue[0]);
      for (let k = 0; k < queue.length; k++) for (const j of near.get(queue[k]) ?? []) {
        if (seen.has(j) || !node.has(j)) continue;
        const d = node.get(j).th - node.get(queue[k]).th; seen.add(j); queue.push(j); angle.set(j, angle.get(queue[k]) + Math.atan2(Math.sin(d), Math.cos(d)));
      }
      for (const r of rows) r.th = angle.get(weld[r.i]);
      const boxy = spine(rows, R, weld, near);
      const zmid = (Math.min(...rows.map((r) => r.z)) + Math.max(...rows.map((r) => r.z))) / 2;
      list.push({ side: s, pos, nor, rows, cx, cy, R, g, back, unturn, zmid, wide: (Math.max(...rows.map((r) => r.z)) - Math.min(...rows.map((r) => r.z))) / 2, geo, weld, boxy, last: '', ...openHand(master, s), lift: (o.userData.lift ?? o.parent?.userData.lift ?? LIFT) * R });
      // 손목 고리도 소매 속으로 올려 손과 소매 사이에 틈이 없게 한다
      p.forEach((v, i) => { if (!use[i]) { v.y += list[list.length - 1].lift; v.applyMatrix4(back); pos.setXYZ(own[i], v.x, v.y, v.z); } });
    }
    pos.setUsage(THREE.DynamicDrawUsage); nor.setUsage(THREE.DynamicDrawUsage); o.frustumCulled = false;
  });
  if (!list.length) return null;
  const STEPS = 60, SPAN = Math.PI * 1.25, v = new THREE.Vector3();
  /** 손등에서 시작해 곡률을 따라 그린 선: 자리와 방향 */
  function curve(k, R, bendTo, reach) {
    const P = [[0, R, 0]], H = [0]; let x = 0, y = R, h = 0; const ds = (SPAN * R) / STEPS;
    for (let i = 1; i <= STEPS; i++) { const th = (i / STEPS) * SPAN, w = ease((th - PALM * 0.7) / (PALM * 0.7)), c = (k.palm * (1 - w) + bendTo * w) / R, len = ds * (1 + (reach - 1) * w); h += c * len; const m = h - (c * len) / 2; x += Math.cos(m) * len; y -= Math.sin(m) * len; P.push([x, y]); H.push(h); }
    return { P, H };
  }
  for (const m of list) { section(m); m.top = Math.max(0.02, m.lift + m.cy + m.R * 0.9); }
  const flatHand = new THREE.Vector3();
  /** 그 모양 그대로 폈을 때 한도에 맞추려면 손목 아래를 얼마나 줄여야 하나 */
  const measure = (m) => {
    m.short = Object.fromEntries(Object.keys(REACH).map((id) => [id, 1]));
    for (const id of Object.keys(REACH)) {
      m.last = '';
      pose(m, ['fist', 'flat', 'point', 'palm'].map((n) => (n === id ? 1 : 0)));
      m.short[id] = Math.min(1, (m.over + REACH[id] * m.fore) / Math.max(1e-6, -m.low));
    }
    m.last = '';
  };
  const pose = (m, [fist, flat, point, palm = 0]) => {
    const key = [fist, flat, point, palm].map((x) => x.toFixed(3)).join();
    if (key === m.last) return;
    m.last = key;
    const total = Math.max(1, fist + flat + point + palm), w = { fist: fist / total, flat: flat / total, point: point / total, palm: palm / total }, k = {};
    w.rest = 1 - w.fist - w.flat - w.point - w.palm;
    for (const n of KEYS) k[n] = Object.entries(w).reduce((s, [id, x]) => s + x * SHAPES[id][n], 0);
    const small = w.rest + Object.keys(REACH).reduce((x, id) => x + w[id] * m.short[id], 0); m.low = 0;
    const act = 1 - w.rest; if (m.boxy && act > 0) for (const n of KEYS) k[n] = (k[n] - w.rest * SHAPES.rest[n]) / act; // 각진 손은 원래 모양과 새 모양 사이를 바로 잇는다
    const A = curve(k, m.R, k.finger, k.reach), B = curve(k, m.R, k.thumb, k.tip), sx = -k.shift * m.R;
    for (const r of m.rows) {
      const own = m.boxy ? r.along / m.R : r.th, thumb = own < 0, a = Math.min(SPAN, Math.abs(own)), C = thumb ? B : A, f = (a / SPAN) * STEPS, j = Math.min(STEPS - 1, Math.floor(f)), u = f - j;
      const x = C.P[j][0] + (C.P[j + 1][0] - C.P[j][0]) * u, y = C.P[j][1] + (C.P[j + 1][1] - C.P[j][1]) * u, h = C.H[j] + (C.H[j + 1] - C.H[j]) * u, past = ease((a - PALM * 0.75) / 0.9);
      const thick = 1 - k.thick * past * (thumb ? 0.6 : 1), thin = 1 - k.thin * (thumb ? 0 : past);
      // 선에서 벗어난 만큼은 선의 바깥 방향으로 다시 얹는다
      const rr = m.boxy ? r.off : r.r, side = thumb ? -1 : 1, nx = Math.sin(h), ny = Math.cos(h);
      v.set((x + nx * rr * thick) * side + sx * ease(a / PALM), y + ny * rr * thick, m.zmid + (r.z - m.zmid) * thin);
      if (k.slim > 0 && v.x < 0) { const c = 0.5 * m.R; v.x += k.slim * (-c * (1 - Math.exp(v.x / c)) - v.x); } // 엄지 쪽을 납작하게
      if (m.boxy) { v.x = r.x + (v.x - r.x) * act; v.y = r.y + (v.y - r.y) * act; }
      v.y += m.lift * ease((v.y / m.R - 0.15) / 0.95); // 손등 위쪽만 소매 속까지 늘인다(쥐는 자리는 그대로)
      v.set(v.x * m.g + m.cx, v.y + m.cy, v.z); if (v.y < 0) v.y *= small; if (k.side > 0) v.lerp(open(m, r, thumb, k.curl, flatHand), k.side); if (v.y < m.low) m.low = v.y; v.applyMatrix4(m.back); m.pos.setXYZ(r.i, v.x, v.y, v.z);
      const d = (h - a) * side, cos = Math.cos(d), sin = Math.sin(d); // 법선도 선이 돈 만큼 돌린다
      v.set((r.n.x * cos + r.n.y * sin) * m.g, (-r.n.x * sin + r.n.y * cos) / small, r.n.z).applyMatrix3(m.unturn).normalize(); m.nor.setXYZ(r.i, v.x, v.y, v.z);
    }
    if ((m.boxy && act > 0) || k.slim > 0 || k.side > 0) refresh(m);
    m.pos.needsUpdate = true; m.nor.needsUpdate = true;
  };
  list.forEach(measure);
  return { update(hands) { for (const m of list) pose(m, hands[m.side]); } };
}
