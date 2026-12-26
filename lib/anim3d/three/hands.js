// 손 모양: 집게 모양(C자) 손을 그 자리에서 휘어 주먹·편 손·가리키는 손을 만든다. MASTER 의 형상 파일은 바꾸지 않는다.
// C 자는 손등에서 시작해 한쪽은 손가락, 다른 쪽은 엄지로 이어지는 띠다. 띠의 가운데 선을 다른 곡률로 다시 그리고 점마다 그 선에 다시 얹는다.
import * as THREE from 'three';

// 곡률 배수(1 이면 원래 모양). finger·thumb: 손바닥을 지난 뒤의 굽힘, reach: 길이, thin: 끝으로 갈수록 가늘어지는 정도, shift: 가운데로 당기는 양(반지름 비율)
const SHAPES = {
  rest: { palm: 1, finger: 1, thumb: 1, reach: 1, tip: 1, thin: 0, thick: 0, shift: 0 },
  fist: { palm: 1.02, finger: 1.75, thumb: 1.5, reach: 0.98, tip: 0.92, thin: 0, thick: 0, shift: 0 },
  flat: { palm: 1.12, finger: 0.12, thumb: 0.45, reach: 0.92, tip: 0.5, thin: 0.08, thick: 0.34, shift: 0.62 },
  point: { palm: 1.16, finger: 0.02, thumb: 1.7, reach: 1.12, tip: 0.9, thin: 0.52, thick: 0.42, shift: 0.5 },
};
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
      const zmid = (Math.min(...rows.map((r) => r.z)) + Math.max(...rows.map((r) => r.z))) / 2;
      list.push({ side: s, pos, nor, rows, cx, cy, R, g, back, unturn, zmid, geo, last: '', lift: (o.userData.lift ?? o.parent?.userData.lift ?? LIFT) * R });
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
  return {
    update(hands) {
      for (const m of list) {
        const [fist, flat, point] = hands[m.side], key = `${fist.toFixed(3)},${flat.toFixed(3)},${point.toFixed(3)}`;
        if (key === m.last) continue;
        m.last = key;
        const total = Math.max(1, fist + flat + point), w = { fist: fist / total, flat: flat / total, point: point / total }, k = {};
        w.rest = 1 - w.fist - w.flat - w.point;
        for (const n of KEYS) k[n] = Object.entries(w).reduce((s, [id, x]) => s + x * SHAPES[id][n], 0);
        const A = curve(k, m.R, k.finger, k.reach), B = curve(k, m.R, k.thumb, k.tip), sx = -k.shift * m.R;
        for (const r of m.rows) {
          const thumb = r.th < 0, a = Math.abs(r.th), C = thumb ? B : A, f = (a / SPAN) * STEPS, j = Math.min(STEPS - 1, Math.floor(f)), u = f - j;
          const x = C.P[j][0] + (C.P[j + 1][0] - C.P[j][0]) * u, y = C.P[j][1] + (C.P[j + 1][1] - C.P[j][1]) * u, h = C.H[j] + (C.H[j + 1] - C.H[j]) * u, past = ease((a - PALM * 0.75) / 0.9);
          const thick = 1 - k.thick * past * (thumb ? 0.6 : 1), thin = 1 - k.thin * (thumb ? 0 : past);
          // 선에서 벗어난 만큼은 선의 바깥 방향으로 다시 얹는다
          const side = thumb ? -1 : 1, nx = Math.sin(h), ny = Math.cos(h);
          v.set((x + nx * r.r * thick) * side + sx * ease(a / PALM), y + ny * r.r * thick, m.zmid + (r.z - m.zmid) * thin);
          v.y += m.lift * ease((v.y / m.R - 0.15) / 0.95); // 손등 위쪽만 소매 속까지 늘인다(쥐는 자리는 그대로)
          v.set(v.x * m.g + m.cx, v.y + m.cy, v.z).applyMatrix4(m.back); m.pos.setXYZ(r.i, v.x, v.y, v.z);
          const d = (h - a) * side, cos = Math.cos(d), sin = Math.sin(d); // 법선도 선이 돈 만큼 돌린다
          v.set((r.n.x * cos + r.n.y * sin) * m.g, -r.n.x * sin + r.n.y * cos, r.n.z).applyMatrix3(m.unturn).normalize(); m.nor.setXYZ(r.i, v.x, v.y, v.z);
        }
        m.pos.needsUpdate = true; m.nor.needsUpdate = true;
      }
    },
  };
}
