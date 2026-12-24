// 동작 MASTER (motion 2). 기존 motion.mjs 의 동작을 그대로 쓰고 부족한 동작만 더한다.
// 반환 형식: { 관절short: [rx,ry,rz](도), lift, drop, back, stepL.. (m, 다리를 몸 안으로 올림),
//             ik: { L|R: { at: [x,y,z] (몸통 관절 기준 m) | self:'mouth'|'eyes', w } } }
import { ACTIONS } from './motion.mjs';

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;
const ease = (t) => { t = clamp(t); return t * t * (3 - 2 * t); };
const bump = (t) => (t <= 0 || t >= 1 ? 0 : Math.sin(Math.PI * t));
const sin = Math.sin, PI = Math.PI, TAU = Math.PI * 2, R2D = 180 / Math.PI;

// 반복 동작의 주파수(Hz). repeat 를 주면 동작 시간 안에 그 횟수만큼 반복한다.
const hz = (c, base) => (c.params.repeat ? c.params.repeat / c.dur : base);

// ── 걸음: 디딘 발이 지면에 고정되도록 다리 각도를 이동거리에서 역산 ────────
// 다리 끝의 앞뒤 위치를 이동거리에 선형(디딤) → sin θ = x / L
function swingLeg(phase, amp) {
  const u = ((phase % 1) + 1) % 1;
  const A = sin(amp * PI / 180);
  if (u < 0.5) return { rx: -Math.asin(A * (1 - 4 * u)) * R2D, air: 0 }; // 디딤: 앞 → 뒤
  const v = (u - 0.5) * 2;
  return { rx: -Math.asin(A * (-1 + 2 * ease(v))) * R2D, air: bump(v) }; // 스윙: 뒤 → 앞
}

const NOOB_LEG = 0.669, GUBBY_LEG = 0.237; // 고관절에서 바닥 접점까지 앞뒤로 움직이는 유효 길이

function noobGait(c, run) {
  if (c.rig) return kneeGait(c, run); // 무릎 MASTER. 아래는 1.1.0 이하(기존 씬 재현용)
  const amp = run ? 40 : 27;
  const cycle = 4 * NOOB_LEG * sin(amp * PI / 180) * (run ? 1.35 : 1);
  const ph = c.dist / cycle;
  const L = swingLeg(ph, amp), R = swingLeg(ph + 0.5, amp);
  const s = sin(ph * TAU), arm = run ? 50 : 24;
  const lift = run ? 0.1 * Math.abs(sin(ph * TAU)) : 0;
  return {
    hip_L: [L.rx, 0, 0], hip_R: [R.rx, 0, 0], foot_L: [-L.rx, 0, 0], foot_R: [-R.rx, 0, 0],
    stepL: (run ? 0.1 : 0.055) * L.air, stepR: (run ? 0.1 : 0.055) * R.air,
    shoulder_L: [arm * s, 0, run ? 6 : 2], shoulder_R: [-arm * s, 0, run ? -6 : -2],
    elbow_L: [run ? -68 : -12 + 8 * s, 0, 0], elbow_R: [run ? -68 : -12 - 8 * s, 0, 0],
    torso: [run ? 9 : 2.5, (run ? 7 : 4) * s, 0], head: [run ? -7 : -1.5, -(run ? 6 : 3) * s, 0],
    lift,
  };
}

// ── 무릎 MASTER 의 걷기·달리기 ─────────────────────────────────────────
// 다리 각도 대신 발목 궤적을 주고 legs.mjs 가 고관절·무릎·발목을 푼다. 디딘 발은 접점이 지면에 고정된다.
// 위상 0 = 왼발 착지, 0.5 = 오른발 착지. 팔은 반대쪽 다리와 함께 앞으로 간다.
const GAIT = {
  walk: { heel: 7, toe: 24, sway: 0.022, yaw: 3 },
  run: { heel: 0, toe: 30, sway: 0.008, yaw: 4.5 },
};
// 속도(m/s) → 발 앞뒤 반폭 A(m), 디딤 비율, 발 드는 높이(m), 팔 흔듦(도). 1.2(걷기)·3.2(달리기)는 검수받은 값 그대로다
const STRIDE = {
  walk: { speed: [0.4, 1.2, 2.0], A: [0.18, 0.23, 0.28], duty: [0.62, 0.58, 0.53], lift: [0.06, 0.085, 0.1], arm: [18, 26, 34] },
  run: { speed: [2.0, 3.2, 4.5], A: [0.21, 0.24, 0.29], duty: [0.42, 0.36, 0.31], lift: [0.15, 0.19, 0.22], arm: [40, 46, 52] },
};
export function gaitStride(speed = 0, run = false) {
  const t = STRIDE[run ? 'run' : 'walk'];
  const at = (key) => {
    const x = clamp(speed || t.speed[1], t.speed[0], t.speed[2]), i = x <= t.speed[1] ? 0 : 1;
    return lerp(t[key][i], t[key][i + 1], (x - t.speed[i]) / (t.speed[i + 1] - t.speed[i]));
  };
  const A = at('A'), duty = at('duty');
  return { A, duty, lift: at('lift'), arm: at('arm'), cycle: (2 * A) / duty };
}
const keys = (pts, x) => { // [[x,y],…] 사이를 부드럽게 잇는다
  if (x <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    if (x <= pts[i][0]) return lerp(pts[i - 1][1], pts[i][1], ease((x - pts[i - 1][0]) / (pts[i][0] - pts[i - 1][0])));
  }
  return pts[pts.length - 1][1];
};
// 디딘 동안의 목표 무릎 굽힘(도): 착지 때 거의 펴고, 체중을 받으며 살짝 굽혔다 편 뒤, 밀어낼 때 굽힌다
const STANCE_KNEE = { walk: [[0, 6], [0.18, 18], [0.55, 9], [0.78, 14], [1, 42]], run: [[0, 22], [0.45, 46], [1, 18]] };

/** 발바닥 둥근 모서리를 따라 지면 위를 구를 때 발목이 평평한 착지 위치에서 벗어나는 양 */
function roll(rig, deg) {
  const a = deg * PI / 180, c = a < 0 ? rig.heel : rig.toe;
  return { dy: c.y - (c.y * Math.cos(a) - c.z * sin(a)), dz: c.z - (c.y * sin(a) + c.z * Math.cos(a)) + rig.round * a };
}

