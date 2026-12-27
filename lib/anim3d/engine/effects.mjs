// 경량 효과: 먼지·물튀김·연기·눈가루·부스러기·별. 실제 유체 계산 없이 시작 시각과 위치만으로 매 프레임 같은 값을 낸다(난수 없음).
//   scene.effects = [{t, kind, pos:[x,y,z] | actor+joint | prop, n?, power?, duration?}]
import { stateAt } from './world.mjs';

const TAU = Math.PI * 2, G = 9.81;
const frac = (x) => x - Math.floor(x);
const rnd = (i, k) => frac(Math.sin(i * 127.1 + k * 311.7) * 43758.5453);
// life 초, v 수평 속도, up 위로 솟는 속도, g 중력 배율, drag 감속, s 크기, grow 커지는 정도
export const EFFECTS = {
  dust: { name: '흙먼지', kind: 'puff', color: 'dust', life: 0.95, v: 1.2, up: 0.55, g: 0.02, drag: 3.2, s: 0.1, grow: 2.2, n: 12 },
  smoke: { name: '연기', kind: 'puff', color: 'smoke', life: 1.5, v: 0.28, up: 0.75, g: -0.02, drag: 1.0, s: 0.09, grow: 2.4, n: 10 },
  snow_puff: { name: '눈가루', kind: 'puff', color: 'snow', life: 0.9, v: 1.5, up: 1.1, g: 0.25, drag: 2.0, s: 0.08, grow: 1.6, n: 14 },
  splash: { name: '물튀김', kind: 'water', life: 0.75, v: 1.5, up: 2.5, g: 1, drag: 0.4, s: 0.035, grow: 0.7, n: 22 },
  crumb: { name: '부스러기', kind: 'crumb', life: 1.1, v: 0.42, up: 0.75, g: 1, drag: 0.5, s: 0.017, grow: 1, n: 9 },
  sauce: { name: '소스 튐', kind: 'sauce', life: 0.8, v: 0.8, up: 1.2, g: 1, drag: 0.4, s: 0.02, grow: 1, n: 8 },
  star: { name: '부딪힌 별', kind: 'star', life: 0.7, v: 1.3, up: 1.0, g: 0.12, drag: 2.2, s: 0.055, grow: 1, n: 7 },
  feather: { name: '깃털·솜', kind: 'puff', color: 'snow', life: 1.8, v: 0.9, up: 1.3, g: 0.12, drag: 2.4, s: 0.045, grow: 1.1, n: 14 },
};

/** 한 번 터지는 효과의 T 초 상태 */
export function burst(e, origin, T, floor = 0) {
  const d = EFFECTS[e.kind], out = [], n = Math.round((e.n ?? d.n) * 1), power = e.power ?? 1, life = d.life;
  const dir = e.dir ?? null, spread = e.duration ?? 0.06;
  for (let i = 0; i < n; i++) {
    const t = T - e.t - rnd(i, 1) * spread, L = life * (0.7 + 0.6 * rnd(i, 2));
    if (t < 0 || t > L) continue;
    const a = TAU * (i / n + 0.12 * rnd(i, 3)), v = d.v * power * (0.55 + 0.75 * rnd(i, 4)), up = d.up * power * (0.6 + 0.7 * rnd(i, 5));
    const run = (1 - Math.exp(-d.drag * t)) / d.drag, rise = up * (1 - Math.exp(-d.drag * 0.4 * t)) / (d.drag * 0.4) - 0.5 * G * d.g * t * t;
    let y = origin[1] + rise;
    const s = d.s * (0.7 + 0.6 * rnd(i, 6)) * (d.kind === 'puff' ? 1 + (d.grow - 1) * Math.min(1, t / (L * 0.6)) : 1) * (e.size ?? 1);
    if (y < floor + s * 0.5) { if (d.kind === 'water') continue; y = floor + s * 0.5; }
    const u = t / L;
    out.push({ kind: d.color ?? d.kind, p: [origin[0] + Math.sin(a) * v * run + (dir?.[0] ?? 0) * run, y, origin[2] + Math.cos(a) * v * run + (dir?.[1] ?? 0) * run], s: s * (d.kind === 'puff' ? 1 : 1 - 0.5 * u * u), a: d.kind === 'puff' ? 0.75 * (1 - u) * Math.min(1, t / 0.08) : 1, puff: d.kind === 'puff', r: rnd(i, 7) * TAU + t * (d.kind === 'star' ? 5 : 0.6) });
  }
  return out;
}

