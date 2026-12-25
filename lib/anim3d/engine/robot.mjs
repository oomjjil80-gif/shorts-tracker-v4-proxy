// 청소로봇 전용 동작. 인간형 동작은 그대로 쓰고(library.mjs), 여기에는 바퀴처럼 미끄러지는 주행과 기계다운 동작만 둔다.
// 자세 함수는 library.mjs 와 같은 규칙(관절 각도는 도, c.t·c.dur 는 초)을 쓴다. PATHS 는 동작이 스스로 움직이는 거리다(m, 도).
const { sin, cos, PI, floor, abs, max, min, exp } = Math;
const TAU = PI * 2;
const clamp = (x, a = 0, b = 1) => min(b, max(a, x));
const ease = (t) => { t = clamp(t); return t * t * (3 - 2 * t); };
const bump = (t) => (t <= 0 || t >= 1 ? 0 : sin(PI * t));
/** 0.09초마다 바뀌는 값(-1~1). 시각만으로 정해져 몇 번을 계산해도 같다 */
const glitch = (t, seed) => { const x = sin(floor(t / 0.09) * 12.9898 + seed * 78.233) * 43758.5453; return (x - floor(x)) * 2 - 1; };
const arms = (rx, rz, elbow) => ({ shoulder_L: [rx, 0, rz], shoulder_R: [rx, 0, -rz], elbow_L: [elbow, 0, 0], elbow_R: [elbow, 0, 0] });

