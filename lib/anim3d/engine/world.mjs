// 배경 상태(시간·날씨·계절·부분 변경)와 공간 규칙(이동 가능 영역·가구 충돌·길 찾기·문으로 이어진 두 배경).
// scene.world 가 있는 장면에서만 쓴다. 없으면 기존 장면과 계산·화면이 똑같다.
//   scene.world = { time, weather, season, sets:[이어지는 배경], paint:{색:색}, lights:'auto'|'on'|'off', style:'soft'|'basic' }
import { Euler, Quaternion, Vector3 } from 'three';

const D2R = Math.PI / 180;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
export const TIMES = { morning: '아침', day: '낮', sunset: '노을', night: '밤' };
export const WEATHERS = { clear: '맑음', cloudy: '흐림', rain: '비', snow: '눈', fog: '안개' };
export const SEASONS = { spring: '봄', summer: '여름', autumn: '가을', winter: '겨울' };
export const SET_GAP = 80; // 이어지는 배경은 옆으로 이만큼 떨어진 곳에 따로 놓는다(카메라가 있는 쪽만 그린다)

const LIGHT = {
  morning: { top: '#8cc4ee', low: '#ffe3c2', sun: '#ffe3bd', sunK: 1.6, az: -48, el: 24, amb: '#dfe6f5', ambK: 0.66, warm: 0.25, lamps: 0 },
  day: { top: '#7dbdf0', low: '#dff1fc', sun: '#fff6e6', sunK: 1.95, az: 32, el: 52, amb: '#dfe9f8', ambK: 0.66, warm: 0, lamps: 0 },
  sunset: { top: '#7f7fc0', low: '#ffb27a', sun: '#ffab62', sunK: 1.75, az: -58, el: 15, amb: '#e6cfd8', ambK: 0.5, warm: 0.5, lamps: 0.7 },
  night: { top: '#131d40', low: '#2c3b69', sun: '#9db6f0', sunK: 0.5, az: 38, el: 46, amb: '#6d80b8', ambK: 0.3, warm: 0, lamps: 1 },
};
const hex = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
export const mixHex = (a, b, t) => '#' + hex(a).map((v, i) => Math.round(v + (hex(b)[i] - v) * t).toString(16).padStart(2, '0')).join('');

/** 배경과 상태 → 하늘·해·주변광·등불·안개·젖음·눈 덮임. 렌더러와 문서가 같은 값을 쓴다 */
/** 구운 조명을 쓰는 화면인가. 'cinema' 는 'studio' 위에 조명·재질·후처리를 더한 화면이다(동작·배치는 같다) */
export const isStudio = (world) => world?.look === 'studio' || world?.look === 'cinema';
export function lighting(outdoor, world = {}) {
  const w = { ...LIGHT[world.time ?? 'day'] }, sky = world.weather ?? 'clear', out = { outdoor, exposure: 1, fog: 0, wet: 0, snow: 0, rain: 0, flakes: 0 };
  if (outdoor) {
    const dull = { clear: 0, cloudy: 0.65, rain: 0.85, snow: 0.6, fog: 0.8 }[sky];
    const grey = world.time === 'night' ? '#26304d' : world.time === 'sunset' ? '#b59aa0' : '#c3ccd6';
    w.top = mixHex(w.top, grey, dull * 0.9); w.low = mixHex(w.low, mixHex(grey, '#ffffff', world.time === 'night' ? 0.05 : 0.25), dull * 0.9);
    w.sun = mixHex(w.sun, '#e6ebf2', dull * 0.7); w.sunK *= 1 - 0.66 * dull; w.ambK *= 1 + 0.32 * dull;
    out.fog = sky === 'fog' ? 0.075 : sky === 'rain' ? 0.016 : sky === 'snow' ? 0.02 : 0.004;
    out.wet = sky === 'rain' ? 1 : 0; out.rain = out.wet; out.flakes = sky === 'snow' ? 1 : 0;
    out.snow = sky === 'snow' ? 1 : (world.season === 'winter' ? 0.8 : 0);
  } else if (world.time === 'night') { // 실내의 밤: 달빛 대신 천장등이 주광이다
    Object.assign(w, { sun: '#ffdcb0', sunK: 0.75, az: 14, el: 66, amb: '#8b8fb4', ambK: 0.36 });
  } else if (world.time === 'sunset') Object.assign(w, { sun: '#ffb877', sunK: 1.6, az: -46, el: 28, ambK: 0.52, lamps: 0.55 });
  else Object.assign(w, { az: world.time === 'morning' ? -40 : 24, el: world.time === 'morning' ? 38 : 50, sunK: w.sunK * 0.92 });
  // 실내에서 벽 위로 보이는 곳은 하늘이 아니라 천장이다
  if (!outdoor) w.top = w.low = { night: '#5d5560', sunset: '#e2c3a4' }[world.time] ?? '#efe9df';
  const lamps = world.lights === 'on' ? 1 : world.lights === 'off' ? 0 : w.lamps;
  return { ...out, sky: w.top, horizon: w.low, sun: { color: w.sun, intensity: w.sunK, azimuth: w.az, elevation: w.el }, ambient: { color: w.amb, intensity: w.ambK }, lamps, night: world.time === 'night' ? 1 : world.time === 'sunset' ? 0.35 : 0 };
}

