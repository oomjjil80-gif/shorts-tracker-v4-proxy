// 구조화된 연출 계획(globloani.plan/1) → 연출 JSON → 장면. 향후 Tracker AI 연출 감독이 이 형식을 만들면 된다.
// 지원하지 않는 값은 만들어 내거나 버리지 않고 {code, path, message, fix, suggest} 로 돌려준다.
import { canDo, compile, DIRECTOR_SCHEMA, DRIVE_STYLES, motionGrade, VERBS, VERB_PARAMS } from './director.mjs';
import { CHAR_KEY } from './stage.mjs';
import { CATALOG } from './library.mjs';
import { actRows, isActed } from './acting.mjs';
import { EXPRESSION_LIST } from './emotion.mjs';
import { PRESETS } from './camera.mjs';
import { isHumanoid } from './mocap.mjs';
import { EFFECTS } from './effects.mjs';
import { WORLD_VERBS } from './interact.mjs';
import { isFilm } from './cinematography.mjs';
import { connect, fitAction, fitVerb, lightsOf, PACKS } from './registry.mjs';
import { CONDITIONS } from './condition.mjs';
import { outputSeconds, SEASONS, STATES, TIMES, WEATHERS } from './world.mjs';
import { isRobot } from './characters.mjs';

export const PLAN_SCHEMA = 'globloani.plan/1';
/** 효과음은 이름과 시각만 기록한다. 권리가 확인된 음원이 정해지기 전에는 소리를 붙이지 않는다. */
export const SFX = ['boing', 'pop', 'whoosh', 'squeak', 'gulp', 'crunch', 'thud', 'ding', 'sad_trombone', 'giggle', 'gasp', 'step'];
/** 배경음악은 넣을 시점과 분위기만 기록한다(음원은 기존 오디오 화면에서 권리를 확인한 파일로 넣는다) */
export const BGM_CUES = ['start', 'change', 'stop'], BGM_MOODS = ['playful', 'tense', 'happy', 'sad'];
export const TRANSITIONS = { cut: null, zoom: 'slow_zoom_in', snap: 'snap_zoom' };
/** 코미디 박자: 앞 멈춤(pause)과 뒤 여운(hold), 초 */
export const BEATS = { setup: { pause: 0, hold: 0 }, action: { pause: 0, hold: 0 }, twist: { pause: 0.35, hold: 0 }, reaction: { pause: 0.15, hold: 0.7 } };

const SYNONYMS = {
  dance: ['rejoice', 'action:joy', 'action:laugh'], celebrate: ['rejoice'], fly: ['action:jump'], hop: ['action:jump'], sleep: ['action:lie', 'action:sit'],
  kiss: ['hug', 'pet'], grab: ['chase', 'take'], pickup: ['chase'], steal: ['take'], punch: ['push'], hit: ['push'], carry: ['walk'],
  offer: ['give'], feed: ['give', 'eat'], smile: ['expression:smile'], cry: ['expression:cry'], laugh: ['rejoice'], fade: ['cut'], dissolve: ['cut'], wipe: ['cut'],
};

const distance = (a, b) => {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = row[0]++;
    for (let j = 1; j <= b.length; j++) [prev, row[j]] = [row[j], Math.min(row[j] + 1, row[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1))];
  }
  return row[b.length];
};
/** 모르는 낱말에 대한 대체 제안: 정해 둔 뜻 → 철자가 가까운 것 */
export function suggest(word, pool) {
  const w = String(word).toLowerCase();
  const known = (SYNONYMS[w] ?? []).filter((x) => pool.includes(x.split(':').at(-1)));
  if (known.length) return known;
  return pool.map((p) => [p, distance(w, p.toLowerCase())]).filter(([p, d]) => d <= Math.max(2, p.length / 3)).sort((a, b) => a[1] - b[1]).slice(0, 3).map(([p]) => p);
}

