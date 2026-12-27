// 팔·다리의 연속 변형: 두 뼈 사이를 하나의 곡선으로 이어 각진 단면을 유지한 채 휜다.
// 관절 회전은 기존 동작이 계산한 값을 그대로 쓴다(무료 모션캡처 포함). MASTER 에서 extras.limb = 'arm' | 'leg' 로 표시한 메시만 대상이다.
import * as THREE from 'three';

const CHAIN = { arm: ['shoulder', 'elbow', 'wrist'], leg: ['hip', 'knee', 'foot'] };
// 고른 팔(원본 이미지에서 잰 값): 바깥으로 돌아선 각도(rad), 굵기 배율, 어깨에서 손목까지 가늘어지는 비율, 모서리 둥글기(굵기 비율)
const YAW = 0.24, THICK = 1.02, TAPER = 0.06, CORNER = 0.34;
const ARM = 0.6, ARM_IN = 0.62; // 연기 장면의 어깨: 팔을 들 때 자기 축을 따라 몸통 속으로 늘이는 구간(위팔 길이 비율)과 길이(팔 두께 비율)
const TUCK = { SON: 0.9 }; // 서 있을 때부터 소매 위 끝을 몸통 속에 넣어 두는 정도(원본은 소매가 어깨에서 바로 이어진다)
const TIGHT = { arm: 0.9, leg: 0.45 }; // 연기 장면에서 크게 굽힌 관절의 가운데 선 반지름(굵기 절반 비율)
const ANKLE = 0.6, HIP = 0.72; // 발목·엉덩이에서 옆 부위를 따라가는 구간(정강이·허벅지 길이 비율)
const SEAT = [0.8, 0.12]; // 허리를 숙이면 윗몸을 따라 늘어나는 엉덩이의 길이(허벅지 길이 비율): 뒤쪽, 앞쪽(배 쪽은 접히므로 짧다)
const smooth = (t) => { const c = Math.min(1, Math.max(0, t)); return c * c * (3 - 2 * c); };

/** 점마다 왼쪽(0)·오른쪽(1): 이어진 덩어리의 한가운데로 정한다(통 넓은 바지는 가운데 선을 살짝 넘는다) */
function owners(geo, bind, n) {
  const up = Int32Array.from({ length: n }, (_, i) => i), find = (i) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; }, idx = geo.index?.array ?? up.slice();
  for (let t = 0; t + 2 < idx.length; t += 3) for (const k of [1, 2]) { const a = find(idx[t]), b = find(idx[t + k]); if (a !== b) up[a] = b; }
  const sum = new Float64Array(n); for (let i = 0; i < n; i++) sum[find(i)] += bind[i * 3];
  return Uint8Array.from({ length: n }, (_, i) => (sum[find(i)] >= 0 ? 0 : 1));
}

