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
  walk: { A: 0.23, duty: 0.58, lift: 0.085, heel: 7, toe: 24, sway: 0.022, arm: 26, yaw: 3 },
  run: { A: 0.24, duty: 0.36, lift: 0.19, heel: 0, toe: 30, sway: 0.008, arm: 46, yaw: 4.5 },
};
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
  const kind = run ? 'run' : 'walk', g = GAIT[kind];
  const cycle = 2 * g.A / g.duty;               // 한 주기 이동거리
  const ph = (((c.dist / cycle) % 1) + 1) % 1;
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
    bob = lerp(height(g.duty * 0.9999), height(0), v) + 0.07 * 4 * v * (1 - v);
  }
  const k = Math.cos(TAU * ph); // +1 = 왼발이 앞
  return {
    g: 1, gzL: L.z, gyL: L.y, gpL: L.pitch, gzR: R.z, gyR: R.y, gpR: R.pitch, sway, bob,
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
  // 기존 감정·연출 동작 (재사용)
  surprise: V1N.surprise, sad: V1N.sad, think: V1N.think, offer: V1N.offer, sitlaugh: V1N.sitlaugh,
};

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
    row('laugh', '웃으며 움직이기', 1.8), row('cry', '울기', 2.2), row('angry', '화내기', 2.0), row('kick', '발로 차기', 1.2), row('slip', '미끄러지기', 1.6),
  ],
  'GA-CHAR-GUBBY': [
    row('idle', '대기', 1.6), row('walk', '걷기', 2.0, { move: 1.0 }), row('run', '달리기', 1.3, { move: 2.0 }), row('stop', '멈추기', 0.9), row('turn', '방향 전환', 1.2, { face: 110 }),
    row('follow', '뉴비 따라가기', 2.4, { followNoob: true }), row('jump', '점프', 1.1), row('land', '착지', 0.9), row('sit', '앉기', 1.5), row('lie', '눕기', 1.7),
    row('getup', '일어나기', 1.2), row('tilt', '고개 기울이기', 1.3), row('bow', '고개 숙이기', 1.5), row('earsUp', '귀 세우기', 1.0), row('earsDown', '귀 내리기', 1.4),
    row('wag', '꼬리 흔들기', 1.6), row('sniff', '냄새 맡기', 1.8), row('eat', '먹기', 1.8), row('recoil', '놀라 물러나기', 1.2, { back: 0.45 }), row('joy', '기뻐서 뛰기', 1.8),
  ],
};
