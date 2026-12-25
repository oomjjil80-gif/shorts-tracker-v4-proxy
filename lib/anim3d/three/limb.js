// 팔·다리의 연속 변형: 두 뼈 사이를 하나의 곡선으로 이어 각진 단면을 유지한 채 휜다.
// 관절 회전은 기존 동작이 계산한 값을 그대로 쓴다(무료 모션캡처 포함). MASTER 에서 extras.limb = 'arm' | 'leg' 로 표시한 메시만 대상이다.
import * as THREE from 'three';

const CHAIN = { arm: ['shoulder', 'elbow', 'wrist'], leg: ['hip', 'knee', 'foot'] };
const ANKLE = 0.2;
const smooth = (t) => { const c = Math.min(1, Math.max(0, t)); return c * c * (3 - 2 * c); };

/** @returns {{update():void}|null} root: 캐릭터의 루트 관절 노드, joints: MASTER 관절 목록, byName: 이름→노드 */
export function createLimbs(gltfScene, joints, byName) {
  const list = [];
  gltfScene.traverse((o) => { if (o.isMesh && (o.userData.limb ?? o.parent?.userData.limb)) list.push(o); });
  if (!list.length) return null;
  const node = Object.fromEntries(joints.map((j) => [j.short, byName[j.name]])), rest = {};
  for (const j of joints) { const parent = joints.find((k) => k.name === j.parent); rest[j.short] = new THREE.Vector3(...j.t).add(parent ? rest[parent.short] : new THREE.Vector3()); }
  const root = node.root, inverse = new THREE.Matrix4(), local = new THREE.Matrix4();

  const sets = list.map((mesh) => {
    const kind = mesh.userData.limb ?? mesh.parent.userData.limb, [a, b, c] = CHAIN[kind], geo = mesh.geometry, pos = geo.attributes.position, n = pos.count;
    const bind = Float32Array.from(pos.array);
    geo.setAttribute('aBind', new THREE.BufferAttribute(bind, 3)); // 질감은 펴진 자세의 좌표를 쓴다
    geo.setAttribute('aBindN', new THREE.BufferAttribute(Float32Array.from(geo.attributes.normal.array), 3));
    pos.setUsage(THREE.DynamicDrawUsage); geo.attributes.normal.setUsage(THREE.DynamicDrawUsage);
    mesh.frustumCulled = false;
    const sides = ['L', 'R'].map((s) => {
      const A = rest[`${a}_${s}`], E = rest[`${b}_${s}`], W = rest[`${c}_${s}`], d1 = E.clone().sub(A), d2 = W.clone().sub(E), l1 = d1.length(), l2 = d2.length();
      return { up: `${a}_${s}`, low: `${b}_${s}`, tip: kind === 'leg' ? `${c}_${s}` : null, W, E, d1: d1.normalize(), d2: d2.normalize(), l1, l2, mid: d1.clone().add(d2).normalize(), deep: 0 };
    });
    // 점마다: 어느 쪽 팔인지, 관절에서 떨어진 길이 s, 축에서 벗어난 거리
    const side = new Uint8Array(n), s = new Float32Array(n), off = new Float32Array(n * 3), v = new THREE.Vector3();
    for (let i = 0; i < n; i++) {
      v.fromArray(bind, i * 3); side[i] = v.x >= 0 ? 0 : 1;
      const k = sides[side[i]]; v.sub(k.E); s[i] = v.dot(k.mid);
      const d = s[i] < 0 ? k.d1 : k.d2; v.addScaledVector(d, -s[i] / Math.max(0.5, d.dot(k.mid))); v.toArray(off, i * 3);
      if (Math.abs(s[i]) < 0.12) k.deep = Math.max(k.deep, Math.abs(v.z));
    }
    return { mesh, geo, pos, n, bind, sides, side, s, off, last: null };
  });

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
    const L = Math.min(Math.max(0.13, (k.deep * 1.02) / Math.tan(Math.max(half, 0.35))), 0.92 * Math.min(k.l1, k.l2));
    bis.copy(t1).add(t2).normalize(); inn.copy(t2).sub(t1); if (inn.lengthSq() < 1e-8) inn.set(0, 0, 1); inn.normalize();
    // 가운데 점에 무게를 준 곡선: 바깥 모서리가 둥근 호스가 아니라 각진 팔꿈치·무릎으로 남는다
    const P = new Float32Array((STEPS + 1) * 3), Q = [], R = new Float32Array(STEPS + 1), a = e1.clone().addScaledVector(t1, -L), b = e1.clone().addScaledVector(t2, L), d = new THREE.Vector3(), x = new THREE.Vector3(), y = new THREE.Vector3(), W = 1 + 0.7 * smooth(bend / 0.7);
    const at = (t, to) => { const u = 1 - t, m = 2 * W * u * t, k = u * u + m + t * t; return to.copy(a).multiplyScalar(u * u).addScaledVector(e1, m).addScaledVector(b, t * t).divideScalar(k); };
    for (let i = 0; i <= STEPS; i++) {
      const t = i / STEPS, h = 0.004, c = Math.min(1 - h, Math.max(h, t));
      at(t, x).toArray(P, i * 3);
      at(c + h, x); at(c - h, y); d.copy(x).sub(y).multiplyScalar(0.5 / h);
      const dd = x.add(y).addScaledVector(at(c, y), -2).multiplyScalar(1 / (h * h)), speed = d.length(), turn = bend < 1e-4 ? t : Math.acos(Math.min(1, Math.max(-1, d.dot(t1) / Math.max(speed, 1e-9)))) / bend;
      R[i] = bend < 1e-3 ? 1e3 : speed ** 3 / Math.max(1e-9, y.crossVectors(d, dd).length());
      Q.push(q1.clone().slerp(q2, Math.min(1, Math.max(0, turn))));
    }
    return { L, P, Q, R, e: e1.clone(), q1: q1.clone(), q2: q2.clone(), bis: bis.clone(), inn: inn.clone(), bend: Math.max(0, bend - rest0), foot: k.tip ? local.multiplyMatrices(inverse, node[k.tip].matrixWorld).clone() : null, key: [...q1, ...q2, ...e1, ...(k.tip ? node[k.tip].quaternion : [])].map((z) => z.toFixed(5)).join() };
  }

  const o = new THREE.Vector3(), p = new THREE.Vector3(), qa = new THREE.Quaternion();
  function update() {
    root.updateMatrixWorld(true); inverse.copy(root.matrixWorld).invert();
    const cache = {};
    for (const m of sets) {
      const S = m.sides.map((k) => (cache[`${k.up}${k.deep.toFixed(3)}`] ??= solve(k))), key = S.map((x) => x.key).join('|');
      if (key === m.last) continue;
      m.last = key;
      const out = m.pos.array;
      for (let i = 0; i < m.n; i++) {
        const k = S[m.side[i]], K = m.sides[m.side[i]], s = m.s[i]; o.fromArray(m.off, i * 3);
        if (Math.abs(s) >= k.L) { const low = s > 0; p.copy(o).addScaledVector(low ? K.d2 : K.d1, s).applyQuaternion(low ? k.q2 : k.q1).add(k.e); }
        else {
          const f = ((s / k.L + 1) / 2) * STEPS, j = Math.min(STEPS - 1, Math.floor(f)), w = f - j;
          qa.copy(k.Q[j]).slerp(k.Q[j + 1], w); o.applyQuaternion(qa);
          const inside = o.dot(k.inn), free = (k.R[j] * (1 - w) + k.R[j + 1] * w) * 0.96;
          if (inside > 0 && k.bend > 0.02) o.addScaledVector(k.inn, inside / (1 + (inside / free) ** 4) ** 0.25 - inside); // 접히는 안쪽은 눌린다
          p.set(k.P[j * 3] * (1 - w) + k.P[j * 3 + 3] * w, k.P[j * 3 + 1] * (1 - w) + k.P[j * 3 + 4] * w, k.P[j * 3 + 2] * (1 - w) + k.P[j * 3 + 5] * w).add(o);
        }
        // 위아래가 서로 파고들지 않게 접힌 면(이등분면)에서 만난다
        if (k.bend > 0.3) {
          const x = tmp.copy(p).sub(k.e).dot(k.bis) * (s < 0 ? 1 : -1), gap = 0.0015 + 0.004 * smooth(Math.abs(s) / 0.05);
          if (x > -gap && tmp.dot(k.inn) > 0) p.addScaledVector(k.bis, (s < 0 ? -1 : 1) * (x + gap));
        }
        // 바지 끝·발목은 발을 따라간다(발이 꺾여도 이음새가 벌어지지 않는다)
        if (k.foot && s > K.l2 - ANKLE) p.lerp(tmp.fromArray(m.bind, i * 3).sub(K.W).applyMatrix4(k.foot), smooth((s - K.l2 + ANKLE) / ANKLE));
        p.toArray(out, i * 3);
      }
      m.pos.needsUpdate = true;
      m.geo.computeVertexNormals();
      m.geo.attributes.normal.needsUpdate = true;
    }
  }
  return { update, meshes: list };
}