/** 행동의 매개변수. 배경 상태(world)를 쓰는 장면에서는 먹기에 한입 수를 줄 수 있다 */
const paramsOf = (verb, world) => [...VERB_PARAMS[verb], ...(world && verb === 'eat' ? ['bites', 'finish'] : [])];

/** 이 MASTER 묶음에 실제로 있는 캐릭터만 */
const present = (masters) => Object.entries(CHAR_KEY).filter(([, key]) => masters.characters[key]);
const characterId = (c, masters) => {
  const [id] = String(c ?? '').split('@');
  return present(masters).find(([k, key]) => k === id || key === id)?.[0] ?? null;
};
const motionIds = ({ masters, registry }, id) => (isHumanoid(masters.characters[CHAR_KEY[id]]) ? Object.keys(registry.motions?.clips ?? {}) : []);

/** 등록한 캐릭터가 하지 못하는 동작은 할 수 있는 것으로 바꾼다(기존 캐릭터의 계획은 그대로 둔다) */
function fitStep(step, actors, { masters, registry }, acting, note) {
  const who = actors.find((a) => a.id === [step.actor].flat()[0]), key = who && CHAR_KEY[who.master.split('@')[0]];
  if (!PACKS.has(key)) return step;
  const swap = fitVerb(key, step.do, masters.characters[key]); if (swap && VERBS[swap]) { note(step.do, swap); step = Object.fromEntries(Object.entries({ ...step, do: swap }).filter(([k]) => ['actor', 'do', 'id', 'after', 'at', 'delay', 'parallel', ...VERB_PARAMS[swap]].includes(k))); }
  if (step.do !== 'action' || (isHumanoid(masters.characters[key]) && registry.motions?.clips?.[step.action])) return step;
  const to = fitAction(key, step.action, masters.characters[key], acting);
  if (!to || to === step.action) return step;
  note(step.action, to); return { ...step, action: to };
}

