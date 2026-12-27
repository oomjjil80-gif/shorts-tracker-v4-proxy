// 소품의 낙하·튕김·구르기: 시작 위치와 속도에서 프레임마다의 위치·회전을 결정적으로 계산한다(난수 없음).
// 소품 원점은 바닥 중심이므로 굴리는 회전은 반지름만큼 위의 중심을 기준으로 한다.
import { Quaternion, Vector3 } from 'three';

const G = 9.81, SUB = 10;

/**
 * p0: 원점 위치, spec: { v:[vx,vy,vz] 또는 to:[x,z]+time, restitution, friction(m/s²), radius }
 * walls: [{point,normal}] (배경의 벽). 반환: 프레임별 { p, q, speed } 와 bounces(바닥에 튄 횟수)
 * boxes: [{lo,hi}] 가구의 충돌 상자. spec.tumble: {turns, lay} 이면 구르지 않고 돌며 떨어져 바닥에 눕는다(상자·컵처럼 둥글지 않은 것)
 * bodies: [(초) → {id, x, z, vx, vz, r, h} | null] 움직이는 캐릭터의 몸(세운 원기둥). 공이 몸에 맞으면 몸의 속도까지 받아 되튄다. 던진 이의 몸은 공이 한 번 벗어난 뒤부터 센다
 */
export function simulate(p0, q0, spec, seconds, fps, walls = [], boxes = [], bodies = []) {
  if (spec.tumble) return tumble(p0, q0, spec, seconds, fps, walls, boxes, bodies);
  const r = spec.radius ?? 0.16, e = spec.restitution ?? 0.55, friction = spec.friction ?? 1.1;
  const pos = new Vector3(p0[0], p0[1] + r, p0[2]); // 중심
  let v;
  if (spec.to) { // 지정한 곳에 time 초 뒤 처음 닿도록 하는 초기 속도
    const t = spec.time ?? 0.8;
    v = new Vector3((spec.to[0] - pos.x) / t, (r - pos.y + 0.5 * G * t * t) / t, (spec.to[1] - pos.z) / t);
  } else v = new Vector3(...(spec.v ?? [0, 0, 0]));
  const q = new Quaternion(...q0);
  const up = new Vector3(0, r, 0);
  const frames = [], bounces = [], hits = [], armed = bodies.map(() => false);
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
      for (const b of boxes) hitBox(b, pos, v, r, e, friction * dt);
      for (const [k, body] of bodies.entries()) {
        const b = body((f + i / SUB) / fps); if (!b) continue;
        const dx = pos.x - b.x, dz = pos.z - b.z, d = Math.hypot(dx, dz), gap = d - r - b.r;
        if (gap >= 0) { armed[k] = true; continue; }
        if (!armed[k] || pos.y > b.h + r * 0.7) continue;
        const nx = d > 1e-6 ? dx / d : 1, nz = d > 1e-6 ? dz / d : 0, into = (v.x - b.vx) * nx + (v.z - b.vz) * nz;
        pos.x -= gap * nx; pos.z -= gap * nz;
        if (into < 0) {
          const j = -(1 + (into < -0.5 ? 0.5 : 0.1)) * into; v.x += j * nx; v.z += j * nz; v.x *= 0.88; v.z *= 0.88; // 몸은 물러서 덜 튄다
          if (into < -0.9 && !hits.some((h) => h.id === b.id && (f + i / SUB) / fps - h.t < 0.4)) hits.push({ id: b.id, t: (f + i / SUB) / fps, speed: -into, y: pos.y });
        }
      }
      if (resting && pos.y > r + 1e-4) resting = false;
      const moved = pos.clone().sub(before).setY(0);
      const dist = moved.length();
      if (dist > 1e-7) q.premultiply(new Quaternion().setFromAxisAngle(new Vector3(moved.z, 0, -moved.x).normalize(), dist / r));
    }
  }
  return { frames, bounces, hits };
}

/** 구(반지름 r)와 상자의 충돌: 가장 가까운 면으로 밀어내고 되튄다. 윗면에 얹히면 마찰로 멈춘다 */
function hitBox(b, pos, v, r, e, brake) {
  const near = [0, 1, 2].map((i) => Math.min(b.hi[i], Math.max(b.lo[i], pos.getComponent(i))));
  const d = pos.clone().sub(new Vector3(...near)), dist = d.length();
  if (dist >= r) return;
  let n;
  if (dist > 1e-6) n = d.divideScalar(dist);
  else { // 중심이 상자 안: 가장 얕은 쪽으로
    const depth = [0, 1, 2].flatMap((i) => [[pos.getComponent(i) - b.lo[i], i, -1], [b.hi[i] - pos.getComponent(i), i, 1]]).sort((x, y) => x[0] - y[0])[0];
    n = new Vector3().setComponent(depth[1], depth[2]);
    pos.addScaledVector(n, depth[0]);
  }
  pos.addScaledVector(n, r - dist);
  const into = v.dot(n);
  if (into < 0) v.addScaledVector(n, -(1 + (into < -0.6 ? e : 0)) * into);
  if (n.y > 0.7) { const s = Math.hypot(v.x, v.z), k = s ? Math.max(0, s - brake) / s : 0; v.x *= k; v.z *= k; }
}

/** 둥글지 않은 물건: 중심은 구처럼 튀고, 몸은 돌다가 마지막에 똑바로(또는 눕혀) 멈춘다 */
function tumble(p0, q0, spec, seconds, fps, walls, boxes, bodies) {
  const [w, h] = spec.size, { turns = 1, lay = 0 } = spec.tumble, { tumble: _t, ...plain } = spec;
  const start = new Quaternion(...q0), up = new Vector3(0, h / 2, 0), mid = new Vector3(...p0).add(up.clone().applyQuaternion(start));
  const rest = lay ? w / 2 : h / 2; // 멈췄을 때 중심의 높이
  const ball = simulate([mid.x, mid.y - rest, mid.z], [0, 0, 0, 1], { ...plain, radius: rest, restitution: spec.restitution ?? 0.32, friction: spec.friction ?? 5 }, seconds, fps, walls, boxes, bodies);
  const still = ball.frames.findIndex((f, i) => i > 2 && f.speed < 0.25), last = still < 0 ? ball.frames.length - 1 : still;
  const a = ball.frames[0].center, b = ball.frames[last].center, dir = new Vector3(b[2] - a[2], 0, -(b[0] - a[0]));
  if (dir.length() < 0.02) dir.set(1, 0, 0);
  dir.normalize();
  // 끝 자세: 처음 방향에서 수평만 남기고(yaw) 정해진 만큼 눕힌다
  const f = new Vector3(0, 0, 1).applyQuaternion(start), yaw = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.atan2(f.x, f.z)), tilt = start.clone().multiply(yaw.clone().invert());
  const frames = ball.frames.map((row, i) => {
    const u = Math.min(1, i / Math.max(1, last)), k = 1 - (1 - u) ** 1.6;
    const q = new Quaternion().setFromAxisAngle(dir, k * (turns * 2 * Math.PI + (lay * Math.PI) / 180)).multiply(tilt.clone().slerp(new Quaternion(), Math.min(1, u * 2))).multiply(yaw);
    const c = new Vector3(...row.center);
    return { p: c.clone().sub(up.clone().applyQuaternion(q)).toArray(), q: q.toArray(), speed: row.speed, center: row.center };
  });
  return { frames, bounces: ball.bounces, hits: ball.hits };
}
