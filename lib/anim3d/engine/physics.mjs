// 소품의 낙하·튕김·구르기: 시작 위치와 속도에서 프레임마다의 위치·회전을 결정적으로 계산한다(난수 없음).
// 소품 원점은 바닥 중심이므로 굴리는 회전은 반지름만큼 위의 중심을 기준으로 한다.
import { Quaternion, Vector3 } from 'three';

const G = 9.81, SUB = 10;

/**
 * p0: 원점 위치, spec: { v:[vx,vy,vz] 또는 to:[x,z]+time, restitution, friction(m/s²), radius }
 * walls: [{point,normal}] (배경의 벽). 반환: 프레임별 { p, q, speed } 와 bounces(바닥에 튄 횟수)
 */
export function simulate(p0, q0, spec, seconds, fps, walls = []) {
  const r = spec.radius ?? 0.16, e = spec.restitution ?? 0.55, friction = spec.friction ?? 1.1;
  const pos = new Vector3(p0[0], p0[1] + r, p0[2]); // 중심
  let v;
  if (spec.to) { // 지정한 곳에 time 초 뒤 처음 닿도록 하는 초기 속도
    const t = spec.time ?? 0.8;
    v = new Vector3((spec.to[0] - pos.x) / t, (r - pos.y + 0.5 * G * t * t) / t, (spec.to[1] - pos.z) / t);
  } else v = new Vector3(...(spec.v ?? [0, 0, 0]));
  const q = new Quaternion(...q0);
  const up = new Vector3(0, r, 0);
  const frames = [], bounces = [];
  const dt = 1 / (fps * SUB);
  let resting = false;
  for (let f = 0; f <= Math.round(seconds * fps); f++) {
    const origin = pos.clone().sub(up.clone().applyQuaternion(q));
    frames.push({ p: origin.toArray(), q: q.toArray(), speed: v.length(), center: pos.toArray() });
    for (let i = 0; i < SUB; i++) {
      if (!resting) v.y -= G * dt;
      const before = pos.clone();
      pos.addScaledVector(v, dt);
      if (pos.y < r && v.y < 0) {
        pos.y = r;
        if (-v.y > 0.6) { bounces.push((f + i / SUB) / fps); v.y = -v.y * e; v.x *= 0.72; v.z *= 0.72; } else { v.y = 0; resting = true; }
      }
      if (resting) { // 구르며 감속
        const speed = Math.hypot(v.x, v.z), next = Math.max(0, speed - friction * dt);
        v.x *= speed ? next / speed : 0; v.z *= speed ? next / speed : 0;
      }
      for (const w of walls) {
        const n = new Vector3(...w.normal), d = pos.clone().sub(new Vector3(...w.point)).dot(n);
        const into = v.dot(n);
        if (d < r && into < 0) { pos.addScaledVector(n, r - d); v.addScaledVector(n, -(1 + e) * into); }
      }
      const moved = pos.clone().sub(before).setY(0);
      const dist = moved.length();
      if (dist > 1e-7) q.premultiply(new Quaternion().setFromAxisAngle(new Vector3(moved.z, 0, -moved.x).normalize(), dist / r));
    }
  }
  return { frames, bounces };
}