// 계절에 따라 바뀌는 배경 색(배경 재질 이름의 색 → 새 색)
const LEAF = ['#4f9d5b', '#63b06a', '#5aa865'], GRASS = ['#a9d672', '#95c862', '#a9b08f'];
const SEASON_PAINT = {
  spring: { '#4f9d5b': '#f3a9c4', '#5aa865': '#f7c3d5', '#63b06a': '#8cc96a', '#a9d672': '#b4dd7c', '#95c862': '#a3d36e' },
  summer: {},
  autumn: { '#4f9d5b': '#d9722e', '#5aa865': '#e8a03a', '#63b06a': '#c9512f', '#a9d672': '#d3c06c', '#95c862': '#c2a955', '#a9b08f': '#b8a67c' },
  winter: { '#4f9d5b': '#8d7a66', '#5aa865': '#a08d78', '#63b06a': '#93a08c', '#a9d672': '#c9cfa8', '#95c862': '#b9c094' },
};
/** 장면에서 다시 칠할 색 표: 계절 → 창문(밤) → 사용자가 지정한 색 */
export function paintTable(outdoor, world = {}) {
  const table = { ...(SEASON_PAINT[world.season ?? 'summer'] ?? {}) };
  if (world.time === 'night') table['#aee0ff'] = outdoor ? '#ffd88a' : '#1f2c55';
  if (world.time === 'sunset') table['#aee0ff'] = '#ffc48a';
  return { ...table, ...(world.paint ?? {}) };
}
export const isLeaf = (color) => LEAF.includes(color);
export const isGrass = (color) => GRASS.includes(color);

/** 배경 하나를 이 장면에서 쓸 모양으로: 덧붙인 정보(more)의 문·앞벽·등을 합친다.
 * decor 가 'rich' 면 같은 배경의 꾸밈 확장판(rich)을 그린다. 걷는 곳·가구 자리·카메라 범위·가림 상자는 원본과 같다 */
function zoneOf(registry, id, index, decor) {
  const b = registry.backgrounds[id];
  if (!b) throw new Error(`unknown background ${id}`);
  const rich = decor === 'rich' ? b.rich : null, more = b.more ?? {}, dx = index * SET_GAP, prefix = index ? `${id}/` : '';
  const gates = more.gates ?? b.gates ?? {}, own = new Set(b.placements.map((p) => p.id));
  const placements = [...b.placements, ...Object.values(gates).filter((g) => !own.has(g.prop)).map((g) => ({ asset: g.asset, id: g.prop, pos: g.pos, yaw: g.yaw, ...(g.wall ? { wall: g.wall } : {}) }))]
    .map((p) => ({ ...p, id: prefix + p.id, pos: [p.pos[0] + dx, p.pos[1], p.pos[2]] }));
  const shift = (r) => [r[0] + dx, r[1] + dx, r[2], r[3]];
  return {
    id, dx, prefix, outdoor: Boolean(b.outdoor) || id === 'house_yard', root: b.root, sky: b.sky, glbs: [rich?.glb ?? b.glb, ...(more.front ? [rich?.front ?? more.front] : [])], ...(rich ? { rich: { plain: rich.plain ?? [], studio: rich.studio } } : {}), placements,
    walk: shift(b.walk), areas: (b.areas ?? []).map((a) => ({ rect: shift(a.rect), gate: [a.gate[0] + dx, a.gate[1]] })),
    walls: [...b.walls, ...(more.walls ?? [])].map((w) => ({ ...w, zone: index, point: [w.point[0] + dx, w.point[1], w.point[2]] })),
    gates: Object.fromEntries(Object.entries(gates).map(([k, g]) => [k, { ...g, prop: prefix + g.prop, pos: [g.pos[0] + dx, g.pos[1], g.pos[2]], inside: [g.inside[0] + dx, g.inside[1]] }])),
    slots: Object.fromEntries(Object.entries(b.slots ?? {}).map(([k, p]) => [k, [p[0] + dx, p[1], p[2]]])),
    lights: (more.lights ?? b.lights ?? []).map((l) => ({ ...l, pos: [l.pos[0] + dx, l.pos[1], l.pos[2]] })),
    azimuth: more.azimuth ?? b.camera.azimuth, maxDistance: b.camera.maxDistance,
  };
}