function footPath(rig, u, g, cycle) {
  if (u < g.duty) {
    const q = u / g.duty;
    const pitch = q < 0.16 ? -g.heel * (1 - ease(q / 0.16)) : g.toe * ease((q - 0.62) / 0.38);
    const r = roll(rig, pitch);
    return { z: g.A - q * 2 * g.A + r.dz, y: r.dy, pitch, air: 0 };
  }
  const v = (u - g.duty) / (1 - g.duty), from = roll(rig, g.toe), to = roll(rig, -g.heel);
  const z0 = -g.A + from.dz, z1 = g.A + to.dz;
  const m = -cycle * (1 - g.duty) * 0.8; // 뗄 때와 닿을 때 발이 지면에 대해 거의 멈춰 있도록
  const v2 = v * v, v3 = v2 * v;
  const z = (2 * v3 - 3 * v2 + 1) * z0 + (v3 - 2 * v2 + v) * m + (-2 * v3 + 3 * v2) * z1 + (v3 - v2) * m;
  return { z, y: lerp(from.dy, to.dy, ease(v)) + g.lift * sin(PI * Math.pow(v, 0.85)), pitch: lerp(g.toe, -g.heel, ease(v)), air: v };
}

function kneeGait(c, run) {
  const kind = run ? 'run' : 'walk', g = { ...GAIT[kind], ...gaitStride(c.pace, run) };
  const cycle = c.cycle ?? g.cycle;             // 한 주기 이동거리
  const ph = (c.phase ?? c.dist / cycle) % 1;   // 위상은 stage 가 속도 변화를 따라 누적한다(걷기·달리기 공통)
  const uL = ph, uR = (ph + 0.5) % 1;
  const rig = c.rig;
  const L = footPath(rig, uL, g, cycle), R = footPath(rig, uR, g, cycle);
  const sway = g.sway * sin(TAU * (ph - g.duty / 2 + 0.25)); // 디딘 발 쪽으로 체중 이동
  // 골반 높이: 디딘 다리가 목표 무릎 각이 되도록 (선 자세 대비 m)
  const height = (u) => {
    const q = Math.min(u / g.duty, 1), f = footPath(rig, Math.min(u, g.duty * 0.9999), g, cycle);
    const d = rig.len * Math.cos(keys(STANCE_KNEE[kind], q) * PI / 360);
    return Math.sqrt(Math.max(d * d - f.z * f.z - rig.splay ** 2, 0.04)) + f.y - Math.sqrt(rig.len ** 2 - rig.splay ** 2);
  };
  const half = ph % 0.5, lead = ph < 0.5 ? uL : uR, trail = ph < 0.5 ? uR : uL;
  let bob;
  if (!run) {
    const both = g.duty - 0.5; // 두 발이 닿는 구간: 뒷발에서 앞발로 체중을 넘긴다
    bob = half < both ? lerp(height(trail), height(lead), ease(half / both)) : height(lead);
    bob = Math.min(bob, height(lead) + 0.012);
  } else if (half < g.duty) bob = height(half);
  else {
    const v = (half - g.duty) / (0.5 - g.duty); // 두 발이 모두 뜬 구간
    bob = lerp(height(g.duty * 0.9999), height(0), v) + 0.045 * 4 * v * (1 - v);
  }
  const k = Math.cos(TAU * ph); // +1 = 왼발이 앞
  return {
    soft: run ? 0.014 : 0, g: 1, gzL: L.z, gyL: L.y, gpL: L.pitch, gzR: R.z, gyR: R.y, gpR: R.pitch, sway, bob,
    pyaw: -g.yaw * k, proll: (run ? 1.2 : 2.2) * sin(TAU * (ph - g.duty / 2 + 0.25)),
    shoulder_L: [g.arm * k, 0, run ? 6 : 2], shoulder_R: [-g.arm * k, 0, run ? -6 : -2],
    elbow_L: [run ? -68 : -14 + 9 * k, 0, 0], elbow_R: [run ? -68 : -14 - 9 * k, 0, 0],
    torso: [run ? 9 : 3, 1.6 * g.yaw * k, -(run ? 0.8 : 1.6) * sin(TAU * (ph - g.duty / 2 + 0.25))],
    head: [run ? -7 : -2, -g.yaw * 0.9 * k, 0],
  };
}

function gubbyGait(c, run) {
  const amp = run ? 34 : 24;
  const cycle = 4 * GUBBY_LEG * sin(amp * PI / 180) * (run ? 1.6 : 1);
  const ph = c.dist / cycle;
  // 걷기: 대각선 다리가 함께. 달리기: 앞다리 짝과 뒷다리 짝이 번갈아.
  const phase = run ? { FL: 0, FR: 0.06, BL: 0.5, BR: 0.56 } : { FL: 0, BR: 0, FR: 0.5, BL: 0.5 };
  const out = {};
  for (const [leg, o] of Object.entries(phase)) {
    const l = swingLeg(ph + o, amp);
    out[`leg_${leg}`] = [l.rx, 0, 0];
    out[`step${leg}`] = (run ? 0.07 : 0.045) * l.air;
  }
  const s = sin(ph * TAU);
  return {
    ...out,
    body: [run ? 6 * sin(ph * TAU + 0.8) : 0, 0, run ? 0 : 1.8 * s],
    head: [run ? -5 * sin(ph * TAU + 0.8) : 2 * sin(ph * TAU * 2), 0, 0],
    ear_L: [run ? -22 - 12 * s : 5 * sin(ph * TAU * 2), 0, 0],
    ear_R: [run ? -22 - 12 * sin(ph * TAU + 0.5) : 5 * sin(ph * TAU * 2 + 0.7), 0, 0],
    tail: [0, 14 * s, 0],
    lift: run ? 0.08 * Math.abs(sin(ph * TAU)) : 0.008 * Math.abs(sin(ph * TAU * 2)),
  };
}

const V1N = ACTIONS['GA-CHAR-NOOB'], V1G = ACTIONS['GA-CHAR-GUBBY'];

// 손이 닿는 위치 지정 (몸통 관절 기준: +x 왼쪽, +y 위, +z 앞). 관절 피벗 y=0.82, 어깨 y≈1.41
const hand = (x, y, z, w) => ({ at: [x, y, z], w });

