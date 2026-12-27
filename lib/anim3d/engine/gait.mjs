// 체형에 맞춘 걸음(시네마틱 장면). 두 발: 다리 길이로 보폭·발 높이·속도를 환산하고 골반 높이를 한 곡선으로 잇는다.
// 네 발: 무릎이 없는 외다리 관절이므로, 다리의 실제 형상에서 접지 높이와 나아간 거리를 재어 디딘 발을 땅에 붙인다.
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;
const ease = (t) => { const x = clamp(t); return x * x * (3 - 2 * x); };
const D2R = Math.PI / 180, TAU = Math.PI * 2, frac = (x) => ((x % 1) + 1) % 1;

// ── 두 발 ──────────────────────────────────────────────────────────────
// 다리 길이 0.67 m 기준. 속도는 다리 길이의 제곱근으로, 길이는 다리 길이로 환산한다(같은 모양의 걸음).
const BASE = 0.67;
const WALK = { speed: [0.4, 1.0, 1.8], A: [0.19, 0.285, 0.34], duty: [0.66, 0.62, 0.57], clear: [0.04, 0.055, 0.07], arm: [14, 23, 34], heel: [5, 8, 10], toe: [13, 25, 31] };
const RUN = { speed: [2.0, 3.2, 4.5], A: [0.27, 0.31, 0.34], duty: [0.36, 0.31, 0.28], clear: [0.1, 0.135, 0.16], arm: [42, 50, 55], heel: [0, 0, 0], toe: [34, 38, 40] };
const table = (t, v) => {
  const x = clamp(v || t.speed[1], t.speed[0], t.speed[2]), i = x <= t.speed[1] ? 0 : 1, u = (x - t.speed[i]) / (t.speed[i + 1] - t.speed[i]);
  return Object.fromEntries(Object.keys(t).filter((k) => k !== 'speed').map((k) => [k, lerp(t[k][i], t[k][i + 1], u)]));
};
/** 속도 pace(m/s)와 걷기(0)↔달리기(1)에 맞는 보행 값 */
export function bipedGait(rig, pace, r) {
  const k = rig.len / BASE, v = pace / Math.sqrt(k), w = table(WALK, v), q = table(RUN, v), g = Object.fromEntries(Object.keys(w).map((n) => [n, lerp(w[n], q[n], r)]));
  // 발이 다리에 비해 길면 발끝으로 설 때 발목이 너무 높이 올라 무릎이 접힌다: 오르는 높이를 다리 길이의 13% 안으로
  const toe = Math.min(g.toe * (1 - 0.35 * r * blocky(rig)), Math.asin(clamp((lerp(0.13, 0.2, r) * rig.len) / rig.toe.z)) / D2R), heel = Math.min(g.heel, Math.asin(clamp((0.05 * rig.len) / Math.max(-rig.heel.z, 0.02))) / D2R);
  const A = g.A * k;
  return { ...g, A, toe, heel, clear: g.clear * k * (1 - 0.35 * blocky(rig)), sway: lerp(0.02, 0.008, r) * k, yaw: lerp(4, 4.5, r), behind: 0.075 * (1 - r) * rig.len, cycle: (2 * A) / g.duty };
}

/** 발 기울기: 디딤 q(0~1). 뒤꿈치 착지 → 평평 → 뒤꿈치 들기 */
export const stancePitch = (q, g) => (q < 0.18 ? -g.heel * (1 - ease(q / 0.18)) : g.toe * clamp((q - 0.52) / 0.48) ** 1.8);
/** 발 기울기: 뜬 동안 v(0~1). 발끝이 끌리지 않게 가운데에서 수평, 끝에서 뒤꿈치부터 내려놓을 준비 */
export const swingPitch = (v, from, g) => (v < 0.62 ? from * (1 - ease(v / 0.62)) + 0.3 * from * Math.sin(Math.PI * clamp(v / 0.4)) : -g.heel * ease((v - 0.62) / 0.38));