export const ROBOT = {
  /** 주행: 발은 모은 채 미끄러진다. 빨라지면 뒤로, 멈추면 앞으로 쏠리고 도는 쪽으로 기운다(c.drift: 가속 m/s², 회전 도/s) */
  drive: (c) => {
    const { accel = 0, turn = 0 } = c.drift ?? {}, a = clamp(accel / 6, -1, 1), b = clamp(turn / 200, -1, 1), v = clamp(c.speed / 2.5);
    return {
      drop: 0.02 + 0.03 * abs(a), body: [-7 * a, 0, -5 * b], torso: [11 * v - 15 * a, 0, -8 * b], head: [-9 * v + 10 * a, 8 * b, 4 * b],
      shoulder_L: [16 * v + 34 * a, 0, 10 + 16 * v + 12 * max(0, b)], shoulder_R: [16 * v + 34 * a, 0, -10 - 16 * v - 12 * max(0, -b)],
      elbow_L: [-18 - 22 * v, 0, 0], elbow_R: [-18 - 22 * v, 0, 0],
    };
  },
  /** 급가속 직전의 제자리 헛발질 */
  burnout: (c) => {
    const k = ease(c.t / 0.18), s = sin(c.t * TAU * 9);
    return { drop: 0.05 * k, stepL: 0.05 * max(0, s) * k, stepR: 0.05 * max(0, -s) * k, body: [6 * k, 0, 1.5 * s * k], torso: [20 * k, 0, -2 * s * k], head: [-14 * k, 0, 2 * s * k], ...arms(-46 * k + 26 * s * k, 12 * k, -70 * k) };
  },
  /** 급정지: 몸이 앞으로 쏠려 팔을 휘저은 뒤 뒤로 튕겨 선다 */
  brake: (c) => {
    const u = clamp(c.t / c.dur), out = 1 - ease((u - 0.72) / 0.28), tip = exp(-3.2 * u) * cos(u * 9.5) * out, w = c.t * TAU * 2.6;
    return {
      drop: 0.05 * bump(u / 0.5), body: [17 * tip, 0, 0], torso: [24 * tip, 0, 4 * sin(w) * out], head: [-16 * tip, 0, 0],
      shoulder_L: [(-70 + 75 * sin(w)) * out, 0, 38 * out], shoulder_R: [(-70 - 75 * sin(w)) * out, 0, -38 * out], elbow_L: [-20 * out, 0, 0], elbow_R: [-20 * out, 0, 0],
    };
  },
  /** 회전 몸개그: 팔이 벌어지며 돌고, 멈춘 뒤 비틀거린다 */
  spin: (c) => {
    const u = clamp(c.t / c.dur), fast = bump(u / 0.72), sway = ease((u - 0.62) / 0.1) * (1 - ease((u - 0.86) / 0.14)), s = sin(c.t * TAU * 1.7);
    return {
      drop: 0.03 * fast, body: [0, 0, 4 * sin(c.t * TAU * 2.2) * fast + 8 * s * sway], torso: [-4 * fast + 6 * sway, 0, 7 * s * sway], head: [6 * sway, 14 * cos(c.t * TAU * 1.7) * sway, 12 * s * sway],
      shoulder_L: [-6 * fast, 0, 82 * fast + 20 * sway], shoulder_R: [-6 * fast, 0, -82 * fast - 20 * sway], elbow_L: [-10 * fast, 0, 0], elbow_R: [-10 * fast, 0, 0],
    };
  },
  /** 충돌 반동: 부딪친 순간 납작해졌다가 뒤로 튕기며 떤다 */
  crash: (c) => {
    const u = clamp(c.t / c.dur), hit = exp(-7 * u), rattle = sin(c.t * TAU * 8) * exp(-3.4 * u), out = 1 - ease((u - 0.75) / 0.25);
    return {
      lift: 0.07 * bump(u / 0.3), drop: 0.08 * hit, body: [-9 * bump(u / 0.5), 0, 3 * rattle], torso: [-16 * bump(u / 0.55) + 10 * hit, 0, 4 * rattle], head: [12 * bump(u / 0.6) - 10 * hit, 0, 9 * rattle],
      ...arms(-58 * bump(u / 0.7), (30 * bump(u / 0.7) + 5 * rattle) * out, -30 * bump(u / 0.7)),
    };
  },
  /** 청소: 허리를 숙이고 두 팔로 바닥을 좌우로 훑는다(주행과 함께 쓴다) */
  clean: (c) => {
    const k = ease(c.t / 0.4) * (1 - ease((c.t - c.dur + 0.4) / 0.4)), s = sin(c.t * TAU * 1.5);
    return {
      drop: 0.07 * k, body: [12 * k, 0, 0], torso: [40 * k, 14 * s * k, 0], head: [-20 * k, -8 * s * k, 0],
      shoulder_L: [(-44 - 14 * s) * k, 0, (10 + 24 * s) * k], shoulder_R: [(-44 + 14 * s) * k, 0, (-10 + 24 * s) * k], elbow_L: [-6 * k, 0, 0], elbow_R: [-6 * k, 0, 0],
    };
  },
  /** 충전: 축 처진 몸이 차오르며 세워지고 마지막에 팔을 번쩍 */
  charge: (c) => {
    const u = clamp(c.t / c.dur), low = 1 - ease(u / 0.8), full = bump((u - 0.8) / 0.2), beat = sin(c.t * TAU * 1.3) * (1 - full);
    return { drop: 0.06 * low + 0.012 * max(0, beat), torso: [18 * low - 5 * full, 0, 0], head: [6 * low - 6 * full + 1.5 * beat, 0, 0], ...arms(-6 * low - 70 * full, 5 + 45 * full, -8 * low - 40 * full) };
  },
  /** 배터리 부족: 움찔거리며 점점 처진다 */
  lowbattery: (c) => {
    const k = ease(c.t / (c.dur * 0.75)), jolt = max(0, sin(c.t * TAU * 0.9)) ** 8;
    return { drop: 0.09 * k, torso: [(26 - 10 * jolt) * k, 0, 4 * sin(c.t * 2.1) * k], head: [(6 - 16 * jolt) * k, 0, -8 * k], ...arms((-30 + 10 * jolt) * k, 3 * k, -6 * k) };
  },
  /** 고장: 관절이 제멋대로 튀고 머리가 좌우로 홱홱 돌다가 멎는다 */
  broken: (c) => {
    const u = clamp(c.t / c.dur), k = ease(c.t / 0.15) * (1 - ease((u - 0.74) / 0.12)), dead = ease((u - 0.76) / 0.12);
    const g = (seed) => glitch(c.t, seed) * k;
    return {
      drop: 0.03 * k + 0.08 * dead, body: [0, 0, 4 * g(1)], torso: [8 * g(2) + 30 * dead, 12 * g(3), 6 * g(4)], head: [8 * g(5) + 14 * dead, 58 * Math.sign(sin(c.t * TAU * 1.5)) * k, 12 * g(6) - 10 * dead],
      shoulder_L: [-55 * k + 45 * g(7) - 24 * dead, 0, 26 * k + 20 * g(8)], shoulder_R: [-55 * k + 45 * g(9) - 24 * dead, 0, -26 * k + 20 * g(10)], elbow_L: [-45 * k + 35 * g(11), 0, 0], elbow_R: [-45 * k + 35 * g(12), 0, 0],
    };
  },
};