const NOOB = {
  idle: V1N.idle,
  walk: (c) => noobGait(c, false),
  run: (c) => noobGait(c, true),
  stop: (c) => {
    const k = 1 - ease(c.t / 0.5), o = sin(clamp(c.t / 0.5) * TAU);
    return { torso: [13 * k + 3 * o, 0, 0], head: [-9 * k, 0, 0], shoulder_L: [-30 * k, 0, 6 * k], shoulder_R: [-30 * k, 0, -6 * k], hip_L: [-12 * k, 0, 0], foot_L: [12 * k, 0, 0] };
  },
  turn: (c) => {
    const k = bump(c.t / c.dur);
    const s = sin(c.t * TAU * hz(c, 2.6));
    return { stepL: 0.07 * Math.max(0, s) * k, stepR: 0.07 * Math.max(0, -s) * k, shoulder_L: [8 * s * k, 0, 8 * k], shoulder_R: [-8 * s * k, 0, -8 * k], head: [0, 10 * k, 0] };
  },
  jump: (c) => {
    const u = clamp(c.t / c.dur), h = c.params.height ?? 0.45;
    const crouch = bump(u / 0.22), air = bump((u - 0.2) / 0.62), land = bump((u - 0.82) / 0.18);
    return {
      lift: h * air, drop: 0.07 * (crouch + land), torso: [16 * crouch + 12 * land - 4 * air, 0, 0], head: [-6 * air, 0, 0],
      shoulder_L: [30 * crouch - 140 * air - 25 * land, 0, 14 * air], shoulder_R: [30 * crouch - 140 * air - 25 * land, 0, -14 * air],
      elbow_L: [-25 * crouch, 0, 0], elbow_R: [-25 * crouch, 0, 0], hip_L: [-18 * air, 0, 5 * air], hip_R: [10 * air, 0, -5 * air], knee_L: [42 * air, 0, 0], knee_R: [26 * air, 0, 0],
    };
  },
  land: (c) => {
    const u = clamp(c.t / c.dur), air = 1 - clamp(u / 0.35), hit = bump((u - 0.3) / 0.7);
    return { lift: (c.params.height ?? 0.45) * air * air, drop: 0.09 * hit, torso: [20 * hit, 0, 0], head: [-10 * hit, 0, 0], shoulder_L: [-30 * hit, 0, 40 * hit + 25 * air], shoulder_R: [-30 * hit, 0, -40 * hit - 25 * air] };
  },
  sit: (c) => {
    const pose = V1N.sit(c);
    if (c.params.seat === undefined) return pose;
    // 의자·소파: 엉덩이를 좌면에 올리고 다리를 앞으로
    const k = ease(c.t / 0.5);
    return { hip_L: [-88 * k, 0, 3], hip_R: [-88 * k, 0, -3], torso: [-4 * k, 0, 0], head: [3 * k, 0, 0], shoulder_L: [-20 * k, 0, 6], shoulder_R: [-20 * k, 0, -6], elbow_L: [-45 * k, 0, 0], elbow_R: [-45 * k, 0, 0], seat: c.params.seat * k };
  },
  standup: (c) => {
    const u = ease(c.t / c.dur), lean = bump(clamp(c.t / c.dur));
    return {
      hip_L: [-84 * (1 - u), 0, 4 * (1 - u)], hip_R: [-84 * (1 - u), 0, -4 * (1 - u)], torso: [34 * lean, 0, 0], head: [-14 * lean, 0, 0],
      shoulder_L: [30 * (1 - u) - 40 * lean, 0, 18 * (1 - u)], shoulder_R: [30 * (1 - u) - 40 * lean, 0, -18 * (1 - u)], back: 0.34 * (1 - u),
    };
  },
  fall: V1N.fall,
  getup: V1N.getup,
  wave: V1N.wave,
  clap: (c) => {
    const k = ease(c.t / 0.25);
    const open = Math.abs(sin(c.t * PI * hz(c, 2.8)));
    const x = 0.105 + 0.16 * open;
    return { ik: { L: hand(x, 0.48, 0.5, k), R: hand(-x, 0.48, 0.5, k) }, head: [-3 * k, 0, 4 * sin(c.t * TAU * 1.4) * k], torso: [-3 * k, 0, 0] };
  },
  point: (c) => {
    // 대상이 있으면 stage 가 방향을 계산해 ik 를 채운다
    const k = ease(c.t / 0.28);
    return { ik: { R: hand(-0.3, 0.6, 1.2, k) }, torso: [3 * k, 0, 0], head: [4 * k, 0, -4 * k], shoulder_L: [6 * k, 0, 6 * k] };
  },
  pickup: () => ({}),   // 손 위치·허리 숙임은 대상 소품에서 계산
  putdown: () => ({}),
  give: (c) => { const k = ease(c.t / 0.45); return { ik: { R: hand(-0.2, 0.42, 0.72, k) }, torso: [6 * k, 0, 0], head: [6 * k, 0, -7 * k] }; },
  receive: (c) => { const k = ease(c.t / 0.35); return { ik: { L: hand(0.17, 0.34, 0.6, k), R: hand(-0.17, 0.34, 0.6, k) }, torso: [8 * k, 0, 0], head: [9 * k, 0, 0] }; },
  eat: (c) => {
    const k = ease(c.t / 0.3), chew = sin(c.t * TAU * hz(c, 2.4));
    const bite = 0.5 + 0.5 * sin(c.t * TAU * 1.1);
    return { ik: { R: { self: 'mouth', offset: [-0.02, 0, 0.05 + 0.1 * (1 - bite)], useProp: true, w: k } }, head: [(6 + 4 * chew) * k, 0, 0], torso: [2 * k, 0, 0] };
  },
  drink: (c) => {
    const k = ease(c.t / 0.45);
    return { ik: { R: { self: 'mouth', offset: [-0.02, 0, 0.05], useProp: true, w: k } }, head: [-15 * k, 0, 0], torso: [-4 * k, 0, 0] };
  },
  nod: (c) => { const k = bump(c.t / c.dur) ** 0.3; return { head: [(8 + 12 * sin(c.t * TAU * hz(c, 1.8))) * k, 0, 0] }; },
  shake: (c) => { const k = bump(c.t / c.dur) ** 0.3; return { head: [2 * k, 30 * sin(c.t * TAU * hz(c, 1.9)) * k, 0], torso: [0, -5 * sin(c.t * TAU * hz(c, 1.9)) * k, 0] }; },
  bow: (c) => { const k = ease(c.t / 0.45) * (1 - ease((c.t - c.dur + 0.4) / 0.4)); return { torso: [40 * k, 0, 0], head: [16 * k, 0, 0], shoulder_L: [-6 * k, 0, 2], shoulder_R: [-6 * k, 0, -2] }; },
  lookback: (c) => { const k = ease(c.t / 0.4); return { torso: [0, 42 * k, 0], head: [3 * k, 68 * k, 0], shoulder_L: [14 * k, 0, 6 * k], shoulder_R: [-10 * k, 0, -4 * k] }; },
  recoil: (c) => {
    const k = ease(c.t / 0.14), hop = bump(c.t / 0.34), sh = sin(c.t * TAU * 7) * (1 - ease(c.t / 0.8));
    return { lift: 0.13 * hop, torso: [-13 * k, 0, sh * 2], head: [-9 * k, 0, 0], shoulder_L: [-72 * k, 0, 34 * k], shoulder_R: [-72 * k, 0, -34 * k], elbow_L: [-70 * k, 0, 0], elbow_R: [-70 * k, 0, 0], hip_L: [-20 * hop, 0, 4 * k], hip_R: [8 * k, 0, -4 * k] };
  },
  laugh: V1N.laugh,
  cry: (c) => {
    const k = ease(c.t / 0.35), sob = sin(c.t * TAU * hz(c, 2.2));
    return { ik: { L: { self: 'eyes', offset: [0.34, -0.36, 0.1], w: k }, R: { self: 'eyes', offset: [-0.34, -0.36, 0.1], w: k } }, head: [(14 + 4 * sob) * k, 0, 3 * sob * k], torso: [(9 + 3 * sob) * k, 0, 0] };
  },
  angry: (c) => {
    const k = ease(c.t / 0.2), f = hz(c, 2.6);
    const stomp = Math.max(0, sin(c.t * TAU * f)) * k;
    return { stepR: 0.14 * stomp, hip_R: [-16 * stomp, 0, 0], foot_R: [16 * stomp, 0, 0], torso: [9 * k, 0, 3 * sin(c.t * TAU * f) * k], head: [-2 * k, 5 * sin(c.t * TAU * f * 2) * k, 0], shoulder_L: [14 * k, 0, 22 * k], shoulder_R: [14 * k, 0, -22 * k], elbow_L: [-28 * k, 0, 0], elbow_R: [-28 * k, 0, 0] };
  },
  kick: (c) => {
    const u = clamp(c.t / c.dur);
    const back = bump(u / 0.45), swing = bump((u - 0.36) / 0.55);
    return { knee_R: [64 * back + 8 * swing, 0, 0], hip_R: [34 * back - 74 * swing, 0, 0], foot_R: [-10 * back + 20 * swing, 0, 0], torso: [8 * back - 13 * swing, -6 * swing, 0], head: [6 * swing, 0, 0], shoulder_L: [-55 * swing, 0, 24 * swing], shoulder_R: [42 * swing - 20 * back, 0, -24 * swing], stepR: 0.05 * back };
  },
  slip: (c) => {
    // 발이 앞으로 빠지며 뒤로 → 엉덩방아
    const k = clamp(c.t / 0.45), g = k * k, fl = bump(c.t / 0.55);
    const settle = c.t > 0.45 ? sin(clamp((c.t - 0.45) / 0.3) * PI) : 0;
    return {
      lift: 0.3 * fl, body: [-6 * g, 0, 0], torso: [-30 * fl + 6 * settle, 0, 0], head: [-14 * fl + 14 * settle, 0, 0],
      hip_L: [-96 * fl - 84 * g * (1 - fl), 0, 6], hip_R: [-70 * fl - 84 * g * (1 - fl), 0, -6],
      shoulder_L: [-130 * fl + 30 * g, 0, 45 * fl + 18 * g], shoulder_R: [-110 * fl + 30 * g, 0, -55 * fl - 18 * g], back: 0.34 * ease(k),
    };
  },
  throw: (c) => {
    // 오른손 던지기: 뒤로 빼기 → 휘두르기. 놓는 시점은 params.release(비율, 기본 0.55)
    const u = clamp(c.t / c.dur), rel = c.params.release ?? 0.55;
    const wind = ease(u / (rel * 0.72)) * (1 - ease((u - rel * 0.72) / (rel * 0.4)));
    const fly = ease((u - rel * 0.72) / (rel * 0.45)) * (1 - 0.6 * ease((u - rel - 0.2) / 0.3));
    return { shoulder_R: [48 * wind - 118 * fly, 0, -22 * wind - 8 * fly], elbow_R: [-92 * wind - 8 * fly, 0, 0], torso: [-9 * wind + 17 * fly, -26 * wind + 16 * fly, 0], head: [-2, 16 * wind - 8 * fly, 0], shoulder_L: [-62 * wind + 20 * fly, 0, 18], hip_L: [-18 * fly, 0, 0], foot_L: [18 * fly, 0, 0] };
  },
  // 무릎 MASTER 용 동작. 무릎이 없으면 몸을 낮추거나 걸어 올라가는 것으로 대신한다
  crouch: (c) => { const k = ease(c.t / 0.5) * (1 - ease((c.t - c.dur + 0.5) / 0.5)); return { drop: 0.18 * k, torso: [28 * k, 0, 0], head: [-16 * k, 0, 0] }; },
  stairs: (c) => { const p = stairPlan(c.params); return { ...noobGait(c, false), lift: p.rise * clamp(((c.travel ?? c.dist) - p.d0) / p.tread + 1, 0, p.steps) }; },
  // 기존 감정·연출 동작 (재사용)
  surprise: V1N.surprise, sad: V1N.sad, think: V1N.think, offer: V1N.offer, sitlaugh: V1N.sitlaugh,
};

