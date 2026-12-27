// 분위기 조명 프리셋(scene.world.film = 'cinematic' 장면 전용). 시간·날씨별 기본 조명(three/cinema.js) 위에 곱하는 값만 담는다.
// 같은 장소의 CUT 사이에서 노출이 튀지 않도록 key·amb·exposure 의 곱은 거의 같게 두고, 색·대비·윤곽 빛으로 감정을 나눈다.
const N = { key: 1, keyTint: [1, 1, 1], amb: 1, ambTint: [1, 1, 1], fill: 0.34, rim: 1.25, rimTint: [1, 1, 1], back: 0.93, sat: 0, con: 0, exposure: 1, bloom: 0, dof: 1.1, haze: 0, fog: 0.6, edge: 0.11 };
export const LIGHTS = {
  comedy: { name: '밝은 일상 코미디', ...N, key: 1.05, amb: 1.04, fill: 0.4, sat: 0.03, con: -0.02 },
  family: { name: '따뜻한 가족 장면', ...N, keyTint: [1.02, 0.96, 0.88], ambTint: [1.05, 1, 0.93], fill: 0.5, rimTint: [1.05, 0.95, 0.85], con: -0.02, bloom: 0.05 },
  tension: { name: '긴장·갈등', ...N, key: 1.02, amb: 0.8, ambTint: [0.94, 1, 1.1], fill: 0.26, rim: 1.8, rimTint: [0.9, 0.97, 1.12], back: 0.7, sat: -0.07, con: 0.09, dof: 1.25, edge: 0.2 },
  touching: { name: '감동·위로', ...N, key: 0.95, keyTint: [1.03, 0.95, 0.86], amb: 0.96, ambTint: [1.03, 0.99, 0.98], fill: 0.62, rim: 1.6, rimTint: [1.06, 0.94, 0.82], back: 0.86, con: 0, bloom: 0.1, dof: 1.4, haze: -0.008, exposure: 1.08 },
  horror: { name: '야간·공포', ...N, key: 0.95, keyTint: [0.86, 0.97, 1.08], amb: 0.74, ambTint: [0.88, 1.02, 1.12], fill: 0.3, rim: 1.8, rimTint: [0.85, 1.02, 1.15], back: 0.74, sat: -0.12, con: 0.08, dof: 1.2, haze: 0.006, edge: 0.26, exposure: 1.04 },
  triumph: { name: '승리·반전 강조', ...N, key: 1.16, keyTint: [1.05, 0.98, 0.86], amb: 0.96, fill: 0.44, rim: 2.1, rimTint: [1.12, 0.98, 0.74], back: 0.8, sat: 0.05, con: 0.02, bloom: 0.1, dof: 1.3 },
  indoor: { name: '실내 자연광', ...N, fill: 0.38, back: 0.9 },
  outdoor: { name: '야외 자연광', ...N, fill: 0.36 },
  rain: { name: '비 오는 날', ...N, key: 0.92, keyTint: [0.94, 0.99, 1.05], amb: 1.03, ambTint: [0.95, 1, 1.07], fill: 0.4, rim: 1.6, rimTint: [0.92, 1, 1.12], back: 0.84, sat: -0.02, con: 0.05, haze: 0.004, exposure: 1.1 },
  winter: { name: '추운 겨울', ...N, key: 1.02, keyTint: [0.96, 0.99, 1.05], ambTint: [0.95, 1, 1.09], fill: 0.4, rim: 1.4, rimTint: [0.94, 1, 1.12], back: 0.88, sat: -0.03, haze: 0.004 },
};
export const LIGHT_NAMES = Object.keys(LIGHTS);
/** 따로 정하지 않은 장면의 조명: 날씨·계절 → 실내/야외 */
export const defaultLight = (world = {}, outdoor = true) => (world.weather === 'rain' && outdoor ? 'rain' : (world.weather === 'snow' || world.season === 'winter') && outdoor ? 'winter' : outdoor ? 'outdoor' : 'indoor');
const HOLD = 0.5;
const lerp = (a, b, k) => (Array.isArray(a) ? a.map((v, i) => v + (b[i] - v) * k) : typeof a === 'number' ? a + (b - a) * k : k < 0.5 ? a : b);
/** 시각 t 의 조명 값. track: [{t, light}] — CUT 이 바뀔 때 반 초에 걸쳐 옮긴다 */
export function lightAt(track, t, fallback = 'outdoor') {
  const list = track?.length ? track : [{ t: 0, light: fallback }];
  let i = 0; while (i + 1 < list.length && list[i + 1].t <= t) i++;
  const now = LIGHTS[list[i].light] ?? LIGHTS[fallback], before = i ? LIGHTS[list[i - 1].light] ?? now : now, u = i ? Math.min(1, (t - list[i].t) / HOLD) : 1, k = 0.5 + 0.5 * u; // CUT 이 바뀌는 순간 절반은 이미 옮겨 있다
  return u >= 1 || now === before ? now : Object.fromEntries(Object.keys(N).map((key) => [key, lerp(before[key], now[key], k)]));
}
const mul = (a, b) => a.map((v, i) => v * b[i]);
/** 시간·날씨의 기본 조명에 분위기를 얹는다 */
export const mixRig = (rig, m) => ({ ...rig, key: rig.key * m.key, keyColor: mul(rig.keyColor, m.keyTint), amb: rig.amb * m.amb, ambColor: mul(rig.ambColor, m.ambTint), fill: (rig.fill ?? 0.3) * (m.fill / 0.3), rim: mul(rig.rim, m.rimTint), rimK: rig.rimK * m.rim, back: m.back, sat: rig.sat + m.sat, con: rig.con + m.con, exposure: rig.exposure * m.exposure, bloom: rig.bloom + m.bloom, haze: Math.max(0, rig.haze + (rig.hazeColor || m.haze ? m.haze : 0)), dof: m.dof, fog: m.fog, edge: m.edge });

const TENSE = new Set(['scold', 'angry', 'argue', 'fight', 'steal', 'push', 'chase', 'tug', 'covet']), WARM = new Set(['pet', 'comfort', 'hug', 'moved', 'nuzzle', 'wipe', 'cry', 'sad', 'worry']), WIN = new Set(['celebrate', 'highfive']);
/** 사건과 이야기 분위기 → 조명. 비·눈·겨울·밤의 기본 색은 시간·날씨 조명이 맡고, 감정이 뚜렷한 CUT 만 바꾼다 */
export function lightFor({ act, genre, world = {}, outdoor = true, twist = false, end = false }) {
  if (genre === 'scary' && !WARM.has(act) && !WIN.has(act) && !end) return 'horror';
  if (WIN.has(act)) return 'triumph';
  if (WARM.has(act)) return 'touching';
  if (TENSE.has(act) && genre !== 'comedy' && genre !== 'touching') return 'tension';
  if (twist && genre === 'comedy' && !world.weather) return 'comedy';
  const base = defaultLight(world, outdoor);
  if (base === 'rain' || base === 'winter') return base;
  return genre === 'family' ? 'family' : genre === 'touching' ? (end ? 'touching' : base) : genre === 'comedy' ? 'comedy' : base;
}
/** 프레임의 겉모습에 영향을 주지만 자세 계산에는 없는 것: 분위기 조명, 비·눈의 위상. 이 값이 다르면 CUT 을 다시 그린다 */
export function lightKey(scene, t, f) {
  if (scene.world?.film !== 'cinematic') return '';
  return (scene.light?.length ? JSON.stringify(lightAt(scene.light, t)) : '') + (['rain', 'snow'].includes(scene.world.weather) ? `@${f}` : '');
}