/** 네발 캐릭터가 로봇 머리 위에 올라탄 자세: 납작 엎드려 버티고 가속·회전에 쏠린다 */
export const RIDE = (c) => {
  const { accel = 0, turn = 0 } = c.drift ?? {}, k = ease(c.t / 0.5), a = clamp(accel / 6, -1, 1), b = clamp(turn / 200, -1, 1), v = clamp((c.drift?.speed ?? 0) / 2.5);
  const s = sin(c.t * TAU * 1.6);
  return {
    drop: 0.03 * k, body: [(-16 * a + 1.5 * s * v) * k, 0, 13 * b * k], head: [(10 * a - 5 * v) * k, 0, -10 * b * k],
    ear_L: [(-34 * v - 30 * max(0, a) + 6 * s * v) * k, 0, 5 * k], ear_R: [(-34 * v - 30 * max(0, a) - 6 * s * v) * k, 0, -5 * k],
    leg_FL: [-10 * k, 0, 9 * k], leg_FR: [-10 * k, 0, -9 * k], leg_BL: [10 * k, 0, 9 * k], leg_BR: [10 * k, 0, -9 * k], tail: [0, 24 * s * (0.3 + v) * k, 0],
  };
};

/** 동작이 스스로 움직이는 거리: 시작할 때 보던 쪽이 +z */
export const PATHS = {
  brake: (t, p) => ({ x: 0, z: (p.slide ?? 0.4) * (1 - exp(-5 * t / (p.t1 - p.t0))) / (1 - exp(-5)), yaw: 0 }),
  spin: (t, p) => { const u = clamp(t / ((p.t1 - p.t0) * 0.72)); return { x: 0, z: 0, yaw: 360 * (p.turns ?? 2) * (0.5 * ease(u) + 0.5 * u) }; },
  crash: (t, p) => ({ x: 0, z: -(p.back ?? 0.35) * (1 - exp(-6 * t / (p.t1 - p.t0))) / (1 - exp(-6)), yaw: 0 }),
};

/** 동작에 딸린 효과: joint 기준 위치(m)와 크기. above 는 머리 꼭대기에서 똑바로 위 */
export function actionFx(clip, T, an) {
  const t = T - clip.t0, u = t / (clip.t1 - clip.t0), out = [];
  if (t < 0 || u >= 1) return out;
  const cells = (n, kind) => { for (let i = 0; i < 4; i++) out.push({ kind: i < n ? kind : 'cell_off', joint: 'above', p: [(i - 1.5) * 0.15, 0.17, 0], s: 0.055 }); };
  if (clip.action === 'charge') cells(u > 0.8 ? 4 : floor(u / 0.2) + (floor(t * 3) % 2 ? 1 : 0), 'cell_on');
  if (clip.action === 'lowbattery') cells(floor(t * 2.5) % 2 ? 0 : 1, 'cell_low');
  if (clip.action === 'broken') {
    for (let i = 0; i < 7; i++) { // 불꽃: 머리에서 튀어 떨어진다
      const v = (t * 1.9 + i / 7) % 1, a = i * 2.4 + floor(t * 1.9 + i / 7) * 1.7;
      if (u < 0.8) out.push({ kind: 'spark', joint: 'head', p: [cos(a) * (0.3 + 0.35 * v), an.headTop * (0.75 + 0.5 * v) - 0.7 * v * v, sin(a) * (0.22 + 0.25 * v)], s: 0.028 * (1 - v * 0.6) });
    }
    for (let i = 0; i < 4 && u > 0.45; i++) { // 연기: 천천히 올라간다
      const v = (t * 0.7 + i / 4) % 1;
      out.push({ kind: 'smoke', joint: 'head', p: [0.07 * sin(i * 2 + 4 * v), an.headTop + 0.03 + 0.42 * v, -0.05], s: 0.03 + 0.06 * v * (1.6 - v) });
    }
  }
  if (clip.action === 'clean') for (let i = 0; i < 9; i++) { // 먼지: 앞바닥에서 빨려 들어온다
    const v = (t * 1.3 + i / 9) % 1, side = sin(i * 2.4) * 0.42;
    out.push({ kind: 'dust', joint: 'root', p: [side * (1 - v), 0.02 + 0.16 * v * v, 0.86 - 0.42 * v], s: 0.024 * (1 - 0.7 * v) });
  }
  return out;
}