const KNEE = [[0, 6], [0.16, 15], [0.45, 7], [0.68, 8], [0.85, 20], [1, 38]], BLOCK = [6, 12, 6, 6, 12, 23]; // 디딘 동안의 무릎: 체중을 받으며 한 번, 발끝으로 밀며 한 번만 굽는다
/** 다리가 굵고 발이 긴 블록형일수록(1) 무릎을 깊이 접으면 다리가 뭉개져 보인다: 덜 접고 엉덩이에서 내딛는다 */
export const blocky = (rig) => ease(((rig.toe.z - rig.heel.z + 0.08) / rig.len - 0.34) / 0.2);
const kneeAt = (q, block) => { const at = (i) => lerp(KNEE[i][1], BLOCK[i], block); let i = 1; while (i < KNEE.length - 1 && KNEE[i][0] < q) i++; return lerp(at(i - 1), at(i), ease((q - KNEE[i - 1][0]) / (KNEE[i][0] - KNEE[i - 1][0]))); };
/** 달릴 때 디딘 무릎: 받으며 한 번 굽고 펴며 민다 */
export const runKnees = (rig) => { const b = blocky(rig); return [[0, lerp(18, 14, b)], [0.42, lerp(44, 29, b)], [1, lerp(12, 11, b)]]; };
/**
 * 골반 높이(선 자세 기준, m): 한 발로 선 가운데에서 가장 높고 두 발이 닿는 가운데에서 가장 낮은 하나의 곡선.
 * 어느 발이 받치는지에 따라 기준을 바꾸지 않으므로 발을 떼는 순간 무릎이 튀지 않는다. 높이와 오르내림은 두 다리의 무릎이 KNEE 에 가장 가까워지도록 고른다.
 */
export function pelvis(rig, g, off, roll) {
  const base = Math.sqrt(rig.len ** 2 - rig.splay ** 2), n = 14, low = (g.duty - 0.5) / 2, rows = [], block = blocky(rig);
  for (let i = 0; i < n; i++) for (const u of [(i / n) * 0.5, (i / n) * 0.5 + 0.5]) if (u < g.duty) {
    const q = u / g.duty, d = roll(rig, stancePitch(q, g)), z = g.A * (1 - 2 * q) - off + d.dz, high = (deg) => Math.sqrt(Math.max((rig.len * Math.cos(deg * D2R / 2)) ** 2 - z * z - rig.splay ** 2, 0.0004)) + d.dy - base;
    rows.push({ w: q < 0.7 ? 2 : 1, c: Math.cos(TAU * 2 * (u - low)), want: high(kneeAt(q, block)), top: high(10) });
  }
  let best = null;
  for (let i = 0; i <= 8; i++) {
    const b = lerp(0.012, 0.036, i / 8) * rig.len, top = Math.min(...rows.map((r) => r.top + b * r.c)), mid = Math.min(top, rows.reduce((s, r) => s + r.w * (r.want + b * r.c), 0) / rows.reduce((s, r) => s + r.w, 0));
    const cost = rows.reduce((s, r) => s + r.w * (mid - b * r.c - r.want) ** 2, 0);
    if (!best || cost < best.cost) best = { cost, mid, b };
  }
  return (phase) => best.mid - best.b * Math.cos(TAU * 2 * (phase - low));
}

/** 뒤꿈치 들기(도): 뒷다리의 무릎이 KNEE 를 따라 펴졌다 굽는 한 번의 흐름이 되는 각. z 발목의 앞뒤(엉덩이 기준), high 엉덩이 높이 */
export function heelRise(rig, q, z, high, roll) {
  const want = rig.len * Math.cos((kneeAt(q, blocky(rig)) * D2R) / 2); let lo = 0, hi = 46;
  for (let i = 0; i < 9; i++) { const a = (lo + hi) / 2, d = roll(rig, a); if (Math.hypot(high - d.dy, z + d.dz, rig.splay) > want) lo = a; else hi = a; }
  return ((lo + hi) / 2) * ease((q - 0.45) / 0.3);
}