/** 위팔과 아래팔의 굵기 차이(단차)를 없앤다. 팔은 어깨부터 손목까지 폭과 두께가 같은 곧은 상자 하나여야 한다: 양 끝 단면의 가운데를 직선으로 잇고, 어디서나 같은 폭으로 맞춘다. 원본 이미지의 비율과 방향을 따른다. 단차가 없는 팔(소매가 이어진 옷)과 원본대로 만든 팔(MASTER 의 extras.shaped)은 바꾸지 않는다 */
function even(sides, side, s, off, bind, n) {
  for (const w of [0, 1]) {
    const k = sides[w], own = [], X = (i) => bind[i * 3], Z = (i) => bind[i * 3 + 2], Y = (i) => -((bind[i * 3] - k.E.x) * k.d2.x + (bind[i * 3 + 1] - k.E.y) * k.d2.y + (bind[i * 3 + 2] - k.E.z) * k.d2.z); // 아래팔 축을 따라 잰 높이(팔꿈치 0, 위가 +)
    let min = 1, max = -1, low = 1, high = -1; for (let i = 0; i < n; i++) if (side[i] === w) { own.push(i); min = Math.min(min, s[i]); max = Math.max(max, s[i]); low = Math.min(low, Y(i)); high = Math.max(high, Y(i)); }
    if (min > -0.7 * k.l1 || max < 0.7 * k.l2) continue; // 짧은 소매·끝단은 옷의 경계이므로 그대로 둔다
    const edge = (lo, hi) => { const q = [Infinity, -Infinity, Infinity, -Infinity]; for (const i of own) { const y = Y(i); if (y > lo && y < hi) { q[0] = Math.min(q[0], X(i)); q[1] = Math.max(q[1], X(i)); q[2] = Math.min(q[2], Z(i)); q[3] = Math.max(q[3], Z(i)); } } return q; };
    let step = null;
    for (let y = -0.1; y < 0.12; y += 0.002) { const a = edge(y + 0.006, y + 0.02), b = edge(y - 0.02, y - 0.006), jump = (b[3] - b[2]) / Math.max(1e-4, a[3] - a[2]) - 1; if (jump > 0.03 && (!step || jump > step.jump)) step = { y, jump, a, b }; }
    if (!step) continue;
    // 양 끝 단면의 가운데와 굵기를 재고, 그 사이의 모든 점을 곧은 상자 위에 다시 얹는다. 어깨 끝까지 모서리 둥글기가 같아야 어깨가 가늘어 보이지 않는다
    const section = (y) => { const q = edge(y - 0.012, y + 0.012); return [(q[0] + q[1]) / 2, (q[2] + q[3]) / 2, (q[1] - q[0]) / 2, (q[3] - q[2]) / 2]; };
    const top = high - 0.3 * k.l1, end = low + 0.25 * k.l2, A = section(top), B = section(end), thick = THICK * (A[3] + B[3]) / 2, half = (t) => thick * (1 + TAPER * (t - 0.5)); // 단면은 정사각형에 가깝고 어깨가 가장 굵다
    k.yaw = (w ? 1 : -1) * YAW;
    const lids = [[high, 0.42 * thick, edge(high - 0.007, high + 0.001)], [low, 0.2 * thick, edge(low - 0.001, low + 0.007)]].map(([y, round, q]) => ({ y, round, half: [(q[1] - q[0]) / 2, (q[3] - q[2]) / 2], mid: [(q[0] + q[1]) / 2, (q[2] + q[3]) / 2] }));
    for (const i of own) {
      const y = Y(i), t = (y - end) / (top - end), m = Math.min(1, Math.max(0, t)), h = half(t), cx = B[0] + (A[0] - B[0]) * t, cz = B[1] + (A[1] - B[1]) * m;
      let x = X(i) - cx, z = Z(i) - cz; const x0 = x, z0 = z, lid = lids[t > 0.5 ? 0 : 1], deep = Math.abs(lid.y - y), up = Math.max(0, 1 - deep / lid.round), inset = lid.round * (1 - Math.sqrt(Math.max(0, 1 - up * up)));
      if (deep < 0.007 && Math.abs(X(i) - lid.mid[0]) < 0.96 * lid.half[0] && Math.abs(Z(i) - lid.mid[1]) < 0.96 * lid.half[1]) { x = ((X(i) - lid.mid[0]) / lid.half[0]) * (h - lid.round); z = ((Z(i) - lid.mid[1]) / lid.half[1]) * (h - lid.round); } // 어깨 윗면·손목 쪽 면
      else {
        const H = h - inset, r = Math.max(0.2 * CORNER * h, CORNER * h - 0.6 * inset), o = H - r, e = y > step.y ? A : B; // 원래 모서리가 새 모서리로 가게 굵기를 나눠 방향을 잡는다
        x /= e[2]; z /= e[3]; const d = Math.max(1e-5, Math.hypot(x, z)), ax = Math.abs(x) / d, az = Math.abs(z) / d; // 가운데에서 그 방향으로 나가 상자 면에 닿는 거리
        let len = H / Math.max(ax, az); if (ax * len > o && az * len > o) { const b = (ax + az) * o; len = b + Math.sqrt(Math.max(0, b * b - 2 * o * o + r * r)); }
        x *= len / d; z *= len / d;
      }
      off[i * 3] += x - x0; off[i * 3 + 2] += z - z0;
    }
  }
}