/** 계획 → 연출 JSON. 오류가 있으면 spec 은 null */
export function planToSpec(plan, assets) {
  connect(assets.masters);
  const errors = [], sfx = [], bgm = [], map = [], first = [], LIGHT_NAMES = lightsOf(assets.masters.packs?.universe), swapped = [];
  const fail = (code, path, message, fix, extra) => errors.push({ code, path, message, fix, ...(extra?.length ? { suggest: extra } : {}) });
  const only = (obj, keys, path) => { for (const k of Object.keys(obj ?? {})) if (!keys.includes(k)) fail('UNSUPPORTED_FIELD', `${path}.${k}`, `지원하지 않는 항목: ${k}`, `사용 가능: ${keys.join(', ')}`, suggest(k, keys)); };
  if (plan?.schema !== PLAN_SCHEMA) fail('BAD_SCHEMA', 'schema', `schema 는 ${PLAN_SCHEMA} 여야 합니다`, `"schema": "${PLAN_SCHEMA}"`);
  only(plan, ['schema', 'universe', 'meta', 'background', 'world', 'cast', 'props', 'scenes'], '$');
  only(plan?.meta, ['id', 'title', 'fps', 'width', 'height', 'duration'], 'meta');

  const actors = (plan?.cast ?? []).map((c, i) => {
    only(c, ['id', 'character', 'pos', 'yaw', 'set', 'condition'], `cast[${i}]`);
    const odd = [c.condition ?? []].flat().find((x) => !CONDITIONS[x]); if (odd !== undefined) fail('BAD_PARAM', `cast[${i}].condition`, `없는 상태: ${odd}`, `사용 가능: ${Object.keys(CONDITIONS).join(', ')}`, suggest(odd, Object.keys(CONDITIONS)));
    const id = characterId(c.character, assets.masters), keys = present(assets.masters).map(([, key]) => key);
    if (!id) { fail('UNKNOWN_CHARACTER', `cast[${i}].character`, `없는 캐릭터: ${c.character}`, `사용 가능: ${keys.join(', ')}`, suggest(c.character, keys)); return null; }
    const version = String(c.character).split('@')[1] ?? assets.masters.characters[CHAR_KEY[id]].version;
    return { id: c.id, master: `${id}@${version}`, start: { pos: c.pos ?? [i ? 1 : -1, 0.3], yaw: c.yaw ?? (i ? -30 : 60), ...(c.set ? { set: c.set } : {}) }, ...(c.condition && !odd ? { condition: [c.condition].flat() } : {}) };
  }).filter(Boolean);
  for (const [i, p] of (plan?.props ?? []).entries()) only(p, ['id', 'asset', 'pos', 'rotation', 'heldBy', 'set', 'paint', 'level'], `props[${i}]`);

  const timeline = [], overrides = [], film = [];
  let carry = 0; // 앞 장면의 여운
  for (const [n, scene] of (plan?.scenes ?? []).entries()) {
    const path = `scenes[${n}]`;
    only(scene, ['id', 'beat', 'note', 'pause', 'hold', 'transition', 'camera', 'sfx', 'bgm', 'steps', 'story', 'light', 'parts'], path);
    if (scene.light !== undefined && !LIGHT_NAMES.includes(scene.light)) fail('BAD_PARAM', `${path}.light`, `없는 조명: ${scene.light}`, `사용 가능: ${LIGHT_NAMES.join(', ')}`, suggest(scene.light, LIGHT_NAMES));
    only(scene.story, ['act', 'who', 'target', 'prop', 'together'], `${path}.story`);
    if (scene.beat !== undefined && !BEATS[scene.beat]) fail('BAD_PARAM', `${path}.beat`, `없는 박자: ${scene.beat}`, `사용 가능: ${Object.keys(BEATS).join(', ')}`, suggest(scene.beat, Object.keys(BEATS)));
    const timing = BEATS[scene.beat] ?? BEATS.action;
    if (!scene.steps?.length) { fail('BAD_PARAM', `${path}.steps`, '장면에 행동이 없습니다', 'steps 에 1개 이상(가만히 있으려면 wait)'); continue; }
    const from = timeline.length;
    if (first.some((c) => c.id === scene.id)) fail('BAD_PARAM', `${path}.id`, `장면 id 가 겹칩니다: ${scene.id}`, '장면마다 다른 id');
    first.push({ id: scene.id ?? `cut${n + 1}`, step: from });
    for (const [k, asked] of scene.steps.entries()) {
      const at = `${path}.steps[${k}]`, step = fitStep(asked, actors, assets, isActed(plan.world), (from, to) => swapped.push({ path: at, actor: asked.actor, from, to }));
      if (!VERBS[step.do]) fail('UNKNOWN_VERB', `${at}.do`, `지원하지 않는 행동: ${step.do}`, `사용 가능: ${Object.keys(VERBS).join(', ')}`, suggest(step.do, [...Object.keys(VERBS), ...new Set(Object.values(CATALOG).flat().map((r) => r.id))]));
      else for (const key of Object.keys(step)) if (!['actor', 'do', 'id', 'after', 'at', 'delay', 'parallel', ...paramsOf(step.do, plan.world)].includes(key)) fail('UNSUPPORTED_FIELD', `${at}.${key}`, `${step.do} 는 ${key} 값을 지원하지 않습니다`, `사용 가능: ${paramsOf(step.do, plan.world).join(', ')}`);
      const who = actors.find((a) => a.id === [step.actor].flat()[0]);
      if (step.do === 'action' && who) {
        const cid = who.master.split('@')[0], ids = [...CATALOG[cid].map((r) => r.id), ...(isActed(plan.world) ? actRows(cid).map((r) => r.id) : []), ...motionIds(assets, cid)];
        if (!ids.includes(step.action)) fail('UNKNOWN_ACTION', `${at}.action`, `${who.id} 에 없는 동작: ${step.action}`, `사용 가능: ${ids.join(', ')}`, suggest(step.action, ids));
      }
      if (step.do === 'expression' && !EXPRESSION_LIST.some(([id]) => id === step.name)) fail('UNKNOWN_EXPRESSION', `${at}.name`, `없는 표정: ${step.name}`, `사용 가능: ${EXPRESSION_LIST.map(([id]) => id).join(', ')}`, suggest(step.name, EXPRESSION_LIST.map(([id]) => id)));
      const pause = k === 0 ? carry + (scene.pause ?? timing.pause) : 0;
      map.push(at);
      timeline.push({ ...step, ...(pause ? { delay: Math.round(((step.delay ?? 0) + pause) * 1000) / 1000 } : {}) });
    }
    carry = scene.hold ?? timing.hold;

    const to = timeline.length - 1;
    if (scene.transition !== undefined && !(scene.transition in TRANSITIONS)) fail('UNSUPPORTED_TRANSITION', `${path}.transition`, `지원하지 않는 장면 전환: ${scene.transition}`, `사용 가능: ${Object.keys(TRANSITIONS).join(', ')}`, suggest(scene.transition, Object.keys(TRANSITIONS)));
    only(scene.camera, ['preset', 'azimuth', 'fill', 'subjects', 'tight'], `${path}.camera`);
    film.push({ from, to, ...(scene.story?.together ? { together: true } : {}), act: scene.story?.act ?? null, beat: scene.beat ?? 'action', ...(scene.camera?.subjects || scene.story ? { subjects: [...new Set([...(scene.camera?.subjects ?? [scene.story.who, scene.story.target].flat().filter(Boolean))])] } : {}), props: [...new Set([scene.story?.prop, ...(scene.camera?.subjects ?? [])].filter((k) => k && !actors.some((a) => a.id === k)))] });
    // 한 CUT 안에서 이어지는 행동들(parts): 카메라가 행동마다 그 사람을 따라가게 구간을 나눠 준다. CUT 경계는 그대로다
    const parts = (scene.parts ?? []).filter((p) => Number.isInteger(p?.step) && p.step > 0 && p.step < scene.steps.length).sort((a, b) => a.step - b.step);
    for (const [k, p] of (scene.parts ?? []).entries()) only(p, ['step', 'act', 'who', 'target', 'prop', 'together'], `${path}.parts[${k}]`);
    if (parts.length) { film.at(-1).to = from + parts[0].step - 1; for (const [k, p] of parts.entries()) film.push({ from: from + p.step, to: k + 1 < parts.length ? from + parts[k + 1].step - 1 : to, act: p.act ?? null, beat: scene.beat ?? 'action', part: true, ...(p.together ? { together: true } : {}), subjects: [...new Set([p.who, p.target].flat().filter(Boolean))], props: [p.prop].filter(Boolean) }); }
    const preset = scene.camera?.preset ?? TRANSITIONS[scene.transition];
    if (scene.camera?.preset && !PRESETS[scene.camera.preset]) fail('BAD_PARAM', `${path}.camera.preset`, `없는 카메라: ${scene.camera.preset}`, `사용 가능: ${Object.keys(PRESETS).join(', ')}`, suggest(scene.camera.preset, Object.keys(PRESETS)));
    if (preset) overrides.push({ from, to, ...scene.camera, preset });
    for (const [k, s] of (scene.sfx ?? []).entries()) {
      only(s, ['name', 'offset'], `${path}.sfx[${k}]`);
      if (!SFX.includes(s.name)) fail('UNKNOWN_SFX', `${path}.sfx[${k}].name`, `없는 효과음 이름: ${s.name}`, `사용 가능: ${SFX.join(', ')}`, suggest(s.name, SFX));
      sfx.push({ step: from, offset: s.offset ?? 0, name: s.name });
    }
    if (scene.bgm !== undefined) {
      only(scene.bgm, ['cue', 'mood', 'offset'], `${path}.bgm`);
      if (!BGM_CUES.includes(scene.bgm?.cue)) fail('BAD_PARAM', `${path}.bgm.cue`, `쓸 수 없는 값: ${scene.bgm?.cue}`, `사용 가능: ${BGM_CUES.join(', ')}`);
      if (scene.bgm?.mood !== undefined && !BGM_MOODS.includes(scene.bgm.mood)) fail('BAD_PARAM', `${path}.bgm.mood`, `쓸 수 없는 값: ${scene.bgm.mood}`, `사용 가능: ${BGM_MOODS.join(', ')}`);
      bgm.push({ step: from, offset: scene.bgm?.offset ?? 0, cue: scene.bgm?.cue, ...(scene.bgm?.mood ? { mood: scene.bgm.mood } : {}) });
    }
  }
  if (errors.length) return { ok: false, errors, spec: null };
  const spec = {
    schema: DIRECTOR_SCHEMA, ...(plan.universe ? { universe: plan.universe } : {}), meta: { fps: 24, ...plan.meta }, background: plan.background ?? null, ...(plan.world ? { world: plan.world } : {}),
    actors, props: plan.props ?? [], timeline, ...(overrides.length ? { camera: { overrides } } : {}), ...(plan.world?.film ? { film } : {}),
  };
  return { ok: true, errors: [], spec, sfx, bgm, map, first, swapped };
}