// ── 네 발 ──────────────────────────────────────────────────────────────
const STEP = 3, REACH = 48;
/** 다리마다 기울기(도) → 관절에서 바닥까지 높이 H 와, 미끄러지지 않고 구를 때 나아가는 거리 X */
export function quadRig(master) {
  const joint = (s) => master.joints.find((j) => j.short === s), out = {};
  for (const leg of ['FL', 'FR', 'BL', 'BR']) {
    const pts = master.parts.filter((p) => p.joint === joint(`leg_${leg}`).name).flatMap((p) => p.points), H = [], X = [];
    for (let a = -REACH; a <= REACH; a += STEP) H.push(-Math.min(...pts.map((p) => p[1] * Math.cos(a * D2R) - p[2] * Math.sin(a * D2R))));
    for (const [i, h] of H.entries()) X.push(i ? X[i - 1] + ((h + H[i - 1]) / 2) * STEP * D2R : 0);
    out[leg] = { H, X, at: joint(`leg_${leg}`).t };
  }
  const len = (out.FL.H[REACH / STEP] + out.BL.H[REACH / STEP]) / 2;
  return { legs: out, len, gap: out.FL.at[2] - out.BL.at[2], swing: master.stride?.swing ?? 1 };
}
const read = (row, a) => { const x = clamp((a + REACH) / STEP, 0, row.length - 1.001), i = Math.floor(x); return lerp(row[i], row[i + 1], x - i); };
const angleAt = (row, x) => { let i = 1; while (i < row.length - 1 && row[i] < x) i++; return -REACH + STEP * (i - 1 + clamp((x - row[i - 1]) / (row[i] - row[i - 1]))); };

/**
 * 네발 걸음. 천천히: 뒷발→같은 쪽 앞발 순서의 네 박자 걸음. 빨라지면 대각선 발이 함께(속보). 달리기: 뒷발로 밀고 앞발로 받는 도약.
 * 한 번의 이동에서 순서가 바뀌면 발이 끌리므로 그 이동의 가장 빠른 속도(cruise)로 정한다.
 */
export function quadGait(rig, dist, cruise, run) {
  const v = cruise / Math.sqrt(9.81 * rig.len), trot = ease((v - 0.4) / 0.3);
  const amp = (run ? lerp(32, 40, ease((v - 1) / 1.2)) : lerp(20, 29, ease((v - 0.15) / 0.8))) * rig.swing;
  const duty = run ? 0.38 : lerp(0.68, 0.54, trot), phase = run ? { BL: 0, BR: 0.09, FL: 0.47, FR: 0.57 } : { BL: 0, FL: lerp(0.25, 0.5, trot), BR: 0.5, FR: lerp(0.75, 1, trot) };
  const travel = (l) => read(l.X, amp) - read(l.X, -amp), mean = (travel(rig.legs.FL) + travel(rig.legs.BL)) / 2, ph = dist / (mean / duty), s = Math.sin(ph * TAU);
  const pitch = run ? -5 * Math.cos(TAU * (ph - 0.22)) : 0.7 * Math.sin(TAU * 2 * ph), rollBy = run ? 0 : lerp(2, 1.2, trot) * Math.sin(TAU * (ph + 0.1));
  const rise = run ? 0.2 * rig.len * (0.5 + 0.5 * Math.cos(TAU * 2 * (ph - 0.46))) : lerp(0.02, 0.045, trot) * rig.len * Math.cos(TAU * 2 * (ph - duty / 2));
  const out = {}, feet = {};
  for (const [leg, o] of Object.entries(phase)) {
    const l = rig.legs[leg], u = frac(ph + o), full = travel(l);
    let a, up = 0;
    if (u < duty) a = angleAt(l.X, read(l.X, -amp) + full * (u / duty));
    else { const w = (u - duty) / (1 - duty); a = lerp(amp, -amp, ease(w)); up = (run ? 0.34 : 0.2) * rig.len * Math.sin(Math.PI * w ** 0.85); }
    feet[leg] = { up, a };
    out[`leg_${leg}`] = [a - pitch, 0, 0];
  }
  const mid = rig.legs.FL.H[REACH / STEP], ground = Math.min(...Object.values(feet).map((f) => f.up));
  for (const [leg, f] of Object.entries(feet)) {
    const l = rig.legs[leg], joint = l.at[0] * Math.sin(rollBy * D2R) + l.at[1] * (Math.cos(pitch * D2R) - 1) - l.at[2] * Math.sin(pitch * D2R); // 몸이 기울어 관절이 오르내린 만큼
    out[`step${leg}`] = read(l.H, f.a) - mid + f.up - joint - rise;
  }
  return {
    ...out, body: [pitch, run ? 0 : 1.6 * s, rollBy], lift: ground,
    head: [run ? -0.85 * pitch : -0.7 * pitch + 1.6 * Math.sin(TAU * 2 * ph + 0.6), run ? 0 : -1.4 * s, -0.7 * rollBy],
    ear_L: [run ? -22 - 10 * s : 4 * Math.sin(ph * TAU * 2), 0, 0], ear_R: [run ? -22 - 10 * Math.sin(ph * TAU + 0.5) : 4 * Math.sin(ph * TAU * 2 + 0.7), 0, 0],
    tail: [run ? -6 * Math.sin(TAU * ph) : 0, (run ? 6 : 12) * s, 0],
  };
}