// ── 무릎 MASTER 의 앉기·일어서기·쪼그리기·점프·계단·차기·넘어지기 ──────────
// g=1: 발은 선 자세 기준 위치(gz/gy)에 두고 bob·back 으로 골반만 옮긴다. 무릎·고관절·발목 각은 legs.mjs 가 푼다.
const R = PI / 180;
/** [[시각, 자세],…] 사이를 부드럽게 잇는다. 빠진 값은 0 */
function poseAt(frames, t) {
  let i = 0;
  while (i < frames.length - 2 && t > frames[i + 1][0]) i++;
  const [t0, a] = frames[i], [t1, b] = frames[i + 1];
  const k = ease((t - t0) / (t1 - t0)), out = {};
  for (const key of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const x = a[key], y = b[key];
    out[key] = Array.isArray(x ?? y) ? [0, 1, 2].map((n) => lerp(x?.[n] ?? 0, y?.[n] ?? 0, k)) : lerp(x ?? 0, y ?? 0, k);
  }
  return out;
}
const arms = (rx, rz = 0, elbow = 0) => ({ shoulder_L: [rx, 0, rz], shoulder_R: [rx, 0, -rz], elbow_L: [elbow, 0, 0], elbow_R: [elbow, 0, 0] });
/** 양발을 같은 자리에: z 앞뒤, y 높이, pitch 발끝 숙임(도). 발바닥이 바닥에 닿은 채 구르도록 보정 */
function feet(rig, z = 0, y = 0, pitch = 0, planted = true) {
  const r = planted ? roll(rig, pitch) : { dy: 0, dz: 0 };
  return { gzL: z + r.dz, gyL: y + r.dy, gpL: pitch, gzR: z + r.dz, gyR: y + r.dy, gpR: pitch };
}
/** 고관절에서 (앞 dz, 아래 dy<0)에 발목을 두는 고관절·무릎·발목 각(도). bodyRx: 골반 기울기 */
function legAngles(rig, dz, dy, bodyRx = 0) {
  const d = clamp(Math.hypot(dz, dy), 0.05, rig.len * 0.9999);
  const bend = 2 * Math.acos(d / rig.len) / R;
  const thigh = Math.atan2(dz, -dy) / R + bend / 2; // 수직 아래에서 앞으로 든 각
  const hip = -thigh - bodyRx;
  return { hip, knee: bend, foot: -(bodyRx + hip + bend) };
}
const floorSeat = (rig) => ({ bob: rig.thighHalf + 0.006 - rig.hipY, back: 0.43 }); // 바닥에 앉은 골반 위치