/** 상태값에서 나오는 방울: 땀·눈물·침·물방울·입김. at(부위 좌표)→월드, an: 얼굴 기준점 */
export function drips(look, T, at, an, quad, ground = 0) {
  const out = [], k = quad ? 0.75 : 1, face = an.mouth.z;
  const drop = (kind, x, y0, z, len, phase, rate, s) => { const u = frac(T * rate + phase); out.push({ kind, p: at(x, y0 - len * u * u, z), s: s * Math.min(1, u * 6) * (1 - 0.35 * u), a: 1 }); };
  const sweat = look.sweat ?? 0, tears = look.tears ?? 0, drool = look.drool ?? 0, wet = look.wet ?? 0;
  for (let i = 0; i < Math.round(6 * sweat); i++) drop('sweat', an.headHalf * (i % 2 ? 0.72 : -0.72) * (1 - 0.18 * (i >> 1)), an.eyes.y + 0.1 + 0.07 * (i >> 1), face + 0.005, 0.24 * k, i * 0.37, 0.55, 0.024 * k);
  for (let i = 0; i < Math.round(8 * tears); i++) drop('tear', (i % 2 ? 1 : -1) * (quad ? 0.07 : Math.min(0.085, an.headHalf * 0.36)), an.eyes.y - 0.045, an.eyes.z + 0.02, 0.36 * k, i * 0.27, 1.15, 0.03 * k);
  if (drool > 0.02) { // 침: 입가에서 늘어지다 떨어진다
    const u = frac(T * 0.42), x = an.mouth.x + 0.05 * k, len = (0.05 + 0.16 * drool * Math.min(1, u * 1.6)) * k;
    for (let i = 0; i < 5; i++) out.push({ kind: 'drool', p: at(x, an.mouth.y - 0.02 - (len * i) / 4, an.mouth.z + 0.02), s: (0.008 + 0.0035 * i) * k * (0.6 + 0.6 * drool), a: 1 });
    if (u > 0.7) { const f = (u - 0.7) / 0.42, p = at(x, an.mouth.y - 0.02 - len, an.mouth.z + 0.02); p[1] -= 0.5 * G * f * f; if (p[1] > ground + 0.01) out.push({ kind: 'drool', p, s: 0.022 * k, a: 1 }); }
  }
  for (let i = 0; i < Math.round(9 * wet); i++) { // 젖은 몸에서 떨어지는 물
    const a = i * 2.4, u = frac(T * 0.9 + i * 0.23), p = at(Math.sin(a) * an.headHalf * 0.8, an.mouth.y - 0.1, Math.cos(a) * an.headHalf * 0.55);
    p[1] -= 0.5 * G * (u * 0.62) ** 2;
    if (p[1] > ground + 0.01) out.push({ kind: 'water', p, s: 0.017 * k, a: 1 });
  }
  if ((look.cold ?? 0) > 0.3) for (let i = 0; i < 5; i++) { // 입김
    const u = frac(T * 0.55 + i * 0.05) * 1.3;
    if (u < 1) out.push({ kind: 'snow', p: at(an.mouth.x + 0.03 * Math.sin(i * 2 + u * 3), an.mouth.y + 0.12 * u, an.mouth.z + 0.06 + 0.4 * u + 0.03 * i), s: (0.03 + 0.09 * u) * k, a: 0.4 * look.cold * (1 - u), puff: true, r: i });
  }
  return out;
}
/**
 * 눈물과 땀(scene.world.film 장면). 캐릭터마다 다른 얼굴에 맞춘다: 눈물은 두 눈 바로 아래에서 맺혀 볼을 타고 턱에서 사라지고,
 * 땀은 눈썹보다 위(이마·관자놀이)에만 맺힌다. 우는 동안에는 땀을 그리지 않는다(둘이 섞이면 무엇인지 알 수 없다).
 */
export function faceDrops({ cry = 0, tears = 0, sweat = 0 }, T, at, an) {
  const out = [], sob = Math.max(cry > 0.4 ? cry : 0, tears), size = clamp01((an.headHalf - 0.15) / 0.2) * 0.4 + 0.6;
  if (sob > 0.08) {
    const n = sob > 0.6 ? 2 : 1, rate = 0.45 + 0.35 * sob;
    for (const [i, e] of an.tear.entries()) for (let k = 0; k < n; k++) {
      const u = frac(T * rate + i * 0.37 + k / n), run = Math.max(0, (u - 0.28) / 0.72), y = e.y + (an.chin + 0.035 - e.y) * run ** 1.6;
      const s = 0.03 * size * (0.75 + 0.25 * sob) * Math.min(1, u / 0.2) * (run > 0.82 ? Math.max(0, (1 - run) / 0.18) : 1);
      if (s > 0.002) out.push({ kind: 'tear', p: at(e.x + Math.sign(e.x) * 0.012 * run, y, e.z + 0.008), s, a: 1 });
    }
    return out;
  }
  for (let i = 0; i < Math.round(3 * sweat); i++) {
    const u = frac(T * 0.4 + i * 0.37), d = an.damp[i % an.damp.length];
    out.push({ kind: 'bead', p: at(d.x, d.y - 0.045 * u * u, d.z), s: 0.03 * size * Math.min(1, u * 5) * (u > 0.8 ? (1 - u) / 0.2 : 1), a: 1 });
  }
  return out;
}
const clamp01 = (x) => Math.min(1, Math.max(0, x));
export { stateAt };
