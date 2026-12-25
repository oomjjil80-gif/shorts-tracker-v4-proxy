// 연출 엔진: 상위 Scene JSON(globloani.director/1) → 검증 → 엔진 장면(globloani.scene/1, motion 2).
// 동작·표정·소품·배경은 MASTER 카탈로그에 있는 것만 쓴다. 없으면 만들지 않고 오류를 돌려준다.
// 상호작용은 아래 VERBS 의 공통 레시피로만 만든다(영상별 전용 코드 없음). 접촉 위치는 엔진으로 미리 계산해 정한다.
import { Vector3 } from 'three';
import { createEvaluator, CHAR_KEY } from './stage.mjs';
import { CATALOG } from './library.mjs';
import { EXPRESSION_LIST } from './emotion.mjs';
import { PRESETS } from './camera.mjs';
import { planShots } from './shotplan.mjs';
import { createMotions, isHumanoid, isMotion } from './mocap.mjs';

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
    chosen.push({ t0: r3(t0), t1: r3(t1), preset: c.a.master.startsWith('GA-CHAR-GUBBY') ? 'reaction' : 'upper_body', subjects: [c.a.id], kind: 'reaction', ...(c.a.master.startsWith('GA-CHAR-GUBBY') ? { fill: [0.54, 0.66] } : {}) });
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
const SPEED = { human: { walk: 0.9, run: 2.8 }, quad: { walk: 0.8, run: 2.0 } };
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
  give: { name: '건네기·받기', who: 'any', params: 'target, prop' },
  take: { name: '빼앗기', who: 'any', params: 'from, prop' },
  eat: { name: '받아먹기·먹기', who: 'any', params: 'prop' },
  pet: { name: '쓰다듬기', who: 'hands', params: 'target, duration?' },
  hug: { name: '안아주기', who: 'hands', params: 'target, duration?' },
  push: { name: '밀기(충돌 반응)', who: 'hands', params: 'target, distance?' },
  drop: { name: '떨어뜨리기(튕김)', who: 'any', params: 'prop' },
  throw: { name: '던지기(튕기고 구름)', who: 'hands', params: 'prop, to [x,z]' },
  chase: { name: '쫓아가 집기', who: 'any', params: 'prop' },
  wait: { name: '기다리기', who: 'any', params: 'duration' },
};

const COMMON = ['actor', 'do', 'id', 'after', 'at', 'delay', 'parallel'];
export const VERB_PARAMS = {
  walk: ['to', 'speed'], run: ['to', 'speed'], approach: ['target', 'distance', 'gait'], together: ['with', 'to', 'gait'],
  follow: ['target', 'duration', 'distance'], look: ['target', 'prop', 'point', 'duration'], action: ['action', 'duration'],
  expression: ['name', 'duration'], rejoice: ['duration'], give: ['target', 'prop'], take: ['from', 'prop'], eat: ['prop'],
  pet: ['target', 'duration'], hug: ['target', 'duration'], push: ['target', 'distance'], drop: ['prop'],
  throw: ['prop', 'to', 'time'], chase: ['prop'], wait: ['duration'],
};

class Invalid extends Error {
  constructor(code, field, message, fix) { super(message); Object.assign(this, { code, field, fix }); }
}