function sitFrames(c) {
  const rig = c.rig, seat = c.params.seat;
  const stand = { g: 1 };
  if (seat === undefined) {
    const f = floorSeat(rig);
    return [
      [0, stand],
      [0.4, { g: 1, bob: -0.2, back: 0.15, torso: [30, 0, 0], head: [-14, 0, 0], ...arms(-34, 8, -20) }],
      [0.8, { g: 1, bob: f.bob + 0.03, back: f.back - 0.04, torso: [14, 0, 0], head: [-5, 0, 0], body: [-3, 0, 0], ...arms(8, 16, -18) }],
      [1.1, { g: 1, bob: f.bob, back: f.back, body: [-6, 0, 0], torso: [-1, 0, 0], head: [5, 0, 0], ...arms(30, 18, -20) }],
    ];
  }
  // 의자·소파: 발을 모아 살짝 뛰어올라 좌면에 앉고 정강이를 앞으로 늘어뜨린다
  const chair = chairSeat(c);
  return [
    [0, stand],
    [0.38, { g: 1, ...feet(rig), bob: -0.13, back: 0.07, torso: [24, 0, 0], head: [-10, 0, 0], ...arms(28, 12, -15) }],
    [0.58, { g: 1, ...feet(rig, 0, 0.06, 18, false), bob: chair.bob + 0.09, back: 0.1, torso: [18, 0, 0], head: [-7, 0, 0], ...arms(-20, 12, -25) }],
    [0.8, { g: 1, ...feet(rig, 0.07, 0.2, 14, false), bob: chair.bob + 0.11, back: chair.back * 0.8, torso: [10, 0, 0], head: [-4, 0, 0], ...arms(-26, 10, -32) }],
    [1.08, chair.pose],
  ];
}
function chairSeat(c) {
  const rig = c.rig, seat = c.params.seat, back = c.params.back ?? 0.34;
  const hs = seat + rig.thighHalf, bob = hs - rig.hipY; // 허벅지가 좌면에 얹히는 골반 높이
  const gy = Math.max(0, hs - rig.bone * 0.94 - rig.ankleY), gz = -back + rig.bone + rig.bone * 0.34;
  const pose = { g: 1, ...feet(rig, gz, gy, gy > 0 ? 8 : 0, gy === 0), bob, back, torso: [-4, 0, 0], head: [3, 0, 0], ...arms(-20, 6, -45) };
  return { bob, back, pose };
}

function standFrames(c) {
  const rig = c.rig, stand = { g: 1 };
  if (c.params.seat === undefined) {
    const f = floorSeat(rig);
    return [
      [0, { g: 1, bob: f.bob, back: f.back, body: [-6, 0, 0], torso: [-1, 0, 0], head: [5, 0, 0], ...arms(30, 18, -20) }],
      [0.34, { g: 1, bob: f.bob + 0.05, back: f.back - 0.06, torso: [32, 0, 0], head: [-14, 0, 0], ...arms(-48, 14, -20) }],
      [0.68, { g: 1, bob: -0.3, back: 0.17, torso: [40, 0, 0], head: [-18, 0, 0], ...arms(-36, 10, -18) }],
      [1.12, stand],
    ];
  }
  const chair = chairSeat(c);
  return [
    [0, chair.pose],
    [0.3, { ...chair.pose, bob: chair.bob + 0.04, back: chair.back * 0.62, torso: [26, 0, 0], head: [-10, 0, 0], ...arms(10, 14, -25) }],
    [0.55, { g: 1, ...feet(rig), bob: -0.15, back: 0.08, torso: [24, 0, 0], head: [-9, 0, 0], ...arms(-34, 10, -20) }],
    [1.0, stand],
  ];
}

const DOWN = { backL: 0.43, L: { hip: -40, knee: 88 }, R: { hip: -28, knee: 55 } }; // 누운 자세
const downLeg = (side) => [DOWN[side].hip, DOWN[side].knee, -(-84 + DOWN[side].hip + DOWN[side].knee)];