/**
 * 계획의 장면 하나 = Tracker CUT 하나. 전체를 한 장면으로 계산한 뒤 프레임 구간만 나누므로 위치·자세·표정·소품이 CUT 사이에서 이어진다.
 * 경계는 다음 장면의 첫 행동(카메라가 바뀌는 순간)이다. to 는 그 프레임을 포함한다.
 */
function cutRanges(first, steps, scene) {
  const { meta } = scene, total = Math.round(outputSeconds(scene) * meta.fps);
  const starts = first.map((c, i) => (i ? Math.round(steps[c.step].t0 * meta.fps) : 0));
  return first.map((c, i) => ({ id: c.id, from: starts[i], to: (starts[i + 1] ?? total) - 1 }));
}

/**
 * 계획 → 검증 → 장면. 연출 엔진의 오류는 계획의 위치로 바꿔 돌려준다.
 * @param opts.minSeconds {장면 id: 초} 내레이션이 있는 CUT 만 넣는다. 짧은 장면은 여운(hold)을 늘려 맞춘다. 무음이면 비워 둔다.
 */
export function compilePlan(plan, assets, { minSeconds = {}, draft = false } = {}) {
  const once = compileOnce(plan, assets, draft);
  if (!once.ok) return once;
  const fps = once.scene.meta.fps;
  const short = once.cuts.map((c) => Math.max(0, (minSeconds[c.id] ?? 0) - (c.to - c.from + 1) / fps));
  if (!short.some((x) => x > 0)) return once;
  const { duration: _fixed, ...meta } = plan.meta; // 고정 길이보다 음성 길이가 우선
  return compileOnce({ ...plan, meta, scenes: plan.scenes.map((s, i) => (short[i] ? { ...s, hold: Math.round(((s.hold ?? BEATS[s.beat]?.hold ?? 0) + short[i] + 0.05) * 1000) / 1000 } : s)) }, assets, draft);
}