export function compile(spec, assets) {
  const errors = [], events = [], shots = [];
  const fail = (code, path, message, fix) => errors.push({ code, path, message, fix });
  const { registry, masters } = assets;
  const fps = spec.meta?.fps ?? 24;

  // ── 1) 정적 검증 ─────────────────────────────────────────────────
  if (spec.schema !== DIRECTOR_SCHEMA) fail('BAD_SCHEMA', 'schema', `schema 는 ${DIRECTOR_SCHEMA} 여야 합니다`, `"schema": "${DIRECTOR_SCHEMA}"`);
  if (!spec.meta?.id) fail('BAD_PARAM', 'meta.id', 'id 가 없습니다', 'meta.id 를 지정');
  const bg = spec.background ? registry.backgrounds[spec.background] : null;
  if (spec.background && !bg) fail('UNKNOWN_BACKGROUND', 'background', `없는 배경: ${spec.background}`, `사용 가능: ${Object.keys(registry.backgrounds).join(', ')}`);
  const actors = new Map();
  for (const [i, a] of (spec.actors ?? []).entries()) {
    const [id, version] = String(a.master ?? '').split('@');
    const key = CHAR_KEY[id];
    if (!key || !masters.characters[key]) { fail('UNKNOWN_CHARACTER', `actors[${i}].master`, `없는 캐릭터 MASTER: ${a.master}`, `사용 가능: ${Object.keys(CHAR_KEY).filter((k) => masters.characters[CHAR_KEY[k]]).join(', ')}`); continue; }
    if (version !== masters.characters[key].version) fail('UNKNOWN_CHARACTER', `actors[${i}].master`, `버전 ${version} 은 불러온 MASTER ${masters.characters[key].version} 와 다릅니다`, `${id}@${masters.characters[key].version}`);
    if (actors.has(a.id)) fail('DUPLICATE', `actors[${i}].id`, `중복 id: ${a.id}`, 'id 를 다르게');
    const human = isHumanoid(masters.characters[key]);
    actors.set(a.id, { id: a.id, char: key, human, kind: human ? 'human' : 'quad', size: human ? masters.characters[key].height / (masters.characters.noob?.height ?? masters.characters[key].height) : 1, masterId: id, master: a.master, start: a.start ?? { pos: [0, 0], yaw: 0 }, pos: [...(a.start?.pos ?? [0, 0])], yaw: a.start?.yaw ?? 0, free: 0, clips: [], expressions: [], gaze: [] });
  }
  if (!actors.size) fail('BAD_PARAM', 'actors', '등장 캐릭터가 없습니다', 'actors 에 1명 이상');
  const props = new Map();
  for (const [i, p] of (spec.props ?? []).entries()) {
    if (!registry.props[p.asset]) { fail('UNKNOWN_ASSET', `props[${i}].asset`, `없는 소품: ${p.asset}`, `사용 가능: ${Object.keys(registry.props).join(', ')}`); continue; }
    if (props.has(p.id)) { fail('DUPLICATE', `props[${i}].id`, `중복 소품 id: ${p.id}`, 'id 를 다르게'); continue; }
    if (p.heldBy && !actors.has(p.heldBy.actor)) { fail('UNKNOWN_ACTOR', `props[${i}].heldBy`, `없는 캐릭터: ${p.heldBy.actor}`, 'actors 의 id'); continue; }
    props.set(p.id, { id: p.id, asset: p.asset, info: registry.props[p.asset], pos: p.pos ?? [0, -20, 0], rotation: p.rotation ?? [0, 0, 0], track: [], holder: null, gone: false });
  }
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
  const loose = () => [...props.values()].filter((p) => !p.holder && !p.gone && p.pos[1] < 0.6 && p.pos[1] > -1).map((p) => ({ pos: at2(p), r: RADIUS[p.asset] ?? p.info.size[0] / 2 }));
  const inArea = (to, field) => {
    if (!Array.isArray(to) || to.length !== 2 || !to.every(Number.isFinite)) throw new Invalid('BAD_PARAM', field, 'to 는 [x, z] 두 수', '"to": [1.0, 0.3]');
    if (bg) {
      const [x0, x1, z0, z1] = bg.walk;
      if (to[0] < x0 || to[0] > x1 || to[1] < z0 || to[1] > z1) throw new Invalid('OUT_OF_AREA', field, `이동 영역 밖: [${to}]`, `x ${x0}~${x1}, z ${z0}~${z1}`);
    }
    return to;
  };
  const clampArea = (p) => (bg ? [clamp(p[0], bg.walk[0], bg.walk[1]), clamp(p[1], bg.walk[2], bg.walk[3])] : p);

  for (const [i, c] of (spec.camera?.shots ?? []).entries()) {
    if (!PRESETS[c.preset]) fail('BAD_PARAM', `camera.shots[${i}].preset`, `없는 카메라: ${c.preset}`, `사용 가능: ${Object.keys(PRESETS).join(', ')}`);
    if (!(c.t1 > c.t0)) fail('BAD_PARAM', `camera.shots[${i}].t1`, 't1 은 t0 보다 커야 합니다', 't0 < t1');
    for (const k of c.subjects ?? []) if (!actors.has(k) && !props.has(k)) fail('UNKNOWN_ACTOR', `camera.shots[${i}].subjects`, `없는 대상: ${k}`, '등장 캐릭터 또는 소품 id');
  }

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
    const throwsIt = (spec.timeline ?? []).some((s) => s.do === 'throw' && s.actor === a.id && s.prop === p.id);
    // 던지지 않을 공은 두 손으로 든다(한 손으로 들면 손이 공 한가운데에 묻힌다)
    const round = ROUND.has(props.get(p.id).asset) && !throwsIt;
    const at = p.heldBy.at ?? (!a.human ? 'mouth' : round ? 'both' : !throwsIt && other && other.start.pos[0] > a.start.pos[0] ? 'hand_L' : 'hand_R');
    if (at !== 'mouth' && !a.human) fail('NO_HANDS', `props[${i}].heldBy.at`, `${a.id} 는 손이 없습니다`, 'at: "mouth"');
    else hold(props.get(p.id), a, at, 0, 0);
  }

  const environment = spec.environment ?? (bg
    ? { background: bg.sky, ambient: bg.ambient, sun: bg.sun, ground: null, static: [] }
    : { background: '#dfe9f2', ambient: { color: '#e2e8f6', intensity: 0.72 }, sun: { color: '#fffaf3', intensity: 1.75, azimuth: 24, elevation: 50 }, ground: { color: '#d9dee6', size: 40, roughness: 0.95 }, static: [] });
  const build = (duration, camera) => ({
    schema: 'globloani.scene/1',
    meta: { id: spec.meta.id, title: spec.meta.title, motion: 2, fps, duration, width: spec.meta.width ?? 720, height: spec.meta.height ?? 1280 },
    background: spec.background ?? null, environment,
    camera: { shots: camera },
    actors: [...actors.values()].map((a) => ({ id: a.id, master: a.master, start: a.start, clips: a.clips, expressions: a.expressions, gaze: a.gaze })),
    props: [...props.values()].map((p) => ({ id: p.id, asset: p.asset, pos: p.pos, rotation: p.rotation, track: p.track })),
  });
  /** 지금까지의 장면을 엔진으로 계산해 그 시각의 상태를 읽는다(접촉 위치·공이 멈추는 곳) */
  const probe = (t) => createEvaluator(build(t + 0.5, [{ t0: 0, t1: t + 0.5, preset: 'follow', subjects: [[...actors.keys()][0]] }]), masters, registry).frame(Math.round(t * fps));

  // ── 공통 조각 ────────────────────────────────────────────────────
  const clip = (a, action, t0, t1, extra = {}) => a.clips.push({ ...(action ? { action } : {}), t0: r3(t0), t1: r3(t1), ...extra });
  /** 몸 돌리기: 프레임당 7° 씩 나누어 돌린다(손에 든 소품이 한 프레임에 튀지 않게) */
  const face = (a, yaw, t) => {
    const delta = ((yaw - a.yaw + 540) % 360) - 180, steps = Math.max(1, Math.ceil(Math.abs(delta) / 7));
    for (let i = 1; i <= steps; i++) clip(a, null, t + (i - 1) / fps, i === steps ? t + (i - 1) / fps + 0.6 : t + i / fps, { face: r3(a.yaw + (delta * i) / steps) });
    a.yaw = yaw;
  };
  // cheat: 상대를 보되 카메라(+z) 쪽으로 몸을 조금 튼다(얼굴이 보이게 하는 연출)
  const cheat = (yaw, deg) => { const y = ((yaw + 540) % 360) - 180; return Math.abs(y) <= deg ? 0 : y - Math.sign(y) * deg; };
  const CHEAT = { human: 22, quad: 30 };
  const faceTo = (a, point, t, deg = 0) => { if (len(sub(point, a.pos)) > 0.05) face(a, cheat(yawOf(sub(point, a.pos)), deg), t); };
  const express = (a, name, t) => a.expressions.push({ t: r3(t), name });
  const gaze = (a, at, t0, t1, turn) => a.gaze.push({ t0: r3(t0), t1: r3(t1), at, ...(turn === undefined ? {} : { turn }) });
  const mark = (type, t, extra) => events.push({ type, t: r3(t), ...extra });
  const catalog = (a, action) => CATALOG[a.masterId].find((r) => r.id === action);

  /** 걷기·달리기: 도착 시각을 돌려준다. 뉴비는 관성 지연을 보정(sync)한다 */
  function move(a, to, t, gait = 'walk', speed, companion) {
    const d = len(sub(to, a.pos));
    if (d < 0.06) return t;
    const v = speed ?? SPEED[a.kind][gait];
    const way = detour(a, to, companion);
    if (a.human) t = Math.max(t, 2 / (gait === 'run' ? 5 : 6.5)); // 앞당겨 출발할 여유(sync)
    let from = a.pos, end = t;
    for (const [i, point] of way.entries()) {
      const t0 = end + (i && !a.human ? 0.05 : 0);
      end = t0 + Math.max(0.5, len(sub(point, from)) / v);
      // sync: 모든 구간을 같은 만큼 앞당기므로 꺾이는 점에서 끊기지 않고 마지막 도착 시각이 맞는다
      clip(a, gait, t0, end, { to: [r3(point[0]), r3(point[1])], ...(a.human ? { ease: 'linear', sync: true } : {}) });
      a.yaw = yawOf(sub(point, from));
      from = point;
    }
    a.path = { from: a.pos, to, t0: t, t1: end };
    a.pos = [...to];
    return end + (a.human ? 0.45 : 0.15); // 멈춰 서는 시간
  }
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
  function meet(a, b, distance, t, { gait = 'walk', turnTarget = true, hand } = {}) {
    let dir = unit(sub(a.pos, b.pos));
    // 설 자리에 바닥 소품이 있으면 상대를 중심으로 조금 돌아간 자리를 고른다
    const spot = [0, 30, -30, 60, -60, 90, -90].map((turn) => {
      const rad = (yawOf(dir) + turn) / R2D;
      return clampArea(add(b.pos, [Math.sin(rad), Math.cos(rad)], distance));
    }).find((q) => loose().every((o) => len(sub(q, o.pos)) >= RADIUS_BODY[a.kind] + 0.05 + o.r)) ?? clampArea(add(b.pos, dir, distance));
    if (len(sub(spot, a.pos)) > 0.12) t = move(a, spot, t, len(sub(a.pos, b.pos)) - distance < 1.7 ? 'walk' : gait);
    dir = unit(sub(a.pos, b.pos));
    // 한 손을 뻗을 때는 그 손의 어깨 앞에 상대가 오도록 선다(몸은 자연히 카메라 쪽으로 열린다)
    if (a.human) face(a, yawOf(sub(b.pos, a.pos)) + (hand ? (hand === 'R' ? 24 : -24) : 0), t);
    else faceTo(a, b.pos, t, CHEAT[a.kind]);
    if (turnTarget) faceTo(b, a.pos, t, CHEAT[b.kind]);
    return t + 0.35;
  }
  // maxBend: 손이 모자랄 때 허리를 더 숙이는 한도(웅크린 자세에 더해진다)
  const reachClip = (a, t0, dur, target, { hand = 'R', contact = 0.55, hold: keep = false, maxBend = 40 } = {}) => clip(a, 'putdown', t0, t0 + dur, { hand, contact, hold: keep, maxBend, target });
  /** 상대가 있는 방향에 맞는 손: 몸이 뒤로 돌지 않는 쪽 */
  const reachHand = (a, b) => (yawOf(sub(b.pos, a.pos)) > 0 ? 'L' : 'R');
  /** 소품을 향한 손 목표. 공을 두 손으로 받을 때는 손 두께만큼 벌려 손이 공에 파묻히지 않게 */
  const toProp = (p, hand) => ({ prop: p.id, ...(hand === 'both' && ROUND.has(p.asset) ? { width: r3(p.info.size[0] + 0.26) } : {}) });
  // 낮은 대상에 손이 닿도록 무릎을 굽힌다(몸을 숙이는 것은 IK 가 한다)
  const crouchFor = (a, y, t0, dur) => { const depth = clamp((1.25 - y) / 0.75, 0, 0.9); if (depth > 0.1) clip(a, 'crouch', t0, t0 + dur, { depth: r3(depth) }); };
  const height = (a, at) => (a.human ? { mouth: 1.64, head: 2.0, body: 1.14, hands: 0.9 } : { mouth: 0.61, head: 0.9, body: 0.4, hands: 0.6 })[at] * a.size;

  // ── 카메라 자동 연출 ──────────────────────────────────────────────
  const range = bg?.camera?.azimuth ?? [-60, 60];
  const sideAz = (p, q) => { // 두 대상을 잇는 선에 수직인 앞쪽에서, q 의 얼굴이 보이도록 p 쪽으로 살짝
    const d = sub(q, p);
    let n = [-d[1], d[0]];
    if (n[1] < 0) n = [d[1], -d[0]];
    return r3(clamp(len(n) > 1e-6 ? yawOf(n) + 3 * (Math.sign(p[0] - q[0]) || 1) : 3, Math.max(range[0], -42), Math.min(range[1], 42)));
  };
  /** 달려가는 쪽에서 비스듬히 보아 달리는 캐릭터의 얼굴이 보이게 한다 */
  const aheadAz = (from, to, deg = 28) => r3(clamp(deg * (Math.sign(to[0] - from[0]) || 1), range[0], range[1]));
  const shot = (t, preset, subjects, extra = {}) => shots.push({ t0: r3(t), preset, subjects: [...new Set(subjects)], ...extra });

  /** 모션 캡처 동작: 스스로 움직인 만큼 다음 사건의 위치와 방향을 옮긴다. 이동 영역을 벗어나면 돌려보낸다 */
  function motion(s, a, t) {
    if (!a.human) throw new Invalid('UNKNOWN_ACTION', 'action', `${s.action} 은 인간형 캐릭터 전용 동작입니다(${a.id} 는 네발 동물)`, `사용 가능: ${CATALOG[a.masterId].map((r) => r.id).join(', ')}`);
    const c = registry.motions.clips[s.action], dur = c.loop ? s.duration ?? Math.max(c.dur, 2) : c.dur;
    const p = motions.path(masters.characters[a.char], s.action, dur), sin = Math.sin(a.yaw / R2D), cos = Math.cos(a.yaw / R2D);
    const to = [a.pos[0] + p.x * cos + p.z * sin, a.pos[1] - p.x * sin + p.z * cos];
    if (len(sub(to, a.pos)) > 0.3) inArea(to, 'action');
    clip(a, s.action, t, t + dur);
    shot(t, 'follow', [a.id], { fill: 0.66 });
    a.pos = to.map(r3);
    a.yaw += p.yaw;
    return t + dur;
  }

  // ── 동사 레시피 ──────────────────────────────────────────────────
  const recipe = {
    walk(s, a, t) { shot(t, 'follow', [a.id], { fill: 0.82 }); return move(a, inArea(s.to, 'to'), t, 'walk', s.speed); },
    run(s, a, t) { shot(t, 'follow', [a.id], { fill: 0.82 }); return move(a, inArea(s.to, 'to'), t, 'run', s.speed); },
    approach(s, a, t) {
      const b = actorOf(s.target, 'target');
      shot(t, 'follow', [a.id, b.id], { azimuth: sideAz(a.pos, b.pos), fill: 0.82, elevation: 11 });
      return meet(a, b, s.distance ?? 1.15, t, { gait: s.gait ?? 'walk', turnTarget: false });
    },
    together(s, a, t) {
      const b = actorOf(s.with, 'with'), to = inArea(s.to, 'to'), gait = s.gait ?? 'walk';
      const delta = sub(to, a.pos), other = clampArea(add(b.pos, delta));
      const v = Math.min(SPEED[a.kind][gait], SPEED[b.kind][gait]);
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
      clip(a, !a.human ? 'follow' : 'walk', t, t + dur, { follow: b.id, offset: [r3(-dir[0] * gap), r3(-dir[1] * gap)], maxSpeed: SPEED[a.kind].run, lag: 0.3 });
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
      if (!row && isMotion(s.action) && registry.motions?.clips?.[s.action]) return motion(s, a, t);
      if (!row) throw new Invalid('UNKNOWN_ACTION', 'action', `${a.id}(${a.masterId}) 에 없는 동작: ${s.action}`, `사용 가능: ${CATALOG[a.masterId].map((r) => r.id).join(', ')}`);
      if (row.move || row.prop || row.followNoob) throw new Invalid('BAD_PARAM', 'action', `${s.action} 은 대상이 필요한 동작입니다`, '전용 동사(walk, run, give, follow 등)를 사용');
      const dur = s.duration ?? row.dur;
      clip(a, s.action, t, t + dur);
      shot(t, 'follow', [a.id], { fill: 0.66 });
      return t + dur;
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
      const active = a.human ? a : b; // 손이 있는 쪽이 뻗는다
      if (!active.human) throw new Invalid('NO_HANDS', 'target', '주고받는 둘 중 한쪽은 손이 있어야 합니다', 'noob 를 상대 또는 주체로');
      const other = active === a ? b : a;
      const hand = reachHand(active, other);
      if (len(sub(a.pos, b.pos)) > 1.8) shot(t, 'follow', [a.id, b.id], { fill: 0.85, azimuth: aheadAz(a.pos, b.pos), elevation: 11 }); // 돌아오는 길
      // 내밀 손에 옮겨 든다(반대 손이면 걷는 동안 바꿔 쥔다)
      if (active === a && small && p.holder.at.startsWith('hand') && p.holder.at !== `hand_${hand}`) { release(p, t + 0.1); hold(p, a, `hand_${hand}`, t + 0.1, 0.35); }
      t = meet(a, b, !other.human ? 1.12 : 1.0, t, { hand: active === a && small ? hand : undefined });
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
          reachClip(a, t, dur, { actor: b.id, at: 'mouth', offset: [0, 0, 0] }, { hand: small ? hand : 'both' });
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
      t = meet(a, b, 1.14, t, { gait: 'run', turnTarget: false, hand: a.human ? hand : undefined });
      const dur = 1.3, tc = t + dur * 0.5;
      shot(t - 0.2, 'two_shot', [a.id, b.id], { azimuth: sideAz(a.pos, b.pos), fill: 0.9 });
      if (a.human) { reachClip(a, t, dur, { prop: p.id }, { hand, contact: 0.5 }); crouchFor(a, height(b, b.human ? 'hands' : 'mouth'), t, dur + 0.2); }
      else clip(a, 'grab', t, t + dur);
      release(p, tc);
      hold(p, a, a.human ? `hand_${hand}` : 'mouth', tc);
      mark('take', tc, { from: b.id, to: a.id, prop: p.id });
      clip(b, 'recoil', tc, tc + 1.1);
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
      t = meet(a, b, !b.human ? 0.98 : 0.95, t, { hand });
      reachClip(a, t, dur, { actor: b.id, at: 'head', stroke: 0.09, offset: [0, 0.03, 0] }, { hand, contact: 0.3, hold: true });
      crouchFor(a, height(b, 'head'), t, dur + 0.2);
      gaze(a, { actor: b.id }, t, t + dur, 0.4);
      shot(t - 0.2, 'two_shot', [a.id, b.id], { azimuth: sideAz(a.pos, b.pos), fill: 0.9, elevation: 12 });
      express(a, 'smile', t + 0.3);
      express(b, 'happy', t + 0.8);
      clip(b, !b.human ? 'wag' : 'nod', t + 0.9, t + dur);
      mark('pet', t + dur * 0.3, { from: a.id, to: b.id, until: r3(t + dur) });
      return t + dur + 0.3;
    },
    hug(s, a, t) {
      const b = actorOf(s.target, 'target'), dur = s.duration ?? 2.6;
      t = meet(a, b, !b.human ? 1.0 : 0.8, t, { turnTarget: false });
      // 작은 상대는 옆으로 서서 앞뒤를 두 팔로 감싼다
      face(b, !b.human ? yawOf(sub(a.pos, b.pos)) + 90 : yawOf(sub(a.pos, b.pos)), t);
      t += 0.5;
      reachClip(a, t, dur, { actor: b.id, at: 'body', ...(!b.human ? { width: 0.62 } : {}) }, { hand: 'both', contact: 0.35, hold: true, maxBend: 18 });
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
      t = meet(a, b, !b.human ? 1.02 : 0.9, t, { turnTarget: false });
      const dur = 1.2, tc = t + dur * 0.5;
      reachClip(a, t, dur, { actor: b.id, at: 'body', width: 0.4 }, { hand: 'both', contact: 0.5, maxBend: 18 });
      crouchFor(a, height(b, 'body'), t, dur + 0.2);
      shot(t - 0.2, 'two_shot', [a.id, b.id], { azimuth: sideAz(a.pos, b.pos), fill: 0.82 });
      const dir = unit(sub(b.pos, a.pos)), to = clampArea(add(b.pos, dir, dist));
      clip(b, 'recoil', tc, tc + 1.2);
      clip(b, null, tc, tc + 0.4, { to: [r3(to[0]), r3(to[1])], face: r3(yawOf([-dir[0], -dir[1]])) });
      b.pos = to;
      express(b, 'surprise', tc);
      express(b, 'sulky', tc + 1.1);
      mark('push', tc, { from: a.id, to: b.id });
      return tc + 1.5;
    },
    drop(s, a, t) {
      const p = propOf(s.prop);
      if (p.holder?.actor !== a.id) throw new Invalid('PROP_NOT_HELD', 'prop', `${a.id} 가 ${p.id} 를 갖고 있지 않습니다`, '소품을 가진 캐릭터가 떨어뜨립니다');
      const f = [Math.sin(a.yaw / R2D), Math.cos(a.yaw / R2D)];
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
      p.track.push(fall(speed));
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
      if (!a.human) throw new Invalid('NO_HANDS', 'actor', `${a.id} 는 던질 손이 없습니다`, 'drop 을 쓰거나 noob 가 던집니다');
      const p = propOf(s.prop);
      if (p.holder?.actor !== a.id || p.holder.at === 'mouth') throw new Invalid('PROP_NOT_HELD', 'prop', `${a.id} 의 손에 ${p.id} 가 없습니다`, 'props[].heldBy 또는 앞에서 take/give');
      const to = inArea(s.to, 'to');
      faceTo(a, to, t);
      const start = t + 0.5, dur = 1.5, rel = 0.62, tr = start + dur * rel;
      if (p.holder.at !== 'hand_R') { release(p, t + 0.15); hold(p, a, 'hand_R', t + 0.15, 0.3); }
      clip(a, 'throw', start, start + dur, { release: rel });
      release(p, tr);
      const radius = RADIUS[p.asset] ?? p.info.size[1] / 2;
      const flightEvent = (time) => ({ t0: r3(tr), t1: r3(tr + 3.5), physics: { to: [r3(to[0]), r3(to[1])], time, restitution: 0.55, friction: 2.6, radius } });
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
      gaze(a, { prop: p.id }, t, t + len(sub(stop, a.pos)) / SPEED[a.kind].run);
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
    const ev = createEvaluator(build(t1 + 0.2, [{ t0: 0, t1: t1 + 0.2, preset: 'follow', subjects: [thrower.id] }]), masters, registry);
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
      const ev = createEvaluator(one, masters, registry), master = ev.chars.g.master;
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

  // ── 3) 시간표 실행 ────────────────────────────────────────────────
  let now = 0;
  const starts = new Map(), steps = [];
  if (!errors.length) {
    for (const [i, s] of (spec.timeline ?? []).entries()) {
      const path = `timeline[${i}]`;
      try {
        const verb = VERBS[s.do];
        if (!verb) throw new Invalid('UNKNOWN_VERB', 'do', `구현되지 않은 동사: ${s.do}`, `사용 가능: ${Object.keys(VERBS).join(', ')}`);
        const extra = Object.keys(s).find((k) => !COMMON.includes(k) && !VERB_PARAMS[s.do].includes(k));
        if (extra) throw new Invalid('UNSUPPORTED_FIELD', extra, `${s.do} 는 ${extra} 값을 지원하지 않습니다`, `사용 가능: ${VERB_PARAMS[s.do].join(', ')}`);
        const list = (Array.isArray(s.actor) ? s.actor : [s.actor]).map((id) => actorOf(id, 'actor'));
        for (const a of list) if (verb.who === 'hands' && !a.human) throw new Invalid('NO_HANDS', 'actor', `${a.id} 는 손이 없어 ${verb.name} 를 할 수 없습니다`, 'noob 를 주체로');
        const others = [s.target, s.with, s.from].filter(Boolean).map((id) => actorOf(id, 'target'));
        if (others.some((o) => list.includes(o))) throw new Invalid('BAD_PARAM', 'target', '자기 자신을 대상으로 할 수 없습니다', '다른 캐릭터를 지정');
        const after = s.after !== undefined ? starts.get(s.after) : undefined;
        if (s.after !== undefined && !after) throw new Invalid('BAD_PARAM', 'after', `없는 이벤트 id: ${s.after}`, '앞선 이벤트의 id');
        const ready = Math.max(...[...list, ...others].map((a) => a.free));
        let t = s.at ?? (after ? after.t1 : s.parallel ? starts.get('#prev')?.t0 ?? 0 : Math.max(now, ready));
        t += s.delay ?? 0;
        if (s.at !== undefined && !s.parallel && t < Math.max(...list.map((a) => a.free)) - 1e-6) throw new Invalid('ACTOR_BUSY', 'at', `${list.map((a) => a.id)} 는 ${r3(Math.max(...list.map((a) => a.free)))}초까지 다른 동작 중입니다`, 'at 을 늦추거나 빼서 자동 배치');
        const t0 = t;
        let end = t;
        for (const a of list) end = Math.max(end, recipe[s.do](s, a, t0));
        for (const a of list) a.free = end;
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
  for (const p of props.values()) for (const ev of p.track) if (ev.t1 === 1e4) ev.t1 = r3(duration + 1);
  let cuts = spec.camera?.shots;
  if (!cuts) {
    const sorted = shots.map((s) => ({ ...s, t0: Math.max(0, s.t0) })).sort((x, y) => x.t0 - y.t0);
    const merged = [];
    for (const s of sorted) {
      const last = merged.at(-1);
      // 1.3초보다 짧은 컷은 만들지 않는다: 앞 컷에 대상을 합친다
      if (last && s.t0 - last.t0 < 1.3) { last.subjects = [...new Set([...last.subjects, ...s.subjects])]; last.fill = Math.min(last.fill ?? 0.8, s.fill ?? 0.8); if (s.preset === 'follow') last.preset = 'follow'; continue; }
      if (last && last.preset === s.preset && String(last.subjects) === String(s.subjects) && Math.abs((last.azimuth ?? 0) - (s.azimuth ?? 0)) < 12) continue;
      merged.push({ ...s });
    }
    if (!merged.length) merged.push({ t0: 0, preset: 'follow', subjects: [...actors.keys()] });
    merged[0].t0 = 0;
    cuts = merged.map((s, i) => ({ ...s, t1: i + 1 < merged.length ? merged[i + 1].t0 : duration }));
  }
  if (spec.camera?.shots) return { ok: true, errors: [], scene: build(duration, cuts), events, steps }; // 지정한 카메라는 그대로 쓴다
  let auto = addReactions(cuts, [...actors.values()], events, duration);
  // 장면 단위 카메라 지정(연출 계획): 해당 사건 구간의 컷을 바꿔 넣는다. 방위각을 주면 그대로 두고, 없으면 자동 선택
  for (const o of spec.camera?.overrides ?? []) {
    if (!PRESETS[o.preset] || !steps[o.from] || !steps[o.to]) continue;
    const t0 = r3(steps[o.from].t0), t1 = r3(o.to === spec.timeline.length - 1 ? duration : Math.max(...steps.slice(o.from, o.to + 1).map((x) => x.t1)));
    const under = auto.find((c) => c.t0 <= t0 && c.t1 > t0) ?? auto[0];
    const cut = { t0, t1, preset: o.preset, subjects: o.subjects ?? under.subjects, ...(o.fill !== undefined ? { fill: o.fill } : {}), ...(o.azimuth !== undefined ? { azimuth: o.azimuth, fixed: true } : {}) };
    auto = auto.flatMap((c) => (c.t1 <= t0 || c.t0 >= t1 ? [c] : [...(c.t0 < t0 ? [{ ...c, t1: t0 }] : []), ...(c.t1 > t1 ? [{ ...c, t0: t1 }] : [])]));
    auto = [...auto, cut].sort((x, y) => x.t0 - y.t0);
  }
  // 지정 컷을 넣고 남은 1초 미만 자투리는 앞 컷(맨 앞이면 뒤 컷)에 붙인다
  for (let i = 0; i < auto.length && auto.length > 1; i++) {
    if (auto[i].t1 - auto[i].t0 >= 1) continue;
    if (i > 0) auto[i - 1] = { ...auto[i - 1], t1: auto[i].t1 }; else auto[1] = { ...auto[1], t0: auto[0].t0 };
    auto.splice(i--, 1);
  }
  const scene = build(duration, auto.map((c) => ({ ...c })));
  const contacts = events.filter((e) => ['take', 'handover', 'pet', 'hug', 'push', 'pickup'].includes(e.type)).map((e) => ({ t: e.t, end: e.until ?? e.t, actors: [...actors.keys()] }));
  const camera = planShots(scene, masters, registry, { contacts, scenery: assets.triangles?.(scene.background) });
  return { ok: true, errors: [], scene, events, camera, steps };
}