/** scene.world 가 있으면 배경 묶음(zones)을, 없으면 등록된 배경을 그대로 돌려준다 */
export function backgroundOf(scene, registry) {
  const base = scene.background ? registry.backgrounds[scene.background] : null;
  if (scene.background && !base) throw new Error(`unknown background ${scene.background}`);
  if (!base || !scene.world) return base;
  const zones = [scene.background, ...(scene.world.sets ?? [])].map((id, i) => zoneOf(registry, id, i, scene.world.decor));
  return { ...base, zones, placements: zones.flatMap((z) => z.placements), walls: zones.flatMap((z) => z.walls), camera: { ...base.camera, azimuth: zones[0].azimuth } };
}
export const zoneAt = (bg, x) => bg.zones[clamp(Math.round(x / SET_GAP), 0, bg.zones.length - 1)];

// ── 충돌 영역 ─────────────────────────────────────────────────────────
/** 놓인 소품의 충돌 상자를 월드 축에 맞춘 상자로 [{id, lo, hi}] */
export function solidBoxes(placements, registry) {
  const out = [];
  for (const p of placements) {
    const info = registry.props[p.asset];
    if (!info || p.visible === false || (p.pos?.[1] ?? -20) < -1) continue;
    const q = new Quaternion().setFromEuler(new Euler(0, (p.yaw ?? p.rotation?.[1] ?? 0) * D2R, 0));
    for (const [lo, hi] of info.collision ?? []) {
      const a = [Infinity, Infinity, Infinity], b = [-Infinity, -Infinity, -Infinity];
      for (const x of [lo[0], hi[0]]) for (const y of [lo[1], hi[1]]) for (const z of [lo[2], hi[2]]) {
        const v = new Vector3(x, y, z).applyQuaternion(q).add(new Vector3(...p.pos)).toArray();
        for (let i = 0; i < 3; i++) { a[i] = Math.min(a[i], v[i]); b[i] = Math.max(b[i], v[i]); }
      }
      out.push({ id: p.id, asset: p.asset, lo: a, hi: b });
    }
  }
  return out;
}
/** 사람이 걸어서 지날 수 없는 상자(바닥 가까이까지 내려오거나 허리 높이의 상판) → 바닥 네모 [x0,x1,z0,z1] */
export const floorBlocks = (boxes) => boxes.filter((b) => b.lo[1] < 1.5 && b.hi[1] > 0.25).map((b) => ({ id: b.id, rect: [b.lo[0], b.hi[0], b.lo[2], b.hi[2]] }));
const grow = (r, k) => [r[0] - k, r[1] + k, r[2] - k, r[3] + k];
const inside = (r, p) => p[0] >= r[0] && p[0] <= r[1] && p[1] >= r[2] && p[1] <= r[3];
export const rectsOf = (zone) => [zone.walk, ...zone.areas.map((a) => a.rect)];
/** 이동 영역 안이고 가구와 겹치지 않는가 */
export const isOpen = (zone, blocks, p, radius) => rectsOf(zone).some((r) => inside(grow(r, 1e-6), p)) && !blocks.some((b) => inside(grow(b.rect, radius), p));
/** 가장 가까운 설 수 있는 자리 */
export function nearestOpen(zone, blocks, p, radius) {
  const into = rectsOf(zone).map((r) => [clamp(p[0], r[0], r[1]), clamp(p[1], r[2], r[3])]).sort((a, b) => Math.hypot(a[0] - p[0], a[1] - p[1]) - Math.hypot(b[0] - p[0], b[1] - p[1]))[0];
  if (isOpen(zone, blocks, into, radius)) return into;
  let best = into, far = Infinity;
  for (let k = 1; k <= 30; k++) for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2, q = [p[0] + Math.sin(a) * k * 0.08, p[1] + Math.cos(a) * k * 0.08], d = k;
    if (d < far && isOpen(zone, blocks, q, radius)) { best = q; far = d; }
  }
  return best;
}