const KNEE = {
  stop: null, // 아래에서 종전 멈추기에 발 들기를 더한다
  sit: (c) => {
    const frames = sitFrames(c), end = frames[frames.length - 1][0];
    return poseAt(frames, c.t * Math.max(1, end / c.dur));
  },
  sitlaugh: (c) => {
    const pose = KNEE.sit({ ...c, params: {} }), b = sin(c.t * TAU * 3.2), k = ease((c.t - 0.9) / 0.3);
    return { ...pose, torso: [(pose.torso?.[0] ?? 0) - 3 * b * k, 0, 0], head: [(pose.head?.[0] ?? 0) - 6 * Math.abs(b) * k, 0, 4 * b * k] };
  },
  standup: (c) => {
    const frames = standFrames(c), end = frames[frames.length - 1][0];
    return poseAt(frames, c.t * Math.max(1, end / c.dur));
  },
  crouch: (c) => {
    const depth = c.params.depth ?? 1;
    const down = { g: 1, bob: -0.3 * depth, back: 0.16 * depth, torso: [32 * depth, 0, 0], head: [-20 * depth, 0, 0], ...arms(-52 * depth, 10 * depth, -28 * depth) };
    const hold = sin(c.t * TAU * 0.7) * 0.008;
    const pose = poseAt([[0, { g: 1 }], [0.55, down], [Math.max(0.56, c.dur - 0.55), down], [c.dur, { g: 1 }]], c.t);
    return { ...pose, bob: (pose.bob ?? 0) + (c.t > 0.55 && c.t < c.dur - 0.55 ? hold : 0) };
  },
  jump: (c) => {
    const u = clamp(c.t / c.dur), h = c.params.height ?? 0.45, rig = c.rig;
    const air = bump((u - 0.19) / 0.56);
    const pose = poseAt([
      [0, { g: 1 }],
      [0.13, { g: 1, ...feet(rig), bob: -0.18, back: 0.08, torso: [28, 0, 0], head: [-10, 0, 0], ...arms(38, 8, -28) }],
      [0.23, { g: 1, ...feet(rig, 0, 0, 20), torso: [4, 0, 0], head: [-4, 0, 0], ...arms(-55, 12, -10) }],
      [0.42, { g: 1, ...feet(rig, -0.04, 0.15, 14, false), torso: [8, 0, 0], head: [-6, 0, 0], ...arms(-140, 14, -8) }],
      [0.54, { g: 1, ...feet(rig, -0.02, 0.14, 4, false), torso: [6, 0, 0], head: [-4, 0, 0], ...arms(-130, 16, -8) }],
      [0.73, { g: 1, ...feet(rig, 0, 0.028, -8, false), torso: [8, 0, 0], head: [-2, 0, 0], ...arms(-60, 22, -10) }],
      [0.78, { g: 1, ...feet(rig), bob: -0.06, back: 0.03, torso: [14, 0, 0], head: [-6, 0, 0], ...arms(-35, 24, -15) }],
      [0.83, { g: 1, ...feet(rig), bob: -0.19, back: 0.09, torso: [24, 0, 0], head: [-12, 0, 0], ...arms(-30, 26, -20) }],
      [1, { g: 1 }],
    ], u);
    return { ...pose, lift: h * air };
  },
  land: (c) => {
    const u = clamp(c.t / c.dur), air = 1 - clamp(u / 0.35), rig = c.rig;
    const pose = poseAt([
      [0, { g: 1, ...feet(rig, 0.02, 0.1, -6, false), torso: [6, 0, 0], ...arms(-30, 30, -10) }],
      [0.33, { g: 1, ...feet(rig, 0.02, 0.022, -8, false), torso: [6, 0, 0], ...arms(-30, 36, -10) }],
      [0.4, { g: 1, ...feet(rig), bob: -0.07, back: 0.04, torso: [14, 0, 0], head: [-6, 0, 0], ...arms(-30, 40, -15) }],
      [0.6, { g: 1, ...feet(rig), bob: -0.22, back: 0.11, torso: [30, 0, 0], head: [-15, 0, 0], ...arms(-40, 40, -25) }],
      [1, { g: 1 }],
    ], u);
    return { ...pose, lift: (c.params.height ?? 0.45) * air * air };
  },
  stairs: (c) => stairClimb(c),
  kick: (c) => {
    const u = clamp(c.t / c.dur);
    const back = bump((u - 0.05) / 0.4), swing = bump((u - 0.36) / 0.55), recoil = bump((u - 0.68) / 0.3);
    const weight = bump(u);
    return {
      knee_R: [72 * back + 5 * swing + 30 * recoil, 0, 0], hip_R: [30 * back - 78 * swing, 0, 0], foot_R: [-48 * back + 16 * swing, 0, 0],
      drop: 0.06 * back + 0.035 * swing, sway: 0.07 * weight, proll: 3 * weight, back: 0.02 * back + 0.05 * swing,
      torso: [10 * back - 14 * swing, -7 * swing, -3 * weight], head: [7 * swing - 3 * back, 0, 0],
      shoulder_L: [-58 * swing + 12 * back, 0, 30 * swing], shoulder_R: [44 * swing - 20 * back, 0, -28 * swing], elbow_L: [-18 * swing, 0, 0],
      stepR: 0.12 * ease(u / 0.1) * (1 - ease((u - 0.36) / 0.2)) + 0.12 * bump((u - 0.62) / 0.4),
    };
  },
  // 뒤로 넘어지기: 발을 딛은 채 무릎이 꺾이며 엉덩이가 내려가고, 이어 무릎을 세운 채 눕는다.
  // 관절각만 지정하고 바닥 높이는 stage 의 자동 접지가 맞춘다(앞부분 각은 발이 제자리에 남도록 역산).
  fall: (c) => {
    const rig = c.rig, k = clamp(c.t / 0.52), g = k * k;
    const bounce = c.t > 0.52 ? sin(clamp((c.t - 0.52) / 0.3) * PI) * 9 : 0;
    const settle = c.t > 0.52 ? sin(clamp((c.t - 0.55) / 0.4) * PI) : 0;
    const flail = bump(c.t / 0.62), buckle = bump(c.t / 0.5);
    const down = ease(c.t / 0.42), back = DOWN.backL * ease(c.t / 0.42), lie = ease((c.t - 0.38) / 0.3);
    const body = -84 * g + bounce;
    const planted = legAngles(rig, back, -lerp(rig.hipY - rig.ankleY, 0.13, down), body);
    const leg = (side) => {
      const [hip, knee, foot] = downLeg(side);
      const k2 = lerp(planted.knee, knee, lie) + 14 * settle * (side === 'R' ? 1 : 0.4);
      return { [`hip_${side}`]: [lerp(planted.hip, hip, lie) - 24 * bump((c.t - 0.3) / 0.5), 0, (side === 'L' ? 3 : -3) * lie], [`knee_${side}`]: [k2, 0, 0], [`foot_${side}`]: [lerp(planted.foot, foot, lie), 0, 0] };
    };
    return {
      body: [body, 0, 0], head: [22 * g - 8 * flail, 0, 0], torso: [10 * buckle, 0, 0],
      ...leg('L'), ...leg('R'),
      shoulder_L: [-105 * flail - 12 * g, 0, 40 * flail + 30 * g], shoulder_R: [-120 * flail - 12 * g, 0, -40 * flail - 30 * g],
      elbow_L: [-30 * flail, 0, 0], elbow_R: [-30 * flail, 0, 0],
      back,
    };
  },
  // 일어나기: 누움 → 무릎을 당겨 앉기 → 발을 딛고 상체를 숙여 → 무릎을 펴며 일어섬
  getup: (c) => {
    const u = clamp(c.t / c.dur), rig = c.rig, f = floorSeat(rig);
    const sit = legAngles(rig, f.back, rig.ankleY - (rig.hipY + f.bob), -6); // 바닥에 앉았을 때의 다리 각(일어서기의 시작과 같은 발 위치)
    if (u < 0.5) {
      // 0.42 에서 관절각 지정 → 발 위치 지정(g=1)으로 넘긴다. 두 자세는 같은 모양이다
      const k = ease((u - 0.04) / 0.38), planted = u >= 0.42, pose = planted ? { g: 1, bob: f.bob } : {};
      for (const side of ['L', 'R']) {
        const [hip, knee, foot] = downLeg(side);
        pose[`hip_${side}`] = planted ? [0, 0, 0] : [lerp(hip, sit.hip, k), 0, 0];
        pose[`knee_${side}`] = planted ? [0, 0, 0] : [lerp(knee, sit.knee, k), 0, 0];
        pose[`foot_${side}`] = planted ? [0, 0, 0] : [lerp(foot, sit.foot, k), 0, 0];
      }
      const lie = arms(-12, 30, 0), seated = arms(30, 18, -20);
      for (const key of Object.keys(lie)) pose[key] = lie[key].map((v, i) => lerp(v, seated[key][i], k));
      return { ...pose, back: f.back, body: [lerp(-84, -6, k), 0, 0], head: [lerp(22, 5, k), 0, 0], torso: [lerp(0, -1, k), 0, 0] };
    }
    const frames = standFrames({ ...c, params: {} });
    return poseAt(frames, ((u - 0.5) / 0.5) * frames[frames.length - 1][0]);
  },
};