/** @returns {{update():void}|null} root: 캐릭터의 루트 관절 노드, joints: MASTER 관절 목록, byName: 이름→노드 */
export function createLimbs(gltfScene, joints, byName, soft = false, waist = false) {
  const list = [];
  gltfScene.traverse((o) => { if (o.isMesh && (o.userData.limb ?? o.parent?.userData.limb)) list.push(o); });
  if (!list.length) return null;
  const node = Object.fromEntries(joints.map((j) => [j.short, byName[j.name]])), rest = {};
  for (const j of joints) { const parent = joints.find((k) => k.name === j.parent); rest[j.short] = new THREE.Vector3(...j.t).add(parent ? rest[parent.short] : new THREE.Vector3()); }
  const root = node.root, inverse = new THREE.Matrix4(), local = new THREE.Matrix4();

  // 윗옷 아래쪽의 반폭: 든 허벅지가 옷 옆으로 삐져나오지 않게 한다
  let wear = 0, hem = Infinity, front = 0; // hem·front: 서 있을 때 옷 밑단 높이와 앞면 자리(루트 기준)
  if (soft) gltfScene.traverse((o) => {
    if (!o.isMesh || list.includes(o) || !/_(torso|jacket|sweater|hem)$/.test(o.name) && !/_(torso|jacket|sweater|hem)$/.test(o.parent?.name)) return;
    const q = o.geometry.attributes.position; let lo = Infinity, hi = -Infinity; for (let i = 0; i < q.count; i++) { lo = Math.min(lo, q.getY(i)); hi = Math.max(hi, q.getY(i)); }
    for (let i = 0; i < q.count; i++) if (q.getY(i) < lo + 0.25 * (hi - lo)) wear = Math.max(wear, Math.abs(q.getX(i)));
    o.updateWorldMatrix(true, false); const m = new THREE.Matrix4().copy(root.matrixWorld).invert().multiply(o.matrixWorld), v = new THREE.Vector3();
    for (let i = 0; i < q.count; i++) if (q.getY(i) < lo + 0.25 * (hi - lo)) { v.fromBufferAttribute(q, i).applyMatrix4(m); hem = Math.min(hem, v.y); front = Math.max(front, v.z); }
  });

  const sets = list.map((mesh) => {
    const kind = mesh.userData.limb ?? mesh.parent.userData.limb, [a, b, c] = CHAIN[kind], geo = mesh.geometry, pos = geo.attributes.position, n = pos.count;
    const bind = Float32Array.from(pos.array);
    geo.setAttribute('aBind', new THREE.BufferAttribute(bind, 3)); // 질감은 펴진 자세의 좌표를 쓴다
    geo.setAttribute('aBindN', new THREE.BufferAttribute(Float32Array.from(geo.attributes.normal.array), 3));
    pos.setUsage(THREE.DynamicDrawUsage); geo.attributes.normal.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    const sides = ['L', 'R'].map((s) => {
      const A = rest[`${a}_${s}`], E = rest[`${b}_${s}`], W = rest[`${c}_${s}`], d1 = E.clone().sub(A), d2 = W.clone().sub(E), l1 = d1.length(), l2 = d2.length();
      return { kind, yaw: 0, up: `${a}_${s}`, low: `${b}_${s}`, tip: kind === 'leg' ? `${c}_${s}` : null, seat: waist && kind === 'leg' && node.torso ? 'torso' : null, base: kind === 'leg' ? 'body' : soft && node.torso ? 'torso' : null, W, E, d1: d1.normalize(), d2: d2.normalize(), l1, l2, mid: d1.clone().add(d2).normalize(), deep: 0 };
    });
    // 점마다: 어느 쪽 팔인지, 관절에서 떨어진 길이 s, 축에서 벗어난 거리
    const side = new Uint8Array(n), s = new Float32Array(n), off = new Float32Array(n * 3), v = new THREE.Vector3(), own = owners(geo, bind, n);
    for (let i = 0; i < n; i++) {
      v.fromArray(bind, i * 3); side[i] = own[i];
      const k = sides[side[i]]; v.sub(k.E); s[i] = v.dot(k.mid);
      const d = s[i] < 0 ? k.d1 : k.d2; v.addScaledVector(d, -s[i] / Math.max(0.5, d.dot(k.mid))); v.toArray(off, i * 3);
      if (Math.abs(s[i]) < 0.36 * k.l1) k.deep = Math.max(k.deep, Math.abs(v.z));
    }
    if (soft && kind === 'arm' && !(mesh.userData.shaped ?? mesh.parent.userData.shaped)) even(sides, side, s, off, bind, n);
    // 팔꿈치 앞에서 끝나는 반팔 소매: 접힌 자리에서 팔 쪽으로 조금 더 들어가 틈이 보이지 않게 한다
    let end = -1, top = 1; for (let i = 0; i < n; i++) { const u = s[i] / sides[side[i]].l2; end = Math.max(end, u); top = Math.min(top, u); }
    const cover = soft && kind === 'arm' && end < 0.45 ? 0.024 : 0;
    // 소매 끝에 붙은 단: 소매 속에 숨는 위쪽 가장자리가 겉으로 비치지 않게 살짝 줄인다
    if (soft && kind === 'arm' && top > 0.2) for (let i = 0; i < n; i++) { const k = 1 - 0.05 * (1 - smooth((s[i] / sides[side[i]].l2 - top) / 0.1)); off[i * 3] *= k; off[i * 3 + 1] *= k; off[i * 3 + 2] *= k; }
    return { mesh, kind, geo, pos, n, bind, sides, side, s, off, cover, last: null };
  });
  // 겹쳐 입은 옷(소매·끝단·팔)이 같은 곡선으로 휘도록 굵기를 맞춘다
  for (const kind of ['arm', 'leg']) for (const i of [0, 1]) { const own = sets.filter((m) => m.kind === kind), deep = Math.max(0.02, ...own.map((m) => m.sides[i].deep)); for (const m of own) m.sides[i].deep = deep; }

  const q1 = new THREE.Quaternion(), q2 = new THREE.Quaternion(), e1 = new THREE.Vector3(), t1 = new THREE.Vector3(), t2 = new THREE.Vector3(), bis = new THREE.Vector3(), inn = new THREE.Vector3(), sc = new THREE.Vector3(), tmp = new THREE.Vector3();
  const STEPS = 64;
  /** 한쪽 팔다리의 곡선 표: 자리·회전·안쪽으로 눌릴 수 있는 깊이 */
  function solve(k) {
    local.multiplyMatrices(inverse, node[k.up].matrixWorld).decompose(tmp, q1, sc);
    local.multiplyMatrices(inverse, node[k.low].matrixWorld).decompose(e1, q2, sc);
    if (q1.dot(q2) < 0) q2.set(-q2.x, -q2.y, -q2.z, -q2.w);
    t1.copy(k.d1).applyQuaternion(q1); t2.copy(k.d2).applyQuaternion(q2);
    const bend = Math.acos(Math.min(1, Math.max(-1, t1.dot(t2)))), half = (Math.PI - bend) / 2;
    const rest0 = Math.acos(Math.min(1, k.d1.dot(k.d2)));
    // 많이 굽을수록 더 긴 구간에 나눠 휜다. 관절 끝(손목·발목)은 건드리지 않는다
    const L = Math.min(Math.max(soft ? 0.09 : 0.13, (k.deep * (soft ? 1.5 + (TIGHT[k.kind] - 1.5) * smooth((bend - 0.45) / 1.1) : 1.02)) / Math.tan(Math.max(half, 0.35))), 0.92 * Math.min(k.l1, k.l2)); // soft: 조금 굽힐 때는 긴 구간에 나눠 둥글게, 많이 굽힐수록 관절에 모아 굽힌다(바깥쪽이 부채처럼 부풀지 않는다)
    bis.copy(t1).add(t2).normalize(); inn.copy(t2).sub(t1); if (inn.lengthSq() < 1e-8) inn.set(0, 0, 1); inn.normalize();
    // 가운데 점에 무게를 준 곡선: 바깥 모서리가 둥근 호스가 아니라 각진 팔꿈치·무릎으로 남는다
    const P = new Float32Array((STEPS + 1) * 3), Q = [], T = [], a = e1.clone().addScaledVector(t1, -L), b = e1.clone().addScaledVector(t2, L), d = new THREE.Vector3(), x = new THREE.Vector3(), y = new THREE.Vector3(), W = 1 + (soft ? 0.12 : 0.7) * smooth(bend / 0.7);
    const at = (t, to) => { const u = 1 - t, m = 2 * W * u * t, k = u * u + m + t * t; return to.copy(a).multiplyScalar(u * u).addScaledVector(e1, m).addScaledVector(b, t * t).divideScalar(k); };
    for (let i = 0; i <= STEPS; i++) {
      const t = i / STEPS, h = 0.004, c = Math.min(1 - h, Math.max(h, t));
      at(t, x).toArray(P, i * 3);
      at(c + h, x); at(c - h, y); d.copy(x).sub(y).multiplyScalar(0.5 / h);
      const turn = bend < 1e-4 ? t : Math.acos(Math.min(1, Math.max(-1, d.dot(t1) / Math.max(d.length(), 1e-9)))) / bend;
      const u = Math.min(1, Math.max(0, turn)), q = q1.clone().slerp(q2, u);
      // 단면이 늘 곡선에 수직이게 바로잡는다: 옆으로 벌어진 팔을 굽혀도 두 마디가 같은 면에서 만난다
      T.push(d.normalize().clone()); Q.push(new THREE.Quaternion().setFromUnitVectors(x.copy(k.d1).lerp(k.d2, u).normalize().applyQuaternion(q), d).multiply(q));
    }
    const side = (t) => inn.clone().addScaledVector(t, -inn.dot(t)).normalize(); // 위·아래 마디에서 본 접히는 쪽
    const hip = k.base ? { at: tmp.setFromMatrixPosition(local.multiplyMatrices(inverse, node[k.up].matrixWorld)).clone(), turn: new THREE.Quaternion().setFromRotationMatrix(local.multiplyMatrices(inverse, node[k.base].matrixWorld)).multiply(q1.clone().invert()) } : null;
    // 다리를 많이 들수록 엉덩이에서 짧게 꺾는다: 앉았을 때 허벅지 앞면이 꺼지지 않는다
    if (hip) { hip.mid = tmp.setFromMatrixPosition(local.multiplyMatrices(inverse, node[k.base].matrixWorld)).sub(hip.at).clone(); hip.up = tmp.copy(t1).applyQuaternion(hip.turn).negate().clone(); hip.lat = new THREE.Vector3(1, 0, 0).applyQuaternion(new THREE.Quaternion().setFromRotationMatrix(local.multiplyMatrices(inverse, node[k.base].matrixWorld))); hip.ahead = new THREE.Vector3(0, 0, 1).applyQuaternion(new THREE.Quaternion().setFromRotationMatrix(local)); hip.raise = smooth(2 * Math.acos(Math.min(1, Math.abs(hip.turn.w))) / 0.9 - 0.25); hip.hem = hem - rest[k.up].y; hip.front = front - rest[k.up].z; hip.to = t1.clone().sub(tmp.copy(t1).applyQuaternion(hip.turn)); hip.to.addScaledVector(t1, -hip.to.dot(t1)); if (hip.to.lengthSq() > 1e-6) hip.to.normalize().multiplyScalar(1 / k.deep); hip.span = HIP * k.l1 + (soft ? (Math.min(1.05 * k.deep, HIP * k.l1) - HIP * k.l1) * smooth((2 * Math.acos(Math.min(1, Math.abs(hip.turn.w))) - 0.4) / 0.9) : 0); }
    // 어깨: 팔을 들면 팔 끝 상자의 모서리만 몸통에 닿아 틈이 벌어진다. 든 만큼 위팔 끝을 제 축 방향으로만 늘여 몸통 속에 넣는다. 옆으로 밀거나 휘지 않으므로 팔의 폭과 곧은 모양은 그대로다
    const into = hip && k.base === 'torso' ? t1.clone().multiplyScalar(-k.deep * ARM_IN * Math.max(TUCK[root.name.split('_')[0]] ?? 0, smooth(2 * Math.acos(Math.min(1, Math.abs(hip.turn.w))) / 1.2))) : null;
    // 숙인 윗몸이 골반에서 움직인 만큼(서 있는 자세 기준). 엉덩이 위쪽 가장자리는 늘 옷 밑단에 붙어 있고, 그 아래가 늘어난다
    let seat = null; if (k.seat) { const at = (n) => new THREE.Matrix4().multiplyMatrices(inverse, node[n].matrixWorld), was = new THREE.Matrix4().makeTranslation(rest.torso.x - rest.body.x, rest.torso.y - rest.body.y, rest.torso.z - rest.body.z); seat = at('torso').multiply(at('body').multiply(was).invert()); if (seat.elements.every((e, i) => Math.abs(e - (i % 5 ? 0 : 1)) < 1e-5)) seat = null; }
    const cloth = k.seat && wear && hip ? { from: new THREE.Matrix4().multiplyMatrices(inverse, node.torso.matrixWorld).multiply(new THREE.Matrix4().makeTranslation(-rest.torso.x, -rest.torso.y, -rest.torso.z)).invert(), lat: new THREE.Vector3(1, 0, 0).transformDirection(new THREE.Matrix4().multiplyMatrices(inverse, node.torso.matrixWorld)) } : null;
    return { L, P, Q, T, seat, cloth, hip: into ? null : hip, into, mid: Q[STEPS / 2], lat: new THREE.Vector3().crossVectors(bis, inn), up: side(t1), low: side(t2), e: e1.clone(), q1: q1.clone(), q2: q2.clone(), bis: bis.clone(), inn: inn.clone(), bend: Math.max(0, bend - rest0), foot: k.tip ? local.multiplyMatrices(inverse, node[k.tip].matrixWorld).clone() : null, key: [...q1, ...q2, ...e1, ...(k.tip ? node[k.tip].quaternion : []), ...(k.base ? node[k.base].quaternion : []), ...(k.seat ? [...node[k.seat].quaternion, ...node[k.seat].position] : [])].map((z) => z.toFixed(5)).join() };
  }

  const o = new THREE.Vector3(), p = new THREE.Vector3(), flat = new THREE.Vector3(), c = new THREE.Vector3(), qa = new THREE.Quaternion();
  function update() {
    root.updateMatrixWorld(true); inverse.copy(root.matrixWorld).invert();
    const cache = {};
    // 팔 상자는 펴져 있을 때 바깥으로 돌아서 있고(원본의 서 있는 모습), 굽힐수록 팔꿈치가 접히는 방향에 맞춰 돌아온다
    const from = (m, i, K, k) => { o.fromArray(m.off, i * 3); return K.yaw ? o.applyAxisAngle(K.mid, K.yaw * (1 - smooth(k.bend / 0.9))) : o; };
    for (const m of sets) {
      const S = m.sides.map((k) => (cache[`${k.up}${k.deep.toFixed(3)}`] ??= solve(k))), key = S.map((x) => x.key).join('|');
      if (key === m.last) continue;
      m.last = key;
      const out = m.pos.array;
      for (let i = 0; i < m.n; i++) {
        const k = S[m.side[i]], K = m.sides[m.side[i]], s = m.s[i]; from(m, i, K, k);
        const low = s > 0; let in0;
        if (Math.abs(s) >= k.L) { o.applyQuaternion(low ? k.q2 : k.q1); in0 = o.dot(low ? k.low : k.up); p.copy(o).addScaledVector(tmp.copy(low ? K.d2 : K.d1).applyQuaternion(low ? k.q2 : k.q1), s).add(k.e); }
        else {
          const f = ((s / k.L + 1) / 2) * STEPS, j = Math.min(STEPS - 1, Math.floor(f)), w = f - j;
          qa.copy(k.Q[j]).slerp(k.Q[j + 1], w); o.applyQuaternion(qa); tmp.copy(k.T[j]).lerp(k.T[j + 1], w).normalize();
          c.set(k.P[j * 3] * (1 - w) + k.P[j * 3 + 3] * w, k.P[j * 3 + 1] * (1 - w) + k.P[j * 3 + 4] * w, k.P[j * 3 + 2] * (1 - w) + k.P[j * 3 + 5] * w); p.copy(c).add(o);
          in0 = flat.copy(k.inn).addScaledVector(tmp, -k.inn.dot(tmp)).normalize().dot(o);
          // 바깥쪽은 곡선을 따라 둥글게, 접히는 안쪽은 두 마디의 평평한 면 방향을 지킨다(찌그러짐 방지)
          if (in0 > 0) p.lerp(flat.copy(low ? k.low : k.up).multiplyScalar(in0).addScaledVector(k.lat, o.dot(k.lat)).add(c), smooth(in0 / (0.7 * K.deep)) * smooth(k.bend / 0.35));
        }
        if (k.into && s < (ARM - 1) * K.l1) p.addScaledVector(k.into, 1 - smooth((s + K.l1) / (ARM * K.l1)));
        // 허벅지 위쪽은 골반에서 부드럽게 꺾여 나온다(다리를 들어도 모서리가 옷 밖으로 솟지 않는다)
        if (k.hip && s < k.hip.span - K.l1) {
          const span = soft ? k.hip.span * (1 - 0.68 * smooth(0.3 + 0.9 * tmp.fromArray(m.off, i * 3).applyQuaternion(k.q1).dot(k.hip.to))) : k.hip.span; // 접히는 쪽(배 쪽)은 곧은 채로 옷 속에서 만난다
          p.sub(k.hip.at).applyQuaternion(qa.identity().slerp(k.hip.turn, 1 - smooth((s + K.l1) / span)));
          // 다리를 들면 옷 밑단 위·옷 앞면 뒤에 있는 부분만 옷 속에 넣는다(비스듬히 스쳐 톱니가 생기지 않게)
          const over = soft && wear && !k.cloth ? p.dot(k.hip.up) : 0, bare = over - k.hip.hem;
          if (over > 0 || (soft && wear && !k.cloth && k.hip.raise > 0 && bare > -0.07)) { const x = tmp.copy(p).sub(k.hip.mid).dot(k.hip.lat), far = Math.abs(x) - wear + 0.014 + 0.008 * k.hip.raise; if (far > 0) p.addScaledVector(k.hip.lat, -Math.sign(x) * far * THREE.MathUtils.lerp(smooth(over / 0.05) * (1 - smooth(((s + K.l1) / k.hip.span) ** 2)), smooth(bare / 0.06 + 1.17) * (1 - smooth((p.dot(k.hip.ahead) - k.hip.front + 0.004) / 0.05)), k.hip.raise)); }
          p.add(k.hip.at);
        }
        if (k.seat && s < 0) {
          const back = smooth(0.5 - (0.7 * m.bind[i * 3 + 2]) / K.deep), w = 1 - smooth((s + K.l1) / ((SEAT[1] + (SEAT[0] - SEAT[1]) * back) * K.l1));
          if (w > 0) p.lerp(tmp.copy(p).applyMatrix4(k.seat), w);
        }
        if (k.cloth && k.hip.raise > 0 && s < 0) { // 윗옷은 윗몸을 따라 움직인다: 든 허벅지에서 옷 밑단 위·앞면 뒤에 있는 부분은 옷 속으로 들어간다
          const x = tmp.copy(p).applyMatrix4(k.cloth.from), far = Math.abs(x.x) - wear + 0.022;
          if (far > 0) p.addScaledVector(k.cloth.lat, -Math.sign(x.x) * far * smooth((x.y - hem) / 0.05 + 0.8) * (1 - smooth((x.z - front + 0.004) / 0.05)) * k.hip.raise);
        }
        // 위아래가 서로 파고들지 않게 접힌 면(이등분면)에서 만난다. 맞닿는 입술은 살짝 둥글다
        if (k.bend > 0.02) {
          const inside = tmp.copy(p).sub(k.e).dot(k.inn);
          if (inside > 0) {
            const g = tmp.dot(k.bis) * (low ? 1 : -1), r = 0.024 * smooth(in0 / K.deep * 2.5 - 1.5) * smooth(k.bend / 0.5) * (m.cover ? 0 : 1), gap = m.cover ? -m.cover * smooth(k.bend / 0.8) : 0.0004;
            const to = r < 1e-5 ? Math.max(g, gap) : gap + 0.5 * (g - gap + Math.sqrt((g - gap) ** 2 + r * r)); // 모서리가 둥근 최댓값
            p.addScaledVector(k.bis, (low ? 1 : -1) * (to - g));
            // 두 마디의 옆면이 어긋나 턱이 생기지 않게 접힌 면으로 갈수록 가운데 방향으로 모은다
            if (Math.abs(s) < k.L) p.addScaledVector(k.lat, (from(m, i, K, k).applyQuaternion(k.mid).dot(k.lat) - p.dot(k.lat) + k.e.dot(k.lat)) * smooth(1 - to / 0.09) * smooth(inside / 0.05) * smooth(k.bend / 0.5));
          }
        }
        // 바지 끝·발목은 발을 따라간다(발이 꺾여도 이음새가 벌어지지 않는다)
        if (k.foot && s > K.l2 * (1 - ANKLE)) p.lerp(tmp.fromArray(m.bind, i * 3).sub(K.W).applyMatrix4(k.foot), smooth((s / K.l2 - 1 + ANKLE) / ANKLE));
        p.toArray(out, i * 3);
      }
      m.pos.needsUpdate = true;
      m.geo.computeVertexNormals();
      m.geo.attributes.normal.needsUpdate = true;
    }
  }
  return { update, meshes: list };
}