/** 가구·사람·물건(circles)을 피해 가는 길의 꺾이는 점들(끝점 포함). 곧게 갈 수 있으면 끝점 하나 */
export function route(zone, blocks, from, to, radius, circles = []) {
  const step = 0.16, near = 0.05;
  // 출발·도착 지점이 이미 닿아 있는 물건은 막힌 것으로 치지 않는다(의자 앞, 상대 앞)
  const solid = blocks.filter((b) => !inside(grow(b.rect, radius - near), from) && !inside(grow(b.rect, radius - near), to)).map((b) => grow(b.rect, radius - 0.02));
  const round = circles.filter((c) => Math.hypot(c.pos[0] - to[0], c.pos[1] - to[1]) > c.r + radius - near && Math.hypot(c.pos[0] - from[0], c.pos[1] - from[1]) > c.r + radius - near);
  const rects = rectsOf(zone).map((r) => grow(r, 0.09));
  const free = (p) => rects.some((r) => inside(r, p)) && !solid.some((r) => inside(r, p)) && !round.some((c) => Math.hypot(c.pos[0] - p[0], c.pos[1] - p[1]) < c.r + radius);
  const clear = (a, b) => { const d = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.ceil(d / 0.06); for (let i = 1; i < n; i++) if (!free([a[0] + ((b[0] - a[0]) * i) / n, a[1] + ((b[1] - a[1]) * i) / n])) return false; return true; };
  if (clear(from, to)) return [to];
  const x0 = Math.min(...rects.map((r) => r[0])), z0 = Math.min(...rects.map((r) => r[2])), nx = Math.ceil((Math.max(...rects.map((r) => r[1])) - x0) / step) + 1, nz = Math.ceil((Math.max(...rects.map((r) => r[3])) - z0) / step) + 1;
  const at = (i) => [x0 + (i % nx) * step, z0 + Math.floor(i / nx) * step], cell = (p) => { let best = -1, d = Infinity; for (let i = 0; i < nx * nz; i++) { const q = at(i), k = Math.hypot(q[0] - p[0], q[1] - p[1]); if (k < d && k < 0.6 && free(q) && clear(q, p)) { d = k; best = i; } } return best; };
  const s = cell(from), g = cell(to);
  if (s < 0 || g < 0) return null;
  const cost = new Float64Array(nx * nz).fill(Infinity), prev = new Int32Array(nx * nz).fill(-1), open = new Set([s]), goal = at(g);
  cost[s] = 0;
  while (open.size) {
    let cur = -1, low = Infinity;
    for (const i of open) { const q = at(i), f = cost[i] + Math.hypot(q[0] - goal[0], q[1] - goal[1]); if (f < low) { low = f; cur = i; } }
    if (cur === g) break;
    open.delete(cur);
    const cx = cur % nx, cz = Math.floor(cur / nx);
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const x = cx + dx, z = cz + dz, j = z * nx + x;
      if ((!dx && !dz) || x < 0 || z < 0 || x >= nx || z >= nz || !free(at(j))) continue;
      const c = cost[cur] + step * Math.hypot(dx, dz);
      if (c < cost[j] - 1e-9) { cost[j] = c; prev[j] = cur; open.add(j); }
    }
  }
  if (prev[g] < 0 && g !== s) return null;
  const chain = [to];
  for (let i = g; i >= 0; i = prev[i]) chain.unshift(at(i));
  const out = []; // 보이는 데까지 곧게 잇는다
  let a = from;
  for (let i = 0; i < chain.length;) { let j = chain.length - 1; while (j > i && !clear(a, chain[j])) j--; out.push(chain[j]); a = chain[j]; i = j + 1; }
  return out;
}

// ── 상태(오염·젖음·땀 등) ────────────────────────────────────────────────
/** 캐릭터·소품에 줄 수 있는 상태와 뜻. 값은 0~1 */
export const STATES = { dirt: '흙먼지', stain: '얼룩', food: '입가 음식물', wet: '젖음', snow: '눈 묻음', sweat: '땀', tears: '눈물', drool: '침', cold: '추위(볼·코 붉음, 입김, 떨림)', hot: '더위(상기된 얼굴)', blush: '볼 붉힘', mud: '진흙(젖은 흙)', worn: '낡음(바랜 옷·덧댄 천)', tired: '지침(처진 몸·느린 걸음)', hungry: '배고픔(배를 감쌈)', plaster: '반창고' };
/** 상태 기록 [{t, set:{이름:값}, blend}] → 그 시각의 값. 없으면 null */
export function stateAt(track, T) {
  if (!track?.length) return null;
  const now = {};
  for (const e of track) {
    if (T < e.t) break;
    const k = e.blend === 0 ? 1 : clamp((T - e.t) / (e.blend ?? 0.5), 0, 1);
    for (const [name, v] of Object.entries(e.set)) now[name] = (now[name] ?? 0) + (v - (now[name] ?? 0)) * k * k * (3 - 2 * k);
  }
  return Object.keys(now).length ? now : null;
}