function compileOnce(plan, assets, draft) {
  const made = planToSpec(plan, assets);
  if (!made.ok) return { ok: false, errors: made.errors, scene: null };
  const result = compile(made.spec, assets, { draft });
  if (!result.ok) {
    const errors = result.errors.map((e) => ({ ...e, path: e.path.replace(/^timeline\[(\d+)\]/, (_, i) => made.map[+i]).replace(/^actors\[/, 'cast[') }));
    return { ok: false, errors, scene: null };
  }
  const cuts = cutRanges(made.first, result.steps, result.scene);
  const bad = cuts.findIndex((c) => c.to <= c.from);
  if (bad >= 0) return { ok: false, scene: null, errors: [{ code: 'CUT_TOO_SHORT', path: `scenes[${bad}]`, message: `${cuts[bad].id} 의 길이가 없습니다`, fix: '다음 장면의 첫 행동에서 at·parallel 을 빼거나 이 장면의 행동을 늘리세요' }] };
  const events = [...result.events, ...made.sfx.map((s) => ({ type: 'sfx', t: Math.round((result.steps[s.step].t0 + s.offset) * 1000) / 1000, name: s.name })),
    ...made.bgm.map((b) => ({ type: 'bgm', t: Math.round((result.steps[b.step].t0 + b.offset) * 1000) / 1000, cue: b.cue, ...(b.mood ? { mood: b.mood } : {}) }))].sort((a, b) => a.t - b.t);
  return { ok: true, errors: [], steps: result.steps, scene: { ...result.scene, events, ...(isFilm(plan.world) ? { cutList: cuts.map(({ id, from, to }) => ({ id, from, to })) } : {}), ...(isFilm(plan.world) && plan.scenes.some((s) => s.light) ? { light: cuts.flatMap((c, i) => (plan.scenes[i].light ? [{ t: Math.round((c.from / result.scene.meta.fps) * 1000) / 1000, light: plan.scenes[i].light }] : [])) } : {}) }, spec: made.spec, cuts, camera: result.camera ?? null, ...(made.swapped.length ? { swapped: made.swapped } : {}) };
}

/** AI 연출 감독에게 줄 목록: 쓸 수 있는 MASTER 와 값만 */
export function catalog({ masters, registry }) {
  const cast = present(masters).map(([id, key]) => ({ id, key, master: masters.characters[key], human: isHumanoid(masters.characters[key]), robot: isRobot(key) }));
  const people = cast.filter((c) => c.human);
  // 자동으로 고를 수 있는 것은 PASS 뿐이다. except: 이 동작이 PASS 가 아닌 캐릭터
  const motions = Object.values(registry.motions?.clips ?? {}).map((m) => ({ id: m.id, name: m.name, category: m.category, dur: m.dur, loop: m.loop, except: people.filter((c) => motionGrade(registry, c.master, c.key, m.id) !== 'PASS').map((c) => c.key) }));
  const robot = cast.some((c) => c.robot);
  return {
    schema: PLAN_SCHEMA,
    characters: present(masters).map(([id, key]) => ({ id: key, master: `${id}@${masters.characters[key].version}`, human: isHumanoid(masters.characters[key]), actions: [...CATALOG[id], ...actRows(id)].map((r) => r.id) })),
    // 인간형 캐릭터가 함께 쓰는 동작
    motions: motions.filter((m) => m.except.length < people.length).map(({ except, ...m }) => ({ ...m, ...(except.length ? { except } : {}) })),
    backgrounds: Object.entries(registry.backgrounds).map(([id, b]) => ({ id, name: b.name, walk: b.walk, slots: Object.keys(b.slots ?? {}), furniture: b.placements.map((p) => `${p.id}:${p.asset}`), gates: Object.entries({ ...(b.gates ?? {}), ...(b.more?.gates ?? {}) }).map(([k, g]) => `${k}→${g.to.join('.')}`) })),
    props: Object.entries(registry.props).map(([id, p]) => ({ id, name: p.name })),
    verbs: Object.entries(VERBS).filter(([, v]) => cast.some((c) => canDo(v.who, c)) && (v.who !== 'quad' || robot || v.acting)).map(([id, v]) => ({ id, name: v.name, who: v.who, params: paramsOf(id, true).filter((p) => p !== 'allowWarning'), ...(WORLD_VERBS[id] ? { world: true } : {}) })),
    world: { time: TIMES, weather: WEATHERS, season: SEASONS, states: STATES, effects: Object.keys(EFFECTS) },
    expressions: EXPRESSION_LIST.map(([id, name]) => ({ id, name })),
    cameraPresets: Object.entries(PRESETS).map(([id, p]) => ({ id, name: p.name })),
    transitions: Object.keys(TRANSITIONS), beats: Object.keys(BEATS), sfx: SFX, bgm: { cues: BGM_CUES, moods: BGM_MOODS },
  };
}

/** 구조화 출력(도구 입력) 제약에 쓰는 JSON Schema. 목록은 catalog() 에서 가져온다. */
export function planJsonSchema(c, universe = null) {
  const str = (values) => ({ type: 'string', ...(values ? { enum: values } : {}) });
  const num = { type: 'number' }, pair = { type: 'array', items: num, minItems: 2, maxItems: 2 };
  const obj = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
  const list = (items) => ({ type: 'array', items });
  const params = { to: pair, speed: num, target: str(), distance: num, gait: str(['walk', 'run']), with: str(), duration: num, prop: str(), point: { type: 'array', items: num, minItems: 3, maxItems: 3 }, action: str([...new Set([...c.characters.flatMap((x) => x.actions), ...c.motions.map((m) => m.id)])]), name: str(c.expressions.map((x) => x.id)), from: str(), time: num,
    intensity: num, repeat: num, fade: num, expression: str(c.expressions.map((x) => x.id)), legs: num, catch: { type: 'boolean' }, fail: { type: 'boolean' }, style: str(DRIVE_STYLES),
    on: str(), at_on: pair, seat: num, arc: num, other: str(), into: str(), level: num, left: num, slow: { type: 'boolean' }, gate: str(), blend: num, power: num, rate: num, bites: num, finish: { type: 'boolean' }, kind: str(c.world.effects), set: obj(Object.fromEntries(Object.keys(c.world.states).map((k) => [k, num]))), condition: list(str(Object.keys(CONDITIONS))) };
  const common = { actor: { anyOf: [str(), list(str())] }, id: str(), after: str(), at: num, delay: num, parallel: { type: 'boolean' } };
  const step = { anyOf: c.verbs.map((v) => obj({ ...common, do: { const: v.id }, ...Object.fromEntries(v.params.map((p) => [p, params[p]])) }, ['actor', 'do'])) };
  return {
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    ...obj({
      schema: { const: PLAN_SCHEMA },
      meta: obj({ id: str(), title: str(), fps: num, width: num, height: num, duration: num }, ['id']),
      background: str(c.backgrounds.map((b) => b.id)),
      world: obj({ time: str(Object.keys(c.world.time)), weather: str(Object.keys(c.world.weather)), season: str(Object.keys(c.world.season)), lights: str(['auto', 'on', 'off']), sets: list(str(c.backgrounds.map((b) => b.id))), view: num, exposure: num, focus: num, look: str(['studio', 'cinema']), decor: str(['rich', 'basic']), acting: str(['full', 'basic']), film: str(['cinematic', 'basic']), paint: { type: 'object', additionalProperties: str() } }),
      cast: list(obj({ id: str(), character: str(c.characters.map((x) => x.id)), pos: pair, yaw: num, set: str(c.backgrounds.map((b) => b.id)), condition: list(str(Object.keys(CONDITIONS))) }, ['id', 'character'])),
      props: list(obj({ id: str(), asset: str(c.props.map((p) => p.id)), pos: { type: 'array', items: num, minItems: 3, maxItems: 3 }, rotation: { type: 'array', items: num }, level: num, paint: { type: 'object', additionalProperties: str() }, heldBy: obj({ actor: str(), at: str(['hand_L', 'hand_R', 'both', 'mouth', 'eyes', 'forehead']) }, ['actor']), set: str(c.backgrounds.map((b) => b.id)) }, ['id', 'asset'])),
      scenes: list(obj({
        id: str(), beat: str(c.beats), note: str(), pause: num, hold: num, transition: str(c.transitions),
        camera: obj({ preset: str(c.cameraPresets.map((p) => p.id)), azimuth: num, fill: num, subjects: list(str()), tight: { type: 'boolean' } }),
        sfx: list(obj({ name: str(c.sfx), offset: num }, ['name'])),
        bgm: obj({ cue: str(c.bgm.cues), mood: str(c.bgm.moods), offset: num }, ['cue']),
        story: obj({ act: str(), who: list(str()), target: str(), prop: str() }), light: str(lightsOf(universe)),
        steps: list(step),
      }, ['steps'])),
    }, ['schema', 'meta', 'cast', 'scenes']),
  };
}
