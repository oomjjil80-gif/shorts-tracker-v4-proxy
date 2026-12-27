// 연출 엔진: 상위 Scene JSON(globloani.director/1) → 검증 → 엔진 장면(globloani.scene/1, motion 2).
// 동작·표정·소품·배경은 MASTER 카탈로그에 있는 것만 쓴다. 없으면 만들지 않고 오류를 돌려준다.
// 상호작용은 아래 VERBS 의 공통 레시피로만 만든다(영상별 전용 코드 없음). 접촉 위치는 엔진으로 미리 계산해 정한다.
import { Vector3 } from 'three';
import { createEvaluator, CHAR_KEY } from './stage.mjs';
import { CATALOG } from './library.mjs';
import { EXPRESSION_LIST } from './emotion.mjs';
import { PRESETS } from './camera.mjs';
import { planShots } from './shotplan.mjs';
import { createDirector, isFilm, storyboard } from './cinematography.mjs';
import { createMotions, isHumanoid, isMotion } from './mocap.mjs';
import { PATHS } from './robot.mjs';
import { actRows, isActed } from './acting.mjs';
import { actingVerbs, polish } from './actdirect.mjs';
import { tint } from './persona.mjs';
import { conditionSet } from './condition.mjs';
import { interactions, SEATED_OK, upperOnly, WORLD_VERBS, WORLD_VERB_PARAMS } from './interact.mjs';
import { backgroundOf, floorBlocks, isOpen, nearestOpen, route as pathTo, SEASONS, solidBoxes, timeMap, TIMES, WEATHERS } from './world.mjs';
import { isQuad, isRobot } from './characters.mjs';
import { connect } from './registry.mjs';

export const DIRECTOR_SCHEMA = 'globloani.director/1';

// 리액션 클로즈업을 넣는 표정과 우선순위(클수록 먼저)
const REACT = { surprise: 3, sad: 3, cry: 3, scared: 3, disappointed: 3, angry: 2, sulky: 2, flustered: 2, satisfied: 1, happy: 1 };

/** 감정이 바뀌는 순간(반전 직후)에 얼굴·상반신 컷을 넣는다. 접촉(건네기·뺏기·던지기)이 보이는 구간은 덮지 않는다. */
export function addReactions(cuts, actors, events, duration) {
  const found = actors.flatMap((a) => (a.expressions ?? []).filter((e) => REACT[e.name] && e.t > 1).map((e) => ({ t: e.t + 0.1, a, rank: REACT[e.name] })));
  const chosen = [];
  for (const c of found.sort((x, y) => y.rank - x.rank || x.t - y.t)) {
    let t0 = c.t;
    // 쓰다듬기·안기처럼 이어지는 접촉은 끝날 때까지 기다린다
    for (const ev of [...events].sort((x, y) => x.t - y.t)) if (t0 < (ev.until ?? ev.t) + 0.45 && t0 + 1.3 > ev.t - 0.1) t0 = (ev.until ?? ev.t) + 0.45;
    const t1 = Math.min(duration, t0 + 1.4);
    if (t0 - c.t > 1.1 || t1 - t0 < 1.1 || chosen.some((o) => Math.abs(o.t0 - t0) < 3.2)) continue;
    chosen.push({ t0: r3(t0), t1: r3(t1), preset: isQuad(c.a.master) ? 'reaction' : 'upper_body', subjects: [c.a.id], kind: 'reaction', ...(isQuad(c.a.master) ? { fill: [0.54, 0.66] } : {}) });
    if (c.a.clips.some((k) => ['tumble', 'lie'].includes(k.action) && k.t0 < t1 && k.t1 > t0)) Object.assign(chosen.at(-1), { preset: 'follow', fill: 0.8 }); // 누워 있으면 온몸이 들어오게
  }
  let out = cuts;
  for (const r of chosen.sort((x, y) => x.t0 - y.t0)) {
    // 1초가 안 되는 자투리는 리액션 컷에 합친다
    for (const s of out) {
      if (s.t0 < r.t0 && r.t0 - s.t0 < 1 && s.t1 > r.t0) r.t0 = s.t0;
      if (s.t1 > r.t1 && s.t1 - r.t1 < 1 && s.t0 < r.t1) r.t1 = s.t1;
    }
    out = out.flatMap((s) => {
      if (s.t1 <= r.t0 || s.t0 >= r.t1) return [s];
      r.was = s; // 리액션이 안 보이는 각도뿐이면 원래 컷으로 되돌린다
      return [...(s.t0 < r.t0 ? [{ ...s, t1: r.t0 }] : []), ...(s.t1 > r.t1 ? [{ ...s, t0: r.t1 }] : [])];
    });
    out = [...out, r].sort((x, y) => x.t0 - y.t0);
  }
  return out;
}
const R2D = 180 / Math.PI;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k];
const len = (v) => Math.hypot(v[0], v[1]);
const unit = (v) => { const l = len(v); return l > 1e-6 ? [v[0] / l, v[1] / l] : [1, 0]; };
const yawOf = (v) => Math.atan2(v[0], v[1]) * R2D;
const r3 = (x) => Math.round(x * 1000) / 1000;

// 캐릭터는 두 갈래다: 손이 있는 인간형(noob 의 값을 키에 맞춰 쓴다)과 네발 동물(gubby)
const SPEED = { human: { walk: 0.9, run: 2.8, drive: 1.5 }, quad: { walk: 0.8, run: 2.0 } };
/** 다리가 짧은 캐릭터는 그만큼 천천히 걷는다(같은 속도면 다리가 떨리듯 빨라진다). 로봇 주행은 다리와 무관 */
const speedOf = (a, gait) => SPEED[a.kind][gait] * (gait === 'drive' ? 1 : a.pace);
/** 팔 길이와 앞·옆으로 나온 몸(m). 새로 등록한 캐릭터의 접촉 거리를 기준 캐릭터(REF)와의 비로 맞춘다 */
function bodySpan(master, human) {
  const t = (s) => master.joints.find((j) => j.short === s)?.t ?? [0, 0, 0], arm = human ? Math.hypot(...t('elbow_L')) + Math.hypot(...t('wrist_L')) + 0.1 * master.size : 0, part = (re) => master.parts.filter((p) => re.test(p.name)).flatMap((p) => p.points);
  const face = t('head')[2] + t('body')[2] + Math.max(...part(/_m_mouth$/).map((p) => p[2]));
  if (human) return { arm, face, front: 0.25 * master.size, side: 0.25 * master.size };
  return { arm, face, front: face, side: Math.max(...part(/_m_body$/).map((p) => Math.abs(p[0]))) };
}
const NO_HAND_NEEDED = new Set(['sit', 'stand', 'lie', 'lean', 'slip', 'kick']); // 손이 없어도 몸으로 할 수 있는 행동
const REF = { arm: 0.69, front: { human: 0.25, quad: 0.43 }, side: { human: 0.25, quad: 0.32 } };
const legOf = (master) => ['knee_L', 'foot_L'].reduce((s, k) => s + Math.hypot(...master.joints.find((j) => j.short === k).t), 0);
const CARRY_TILT = { carrot: [0, 0, 90] }; // 긴 소품은 눕혀 든다
const RADIUS = { ball: 0.16 };
const ROUND = new Set(['ball']);
const RADIUS_BODY = { human: 0.6, quad: 0.32 }; // 길을 비켜 갈 때 쓰는 몸의 반지름

/** 상호작용 카탈로그: 문서와 검증이 같은 표를 쓴다 */
export const VERBS = {
  walk: { name: '걷기', who: 'any', params: 'to [x,z]' },
  run: { name: '달리기', who: 'any', params: 'to [x,z]' },
  approach: { name: '상대 바라보며 접근', who: 'any', params: 'target, distance?, gait?' },
  together: { name: '함께 걷기·달리기', who: 'any', params: 'with, to [x,z], gait?' },
  follow: { name: '따라가기', who: 'any', params: 'target, duration?, distance?' },
  look: { name: '바라보기(시선)', who: 'any', params: 'target | prop | point, duration?' },
  action: { name: '카탈로그 동작', who: 'any', params: 'action, duration?' },
  expression: { name: '표정', who: 'any', params: 'name' },
  rejoice: { name: '기뻐하기(표정+동작)', who: 'any', params: 'duration?' },
  give: { name: '건네기·받기', who: 'any', params: 'target, prop, distance?' },
  take: { name: '빼앗기(fail: 붙잡고 당기다 놓친다)', who: 'any', params: 'from, prop, fail?, distance?' },
  eat: { name: '받아먹기·먹기', who: 'any', params: 'prop' },
  pet: { name: '쓰다듬기', who: 'hands', params: 'target, duration?' },
  hug: { name: '안아주기', who: 'hands', params: 'target, duration?' },
  push: { name: '밀기(충돌 반응)', who: 'hands', params: 'target, distance?' },
  drop: { name: '떨어뜨리기(튕김)', who: 'any', params: 'prop' },
  throw: { name: '던지기(튕기고 구름)', who: 'hands', params: 'prop, to [x,z]' },
  chase: { name: '쫓아가 집기', who: 'any', params: 'prop' },
  pursue: { name: '쫓고 쫓기기(상대가 도망간다)', who: 'any', params: 'target, legs?, catch?' },
  flee: { name: '도망가기', who: 'any', params: 'from, distance?' },
  bump: { name: '달려가 부딪히기(충돌·반동)', who: 'any', params: 'target | prop' },
  ride: { name: '로봇 머리에 올라타기', who: 'quad', params: 'target' },
  dismount: { name: '내리기', who: 'quad', params: '' },
  drive: { name: '주행', who: 'robot', params: 'to [x,z], style? normal|sudden|reverse, speed?' },
  clean: { name: '자동 청소(장애물 회피)', who: 'robot', params: 'duration?' },
  wait: { name: '기다리기', who: 'any', params: 'duration' },
  ...WORLD_VERBS, // scene.world 가 있는 장면에서만
};

const COMMON = ['actor', 'do', 'id', 'after', 'at', 'delay', 'parallel'];
export const VERB_PARAMS = {
  walk: ['to', 'speed'], run: ['to', 'speed'], approach: ['target', 'distance', 'gait', 'speed'], together: ['with', 'to', 'gait'],
  follow: ['target', 'duration', 'distance'], look: ['target', 'prop', 'point', 'duration'], action: ['action', 'duration', 'speed', 'intensity', 'repeat', 'fade', 'expression', 'allowWarning', 'hold', 'skip', 'onward', 'toward'],
  expression: ['name', 'duration'], rejoice: ['duration'], give: ['target', 'prop', 'distance'], take: ['from', 'prop', 'fail', 'distance'], eat: ['prop'],
  pet: ['target', 'duration'], hug: ['target', 'duration'], push: ['target', 'distance', 'fall'], drop: ['prop'],
  throw: ['prop', 'to', 'time'], chase: ['prop'], wait: ['duration'],
  pursue: ['target', 'legs', 'catch'], flee: ['from', 'distance'], bump: ['target', 'prop'], ride: ['target'], dismount: [], drive: ['to', 'style', 'speed'], clean: ['duration'],
  ...WORLD_VERB_PARAMS,
};
const WORLD_KEYS = { time: Object.keys(TIMES), weather: Object.keys(WEATHERS), season: Object.keys(SEASONS), lights: ['auto', 'on', 'off'], style: ['soft', 'basic'], look: ['studio', 'cinema'], decor: ['rich', 'basic'], acting: ['full', 'basic'], film: ['cinematic', 'basic'] };
// 같은 배경을 되풀이해 쓸 때의 구도 묶음(world.view): 바라보는 방향·높이·크기를 바꾼다
const VIEWS = [{ home: 0, up: 0, fill: 1 }, { home: 38, up: 4, fill: 0.92 }, { home: -38, up: -3, fill: 1.06 }, { home: 80, up: 8, fill: 0.86 }, { home: -80, up: 2, fill: 0.96 }, { home: 145, up: 5, fill: 0.92 }];
export const DRIVE_STYLES = ['normal', 'sudden', 'reverse'];
/** 이 캐릭터가 할 수 있는 동사인가 */
export const canDo = (who, { human, robot }) => who === 'any' || (who === 'hands' && human) || (who === 'quad' && !human) || (who === 'robot' && robot);
const ON_BOARD = new Set(['dismount', 'expression', 'look', 'action', 'wait']); // 타고 있는 동안 할 수 있는 일
/** 동작 등급: PASS 는 자유롭게, WARNING 은 직접 고를 때만, FAIL 은 쓰지 못한다. 등급표가 없는 자산 묶음은 막지 않는다 */
export const motionGrade = (registry, master, key, id) => {
  const table = registry.motions?.quality;
  return table ? table[`${key}@${master.version}`]?.[id]?.grade ?? 'WARNING' : 'PASS';
};

class Invalid extends Error {
  constructor(code, field, message, fix) { super(message); Object.assign(this, { code, field, fix }); }
}