/** 앉기·점프·착지처럼 몸을 낮추고 발을 드는 양(뉴비 다리 0.67m 기준으로 적혀 있다)을 이 캐릭터의 다리 길이에 맞추는 배율. 이전 방식의 장면은 1 */
export const legUnit = (rig) => (rig?.natural ? rig.len / 0.67 : 1);
/** 굵은 블록형 다리는 깊이 접으면 허벅지가 눌려 보인다: 낮추는 양을 줄이고 모자란 만큼은 허리를 숙인다 */
export const squat = (rig) => legUnit(rig) * (rig?.natural ? 1 - 0.62 * blocky(rig) : 1);
/** 망토·치마처럼 늘어지는 천: 몸을 받치지 못하므로 바닥 높이를 정할 때 뺀다 */
export const isCloth = (p) => /_wear_(cape|cloak|robe|skirt|dress|scarf)/.test(p.name);
/** 넓은 모자·머리 때문에 등을 대고 누우면 몸이 뜨는 캐릭터: 엉덩이와 모자가 함께 바닥에 닿는 만큼(°) 상체를 세운다. 보통 체형은 0 */
export function proppedUp(master) {
  const joint = (s) => master.joints.find((j) => j.name === s), at = (name) => { let y = 0, z = 0; for (let j = joint(name); j; j = joint(j.parent)) { y += j.t[1]; z += j.t[2]; } return [y, z]; };
  const under = (name, s) => { for (let j = joint(name); j; j = joint(j.parent)) if (j.short === s) return true; return false; };
  const pts = (test) => master.parts.filter(test).flatMap((p) => { const [y, z] = at(p.joint); return p.points.map((q) => [q[1] + y, q[2] + z]); }), hip = at(master.joints.find((j) => j.short === 'hip_L').name)[0];
  const head = pts((p) => under(p.joint, 'head')), back = Math.min(...pts((p) => /_j_(body|torso)$/.test(p.joint)).filter(([y]) => y < hip + 0.25 * (Math.max(...head.map((q) => q[0])) - hip)).map((q) => q[1]));
  const deg = Math.max(0, ...head.map(([y, z]) => Math.atan2(back - z, y - hip) / D2R));
  return deg > 18 ? Math.min(55, deg) * 0.75 : 0; // 누울 때 턱을 당기므로 조금 덜 세운다
}