// ── 계단 오르기 ────────────────────────────────────────────────────────
// 한 발이 한 칸씩 번갈아 딛는다. 진행 거리(dist)만으로 발 위치를 정하므로 디딘 발은 계단에 고정된다.
export const STAIRS = { rise: 0.16, tread: 0.48, steps: 3, lead: 2 };
/** 이동 거리 D, 첫 단 앞면까지의 거리 d0, 높이 H */
export function stairPlan(params = {}) {
  const rise = params.rise ?? STAIRS.rise, tread = params.tread ?? STAIRS.tread, steps = params.steps ?? STAIRS.steps, lead = params.lead ?? STAIRS.lead;
  return { rise, tread, steps, lead, D: (lead + steps) * tread, d0: (lead - 0.5) * tread, H: rise * steps };
}
function stairClimb(c) {
  const { rise, tread, steps, lead, D } = stairPlan(c.params);
  const rig = c.rig, M = lead + steps, s = clamp(c.travel ?? c.dist, 0, D);
  const height = (n) => rise * clamp(n - lead + 1, 0, steps);
  const rootH = rise * clamp(s / tread - lead + 0.6, 0, steps);
  const start = ease(s / (0.45 * tread));
  const foot = (first) => { // first: 처음 딛고 있는 자리 번호(-1 오른발, 0 왼발). 둘 다 z=0
    for (let n = first; n < M; n += 2) {
      const next = Math.min(n + 2, M);
      const lift = n === -1 ? 0 : n === M - 1 ? (M - 0.45) * tread : (n + 0.7) * tread;
      const land = n === -1 ? 0.5 * tread : n === M - 1 ? M * tread : (n + 1.5) * tread;
      const za = Math.max(n, 0) * tread, zb = next * tread, ya = height(n), yb = height(next);
      if (s < lift) return { z: za, y: ya, pitch: 30 * ease((s - (lift - 0.3 * tread)) / (0.3 * tread)), planted: true };
      if (s < land) {
        const v = (s - lift) / (land - lift);
        return { z: lerp(za, zb, ease((v - 0.22) / 0.78)), y: lerp(ya, yb, ease(v / 0.5)) + 0.065 * sin(PI * v) * start, pitch: (lerp(30, 0, ease(v)) + 14 * sin(PI * v)) * start, planted: false };
      }
    }
    return { z: D, y: height(M), pitch: 0, planted: true };
  };
  const L = foot(0), R = foot(-1);
  const place = (f, side) => {
    const r = roll(rig, f.pitch); // 뜬 발도 발끝이 목표 높이 아래로 내려가지 않게 같은 보정
    return { [`gz${side}`]: f.z - s + r.dz, [`gy${side}`]: f.y - rootH + r.dy, [`gp${side}`]: f.pitch };
  };
  const moving = ease(s / (tread * 0.8)) * ease((D - s) / (tread * 0.8));
  const swing = clamp((L.z - R.z) / tread, -1, 1);
  return {
    g: 1, ...place(L, 'L'), ...place(R, 'R'), lift: rootH, bob: -0.07 * moving, sway: 0.02 * swing * moving,
    torso: [14 * moving, 3 * swing, 0], head: [-6 * moving, -3 * swing, 0],
    shoulder_L: [26 * swing, 0, 4], shoulder_R: [-26 * swing, 0, -4], elbow_L: [-26 * moving, 0, 0], elbow_R: [-26 * moving, 0, 0],
  };
}

// 무릎 MASTER(c.rig)면 무릎 동작을, 아니면 종전 동작을 쓴다
const plainStop = NOOB.stop;
KNEE.stop = (c) => {
  const { hip_L, foot_L, ...pose } = plainStop(c);
  return { ...pose, stepL: 0.09 * bump(c.t / 0.3), stepR: 0.09 * bump((c.t - 0.06) / 0.3) };
};
for (const [name, knee] of Object.entries(KNEE)) {
  const plain = NOOB[name];
  NOOB[name] = (c) => (c.rig ? knee(c) : plain(c));
}

// 구비 앉기: 몸통 앞을 들고(-rx) 앞다리는 수직 유지, 뒷다리는 앞으로 접는다
const gsit = (k) => ({ body: [-27 * k, 0, 0], head: [22 * k, 0, 0], leg_FL: [27 * k, 0, 0], leg_FR: [27 * k, 0, 0], leg_BL: [-60 * k, 0, 0], leg_BR: [-60 * k, 0, 0], tail: [-20 * k, 0, 0] });
const glie = (k) => ({ leg_FL: [-86 * k, 0, 4 * k], leg_FR: [-86 * k, 0, -4 * k], leg_BL: [84 * k, 0, 8 * k], leg_BR: [84 * k, 0, -8 * k], head: [6 * k, 0, 0], ear_L: [-14 * k, 0, -10 * k], ear_R: [-14 * k, 0, 10 * k], stepFL: 0.05 * k, stepFR: 0.05 * k, stepBL: 0.05 * k, stepBR: 0.05 * k });