// ── 슬로모션·순간 정지 ─────────────────────────────────────────────────────
/** scene.time = [{t0,t1,rate} 느리게 | {t,hold} 멈춤] → {seconds: 늘어난 길이, source(출력 초)→장면 초, output(장면 초)→출력 초} */
export function timeMap(list, duration) {
  const rows = [...(list ?? [])].map((x) => (x.hold ? { t0: x.t, t1: x.t, out: x.hold } : { t0: x.t0, t1: x.t1, out: (x.t1 - x.t0) / x.rate })).sort((a, b) => a.t0 - b.t0);
  const spans = [];
  let t = 0, o = 0;
  const add = (t0, t1, out, kind) => { if (out > 1e-9) spans.push({ t0, t1, o0: o, o1: (o += out), kind }); };
  for (const r of rows) {
    if (r.t0 < t - 1e-9 || r.t1 > duration + 1e-9) throw new Error(`time 구간이 겹치거나 범위를 벗어났습니다: ${r.t0}`);
    add(t, r.t0, r.t0 - t, 'normal');
    add(r.t0, r.t1, r.out, r.t0 === r.t1 ? 'hold' : 'slow');
    t = r.t1;
  }
  add(t, duration, duration - t, 'normal');
  return {
    seconds: o, spans,
    source: (x) => { const s = spans.find((k) => x < k.o1 - 1e-9) ?? spans.at(-1); return s.t0 + (s.t1 - s.t0) * clamp((x - s.o0) / (s.o1 - s.o0), 0, 1); },
    output: (x) => { const s = spans.find((k) => x < k.t1 - 1e-9) ?? spans.at(-1); return s.o0 + (s.t1 > s.t0 ? ((x - s.t0) / (s.t1 - s.t0)) * (s.o1 - s.o0) : 0); },
    span: (x) => spans.find((k) => x < k.o1 - 1e-9) ?? spans.at(-1),
  };
}
/** 화면 길이(초). 느린 구간이 있으면 meta.duration 보다 길다 */
export const outputSeconds = (scene) => (scene.time?.length ? timeMap(scene.time, scene.meta.duration).seconds : scene.meta.duration);

/** 두 프레임 사이(0~1)의 상태. 위치는 곧게, 회전은 구면으로 잇는다 */
export function blendFrames(a, b, k) {
  if (k < 1e-6) return a;
  const L = (x, y) => x.map((v, i) => v + (y[i] - v) * k), Q = (x, y) => new Quaternion(...x).slerp(new Quaternion(...y), k).toArray(), N = (x, y) => (x ?? 0) + ((y ?? 0) - (x ?? 0)) * k;
  const map = (x, y, fn) => Object.fromEntries(Object.keys(x).map((n) => [n, fn(x[n], y[n] ?? x[n])]));
  const cut = a.camera.shot !== b.camera.shot || Math.hypot(...a.camera.pos.map((v, i) => v - b.camera.pos[i])) > 1.2;
  return {
    ...a,
    actors: map(a.actors, b.actors, (x, y) => ({ ...x, nodes: map(x.nodes, y.nodes, (m, n) => ({ p: L(m.p, n.p), q: Q(m.q, n.q), ...(m.s || n.s ? { s: L(m.s ?? [1, 1, 1], n.s ?? [1, 1, 1]) } : {}) })), morph: map(x.morph, y.morph, N), lift: N(x.lift, y.lift), ...(x.face && y.face ? { face: map(x.face, y.face, N), hands: map(x.hands, y.hands, L) } : {}), ...(x.look ? { look: map(x.look, y.look ?? x.look, N) } : {}) })),
    props: map(a.props, b.props, (x, y) => ({ ...x, p: L(x.p, y.p), q: Q(x.q, y.q), open: N(x.open, y.open), ...(x.center && y.center ? { center: L(x.center, y.center) } : {}) })),
    camera: cut ? a.camera : { ...a.camera, pos: L(a.camera.pos, b.camera.pos), target: L(a.camera.target, b.camera.target), fov: N(a.camera.fov, b.camera.fov) },
    fx: a.fx?.length === b.fx?.length ? a.fx?.map((x, i) => (x.kind === b.fx[i].kind && Math.hypot(...x.p.map((v, j) => v - b.fx[i].p[j])) < 0.5 ? { ...x, p: L(x.p, b.fx[i].p), s: N(x.s, b.fx[i].s) } : x)) : a.fx,
  };
}
