// 동작 MASTER (motion 2). 기존 motion.mjs 의 동작을 그대로 쓰고 부족한 동작만 더한다.
// 반환 형식: { 관절short: [rx,ry,rz](도), lift, drop, back, stepL.. (m, 다리를 몸 안으로 올림),
//             ik: { L|R: { at: [x,y,z] (몸통 관절 기준 m) | self:'mouth'|'eyes', w } } }
import { poseAt } from './flow.mjs';
import { bipedGait, heelRise, legUnit, pelvis, quadGait, squat, stancePitch, swingPitch } from './gait.mjs';
import { ACTIONS } from './motion.mjs';
import { ROBOT, RIDE } from './robot.mjs';
import { CHARACTERS } from './characters.mjs';

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;
const ease = (t) => { t = clamp(t); return t * t * (3 - 2 * t); };
const bump = (t) => (t <= 0 || t >= 1 ? 0 : Math.sin(Math.PI * t));
const sin = Math.sin, cos = Math.cos, PI = Math.PI, TAU = Math.PI * 2, R2D = 180 / Math.PI;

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
  if (c.rig) return {}; // 무릎 MASTER 의 걸음은 이동 궤적 전체를 보고 planSteps 가 만든다. 아래는 1.1.0 이하(기존 씬 재현용)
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
  run: { heel: 0, toe: 40, sway: 0.008, yaw: 4.5 },
};
// 속도(m/s) → 발 앞뒤 반폭 A(m), 디딤 비율, 발 드는 높이(m), 팔 흔듦(도).
// 한 주기 거리 = 2A/duty. 다리 길이 0.67 m 기준: 보통 걷기 0.9 m/s ≈ 2.0, 빠른 걷기 1.6 m/s ≈ 2.6, 달리기 3.2 m/s ≈ 3.0 걸음/초
const STRIDE = {
  walk: { speed: [0.4, 1.0, 1.8], A: [0.17, 0.3, 0.35], duty: [0.64, 0.6, 0.54], lift: [0.055, 0.075, 0.105], arm: [16, 24, 36] },
  run: { speed: [2.0, 3.2, 4.5], A: [0.26, 0.3, 0.34], duty: [0.34, 0.28, 0.25], lift: [0.16, 0.2, 0.23], arm: [42, 50, 55] },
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
const STANCE_KNEE = { walk: [[0, 6], [0.18, 18], [0.55, 9], [0.78, 14], [1, 42]], run: [[0, 18], [0.42, 52], [1, 10]] }; // 달리기: 착지 충격을 깊게 받고 밀어낼 때 편다

/**
 * 빠르기 변화(push, m/s²)와 걷기·달리기에 따른 몸의 기울기(도)와, 골반이 지지발 가운데보다 앞서는 거리(m).
 * 빨라질 때는 발이 뒤에 남아 지면을 밀고, 멈출 때는 발이 앞에 놓여 버틴다.
 */
function balance(push, run, k) {
  return {
    lean: clamp((Math.atan(push / 9.81) / (PI / 180)) * 0.55, -13, 17) + lerp(2.5, 10, run) * k,
    off: lerp(0, 0.05, run) * k + clamp(push * 0.027, -0.14, 0.1),
  };
}

/** 발바닥 둥근 모서리를 따라 지면 위를 구를 때 발목이 평평한 착지 위치에서 벗어나는 양 */
function roll(rig, deg) {
  const a = deg * PI / 180, c = a < 0 ? rig.heel : rig.toe;
  return { dy: c.y - (c.y * Math.cos(a) - c.z * sin(a)), dz: c.z - (c.y * sin(a) + c.z * Math.cos(a)) + rig.round * a };
}

// 속도·걷기/달리기에 따른 보행 값을 섞는다(r: 0 걷기 ↔ 1 달리기)
function gaitMix(pace, r) {
  const w = { ...GAIT.walk, ...gaitStride(pace, false) }, v = { ...GAIT.run, ...gaitStride(pace, true) };
  return Object.fromEntries(Object.keys(w).map((k) => [k, lerp(w[k], v[k], r)]));
}
/** 달리기 보폭을 줄이는 배율: 보폭이 다리보다 길어 디딘 발이 땅에 닿지 못하는 아주 짧은 다리만 줄인다. 닿는 체형은 1(원래 달리기 그대로) */
const runFit = (rig) => Math.min(1, rig.len / 0.42);
/** 걷기 값 w 와 달리기 값을 섞는다. 한쪽에만 있는 값은 그 값을 그대로 쓴다(걷기↔달리기로 바뀌는 짧은 동안에만 섞인다) */
function walkRun(w, pace, r, fit) {
  const v = { ...GAIT.run, ...gaitStride(pace, true), behind: 0 };
  for (const k of ['A', 'lift', 'sway', 'cycle']) v[k] *= fit;
  return Object.fromEntries([...new Set([...Object.keys(w), ...Object.keys(v)])].map((k) => [k, lerp(w[k] ?? v[k], v[k] ?? w[k], r)]));
}
const frac = (x) => ((x % 1) + 1) % 1;
const follow = (x, target, fps, tau) => x + (target - x) * Math.min(1, 1 / (fps * tau));

/**
 * 걷기·달리기의 걸음을 이동 궤적 전체에서 정한다. 발은 지면(이동 경로) 좌표에 놓고, 몸 기준 위치는 프레임마다 뺀다.
 * 그래서 속도가 바뀌거나 관성으로 밀려나도 디딘 발은 미끄러지지 않고, 멈추면 뒤에 남은 발을 모아 선다.
 * rows: 프레임별 {speed}. kind(f): 'walk' | 'run' | 'other'(다른 이동) | null. 결과는 rows[f].loco.
 */
export function planSteps(rows, kind, rig, fps) {
  const dt = 1 / fps, base = Math.sqrt(rig.len ** 2 - rig.splay ** 2);
  const nat = rig.natural, mix = nat ? (p, x) => walkRun(bipedGait(rig, p), p, x, runFit(rig)) : gaitMix; // 시네마틱 장면: 걷기는 체형에 맞춘 걸음(gait.mjs), 달리기는 원래의 달리기. 서로의 규칙을 쓰지 않는다
  const size = (run) => (nat ? lerp(rig.len / 0.67, runFit(rig), run) : 1);
  const reach = (len, z) => Math.sqrt(Math.max(len * len - z * z - rig.splay ** 2, 0.04));
  for (const row of rows) row.loco = null;
  // 가속은 3프레임 앞을 본다: 몸이 먼저 기울고 발이 따라온다
  const accel = (i) => { const j = clamp(i + 3, 1, rows.length - 2); return ((rows[j + 1].speed - rows[j - 1].speed) * fps) / 2; };

  let f = 0, carry = null;
  while (f < rows.length) {
    const first = kind(f);
    if (!(first === 'walk' || first === 'run') || rows[f].speed <= 0.05) { f++; carry = null; continue; }

    // 1) 구간: 걷기·달리기 중이거나 그 뒤 관성으로 밀려가는 동안
    const f0 = f, frames = [];
    let s = 0, pace = rows[f].want ?? rows[f].speed, r = first === 'run' ? 1 : 0, speed = rows[f].speed, cycle = mix(pace, r).cycle, push = 0;
    let phase = mix(pace, r).duty / 2 + 0.5; // 출발: 한 발은 디딤 중간, 다른 발은 바로 뗀다
    const phase0 = phase;
    for (; f < rows.length; f++) {
      const k = kind(f);
      if (k === 'other' || (f > f0 && rows[f].speed < (k ? 0.05 : 0.25))) break;
      const moving = k === 'walk' || k === 'run';
      pace = follow(pace, moving ? rows[f].want ?? rows[f].speed : rows[f].speed, fps, 0.2);
      push = follow(push, accel(f), fps, 0.09);
      r = follow(r, moving ? (k === 'run' ? 1 : 0) : (pace > 2.4 ? 1 : 0), fps, 0.22);
      speed = follow(speed, rows[f].speed, fps, 0.12);
      const g = mix(pace, r);
      cycle = follow(cycle, g.cycle, fps, 0.3);
      const step = rows[f].speed * dt;
      s += step;
      phase += Math.max(step / cycle, 0.9 * dt);
      const k1 = nat ? lerp(ease(speed / (0.45 * Math.sqrt(size(0)))), ease(speed / 0.9), r) : ease(speed / 0.9), tilt = balance(push, r, k1);
      frames.push({ f, s, phase, g, r, k: k1, push, lean: tilt.lean, off: tilt.off * size(r) + (g.behind ?? 0) * k1 }); // behind: 엉덩이가 디딘 구간의 가운데보다 앞서야 뒷다리가 펴진 채 민다
    }
    const tail = []; // 구간 뒤 남은 밀림
    let end = s;
    for (let i = f; i < rows.length && !kind(i) && rows[i].speed > 0.005; i++) tail.push((end += rows[i].speed * dt));
    const posAt = (ph) => { // 그 위상일 때의 이동 거리
      if (ph >= frames[frames.length - 1].phase) return end;
      let i = 0;
      while (frames[i].phase < ph) i++;
      const a = i ? frames[i - 1] : { phase: phase0, s: 0 }, b = frames[i];
      return lerp(a.s, b.s, clamp((ph - a.phase) / (b.phase - a.phase)));
    };

    // 2) 두 발
    const feet = ['L', 'R'].map((side, i) => {
      const o = i * 0.5, u = frac(phase0 + o), g = frames[0].g;
      const at = carry ? carry[i] : 0;
      return { side, o, u, pos: at, y: 0, pitch: 0, swing: u >= g.duty, from: at, liftU: u, liftPitch: 0 };
    });
    const stance = (foot, q, g, k, run) => {
      const flat = (q < 0.16 ? -g.heel * (1 - ease(q / 0.16)) : g.toe * ease((q - 0.62) / 0.38)) * k;
      foot.pitch = nat ? lerp(stancePitch(q, g) * k, flat, run) : flat;
      foot.y = 0;
    };
    const record = (fr, i) => {
      const { g, r: run, k } = fr, legs = { g: 1, soft: 0.014 * run * k };
      const shift = sin(TAU * (fr.phase - g.duty / 2 + 0.25)), tip = rig.half * Math.sin((lerp(2.2, 1.2, run) * shift * k * PI) / 180); // tip: 골반이 기울어 디딘 쪽 엉덩이가 오르는 만큼
      const hips = nat && run < 1 ? pelvis(rig, g, fr.off, roll)(fr.phase) * k - Math.abs(tip) : 0;
      if (nat && run < 1) for (const foot of feet) if (!foot.swing && foot.u / g.duty > 0.45) { // 뒤꿈치는 무릎이 한 번에 굽어 가도록 필요한 만큼만 든다
        const q = clamp(foot.u / g.duty); foot.pitch = lerp(heelRise(rig, q, foot.pos - fr.s, base + hips + (foot.side === 'L' ? tip : -tip), roll) * k, foot.pitch, run);
      } else if (foot.swing && foot.flat !== undefined && foot.v < 0.35) { // 막 뗀 발: 무릎이 다시 펴지지 않게 발끝으로 끝까지 민다
        const a = heelRise(rig, 1, foot.flat - fr.s, base + hips + (foot.side === 'L' ? tip : -tip) - foot.up, roll) * k * (1 - run);
        if (a > foot.pitch) { const d = roll(rig, a); Object.assign(foot, { pitch: a, pos: foot.flat + d.dz, y: d.dy + foot.up }); }
      }
      const planted = [];
      for (const foot of feet) {
        const d = roll(rig, foot.pitch);
        const z = foot.pos - fr.s + (foot.swing ? 0 : d.dz), y = foot.y + (foot.swing ? 0 : d.dy);
        const rel = clamp(z, -0.52 * size(run), 0.52 * size(run));
        Object.assign(legs, { [`gz${foot.side}`]: rel, [`gy${foot.side}`]: y, [`gp${foot.side}`]: foot.pitch });
        if (!foot.swing) planted.push({ u: foot.u, z: rel, y });
      }
      // 골반 높이: 디딘 다리가 목표 무릎 각이 되도록. 두 발이 닿는 동안 뒷발에서 앞발로 체중을 넘긴다
      const height = (z, q, y) => reach(rig.len * Math.cos((nat ? keys(STANCE_KNEE.run, q) : lerp(keys(STANCE_KNEE.walk, q), keys(STANCE_KNEE.run, q), run)) * PI / 360), z) + y - base;
      const at = (p) => height(p.z, clamp(p.u / g.duty), p.y);
      let bob;
      if (planted.length === 2) {
        const [lead, trail] = planted.sort((a, b) => a.u - b.u);
        bob = Math.min(lerp(at(trail), at(lead), ease(lead.u / Math.max(g.duty - 0.5, 0.06))), at(lead) + 0.012);
      } else if (planted.length === 1) bob = at(planted[0]);
      else {
        const w = clamp((frac(fr.phase * 2) / 2 - g.duty) / Math.max(0.5 - g.duty, 0.02));
        bob = lerp(height(-g.A - fr.off, 1, roll(rig, g.toe).dy), height(g.A - fr.off, 0, 0), w) + lerp(0.03, 0.075, run) * size(run) * 4 * w * (1 - w);
      }
      if (nat && run < 1) bob = lerp(hips, bob * k, run); else bob *= k;
      for (const p of planted) bob = Math.min(bob, reach(rig.len * 0.998, p.z) + p.y - base);
      legs.bob = bob;
      legs.sway = g.sway * shift * k;
      legs.pyaw = -g.yaw * cos(TAU * fr.phase) * k;
      legs.proll = lerp(2.2, 1.2, run) * shift * k;
      // 팔은 후속 움직임에서 늦어지는 만큼 조금 앞선 위상으로 준다
      const c = cos(TAU * (fr.phase + lerp(0.045, 0.125, run))), h = cos(TAU * fr.phase);
      // 기울기는 골반부터(body): 다리는 IK 가 발을 제자리에 둔 채 따라 맞춘다. 머리는 거의 수평을 유지한다
      const lean = fr.lean;
      const upper = {
        body: [lean * 0.55, 0, 0],
        shoulder_L: [g.arm * c * k, 0, lerp(2, 6, run) * k], shoulder_R: [-g.arm * c * k, 0, -lerp(2, 6, run) * k],
        elbow_L: [lerp(-14 + 9 * c, -68, run) * k, 0, 0], elbow_R: [lerp(-14 - 9 * c, -68, run) * k, 0, 0],
        torso: [lean * 0.45 + 0.8 * k, 1.6 * g.yaw * h * k, -lerp(1.6, 0.8, run) * shift * k],
        head: [-lean * 0.75, -g.yaw * 0.9 * h * k, 0],
      };
      rows[i].loco = { legs, upper, from: f0 / fps, run };
    };

    for (const fr of frames) {
      const { g, k, r: run } = fr;
      for (const foot of feet) {
        const u = frac(fr.phase + foot.o), wrapped = u < foot.u - 0.5;
        foot.u = u;
        if (!foot.swing && u >= g.duty && !wrapped) Object.assign(foot, { swing: true, from: foot.pos, liftU: nat ? lerp(g.duty, u, run) : u, liftPitch: foot.pitch });
        if (foot.swing) {
          const to = posAt(fr.phase + (1 - u) + g.duty / 2) - fr.off;
          if (wrapped) { // 착지
            foot.swing = false; foot.flat = undefined;
            foot.pos = posAt(fr.phase - u + g.duty / 2) - fr.off;
            stance(foot, u / g.duty, g, k, run);
          } else {
            const v = clamp((u - foot.liftU) / Math.max(1 - foot.liftU, 0.05));
            const a = roll(rig, foot.liftPitch), b = roll(rig, -g.heel * k);
            const fly = { pos: lerp(foot.from + a.dz, to + b.dz, ease(v)), y: lerp(a.dy, b.dy, ease(v)) + g.lift * Math.max(k, 0.65) * sin(PI * Math.pow(v, 0.85)), pitch: lerp(foot.liftPitch, -g.heel * k, ease(v)) };
            if (nat && run < 0.999) { // 걷기: 발바닥이 지면에서 떨어진 높이로 정한다: 발목은 기울기만큼 오르므로 필요한 만큼만 무릎이 굽는다
              const pitch = swingPitch(v, foot.liftPitch, { heel: g.heel * k }), d = roll(rig, pitch), e = ease(v) + 0.9 * v * (1 - v) ** 2; // 발끝으로 민 빠르기를 이어받아 나오고 착지 앞에서 느려진다
              const up = g.clear * Math.max(k, 0.65) * (v < 0.38 ? ease(v / 0.38) : 1 - ease((v - 0.38) / 0.62)), flat = lerp(foot.from, to, e);
              Object.assign(foot, { v, up, flat, pos: lerp(flat + d.dz, fly.pos, run), y: lerp(d.dy + up, fly.y, run), pitch: lerp(pitch, fly.pitch, run) });
            } else Object.assign(foot, fly, { flat: undefined });
          }
        } else stance(foot, u / g.duty, g, k, run);
      }
      record(fr, fr.f);
    }

    // 3) 마무리: 뜬 발을 내려놓고, 뒤에 남은 발부터 모아 선다
    const last = frames[frames.length - 1];
    for (const foot of feet) foot.flat = undefined; // 걷던 중의 발끝 밀기 값을 멈춘 뒤까지 쓰지 않는다
    const goals = feet.filter((foot) => foot.swing || Math.abs(foot.pos - end) > 0.015 || (nat && Math.abs(foot.pitch) > 0.5))
      .sort((a, b) => Number(b.swing) - Number(a.swing) || Math.abs(end - b.pos) - Math.abs(end - a.pos));
    let t = 0;
    const plan = goals.map((foot) => {
      const step = { foot, t0: t, dur: (foot.swing ? 0.22 : 0.3) * Math.min(1, Math.sqrt(size(last.r))), lift: foot.swing ? 0 : (nat ? lerp(0.03, 0.05, last.r) : 0.05) * size(last.r), from: { pos: foot.pos, y: foot.y, pitch: foot.pitch } };
      t += step.dur * 0.85;
      return step;
    });
    const total = Math.max(...plan.map((p) => p.t0 + p.dur), 0);
    for (const foot of feet) if (!foot.swing) Object.assign(foot, { swing: true, pos: foot.pos + roll(rig, foot.pitch).dz, y: roll(rig, foot.pitch).dy });
    for (const p of plan) p.from = { pos: p.foot.pos, y: p.foot.y, pitch: p.foot.pitch };
    let kLast = last.k;
    carry = null;
    let brake = last.push;
    for (let i = f; i < rows.length && !kind(i); i++) {
      const time = (i - f + 1) * dt;
      for (const p of plan) {
        const v = clamp((time - p.t0) / p.dur), e = ease(v);
        Object.assign(p.foot, { pos: lerp(p.from.pos, end, e), y: lerp(p.from.y, 0, e) + p.lift * sin(PI * v), pitch: p.from.pitch * (1 - e) });
      }
      kLast = follow(kLast, 0, fps, 0.12);
      brake = follow(brake, accel(i), fps, 0.09);
      const b = balance(brake, last.r, kLast); b.off *= size(last.r);
      record({ g: last.g, r: last.r, k: kLast, s: tail[i - f] ?? end, phase: last.phase, ...b }, i);
      if (time >= total + 0.35 && Math.abs(brake) < 0.3) break;
    }
  }
}

function gubbyGait(c, run) {
  const amp = (run ? 34 : 24) * (c.stride?.swing ?? 1);
  const cycle = 4 * (c.stride?.leg ?? GUBBY_LEG) * sin(amp * PI / 180) * (run ? 1.6 : 1);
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
const floorSeat = (rig) => ({ bob: rig.thighHalf + 0.006 - rig.hipY, back: 0.43 * legUnit(rig) }); // 바닥에 앉은 골반 위치

// 키 사이는 flow.poseAt(속도가 끊기지 않는 보간)로 읽는다. 각 동작은 준비 → 본동작 → 잔여 움직임 순이다.
const seatedFloor = (rig) => { const f = floorSeat(rig); return { g: 1, bob: f.bob, back: f.back, body: [-6, 0, 0], torso: [-1, 0, 0], head: [5, 0, 0], ...arms(30, 18, -20) }; };

function sitFrames(c) {
  const rig = c.rig, seat = c.params.seat, k = legUnit(rig);
  const stand = { g: 1 };
  if (seat === undefined) {
    const f = floorSeat(rig), end = seatedFloor(rig);
    return [
      [0, stand],
      [0.2, { g: 1, bob: -0.04 * k, back: 0.03 * k, torso: [8, 0, 0], head: [6, 0, 0], ...arms(14, 8, -10) }], // 뒤를 내려다보며 준비
      [0.58, { g: 1, bob: -0.24 * k, back: 0.17 * k, torso: [32, 0, 0], head: [-12, 0, 0], ...arms(-36, 10, -22) }],
      [0.95, { g: 1, bob: f.bob + 0.06 * k, back: f.back - 0.04 * k, torso: [18, 0, 0], head: [-8, 0, 0], body: [-2, 0, 0], ...arms(0, 16, -20) }],
      [1.14, { g: 1, bob: f.bob, back: f.back, body: [-6, 0, 0], torso: [4, 0, 0], head: [2, 0, 0], ...arms(26, 19, -20) }], // 엉덩이가 닿는다
      [1.38, { ...end, body: [-9, 0, 0], torso: [-7, 0, 0], head: [10, 0, 0], ...arms(36, 20, -22) }], // 관성으로 뒤로 흔들
      [1.7, end],
    ];
  }
  const chair = chairSeat(c);
  if (chair.low) return lowSit(chair);
  // 높은 좌면: 발을 모아 살짝 뛰어올라 앉고 정강이를 앞으로 늘어뜨린다
  return [
    [0, stand],
    [0.18, { g: 1, ...feet(rig), bob: -0.03, back: -0.01, torso: [8, 0, 0], head: [8, 0, 0], ...arms(10, 8, -10) }],
    [0.44, { g: 1, ...feet(rig), bob: -0.12, back: -0.015, torso: [26, 0, 0], head: [-9, 0, 0], ...arms(32, 12, -16) }],
    [0.66, { g: 1, ...feet(rig, 0, 0.07, 18, false), bob: chair.bob + 0.11, back: 0.05, torso: [18, 0, 0], head: [-8, 0, 0], ...arms(-24, 13, -26) }],
    [0.9, { g: 1, ...feet(rig, 0.08, 0.2, 14, false), bob: chair.bob + 0.11, back: chair.back * 0.8, torso: [8, 0, 0], head: [-4, 0, 0], ...arms(-32, 11, -34) }],
    [1.12, { ...chair.pose, torso: [2, 0, 0], head: [0, 0, 0], ...arms(-24, 7, -44) }],
    [1.34, { ...chair.pose, torso: [-11, 0, 0], head: [8, 0, 0], ...arms(-12, 8, -48) }],
    [1.62, chair.pose],
  ];
}
// 발이 바닥에 닿는 낮은 좌면. 발은 그대로 두고 골반(back·bob)과 상체(body·torso)를 단계별로 옮긴다.
const hinge = (bob, back, body, torso, head, arm) => ({ g: 1, bob, back, body: [body, 0, 0], torso: [torso, 0, 0], head: [head, 0, 0], ...arms(...arm) });
function lowSit({ bob, back, pose }) {
  return [
    [0, { g: 1 }],
    [0.28, hinge(0, 0, 0, 2, 9, [7, 7, -6])], // 뒤를 확인하며 준비
    [0.72, hinge(-0.05, back * 0.5, 11, 13, -8, [-22, 9, -14])], // 엉덩이를 먼저 뒤로, 상체는 앞으로
    [1.18, hinge(bob * 0.58, back * 0.88, 17, 19, -15, [-50, 11, -18])], // 무릎·고관절을 굽혀 내려간다(팔은 균형)
    [1.56, hinge(bob + 0.012, back, 12, 17, -11, [-48, 10, -24])], // 엉덩이가 닿는다
    [1.76, hinge(bob, back, 3, 9, -5, [-38, 8, -32])], // 체중을 싣는다
    [2.08, hinge(bob, back, -7, -6, 8, [-22, 7, -40])], // 상체를 세우며 살짝 뒤로
    [2.55, pose],
  ];
}
function lowStand({ bob, back, pose }) {
  return [
    [0, pose],
    [0.22, hinge(bob, back, -5, -6, 5, [-16, 7, -40])], // 반동 준비
    [0.82, hinge(bob, back, 19, 23, -21, [-56, 9, -14])], // 상체를 먼저 앞으로: 엉덩이는 아직 의자에
    [1.06, hinge(bob + 0.015, back * 0.72, 23, 22, -25, [-62, 10, -12])], // 무게가 발 위로 가며 엉덩이가 뜬다
    [1.46, hinge(bob * 0.52, back * 0.4, 19, 18, -19, [-40, 10, -14])], // 무릎·고관절을 편다(상체는 아직 앞)
    [1.84, hinge(-0.035, back * 0.08, 7, 8, -7, [-10, 8, -10])],
    [2.14, hinge(0, -0.012, -3, -4, 3, [9, 7, -5])], // 살짝 넘었다가 균형 회복
    [2.55, { g: 1 }],
  ];
}
function chairSeat(c) {
  const rig = c.rig, seat = c.params.seat, back = c.params.back ?? 0.34;
  const hs = seat + rig.thighHalf, bob = hs - rig.hipY; // 허벅지가 좌면에 얹히는 골반 높이
  if (hs - rig.ankleY <= rig.bone * 1.2) return { low: true, bob, back, pose: hinge(bob, back, -3, -3, 3, [-30, 6, -42]) };
  const long = c.params.edge > rig.bone * 0.9; // 무릎이 좌면 앞끝에 못 미치는 짧은 다리: 좌면 위로 곧게 뻗고 발끝을 세운다
  const gy = long ? hs - rig.ankleY : Math.max(0, hs - rig.bone * 0.94 - rig.ankleY), gz = -back + (long ? rig.len * 0.985 : rig.bone + rig.bone * 0.34);
  const bend = rig.arm ? clamp(Math.acos(clamp((rig.lap - rig.arm[0] * Math.cos(20 * R)) / rig.arm[1], -0.3, 1)) / R - 20, 45, 88) : 45; // 팔이 길면 팔꿈치를 더 굽혀 손을 무릎 위에 둔다
  const pose = { g: 1, ...feet(rig, gz, gy, long ? -62 : gy > 0 ? 8 : 0, gy === 0), bob, back, torso: [-4, 0, 0], head: [3, 0, 0], ...arms(-20, 6, -bend) };
  return { bob, back, pose };
}

function standFrames(c) {
  const rig = c.rig, stand = { g: 1 }, k = legUnit(rig);
  if (c.params.seat === undefined) {
    const f = floorSeat(rig), start = seatedFloor(rig);
    return [
      [0, start],
      [0.22, { ...start, body: [-9, 0, 0], torso: [-8, 0, 0], head: [8, 0, 0], ...arms(42, 18, -28) }], // 반동을 위해 뒤로
      [0.5, { g: 1, bob: f.bob + 0.06 * k, back: f.back - 0.08 * k, torso: [34, 0, 0], head: [-13, 0, 0], ...arms(-52, 14, -20) }],
      [0.82, { g: 1, bob: -0.3 * k, back: 0.17 * k, torso: [40, 0, 0], head: [-18, 0, 0], ...arms(-40, 10, -18) }],
      [1.14, { g: 1, bob: -0.07 * k, back: 0.04 * k, torso: [14, 0, 0], head: [-7, 0, 0], ...arms(-6, 8, -12) }],
      [1.36, { g: 1, bob: 0, torso: [-5, 0, 0], head: [3, 0, 0], ...arms(10, 7, -6) }],
      [1.66, stand],
    ];
  }
  const chair = chairSeat(c);
  if (chair.low) return lowStand(chair);
  return [
    [0, chair.pose],
    [0.2, { ...chair.pose, torso: [-10, 0, 0], head: [6, 0, 0], ...arms(14, 10, -40) }],
    [0.46, { ...chair.pose, bob: chair.bob + 0.04, back: chair.back * 0.66, torso: [28, 0, 0], head: [-10, 0, 0], ...arms(-6, 14, -28) }],
    [0.64, { g: 1, ...feet(rig, 0.03, 0.05, 6, false), bob: chair.bob + 0.05, back: 0.17, torso: [31, 0, 0], head: [-11, 0, 0], ...arms(-30, 12, -23) }],
    [0.82, { g: 1, ...feet(rig), bob: chair.bob + 0.03, back: 0.07, torso: [23, 0, 0], head: [-9, 0, 0], ...arms(-36, 10, -20) }],
    [1.08, { g: 1, ...feet(rig), bob: -0.03, back: 0.01, torso: [8, 0, 0], head: [-3, 0, 0], ...arms(-8, 8, -10) }],
    [1.26, { g: 1, torso: [-4, 0, 0], head: [2, 0, 0], ...arms(8, 6, -5) }],
    [1.5, stand],
  ];
}

const DOWN = { backL: 0.43, L: { hip: -40, knee: 88 }, R: { hip: -28, knee: 55 } }; // 누운 자세
const downLeg = (side, up = 0) => [DOWN[side].hip - up, DOWN[side].knee, -(-84 + DOWN[side].hip + DOWN[side].knee)];

const KNEE = {
  // 멈추기: 감속·몸의 쏠림은 이동 관성이 만들고, 여기서는 팔과 상체의 남은 흔들림만 더한다
  stop: (c) => poseAt([
    [0, {}],
    [0.22, { torso: [-3, 0, 0], head: [2, 0, 0], ...arms(-16, 6, -14) }],
    [0.5, { torso: [3, 0, 0], head: [-2, 0, 0], ...arms(7, 4, -6) }],
    [0.8, {}],
  ], c.t),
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
    const d = c.params.depth ?? 1, T = c.dur, k = d * squat(c.rig);
    const down = { g: 1, bob: -0.3 * k, back: 0.16 * k, torso: [32 * d, 0, 0], head: [-19 * d, 0, 0], ...arms(-52 * d, 10 * d, -28 * d) };
    return poseAt([
      [0, { g: 1 }],
      [0.16, { g: 1, torso: [-4 * d, 0, 0], head: [3 * d, 0, 0], ...arms(12 * d, 5, -5) }],
      [0.62, down],
      [0.82, { ...down, bob: -0.315 * k, torso: [35 * d, 0, 0], head: [-22 * d, 0, 0], ...arms(-46 * d, 11 * d, -32 * d) }],
      [Math.max(1.1, T - 0.62), { ...down, bob: -0.29 * k, torso: [30 * d, 0, 0] }],
      [T - 0.16, { g: 1, bob: -0.02, torso: [-4 * d, 0, 0], head: [2 * d, 0, 0], ...arms(9 * d, 6, -6) }],
      [T, { g: 1 }],
    ], c.t);
  },
  jump: (c) => {
    const u = clamp(c.t / c.dur), h = c.params.height ?? 0.45, rig = c.rig, k = legUnit(rig);
    const off = 0.24, on = 0.74, p = clamp((u - off) / (on - off));
    const pose = poseAt([
      [0, { g: 1 }],
      [0.05, { g: 1, torso: [-4, 0, 0], head: [2, 0, 0], ...arms(-12, 6, -8) }],
      [0.16, { g: 1, ...feet(rig), bob: -0.19 * k, back: 0.09 * k, torso: [30, 0, 0], head: [-9, 0, 0], ...arms(44, 9, -30) }],
      [0.23, { g: 1, ...feet(rig, 0, 0, 16), bob: -0.05 * k, back: 0.02 * k, torso: [9, 0, 0], head: [-6, 0, 0], ...arms(-40, 11, -16) }],
      [0.31, { g: 1, ...feet(rig, -0.02 * k, 0.05 * k, 24, false), torso: [2, 0, 0], head: [-6, 0, 0], ...arms(-120, 13, -8) }],
      [0.46, { g: 1, ...feet(rig, -0.04 * k, 0.16 * k, 14, false), torso: [8, 0, 0], head: [-5, 0, 0], ...arms(-132, 13, -10) }],
      [0.6, { g: 1, ...feet(rig, -0.01 * k, 0.12 * k, 2, false), torso: [7, 0, 0], head: [-3, 0, 0], ...arms(-144, 20, -18) }],
      [0.72, { g: 1, ...feet(rig, 0, 0.03 * k, -8, false), torso: [8, 0, 0], head: [-2, 0, 0], ...arms(-62, 26, -12) }],
      [0.78, { g: 1, ...feet(rig), bob: -0.09 * k, back: 0.05 * k, torso: [17, 0, 0], head: [-6, 0, 0], ...arms(-30, 28, -16) }],
      [0.84, { g: 1, ...feet(rig), bob: -0.19 * k, back: 0.1 * k, torso: [28, 0, 0], head: [-13, 0, 0], ...arms(2, 24, -24) }],
      [0.93, { g: 1, ...feet(rig), bob: -0.04 * k, back: 0.015 * k, torso: [2, 0, 0], head: [1, 0, 0], ...arms(-12, 12, -14) }],
      [1, { g: 1 }],
    ], u, c.dur);
    return { ...pose, lift: h * 4 * p * (1 - p) }; // 공중은 포물선
  },
  land: (c) => {
    const u = clamp(c.t / c.dur), rig = c.rig, p = clamp(u / 0.34), k = legUnit(rig);
    const pose = poseAt([
      [0, { g: 1, ...feet(rig, 0.02 * k, 0.1 * k, -6, false), torso: [4, 0, 0], ...arms(-44, 34, -10) }],
      [0.27, { g: 1, ...feet(rig, 0.02 * k, 0.028 * k, -8, false), torso: [6, 0, 0], head: [3, 0, 0], ...arms(-30, 36, -10) }],
      [0.4, { g: 1, ...feet(rig), bob: -0.1 * k, back: 0.055 * k, torso: [18, 0, 0], head: [-7, 0, 0], ...arms(-24, 40, -16) }],
      [0.55, { g: 1, ...feet(rig), bob: -0.22 * k, back: 0.12 * k, torso: [33, 0, 0], head: [-15, 0, 0], ...arms(-42, 42, -28) }],
      [0.74, { g: 1, ...feet(rig), bob: -0.1 * k, back: 0.05 * k, torso: [13, 0, 0], head: [-5, 0, 0], ...arms(4, 24, -18) }],
      [0.88, { g: 1, ...feet(rig), bob: -0.015 * k, torso: [-4, 0, 0], head: [3, 0, 0], ...arms(-9, 12, -10) }],
      [1, { g: 1 }],
    ], u, c.dur);
    return { ...pose, lift: (c.params.height ?? 0.45) * (1 - p * p) }; // 자유 낙하
  },
  stairs: (c) => stairClimb(c),
  // 차기: 디딤발로 체중 이동 → 뒤로 빼기 → 차기 → 뻗어 나감 → 되돌려 딛기 → 균형 잡기
  kick: (c) => {
    const u = clamp(c.t / c.dur);
    const k = (hip, knee, foot, more) => ({ hip_R: [hip, 0, 0], knee_R: [knee, 0, 0], foot_R: [foot, 0, 0], ...more });
    const hands = (lx, lz, rx, rz, elbow = 0) => ({ shoulder_L: [lx, 0, lz], shoulder_R: [rx, 0, rz], elbow_L: [elbow, 0, 0], elbow_R: [elbow * 0.5, 0, 0] });
    return poseAt([
      [0, {}],
      [0.15, k(0, 4, 0, { sway: 0.055, proll: 2, drop: 0.012, stepR: 0.055, torso: [3, 5, -1], head: [6, 0, 0], ...hands(-8, 9, 10, -12) })],
      [0.3, k(20, 46, -28, { sway: 0.078, proll: 3, drop: 0.035, stepR: 0.11, torso: [9, 8, -3], head: [5, 0, 0], ...hands(-16, 18, -20, -30, -10) })],
      [0.44, k(34, 80, -48, { sway: 0.075, proll: 3, drop: 0.058, back: 0.02, torso: [13, 10, -3], head: [1, 0, 0], ...hands(-12, 24, 30, -34, -14) })],
      [0.55, k(-22, 54, -12, { sway: 0.072, proll: 3, drop: 0.045, stepR: 0.03, back: 0.035, torso: [-1, 0, -3], head: [5, 0, 0], ...hands(-42, 28, 38, -30, -18) })],
      [0.62, k(-68, 12, 14, { sway: 0.068, proll: 3, drop: 0.034, back: 0.052, torso: [-10, -7, -3], head: [8, 0, 0], ...hands(-58, 31, 44, -28, -20) })],
      [0.71, k(-82, 17, 18, { sway: 0.064, proll: 2.5, drop: 0.028, back: 0.05, torso: [-15, -11, -2], head: [10, 0, 0], ...hands(-50, 34, 36, -26, -18) })],
      [0.81, k(-38, 46, -8, { sway: 0.048, proll: 1.5, drop: 0.022, back: 0.02, stepR: 0.09, torso: [-5, -5, -2], head: [2, 0, 0], ...hands(-22, 30, 12, -32, -14) })],
      [0.9, k(-3, 12, -3, { sway: 0.012, drop: 0.038, stepR: 0.055, torso: [8, 2, 0], head: [-5, 0, 0], ...hands(4, 20, -18, -22, -12) })],
      [0.95, k(0, 0, 0, { sway: -0.02, proll: -1.2, drop: 0.014, torso: [1, 1, 1.6], head: [1, 0, 0], ...hands(8, 12, -6, -9, -6) })],
      [1, {}],
    ], u, c.dur);
  },
  // 뒤로 넘어지기: 발을 딛은 채 무릎이 꺾이며 엉덩이가 내려가고, 이어 무릎을 세운 채 눕는다.
  // 관절각만 지정하고 바닥 높이는 stage 의 자동 접지가 맞춘다(앞부분 각은 발이 제자리에 남도록 역산).
  fall: (c) => {
    const rig = c.rig, k = clamp(c.t / 0.52), g = k * k;
    const bounce = c.t > 0.52 ? sin(clamp((c.t - 0.52) / 0.3) * PI) * 9 : 0;
    const settle = c.t > 0.52 ? sin(clamp((c.t - 0.55) / 0.4) * PI) : 0;
    const down = ease(c.t / 0.42), back = DOWN.backL * legUnit(rig) * ease(c.t / 0.42), lie = ease((c.t - 0.36) / 0.38);
    const up = rig.propped ?? 0, body = (-84 + up) * g + bounce;
    const planted = legAngles(rig, back, -lerp(rig.hipY - rig.ankleY, 0.13 * legUnit(rig), down), body);
    const leg = (side) => {
      const [hip, knee, foot] = downLeg(side, up);
      const k2 = lerp(planted.knee, knee, lie) + 14 * settle * (side === 'R' ? 1 : 0.4);
      return { [`hip_${side}`]: [lerp(planted.hip, hip, lie) - 24 * bump((c.t - 0.3) / 0.5), 0, (side === 'L' ? 3 : -3) * lie], [`knee_${side}`]: [k2, 0, 0], [`foot_${side}`]: [lerp(planted.foot, foot, lie), 0, 0] };
    };
    const top = poseAt([
      [0, {}],
      [0.1, { torso: [9, 0, 0], head: [-6, 0, 0], ...arms(-26, 14, -10) }], // 휘청: 균형을 잡으려 몸을 숙인다
      [0.28, { torso: [-5, 0, 0], head: [-9, 0, 0], shoulder_L: [-124, 0, 44], shoulder_R: [-140, 0, -40], elbow_L: [-32, 0, 0], elbow_R: [-24, 0, 0] }],
      [0.5, { torso: [9, 0, 0], head: [12, 0, 0], shoulder_L: [-70, 0, 56], shoulder_R: [-88, 0, -52], elbow_L: [-20, 0, 0], elbow_R: [-30, 0, 0] }],
      [0.68, { torso: [-4, 0, 0], head: [30, 0, 0], shoulder_L: [-6, 0, 33], shoulder_R: [-18, 0, -36], elbow_L: [-8, 0, 0], elbow_R: [-14, 0, 0] }],
      [0.92, { torso: [1, 0, 0], head: [19, 0, 0], ...arms(-15, 29, -2) }],
      [1.2, { head: [22, 0, 0], ...arms(-12, 30, 0) }],
    ], c.t);
    return { body: [body, 0, 0], ...leg('L'), ...leg('R'), ...top, back };
  },
  // 일어나기: 누움 → 무릎을 당겨 앉기 → 발을 딛고 상체를 숙여 → 무릎을 펴며 일어섬
  getup: (c) => {
    const u = clamp(c.t / c.dur), rig = c.rig, f = floorSeat(rig), up = rig.propped ?? 0;
    const sit = legAngles(rig, f.back, rig.ankleY - (rig.hipY + f.bob), -6); // 바닥에 앉았을 때의 다리 각(일어서기의 시작과 같은 발 위치)
    const legs = (k, extra = 0) => Object.fromEntries(['L', 'R'].flatMap((side) => {
      const [hip, knee, foot] = downLeg(side, up);
      return [[`hip_${side}`, [lerp(hip, sit.hip, k), 0, 0]], [`knee_${side}`, [lerp(knee, sit.knee, k) + extra * (side === 'R' ? 1 : 0.6), 0, 0]], [`foot_${side}`, [lerp(foot, sit.foot, k), 0, 0]]];
    }));
    const seated = seatedFloor(rig);
    const rise = standFrames({ ...c, params: {} }), span = rise[rise.length - 1][0];
    return poseAt([
      [0, { ...legs(0), body: [-84 + up, 0, 0], head: [22, 0, 0], back: f.back, ...arms(-12, 30, 0) }],
      [0.11, { ...legs(0.05, 10), body: [-82 + up, 0, 0], head: [38, 0, 0], torso: [9, 0, 0], back: f.back, ...arms(-24, 34, -6) }], // 고개부터 들고 무릎을 당긴다
      [0.3, { ...legs(0.75, 8), body: [-42 + up * 0.5, 0, 0], head: [20, 0, 0], torso: [16, 0, 0], back: f.back, ...arms(16, 30, -28) }],
      [0.44, { ...seated, ...legs(1), body: [-9, 0, 0], head: [3, 0, 0], torso: [7, 0, 0], ...arms(34, 20, -24) }],
      ...rise.slice(2).map(([t, pose]) => [0.44 + (t / span) * 0.56, pose]), // 앉은 자리에서 반동 없이 바로 숙여 일어선다
    ], u, c.dur);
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
for (const [name, knee] of Object.entries(KNEE)) {
  const plain = NOOB[name];
  NOOB[name] = (c) => (c.rig ? knee(c) : plain(c));
}

// 구비 앉기: 몸통 앞을 들고(-rx) 앞다리는 수직 유지, 뒷다리는 앞으로 접는다
const gsit = (k) => ({ body: [-27 * k, 0, 0], head: [22 * k, 0, 0], leg_FL: [27 * k, 0, 0], leg_FR: [27 * k, 0, 0], leg_BL: [-60 * k, 0, 0], leg_BR: [-60 * k, 0, 0], tail: [-20 * k, 0, 0] });
const glie = (k) => ({ leg_FL: [-86 * k, 0, 4 * k], leg_FR: [-86 * k, 0, -4 * k], leg_BL: [84 * k, 0, 8 * k], leg_BR: [84 * k, 0, -8 * k], head: [6 * k, 0, 0], ear_L: [-14 * k, 0, -10 * k], ear_R: [-14 * k, 0, 10 * k], stepFL: 0.05 * k, stepFR: 0.05 * k, stepBL: 0.05 * k, stepBR: 0.05 * k });

const GUBBY = {
  idle: V1G.idle,
  walk: (c) => (c.quad ? quadGait(c.quad, c.dist, c.cruise) : gubbyGait(c, false)),
  run: (c) => gubbyGait(c, true),
  follow: (c) => {
    const w = ease((c.speed - 0.5) / 0.9), still = 1 - ease(c.speed / 0.3);
    const a = c.quad && c.cruise <= 1.5 ? quadGait(c.quad, c.dist, c.cruise) : gubbyGait(c, Boolean(c.quad)), b = c.quad ? a : gubbyGait(c, true), i = V1G.idle(c), out = {};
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
  sit: (c) => { const k = ease(c.t / 0.45); return c.quad && c.quad.len > 1.3 * c.quad.gap ? { ...glie(k), head: [-12 * k, 0, 0] } : gsit(k); }, // 다리가 몸보다 긴 동물(사슴)은 엉덩이만 땅에 댈 수 없다: 엎드려 고개를 든다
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

// ── 가구·소품과 함께 쓰는 자세(연출 엔진의 상호작용 전용) ──────────────────────
const REST = { L: { hip: -9, knee: 12 }, R: { hip: -14, knee: 24 } }; // 침대에 누운 다리
/** 침대·소파에 눕기. out 이면 거꾸로 일어난다. h: 눕는 면의 높이 */
function reclined(c, k) {
  const mid = bump(k), h = c.params.h ?? 0.5, leg = (s) => ({ [`hip_${s}`]: [REST[s].hip * k - 62 * mid, 0, (s === 'L' ? 3 : -3) * k], [`knee_${s}`]: [REST[s].knee * k + 62 * mid, 0, 0], [`foot_${s}`]: [8 * k, 0, 0] });
  const nap = c.t > 2 ? sin(c.t * TAU * 0.27) : 0;
  return { body: [-87 * k, 0, 0], back: 0.43 * k, seat: (h - 0.09) * ease(k * 1.5), lift: 0.1 * mid, torso: [3 * mid + 0.9 * nap, 0, 0], head: [6 * k + 14 * mid, 0, 0], shoulder_L: [-30 * mid - 8 * k, 0, 16 * k], shoulder_R: [-30 * mid - 5 * k, 0, -13 * k], elbow_L: [-10 * k, 0, 0], elbow_R: [-16 * k, 0, 0], ...leg('L'), ...leg('R') };
}
Object.assign(NOOB, {
  lie: (c) => reclined(c, ease((c.t - 0.1) / 1.45)),
  rouse: (c) => reclined(c, 1 - ease((c.t - 0.05) / Math.max(0.5, c.dur - 0.1))),
  // 기대기: 등을 붙이고 한쪽 무릎을 살짝 굽힌 채 팔짱
  lean: (c) => { const k = ease(c.t / 0.5), b = sin(c.t * TAU * 0.3); return { g: k, back: 0.1 * k * legUnit(c.rig), bob: -0.015 * k * legUnit(c.rig), torso: [(-7 + b * 0.6) * k, 0, 0], head: [6 * k, 6 * sin(c.t * 0.7) * k, 0], shoulder_L: [-38 * k, 0, 6 * k], shoulder_R: [-44 * k, 0, -6 * k], elbow_L: [-88 * k, 0, 0], elbow_R: [-82 * k, 0, 0], ik: { L: hand(-0.13, 0.33, 0.33, k), R: hand(0.13, 0.27, 0.36, k) } }; },
  // 밀기: 두 손을 물건에 대고 몸을 앞으로 싣는다 / 당기기: 몸을 뒤로 젖힌다
  heave: (c) => haulPose(c, 15), tug: (c) => haulPose(c, -11),
  cradle: (c) => { const k = ease(c.t / 0.3), b = 0.012 * sin(c.t * TAU * 0.4); return { torso: [-6 * k, 0, 0], head: [7 * k, 0, 5 * k], ik: { L: hand(0.2, 0.1 + b, 0.57, k), R: hand(-0.2, 0.05 + b, 0.55, k) } }; },
  // 베어 물기: 입으로 가져와 물고(0.46초), 조금 내리고 씹는다
  bite: (c) => {
    const p = c.params, k = ease((c.t - 0.05) / 0.34) * (1 - 0.8 * ease((c.t - 0.6) / 0.32)) * (1 - ease((c.t - c.dur + 0.16) / 0.16) * 0.2), chew = c.t > 0.6 ? sin((c.t - 0.6) * TAU * 3) * (1 - ease((c.t - c.dur + 0.2) / 0.2)) : 0, dip = bump((c.t - 0.3) / 0.34);
    const spec = (side) => ({ self: 'mouth', offset: [0, p.bowl ? 0.01 : 0, 0.02 + 0.03 * (1 - dip)], useProp: true, use: p.use, both: p.both, sideOf: side, w: k });
    return { ik: p.both ? { L: spec('L'), R: spec('R') } : { [p.side ?? 'R']: spec(p.side ?? 'R') }, head: [(p.bowl ? -12 * k : 7 * dip) + 3.2 * chew, 0, 1.4 * chew], torso: [5 * dip, 0, 0] };
  },
  sip: (c) => { const k = ease(c.t / 0.45) * (1 - ease((c.t - c.dur + 0.45) / 0.45)), g = sin(c.t * TAU * 1.6); return { ik: { [c.params.side ?? 'R']: { self: 'mouth', offset: [0, 0, 0.02], useProp: true, use: c.params.use, ...(c.params.wrap ? { palm: { hold: true, finger: [(c.params.side ?? 'R') === 'L' ? -0.9 : 0.9, 0.35, -0.1], body: 'head' } } : {}), w: k } }, head: [(-13 + 1.6 * g) * k, 0, 0], torso: [-4 * k, 0, 0] }; },
  // 안대를 쓰고 벗기: 두 손이 눈 양옆으로 올라갔다가 내려온다
  mask: (c) => { const k = ease(c.t / 0.5) * (1 - ease((c.t - c.dur + 0.42) / 0.42)); return { ik: Object.fromEntries([['L', 1], ['R', -1]].map(([s, m]) => [s, { self: 'eyes', offset: [m * 0.21, -0.02, -0.03], w: k }])), head: [7 * k, 0, 0], torso: [2 * k, 0, 0] }; },
  // 밟고 미끄러지기: 앞발이 앞으로 나가며 몸이 떠올라 등으로 떨어진다. 끝 자세는 넘어지기와 같다(일어나기로 이어진다)
  tumble: (c) => {
    const t = c.t, up = bump(t / 0.62), g = ease(t / 0.5), hit = bump((t - 0.6) / 0.34), kick = bump(t / 0.8);
    const n = legUnit(c.rig), end = KNEE.fall({ ...c, t: Math.max(0.52, t), params: {} }), k = ease((t - 0.34) / 0.3);
    const legs = Object.fromEntries(['L', 'R'].flatMap((s) => [[`hip_${s}`, [lerp((s === 'R' ? -92 : -58) * kick, end[`hip_${s}`][0], k) - 26 * hit, 0, s === 'L' ? 6 : -6]], [`knee_${s}`, [lerp((s === 'R' ? 14 : 40) * kick, end[`knee_${s}`][0], k) + 16 * hit, 0, 0]], [`foot_${s}`, [lerp(18 * kick, end[`foot_${s}`][0], k), 0, 0]]]));
    const flail = sin(t * TAU * 3.4) * (1 - k), w = ease(t / 0.12);
    return { ...legs, body: [(-86 + (c.rig.propped ?? 0)) * g + 9 * hit, 0, 0], back: 0.43 * n * g, lift: 0.52 * up + 0.05 * hit, torso: [-10 * up + 4 * hit, 0, 0], head: [16 * k - 10 * up + 10 * hit, 0, 0], shoulder_L: [(-120 + 26 * flail) * w * (1 - 0.86 * k), 0, 52 - 14 * k], shoulder_R: [(-132 - 26 * flail) * w * (1 - 0.86 * k), 0, -52 + 14 * k], elbow_L: [-24 * w, 0, 0], elbow_R: [-18 * w, 0, 0] };
  },
});
const haulPose = (c, tilt) => { const { height = 0.9, gap = 0.44, width = 0.5 } = c.params, k = ease(c.t / 0.4), s = sin(c.dist * 4.2); return { torso: [tilt * k + 1.5 * s * k, 0, 0], head: [-0.5 * tilt * k, 0, 0], ik: { L: { rootAt: [width / 2, height, gap - 0.05], w: k, bend: true }, R: { rootAt: [-width / 2, height, gap - 0.05], w: k, bend: true } } }; };
Object.assign(GUBBY, { cuddle: (c) => { const k = ease(c.t / 0.4), b = sin(c.t * TAU * 0.5); return { leg_FL: [-52 * k, 0, 4 * k], leg_FR: [-52 * k, 0, -4 * k], leg_BL: [50 * k, 0, 6 * k], leg_BR: [50 * k, 0, -6 * k], head: [(4 + 2 * b) * k, 0, 6 * k], ear_L: [-10 * k, 0, -5 * k], ear_R: [-10 * k, 0, 5 * k], tail: [0, 22 * sin(c.t * TAU * 1.8) * k, 0] }; } });

GUBBY.ride = RIDE;
const MACHINE = { ...NOOB, ...ROBOT };
/** 캐릭터 번호 → 동작 묶음. 몸의 종류가 같으면 같은 묶음을 쓴다(connectActions 가 채운다) */
export const LIBRARY = {};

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
CATALOG['GA-CHAR-BLACK_GUBBY'] = CATALOG['GA-CHAR-GUBBY'];
CATALOG['GA-CHAR-CLEANING_ROBOT'] = [
  ...CATALOG['GA-CHAR-NOOB'],
  row('spin', '제자리 회전', 2.2), row('burnout', '헛발질', 0.8), row('brake', '급정지', 1.3), row('crash', '부딪혀 튕기기', 1.2),
  row('charge', '충전', 3.2), row('lowbattery', '배터리 부족', 2.8), row('broken', '고장', 3.2),
];
/** 몸의 종류로 캐릭터를 동작 묶음에 연결한다: human 두 발·손, quad 네 발, robot 두 발·손 + 기계 동작 */
export function connectActions(id, body) {
  const [acts, rows] = { human: [NOOB, 'GA-CHAR-NOOB'], quad: [GUBBY, 'GA-CHAR-GUBBY'], robot: [MACHINE, 'GA-CHAR-CLEANING_ROBOT'] }[body];
  LIBRARY[id] = acts; CATALOG[id] = CATALOG[rows];
}
for (const c of Object.values(CHARACTERS)) connectActions(c.master, c.body);