const GUBBY = {
  idle: V1G.idle,
  walk: (c) => gubbyGait(c, false),
  run: (c) => gubbyGait(c, true),
  follow: (c) => {
    const w = ease((c.speed - 0.5) / 0.9), still = 1 - ease(c.speed / 0.3);
    const a = gubbyGait(c, false), b = gubbyGait(c, true), i = V1G.idle(c), out = {};
    for (const key of new Set([...Object.keys(a), ...Object.keys(b), ...Object.keys(i)])) {
      const v = a[key] ?? b[key] ?? i[key];
      if (Array.isArray(v)) out[key] = [0, 1, 2].map((n) => lerp(lerp(a[key]?.[n] ?? 0, b[key]?.[n] ?? 0, w), i[key]?.[n] ?? 0, still));
      else out[key] = lerp(lerp(a[key] ?? 0, b[key] ?? 0, w), i[key] ?? 0, still);
    }
    return out;
  },
  stop: (c) => {
    const k = 1 - ease(c.t / 0.45);
    return { body: [9 * k, 0, 0], head: [-10 * k, 0, 0], leg_FL: [-22 * k, 0, 0], leg_FR: [-22 * k, 0, 0], leg_BL: [-10 * k, 0, 0], leg_BR: [-10 * k, 0, 0], ear_L: [20 * k, 0, 0], ear_R: [20 * k, 0, 0] };
  },
  turn: V1G.turn,
  jump: V1G.jump,
  land: (c) => {
    const u = clamp(c.t / c.dur), air = 1 - clamp(u / 0.35), hit = bump((u - 0.3) / 0.7);
    return { lift: (c.params.height ?? 0.34) * air * air, drop: 0.055 * hit, head: [10 * hit, 0, 0], leg_FL: [-20 * air, 0, 10 * hit], leg_FR: [-20 * air, 0, -10 * hit], leg_BL: [20 * air, 0, 0], leg_BR: [20 * air, 0, 0], ear_L: [24 * hit - 20 * air, 0, -14 * hit], ear_R: [24 * hit - 20 * air, 0, 14 * hit], tail: [18 * hit, 0, 0] };
  },
  sit: (c) => gsit(ease(c.t / 0.45)),
  lie: (c) => glie(ease(c.t / 0.55)),
  getup: (c) => {
    const k = 1 - ease(c.t / c.dur), pose = glie(k);
    pose.head = [-12 * bump(c.t / c.dur), 0, 0];
    return pose;
  },
  tilt: V1G.tilt,
  bow: (c) => { const k = ease(c.t / 0.35) * (1 - ease((c.t - c.dur + 0.35) / 0.35)); return { head: [34 * k, 0, 0], body: [8 * k, 0, 0], ear_L: [-12 * k, 0, 0], ear_R: [-12 * k, 0, 0] }; },
  earsUp: (c) => { const k = ease(c.t / 0.22); return { ear_L: [14 * k, 0, 8 * k], ear_R: [14 * k, 0, -8 * k], head: [-7 * k, 0, 0] }; },
  earsDown: (c) => { const k = ease(c.t / 0.45); return { ear_L: [-72 * k, 0, -12 * k], ear_R: [-72 * k, 0, 12 * k], head: [12 * k, 0, 0] }; },
  ears: V1G.ears,
  wag: (c) => { const k = ease(c.t / 0.2), s = sin(c.t * TAU * hz(c, 2.8)); return { tail: [8 * k, 40 * s * k, 0], body: [0, 0, 2.5 * s * k], head: [-3 * k, 0, -3 * s * k] }; },
  sniff: (c) => { const k = ease(c.t / 0.3), j = sin(c.t * TAU * hz(c, 5)); return { body: [9 * k, 0, 0], head: [(29 + 3 * j) * k, 7 * sin(c.t * TAU * 0.9) * k, 0], ear_L: [8 * k, 0, 0], ear_R: [-4 * k, 0, 0], tail: [0, 10 * sin(c.t * TAU * 2) * k, 0] }; },
  eat: V1G.nibble, nibble: V1G.nibble,
  // 바닥의 물건을 입으로 물기: 앞다리를 뻗어 앞몸을 낮추고 고개를 숙인다
  grab: (c) => {
    const k = ease(c.t / (c.dur * 0.55)) * (1 - ease((c.t - c.dur * 0.62) / (c.dur * 0.38)));
    return { body: [30 * k, 0, 0], head: [42 * k, 0, 0], leg_FL: [-74 * k, 0, 6 * k], leg_FR: [-74 * k, 0, -6 * k], leg_BL: [-30 * k, 0, 0], leg_BR: [-30 * k, 0, 0], ear_L: [-16 * k, 0, 0], ear_R: [-16 * k, 0, 0], tail: [28 * k, 0, 0] };
  },
  recoil: (c) => {
    const k = ease(c.t / 0.13), hop = bump(c.t / 0.36);
    return { lift: 0.22 * hop, body: [-10 * k, 0, 0], head: [-6 * k, 0, 0], ear_L: [-30 * k, 0, -18 * k], ear_R: [-30 * k, 0, 18 * k], leg_FL: [-30 * hop - 10 * k, 0, 10 * k], leg_FR: [-30 * hop - 10 * k, 0, -10 * k], leg_BL: [16 * hop, 0, 0], leg_BR: [16 * hop, 0, 0], tail: [26 * k, 0, 0] };
  },
  joy: V1G.joy,
  surprise: V1G.surprise, lookAway: V1G.lookAway,
};

export const LIBRARY = { 'GA-CHAR-NOOB': NOOB, 'GA-CHAR-GUBBY': GUBBY };

// ── 동작 MASTER 목록 (ID, 한글명, 기본 시간, 예시 파라미터) ──
const row = (id, name, dur, extra = {}) => ({ id, name, dur, ...extra });
export const CATALOG = {
  'GA-CHAR-NOOB': [
    row('idle', '대기', 1.6), row('walk', '걷기', 2.0, { move: 1.3 }), row('run', '달리기', 1.4, { move: 2.2 }), row('stop', '멈추기', 1.0), row('turn', '방향 전환', 1.2, { face: 110 }),
    row('jump', '점프', 1.2), row('land', '착지', 1.0), row('sit', '앉기', 1.6), row('standup', '일어서기', 1.3), row('fall', '넘어지기', 1.4),
    row('getup', '넘어진 뒤 일어나기', 1.8), row('wave', '손 흔들기', 1.8), row('clap', '박수', 1.8), row('point', '가리키기', 1.4), row('pickup', '소품 집기', 1.8, { prop: 'ball' }),
    row('putdown', '소품 내려놓기', 1.8, { prop: 'ball' }), row('give', '소품 건네기', 1.6, { prop: 'icecream' }), row('receive', '소품 받기', 1.6, { prop: 'gift_box' }), row('eat', '먹기', 2.2, { prop: 'icecream' }), row('drink', '마시기', 2.0, { prop: 'cup' }),
    row('nod', '고개 끄덕이기', 1.5), row('shake', '고개 젓기', 1.5), row('bow', '고개 숙이기', 1.8), row('lookback', '뒤돌아보기', 1.5), row('recoil', '놀라 물러나기', 1.3, { back: 0.55 }),
    row('laugh', '웃으며 움직이기', 1.8), row('cry', '울기', 2.2), row('angry', '화내기', 2.0), row('kick', '발로 차기', 1.2), row('slip', '미끄러지기', 1.6), row('crouch', '쪼그려 앉기', 1.8), row('stairs', '계단 오르기', 3.2, { move: 2.4 }),
  ],
  'GA-CHAR-GUBBY': [
    row('idle', '대기', 1.6), row('walk', '걷기', 2.0, { move: 1.0 }), row('run', '달리기', 1.3, { move: 2.0 }), row('stop', '멈추기', 0.9), row('turn', '방향 전환', 1.2, { face: 110 }),
    row('follow', '뉴비 따라가기', 2.4, { followNoob: true }), row('jump', '점프', 1.1), row('land', '착지', 0.9), row('sit', '앉기', 1.5), row('lie', '눕기', 1.7),
    row('getup', '일어나기', 1.2), row('tilt', '고개 기울이기', 1.3), row('bow', '고개 숙이기', 1.5), row('earsUp', '귀 세우기', 1.0), row('earsDown', '귀 내리기', 1.4),
    row('wag', '꼬리 흔들기', 1.6), row('sniff', '냄새 맡기', 1.8), row('eat', '먹기', 1.8), row('recoil', '놀라 물러나기', 1.2, { back: 0.45 }), row('joy', '기뻐서 뛰기', 1.8),
  ],
};