/** draft: 카메라 계획 없이 동작·위치만 빨리 계산한다(자동 연출이 후보를 비교할 때) */
export function compile(spec, assets, { draft = false } = {}) {
  const errors = [], events = [], shots = [];
  const fail = (code, path, message, fix) => errors.push({ code, path, message, fix });
  const { registry, masters } = assets;
  connect(masters);
  const fps = spec.meta?.fps ?? 24, shot0 = masters.packs?.universe?.camera ?? {}; // 세계관의 카메라 버릇: up(도) 높이, zoom 크기 배율

  // ── 1) 정적 검증 ─────────────────────────────────────────────────
  if (spec.schema !== DIRECTOR_SCHEMA) fail('BAD_SCHEMA', 'schema', `schema 는 ${DIRECTOR_SCHEMA} 여야 합니다`, `"schema": "${DIRECTOR_SCHEMA}"`);
  if (!spec.meta?.id) fail('BAD_PARAM', 'meta.id', 'id 가 없습니다', 'meta.id 를 지정');
  const { world } = spec;
  if (world) {
    for (const [k, v] of Object.entries(world)) {
      if (WORLD_KEYS[k] ? !WORLD_KEYS[k].includes(v) : !['sets', 'paint', 'exposure', 'focus', 'view'].includes(k)) fail('BAD_PARAM', `world.${k}`, `쓸 수 없는 값: ${k} = ${JSON.stringify(v)}`, WORLD_KEYS[k] ? WORLD_KEYS[k].join(', ') : `사용 가능: ${[...Object.keys(WORLD_KEYS), 'sets', 'paint', 'exposure', 'focus', 'view'].join(', ')}`);
    }
    for (const [i, id] of (world.sets ?? []).entries()) if (!registry.backgrounds[id] || id === spec.background) fail('UNKNOWN_BACKGROUND', `world.sets[${i}]`, `이어 쓸 수 없는 배경: ${id}`, `사용 가능: ${Object.keys(registry.backgrounds).join(', ')}`);
    for (const [k, v] of Object.entries(world.paint ?? {})) if (![k, v].every((c) => /^#[0-9a-f]{6}$/i.test(c))) fail('BAD_PARAM', 'world.paint', `색은 #rrggbb 형식입니다: ${k} → ${v}`, '"#e4564f": "#4a86d8"');
    if (!spec.background) fail('BAD_PARAM', 'world', 'world 는 배경이 있는 장면에서만 씁니다', '"background": "living_room"');
  }
  const bg = spec.background && registry.backgrounds[spec.background] ? (errors.length ? registry.backgrounds[spec.background] : backgroundOf(spec, registry)) : null;
  const zones = bg?.zones ?? null, view = VIEWS[(world?.view ?? 0) % VIEWS.length] ?? VIEWS[0];
  if (spec.background && !bg) fail('UNKNOWN_BACKGROUND', 'background', `없는 배경: ${spec.background}`, `사용 가능: ${Object.keys(registry.backgrounds).join(', ')}`);
  // 이어진 배경(world.sets)에서 시작하는 캐릭터·소품은 set 에 배경 이름을 적는다. 좌표는 그 배경 기준
  const zoneIndex = (set) => (zones && set ? zones.findIndex((z) => z.id === set) : 0);
  const placed = (x, path) => {
    if (x.set === undefined) return x;
    const { set, ...rest } = x, i = zoneIndex(set);
    if (!zones || i < 0) { if (path) fail('UNKNOWN_BACKGROUND', `${path}.set`, `장면에 없는 배경: ${set}`, 'world.sets 에 추가'); return rest; }
    return { ...rest, pos: [x.pos[0] + zones[i].dx, ...x.pos.slice(1)] };
  };
  const actors = new Map();
  for (const [i, a] of (spec.actors ?? []).entries()) {
    const [id, version] = String(a.master ?? '').split('@');
    const key = CHAR_KEY[id];
    if (!key || !masters.characters[key]) { fail('UNKNOWN_CHARACTER', `actors[${i}].master`, `없는 캐릭터 MASTER: ${a.master}`, `사용 가능: ${Object.keys(CHAR_KEY).filter((k) => masters.characters[CHAR_KEY[k]]).join(', ')}`); continue; }
    if (version !== masters.characters[key].version) fail('UNKNOWN_CHARACTER', `actors[${i}].master`, `버전 ${version} 은 불러온 MASTER ${masters.characters[key].version} 와 다릅니다`, `${id}@${masters.characters[key].version}`);
    if (actors.has(a.id)) fail('DUPLICATE', `actors[${i}].id`, `중복 id: ${a.id}`, 'id 를 다르게');
    const human = isHumanoid(masters.characters[key]);
    actors.set(a.id, { id: a.id, char: key, human, kind: human ? 'human' : 'quad', pace: human ? clamp(masters.characters[key].size !== undefined ? Math.sqrt(legOf(masters.characters[key]) / 0.67) : legOf(masters.characters[key]) / 0.67, 0.4, 1) : masters.characters[key].pace ?? 1, size: masters.characters[key].size ?? (human ? masters.characters[key].height / (masters.characters.noob?.height ?? masters.characters[key].height) : 1), hands: human && !masters.characters[key].virtual?.includes('wrist_R'), masterId: id, master: a.master, start: placed(a.start ?? { pos: [0, 0], yaw: 0 }, `actors[${i}].start`), pos: placed({ pos: [...(a.start?.pos ?? [0, 0])], set: a.start?.set }).pos, yaw: a.start?.yaw ?? 0, free: 0, clips: [], expressions: [], gaze: [], ride: [], ...(zones ? { zone: zoneIndex(a.start?.set), state: [], warps: [], levels: {}, seat: null } : {}) });
    if (masters.characters[key].size !== undefined) actors.get(a.id).fit = bodySpan(masters.characters[key], human); // 등록한 세계관의 캐릭터: 팔 길이와 몸집으로 설 거리를 맞춘다
    if (a.condition && zones) { // 처음 상태: 첫 프레임부터 그 모습이다
      const x = actors.get(a.id), set = conditionSet(a.condition); x.fresh = x.pace; x.levels = { ...set }; x.state.push({ t: 0, set, blend: 0 }); x.pace *= 1 - 0.22 * (set.tired ?? 0);
    } else actors.get(a.id).fresh = actors.get(a.id).pace;
  }
  if (!actors.size) fail('BAD_PARAM', 'actors', '등장 캐릭터가 없습니다', 'actors 에 1명 이상');
  const props = new Map();
  for (const [i, p] of (spec.props ?? []).entries()) {
    if (!registry.props[p.asset]) { fail('UNKNOWN_ASSET', `props[${i}].asset`, `없는 소품: ${p.asset}`, `사용 가능: ${Object.keys(registry.props).join(', ')}`); continue; }
    if (props.has(p.id)) { fail('DUPLICATE', `props[${i}].id`, `중복 소품 id: ${p.id}`, 'id 를 다르게'); continue; }
    if (p.heldBy && !actors.has(p.heldBy.actor)) { fail('UNKNOWN_ACTOR', `props[${i}].heldBy`, `없는 캐릭터: ${p.heldBy.actor}`, 'actors 의 id'); continue; }
    props.set(p.id, { id: p.id, asset: p.asset, info: registry.props[p.asset], pos: (p.pos ? placed(p, `props[${i}]`).pos : null) ?? [0, -20, 0], rotation: p.rotation ?? [0, 0, 0], track: [], holder: null, gone: false, ...(p.paint ? { paint: p.paint } : {}) });
    const made = props.get(p.id), fold = made.info.hidden;
    if (fold) made.track.push({ t: 0, ...(['eyes', 'forehead'].includes(p.heldBy?.at) ? { hide: made.info.nodes.filter((n) => !fold.includes(n)) } : { hide: fold }) }); // 안대: 처음에는 접힌 모습(쓰고 시작하면 쓴 모습)
    if (made.info.fill !== undefined && p.level !== undefined) { made.level = clamp(Number(p.level) || 0, 0, 1); made.track.push({ t: 0, level: [made.level, made.level] }); }
  }
  // 배경에 놓인 가구도 이름으로 쓴다(앉기·열기·옮기기). 움직인 것만 장면에 적힌다
  if (zones) for (const pl of bg.placements) if (!props.has(pl.id)) props.set(pl.id, { id: pl.id, asset: pl.asset, info: registry.props[pl.asset], pos: [...pl.pos], rotation: [0, pl.yaw ?? 0, 0], track: [], holder: null, gone: false, scenery: true });
  const bulky = (p) => p.scenery || (p.info.size[1] > 0.3 && Math.max(p.info.size[0], p.info.size[2]) > 0.45); // 길을 막는 물건
  const zoneOf = (a) => zones[a.zone];
  const blocksFor = () => floorBlocks(solidBoxes([...props.values()].filter((p) => bulky(p) && !p.holder && !p.gone).map((p) => ({ id: p.id, asset: p.asset, pos: p.pos, yaw: p.rotation[1] })), registry));
  const slim = (a) => (a.human ? 0.27 * a.size : isRobot(a.char) ? 0.33 : 0.3 * a.size); // 가구 사이를 지날 때의 반지름
  const zoneOfPoint = (p) => zones[clamp(Math.round(p[0] / 80), 0, zones.length - 1)];
  /** 바닥에 놓인 소품의 중심 [x, z] (구른 공은 원점과 다르다) */
  const at2 = (p) => p.center ?? [p.pos[0], p.pos[2]];
  const motions = createMotions(registry.motions);
  const actorOf = (id, field) => {
    if (!actors.has(id)) throw new Invalid('UNKNOWN_ACTOR', field, `없는 캐릭터: ${id}`, `사용 가능: ${[...actors.keys()].join(', ')}`);
    return actors.get(id);
  };
  const propOf = (id, field = 'prop') => {
    if (!props.has(id)) throw new Invalid('UNKNOWN_ASSET', field, `장면에 없는 소품: ${id}`, `props 에 선언: ${[...props.keys()].join(', ') || '(없음)'}`);
    const p = props.get(id);
    if (p.gone) throw new Invalid('PROP_GONE', field, `${id} 는 이미 사라졌습니다(먹음)`, '다른 소품을 쓰거나 순서를 바꿉니다');
    return p;
  };
  /** 바닥에 놓여 있는 소품 */
  const loose = () => [...props.values()].filter((p) => !p.holder && !p.gone && p.pos[1] < 0.6 && p.pos[1] > -1 && !(zones && (bulky(p) || p.info.size[1] < 0.02))).map((p) => ({ pos: at2(p), r: RADIUS[p.asset] ?? p.info.size[0] / 2 }));
  const inArea = (to, field) => {
    if (!Array.isArray(to) || to.length !== 2 || !to.every(Number.isFinite)) throw new Invalid('BAD_PARAM', field, 'to 는 [x, z] 두 수', '"to": [1.0, 0.3]');
    if (zones) {
      const z = zoneOfPoint(to), ok = isOpen(z, blocksFor(), to, 0.12);
      if (!ok) throw new Invalid('OUT_OF_AREA', field, `설 수 없는 자리: [${r3(to[0] - z.dx)}, ${r3(to[1])}] (${z.id})`, `이동 영역 ${JSON.stringify([z.walk, ...z.areas.map((x) => x.rect)].map((q) => [r3(q[0] - z.dx), r3(q[1] - z.dx), q[2], q[3]]))}, 가구와 겹치지 않게. 가까운 자리 ${JSON.stringify(nearestOpen(z, blocksFor(), to, 0.2).map((v, k) => r3(v - (k ? 0 : z.dx))))}`);
    } else if (bg) {
      const [x0, x1, z0, z1] = bg.walk;
      if (to[0] < x0 || to[0] > x1 || to[1] < z0 || to[1] > z1) throw new Invalid('OUT_OF_AREA', field, `이동 영역 밖: [${to}]`, `x ${x0}~${x1}, z ${z0}~${z1}`);
    }
    return to;
  };
  const clampArea = (p) => (zones ? nearestOpen(zoneOfPoint(p), blocksFor(), p, 0.24) : bg ? [clamp(p[0], bg.walk[0], bg.walk[1]), clamp(p[1], bg.walk[2], bg.walk[3])] : p);

  for (const [i, c] of (spec.camera?.shots ?? []).entries()) {
    if (!PRESETS[c.preset]) fail('BAD_PARAM', `camera.shots[${i}].preset`, `없는 카메라: ${c.preset}`, `사용 가능: ${Object.keys(PRESETS).join(', ')}`);
    if (!(c.t1 > c.t0)) fail('BAD_PARAM', `camera.shots[${i}].t1`, 't1 은 t0 보다 커야 합니다', 't0 < t1');
    for (const k of c.subjects ?? []) if (!actors.has(k) && !props.has(k)) fail('UNKNOWN_ACTOR', `camera.shots[${i}].subjects`, `없는 대상: ${k}`, '등장 캐릭터 또는 소품 id');
  }

  const act = isActed(world); // 연기 단계
  // ── 2) 엔진 장면 조립 ─────────────────────────────────────────────
  const hold = (prop, actor, at, t, blend = 0.18) => {
    const ev = { t0: r3(t), t1: 1e4, attach: { actor: actor.id, at }, tilt: CARRY_TILT[prop.asset] ?? [0, 0, 0], blend, ...(ROUND.has(prop.asset) ? { keepSpin: true } : {}) };
    prop.track.push(ev);
    prop.holder = { actor: actor.id, at, ev };
    prop.center = null;
  };
  const release = (prop, t) => { if (prop.holder) prop.holder.ev.t1 = r3(t); prop.holder = null; };
  for (const [i, p] of (spec.props ?? []).entries()) {
    if (!p.heldBy || !props.has(p.id) || !actors.has(p.heldBy.actor)) continue;
    const a = actors.get(p.heldBy.actor), other = [...actors.values()].find((o) => o !== a);
    if (act) a.holds = true;
    const throwsIt = (spec.timeline ?? []).some((s) => s.do === 'throw' && s.actor === a.id && s.prop === p.id);
    // 던지지 않을 공은 두 손으로 든다(한 손으로 들면 손이 공 한가운데에 묻힌다)
    const round = ROUND.has(props.get(p.id).asset) && !throwsIt;
    const at = p.heldBy.at ?? (!a.human ? 'mouth' : round ? 'both' : !throwsIt && other && other.start.pos[0] > a.start.pos[0] ? 'hand_L' : 'hand_R');
    if (at !== 'mouth' && !a.hands) fail('NO_HANDS', `props[${i}].heldBy.at`, `${a.id} 는 손이 없습니다`, 'at: "mouth"');
    else hold(props.get(p.id), a, at, 0, 0);
  }

  // 소품의 처음 자리. 뒤 사건이 옮긴 자리는 track 이 나타낸다
  const origin = new Map([...props.values()].map((p) => [p.id, { pos: [...p.pos], yaw: p.rotation[1] }])), effects = [], time = [];
  const environment = spec.environment ?? (bg
    ? { background: bg.sky, ambient: bg.ambient, sun: bg.sun, ground: null, static: [] }
    : { background: '#dfe9f2', ambient: { color: '#e2e8f6', intensity: 0.72 }, sun: { color: '#fffaf3', intensity: 1.75, azimuth: 24, elevation: 50 }, ground: { color: '#d9dee6', size: 40, roughness: 0.95 }, static: [] });
  const build = (duration, camera, bodies = act) => { if (act) for (const p of props.values()) for (const ev of p.track) if (ev.physics && ROUND.has(p.asset)) { if (bodies) ev.physics.bodies = true; else delete ev.physics.bodies; } return { // 연기 장면의 공은 몸에 튕긴다
    schema: 'globloani.scene/1', ...(spec.universe ? { universe: spec.universe } : {}),
    meta: { id: spec.meta.id, title: spec.meta.title, motion: 2, fps, duration, width: spec.meta.width ?? 720, height: spec.meta.height ?? 1280 },
    background: spec.background ?? null, environment, ...(world ? { world, ...(effects.length ? { effects } : {}), } : {}),
    camera: { shots: camera },
    actors: [...actors.values()].map((a) => ({ id: a.id, master: a.master, start: a.start, clips: a.clips, expressions: a.expressions, gaze: a.gaze, ...(a.ride.length ? { ride: a.ride } : {}), ...(a.state?.length ? { state: a.state } : {}), ...(a.warps?.length ? { warps: a.warps } : {}) })),
    props: [...props.values()].filter((p) => !p.scenery || p.track.length).map((p) => (zones ? { id: p.id, asset: p.asset, pos: origin.get(p.id).pos, yaw: origin.get(p.id).yaw, track: p.track, ...(p.paint ? { paint: p.paint } : {}) } : { id: p.id, asset: p.asset, pos: p.pos, rotation: p.rotation, track: p.track })),
  }; };
  /** 지금까지의 장면을 엔진으로 계산해 그 시각의 상태를 읽는다(접촉 위치·공이 멈추는 곳) */
  const probes = (times) => { const end = Math.max(...times) + 0.5, ev = createEvaluator(build(end, [{ t0: 0, t1: end, preset: 'follow', subjects: [[...actors.keys()][0]] }]), masters, registry, { refine: false }); return times.map((t) => ev.frame(Math.round(t * fps))); };
  const probe = (t) => createEvaluator(build(t + 0.5, [{ t0: 0, t1: t + 0.5, preset: 'follow', subjects: [[...actors.keys()][0]] }]), masters, registry, { refine: false }).frame(Math.round(t * fps));

  // ── 공통 조각 ────────────────────────────────────────────────────
  const clip = (a, action, t0, t1, extra = {}) => a.clips.push({ ...(action ? { action } : {}), t0: r3(t0), t1: r3(t1), ...extra });
  /** 몸 돌리기: 프레임당 7° 씩 나누어 돌린다(손에 든 소품이 한 프레임에 튀지 않게) */
  const filmed = isFilm(world);
  const face = (a, yaw, t) => {
    if (filmed && a.turning && a.turning.end > t && a.yaw === a.turning.yaw) { // 앞선 회전이 끝나기 전이면 그 자리에서 이어 돈다(두 회전이 겹치면 엉뚱한 쪽을 본다)
      const old = a.turning, left = old.steps.filter((c) => c.t0 >= r3(t) - 1e-6);
      a.clips = a.clips.filter((c) => !left.includes(c)); a.yaw = old.steps.filter((c) => !left.includes(c)).at(-1)?.face ?? old.from;
    }
    const from = a.yaw, first = a.clips.length;
    const delta = ((((yaw - a.yaw + 540) % 360) + 360) % 360) - 180, steps = Math.max(1, Math.ceil(Math.abs(delta) / (filmed ? 9 : 7)) + (act && Math.abs(delta) > 20 ? 4 : 0));
    const part = (i) => (act ? (i / steps) ** 2 * (3 - (2 * i) / steps) : i / steps); // 연기 장면은 천천히 시작해 천천히 멈춘다
    for (let i = 1; i <= steps; i++) clip(a, null, t + (i - 1) / fps, i === steps ? t + (i - 1) / fps + 0.6 : t + i / fps, { face: r3(a.yaw + delta * part(i)) });
    a.yaw = yaw;
    if (filmed) a.turning = { steps: a.clips.slice(first), from, yaw, end: t + (steps - 1) / fps };
  };
  // cheat: 상대를 보되 카메라(+z) 쪽으로 몸을 조금 튼다(얼굴이 보이게 하는 연출)
  const cheat = (yaw, deg) => { const y = ((yaw + 540) % 360) - 180; return Math.abs(y) <= deg ? 0 : y - Math.sign(y) * deg; };
  const CHEAT = { human: 22, quad: 30 };
  const faceTo = (a, point, t, deg = 0) => { if (len(sub(point, a.pos)) > 0.05) face(a, cheat(yawOf(sub(point, a.pos)), deg), t); };
  const express = (a, name, t) => a.expressions.push({ t: r3(t), name });
  const gaze = (a, at, t0, t1, turn) => a.gaze.push({ t0: r3(t0), t1: r3(t1), at, ...(turn === undefined ? {} : { turn }) });
  const mark = (type, t, extra) => events.push({ type, t: r3(t), ...extra });
  const catalog = (a, action) => CATALOG[a.masterId].find((r) => r.id === action) ?? (act ? actRows(a.masterId).find((r) => r.id === action) : undefined);

  /** 걷기·달리기: 도착 시각을 돌려준다. 뉴비는 관성 지연을 보정(sync)한다 */
  function move(a, to, t, gait = 'walk', speed, companion, { via = [], extra = {}, direct = false, through, zone } = {}) {
    const d = len(sub(to, a.pos));
    if (d < 0.06 && !via.length) return t;
    const v = speed ?? speedOf(a, gait);
    const way = direct ? [to] : via.length ? [...via, to] : zones ? around(a, to, companion, through, zone) : detour(a, to, companion);
    const steps = gait !== 'drive' && a.human; // 걸음은 앞당겨 출발해 제때 도착하고(sync), 로봇 주행은 천천히 붙고 미끄러져 선다
    if (steps) t = Math.max(t, 2 / (gait === 'run' ? 5 : 6.5)); // 앞당겨 출발할 여유(sync)
    let from = a.pos, end = t;
    for (const [i, point] of way.entries()) {
      const t0 = end + (i && !a.human && !via.length ? 0.05 : 0);
      end = t0 + Math.max(0.5, len(sub(point, from)) / v);
      // sync: 모든 구간을 같은 만큼 앞당기므로 꺾이는 점에서 끊기지 않고 마지막 도착 시각이 맞는다
      clip(a, gait, t0, end, { to: [r3(point[0]), r3(point[1])], ...(steps ? { ease: 'linear', sync: true } : gait === 'drive' || via.length ? { ease: 'linear' } : {}), ...extra });
      a.yaw = extra.face ?? yawOf(sub(point, from));
      from = point;
    }
    a.path = { from: a.pos, to, t0: t, t1: end };
    a.pos = [...to];
    return end + (a.human ? 0.45 : 0.15); // 멈춰 서는 시간
  }
  /** 가구·사람·바닥 물건을 피해 가는 길(scene.world) */
  function around(a, to, companion, through, zone = zoneOf(a)) {
    const crowd = [...[...actors.values()].filter((o) => o !== a && o !== companion && !o.onto && o.zone === a.zone).map((o) => ({ pos: o.pos, r: 0.27 })), ...[...props.values()].filter((p) => !p.holder && !p.gone && !bulky(p) && p.id !== through && p.pos[1] < 0.6 && p.pos[1] > -1).map((p) => ({ pos: at2(p), r: Math.max(p.info.size[0], p.info.size[2]) / 2 }))];
    const wide = crowd.map((o) => (o.r === 0.27 ? { ...o, r: 0.4 } : o)); // 되도록 흔드는 팔이 닿지 않게 돌아간다
    for (const [r, circles] of [...(isFilm(world) ? [0.62, 0.5].map((k) => [slim(a), crowd.map((o) => (o.r === 0.27 ? { ...o, r: k } : o))]) : []), [slim(a), wide], [slim(a), crowd], [slim(a) * 0.8, crowd], [slim(a) * 0.8, []]]) { const way = pathTo(zone, blocksFor(), a.pos, to, r, circles); if (way) return way; }
    throw new Invalid('PATH_BLOCKED', 'to', `${a.id} 가 [${to.map((v, k) => r3(v - (k ? 0 : zoneOf(a).dx)))}] 까지 갈 길이 없습니다(가구에 막힘)`, '가구를 옮기거나(shove·pull) 다른 자리를 고릅니다');
  }
  const canReach = (a, to, zone = zoneOf(a)) => len(sub(to, a.pos)) < 0.1 || Boolean(pathTo(zone, blocksFor(), a.pos, to, slim(a) * 0.8));
  /** 곧은 길에 다른 캐릭터나 바닥의 소품이 있으면 옆으로 돌아가는 점을 하나 넣는다 */
  function detour(a, to, companion) {
    const d = sub(to, a.pos), length = len(d), dir = unit(d);
    const blocks = [
      ...[...actors.values()].filter((o) => o !== a && o !== companion).map((o) => ({ pos: o.pos, r: RADIUS_BODY[o.kind] })),
      ...loose(),
    ];
    for (const o of blocks) {
      const u = (sub(o.pos, a.pos)[0] * dir[0] + sub(o.pos, a.pos)[1] * dir[1]);
      const clear = RADIUS_BODY[a.kind] + o.r;
      if (u < 0.15 || u > length - 0.15 || len(sub(o.pos, to)) < clear) continue; // 목적지 곁의 대상은 다가가는 상대다
      const near = add(a.pos, dir, u), off = sub(near, o.pos);
      if (len(off) >= clear) continue;
      let side = len(off) > 0.02 ? unit(off) : [-dir[1], dir[0]];
      let point = clampArea(add(o.pos, side, clear + 0.12));
      if (len(sub(point, o.pos)) < clear) point = clampArea(add(o.pos, side, -(clear + 0.12)));
      return [point, to];
    }
    return [to];
  }
  /** 상대에게서 distance 만큼 떨어진 곳까지 가서 서로 마주 본다 */
  /** 닿는 동작에서 설 거리 d(기준 캐릭터의 값) → 두 캐릭터의 실제 팔 길이와 몸집에 맞춘 거리. 기존 캐릭터는 d 그대로다 */
  const within = (a, b, d, way = 'front') => {
    if (!a.fit && !b.fit) return d;
    const [hand, other] = a.hands ? [a, b] : b.hands ? [b, a] : [null, null], arm = (x) => x.fit?.arm || REF.arm * x.size, out = (x) => x.fit?.[way] ?? REF[way][x.kind];
    if (!hand) return d * (out(a) + out(b)) / (REF[way][a.kind] + REF[way][b.kind]);
    return other.hands ? d * (arm(a) + arm(b)) / (2 * REF.arm) : Math.max(d * (arm(hand) + out(other)) / (REF.arm + REF[way][other.kind]), (hand.fit?.face ?? 0.25) + out(other) + 0.16); // 머리가 큰 캐릭터끼리 얼굴이 겹치지 않는다
  };
  function meet(a, b, distance, t, { gait = 'walk', turnTarget = true, hand, near = false, turn: open = 24, speed } = {}) {
    let dir = unit(sub(a.pos, b.pos));
    // 설 자리에 바닥 소품이 있으면 상대를 중심으로 조금 돌아간 자리를 고른다
    const spots = [0, 30, -30, 60, -60, 90, -90, 120, -120, 150, -150].map((turn) => {
      const rad = (yawOf(dir) + turn) / R2D;
      return clampArea(add(b.pos, [Math.sin(rad), Math.cos(rad)], distance));
    }), clear = (q) => loose().every((o) => len(sub(q, o.pos)) >= RADIUS_BODY[a.kind] + 0.05 + o.r);
    // 벽에 막혀 상대에게 붙거나, 옆에 서 있는 다른 캐릭터와 겹치는 자리는 피한다
    const roomy = (q) => len(sub(q, b.pos)) > distance - 0.15 && [...actors.values()].every((o) => o === a || o === b || o.onto || len(sub(q, o.pos)) >= 0.75 * (RADIUS_BODY[a.kind] + RADIUS_BODY[o.kind]));
    // 연기 장면: 앞뒤로 서면 한 사람은 등을 보인다. 되도록 화면 옆으로 나란히 마주 서되, 지나는 길과 설 자리에 다른 캐릭터가 없는 쪽을 고른다
    const flat = (o) => /fall_face|slip_banana/.test(o.clips.findLast((k) => k.action && k.t0 < t)?.action ?? ''); // 엎어져 있으면 몸길이만큼 넓게 피한다
    const crowd = act ? [...actors.values()].filter((o) => o !== a && o !== b && !o.onto && o.zone === a.zone) : [];
    const path = (o, q) => { const d = sub(q, a.pos), k = clamp(((o.pos[0] - a.pos[0]) * d[0] + (o.pos[1] - a.pos[1]) * d[1]) / Math.max(1e-6, d[0] ** 2 + d[1] ** 2), 0, 1); return len(sub(o.pos, add(a.pos, d, k))); };
    const lying = act && b.down ? [Math.sin((b.yaw + b.down.heading) / R2D), Math.cos((b.yaw + b.down.heading) / R2D)] : null; // 누운 상대에게는 머리나 발치가 아니라 옆구리 쪽으로 다가간다
    const cost = (q, i) => i * 4 + 0.6 * Math.max(0, Math.abs(Math.abs(yawOf(sub(b.pos, q))) - 90) - 25) + crowd.reduce((n, o) => n + 160 * Math.max(0, (flat(o) ? 1.6 : 1.05) - len(sub(q, o.pos))) + 90 * Math.max(0, (flat(o) ? 1.3 : 0.75) - path(o, q)), 0) + (len(sub(q, b.pos)) < distance - 0.15 ? 60 : 0) + (lying ? 60 * Math.abs(unit(sub(q, b.pos)).reduce((s, v, k) => s + v * lying[k], 0)) : 0) + (isFilm(world) ? 15 * Math.max(0, len(sub(q, a.pos)) - Math.max(0, len(sub(a.pos, b.pos)) - distance) - 0.35) : 0); // 새 촬영 감독은 어느 쪽에서든 잡으므로, 이미 곁에 있으면 돌아 걷지 않는다
    const order = act && !near ? spots.map((q, i) => ({ q, k: cost(q, i) })).sort((x, y) => x.k - y.k).map((x) => x.q) : spots;
    const spot = order.find((q) => clear(q) && roomy(q)) ?? order.slice(0, 7).find(clear) ?? order[0];
    if (len(sub(spot, a.pos)) > 0.12) t = move(a, spot, t, a.fit && !speed && (len(sub(a.pos, b.pos)) - distance) / speedOf(a, 'walk') > 2.4 ? 'run' : len(sub(a.pos, b.pos)) - distance < 1.7 ? 'walk' : gait, speed, undefined, act && a.human && len(sub(spot, a.pos)) < 0.7 ? { direct: true, extra: { face: r3(yawOf(sub(b.pos, spot))) } } : {}); // 조금만 비켜설 때는 등을 돌리지 않고 마주 본 채 발만 옮긴다
    dir = unit(sub(a.pos, b.pos));
    // 한 손을 뻗을 때는 그 손의 어깨 앞에 상대가 오도록 선다(몸은 자연히 카메라 쪽으로 열린다)
    if (a.human) face(a, yawOf(sub(b.pos, a.pos)) + (hand ? (hand === 'R' ? open : -open) : 0), t);
    else faceTo(a, b.pos, t, CHEAT[a.kind]);
    if (turnTarget) faceTo(b, a.pos, t, CHEAT[b.kind]);
    return t + 0.35;
  }
  // maxBend: 손이 모자랄 때 허리를 더 숙이는 한도(웅크린 자세에 더해진다)
  const reachClip = (a, t0, dur, target, { hand = 'R', contact = 0.55, hold: keep = false, maxBend = 40, over } = {}) => clip(a, 'putdown', t0, t0 + dur, { hand, contact, hold: keep, maxBend, target, ...(over ? { over } : {}) });
  /** 상대가 있는 방향에 맞는 손: 몸이 뒤로 돌지 않는 쪽 */
  const reachHand = (a, b) => (yawOf(sub(b.pos, a.pos)) > 0 ? 'L' : 'R');
  /** 소품을 향한 손 목표. 공을 두 손으로 받을 때는 손 두께만큼 벌려 손이 공에 파묻히지 않게 */
  const toProp = (p, hand) => ({ prop: p.id, ...(hand === 'both' && ROUND.has(p.asset) ? { width: r3(p.info.size[0] + 0.26) } : {}) });
  // 낮은 대상에 손이 닿도록 무릎을 굽힌다(몸을 숙이는 것은 IK 가 한다)
  const crouchFor = (a, y, t0, dur) => { const k = a.fit ? a.size : 1, depth = clamp((1.25 * k - y) / (0.75 * k), 0, 0.9); if (depth > 0.1) clip(a, 'crouch', t0, t0 + dur, { depth: r3(depth) }); };
  const height = (a, at) => (a.human ? { mouth: 1.64, head: 2.0, body: 1.14, hands: 0.9 } : { mouth: 0.61, head: 0.9, body: 0.4, hands: 0.6 })[at] * a.size;

  // ── 카메라 자동 연출 ──────────────────────────────────────────────
  const range = zones ? [-60, 60] : bg?.camera?.azimuth ?? [-60, 60]; // 넓은 배경은 자동 카메라가 뒤쪽까지 따로 살핀다
  const sideAz = (p, q) => { // 두 대상을 잇는 선에 수직인 앞쪽에서, q 의 얼굴이 보이도록 p 쪽으로 살짝
    const d = sub(q, p);
    let n = [-d[1], d[0]];
    if (n[1] < 0) n = [d[1], -d[0]];
    return r3(clamp(len(n) > 1e-6 ? yawOf(n) + 3 * (Math.sign(p[0] - q[0]) || 1) : 3, Math.max(range[0], -42), Math.min(range[1], 42)));
  };
  /** 달려가는 쪽에서 비스듬히 보아 달리는 캐릭터의 얼굴이 보이게 한다 */
  const aheadAz = (from, to, deg = 28) => r3(clamp(deg * (Math.sign(to[0] - from[0]) || 1), range[0], range[1]));
  const shot = (t, preset, subjects, extra = {}) => shots.push({ t0: r3(t), preset, subjects: [...new Set(/face|hand|part/.test(preset) ? subjects : subjects.flatMap(stacked))], ...extra });
  const stacked = (id) => [id, ...[...actors.values()].filter((o) => o.onto?.id === id).flatMap((o) => stacked(o.id))]; // 위에 탄 캐릭터까지 화면에 담는다

  /** 동작 제어: 배속(speed), 강도(intensity), 전환 시간(fade), 중간 정지(hold [시각, 길이], 연기 장면). 반복(repeat)은 같은 동작을 잇는다 */
  const playback = (s) => ({ ...(act && s.hold ? { pause: s.hold } : {}), ...(s.speed !== undefined ? { rate: s.speed } : {}), ...(s.intensity !== undefined ? { intensity: s.intensity } : {}), ...(s.fade !== undefined ? { fadeIn: s.fade, fadeOut: s.fade } : {}) });
  /** 스스로 움직이는 로봇 동작(급정지·회전·반동)이 옮긴 만큼 다음 사건의 위치를 옮긴다 */
  const selfMoved = (a, c, times = 1) => {
    if (!PATHS[c.action] || !isRobot(a.char)) return;
    for (let i = 0; i < times; i++) {
      const p = PATHS[c.action](c.t1 - c.t0, c), rad = a.yaw / R2D;
      a.pos = clampArea([a.pos[0] + p.z * Math.sin(rad), a.pos[1] + p.z * Math.cos(rad)]).map(r3);
    }
  };
  const gaitOf = (a, gait) => (isRobot(a.char) && gait === 'run' ? 'drive' : gait);
  /** 걸어가 설 자리에 다른 캐릭터가 이미 서 있으면(적은 자리와 그 뒤의 움직임이 다르다) 몸이 닿지 않는 가장 가까운 자리에 선다 */
  const freeSpot = (a, to) => {
    if (!filmed || actors.size < 2) return to;
    const others = [...actors.values()].filter((o) => o !== a && !o.onto && !a.onto && o.zone === a.zone), room = (q) => Math.min(...others.map((o) => len(sub(q, o.pos)) - (a.human && o.human ? 1.05 : 0.8))), first = room(to); if (first >= 0) return to;
    const ring = [0.35, 0.6, 0.85, 1.1, 1.4].flatMap((r) => Array.from({ length: 16 }, (_, k) => add(to, [Math.sin((k * Math.PI) / 8), Math.cos((k * Math.PI) / 8)], r))).filter((q) => len(sub(q, clampArea(q))) < 1e-6 && room(q) >= 0 && len(sub(q, a.pos)) > 0.5 && (!zones || canReach(a, q)));
    const cost = (q) => len(sub(q, to)) + 0.3 * Math.abs(q[1] - to[1]); // 같은 거리면 화면 앞뒤보다 옆으로
    return ring.length ? ring.reduce((m, q) => (cost(q) < cost(m) - 1e-9 ? q : m)).map(r3) : to;
  };
  const riders = (b) => [...actors.values()].filter((o) => o.onto === b);
  /** 태우고 다니는 캐릭터까지 함께 옮긴다 */
  const carryAlong = (b) => { for (const o of riders(b)) { o.pos = b.pos; o.yaw = b.yaw; carryAlong(o); } };
  /** 쫓고 쫓기는 길: 이동 영역 안의 네모를 상대에게서 먼 모서리부터 돈다. 놓인 물건과 구경하는 캐릭터는 피한다 */
  function loop(a, b, legs) {
    const mid = clampArea([(a.pos[0] + b.pos[0]) / 2, (a.pos[1] + b.pos[1]) / 2]), [x0, x1, z0, z1] = zones ? zoneOf(a).walk : bg ? bg.walk : [mid[0] - 2.2, mid[0] + 2.2, mid[1] - 1.3, mid[1] + 1.3];
    const m = 0.4, w = Math.min((x1 - x0) / 2 - m, 2.0), h = Math.min((z1 - z0) / 2 - m, 1.1), c = [clamp(mid[0], x0 + w + m, x1 - w - m), clamp(mid[1], z0 + h + m, z1 - h - m)]; // 울타리·벽에서 m 만큼 떨어진다
    const others = [...actors.values()].filter((o) => o !== a && o !== b && o.onto !== a && o.onto !== b).map((o) => ({ pos: o.pos, r: RADIUS_BODY[o.kind] }));
    const corners = [[-w, -h], [w, -h], [w, h], [-w, h]].map((q) => {
      let p = add(c, q);
      for (const o of [...loose(), ...others]) if (len(sub(p, o.pos)) < o.r + 0.55) p = add(o.pos, unit(sub(c, o.pos)), o.r + 0.6);
      return p;
    });
    // 첫 모서리: 상대 쪽으로 되돌아가지 않으면서 가까운 곳
    const away = unit(sub(b.pos, a.pos));
    const first = corners.map((p, i) => ({ i, k: len(sub(p, b.pos)) - 2.2 * unit(sub(p, b.pos)).reduce((s, v, k) => s + v * away[k], 0) })).sort((x, y) => x.k - y.k)[0].i;
    const step = [1, 3].map((k) => ({ k, far: len(sub(corners[(first + k) % 4], a.pos)) })).sort((x, y) => y.far - x.far)[0].k;
    const route = Array.from({ length: legs + 1 }, (_, i) => corners[(first + step * i) % 4]);
    // 마지막은 화면을 가로지르며 끝난다(둘의 얼굴이 함께 보이게)
    const last = sub(route[legs - 1], route[legs - 2]);
    return Math.abs(last[0]) >= Math.abs(last[1]) ? route.slice(0, legs) : route;
  }

  /** 모션 캡처 동작: 스스로 움직인 만큼 다음 사건의 위치와 방향을 옮긴다. 이동 영역을 벗어나면 돌려보낸다 */
  function motion(s, a, t) {
    if (!a.human) throw new Invalid('UNKNOWN_ACTION', 'action', `${s.action} 은 인간형 캐릭터 전용 동작입니다(${a.id} 는 네발 동물)`, `사용 가능: ${CATALOG[a.masterId].map((r) => r.id).join(', ')}`);
    const grade = motionGrade(registry, masters.characters[a.char], a.char, s.action);
    if (grade === 'FAIL') throw new Invalid('MOTION_BLOCKED', 'action', `${s.action} 은 ${a.id} 에게 맞지 않아 쓸 수 없는 동작입니다(품질 FAIL)`, '같은 갈래의 PASS 동작을 고릅니다');
    if (grade === 'WARNING' && s.allowWarning !== true) throw new Invalid('MOTION_WARNING', 'action', `${s.action} 은 ${a.id} 에서 어색할 수 있어 자동으로 고르지 않습니다(품질 WARNING)`, 'PASS 동작을 고르거나, 사람이 보고 정한 것이면 "allowWarning": true');
    const c = registry.motions.clips[s.action], rate = s.speed ?? 1, still = act && s.hold ? 0.95 * s.hold[1] : 0, dur = r3((c.loop ? s.duration ?? Math.max(c.dur, 2) / rate : c.dur / rate));
    const master = masters.characters[a.char], fallen = !c.loop && !a.down && bg ? motions.stance(master, s.action) : null;
    const seen = ((a.yaw % 360) + 540) % 360 - 180;
    if (s.toward && act && c.mode !== 'loco' && !a.down) { // 상대에게 하는 동작: 몸통이 상대를 향하게 돌고, 카메라 쪽으로 조금만 연다
      const b = actorOf(s.toward, 'toward'), want = cheat(yawOf(sub(b.pos, a.pos)), 18), yaw = want - motions.facing(master, s.action), off = Math.abs(((yaw - a.yaw + 540) % 360) - 180);
      if (len(sub(b.pos, a.pos)) > 0.05 && off > 12) face(a, yaw, t);
      if (a.turning && a.yaw === a.turning.yaw && a.turning.end > t) t = r3(a.turning.end); // 다 돌아본 뒤에 시작한다
      if (filmed) mark('speak', t, { actor: a.id, to: b.id });
    } else if (c.mode !== 'loco' && !a.down && a.yaw !== a.start.yaw && Math.abs(seen) > 75) { face(a, Math.sign(seen) * 40, t); t += 0.35; } // 앞 사건 뒤에 등을 보이고 있으면 카메라 쪽으로 연다
    let spin = 0;
    if (fallen?.down) { // 쓰러질 자리: 누운 몸이 울타리·벽 밖으로 나가지 않는 방향을 고른다
      const p = motions.path(master, s.action, dur * rate), over = (q) => len(sub(q, clampArea(q)));
      spin = act && s.onward ? r3(((-(p.yaw + fallen.heading)) % 360 + 360) % 360) : 0; // onward: 공중에서 뒤로 도는 동작(yaw 가 줄어드는 쪽)을 되돌려 가던 쪽으로 고꾸라지게 한다
      const near = (q, u, v) => { const d = sub(v, u), k = clamp(((q[0] - u[0]) * d[0] + (q[1] - u[1]) * d[1]) / Math.max(1e-6, d[0] ** 2 + d[1] ** 2), 0, 1); return len(sub(q, add(u, d, k))); };
      const others = [...actors.values()].filter((o) => o !== a && !o.onto);
      const spill = (k) => { // 머리·발·벌린 두 팔이 이동 영역을 벗어난 정도 + 옆 사람과 부딪히는 정도
        const y = (a.yaw + k + spin) / R2D, to = [a.pos[0] + p.x * Math.cos(y) + p.z * Math.sin(y), a.pos[1] - p.x * Math.sin(y) + p.z * Math.cos(y)], h = y + (p.yaw + fallen.heading) / R2D;
        const head = [Math.sin(h), Math.cos(h)], side = [head[1], -head[0]], chest = add(to, head, 0.4 * a.size);
        const crowd = others.reduce((n, o) => n + 2 * Math.max(0, (act ? 1.05 : 0.75) - Math.min(near(o.pos, a.pos, to), near(o.pos, add(to, head, a.size), add(to, head, -0.6 * a.size)))), 0);
        return crowd + over(add(to, head, a.size)) + over(add(to, head, -0.6 * a.size)) + over(add(chest, side, 0.95 * a.size)) + over(add(chest, side, -0.95 * a.size));
      };
      const turn = [0, 20, -20, 40, -40, 60, -60, 80, -80, 120, -120, 160, -160].reduce((best, k) => (spill(k) < spill(best) - 0.02 ? k : best), 0);
      if (turn) { face(a, a.yaw + turn, t); t += 0.35; }
    }
    const last = a.clips.at(-1), far = motions.path(master, s.action, dur * rate);
    if (s.open !== undefined && a.down) { const p = motions.path(master, s.action, dur * rate), y = a.yaw + p.yaw + a.down.heading - motions.stance(master, s.action, false).heading; spin = r3(((s.open(y) - y + 540) % 360 + 360) % 360 - 180); } // 일어서면서 카메라 쪽으로 돌아선다
    if (last && !last.action && last.face !== undefined && (filmed || fallen?.down || Math.hypot(far.x, far.z) > 0.3)) t = Math.max(t, last.t0 + 0.1); // 다 돌아선 뒤에 나아간다(도는 도중이면 엉뚱한 쪽으로 간다)
    const turnBy = a.down ? r3(a.down.heading - motions.stance(master, s.action, false).heading) : 0; // 누운 방향을 잇는다
    const p = motions.path(master, s.action, dur * rate), sin = Math.sin((a.yaw + turnBy) / R2D), cos = Math.cos((a.yaw + turnBy) / R2D);
    const to = [a.pos[0] + p.x * cos + p.z * sin, a.pos[1] - p.x * sin + p.z * cos];
    if (len(sub(to, a.pos)) > 0.3 && len(sub(to, clampArea(to))) > 0.15) inArea(to, 'action'); // 제자리 동작이 가장자리를 한 뼘 넘는 것은 괜찮다
    if (a.down) lieUntil(a, t);
    const skip = act && s.skip ? r3(Math.min(s.skip, dur * 0.4)) : 0;
    clip(a, s.action, t, t + dur + still - skip, { ...playback(s), ...(skip ? { skip } : {}), ...(spin ? { spin: s.open ? { by: spin, at: r3(dur * 0.4), for: r3(dur * 0.55) } : { by: spin, at: r3(dur * 0.42 - skip), for: r3(dur * 0.2) } } : {}), ...(turnBy ? { turnBy, fadeIn: s.fade ?? 0.4 } : {}) });
    shot(t, 'follow', [a.id], { fill: 0.66 });
    a.pos = to.map(r3);
    a.yaw += p.yaw + turnBy + spin;
    const end = motions.stance(master, s.action);
    a.down = !c.loop && end.down ? { ...end, clip: a.clips.at(-1) } : null;
    return t + dur + still - skip;
  }
  /** 바닥에 쓰러진 채 끝난 동작은 다음 동작까지 그 자세를 유지한다(갑자기 벌떡 서지 않게) */
  function lieUntil(a, t) {
    Object.assign(a.down.clip, { t1: r3(t), fadeOut: 0.8 });
    a.down = null;
  }
  /** 쓰러진 캐릭터는 누운 방향에 맞춰 일어난 뒤 다음 일을 한다 */
  function rise(a, t) {
    if (!a.down) return t;
    const id = a.down.prone ? 'm_getup_face' : 'm_getup_back';
    if (registry.motions.clips[id] && motionGrade(registry, masters.characters[a.char], a.char, id) !== 'FAIL') {
      t = motion({ action: id, speed: isFilm(world) ? 2.4 : 1.7, allowWarning: true, ...(isFilm(world) ? { open: (y) => { const v = ((y % 360) + 540) % 360 - 180; return Math.abs(v) <= 60 ? v : Math.sign(v) * 35; } } : {}) }, a, t + (isFilm(world) ? 0.1 : 0.25));
      const y = ((a.yaw % 360) + 540) % 360 - 180;
      if (Math.abs(y) <= 60) return t;
      face(a, Math.sign(y) * 35, t); // 등을 보이고 일어났으면 카메라 쪽으로 돌아선다
      return t + 0.5;
    }
    lieUntil(a, t);
    clip(a, 'getup', t, t + 1.6);
    return t + 1.6;
  }

  // ── 동사 레시피 ──────────────────────────────────────────────────
  const recipe = {
    // scene.world 장면의 공통 상호작용(interact.mjs). 아래 기존 레시피와 이름이 같은 eat 은 동사 실행에서 고른다
    pursue(s, a, t) {
      const b = actorOf(s.target, 'target'), legs = clamp(Math.round(s.legs ?? 4), 2, 8), route = loop(a, b, legs), gait = [a, b].map((x) => gaitOf(x, 'run'));
      const v = Math.min(speedOf(a, gait[0]) * (gait[0] === 'drive' ? 1.45 : 1), speedOf(b, gait[1]) * (gait[1] === 'drive' ? 1.45 : 1));
      express(a, 'playful', t); express(b, 'scared', t + 0.1);
      shot(t, 'follow', [a.id, b.id], { fill: 0.74, elevation: 14 });
      const gap = Math.max(len(sub(a.pos, b.pos)), 1.2), end = route.at(-1), before = route.length > 1 ? route.at(-2) : b.pos;
      const stop = add(end, unit(sub(before, end)), s.catch ? 0.7 : 1.3), start = b.pos; // 쫓는 쪽은 같은 길을 뒤따라 앞에서 선다
      mark('pursue', t, { from: a.id, to: b.id });
      const tb = move(b, end, t, gait[1], v, a, { via: route.slice(0, -1) });
      const ta = move(a, stop, t + (gap > 1.8 ? 0 : 0.5), gait[0], v, b, { via: [start, ...route.slice(0, -1)] });
      const t1 = Math.max(ta, tb);
      faceTo(b, a.pos, t1 - 0.2, CHEAT[b.kind]);
      if (s.catch) {
        shot(t1 - 0.2, 'two_shot', [a.id, b.id], { azimuth: sideAz(a.pos, b.pos), fill: 0.85 });
        clip(b, 'recoil', t1, t1 + 1.1); express(b, 'surprise', t1); express(a, 'happy', t1 + 0.2);
        mark('caught', t1, { from: a.id, to: b.id });
        return t1 + 1.3;
      }
      express(a, 'tired', t1);
      return t1 + 0.4;
    },
    flee(s, a, t) {
      const b = actorOf(s.from, 'from'), d = s.distance ?? 2.2, dir = yawOf(sub(a.pos, b.pos));
      // 곧장 멀어지는 쪽부터, 막히면 비스듬히
      const to = [0, 25, -25, 50, -50, 75, -75, 100, -100].map((k) => { const r = (dir + k) / R2D; return clampArea(add(a.pos, [Math.sin(r), Math.cos(r)], d)); })
        .map((q) => ({ q, far: len(sub(q, b.pos)) })).sort((x, y) => y.far - x.far)[0].q;
      if (len(sub(to, a.pos)) < 0.5) throw new Invalid('PATH_BLOCKED', 'from', `${a.id} 가 도망갈 자리가 없습니다`, '이동 영역 안쪽에서 시작합니다');
      express(a, 'scared', t);
      shot(t, 'follow', [a.id], { fill: 0.78, azimuth: aheadAz(a.pos, to) });
      return move(a, to, t, gaitOf(a, 'run'), isRobot(a.char) ? 2.4 : undefined);
    },
    bump(s, a, t) {
      const b = s.target ? actorOf(s.target, 'target') : null, p = b ? null : propOf(s.prop);
      if (p?.holder) throw new Invalid('PROP_HELD', 'prop', `${p.id} 는 ${p.holder.actor} 가 갖고 있습니다`, '바닥에 놓인 소품');
      const goal = b ? b.pos : at2(p), robot = isRobot(a.char), body = robot ? 0.33 : a.human ? 0.3 : 0.42;
      const reach = body + (b ? (b.human ? 0.24 : 0.34) : RADIUS[p.asset] ?? p.info.size[2] / 2), straight = yawOf(sub(goal, a.pos));
      // 다른 캐릭터를 밀치지 않는 쪽에서 부딪친다
      const dir = [0, 35, -35, 70, -70, 110, -110].map((k) => { const r = (straight + k) / R2D; return [Math.sin(r), Math.cos(r)]; })
        .find((d) => { const q = add(goal, d, -reach); return len(sub(q, clampArea(q))) < 1e-6 && [...actors.values()].every((o) => o === a || o === b || o.onto || len(sub(q, o.pos)) >= RADIUS_BODY[a.kind] + RADIUS_BODY[o.kind] - 0.15); }) ?? unit(sub(goal, a.pos));
      const touch = add(goal, dir, -reach);
      shot(t, 'follow', [a.id, ...(b ? [b.id] : [p.id])], { fill: 0.8, azimuth: sideAz(a.pos, goal), elevation: 12 });
      if (len(sub(touch, a.pos)) > 0.1) {
        // 부딪칠 때까지 속도를 줄이지 않는다
        const speed = robot ? 2.3 : speedOf(a, 'run') * 0.8;
        const t1 = move(a, touch, t, gaitOf(a, 'run'), speed, b, { extra: robot ? { soft: 14 } : {} });
        t = t1 - (a.human ? 0.45 : 0.15);
      }
      const dur = robot ? 1.2 : 1.1;
      if (robot) { clip(a, 'crash', t, t + dur, { back: 0.35 }); selfMoved(a, a.clips.at(-1)); }
      else { const back = clampArea(add(a.pos, dir, -0.35)); clip(a, 'recoil', t, t + dur); clip(a, null, t, t + 0.4, { to: back.map(r3), face: r3(yawOf(dir)) }); a.pos = back; }
      express(a, 'flustered', t);
      if (b) {
        const to = clampArea(add(b.pos, dir, 0.45));
        if (isRobot(b.char)) clip(b, 'crash', t, t + 1.2, { back: 0 }); else clip(b, 'recoil', t, t + 1.2);
        clip(b, null, t, t + 0.4, { to: to.map(r3), face: r3(b.yaw) });
        b.pos = to;
        express(b, 'surprise', t);
      } else if (ROUND.has(p.asset)) {
        p.track.push({ t0: r3(t), t1: r3(t + 2.6), physics: { v: [r3(dir[0] * 2.1), 1.3, r3(dir[1] * 2.1)], radius: RADIUS[p.asset], friction: 2.6 } });
        const rest = probe(t + 2.6).props[p.id];
        p.pos = rest.p.map(r3);
        p.center = rest.center ? [r3(rest.center[0]), r3(rest.center[2])] : null;
      }
      mark('bump', t, { actor: a.id, ...(b ? { to: b.id } : { prop: p.id }) });
      return t + dur + 0.2;
    },
    ride(s, a, t) {
      let b = actorOf(s.target, 'target');
      if (!isRobot(b.char)) throw new Invalid('BAD_PARAM', 'target', `${b.id} 에는 올라탈 수 없습니다`, 'cleaning_robot 을 target 으로');
      const base = b;
      while (riders(b).length) [b] = riders(b); // 이미 타고 있으면 그 등 위에 겹쳐 탄다
      t = meet(a, base, 0.72, t, { gait: 'run', turnTarget: false });
      gaze(a, { actor: base.id }, t - 0.3, t + 0.3, 0.4);
      shot(t - 0.3, 'two_shot', [a.id, base.id], { azimuth: sideAz(a.pos, base.pos), fill: 0.82 });
      a.onto = b;
      a.ride.push({ t0: r3(t), t1: 1e4, on: b.id });
      clip(a, 'ride', t + 0.2, 1e4);
      a.board = { ride: a.ride.at(-1), clip: a.clips.at(-1) };
      express(a, 'playful', t + 0.3); express(base, 'surprise', t + 0.55);
      mark('ride', t + 0.55, { actor: a.id, on: b.id });
      a.pos = b.pos; a.yaw = b.yaw;
      return t + 1.0;
    },
    dismount(s, a, t) {
      if (!a.onto) throw new Invalid('BAD_PARAM', 'do', `${a.id} 는 타고 있지 않습니다`, '먼저 ride');
      if (riders(a).length) throw new Invalid('BAD_PARAM', 'do', `${a.id} 위에 ${riders(a)[0].id} 가 타고 있습니다`, '위에 탄 쪽이 먼저 내립니다');
      let base = a.onto; while (base.onto) base = base.onto;
      const spots = [90, -90, 45, -45, 180].map((k) => { const r = (base.yaw + k) / R2D; return clampArea(add(base.pos, [Math.sin(r), Math.cos(r)], 0.95)); });
      const to = spots.find((q) => len(sub(q, base.pos)) > 0.8 && [...actors.values()].every((o) => o === a || o === base || o.onto || len(sub(q, o.pos)) > 0.8)) ?? spots[0];
      clip(a, null, a.board.ride.t0 + 0.55, t, { to: to.map(r3), face: r3(base.yaw) });
      a.board.ride.t1 = a.board.clip.t1 = r3(t);
      a.onto = a.board = null;
      a.pos = to; a.yaw = base.yaw;
      face(a, clamp(((base.yaw % 360) + 540) % 360 - 180, -45, 45), t + 0.5); // 내린 뒤 카메라 쪽으로 돌아선다
      shot(t - 0.2, 'two_shot', [a.id, base.id], { azimuth: sideAz(to, base.pos), fill: 0.82 });
      mark('dismount', t + 0.55, { actor: a.id });
      return t + 0.9;
    },
    drive(s, a, t) {
      const to = inArea(s.to, 'to'), style = s.style ?? 'normal';
      if (!DRIVE_STYLES.includes(style)) throw new Invalid('BAD_PARAM', 'style', `없는 주행 방식: ${style}`, DRIVE_STYLES.join(', '));
      shot(t, 'follow', [a.id], { fill: 0.74 });
      if (style === 'reverse') {
        const yaw = yawOf(sub(a.pos, to));
        face(a, yaw, t);
        return move(a, to, t + 0.35, 'drive', s.speed ?? 1.0, null, { via: detour(a, to).slice(0, -1), extra: { face: r3(yaw) } });
      }
      if (style === 'normal') return move(a, to, t, 'drive', s.speed);
      faceTo(a, to, t);
      clip(a, 'burnout', t + 0.2, t + 0.95);
      const dir = unit(sub(to, a.pos)), slide = Math.min(0.4, len(sub(to, a.pos)) * 0.3), stop = add(to, dir, -slide);
      const t1 = move(a, stop, t + 0.9, 'drive', s.speed ?? 3.4, null, { extra: { soft: 12 } }) - 0.35;
      express(a, 'surprise', t1);
      clip(a, 'brake', t1, t1 + 1.3, { slide: r3(slide) });
      a.pos = to;
      return t1 + 1.4;
    },
    clean(s, a, t) {
      const dur = s.duration ?? 6, v = 0.85, start = t, home = a.pos;
      const lane = 0.5, w = 0.95, rows = Math.max(2, Math.ceil((dur * v) / (2 * w + lane)));
      const area = [clampArea([home[0] - w, home[1] - 0.3]), clampArea([home[0] + w, home[1] + 0.9])];
      const solid = () => [...loose(), ...[...actors.values()].filter((o) => o !== a && !o.onto).map((o) => ({ pos: o.pos, r: RADIUS_BODY[o.kind] }))];
      shot(t, 'follow', [a.id], { fill: 0.6, elevation: 16 });
      let side = 1;
      for (let i = 0; t - start < dur && i < rows * 2 + 4; i++) {
        const z = area[0][1] + ((Math.floor(i / 2) * lane) % Math.max(area[1][1] - area[0][1], lane));
        let to = clampArea([side > 0 ? area[1][0] : area[0][0], i % 2 ? Math.min(z + lane, area[1][1]) : z]);
        for (const o of solid()) if (len(sub(to, o.pos)) < o.r + 0.45) to = clampArea(add(o.pos, unit(sub(a.pos, o.pos)), o.r + 0.5)); // 목적지에 물건이 있으면 그 앞에서 돌아선다
        t = move(a, to, t, 'drive', v) - 0.3;
        if (i % 2 === 0) side = -side; else side = to[0] > home[0] ? -1 : 1;
      }
      t += 0.3;
      clip(a, 'clean', start, t);
      mark('clean', start, { actor: a.id, until: r3(t) });
      return t + 0.2;
    },
    walk(s, a, t) { shot(t, 'follow', [a.id], { fill: 0.82 }); return move(a, freeSpot(a, inArea(s.to, 'to')), t, 'walk', s.speed); },
    run(s, a, t) { shot(t, 'follow', [a.id], { fill: 0.82 }); return move(a, freeSpot(a, inArea(s.to, 'to')), t, 'run', s.speed); },
    approach(s, a, t) {
      const b = actorOf(s.target, 'target');
      shot(t, 'follow', [a.id, b.id], { azimuth: sideAz(a.pos, b.pos), fill: 0.82, elevation: 11 });
      return meet(a, b, s.distance ?? 1.15, t, { gait: s.gait ?? 'walk', turnTarget: false, ...(s.speed ? { speed: clamp(s.speed, 0.3, 4) } : {}) });
    },
    together(s, a, t) {
      const b = actorOf(s.with, 'with'), to = inArea(s.to, 'to'), gait = s.gait ?? 'walk';
      const delta = sub(to, a.pos), other = clampArea(add(b.pos, delta));
      const v = Math.min(speedOf(a, gait), speedOf(b, gait));
      shot(t, 'follow', [a.id, b.id], { fill: 0.78 });
      mark('together', t, { actors: [a.id, b.id] });
      const pace = len(sub(other, b.pos)) / Math.max(len(delta) / v, 0.5); // 같은 시간에 도착하는 속도
      return Math.max(move(a, to, t, gait, v, b), move(b, other, t, gait, pace, a));
    },
    follow(s, a, t) {
      const b = actorOf(s.target, 'target'), dur = s.duration ?? 3, gap = s.distance ?? 1.1;
      const dir = unit(sub(b.pos, a.pos));
      if (b.path && t < b.path.t1) {
        const way = sub(b.path.to, b.path.from), ahead = len(way) > 0.1 ? sub(a.pos, b.path.from).reduce((s2, v, k) => s2 + v * unit(way)[k], 0) : -1;
        if (ahead > 0) t += clamp((ahead + 0.7) / len(way), 0, 1) * (b.path.t1 - b.path.t0);
      }
      clip(a, !a.human ? 'follow' : 'walk', t, t + dur, { follow: b.id, offset: [r3(-dir[0] * gap), r3(-dir[1] * gap)], maxSpeed: speedOf(a, 'run'), lag: 0.3 });
      a.pos = clampArea(add(b.pos, dir, -gap));
      shot(t, 'follow', [a.id, b.id], { fill: 0.8 });
      return t + dur;
    },
    look(s, a, t) {
      const dur = s.duration ?? 2.2;
      let at, pos;
      if (s.target) { const b = actorOf(s.target, 'target'); at = { actor: b.id }; pos = b.pos; }
      else if (s.prop) { const p = propOf(s.prop); at = { prop: p.id }; pos = p.holder ? actors.get(p.holder.actor).pos : at2(p); }
      else if (Array.isArray(s.point)) { at = { point: s.point }; pos = [s.point[0], s.point[2]]; }
      else throw new Invalid('BAD_PARAM', 'target', 'look 에는 target, prop, point 중 하나가 필요합니다', '"target": "noob"');
      const turn = ((yawOf(sub(pos, a.pos)) - a.yaw + 540) % 360) - 180;
      if (len(sub(pos, a.pos)) > 0.05 && Math.abs(turn) > 55) faceTo(a, pos, t, CHEAT[a.kind]); // 고개만으로 안 되면 몸을 돌린다
      gaze(a, at, t, t + dur, s.target ? 0.3 : undefined);
      shot(t, 'two_shot', [a.id, ...(s.target ? [s.target] : [])], { azimuth: sideAz(a.pos, pos), fill: 0.82 });
      return t + Math.min(dur, 1.1);
    },
    action(s, a, t) {
      const row = catalog(a, s.action);
      for (const [key, lo, hi] of [['speed', 0.5, 2], ['intensity', 0.3, 1.25], ['repeat', 1, 8], ['fade', 0.08, 1]]) if (s[key] !== undefined && !(s[key] >= lo && s[key] <= hi)) throw new Invalid('BAD_PARAM', key, `${key} 는 ${lo}~${hi} 사이입니다`, `"${key}": 1`);
      if (s.hold !== undefined && !(Array.isArray(s.hold) && s.hold.length === 2 && s.hold[0] > 0 && s.hold[1] > 0 && s.hold[1] <= 1.5)) throw new Invalid('BAD_PARAM', 'hold', 'hold 는 [멈추는 시각, 길이(1.5초까지)] 입니다', '"hold": [0.6, 0.3]');
      if (s.expression !== undefined) { recipe.expression({ name: s.expression }, a, t); if (act) a.expressions.at(-1).keep = true; } // 표정과 몸동작을 함께
      if (act && a.seat && a.seat.kind !== 'fallen' && isMotion(s.action) && registry.motions?.clips?.[s.action]) { // 앉은 채 상체로만 연기한다
        const c = registry.motions.clips[s.action], dur = r3(c.loop ? s.duration ?? Math.max(c.dur, 2) : Math.min(s.duration ?? Infinity, c.dur / (s.speed ?? 1)));
        clip(a, s.action, t, t + dur, playback(s)); shot(t, 'upper_body', [a.id], { fill: 0.8 });
        return t + dur;
      }
      if (!row && isMotion(s.action) && registry.motions?.clips?.[s.action]) {
        for (let i = 0; i < Math.round(s.repeat ?? 1); i++) t = motion(s, a, t);
        return t;
      }
      if (!row) throw new Invalid('UNKNOWN_ACTION', 'action', `${a.id}(${a.masterId}) 에 없는 동작: ${s.action}`, `사용 가능: ${CATALOG[a.masterId].map((r) => r.id).join(', ')}`);
      if (row.move || row.prop || row.followNoob) throw new Invalid('BAD_PARAM', 'action', `${s.action} 은 대상이 필요한 동작입니다`, '전용 동사(walk, run, give, follow 등)를 사용');
      if (a.down) lieUntil(a, t);
      if (a.seat?.kind === 'fallen' && s.action === 'getup') { a.seat.clip.t1 = r3(t); a.seat = null; }
      if (s.toward && act) { const b = actorOf(s.toward, 'toward'), yaw = yawOf(sub(b.pos, a.pos)); if (Math.abs(((yaw - a.yaw + 540) % 360) - 180) > 40) { faceTo(a, b.pos, t, CHEAT[a.kind]); t += 0.2; } }
      const dur = s.duration ?? r3(row.dur / (s.speed ?? 1)), times = Math.round(s.repeat ?? 1);
      for (let i = 0; i < times; i++) clip(a, s.action, t + i * dur, t + (i + 1) * dur, { ...playback(s), ...(act && s.action === 'phone' ? { side: [...props.values()].find((p) => p.asset === 'phone' && p.holder?.actor === a.id)?.holder.at.slice(-1) ?? 'R' } : {}) });
      selfMoved(a, a.clips.at(-1), times);
      if (isFilm(world) && a.human && !a.down && s.action === 'fall') { a.clips.at(-1).t1 = 1e4; a.seat = { kind: 'fallen', clip: a.clips.at(-1) }; } // 바닥에 누운 채 있다가, 다음 일을 하기 전에 일어난다(한두 프레임에 벌떡 서지 않게)
      shot(t, 'follow', [a.id], { fill: 0.66 });
      return t + dur * times;
    },
    expression(s, a, t) {
      if (!EXPRESSION_LIST.some(([id]) => id === s.name)) throw new Invalid('UNKNOWN_EXPRESSION', 'name', `없는 표정: ${s.name}`, `사용 가능: ${EXPRESSION_LIST.map(([id]) => id).join(', ')}`);
      express(a, s.name, t);
      return t + (s.duration ?? 0.4);
    },
    rejoice(s, a, t) {
      const dur = s.duration ?? 1.8;
      express(a, 'happy', t);
      clip(a, !a.human ? 'joy' : 'laugh', t, t + dur);
      shot(t, 'two_shot', [...actors.keys()], { fill: 0.86, azimuth: sideAz(...[...actors.values()].slice(0, 2).map((x) => x.pos)) });
      return t + dur;
    },
    give(s, a, t) {
      const b = actorOf(s.target, 'target'), p = propOf(s.prop);
      if (p.holder?.actor !== a.id) throw new Invalid('PROP_NOT_HELD', 'prop', `${a.id} 가 ${p.id} 를 갖고 있지 않습니다`, 'props[].heldBy 를 지정하거나 앞에서 chase/take 로 얻습니다');
      const small = p.info.size[0] <= 0.25 || p.asset === 'carrot';
      if (a.hands && b.human && !b.hands && kit) { // 손이 없는 상대에게는 바로 앞에 내려놓아 준다(얼굴이 닿지 않을 만큼 떨어져서)
        const d = (b.fit?.face ?? 0.25) + 0.36 + p.info.size[2] / 2;
        t = meet(a, b, s.distance ?? Math.max(within(a, b, 1.12), d + 0.5), t);
        gaze(b, { prop: p.id }, t, t + 1.8, 0.3);
        return kit.recipe.place({ prop: p.id, to: add(b.pos, unit(sub(a.pos, b.pos)), d).map(r3) }, a, t);
      }
      const active = a.hands ? a : b; // 손이 있는 쪽이 뻗는다
      if (!active.hands) throw new Invalid('NO_HANDS', 'target', '주고받는 둘 중 한쪽은 손이 있어야 합니다', 'noob 를 상대 또는 주체로');
      const other = active === a ? b : a;
      const hand = reachHand(active, other);
      if (len(sub(a.pos, b.pos)) > 1.8) shot(t, 'follow', [a.id, b.id], { fill: 0.85, azimuth: aheadAz(a.pos, b.pos), elevation: 11 }); // 돌아오는 길
      // 내밀 손에 옮겨 든다(반대 손이면 걷는 동안 바꿔 쥔다)
      if (active === a && small && p.holder.at.startsWith('hand') && p.holder.at !== `hand_${hand}`) { release(p, t + 0.1); hold(p, a, `hand_${hand}`, t + 0.1, 0.35); }
      t = meet(a, b, s.distance ?? within(a, b, !other.human ? 1.12 : 1.0), t, { hand: active === a && small ? hand : undefined });
      const dur = 1.9, tc = t + dur * 0.55;
      shot(t - 0.2, 'two_shot', [a.id, b.id], { azimuth: sideAz(a.pos, b.pos), fill: 0.9, elevation: 12 });
      gaze(a, { actor: b.id }, t, tc + 0.8, 0.4);
      gaze(b, { actor: a.id }, t - 0.3, tc, 0.3);
      if (active === a) { // 건네는 쪽이 손을 뻗어 상대의 입(또는 손) 앞으로
        if (b.human) { // 둘 다 손이 있으면 서로의 손을 쫓지 않고 두 사람 사이의 한 점에서 만난다(키 작은 쪽 가슴 높이)
          const low = Math.min(a.size, b.size), mid = add(a.pos, sub(b.pos, a.pos), 0.5), point = [r3(mid[0]), r3(1.02 * low), r3(mid[1])];
          const wide = small ? {} : { width: r3(p.info.size[0] + 0.26) };
          reachClip(a, t, dur, { point, ...wide }, { hand: small ? hand : 'both' });
          crouchFor(a, 1.25 - Math.max(0, a.size - low) * 1.1, t, dur + 0.3);
          reachClip(b, t + 0.2, dur - 0.2, { point, ...wide }, { hand: small ? reachHand(b, a) : 'both', contact: 0.5 });
        } else {
          const r = ROUND.has(p.asset) ? RADIUS[p.asset] ?? p.info.size[1] / 2 : 0; // 둥근 것은 표면이 입에 닿게
          reachClip(a, t, dur, { actor: b.id, at: 'mouth', offset: [0, r3(-r / 2), r3(r)] }, { hand: small ? hand : 'both' });
          crouchFor(a, height(b, 'mouth'), t, dur + 0.3);
        }
      } else { // 입에 문 것을 손으로 받는다
        reachClip(b, t, dur, toProp(p, small ? 'R' : 'both'), { hand: small ? reachHand(b, a) : 'both' });
        crouchFor(b, height(a, 'mouth'), t, dur + 0.3);
      }
      release(p, tc);
      hold(p, b, b.human ? (small ? `hand_${reachHand(b, a)}` : 'both') : 'mouth', tc);
      mark('handover', tc, { from: a.id, to: b.id, prop: p.id });
      return t + dur + 0.3;
    },
    take(s, a, t) {
      const b = actorOf(s.from, 'from'), p = propOf(s.prop);
      if (p.holder?.actor !== b.id) throw new Invalid('PROP_NOT_HELD', 'prop', `${b.id} 가 ${p.id} 를 갖고 있지 않습니다`, 'from 을 소품을 가진 캐릭터로');
      const hand = reachHand(a, b);
      t = meet(a, b, s.distance ?? within(a, b, s.fail && !b.human ? 1.16 : 1.14), t, { gait: 'run', turnTarget: false, hand: a.human ? hand : undefined, near: !b.human });
      if (act && !b.human) { // 입에 문 것을 뺏으려 하면 그쪽을 돌아본다(귀가 뻗은 쪽에서 잡으면 머리와 귀가 겹친다)
        const to = yawOf(sub(a.pos, b.pos)), off = ((to - b.yaw + 540) % 360) - 180;
        if (Math.abs(off) > 40) face(b, to - Math.sign(off) * 40, t - 0.3);
      }
      const dur = 1.3, tc = t + dur * 0.5;
      shot(t - 0.2, 'two_shot', [a.id, b.id], { azimuth: sideAz(a.pos, b.pos), fill: 0.9 });
      if (s.fail) { // 붙잡고 실랑이하다 놓친다: 소품의 주인은 바뀌지 않는다
        const end = t + 1.6, grip = t + 0.55;
        if (a.human) { reachClip(a, t, 1.6, { prop: p.id }, { hand, contact: 0.34, hold: true }); crouchFor(a, height(b, b.human ? 'hands' : 'mouth'), t, 1.7); }
        else clip(a, 'grab', t, t + 1.6);
        mark('take', grip, { from: b.id, to: a.id, prop: p.id, fail: true, until: r3(end) });
        gaze(a, { prop: p.id }, t, end, 0.3); gaze(b, { actor: a.id }, t, end, 0.3);
        express(a, 'playful', t); express(b, 'surprise', grip); express(b, 'scared', grip + 0.7);
        if (act && !b.human) clip(b, 'earsDown', t - 0.1, end + 0.12); // 뺏기지 않으려고 귀를 젖히고 버틴다
        const off = act && !b.human ? 0.12 : -0.2; clip(b, 'recoil', end + off, end + off + 0.9); // 입에 문 공은 손이 떨어진 다음에 튄다
        express(a, 'flustered', end);
        return end + 0.3;
      }
      if (a.human) { reachClip(a, t, dur, { prop: p.id }, { hand, contact: 0.5 }); crouchFor(a, height(b, b.human ? 'hands' : 'mouth'), t, dur + 0.2); }
      else clip(a, 'grab', t, t + dur);
      release(p, tc);
      hold(p, a, a.human ? `hand_${hand}` : 'mouth', tc);
      mark('take', tc, { from: b.id, to: a.id, prop: p.id });
      clip(b, 'recoil', tc, tc + 1.1);
      if (act && !b.seat) { const dir = unit(sub(b.pos, a.pos)), step = clampArea(add(b.pos, dir, b.human ? 0.32 : 0.2)), back = [...actors.values()].some((o) => o !== b && !o.onto && len(sub(o.pos, step)) < 0.95) ? b.pos : step; clip(b, null, tc, tc + 0.42, { to: back.map(r3), face: r3(b.yaw) }); b.pos = back; } // 빼앗긴 쪽은 한 발 물러선다
      express(b, 'surprise', tc);
      express(b, 'angry', tc + 0.9);
      express(a, 'playful', tc);
      return tc + 1.4;
    },
    eat(s, a, t) {
      const p = propOf(s.prop);
      if (p.holder?.actor !== a.id) throw new Invalid('PROP_NOT_HELD', 'prop', `${a.id} 가 ${p.id} 를 갖고 있지 않습니다`, '먼저 give 로 건넵니다');
      const dur = 2.0;
      clip(a, 'eat', t, t + dur);
      shot(t, 'two_shot', [a.id, ...[...actors.keys()].filter((k) => k !== a.id).slice(0, 1)], { fill: 1.0, azimuth: clamp(a.yaw * 0.25, range[0], range[1]), elevation: 10 });
      express(a, 'satisfied', t + 0.2);
      p.track.push({ t0: r3(t + 0.45), t1: r3(t + 0.65), squash: { node: '*', range: [1, 0.66] } });
      p.track.push({ t0: r3(t + 0.95), t1: r3(t + 1.15), squash: { node: '*', range: [0.66, 0.34] } });
      p.track.push({ t: r3(t + 1.55), visible: false });
      release(p, t + 1.55);
      p.gone = true;
      mark('eaten', t + 1.55, { actor: a.id, prop: p.id });
      return t + dur;
    },
    pet(s, a, t) {
      const b = actorOf(s.target, 'target'), dur = s.duration ?? 2.6;
      let hand = reachHand(a, b);
      if ([...props.values()].some((p) => p.holder?.actor === a.id && p.holder.at === `hand_${hand}`)) hand = hand === 'R' ? 'L' : 'R';
      const tall = act && b.human && b.size > 0.85 * a.size; // 키가 비슷하면 머리 대신 어깨를 토닥인다
      t = meet(a, b, within(a, b, !b.human ? 0.98 : act && !tall ? 0.8 : 0.95), t, { hand });
      const way = unit(sub(b.pos, a.pos));
      reachClip(a, t, dur, act ? { actor: b.id, at: tall ? `shoulder_${hand === 'R' ? 'L' : 'R'}` : 'crown', stroke: tall ? 0.03 : 0.06, palm: { finger: [r3(way[0]), tall ? 0.1 : -0.12, r3(way[1])], normal: [0, -1, 0] } } : { actor: b.id, at: 'head', stroke: 0.09, offset: [0, 0.03, 0] }, { hand, contact: 0.3, hold: true, ...(act && b.human ? { maxBend: 14 } : {}) });
      crouchFor(a, height(b, 'head'), t, dur + 0.2);
      gaze(a, { actor: b.id }, t, t + dur, 0.4);
      shot(t - 0.2, 'two_shot', [a.id, b.id], { azimuth: sideAz(a.pos, b.pos), fill: 0.9, elevation: 12 });
      express(a, 'smile', t + 0.3);
      express(b, 'happy', t + 0.8);
      clip(b, !b.human ? (act ? 'nuzzle' : 'wag') : 'nod', t + (act && !b.human ? 0.7 : 0.9), t + dur);
      mark('pet', t + dur * 0.3, { from: a.id, to: b.id, until: r3(t + dur) });
      return t + dur + 0.3;
    },
    hug(s, a, t) {
      const b = actorOf(s.target, 'target'), dur = s.duration ?? 2.6;
      t = meet(a, b, !b.human ? within(a, b, act ? 0.92 : 1.0) : act ? 0.4 * (a.size + b.size) : zones ? 0.98 : 0.8, t, { turnTarget: false });
      // 작은 상대는 옆으로 서서 앞뒤를 두 팔로 감싼다
      const to = yawOf(sub(a.pos, b.pos)), near = Math.sin(((b.yaw - to) * Math.PI) / 180) < 0 ? -90 : 90; // 지금 보는 쪽에서 가까운 옆으로만 돈다
      face(b, !b.human ? to + (filmed ? near : 90) : to, t);
      if (b.fit && !b.human) { // 머리가 앞으로 나온 네발 캐릭터: 옆으로 돌아선 뒤 머리가 아니라 몸통 옆으로 다가선다
        const yaw = ((to + (filmed ? near : 90)) * Math.PI) / 180, aside = 0.12 * b.size, spot = sub(add(b.pos, unit(sub(a.pos, b.pos)), within(a, b, 0.92, 'side')), [Math.sin(yaw) * aside, Math.cos(yaw) * aside]);
        t = move(a, spot, t + 0.35, 'walk', undefined, undefined, { direct: true, extra: { face: r3(yawOf(sub(b.pos, spot))) } }) - 0.45;
      }
      t += 0.5;
      if (act) { // 두 손바닥이 상대의 몸에 닿고, 사람끼리는 서로 안는다
        reachClip(a, t, dur, { actor: b.id, hug: b.human ? 'over' : 'flank' }, { hand: 'both', contact: 0.35, hold: true, maxBend: b.human ? 12 : 18 });
        if (b.human) {
          reachClip(b, t + 0.3, dur - 0.3, { actor: a.id, hug: 'under' }, { hand: 'both', contact: 0.4, hold: true, maxBend: 6 });
          for (const [who, k] of [[a, 1], [b, b.size < 0.85 * a.size ? 0.3 : 1]]) clip(who, 'embrace', t + 0.1, t + dur, { over: true, power: k });
        }
      } else reachClip(a, t, dur, { actor: b.id, at: 'body', ...(!b.human ? { width: 0.62 } : {}) }, { hand: 'both', contact: 0.35, hold: true, maxBend: 18 });
      crouchFor(a, height(b, 'body'), t, dur + 0.2);
      gaze(a, { actor: b.id }, t, t + dur, 0.4);
      shot(t - 0.4, 'two_shot', [a.id, b.id], { azimuth: sideAz(a.pos, b.pos), fill: 0.9 });
      express(a, 'happy', t + 0.6);
      express(b, 'satisfied', t + 0.8);
      mark('hug', t + dur * 0.35, { from: a.id, to: b.id, until: r3(t + dur) });
      return t + dur + 0.3;
    },
    push(s, a, t) {
      const b = actorOf(s.target, 'target'), dist = s.distance ?? 0.6;
      t = meet(a, b, within(a, b, !b.human || filmed ? 1.02 : 0.9), t, { turnTarget: act && b.human && !b.seat }); // 연기 장면: 미는 상대를 마주 보아 두 손이 가슴에 닿는다
      const dur = 1.2, tc = t + dur * 0.5;
      reachClip(a, t, dur, act ? { actor: b.id, hug: 'push' } : { actor: b.id, at: 'body', width: 0.4 }, { hand: 'both', contact: 0.5, maxBend: 18 });
      crouchFor(a, height(b, 'body'), t, dur + 0.2);
      shot(t - 0.2, 'two_shot', [a.id, b.id], { azimuth: sideAz(a.pos, b.pos), fill: 0.82 });
      const dir = unit(sub(b.pos, a.pos)), to = clampArea(add(b.pos, dir, dist));
      clip(b, 'recoil', tc, tc + 1.2);
      clip(b, null, tc, tc + 0.4, { to: [r3(to[0]), r3(to[1])], face: r3(yawOf([-dir[0], -dir[1]])) });
      b.pos = to;
      express(b, 'surprise', tc);
      mark('push', tc, { from: a.id, to: b.id });
      if (s.fall && act && kit && b.human && !b.seat) { // 버티지 못하고 뒤로 넘어간다: 휘청 → 엉덩방아 → 눕는다
        b.clips = b.clips.filter((k) => !(k.action === 'recoil' && k.t0 === r3(tc)));
        clip(b, 'fall', tc + 0.08, 1e4, {}); b.seat = { kind: 'fallen', clip: b.clips.at(-1) };
        const hit = tc + 0.62; effects.push({ t: r3(hit), kind: 'dust', actor: b.id, at: 'body', floor: true, power: 1.1, n: 14 }, { t: r3(hit + 0.1), kind: 'star', actor: b.id, at: 'head', power: 0.9 });
        express(b, 'flustered', hit + 0.5); mark('fall', hit, { actor: b.id, by: a.id });
        return tc + 1.9;
      }
      express(b, 'sulky', tc + 1.1);
      return tc + 1.5;
    },
    drop(s, a, t) {
      const p = propOf(s.prop);
      if (p.holder?.actor !== a.id) throw new Invalid('PROP_NOT_HELD', 'prop', `${a.id} 가 ${p.id} 를 갖고 있지 않습니다`, '소품을 가진 캐릭터가 떨어뜨립니다');
      // 연기 장면에서 네발 캐릭터는 상대를 마주 보고 놓치므로, 다른 캐릭터에게서 먼 옆쪽으로 굴린다
      const room = (turn) => { const r = (a.yaw + turn) / R2D, q = add(a.pos, [Math.sin(r), Math.cos(r)], 1.3); return Math.min(1.8, ...[...actors.values()].filter((o) => o !== a && o.zone === a.zone).map((o) => len(sub(q, o.pos)))) - Math.abs(turn) / 400; };
      const aim = act && !a.human ? [0, 45, -45, 80, -80].reduce((m, x) => (room(x) > room(m) + 0.05 ? x : m), 0) : 0, f = [Math.sin((a.yaw + aim) / R2D), Math.cos((a.yaw + aim) / R2D)];
      t = Math.max(t, 0.8); // 장면 첫 순간에는 아직 손 자세가 잡히지 않는다
      release(p, t);
      // 놓는 손에서 바로 벗어나게 앞으로 살짝 튕겨 낸다. 다른 캐릭터까지 굴러가 부딪치면 약하게 떨어뜨린다
      const radius = RADIUS[p.asset] ?? p.info.size[1] / 2;
      const fall = (speed) => ({ t0: r3(t), t1: r3(t + 2.4), physics: { v: [r3(f[0] * speed), 0.5, r3(f[1] * speed)], radius, friction: 2.6 } });
      const speed = [1.1, 0.85, 0.65].find((v) => {
        p.track.push(fall(v));
        const clear = !hitsActor(p, a, t, t + 2.4);
        p.track.pop();
        return clear;
      });
      if (speed === undefined) throw new Invalid('PATH_BLOCKED', 'actor', '떨어뜨린 물건이 다른 캐릭터에 부딪칩니다', '서 있는 자리나 방향을 바꿉니다');
      if (kit && !ROUND.has(p.asset)) kit.fly(p, [f[0] * 0.8, 0.5, f[1] * 0.8], t); else p.track.push(fall(speed));
      shot(t - 0.2, 'follow', [a.id, p.id], { fill: 0.7 });
      express(a, 'surprise', t + 0.3);
      gaze(a, { prop: p.id }, t, t + 1.8);
      const rest = probe(t + 2.4).props[p.id];
      p.pos = rest.p.map(r3);
      p.center = rest.center ? [r3(rest.center[0]), r3(rest.center[2])] : null;
      mark('drop', t, { actor: a.id, prop: p.id });
      return t + 1.6;
    },
    throw(s, a, t) {
      if (!a.hands) throw new Invalid('NO_HANDS', 'actor', `${a.id} 는 던질 손이 없습니다`, 'drop 을 쓰거나 noob 가 던집니다');
      const p = propOf(s.prop);
      if (p.holder?.actor !== a.id || p.holder.at === 'mouth') throw new Invalid('PROP_NOT_HELD', 'prop', `${a.id} 의 손에 ${p.id} 가 없습니다`, 'props[].heldBy 또는 앞에서 take/give');
      const to = inArea(s.to, 'to');
      faceTo(a, to, t);
      const start = t + 0.5, dur = 1.5, rel = 0.62, tr = start + dur * rel;
      if (p.holder.at !== 'hand_R') { release(p, t + 0.15); hold(p, a, 'hand_R', t + 0.15, 0.3); }
      clip(a, 'throw', start, start + dur, { release: rel });
      release(p, tr);
      const radius = RADIUS[p.asset] ?? p.info.size[1] / 2;
      const flightEvent = (time, friction = 2.6) => ({ t0: r3(tr), t1: r3(tr + 3.5), physics: { to: [r3(to[0]), r3(to[1])], time, restitution: 0.55, friction, radius } });
      // 따라 나가는 팔보다 공이 빨라야 팔이 공을 통과하지 않는다(기본 0.5초). 다른 캐릭터를 스치면 높이를 바꿔 본다
      const choices = s.time ? [s.time] : [0.5, 0.42, 0.62, 0.75];
      let flight = choices.find((time) => {
        p.track.push(flightEvent(time));
        const clear = !hitsActor(p, a, tr, tr + 0.9);
        p.track.pop();
        return clear;
      });
      if (flight === undefined) throw new Invalid('PATH_BLOCKED', 'to', `던지는 길에 다른 캐릭터가 있습니다: [${to}]`, '던지는 곳(to)이나 서 있는 자리를 바꿉니다');
      p.track.push(flightEvent(flight));
      if (act) for (const [time, friction] of [[flight, 2.6], [flight, 4], [0.75, 4], [0.9, 5], [0.9, 8]]) { // 굴러서 갈 수 없는 곳으로 나가면 높이 띄우거나 덜 구르게 한다
        p.track[p.track.length - 1] = flightEvent(time, friction);
        const c = probe(tr + 3.5).props[p.id].center;
        try { inArea([c[0], c[2]], 'to'); break; } catch (e) { if (!(e instanceof Invalid)) throw e; }
      }
      shot(t, 'follow', [a.id, ...[...actors.keys()].filter((k) => k !== a.id)], { fill: 0.82, azimuth: sideAz(a.pos, to) });
      shot(tr - 0.15, 'follow', [a.id, p.id], { fill: 0.9, azimuth: sideAz(a.pos, to), elevation: 12 });
      gaze(a, { prop: p.id }, tr, tr + 2.5);
      for (const other of actors.values()) if (other !== a) gaze(other, { prop: p.id }, tr - 0.4, tr + 1.4);
      const rest = probe(tr + 3.5).props[p.id];
      p.pos = rest.p.map(r3);
      p.center = rest.center ? [r3(rest.center[0]), r3(rest.center[2])] : null;
      inArea(at2(p), 'to'); // 굴러가서 이동 영역을 벗어나면 실패로 돌려준다(쫓아갈 수 없음)
      mark('throw', tr, { actor: a.id, prop: p.id, rest: at2(p) });
      return tr + 0.9;
    },
    chase(s, a, t) {
      const p = propOf(s.prop);
      if (p.holder) throw new Invalid('PROP_HELD', 'prop', `${p.id} 는 ${p.holder.actor} 가 갖고 있습니다`, 'take 를 사용');
      const ball = at2(p), straight = yawOf(sub(ball, a.pos));
      // 입(손)이 닿는 거리는 그 자세를 엔진으로 계산해 얻는다
      const reach = !a.human ? grabReach(a, p) : 0.75;
      // 다른 캐릭터와 겹치지 않는 방향에서 다가간다(곧은 방향부터 차례로)
      const spots = [0, 40, -40, 80, -80, 120, -120, 160].map((turn) => {
        const rad = (straight + turn) / R2D;
        return add(ball, [Math.sin(rad), Math.cos(rad)], -reach);
      });
      const free = (q) => len(sub(q, clampArea(q))) < 1e-6 && [...actors.values()].every((o) => o === a || len(sub(q, o.pos)) >= RADIUS_BODY[a.kind] + RADIUS_BODY[o.kind]);
      const stop = spots.find(free) ?? clampArea(spots[0]);
      shot(t, 'follow', [a.id, p.id], { fill: 0.78, azimuth: aheadAz(a.pos, ball), elevation: 12 });
      express(a, 'playful', t);
      gaze(a, { prop: p.id }, t, t + len(sub(stop, a.pos)) / speedOf(a, 'run'));
      t = move(a, stop, t, 'run');
      faceTo(a, ball, t);
      t += 0.35;
      const dur = 1.2, tc = t + dur * 0.55;
      if (!a.human) clip(a, 'grab', t, t + dur);
      else { reachClip(a, t, dur, toProp(p, 'both'), { hand: 'both' }); crouchFor(a, 0.2, t, dur + 0.3); }
      hold(p, a, !a.human ? 'mouth' : 'both', tc, 0.14);
      express(a, 'satisfied', tc);
      mark('pickup', tc, { actor: a.id, prop: p.id });
      return t + dur;
    },
    wait(s, a, t) { return t + (s.duration ?? 1); },
  };

  /** t0~t1 사이에 날아가는 공이 던진 사람이 아닌 캐릭터에 4cm 넘게 파고드는가 */
  function hitsActor(prop, thrower, t0, t1) {
    const ev = createEvaluator(build(t1 + 0.2, [{ t0: 0, t1: t1 + 0.2, preset: 'follow', subjects: [thrower.id] }], false), masters, registry, { refine: false });
    const R = RADIUS[prop.asset] ?? prop.info.size[0] / 2;
    const others = [...actors.values()].filter((o) => o !== thrower);
    for (let f = Math.round(t0 * fps); f <= Math.round(t1 * fps); f++) {
      const fr = ev.frame(f), center = fr.props[prop.id].center;
      if (!center) continue;
      for (const o of others) {
        const master = ev.chars[o.id].master;
        for (const part of master.parts) {
          const lo = [0, 1, 2].map((i) => Math.min(...part.points.map((q) => q[i]))), hi = [0, 1, 2].map((i) => Math.max(...part.points.map((q) => q[i])));
          const v = new Vector3(...center).applyMatrix4(fr.actors[o.id].world[part.joint].clone().invert());
          if (v.distanceTo(new Vector3(...[0, 1, 2].map((k) => Math.min(hi[k], Math.max(lo[k], v.getComponent(k)))))) < R - 0.04) return true;
        }
      }
    }
    return false;
  }

  const reachCache = new Map();
  /** 입으로 물 때의 거리: grab 자세를 실제로 계산해, 물건(구로 근사)이 몸에 2.5cm 넘게 파고들지 않는 가장 가까운 거리 */
  function grabReach(a, prop) {
    const R = RADIUS[prop.asset] ?? prop.info.size[0] / 2, key = `${a.char}:${prop.asset}`;
    if (!reachCache.has(key)) {
      const one = { schema: 'globloani.scene/1', meta: { id: 'probe', motion: 2, fps, duration: 1.3, width: 100, height: 100 }, background: null, environment, camera: { shots: [{ t0: 0, t1: 1.3, preset: 'follow', subjects: ['g'] }] },
        actors: [{ id: 'g', master: a.master, start: { pos: [0, 0], yaw: 0 }, clips: [{ action: 'grab', t0: 0, t1: 1.2 }] }] };
      const ev = createEvaluator(one, masters, registry, { refine: false }), master = ev.chars.g.master;
      const boxes = master.parts.map((x) => ({ joint: x.joint, lo: [0, 1, 2].map((i) => Math.min(...x.points.map((q) => q[i]))), hi: [0, 1, 2].map((i) => Math.max(...x.points.map((q) => q[i]))) }));
      const poses = Array.from({ length: Math.round(1.2 * 0.57 * fps) + 1 }, (_, f) => ev.frame(f).actors.g);
      const overlap = (d) => Math.max(...poses.flatMap((st) => boxes.map((b) => {
        const v = new Vector3(0, prop.info.size[1] / 2, d).applyMatrix4(st.world[b.joint].clone().invert());
        const near = [0, 1, 2].map((k) => Math.min(b.hi[k], Math.max(b.lo[k], v.getComponent(k))));
        return R - v.distanceTo(new Vector3(...near));
      })));
      let d = R + 0.2;
      while (d < R + 0.7 && overlap(d) > 0.025) d += 0.01;
      reachCache.set(key, d);
    }
    return reachCache.get(key);
  }

  // 가구·소품 상호작용(scene.world)
  const kit = zones && !errors.length ? interactions({ film: isFilm(spec.world), spec, bg, actors, props, fps, r3, Invalid, actorOf, propOf, clampArea, inArea, move, face, clip, express, gaze, mark, shot, hold, release, reachClip, crouchFor, meet, within, probe, motion, at2, zoneOf, blocksFor, effects, time, sideAz, canReach, ROUND, RADIUS, CHEAT }) : null;
  const freeHand = (a, side) => ([...props.values()].some((p) => p.holder?.actor === a.id && p.holder.at === `hand_${side}`) ? (side === 'R' ? 'L' : 'R') : side);
  const acted = act && kit ? actingVerbs({ raise: (a, t) => (a.down ? rise(a, t) : a.seat ? kit.getUp(a, t) : t), clip, express, gaze, mark, shot, meet, within, face, faceTo, move, reachClip, crouchFor, r3, sideAz, reachHand, freeHand, actorOf, propOf, at2, Invalid, base: recipe, actors, hold, release, probe, clampArea, sub, add, unit, RADIUS, ROUND, motion, probes }) : {};
  const perform = (name) => (acted[name] ?? kit?.recipe[name] ?? recipe[name]);

  // ── 3) 시간표 실행 ────────────────────────────────────────────────
  let now = 0;
  const starts = new Map(), steps = [];
  if (!errors.length) {
    for (let [i, s] of (spec.timeline ?? []).entries()) {
      const path = `timeline[${i}]`;
      try {
        const verb = VERBS[s.do];
        if (!verb) throw new Invalid('UNKNOWN_VERB', 'do', `구현되지 않은 동사: ${s.do}`, `사용 가능: ${Object.keys(VERBS).join(', ')}`);
        if (WORLD_VERBS[s.do] && !kit) throw new Invalid('NEEDS_WORLD', 'do', `${verb.name} 는 world 를 지정한 장면에서 씁니다`, '"world": {} 를 추가(시간·날씨·계절은 생략 가능)');
        if (verb.acting && !act) throw new Invalid('NEEDS_WORLD', 'do', `${verb.name} 는 연기 단계가 켜진 장면에서 씁니다`, '"world": {"acting": "full"}');
        const extra = Object.keys(s).find((k) => !COMMON.includes(k) && !VERB_PARAMS[s.do].includes(k) && !(kit && s.do === 'eat' && ['bites', 'finish'].includes(k)));
        if (extra) throw new Invalid('UNSUPPORTED_FIELD', extra, `${s.do} 는 ${extra} 값을 지원하지 않습니다`, `사용 가능: ${VERB_PARAMS[s.do].join(', ')}`);
        const list = (Array.isArray(s.actor) ? s.actor : [s.actor]).map((id) => actorOf(id, 'actor'));
        for (const a of list) if (a.onto && !ON_BOARD.has(s.do)) throw new Invalid('RIDING', 'do', `${a.id} 는 타고 있어 ${verb.name} 를 할 수 없습니다`, `먼저 dismount, 타고 있을 때는 ${[...ON_BOARD].join(', ')}`);
        for (const a of list) if ((verb.who === 'robot' || verb.who === 'quad') && !canDo(verb.who, { human: a.human, robot: isRobot(a.char) })) throw new Invalid('NOT_FOR_CHARACTER', 'do', `${verb.name} 는 ${verb.who === 'robot' ? '청소로봇' : '네발 캐릭터'} 전용입니다`, verb.who === 'robot' ? 'cleaning_robot 을 주체로' : 'gubby 를 주체로');
        for (const a of list) if (verb.who === 'hands' && !a.hands && !(a.human && NO_HAND_NEEDED.has(s.do))) throw new Invalid('NO_HANDS', 'actor', `${a.id} 는 손이 없어 ${verb.name} 를 할 수 없습니다`, 'noob 를 주체로');
        const others = [s.target, s.with, s.from].filter(Boolean).map((id) => actorOf(id, 'target'));
        if (others.some((o) => list.includes(o))) throw new Invalid('BAD_PARAM', 'target', '자기 자신을 대상으로 할 수 없습니다', '다른 캐릭터를 지정');
        const after = s.after !== undefined ? starts.get(s.after) : undefined;
        if (s.after !== undefined && !after) throw new Invalid('BAD_PARAM', 'after', `없는 이벤트 id: ${s.after}`, '앞선 이벤트의 id');
        const ready = Math.max(...[...list, ...others].map((a) => a.free));
        let t = s.at ?? (after ? after.t1 : s.parallel ? starts.get('#prev')?.t0 ?? 0 : Math.max(now, ready));
        t += s.delay ?? 0;
        if (s.at !== undefined && !s.parallel && t < Math.max(...list.map((a) => a.free)) - 1e-6) throw new Invalid('ACTOR_BUSY', 'at', `${list.map((a) => a.id)} 는 ${r3(Math.max(...list.map((a) => a.free)))}초까지 다른 동작 중입니다`, 'at 을 늦추거나 빼서 자동 배치');
        // 쓰러져 있는 캐릭터는 먼저 일어난다(표정·시선·기다리기·상태·효과와 일어나는 동작은 누운 채로)
        const lying = !['expression', 'look', 'wait', 'state', 'effect', 'freeze', 'slowmo'].includes(s.do) && !(s.do === 'action' && /^(m_getup|getup)/.test(s.action)) ? [...list, ...(act && ['approach', 'helpup'].includes(s.do) ? [] : others)].filter((a) => a.down) : []; // 넘어진 이에게 다가가는 동안에는 누워 있다
        if (lying.length) t = Math.max(...lying.map((a) => rise(a, t)));
        const t0 = t;
        let end = t;
        if (kit) { // 앉거나 누운 채로 못 하는 일은 먼저 일어난다. 좌표는 그 캐릭터가 있는 배경 기준
          for (const a of [...list, ...others]) if (a.seat && !(a.seat.kind === 'fallen' && s.do === 'action' && s.action === 'getup') && !(a.seat.kind !== 'fallen' && SEATED_OK.has(s.do) && (s.do !== 'action' || upperOnly(s.action, act))) && !(a.seat.kind === 'fallen' && (['expression', 'look', 'wait', 'state', 'effect', 'slowmo', 'freeze'].includes(s.do) || (s.do === 'drop' && s.parallel))) && !(others.includes(a) && !['give', 'hug', 'push', 'pursue', 'carry'].includes(s.do)) && !['stand', 'sit', 'lie', 'lean'].includes(s.do)) { t = kit.getUp(a, t); end = Math.max(end, t); }
          for (const k of ['prop', 'on']) if (s[k] && !props.has(s[k]) && props.has(`${zoneOf(list[0]).id}/${s[k]}`)) s = { ...s, [k]: `${zoneOf(list[0]).id}/${s[k]}` }; // 이어진 배경의 가구도 짧은 이름으로
          if (Array.isArray(s.to)) s = { ...s, to: [s.to[0] + zoneOf(list[0]).dx, s.to[1]] };
        }
        const faces = new Map([...actors.values()].map((a) => [a, a.expressions.length]));
        for (const a of list) {
          const from = a.clips.length;
          end = Math.max(end, perform(s.do)(s, a, kit ? t : t0));
          if (a.seat && a.seat.kind !== 'fallen' && ['action', 'rejoice', 'point'].includes(s.do)) for (const c of a.clips.slice(from)) if (c.action) c.over = true;
        }
        if (act && !['expression', 'action'].includes(s.do)) for (const [a, n] of faces) for (const e of a.expressions.slice(n)) { e.name = tint(a.char, e.name, (list.includes(a) ? others : list).find((o) => o !== a)?.char); e.auto = true; } // 동사에 딸린 표정은 성향과 상대에 맞춘다
        if (s.do === 'look' && s.parallel && isFilm(world)) end = Math.min(end, Math.max(t0 + 0.9, ...list.map((a) => a.free))); // 곁눈질·지켜보기는 다음 행동을 기다리게 하지 않는다
        for (const a of list) a.free = end;
        for (const a of actors.values()) if (!a.onto) carryAlong(a);
        for (const a of others) a.free = Math.max(a.free, s.do === 'look' ? a.free : end);
        const info = { t0, t1: end };
        steps[i] = { t0: r3(t0), t1: r3(end) };
        starts.set('#prev', info);
        if (s.id) starts.set(s.id, info);
        now = Math.max(now, end);
      } catch (e) {
        if (!(e instanceof Invalid)) throw e;
        fail(e.code, `${path}.${e.field}`, e.message, e.fix);
        break; // 뒤 사건은 앞 사건의 결과에 의존하므로 여기서 멈춘다
      }
    }
  }
  const wanted = spec.meta?.duration;
  if (!errors.length && wanted !== undefined && now > wanted + 1e-6) fail('DURATION_EXCEEDED', 'meta.duration', `사건이 ${r3(now)}초까지 이어집니다`, `duration 을 ${Math.ceil(now + 0.8)} 이상으로 하거나 비워 자동 계산`);
  if (errors.length) return { ok: false, errors, scene: null, events };

  // ── 4) 마무리: 길이, 카메라 컷 정리 ──────────────────────────────
  const duration = wanted ?? Math.ceil((now + 1.0) * fps) / fps;
  for (const a of actors.values()) if (a.down) lieUntil(a, duration + 1);
  for (const a of actors.values()) if (a.board) a.board.ride.t1 = a.board.clip.t1 = r3(duration + 1);
  if (zones) for (const a of actors.values()) for (const c of [...a.clips, ...a.ride]) if (c.t1 === 1e4) c.t1 = r3(duration + 1);
  for (const p of props.values()) for (const ev of p.track) if (ev.t1 === 1e4) ev.t1 = r3(duration + 1);
  if (act) {
    const ev = draft ? null : createEvaluator(build(duration, [{ t0: 0, t1: duration, preset: 'follow', subjects: [[...actors.keys()][0]] }]), masters, registry, { refine: false });
    polish({ actors, events, duration, r3, hits: draft ? [] : [...props.values()].filter((p) => p.track.some((k) => k.physics?.bodies)).flatMap((p) => ev.hits(p.id).map((h) => ({ ...h, prop: p.id }))), look: draft ? null : (t) => Object.fromEntries([...actors.keys()].map((id) => { const st = ev.actor(id, Math.min(ev.frames - 1, Math.round(t * fps))), e = st.world[ev.chars[id].master.joints[0].name].elements; return [id, { pos: [e[12], e[14]], yaw: st.yaw, speed: st.speed, lift: st.lift }]; })) });
  }
  let cuts = spec.camera?.shots;
  if (!cuts) {
    const sorted = shots.map((s) => ({ ...s, t0: Math.max(0, s.t0) })).sort((x, y) => x.t0 - y.t0);
    const merged = [];
    for (const s of sorted) {
      const last = merged.at(-1);
      // 1.3초보다 짧은 컷은 만들지 않는다: 앞 컷에 대상을 합친다
      if (last && s.cut && s.t0 > last.t0) { merged.push({ ...s }); continue; } // 다른 배경으로 넘어가는 컷은 합치지 않는다
      if (last && s.t0 - last.t0 < 1.3) { last.subjects = [...new Set([...last.subjects, ...s.subjects])]; last.fill = Math.min(last.fill ?? 0.8, s.fill ?? 0.8); if (s.preset === 'follow') last.preset = 'follow'; continue; }
      if (last && last.preset === s.preset && String(last.subjects) === String(s.subjects) && Math.abs((last.azimuth ?? 0) - (s.azimuth ?? 0)) < 12) continue;
      merged.push({ ...s });
    }
    if (!merged.length) merged.push({ t0: 0, preset: 'follow', subjects: [...actors.keys()] });
    merged[0].t0 = 0;
    cuts = merged.map((s, i) => ({ ...s, t1: i + 1 < merged.length ? merged[i + 1].t0 : duration }));
  }
  /** 슬로모션·정지가 있으면 장면 시간표에 적는다. 사건·CUT 시각은 화면 시각으로 바꾼다 */
  function finish(out) {
    if (!time.length) return out;
    out.scene.time = time.sort((x, y) => (x.t0 ?? x.t) - (y.t0 ?? y.t));
    const map = timeMap(out.scene.time, duration), at = (x) => r3(map.output(Math.min(x, duration - 1e-6)));
    for (const e of out.events) { e.t = at(e.t); if (e.until) e.until = at(e.until); }
    out.steps = out.steps.map((x) => ({ t0: at(x.t0), t1: at(x.t1) }));
    return { ...out, seconds: r3(map.seconds) };
  }
  if (spec.camera?.shots) return finish({ ok: true, errors: [], scene: build(duration, cuts), events, steps }); // 지정한 카메라는 그대로 쓴다
  let auto = addReactions(cuts, [...actors.values()], events, duration);
  // 장면 단위 카메라 지정(연출 계획): 해당 사건 구간의 컷을 바꿔 넣는다. 방위각을 주면 그대로 두고, 없으면 자동 선택
  for (const o of spec.camera?.overrides ?? []) {
    if (!PRESETS[o.preset] || !steps[o.from] || !steps[o.to]) continue;
    const t0 = r3(steps[o.from].t0), t1 = r3(o.to === spec.timeline.length - 1 ? duration : Math.max(...steps.slice(o.from, o.to + 1).map((x) => x.t1)));
    const under = auto.find((c) => c.t0 <= t0 && c.t1 > t0) ?? auto[0];
    const cut = { t0, t1, preset: o.preset, subjects: o.subjects ?? under.subjects, ...(o.fill !== undefined ? { fill: o.fill } : {}), ...(o.azimuth !== undefined ? { azimuth: o.azimuth, fixed: true } : {}), ...(o.tight ? { tight: true } : {}) };
    auto = auto.flatMap((c) => (c.t1 <= t0 || c.t0 >= t1 ? [c] : [...(c.t0 < t0 ? [{ ...c, t1: t0 }] : []), ...(c.t1 > t1 ? [{ ...c, t0: t1 }] : [])]));
    auto = [...auto, cut].sort((x, y) => x.t0 - y.t0);
  }
  // 지정 컷을 넣고 남은 1초 미만 자투리는 앞 컷(맨 앞이면 뒤 컷)에 붙인다
  for (let i = 0; i < auto.length && auto.length > 1; i++) {
    if (auto[i].t1 - auto[i].t0 >= 1) continue;
    if (i > 0) auto[i - 1] = { ...auto[i - 1], t1: auto[i].t1 }; else auto[1] = { ...auto[1], t0: auto[0].t0 };
    auto.splice(i--, 1);
  }
  // 촬영 감독: CUT 마다 사건을 읽어 컷을 나누고, 구도는 planShots 안에서 후보를 투영해 고른다. 방위각을 직접 정한 CUT 은 그대로 둔다
  const film = zones && isFilm(world) && !draft && spec.film?.length;
  if (film) {
    const least = 1.25, plan = spec.film.reduce((list, c) => { // 한 CUT 안의 짧은 행동은 앞 화면에 함께 담는다
      const last = list.at(-1), t0 = list.length ? steps[c.from].t0 : 0;
      if (c.part && (t0 - last.t0 < least || Math.max(...steps.slice(c.from, c.to + 1).map((x) => x.t1)) - t0 < least)) { last.subjects = [...new Set([...(last.subjects ?? []), ...c.subjects])]; last.props = [...new Set([...last.props, ...c.props])]; return list; }
      list.push({ ...c, t0 }); return list;
    }, []);
    const ids = [...actors.keys()], starts = plan.map((c) => c.t0), lends = [...actors.values()].flatMap((a) => a.clips.filter((k) => k.action === 'lend').map((k) => ({ type: 'lend', t: k.t0 + 0.4, until: Math.min(k.t1, k.t0 + 1.9), from: a.id })));
    const marks = [...events, ...lends].sort((x, y) => x.t - y.t);
    auto = plan.flatMap((c, i) => {
      const t0 = r3(starts[i]), t1 = r3(starts[i + 1] ?? duration), set = spec.camera?.overrides?.find((o) => o.from === c.from), people = (c.subjects ?? set?.subjects ?? ids).filter((k) => ids.includes(k));
      if (set?.azimuth !== undefined || !people.length || t1 - t0 < 0.2) return auto.filter((x) => x.t1 > t0 && x.t0 < t1).map((x) => ({ ...x, t0: Math.max(t0, x.t0), t1: Math.min(t1, x.t1) }));
      const list = marks.map((e) => (e.type === 'lend' ? { ...e, to: people.find((k) => k !== e.from) } : e));
      return storyboard({ t0, t1, act: c.act, beat: c.beat, together: c.together, subjects: people, props: (c.props ?? []).filter((k) => props.has(k)), first: !i, last: i === plan.length - 1, tight: set?.tight }, { events: list, cast: ids }).map((s) => ({ ...s, preset: 'follow', up: view.up + (shot0.up ?? 0), zoom: view.fill * (shot0.zoom ?? 1) }));
    }).sort((x, y) => x.t0 - y.t0);
  }
  if (zones) for (const a of actors.values()) for (const w of a.warps) for (const c of auto) if (c.subjects.includes(a.id) && c.t0 < w.t && c.t1 > w.t) { c.freeze = w.t; if (c.t1 > w.t + 0.5) c.t1 = Math.max(w.t, c.t1); }
  if (zones && !film) for (const c of auto) { c.elevation = r3((c.elevation ?? PRESETS[c.preset].elevation ?? 10) + view.up); if (typeof c.fill === 'number') c.fill = r3(Math.min(1, c.fill * view.fill)); }
  const scene = build(duration, auto.map((c) => ({ ...c })));
  if (draft) return finish({ ok: true, errors: [], scene, events, camera: null, steps });
  const contacts = events.filter((e) => ['take', 'handover', 'pet', 'hug', 'push', 'pickup', 'bump', 'ride', 'place', 'bite', 'open', 'close', 'catch', 'carry', 'pour', 'swap', 'wear', 'doff'].includes(e.type)).map((e) => ({ t: e.t, end: e.until ?? e.t, actors: [...actors.keys()], who: [e.from, e.to, e.actor, e.target, e.on].filter((id) => actors.has(id)), ...(['pet', 'hug'].includes(e.type) ? { soft: true } : {}) }));
  const camera = planShots(scene, masters, registry, { contacts, drops: events.filter((e) => e.type === 'drop'), scenery: zones ? null : assets.triangles?.(scene.background), ...(zones ? { zones, home: view.home } : {}), ...(film ? { film: createDirector } : {}) });
  return finish({ ok: true, errors: [], scene, events, camera, steps });
}
