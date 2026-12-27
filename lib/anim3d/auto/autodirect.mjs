// 자동 연출: 이야기 구조(globloani.story/1) → 연출 계획(globloani.plan/1). AI 를 쓰지 않는다. 정해진 계산량(WORK) 안에서 여러 배치를 견주므로 기계가 느리거나 바빠도 같은 이야기는 같은 계획이 된다.
// 행동 하나를 CUT 하나로 풀고(RECIPES), 자리·동작 후보를 바꿔 가며 빠른 계산으로 확인해 문제가 있는 CUT 만 다른 방법으로 바꾼다.
// 동작은 품질 등급표를 보고 고른다: PASS 먼저, PASS 가 없을 때만 WARNING(검수 표시), FAIL 은 쓰지 않는다. 등급이 없는 기본 동작은 미검증으로 남긴다.
import { Quaternion, Vector3 } from 'three';
import { compilePlan, PLAN_SCHEMA } from '../engine/plan.mjs';
import { motionGrade } from '../engine/director.mjs';
import { CATALOG } from '../engine/library.mjs';
import { CHAR_KEY, createEvaluator } from '../engine/stage.mjs';
import { isHumanoid } from '../engine/mocap.mjs';
import { backgroundOf, floorBlocks, nearestOpen, SEASONS, solidBoxes, TIMES, WEATHERS } from '../engine/world.mjs';
import { isActed } from '../engine/acting.mjs';
import { isFilm } from '../engine/cinematography.mjs';
import { movesOf, PERSONA, respond, tint } from '../engine/persona.mjs';
import { ACTS, DRAMA, FEELING, FOOD, MANY, STORY_SCHEMA, wordsOf } from './story.mjs';
import { settle, VESSEL } from './brief.mjs';
import { LIQUID } from '../engine/builtin.mjs';
import { connect, lightName, PACKS } from '../engine/registry.mjs';
import { inspect, TIMING } from './precheck.mjs';
import { lightFor } from '../engine/mood.mjs';
import { CONDITIONS, conditionOff, conditionSet } from '../engine/condition.mjs';
import { calmly, finale, genreOf, GENRES } from './genre.mjs';
import { isRobot } from '../engine/characters.mjs';

/** 뜻 → 동작. human 은 등록된 동작 가운데 고른 후보(앞이 우선), basic 은 등급이 없는 기본 동작(후보가 모두 막혔을 때), quad 는 네발 캐릭터 동작 */
export const MEANINGS = {
  happy: { human: ['m_overjoyed', 'm_happy_bounce', 'm_jumping_jack', 'm_cheer_jump', 'm_cheer_up', 'm_cheer_hop'], basic: 'laugh', quad: 'joy', face: 'happy' },
  laugh: { human: ['m_laugh_big', 'm_giggle', 'm_laugh_back', 'm_laugh_knee', 'm_laugh_wild'], basic: 'laugh', quad: 'joy', face: 'happy' },
  cry: { human: ['m_wail', 'm_sob'], basic: 'cry', quad: 'earsDown', face: 'cry' },
  sad: { human: ['m_sad', 'm_upset', 'm_mope', 'm_talk_sad'], basic: 'cry', quad: 'earsDown', face: 'sad' },
  angry: { human: ['m_fists_anger', 'm_argue', 'm_talk_angry_hands', 'm_idle_angry'], basic: 'angry', quad: 'recoil', face: 'angry' },
  afraid: { human: ['m_scared', 'm_duck_hide', 'm_idle_nervous'], basic: 'recoil', quad: 'recoil', quadAct: 'cower', face: 'scared' },
  surprise: { human: [], basic: 'recoil', basicAct: 'gasp', quad: 'recoil', face: 'surprise' },
  shiver: { human: ['m_shiver', 'm_freeze_cold'], basic: 'recoil', quad: 'earsDown', quadAct: 'cower', face: 'tired' },
  proud: { human: ['m_wait_strong', 'm_flex'], basic: 'wave', quad: 'earsUp', face: 'satisfied' },
  tease: { human: ['m_mime_monkey', 'm_giggle'], basic: 'laugh', quad: 'joy', face: 'playful' },
  dance: { human: ['m_dance_twist', 'm_dance_charleston', 'm_dance_footwork', 'm_dance_whirl', 'm_dance_wild', 'm_dance_cool', 'm_dance_silly'], basic: 'laugh', quad: 'joy', face: 'happy' },
  greet: { human: ['m_wave_hello'], basic: 'wave', quad: 'tilt', face: 'smile' },
  sorry: { human: [], basic: 'bow', quad: 'bow', quadAct: 'cower', face: 'disappointed' },
  stumble: { travel: true, human: ['m_walk_drunk', 'm_walk_stumble'], basic: 'recoil', quad: 'recoil', face: 'flustered' },
  fall: { travel: true, human: ['m_fall_face', 'm_slip_banana', 'm_rug_pull'], basic: 'fall', quad: 'lie', face: 'surprise' },
  helpup: { human: ['m_comfort_one', 'm_talk_gesture'], humanAct: 'lend', basic: 'bow', quad: 'sniff', quadAct: 'nuzzle', face: 'smile' },
  comfort: { human: ['m_comfort_one', 'm_comfort_both'], basic: 'nod', quad: 'sniff', quadAct: 'nuzzle', face: 'smile' },
  scold: { human: ['m_scold_stare', 'm_argue', 'm_talk_angry'], basic: 'angry', quad: 'recoil', face: 'angry' },
  quarrelA: { human: ['m_quarrel_a', 'm_argue'], basic: 'angry', quad: 'recoil', face: 'angry' },
  quarrelB: { human: ['m_quarrel_b', 'm_argue'], basic: 'angry', quad: 'recoil', face: 'angry' },
  scare: { human: ['m_mime_bear', 'm_mime_ghost', 'm_mime_dinosaur'], basic: 'jump', quad: 'joy', face: 'playful' },
  sneak: { travel: true, human: ['m_walk_stealth', 'm_walk_creep', 'm_walk_tiptoe'], basic: null, quad: null, face: 'suspicious' },
  highfive: { human: ['m_high_five', 'm_slap_hands'], basic: 'clap', quad: 'joy', face: 'happy' },
  yawn: { human: ['m_yawn'], basic: 'shake', quad: 'bow', quadAct: 'shakeoff', face: 'tired' },
  stretch: { human: ['m_stretch', 'm_yawn'], basic: 'shake', quad: 'bow', face: 'tired' },
  clean: { human: ['m_sweep', 'm_mop', 'm_push_broom'], basic: 'bow', quad: 'sniff', face: 'default' },
  search: { human: ['m_look_around', 'm_search_ground'], basic: 'lookback', quad: 'sniff', face: 'suspicious' },
  hide: { human: ['m_duck_hide'], basic: 'crouch', quad: 'earsDown', quadAct: 'cower', face: 'scared' },
  dust: { human: ['m_dust_off'], basic: 'shake', quad: 'bow', quadAct: 'shakeoff', face: 'default' },
  wash: { human: ['m_wash_body', 'm_dust_off'], basic: 'shake', quad: 'bow', quadAct: 'shakeoff', face: 'smile' },
  // 연기 단계에서만
  bashful: { human: [], basic: 'bow', basicAct: 'bashful', quad: 'bow', quadAct: 'tilt', face: 'flustered' },
  worry: { human: [], basic: 'nod', basicAct: 'fret', quad: 'tilt', quadAct: 'peek', face: 'scared' },
  moved: { human: [], basic: 'nod', basicAct: 'moved', quad: 'joy', quadAct: 'nuzzle', face: 'smile' },
  think: { human: [], basic: 'lookback', basicAct: 'think', quad: 'tilt', face: 'default' },
  ignore: { human: [], basic: 'shake', quad: 'earsDown', quadAct: 'snub', face: 'sulky' },
  hesitate: { human: [], basic: 'nod', basicAct: 'hesitate', quad: 'tilt', quadAct: 'peek', face: 'default' },
  talk: { human: ['m_talk_gesture', 'm_talk_happy', 'm_talk_excited'], basic: 'nod', basicAct: 'chat', quad: 'tilt', face: 'smile' },
  clap: { human: [], basic: 'clap', quad: 'joy', face: 'happy' },
  phone: { human: [], basic: 'nod', basicAct: 'phone', quad: 'tilt', face: 'smile' },
  jump: { human: ['m_jump_high', 'm_jump_twist'], basic: 'jump', quad: 'jump', face: 'playful' },
  hop: { human: ['m_hopscotch', 'm_happy_bounce'], basic: 'jump', quad: 'joy', face: 'playful' },
};
/** 자동 연출이 고를 수 있는 모션 캡처 동작: 새 캐릭터를 등록할 때 이것만 점검하면 된다 */
export const motionsUsed = () => [...new Set([...Object.values(MEANINGS).flatMap((m) => m.human ?? []), ...Object.values(PERSONA).flatMap((p) => Object.values(p.moves ?? {}).flat())])];
/** 효과음 [이름, 시각(초)]: 이름과 시각만 적는다 */
const SOUND = { play: [['boing', 0.6]], steal: [['whoosh', 0.3], ['squeak', 1.2]], help: [['whoosh', 0.1], ['pop', 1.2]], push: [['pop', 0.8]], bump: [['thud', 0.6]], fall: [['whoosh', 0.3]], drop: [['gasp', 0.2], ['thud', 0.7]], throw: [['whoosh', 0.7]], kick: [['pop', 0.6]], eat: [['crunch', 0.9], ['gulp', 1.8]], drink: [['gulp', 0.8]], celebrate: [['ding', 0.2], ['giggle', 0.8]], laugh: [['giggle', 0.2]], cry: [['sad_trombone', 0.3]], sad: [['sad_trombone', 0.3]], surprise: [['gasp', 0.1]], afraid: [['gasp', 0.1]], scare: [['boing', 1.2], ['gasp', 1.4]], hug: [['ding', 0.6]], pet: [['ding', 0.8]], give: [['ding', 1.4]], enter: [['step', 0.3]], chase: [['step', 0.2]], flee: [['whoosh', 0.1]], jump: [['boing', 0.2]], show: [['ding', 0.3]], highfive: [['pop', 1]] };
const HOSTILE = new Set(['steal', 'push', 'scare', 'tease', 'scold', 'chase', 'bump', 'topple', 'tug']);
const TENDER = new Set(['pet', 'comfort', 'hug', 'moved', 'worry', 'nuzzle', 'apologize', 'wipe']); // 감동 장면: 서두르지 않고 여운을 남긴다
const LOW = new Set(['afraid', 'cry', 'sad', 'shiver']);
/** 꼭 상대를 보며 하는 행동(놀리기·자랑·웃음은 화면을 향해 열어도 읽힌다) */
const TOWARD = new Set(['scold', 'argue', 'talk', 'comfort', 'highfive', 'greet', 'apologize']);
const HOLD = new Set(['scare', 'show', 'tease', 'surprise', 'angry', 'scold']); // 연기 장면: 동작 한가운데서 잠깐 멈춰 포즈를 읽힌다
const HAPPY_END = new Set(['celebrate', 'laugh', 'hug', 'pet', 'dance', 'highfive']);

const nfd = (s) => s.normalize('NFD');
const near = (a, b) => { const x = nfd(a), y = nfd(b); let n = 0; while (n < x.length && x[n] === y[n]) n++; return n / Math.min(Math.max(x.length, 1), Math.max(y.length, 1)); };
/** 한국어 설명으로 346종 가운데 동작을 찾는다. FAIL 은 결과에서 빠지고, PASS 가 앞에 온다 */
export function searchMotions(text, { registry, masters }, key) {
  const master = masters.characters[key];
  if (!master) return [];
  const ask = String(text ?? '').split(/\s+/).map((w) => w.replace(/[^가-힣A-Za-z0-9_]/g, '').replace(/(에게|한테|으로|에서|을|를|이|가|은|는|의|에|로)$/, '')).filter(Boolean);
  const rank = { PASS: 0, UNVERIFIED: 1, WARNING: 2 };
  const pool = isHumanoid(master) ? Object.values(registry.motions?.clips ?? {}).map((m) => ({ id: m.id, name: m.name, category: m.category, dur: m.dur, loop: m.loop, grade: motionGrade(registry, master, key, m.id) })) : [];
  const id = Object.keys(CHAR_KEY).find((k) => CHAR_KEY[k] === key);
  pool.push(...CATALOG[id].filter((r) => !r.move && !r.prop && !r.followNoob).map((r) => ({ id: r.id, name: r.name ?? r.id, category: '기본', dur: r.dur, loop: Boolean(r.loop), grade: 'UNVERIFIED' })));
  return pool.filter((m) => m.grade !== 'FAIL').map((m) => {
    if (m.id === text) return { ...m, score: 1 };
    const parts = m.name.split(/\s+/).map((w) => w.replace(/[^가-힣A-Za-z0-9]/g, '').replace(/(을|를|에|로)$/, '').replace(/(하기|기)$/, '')).filter(Boolean);
    let got = 0, all = 0;
    for (const p of parts) { const w = p.length; all += w; const best = Math.max(0, ...ask.map((a) => near(a.replace(/(한다|하고|하며|하는|했다)$/, ''), p))); if (best >= 0.75) got += w * best; }
    return { ...m, score: all ? got / all : 0 };
  }).filter((m) => m.score >= 0.6).sort((a, b) => rank[a.grade] - rank[b.grade] || b.score - a.score);
}

const say = (id) => wordsOf(id)?.find((w) => /[가-힣]/.test(w)) ?? id;
const r2 = (x) => Math.round(x * 100) / 100;

/** 세계관의 규칙(쓰지 않는 행동)과 등록한 캐릭터가 하지 못하는 행동을 할 수 있는 행동으로 바꾼다. 줄거리(누가 누구에게)는 그대로다 */
const NO_HANDS = { give: 'show', take: 'covet', throw: 'kick', pet: 'nuzzle', hug: 'nuzzle', comfort: 'nuzzle', push: 'bump', highfive: 'greet', drink: 'eat', wipe: 'nuzzle', show: 'play', scold: 'angry' };
function abilities(story, rules, { masters }) {
  return story.beats.map((b) => {
    const who = [b.who].flat()[0], pack = PACKS.get(who), quad = masters.characters[who] && !isHumanoid(masters.characters[who]), bare = masters.characters[who]?.virtual?.includes('wrist_R') && !quad;
    const act = [pack?.motion?.acts, bare ? NO_HANDS : null, rules.instead].reduce((a, table) => table?.[a] ?? a, b.act);
    return act === b.act || (!ACTS[act]) || (ACTS[act].needs ?? []).some((n) => !b[n]) ? b : { ...b, act, was: b.act };
  });
}

/** 한 영상에 담을 수 있는 양: CUT 수, 행동 하나에 드는 가장 짧은 시간(초), 행동 수의 상한(만들 단계 수와 계산량을 지킨다) */
export const CAPACITY = { cuts: 20, perAction: 1.25, actions: 30 };
export const actionLimit = (seconds) => Math.min(CAPACITY.actions, Math.max(MANY, Math.floor(seconds / CAPACITY.perAction)));
const HANDS = new Set(['wear', 'doff', 'peek', 'reach', 'swap', 'pour', 'drink']);
/** 같은 사람이 다른 행동과 함께 짓는 표정(웃으면서 따른다). 따로 떼어 순서대로 보여 주지 않고 겹친다 */
const OVERLAY = { laugh: 'happy', celebrate: 'happy', cry: 'cry', sad: 'sad', angry: 'angry', surprise: 'surprise', afraid: 'scared', worry: 'flustered', tease: 'playful' };

/** 이야기 구조의 형식 검사. 없는 이름은 여기서 돌려보낸다 */
export function checkStory(story, { registry, masters }) {
  const errors = [], fail = (path, message, fix) => errors.push({ code: 'BAD_STORY', path, message, fix });
  const known = Object.keys(masters.characters), cast = (story.cast ?? []).map((c) => (typeof c === 'string' ? c : c?.character));
  if (story.schema !== STORY_SCHEMA) fail('schema', `schema 는 ${STORY_SCHEMA} 여야 합니다`, '');
  for (const [i, c] of cast.entries()) if (!known.includes(c)) fail(`cast[${i}]`, `없는 캐릭터: ${c}`, `사용 가능: ${known.join(', ')}`);
  if (!cast.length) fail('cast', '등장 캐릭터를 찾지 못했습니다', `이야기에 캐릭터 이름을 적으세요: ${known.map(say).join(', ')}`);
  if (cast.length > 4) fail('cast', `등장 캐릭터는 4명까지입니다(${cast.length}명)`, '');
  if (story.background && !registry.backgrounds[story.background]) fail('background', `없는 배경: ${story.background}`, `사용 가능: ${Object.keys(registry.backgrounds).join(', ')}`);
  for (const [k, table] of [['time', TIMES], ['weather', WEATHERS], ['season', SEASONS]]) if (story.world?.[k] !== undefined && !table[story.world[k]]) fail(`world.${k}`, `쓸 수 없는 값: ${story.world[k]}`, Object.keys(table).join(', '));
  if (!Array.isArray(story.beats) || !story.beats.length) fail('beats', '이야기에서 행동을 찾지 못했습니다', '누가 무엇을 하는지 한 문장씩 적으세요. 예: 뉴비가 구비에게 공을 준다.');
  const count = Array.isArray(story.beats) ? story.beats.length : 0, cuts = story.cutList?.length ?? count, end = story.meta?.seconds?.[1] ?? 25, kind = (p) => story.items?.[p] ?? p;
  // CUT 수와 행동 수는 따로 본다. 행동은 여러 개가 한 CUT 에 들어갈 수 있고, 한도는 영상 길이에 맞춰 늘어난다
  if (cuts > CAPACITY.cuts) fail('cuts', `CUT 이 너무 많습니다(${cuts}개)`, `한 영상에는 CUT ${CAPACITY.cuts}개까지 넣을 수 있습니다. 이어지는 CUT 을 합쳐 주세요`);
  else if (cuts > Math.floor(end / TIMING.cutMin) && cuts > MANY) fail('cuts', `${end}초에 CUT ${cuts}개는 너무 짧습니다`, `CUT 하나에 ${TIMING.cutMin}초가 필요합니다. 길이를 ${Math.ceil(cuts * TIMING.cutMin)}초 이상으로 적거나 CUT 을 합쳐 주세요`);
  if (count > actionLimit(end)) fail('beats', `${end}초 영상에 넣을 수 있는 행동은 ${actionLimit(end)}개까지입니다(지금 CUT ${cuts}개, 행동 ${count}개)`, actionLimit(60) >= count ? `길이를 ${Math.ceil(count * CAPACITY.perAction)}초 이상으로 적으면 그대로 만들 수 있습니다` : '영상을 두 편으로 나눠 주세요');
  for (const [i, b] of (Array.isArray(story.beats) ? story.beats : []).entries()) {
    const who = [b?.who].flat();
    for (const k of [b?.other, b?.into, b?.also].flat().filter(Boolean)) if (!registry.props[kind(k)]) fail(`beats[${i}]`, `없는 소품: ${k}`, '');
    if (b?.act === 'swap' && !b.other) fail(`beats[${i}].other`, '자리를 바꿀 물건 두 개가 필요합니다', '예: 햄버거와 당근의 위치를 바꾼다');
    if (b?.act === 'pour' && ![b.into].flat().filter(Boolean).length) fail(`beats[${i}].into`, '음료를 따를 컵이 필요합니다', '예: 병을 들고 컵에 음료를 따른다');
    for (const c of HANDS.has(b?.act) ? who.filter((x) => masters.characters[x] && !isHumanoid(masters.characters[x])) : []) fail(`beats[${i}]`, `${say(c)} 는 손이 없어 "${ACTS[b.act].name}" 을 할 수 없습니다`, '사람 캐릭터가 하도록 적어 주세요');
    if (['wear', 'doff'].includes(b?.act) && b.target && masters.characters[b.target] && !isHumanoid(masters.characters[b.target])) fail(`beats[${i}].target`, `${say(b.target)} 의 얼굴에는 안대를 씌울 수 없습니다`, '사람 캐릭터에게 씌워 주세요');
    if (b?.act === 'drink' && !VESSEL.has(kind(b.prop))) fail(`beats[${i}].prop`, `마실 수 있는 컵이 아닙니다: ${b.prop ?? '없음'}`, '컵이나 음료를 적어 주세요');
    if (b?.act === 'eat' && !b.try && b.prop && registry.props[kind(b.prop)] && !FOOD.includes(kind(b.prop)) && !registry.props[kind(b.prop)].eat) fail(`beats[${i}].prop`, `먹는 물건이 아닙니다: ${registry.props[kind(b.prop)].name ?? b.prop}`, `먹을 수 있는 것: ${FOOD.map((f) => registry.props[f]?.name).filter(Boolean).join(', ')}`);
    if (b?.act !== 'motion' && !ACTS[b?.act]) fail(`beats[${i}].act`, `없는 행동: ${b?.act}`, `사용 가능: ${Object.keys(ACTS).join(', ')}, motion`);
    for (const c of [...who, ...(b?.target ? [b.target] : [])]) if (!cast.includes(c)) fail(`beats[${i}]`, `등장인물에 없는 이름: ${c}`, cast.join(', '));
    if (b?.prop && !registry.props[kind(b.prop)]) fail(`beats[${i}].prop`, `없는 소품: ${b.prop}`, `사용 가능: ${Object.keys(registry.props).join(', ')}`);
    for (const need of ACTS[b?.act]?.needs ?? []) if (!b[need] && !(need === 'target' && b.act === 'chase' && b.prop)) fail(`beats[${i}].${need}`, `"${ACTS[b.act].name}" 의 ${need === 'prop' ? '물건' : '상대'}을 알 수 없습니다${b.note ? `: ${b.note}` : ''}`, need === 'prop' ? '무엇인지 문장에 적으세요' : '누구에게 하는지 문장에 적으세요');
  }
  for (const [i, m] of (story.states ?? []).entries()) {
    for (const w of [m?.who ?? []].flat()) if (!cast.includes(w)) fail(`states[${i}].who`, `등장인물에 없는 이름: ${w}`, cast.join(', '));
    for (const n of [m?.set ?? [], m?.off ?? []].flat()) if (!CONDITIONS[n]) fail(`states[${i}]`, `없는 상태: ${n}`, `사용 가능: ${Object.keys(CONDITIONS).join(', ')}`);
  }
  return errors;
}

// ── 행동 → 여러 단계 ────────────────────────────────────────────────────
// c: 연출 상태(누가 무엇을 들고 있나, 누가 넘어져 있나, 누가 괴롭혔나). c.v 는 이 CUT 의 몇 번째 방법인가.
/** 앞 본동작과 함께 한다. delay 는 그 본동작이 시작한 뒤의 초 */
const together = (step, delay) => ({ ...step, parallel: true, ...(delay ? { delay: r2(delay) } : {}) });
const face = (actor, name, delay) => together({ actor, do: 'expression', name }, delay);
const assetsClip = (c, id) => c.assets.registry.motions?.clips?.[id];
const RECIPES = {
  play(c, e) {
    const [a, ...rest] = e.who, p = e.prop;
    if (p === 'ball' && c.holder.ball === a && !c.v) return [...c.others(e.who).slice(0, 1).map((o) => ({ actor: a, do: 'flee', from: o, distance: 1 })), { actor: a, do: 'drop', prop: p }, face(a, 'happy', 0.4), { actor: a, do: 'chase', prop: p }, face(a, 'happy', 1), c.act(a, 'happy', 1.2)]; // 이미 들고 있으면 떨어뜨렸다가 다시 문다
    if (p === 'ball' && !c.holder.ball) { c.holder.ball = c.v < 2 ? a : null; return [{ actor: a, do: 'expression', name: 'happy', duration: 0.4 }, together({ actor: a, do: 'bump', prop: p }), face(a, 'happy', 0.55), ...(c.v < 2 ? [c.quick ? together({ actor: a, do: 'chase', prop: p }, 1.5) : { actor: a, do: 'chase', prop: p }, face(a, 'happy', c.quick ? 2.5 : 1)] : [c.act(a, 'happy', 1.6)]), ...rest.map((o) => together(c.act(o, 'happy', 2)))]; }
    if (e.target && c.v < 1) return [{ actor: a, do: 'pursue', target: e.target, legs: 2 }, c.act(a, 'laugh', 1.4)];
    return c.all(e.who, p && c.holder[p] === a ? 'happy' : 'hop', 2.2);
  },
  steal(c, e) {
    const [a] = e.who, p = e.prop, from = c.holder[p] ?? null;
    c.threat = { who: a, target: e.target };
    if (e.try) {
      const come = c.come(a, e.target, c.info[e.target].human ? 1.14 : 1.24, { sneak: c.v < 2 });
      return from === e.target ? [...(c.quick ? [{ actor: a, do: 'expression', name: 'suspicious', duration: 0.1 }] : come), { actor: a, do: 'take', from, prop: p, fail: true, ...c.apart(a, from, 'take', true) }] : [...come, c.act(a, 'search', 1.8), together(c.act(e.target, 'afraid', 1.4), 0.3)];
    }
    if (from === a) return [c.act(a, 'proud', 1.6)];
    c.holder[p] = a;
    return from ? [{ actor: a, do: 'take', from, prop: p, ...c.apart(a, from, 'take') }] : [{ actor: a, do: 'chase', prop: p }, face(a, 'playful', 0.3)];
  },
  help(c, e) {
    const [a] = e.who, t = c.acting && c.down.has(e.target) ? null : c.threat; // 넘어진 이를 일으키는 것이 먼저다
    if (t && t.who !== a && !c.down.has(t.who)) { // 괴롭히는 쪽을 막아선다
      c.pushed = t.who;
      return c.info[a].human && c.v < 3
        ? [{ actor: e.target, do: 'flee', from: t.who, distance: c.v % 2 ? 1.5 : 1 }, together({ actor: a, do: 'approach', target: t.who, gait: 'run', distance: c.film ? 1.02 : 0.92 }, 0.15), face(a, 'angry', 0.2), { actor: a, do: 'push', target: t.who, distance: [0.8, 0.6, 1][c.v % 3] }, face(e.target, 'surprise', 0.7)]
        : [{ actor: e.target, do: 'flee', from: t.who, distance: 1 }, { actor: a, do: 'bump', target: t.who }, face(e.target, 'surprise', 0.6)];
    }
    if (c.film && c.down.has(e.target) && c.info[a].human && c.info[e.target].human && c.v < 4) { c.down.delete(e.target); return [...c.come(a, e.target, [1.5, 1.6, 1.4, 1.75][c.v], { gait: 'run' }), { actor: a, do: 'helpup', target: e.target }, ...c.thank(e.target, a, 0.6).map((s) => (s.do === 'action' ? Object.fromEntries(Object.entries(s).filter(([k]) => k !== 'parallel' && k !== 'delay')) : s)), ...(c.threat && c.threat.who !== a && c.threat.who !== e.target ? [face(c.threat.who, 'flustered', 0.4)] : [])]; }
    if (c.down.has(e.target)) { c.down.delete(e.target); return [...c.come(a, e.target, 1.1, { gait: 'run' }), c.act(a, 'helpup', 2), ...(c.acting ? [...(c.info[e.target].human ? [together({ actor: e.target, do: 'stand' }, 0.5), ...(c.film && !c.thank(e.target, a).some((x) => x.do === 'action') ? [together({ actor: e.target, do: 'look', point: [r2(c.spots[a][0] * 0.5 + c.middle[0] * 0.5), 1, r2(c.middle[1] + 5)], duration: 1 }, 1.5)] : [])] : []), ...c.thank(e.target, a, c.info[e.target].human ? 0.3 : 0.9), ...(c.threat && c.threat.who !== a && c.threat.who !== e.target ? [face(c.threat.who, 'flustered', 0.4)] : [])] : [together({ actor: e.target, do: 'expression', name: 'smile' }, 0.8)])]; }
    return RECIPES.comfort(c, e);
  },
  comfort(c, e) {
    const [a] = e.who;
    if (c.info[a].human && !c.info[e.target].human && c.v < 2) return [{ actor: a, do: 'pet', target: e.target, duration: c.len(2) }];
    return [...c.come(a, e.target, 0.95 + 0.15 * c.v), c.act(a, 'comfort', 2), ...(c.acting ? c.thank(e.target, a, 0.9) : [face(e.target, 'smile', 0.8)])];
  },
  /** 닦아 주기: 손(네발은 몸)이 닿아 있는 동안 물기와 흙이 사라진다(상태는 states 의 off 가 지운다) */
  wipe(c, e) { const [a] = e.who; if (!c.info[a].human) return c.acting ? [{ actor: a, do: 'nuzzle', target: e.target, duration: c.len(2.4) }, face(e.target, 'smile', 1)] : RECIPES.comfort(c, e); if (!c.info[e.target].human && c.v < 2) return [{ actor: a, do: 'pet', target: e.target, duration: c.len(2.4) }]; return [...c.come(a, e.target, 0.95 + 0.15 * c.v), c.act(a, 'comfort', 2.2), ...(c.acting ? c.thank(e.target, a, 0.9) : [face(e.target, 'smile', 0.8)])]; },
  wash(c, e) { return c.all(e.who, 'wash', 2.4); },
  shakeoff(c, e) { return c.all(e.who, 'dust', 1.8); },
  stumble(c, e) { return c.all(e.who, 'stumble', 1.3); },
  fall(c, e) {
    const steps = [];
    for (const [i, a] of e.who.entries()) {
      const mine = Object.keys(c.holder).find((p) => c.holder[p] === a), at = steps.length;
      if (e.prop && ['banana_peel', 'puddle'].includes(e.prop) && c.info[a].human && (c.v < 2 || c.film)) steps.push({ actor: a, do: 'slip', prop: c.ids[e.prop] });
      else {
        if (e.stumble && !i) { // 옆 사람 쪽으로 휘청거리지 않게 바깥쪽으로 돌아서며 비틀거린다
          const [x, z] = c.spots[a], out = Math.sign(x - c.middle[0]) || 1;
          steps.push({ actor: a, do: 'look', point: [r2(x + out * 4), 1, r2(z + (c.v % 2 ? 1 : 0))], duration: 0.8 }, together(c.act(a, 'stumble', 0.7), 0.25));
        }
        const rush = c.lunged === a && c.assets.registry.motions?.clips?.m_fall_face, drop = rush ? { actor: a, do: 'action', action: 'm_fall_face', speed: 1.35, skip: 0.4, onward: true, expression: 'surprise' } : c.act(a, 'fall', 1.6), // 덤비던 기세 그대로 고꾸라진다
          clip = assetsClip(c, drop.action), land = clip ? (clip.dur / (drop.speed ?? 1)) * 0.75 : c.film && drop.action === 'fall' ? 0.55 : 0.9; // 바닥에 닿는 때
        if (c.acting && e.stumble && !i && drop.action === 'm_fall_face') drop.onward = true; // 돌아선 바깥쪽으로 넘어진다(원래 동작은 뒤쪽, 곧 옆 사람 쪽으로 떨어진다)
        steps.push(i ? together(drop, 0.2) : drop, together({ actor: a, do: 'effect', kind: 'star' }, land));
      }
      if (mine) { steps.splice(at + (e.stumble ? 3 : 1), 0, together({ actor: a, do: 'drop', prop: c.ids[mine] }, steps[at].do === 'slip' ? (c.v % 2 ? 1.3 : 0.9) : 0.3)); c.holder[mine] = null; }
      if (c.info[a].human) c.down.add(a);
    }
    return steps;
  },
  drop(c, e) { const [a] = e.who; c.holder[e.prop] = null; c.hurt = a; return [{ actor: a, do: 'drop', prop: e.prop }, face(a, 'surprise', 0.3)]; },
  give(c, e) {
    const [a] = e.who, pre = c.get(a, e.prop);
    if (!c.info[a].human && !c.info[e.target].human) { c.holder[e.prop] = null; return [...pre, ...c.come(a, e.target, 1.1), { actor: a, do: 'drop', prop: e.prop }]; }
    c.holder[e.prop] = e.target;
    if (c.v % 2) pre.push({ actor: e.target, do: 'approach', target: a, distance: 1.1 }); // 받는 쪽이 다가오면 만나는 자리가 바뀐다
    return [...pre, { actor: a, do: 'give', target: e.target, prop: e.prop, ...c.apart(a, e.target, 'give') }, face(e.target, 'happy', 1.2)];
  },
  show(c, e) { const [a] = e.who, pre = e.prop ? c.get(a, e.prop) : []; return [...pre, ...c.all(e.who, 'proud', 2.2), ...c.others(e.who).slice(0, 1).map((o) => together({ actor: o, do: 'look', ...(e.prop ? { prop: e.prop } : { target: a }), duration: 2 }))]; },
  tease(c, e) { const [a] = e.who; c.threat = { who: a, target: e.target }; return [...c.come(a, e.target, 1.5), c.act(a, 'tease', 2), face(e.target, 'sulky', 0.8)]; },
  scold(c, e) { const [a] = e.who; if (c.acting) { const go = c.come(a, e.target, 1.5); return [face(a, 'angry'), ...(go[0] ? [together(go[0], 0.15), ...go.slice(1)] : []), together(face(e.target, 'flustered'), 0.5), c.act(a, 'scold', 2), face(e.target, 'disappointed', 0.6), together({ actor: e.target, do: 'state', set: { sweat: 0.8 }, blend: 0.6 })]; } return [...c.come(a, e.target, c.next === 'apologize' || (c.acting && c.next === 'fall') ? 1.7 : 1.2), c.act(a, 'scold', 2), face(e.target, 'disappointed', 0.6), together({ actor: e.target, do: 'state', set: { sweat: 0.8 }, blend: 0.6 })]; },
  argue(c, e) { const [a] = e.who; return [...c.come(a, e.target, 1.35), c.act(a, 'quarrelA', 2.2), together(c.act(e.target, 'quarrelB', 2.2), 0.3)]; },
  scare(c, e) { const [a] = e.who; c.threat = { who: a, target: e.target }; return [...c.come(a, e.target, 1.4, { sneak: true, ...(c.acting ? { mood: 'playful' } : {}) }), c.act(a, 'scare', 1.8), together(c.act(e.target, 'surprise', 1.2), 0.7)]; },
  topple(c, e) { const [a] = e.who, t = e.target; if (!c.acting || !c.info[a].human || !c.info[t].human) return RECIPES.push(c, { ...e, act: 'push' }); c.pushed = t; c.threat = { who: a, target: t }; c.down.add(t); return [{ actor: a, do: 'push', target: t, fall: true, distance: [0.4, 0.3, 0.55][c.v % 3] }]; },
  tug(c, e) {
    const [a] = e.who, t = e.target, p = e.prop, pre = c.holder[p] === a || c.holder[p] === t ? [] : c.get(a, p);
    if (!c.acting || c.info[a].human || c.info[t].human) return [...pre, ...RECIPES.steal(c, { ...e, target: c.holder[p] ?? t })];
    const win = c.next && c.after?.who.includes(t) && ['celebrate', 'laugh', 'show', 'flee'].includes(c.next) ? t : a; c.holder[p] = win; c.threat = { who: a, target: t };
    return [...pre, { actor: a, do: 'tug', target: t, prop: p, win, duration: c.len(1.9) }];
  },
  bashful(c, e) { return c.all(e.who, 'bashful', 2); },
  worry(c, e) { const [a] = e.who; return [...(e.target ? [{ actor: a, do: 'look', target: e.target, duration: 1.6 }, together(c.act(a, 'worry', 1.7), 0.35)] : [c.act(a, 'worry', 1.9)])]; },
  moved(c, e) { return c.all(e.who, 'moved', 2.3); },
  think(c, e) { const [a] = e.who, act = c.act(a, 'think', 2.1); return [act, face(a, c.info[a].human ? 'surprise' : 'playful', Math.max(0.6, act.duration - 0.6)), face(a, 'happy', Math.max(0.9, act.duration - 0.2))]; },
  ignore(c, e) { const [a] = e.who; return [c.act(a, 'ignore', 1.6), ...(e.target ? [face(e.target, 'flustered', 0.6)] : [])]; },
  push(c, e) { const [a] = e.who; if (e.try && c.acting) { c.lunged = a; return [{ actor: a, do: 'lunge', target: e.target }]; } c.pushed = e.target; c.threat = { who: a, target: e.target }; return [c.info[a].human ? { actor: a, do: 'push', target: e.target, distance: [0.6, 0.4, 0.8][c.v % 3] } : { actor: a, do: 'bump', target: e.target }]; },
  bump(c, e) { const [a] = e.who; if (e.target) { c.pushed = e.target; return [{ actor: a, do: 'bump', target: e.target }]; } if (e.prop) return [{ actor: a, do: 'bump', prop: c.ids[e.prop] }]; return [c.act(a, 'stumble', 1), c.act(a, 'surprise', 1.2)]; },
  kick(c, e) { const [a] = e.who; if (c.acting && c.info[a].human && e.prop === 'ball' && c.v < 3) { const pre = c.holder.ball ? [{ actor: c.holder.ball, do: 'drop', prop: 'ball' }] : []; c.holder.ball = null; return [...pre, { actor: a, do: 'kick', prop: 'ball', ...(c.v ? { to: c.away(a, 2.6) } : {}) }]; } if (c.holder[e.prop]) { c.holder[e.prop] = null; return [{ actor: a, do: 'drop', prop: e.prop }, { actor: a, do: 'bump', prop: e.prop }]; } return [{ actor: a, do: 'bump', prop: e.prop }]; },
  throw(c, e) { const [a] = e.who, pre = c.get(a, e.prop); c.holder[e.prop] = null; return [...pre, c.info[a].human ? { actor: a, do: 'throw', prop: e.prop, to: c.away(a, 2.4) } : { actor: a, do: 'drop', prop: e.prop }]; },
  pick(c, e) { const [a] = e.who, from = c.holder[e.prop]; if (from === a) return [c.act(a, 'proud', 1.4)]; if (from) return RECIPES.steal(c, { ...e, target: from }); c.holder[e.prop] = a; return [c.info[a].human && e.prop !== 'ball' && c.v < 1 ? { actor: a, do: 'pick', prop: e.prop } : { actor: a, do: 'chase', prop: e.prop }]; },
  chase(c, e) { const [a] = e.who; if (!e.target) return RECIPES.pick(c, e); const robbed = c.film && c.threat?.who === e.target; if (!robbed) c.threat = { who: a, target: e.target }; return [{ actor: a, do: 'pursue', target: e.target, legs: [3, 2, 4][c.v % 3] }, ...(robbed ? [face(a, 'angry', 0.15), face(e.target, 'playful', 0.3)] : [])]; }, // 빼앗긴 쪽은 화나서 쫓고 빼앗은 쪽은 신나서 달아난다
  flee(c, e) { const [a] = e.who, from = e.target ?? c.others([a])[0]; return from ? [{ actor: a, do: 'flee', from, distance: [2.2, 1.5, 2.8][c.v % 3] }] : [{ actor: a, do: 'run', to: c.away(a, 2) }]; },
  hug(c, e) { const [a] = e.who; if (c.info[a].human && c.v < 2) return [{ actor: a, do: 'hug', target: e.target, duration: c.len(2.2) }]; if (c.info[e.target].human && c.v < 2) return [{ actor: e.target, do: 'hug', target: a, duration: c.len(2.2) }]; return [...c.come(a, e.target, 1.1), c.act(a, 'happy', 1.8)]; },
  pet(c, e) { const [a] = e.who; return c.info[a].human && c.v < 2 ? [{ actor: a, do: 'pet', target: e.target, duration: c.len(2.2) }] : [...c.come(a, e.target, 1.1), c.act(a, 'comfort', 1.8)]; },
  reach(c, e) { return [{ actor: e.who[0], do: 'reach', prop: e.prop, duration: c.len(1.05) }]; },
  peek(c, e) { const [a] = e.who; delete c.worn[a]; return [{ actor: a, do: 'peek', prop: e.prop }]; },
  wear(c, e) {
    const [a] = e.who, on = e.target ?? a, pre = c.get(a, e.prop); c.holder[e.prop] = null; c.worn[on] = e.prop;
    return [...pre, { actor: a, do: 'wear', prop: e.prop, ...(e.target ? { target: e.target } : {}) }];
  },
  doff(c, e) { // 벗은 안대는 탁자에 놓거나 내려놓아 손을 비운다
    const [a] = e.who, on = e.target ?? a; delete c.worn[on]; c.holder[e.prop] = a;
    return [{ actor: a, do: 'doff', prop: e.prop, ...(e.target ? { target: e.target } : {}) }, ...c.lay(a, e.prop)];
  },
  swap(c, e) { const [a] = e.who, to = c.others([a])[0]; return [{ actor: a, do: 'swap', prop: e.prop, other: e.other }, face(a, e.manner === 'sneak' ? 'suspicious' : 'playful', 0.1), ...(e.manner === 'sneak' && to ? [face(a, 'playful', 1.5)] : [])]; },
  pour(c, e) {
    const [a] = e.who, p = e.prop, steps = c.get(a, p);
    for (const cup of e.into) { if (c.holder[cup]) steps.push(...c.lay(c.holder[cup], cup)); const left = c.pours > 1 ? r2(c.last[p] + ((1 - c.last[p]) * (c.pours - 1)) / c.total) : c.last[p]; c.pours--; steps.push({ actor: a, do: 'pour', prop: p, into: cup, level: 0.9, left }); }
    return [...steps, ...c.lay(a, p)];
  },
  put(c, e) { const [a] = e.who; return [e.prop, ...(e.also ?? [])].flatMap((p) => [...c.get(a, p), ...c.lay(a, p)]); },
  /** 물건을 살펴본다: 적힌 순서대로 눈길을 준다 */
  behold(c, e) { const list = [e.prop, ...(e.also ?? [])].filter((p) => !c.gone.has(p)).slice(0, 3); return list.flatMap((p, k) => e.who.map((a, i) => (i ? together : (x) => x)({ actor: a, do: 'look', prop: c.ids[p], duration: c.len(k ? 0.9 : 1.3) }))); },
  eat(c, e) {
    const [a] = e.who, pre = c.get(a, e.prop);
    if (e.try) return [...pre, { actor: a, do: 'look', prop: e.prop, duration: 1.4 }, face(a, 'happy', 0.1), c.act(a, 'happy', 1.4)];
    if (e.taste) { c.holder[e.prop] = null; return [...pre, { actor: a, do: 'eat', prop: e.prop, ...(c.info[a].human ? { bites: 1, finish: false } : {}) }, face(a, 'satisfied', 1.4), ...(c.info[a].human ? c.lay(a, e.prop) : [])]; }
    if (!FOOD.includes(c.kind(e.prop)) && !c.assets.registry.props[c.kind(e.prop)]?.eat) { c.note('review', `${e.prop} 은 먹는 물건이 아니라 먹는 시늉만 합니다`); return [...pre, c.info[a].human ? { actor: a, do: 'action', action: 'eat', duration: 2 } : { actor: a, do: 'action', action: 'sniff', duration: 1.6 }]; }
    c.holder[e.prop] = null; c.gone.add(e.prop);
    return [...pre, { actor: a, do: 'eat', prop: e.prop, ...(c.table && c.brisk && c.info[a].human ? { bites: 1, finish: true } : {}) }, face(a, 'satisfied', 1.4)];
  },
  drink(c, e) { const [a] = e.who, p = e.prop; return [...c.get(a, p), { actor: a, do: 'drink', prop: p, ...(e.try ? { fail: true } : {}) }, ...(c.table ? c.lay(a, p) : [])]; },
  celebrate(c, e) { return c.gather(e.who, 'happy', 2.4); },
  laugh(c, e) { return e.target && e.who.length < 2 ? [{ actor: e.who[0], do: 'look', target: e.target, duration: 1 }, c.act(e.who[0], 'laugh', 2.2)] : c.gather(e.who, 'laugh', 2.4); },
  cry(c, e) { c.hurt = e.who[0]; return [...c.all(e.who, 'cry', 2.6), ...e.who.map((a) => together({ actor: a, do: 'state', set: { tears: 1, blush: 0.5 }, blend: 0.7 }))]; },
  sad(c, e) { c.hurt = e.who[0]; return [...c.all(e.who, 'sad', 2.4), ...e.who.map((a) => together({ actor: a, do: 'state', set: { tears: 0.35 }, blend: 0.8 }))]; },
  angry(c, e) { return [...c.all(e.who, 'angry', 2.2), ...e.who.map((a) => together({ actor: a, do: 'state', set: { hot: 0.8 }, blend: 0.5 }))]; },
  surprise(c, e) { return c.all(e.who, 'surprise', 1.4); },
  afraid(c, e) { return [...c.all(e.who, 'afraid', 2), ...e.who.map((a) => together({ actor: a, do: 'state', set: { sweat: 1 }, blend: 0.5 }))]; },
  shiver(c, e) { return [...c.all(e.who, 'shiver', 2.2), ...e.who.map((a) => together({ actor: a, do: 'state', set: { cold: 1 }, blend: 0.5 }))]; },
  dance(c, e) {
    const sad = c.cheers(e), a = e.who[0]; // 기분을 풀어 주려는 춤: 다가가서, 카메라와 상대가 함께 보이게 열고 춘다
    return [...(sad && sad !== a && c.info[a].human ? [...c.come(a, sad, 1.5), { actor: a, do: 'look', point: [c.spots[sad][0], 1, r2(c.spots[sad][1] + 4)], duration: 0.5 }] : []), ...c.all(e.who, 'dance', 2.8)];
  },
  highfive(c, e) { const [a] = e.who, b = e.target ?? e.who[1]; return [...c.come(a, b, 1), c.act(a, 'highfive', 1.6), together(c.act(b, 'highfive', 1.6), 0.05)]; },
  greet(c, e) { return c.all(e.who, 'greet', 2); },
  apologize(c, e) { return c.all(e.who, 'sorry', 1.8); },
  sleep(c, e) {
    const [a] = e.who, bed = c.furniture(['bed', 'sofa', 'bench']);
    if (bed && c.v < 1) return [{ actor: a, do: 'lie', on: bed }, face(a, 'tired', 0.2)];
    return c.info[a].human ? [c.act(a, 'yawn', 2.4)] : [{ actor: a, do: 'action', action: 'lie', duration: c.len(2.4) }, face(a, 'tired')];
  },
  yawn(c, e) { return c.all(e.who, 'yawn', 2.4); },
  wake(c, e) { return c.all(e.who, 'stretch', 2); },
  sit(c, e) { if (e.who.every(a => c.chairs[a])) return e.who.map((a, i) => (i ? together : x => x)({ actor: a, do: 'sit', on: c.chairs[a] })); const [a] = e.who, seat = c.furniture(['chair', 'sofa', 'bench']); return seat && c.v < 1 ? [{ actor: a, do: 'sit', on: seat }] : [{ actor: a, do: 'action', action: 'sit', duration: c.len(2) }]; },
  clean(c, e) { const [a] = e.who; return c.info[a].robot ? [{ actor: a, do: 'clean', duration: c.len(3.2) }] : c.all(e.who, 'clean', 2.6); },
  search(c, e) { return c.all(e.who, 'search', 2.2); },
  covet(c, e) { const [a] = e.who; return [...(c.v < 1 && !c.table ? c.come(a, e.target, 2.2) : []), { actor: a, do: 'look', ...(e.prop && !c.gone.has(e.prop) ? { prop: e.prop } : { target: e.target }), duration: 2 }, face(a, 'suspicious'), together({ actor: a, do: 'state', set: { drool: e.prop && FOOD.includes(e.prop) ? 1 : 0 }, blend: 0.6 })]; },
  // 연기 단계의 행동. 단계가 꺼져 있으면 가까운 기존 행동으로 대신한다
  point(c, e) { const [a] = e.who; return c.acting && c.info[a].human ? [{ actor: a, do: 'point', target: e.target, duration: c.len(1.7) }, face(e.target, HOSTILE.has(c.next) ? 'scared' : 'surprise', 0.7)] : [{ actor: a, do: 'look', target: e.target, duration: c.len(1.6) }]; },
  handshake(c, e) { const [a] = e.who; return c.acting && c.info[a].human && c.info[e.target].human ? [{ actor: a, do: 'handshake', target: e.target, duration: c.len(2.2) }] : RECIPES.greet(c, e); },
  nuzzle(c, e) { const [a] = e.who; return c.acting && !c.info[a].human ? [{ actor: a, do: 'nuzzle', target: e.target, duration: c.len(2.2) }] : RECIPES.hug(c, e); },
  fetch(c, e) {
    const [a] = e.who, p = e.prop;
    if (!c.acting || c.info[a].human || (c.holder[p] && c.holder[p] !== a)) return RECIPES.give(c, e);
    c.holder[p] = null;
    return [{ actor: a, do: 'fetch', target: e.target, prop: p }];
  },
  phone(c, e) { return c.all(e.who, 'phone', 2.6); },
  clap(c, e) { return c.all(e.who, 'clap', 2); },
  talk(c, e) { const [a] = e.who; return [...c.come(a, e.target, 1.35), c.act(a, 'talk', 2.4), together({ actor: e.target, do: 'action', action: c.info[e.target].human ? 'nod' : 'tilt', duration: 1.4 }, 0.8)]; },
  hide(c, e) { return c.all(e.who, 'hide', 1.8); },
  jump(c, e) { return c.all(e.who, 'jump', 1.4); },
  enter(c, e) { const [a] = e.who, b = e.target ?? c.others([a])[0]; if (b && c.acting && !c.quick && LOW.has(c.feel[b]) && c.v < 2) return [...c.come(a, b, 1.75, { slow: true }), c.act(a, 'hesitate', 1.5), together({ actor: b, do: 'look', target: a, duration: 1.6 }, 0.2), { actor: a, do: 'approach', target: b, distance: 1.25, speed: 0.8 }]; return b ? [...c.come(a, b, 1.4, { sneak: e.manner === 'sneak', gait: e.manner === 'fast' ? 'run' : 'walk' }), { actor: a, do: 'look', target: b, duration: 1 }] : [{ actor: a, do: 'walk', to: c.away(a, 1.6) }]; },
  run(c, e) { const [a] = e.who; return e.target ? c.come(a, e.target, 1.2, { gait: 'run' }) : [{ actor: a, do: 'run', to: c.away(a, 2.4) }]; },
  walk(c, e) { const [a] = e.who; return e.target ? c.come(a, e.target, 1.2) : [{ actor: a, do: 'walk', to: c.away(a, 1.8) }]; },
  watch(c, e) { return e.who.map((a, i) => (i ? together : (x) => x)({ actor: a, do: 'look', target: e.target, duration: c.len(1.8) })); },
  wait(c, e) { return [{ actor: e.who[0], do: 'wait', duration: c.len(1.4) }]; },
  motion(c, e) {
    const steps = [];
    for (const a of e.who) {
      const hit = searchMotions(e.motion, c.assets, a)[c.v] ?? searchMotions(e.motion, c.assets, a)[0];
      if (!hit) { c.note('error', `가진 동작에서 찾지 못했습니다: ${e.motion}`, '비슷한 다른 행동으로 바꿔 적으세요'); continue; }
      steps.push((steps.length ? together : (x) => x)({ actor: a, do: 'action', action: hit.id, ...(hit.loop ? { duration: c.len(2.4) } : { speed: r2(Math.min(1.4, Math.max(1, hit.dur / 3))) }), ...(hit.grade === 'WARNING' ? { allowWarning: true } : {}) }));
    }
    return steps;
  },
};
/** 하려다 만 행동: 전용 표현이 없으면 다가가서 노려보는 것으로 보여 준다 */
const TRY_OWN = new Set(['steal', 'eat']), TRY_ACTED = new Set(['push', 'topple']);

/** 좁은 실내(앞뒤 2.6m 미만)에 셋 이상 */
export const narrowCrowd = (zone, count) => count >= 3 && zone.walk[3] - zone.walk[2] < 2.6;

/** 한 번의 시도: 자리(layout)와 CUT 별 방법(ways), 빠르기(pace)를 정해 계획을 만든다 */
function draftPlan(story, assets, { layout, ways, pace, quick = false, aside = {} }) {
  const { registry, masters } = assets, cast = story.cast.map((c) => (typeof c === 'string' ? c : c.character)), notes = [];
  const info = Object.fromEntries(cast.map((k) => [k, { human: isHumanoid(masters.characters[k]), robot: isRobot(k) }]));
  const uni = masters.packs?.universe ?? null, background = story.background ?? uni?.story?.background ?? (registry.backgrounds.park ? 'park' : Object.keys(registry.backgrounds)[0]);
  const cinema = process.env.ANIM3D_LOOK !== 'studio', world = { ...uni?.style?.world, ...story.world, ...(uni?.style?.paint ? { paint: { ...uni.style.paint, ...story.world?.paint } } : {}), look: cinema ? 'cinema' : 'studio', ...(cinema && process.env.ANIM3D_DECOR !== 'basic' ? { decor: 'rich' } : {}), ...(process.env.ANIM3D_ACTING !== 'basic' ? { acting: 'full', ...(process.env.ANIM3D_FILM !== 'basic' ? { film: 'cinematic' } : {}) } : {}) }; // 이미 저장한 계획은 적힌 화면(look)을 그대로 쓴다
  const acting = isActed(world), acting0 = acting, film = isFilm(world);
  const bg = backgroundOf({ background, world }, registry), zone = bg.zones[0], blocks = floorBlocks(solidBoxes(bg.placements.map((p) => ({ ...p, yaw: p.yaw ?? 0 })), registry));
  const [x0, x1, z0, z1] = zone.walk, mid = registry.backgrounds[background].slots?.center ?? [(x0 + x1) / 2, 0, (z0 + z1) / 2];

  // 소품: 처음 쓰는 행동을 보고 누가 들고 시작할지 정한다. 배경에 이미 있는 가구는 새로 놓지 않는다
  const holder = {}, ids = {}, placedProps = [];
  const kind = (p) => story.items?.[p] ?? p, wanted = [...new Set(story.beats.flatMap((b) => [b.prop, b.other, ...(b.into ?? []), ...(b.also ?? [])]).filter(Boolean))];
  const staged = story.beats.some((b) => ['swap', 'pour', 'put'].includes(b.act)) || wanted.some((p) => ['cup_clear', 'bottle_drink'].includes(kind(p))), exact = story.cuts === 'exact' || Boolean(story.cutList);
  for (const asset of wanted) {
    const there = bg.placements.find((p) => p.asset === kind(asset));
    if (there && !registry.props[kind(asset)].movable) { ids[asset] = there.id; continue; }
    ids[asset] = asset;
    const first = story.beats.find((b) => b.prop === asset);
    if (kind(asset) === 'blindfold') { const at = story.beats.indexOf(first), self = first?.act === 'wear' && !story.beats.slice(0, at).some((b) => ['eat', 'drink', 'pour', 'swap'].includes(b.act) && b.who.includes(first.who[0])); holder[asset] = self ? first.who[0] : null; continue; }
    if (staged && registry.props[kind(asset)].movable && (!first || info[first.who[0]].human || ['swap', 'pour', 'put'].includes(first.act))) { holder[asset] = null; continue; } // 탁자 위에서 시작한다
    holder[asset] = ['give', 'eat', 'drink', 'show', 'drop', 'throw'].includes(first.act) || (first.act === 'play' && asset !== 'ball') || (FEELING.has(first.act) && /들고|안고|쥐고/.test(first.note ?? '')) ? first.who[0] : ['steal', 'covet'].includes(first.act) && first.target ? first.target : null;
  }

  // 자리: 첫 행동의 주인공이 가운데, 상대는 곁에, 나중에 나오는 캐릭터는 양옆에서 걸어 들어온다
  const spots = {}, taken = [], side = layout.mirror ? -1 : 1;
  const sit = (id, want, gap = acting && taken.length > 1 ? 1.25 : 0.95) => {
    let best = null;
    for (let d = 0; d <= 1.6 && !best; d += 0.2) for (let k = 0; k < 12 && !best; k++) {
      const q = nearestOpen(zone, blocks, [want[0] + Math.sin((k / 6) * Math.PI) * d, want[1] + Math.cos((k / 6) * Math.PI) * d], 0.34);
      if (taken.every((t) => Math.hypot(t[0] - q[0], t[1] - q[1]) >= gap) && !(acting && taken.length > 1 && q[1] > spots[lead][1] + 0.6)) best = q; // 연기 장면: 구경하는 사람이 앞을 막지 않게
    }
    spots[id] = (best ?? nearestOpen(zone, blocks, want, 0.3)).map(r2); taken.push(spots[id]);
  };
  const first = story.beats[0], lead = first.who[0], partner = first.target ?? first.who[1] ?? null, reach = layout.reach;
  const middle = [mid[0] - side * 0.35, mid[2] + layout.depth];
  sit(lead, middle);
  const order = [...new Set([...(partner ? [partner] : []), ...story.beats.flatMap((b) => [...b.who, b.target]), ...cast])].filter((c) => c && c !== lead);
  const bully = story.beats.find((b) => HOSTILE.has(b.act) && b.who[0] !== lead)?.who[0];
  order.forEach((c, i) => sit(c, c === partner ? [middle[0] + side * (first.act === 'chase' || first.act === 'steal' ? 1.7 : 1.35), middle[1] + 0.1] : [middle[0] + side * (i % 2 === (partner ? 1 : 0) ? 1 : -1) * (c === bully ? reach - (quick ? 0.9 : 0.4) : reach), middle[1] + (i > 1 ? 0.7 : 0.25)]));
  // 탁자 장면: 음식·병·컵을 다루는 사람을 탁자 뒤에 나란히 세운다(얼굴과 손이 카메라를 향한다)
  const onTable = {}, seat = {}, chairs = {}; let table = null;
  if (staged) {
    const uses = (id) => story.beats.filter((b) => b.who.includes(id) && [b.prop, b.other, ...(b.into ?? []), ...(b.also ?? [])].some((p) => p && registry.props[kind(p)]?.movable)).length;
    const top = registry.props.round_table ?? registry.props.dining_table, high = top.size[1], crew = cast.filter((id) => info[id].human && uses(id)).sort((a, b) => order.indexOf(a) - order.indexOf(b)), rest = cast.filter((id) => !crew.includes(id));
    const spot = nearestOpen(zone, blocks, [mid[0] + layout.depth, Math.min(z1 - 0.1, mid[2] + 0.45)], 0.62), [tx, tz] = spot.map(r2), wide = layout.reach > 2.5 ? 0.68 : layout.reach < 2 ? 0.58 : 0.63;
    table = { id: 'stage_table', x: tx, z: tz, y: high };
    const places = [[-side * wide, -0.66], [side * wide, -0.66], [-side * 1.08, 0.02], [side * 1.08, 0.02]];
    if (crew.length === 1) places[0] = [0, -0.76];
    [...crew, ...rest].forEach((id, k) => { spots[id] = nearestOpen(zone, blocks, [tx + places[k][0] * (crew.includes(id) ? 1 : 1.25), tz + places[k][1] - (crew.includes(id) ? 0 : 0.25)], 0.3).map(r2); });
    middle[0] = tx; middle[1] = tz - 0.6;
    placedProps.push({ id: table.id, asset: registry.props.round_table ? 'round_table' : 'dining_table', pos: [tx, 0, tz] });
    if (registry.props.chair && story.beats.some((b) => b.act === 'sit')) for (const a of crew.filter((id) => story.beats.some((b) => b.act === 'sit' && b.who.includes(id)))) {
      const chair = registry.props.chair, id = 'stage_chair_' + a;
      chairs[a] = id;
      placedProps.push({ id, asset: 'chair', pos: [spots[a][0], 0, r2(spots[a][1] - (chair.use?.[2] ?? 0) - 0.34)], rotation: [0, 0, 0] });
    }
    // 물건 자리: 마지막에 쓸 사람 앞. 자리 바꾸기가 있으면 거꾸로 되짚어 처음 자리를 정한다
    const owner = {}; for (const p of wanted) { const b = story.beats.find((x) => x.prop === p && ['eat', 'drink'].includes(x.act)) ?? story.beats.find((x) => x.prop === p); owner[p] = b?.who[0] ?? null; }
    for (const b of story.beats.filter((x) => x.act === 'swap').reverse()) { const other = crew.find((x) => x !== b.who[0]) ?? null; if (owner[b.prop] === owner[b.other]) owner[b.prop] = other; [owner[b.prop], owner[b.other]] = [owner[b.other], owner[b.prop]]; }
    const free = {}, put = (p, want) => { // 겹치지 않는 가장 가까운 자리
      const r = Math.max(registry.props[kind(p)].size[0], registry.props[kind(p)].size[2]) / 2; let best = null;
      for (let ix = -4; ix <= 4; ix++) for (let iz = -4; iz <= 4; iz++) { const q = [ix * 0.1, iz * 0.1]; if (Math.hypot(...q) + r * 0.55 > 0.47 || Object.values(free).some((f) => Math.hypot(f.q[0] - q[0], f.q[1] - q[1]) < f.r + r + 0.005)) continue; const d = Math.hypot(q[0] - want[0], q[1] - want[1]); if (!best || d < best.d - 1e-9) best = { q, d }; }
      const q = best?.q ?? want; free[p] = { q, r }; onTable[p] = [r2(tx + q[0]), high, r2(tz + q[1])]; seat[p] = q.map(r2);
    };
    const x = (id) => (id && spots[id] ? Math.max(-0.27, Math.min(0.27, spots[id][0] - tx)) : 0);
    const size = (p) => registry.props[kind(p)].size[0], shift = (p) => { const b = story.beats.find((k) => k.act === 'swap' && [k.prop, k.other].includes(p)); return b ? 0.12 * Math.sign(spots[b.who[0]][0] - tx) : 0; }; // 바꾸는 사람 쪽으로 조금 모아 몸을 덜 기울인다
    for (const p of wanted.filter((k) => k in holder && holder[k] === null && registry.props[kind(k)].movable && !['banana_peel', 'puddle', 'ball'].includes(kind(k))).sort((a, b) => size(b) - size(a))) {
      const tool = ['bottle_drink', 'cup_clear', 'cup'].includes(kind(p)); put(p, [x(owner[p]) * (kind(p) === 'bottle_drink' ? 0.9 : tool ? 0.4 : 0.9) + shift(p), tool ? 0.02 : -0.24]); // 모두 선 자리에서 손이 닿는 거리
    }
  }
  const yaw = (from, to) => Math.atan2(to[0] - from[0], to[1] - from[1]) * (180 / Math.PI);
  const open = (y, k) => r2(y - Math.sign(y) * Math.min(Math.abs(y), k)); // 얼굴이 보이게 카메라 쪽으로 조금 연다
  const people = cast.map((id) => ({ id, character: id, pos: spots[id], yaw: id === lead ? (first.prop && !holder[first.prop] ? side * 50 : partner ? open(yaw(spots[lead], spots[partner]), 30) : 0) : open(yaw(spots[id], spots[lead]), i2(id)) }));
  if (table) for (const p of people) p.yaw = r2(open(yaw(p.pos, [table.x, table.z + 2.2]), 10));
  for (const a of story.worn ?? []) { const p = wanted.find((x) => kind(x) === 'blindfold' && story.beats.some((b) => b.act === 'doff' && (b.target ?? b.who[0]) === a && b.prop === x)) ?? (ids.blindfold ? null : 'blindfold'); if (p) { ids[p] = p; holder[p] = null; placedProps.push({ id: p, asset: 'blindfold', heldBy: { actor: a, at: 'eyes' } }); } }
  const poured = story.beats.flatMap((b) => (b.act === 'pour' ? b.into : [])), drained = story.beats.flatMap((b) => b.empty ?? []), last0 = {};
  /** 병과 컵에 처음 담긴 양: 뒤에 따라 주는 컵은 빈 컵, 마시기만 하는 컵은 가득 */
  const level = (p) => (kind(p) === 'bottle_drink' ? (drained.includes(p) && !poured.length ? 0 : 1) : kind(p) === 'cup_clear' ? (poured.includes(p) || !story.beats.some((b) => b.act === 'drink' && b.prop === p) ? 0 : 0.9) : null);
  function i2(id) { return story.beats.find((b) => b.who.includes(id))?.manner === 'sneak' ? 0 : 15; }
  for (const asset of Object.keys(holder)) {
    if (placedProps.some((p) => p.id === asset)) continue;
    const full = level(asset), more = { ...(full === null ? {} : { level: full, ...(story.drink ? { paint: { [LIQUID]: story.drink } } : {}) }) }; if (kind(asset) === 'bottle_drink') last0[asset] = drained.includes(asset) ? 0 : 0.35;
    if (holder[asset]) { placedProps.push({ id: asset, asset: kind(asset), heldBy: { actor: holder[asset] }, ...more }); continue; }
    if (onTable[asset]) { placedProps.push({ id: asset, asset: kind(asset), pos: onTable[asset], ...more }); continue; }
    const user = (story.beats.find((b) => b.prop === asset) ?? story.beats[0]).who[0], at = spots[user] ?? middle;
    const want = ['banana_peel', 'puddle'].includes(kind(asset)) ? [at[0] + (user === lead ? side : -Math.sign(at[0] - middle[0]) || 1) * 1.1, at[1] + 0.25] : [at[0] + side * 0.85, at[1] + 0.35];
    // 공은 굴러갈 길에 사람이 없는 쪽에 놓는다
    const clear = (k) => { const d = [Math.sin(k), Math.cos(k)], path = [0.8, 1.4, 2, 2.4].map((r) => [at[0] + d[0] * r, at[1] + d[1] * r]); return Math.min(...path.map((p) => Math.min(...Object.entries(spots).filter(([id]) => id !== user).map(([, s]) => Math.hypot(s[0] - p[0], s[1] - p[1])), 3) - 3 * Math.hypot(...nearestOpen(zone, blocks, p, 0.2).map((v, i) => v - p[i])))) - 0.25 * Math.abs(d[1] - 0.5); };
    const way = asset === 'ball' ? Array.from({ length: 16 }, (_, k) => (k * Math.PI) / 8).reduce((a, b) => (clear(b) > clear(a) + 1e-6 ? b : a)) : null;
    const q = nearestOpen(zone, blocks, way === null ? want : [at[0] + Math.sin(way) * 0.8, at[1] + Math.cos(way) * 0.8], 0.25);
    const muddy = film && asset === 'puddle' && zone.outdoor !== false && (story.states ?? []).some((m) => m.set?.includes('muddy'));
    placedProps.push({ id: asset, asset: kind(asset), pos: [r2(q[0]), 0, r2(q[1])], ...more, ...(muddy ? { paint: { '#9fd2ee': '#7d5a3c' } } : {}) }); // 흙탕물
  }

  const genre = film ? genreOf(story, story.beats) : null, G = GENRES[genre] ?? null; // 촬영 감독을 쓰는 장면만 분위기별 박자를 쓴다
  const still = narrowCrowd(zone, cast.length) ? 0.35 : 0.8; // 좁은 실내에 여럿이면 거의 움직이지 않는 동작만 고른다
  const usedMotion = {};
  const c = {
    info, holder, ids, assets, acting, film, spots, middle, quick, kind, table, chairs, brisk: pace < 0.95, worn: Object.fromEntries((story.worn ?? []).map((a) => [a, 'blindfold'])), last: last0, pours: poured.length, total: poured.length,
    /** 쓰고 난 물건을 제자리(탁자)에 돌려놓는다. 탁자가 없으면 내려놓는다 */
    lay(a, p) { holder[p] = null; if (!table) return [{ actor: a, do: 'drop', prop: p }]; if (!seat[p]) { const taken = Object.values(seat); seat[p] = [[-0.38, 0], [0.38, 0], [-0.3, -0.24], [0.3, -0.24], [0, 0.34], [0, -0.3]].map((q) => ({ q, d: Math.min(1, ...taken.map((t) => Math.hypot(t[0] - q[0], t[1] - q[1]))) - 0.4 * Math.hypot(spots[a][0] - table.x - q[0], spots[a][1] - table.z - q[1]) })).sort((x, y) => y.d - x.d)[0].q; } onTable[p] = true; return [{ actor: a, do: 'place', prop: p, on: table.id, at_on: seat[p] }]; }, feel: {}, lunged: null, threat: null, down: new Set(), gone: new Set(), v: 0, cut: '',
    len: (s) => r2(Math.max(Math.min(s, 1.4), s * pace)),
    note: (level, message, hint) => notes.push({ cut: c.cut, level, code: 'DIRECTION', message, ...(hint ? { hint } : {}) }),
    /** 다음 사건에서 기분이 풀리는, 지금 슬프거나 겁먹은 이(그 사람을 웃기려는 행동일 때) */
    cheers: (e) => (acting && ['dance', 'jump', 'laugh', 'show'].includes(e.act) && !e.target && c.after && HAPPY_END.has(c.after.act) && c.feel[c.after.who[0]] ? c.after.who[0] : null),
    /** 뜻에 맞는 동작. PASS 후보를 돌려 쓰고, 없으면 WARNING(검수 표시), 그것도 없으면 기본 동작 */
    act(a, meaning, want = 2) {
      const m = MEANINGS[meaning], key = `${a}:${meaning}`, n = (usedMotion[key] ??= 0) + c.v;
      if (acting && m.humanAct && info[a].human) return { actor: a, do: 'action', action: m.humanAct, duration: c.len(want), expression: m.face };
      if (!info[a].human) return { actor: a, do: 'action', action: (acting && !isRobot(a) ? m.quadAct : null) ?? m.quad ?? 'tilt', duration: c.len(want), expression: m.face };
      const grade = (id) => motionGrade(registry, masters.characters[a], a, id), list = acting ? movesOf(a, meaning, m.human) : m.human, has = (G?.calm && meaning === 'happy' ? calmly(list) : list).filter((id) => {
        const k = registry.motions?.clips?.[id];
        return k && (m.travel || (Math.hypot(...k.net) <= still && Math.abs(k.turn) <= 90 && (k.loop || k.dur / 1.45 <= want * 1.8 * (story.cutList ? Math.min(1, pace) : 1)))); // 제자리에서 할 행동에 멀리 움직이거나 너무 긴 동작은 쓰지 않는다
      });
      const pass = has.filter((id) => grade(id) === 'PASS'), warn = has.filter((id) => grade(id) === 'WARNING');
      const id = pass.length ? pass[n % pass.length] : m.basic ? null : warn[0] ?? null;
      usedMotion[key]++;
      if (!id) return { actor: a, do: 'action', action: (acting && !isRobot(a) ? m.basicAct : null) ?? m.basic ?? 'lookback', duration: c.len(Math.min(want, 2)), expression: m.face };
      const clip = registry.motions.clips[id];
      return { actor: a, do: 'action', action: id, expression: m.face, ...(clip.loop ? { duration: c.len(want) } : { speed: r2(Math.min(1.45, Math.max(1, clip.dur / Math.max(1.2, want * pace)))), ...(acting && c.v === 0 && !clip.loop && HOLD.has(meaning) ? { hold: [r2((clip.dur / Math.min(1.45, Math.max(1, clip.dur / Math.max(1.2, want * pace)))) * 0.5), 0.28] } : {}) }), ...(warn.includes(id) ? { allowWarning: true } : {}) };
    },
    all: (who, meaning, want) => who.map((a, i) => (i ? together(c.act(a, meaning, want), 0.12 * i) : c.act(a, meaning, want))),
    others: (who) => cast.filter((x) => !who.includes(x) && !c.down.has(x)),
    /** 다가가기. sneak: 처음 나올 때는 살금살금 걷는 동작으로 시작한다 */
    come(a, b, distance, { sneak = false, gait = 'walk', slow = false, mood = 'suspicious' } = {}) {
      const far = Math.hypot(spots[a][0] - spots[b][0], spots[a][1] - spots[b][1]), fresh = !c.moved?.has(a);
      (c.moved ??= new Set()).add(a);
      const gap = info[a].human && info[b].human ? Math.max(1.3, distance) + 0.12 * c.v : distance; // 둘 다 서 있으면 숙이거나 손짓할 자리를 남긴다
      const go = { actor: a, do: 'approach', target: b, distance: r2(gap), ...(slow ? { speed: info[a].human ? 1 : 0.8 } : gait === 'run' || (pace < 0.9 && !sneak) || (G?.hurry > 1.1 && !sneak && far > 1.8 && !LOW.has(c.next)) ? { gait: 'run' } : G && info[a].human && !sneak ? { speed: r2(0.9 * G.hurry) } : {}) };
      return sneak ? [...(fresh && info[a].human && far > 2.2 && pace > 0.8 ? [{ ...c.act(a, 'sneak', 1.1), duration: 1.1 }] : []), go, face(a, mood), together({ actor: b, do: 'look', ...(c.v % 2 || !Object.keys(holder).some((p) => holder[p] === b) ? { target: a } : { prop: ids[Object.keys(holder).find((p) => holder[p] === b)] }), duration: 1.4 }, 0.8)] : [go];
    },
    /** 도움이나 위로를 받은 쪽: 표정이 먼저 풀리고 몸짓이 뒤따른다. 성격에 따라 반기거나 머쓱해한다 */
    thank(to, from, delay) { const r = respond(to, 'kind', from); return r ? [{ ...face(to, r.face, delay), own: true }, ...(c.next && info[to].human && r.act && !c.after?.who.includes(to) ? [together({ actor: to, do: 'action', action: r.act, duration: 1.4 }, film ? delay + 0.2 : delay + 1.3)] : [])] : [face(to, 'smile', delay)]; },
    get(a, p) {
      if (holder[p] === a || !p) return [];
      const from = holder[p]; holder[p] = a;
      return from ? [{ actor: a, do: 'take', from, prop: p, ...c.apart(a, from, 'take') }] : [{ actor: a, do: onTable[p] && info[a].human ? 'pick' : 'chase', prop: p }];
    },
    /** 주고받을 때 서는 거리. 사람끼리는 숙인 머리가 부딪치지 않게 띄우고, 그래도 겹치면 방법(v)을 바꿀 때마다 더 띄운다 */
    apart(a, b, kind, fail = false) {
      const both = info[a].human && info[b].human, base = both ? (kind === 'give' ? 1.15 : 1.3) : fail ? 1.16 : kind === 'give' ? 1.12 : 1.14, d = r2(base + (both ? 0.12 : 0.08) * c.v);
      return both || c.v ? { distance: d } : {};
    },
    /** 여럿이 함께 하는 감정: 모여 서서 한다 */
    gather(who, meaning, want) {
      const [a, b] = who.filter((x) => !c.down.has(x)).concat(who.filter((x) => c.down.has(x)));
      const mover = b && (info[a].human || !info[b].human ? a : b), other = mover === a ? b : a;
      return [...(b && !table && c.v < 3 && !c.down.has(other) ? [{ actor: mover, do: 'approach', target: other, distance: 1.25 + 0.2 * c.v, gait: 'run' }, together({ actor: other, do: 'look', point: [r2(c.middle[0]), 0.8, r2(c.middle[1] + 8)], duration: 1.2 }, 0.1), face(mover, MEANINGS[meaning].face, 0.15), face(other, MEANINGS[meaning].face, 0.2)] : []), ...c.all(who, meaning, want)];
    },
    away(a, d) { const from = spots[a], s = from[0] > (x0 + x1) / 2 ? -1 : 1; return nearestOpen(zone, blocks, [from[0] + s * d, from[1] + (c.v % 2 ? -0.4 : 0.3)], 0.3).map(r2); },
    furniture: (kinds) => bg.placements.find((p) => kinds.includes(p.asset))?.id ?? null,
  };

  // ── CUT 만들기 ───────────────────────────────────────────────
  let busy = new Set(); // 바로 앞 CUT 에서 움직인 캐릭터
  const events = []; // 균형을 잃고 → 넘어지기는 한 CUT
  for (const [from, b] of story.beats.entries()) {
    const e = { ...b, who: [b.who].flat(), from }, last = events.at(-1);
    if (e.sync && last && last.cut === e.cut && String(last.who) === String(e.who)) { // 같은 사람이 함께 하는 일: 표정은 다른 동작 위에 겹친다
      if (OVERLAY[last.act] && !OVERLAY[e.act]) { events[events.length - 1] = { ...e, mood: [...(last.mood ?? []), { act: last.act, face: OVERLAY[last.act] }], ...(last.sync ? {} : { sync: undefined }) }; continue; }
      if (OVERLAY[e.act] && !OVERLAY[last.act]) { last.mood = [...(last.mood ?? []), { act: e.act, face: OVERLAY[e.act] }]; continue; }
      delete e.sync; notes.push({ cut: '', level: 'info', code: 'SEQUENCE', message: `한 사람이 동시에 할 수 없는 두 동작은 이어서 보여 줍니다: ${e.note ?? e.act}` });
    }
    if (acting && e.act === 'run' && last?.try && TRY_ACTED.has(last.act) && String(last.who) === String(e.who)) continue; // "밀치려고 달려간다"는 덤벼드는 한 동작이다
    if (e.act === 'fall' && last?.act === 'stumble' && String(last.who) === String(e.who) && !exact) { events[events.length - 1] = { ...last, ...e, stumble: true, note: e.note ?? last.note }; continue; }
    events.push(e);
  }
  const calm = acting && events.every((e) => (DRAMA[e.act] ?? 0) < 2); // 잔잔한 이야기에는 음악을 끊는 반전을 두지 않는다
  const twist = calm ? -1 : events.map((e, i) => ({ i, k: (DRAMA[e.act] ?? 0) * (e.try ? 0.5 : 1) + (i / events.length) * 2 })).slice(1).sort((a, b) => b.k - a.k)[0]?.i ?? -1;
  const scenes = [], room = 8 - events.length;
  let inserts = 0, mood = null, dropped = false;
  /** 화면에는 그 CUT 의 주인공만 담는다. 구경하는 캐릭터까지 담으면 모두 작아진다 */
  const frame = (e) => {
    const other = e.act === 'help' && c.pushed ? c.pushed : e.target, cheered = c.cheers(e), subjects = [...new Set([...e.who, other, cheered].filter(Boolean))]; // 기분을 풀어 주려는 행동은 그것을 보는 이와 한 화면에 담는다
    return subjects.length > 1 ? { preset: 'follow', subjects, fill: 0.88 } : { preset: 'follow', subjects: [...subjects, ...(e.prop && ids[e.prop] === e.prop && !c.gone.has(e.prop) && ['play', 'throw', 'kick', 'drop', 'pick', 'chase', 'bump'].includes(e.act) ? [e.prop] : [])], fill: e.act === 'fall' ? 0.84 : 0.8 };
  };
  // 상태(TASK 25-D): 적힌 때부터 장면을 넘어 이어지고, 닦거나 먹거나 쉬면 풀린다. 적히지 않은 캐릭터는 깨끗하다
  const having = {}, CURE = { eat: ['hungry'], sleep: ['tired'], wash: ['wet', 'muddy', 'dirty', 'sweaty'], shakeoff: ['dirty'] }, LAND = 0.9;
  const shift = (a, set, off) => { const had = having[a] ?? [], now = [...new Set([...had.filter((n) => !off.includes(n)), ...set])]; having[a] = now; const v = { ...conditionOff(off.filter((n) => had.includes(n))), ...(now.length ? conditionSet(now) : {}) }; return Object.fromEntries(Object.entries(v).filter(([k]) => set.length ? true : !(now.length && conditionSet(now)[k]))); };
  const changes = (e, i, steps) => {
    if (!film) return;
    for (const m of (story.states ?? []).filter((x) => x.beat !== undefined && e.from === x.beat)) for (const a of m.who) {
      const fell = m.set.length && ['fall', 'topple', 'slip'].includes(e.act); if (fell && steps.some((s) => s.do === 'slip' && s.actor === a) && m.set.every((n) => ['muddy', 'wet', 'dirty'].includes(n))) { having[a] = [...new Set([...(having[a] ?? []), ...m.set])]; continue; } // 웅덩이에 미끄러지면 엔진이 닿는 순간에 묻힌다
      const v = shift(a, m.set ?? [], m.off ?? []); if (Object.keys(v).length) steps.push(together({ actor: a, do: 'state', set: v, blend: m.set.length ? (fell ? 0.15 : 0.6) : 1.4 }, fell ? LAND : m.set.length ? 0.1 : 0.6));
    }
    if (['hug', 'wipe'].includes(e.act)) for (const a of [...e.who, e.target].filter((x) => having[x]?.includes('cold'))) steps.push(together({ actor: a, do: 'state', set: shift(a, [], ['cold']), blend: 1.2 }, 0.9)); // 안아 주면 떨림이 잦아든다
    for (const a of e.act === 'wipe' ? [e.target] : CURE[e.act] ? e.who : []) { const off = (e.act === 'wipe' ? CURE.wash : CURE[e.act]).filter((n) => having[a]?.includes(n)); if (off.length && !e.try) steps.push(together({ actor: a, do: 'state', set: shift(a, [], off), blend: 1.4 }, 0.7)); }
  };
  for (const m of film ? story.states ?? [] : []) if (m.beat === undefined && m.set?.length) for (const a of m.who) { const p = people.find((x) => x.id === a); if (p) { having[a] = [...new Set([...(having[a] ?? []), ...m.set])]; p.condition = having[a]; } }
  if (film) for (const m of story.states ?? []) notes.push({ cut: '', level: 'info', code: 'CONDITION', message: `상태: ${m.who.map(say).join('·')} ${m.set?.length ? m.set.map((n) => CONDITIONS[n]).join('·') : `${(m.off ?? []).map((n) => CONDITIONS[n]).join('·')} 풀림`}${m.why ? ` ("${m.why}")` : ''}` });
  const marks = {}, WET = { afraid: { sweat: 0 }, cry: { tears: 0, blush: 0 }, sad: { tears: 0 }, scold: { sweat: 0 }, angry: { hot: 0 } };
  const add = (e, i, id, steps, beat, extra = {}) => {
    if (acting) { // 마음이 풀리면 땀·눈물도 거둔다
      for (const a of [...e.who, ...(e.target ? [e.target] : [])]) if (marks[a] && (HAPPY_END.has(e.act) || TENDER.has(e.act) || e.act === 'help' || id === 'ending')) { steps.push(together({ actor: a, do: 'state', set: marks[a], blend: 0.9 }, 0.3)); delete marks[a]; }
      if (WET[e.act]) for (const a of e.act === 'scold' ? [e.target] : e.who) marks[a] = { ...marks[a], ...WET[e.act] };
    }
    if (acting) for (const s of steps) { // 같은 감정도 성향과 상대에 따라 다르게 드러낸다
      if (s.own) { delete s.own; continue; } // 이미 성격에 맞춰 고른 반응
      const key = s.do === 'expression' ? 'name' : s.do === 'action' && s.expression ? 'expression' : null, partner = s.target ?? (e.who.includes(s.actor) ? e.target ?? e.who.find((x) => x !== s.actor) : e.who[0]);
      if (key && typeof s.actor === 'string') s[key] = tint(s.actor, s[key], partner, key === 'expression' ? s.action : null);
    }
    return scenes.push({ id, beat, note: e.note ?? `${e.who.map(say).join('·')} ${ACTS[e.act]?.name ?? '동작'}`, ...extra, ...(film ? { story: { act: id.endsWith('_face') ? 'react' : e.act, who: e.who, ...(e.target ? { target: e.target } : {}), ...(e.prop && ids[e.prop] ? { prop: ids[e.prop] } : {}) }, light: lightName(uni, lightFor({ act: e.act, genre, world: story.world, outdoor: zone.outdoor !== false, end: id === 'ending' || (beat === 'reaction' && i === events.length - 1) })) } : {}), steps });
  };
  /** 겨뤄서 이긴 물건: 이긴 쪽이 기뻐할 때는 내려놓지 않고 물건까지 화면에 담는다 */
  const prize = (e, i) => { const won = acting && HAPPY_END.has(e.act) && e.who.length === 1 && !info[e.who[0]].human && events.slice(0, i).findLast((x) => x.act === 'tug'); return won && holder[won.prop] === e.who[0] ? won.prop : null; };
  const cutOf = (e) => `cut${story.cutList.findIndex((x) => x.n === e.cut) + 1}`, late = {};
  for (const [i, e] of events.entries()) {
    const id = story.cutList ? cutOf(e) : `c${i + 1}_${e.act}`, sameCut = Boolean(story.cutList && i && events[i - 1].cut === e.cut), mates = story.cutList ? events.filter((x) => x !== e && x.cut === e.cut && (x.sync || e.sync)).flatMap((x) => x.who) : [];
    c.cut = id; c.v = ways[id] ?? 0; c.next = events[i + 1]?.act; c.after = events[i + 1] ?? null;
    const wasDown = [...c.down], recipe = e.try && !TRY_OWN.has(e.act) && !(acting0 && TRY_ACTED.has(e.act)) && e.target ? RECIPES.covet : RECIPES[e.act];
    // 입에 문 물건은 얼굴을 가린다: 감정을 보여 주는 CUT 에서는 먼저 내려놓는다
    const trophy = prize(e, i), muzzled = FEELING.has(e.act) && !trophy ? e.who.filter((a) => !info[a].human).flatMap((a) => Object.keys(holder).filter((p) => holder[p] === a).map((p) => ({ actor: a, do: 'drop', prop: p }))) : [];
    let steps = recipe(c, e).filter(Boolean);
    for (const m of e.mood ?? []) if (steps.length) { const many = steps.filter((x) => !x.parallel).length > 1; steps.splice(1, 0, ...e.who.map((a) => face(a, m.face, 0.15))); if (many) steps.push(...e.who.map((a) => face(a, m.face, 0.5))); } // 웃으면서 따른다: 표정을 겹친다
    if (film && e.target && TOWARD.has(e.act)) steps = steps.map((s) => (s.do === 'action' && [e.who[0], e.target].includes(s.actor) && !c.down.has(s.actor) ? { ...s, toward: s.actor === e.target ? e.who[0] : e.target } : s)); // 말하고 놀리고 혼내는 상대를 본다
    if (film && e.target && TOWARD.has(e.act) && !c.down.has(e.target) && !steps.some((s) => s.actor === e.target && !['expression', 'state', 'effect'].includes(s.do))) { const at = Math.max(0, steps.findIndex((s) => s.actor === e.who[0] && s.toward)); steps.splice(at + 1, 0, together({ actor: e.target, do: 'look', target: e.who[0], duration: 1.8 }, 0.1)); } // 듣는 쪽도 돌아본다
    if (steps.length && muzzled.length) { for (const m of muzzled) holder[m.prop] = null; steps = steps[0].do === 'approach' ? [steps[0], ...muzzled.map((m) => together(m, 0.1)), ...steps.slice(1)] : [...muzzled, ...steps]; }
    if (!steps.length) { c.note('error', `연출할 수 없는 행동입니다: ${e.note ?? e.act}`); continue; }
    if (steps[0].parallel) { const { parallel: _p, delay: _d, ...s } = steps[0]; steps[0] = s; }
    const acting = new Set(steps.flatMap((s) => [s.actor].flat()).concat(steps.flatMap((s) => [s.target, s.from].filter(Boolean))));
    for (const o of c.others([]).filter((x) => !acting.has(x) && !mates.includes(x) && !c.worn[x] && !(sameCut && scenes.at(-1)?.steps.some((s) => s.do === 'look' && s.actor === x))).slice(0, 2)) steps.push(together({ actor: o, do: 'look', target: e.who[0], duration: 1.8 }, 0.3), ...(e.act === 'fall' ? [face(o, 'surprise', 0.9)] : film && i === events.length - 1 && HAPPY_END.has(e.act) ? [face(o, 'smile', 0.7), ...(marks[o] ? [together({ actor: o, do: 'state', set: marks[o], blend: 0.8 }, 0.6)] : [])] : [])); // 결말에서는 울던 이도 마음을 푼다 // 지켜보는 캐릭터의 시선과 표정
    // 다음 CUT 에서 감정을 보여 줄 네발 캐릭터는 지금(화면 밖에서) 입에 문 것을 내려놓는다
    const soon = events[i + 1];
    if (soon && FEELING.has(soon.act) && !prize(soon, i + 1)) for (const a of soon.who) for (const p of Object.keys(holder)) if (holder[p] === a && !info[a].human && !steps.some((s) => s.actor === a && s.do !== 'look' && s.do !== 'expression')) { holder[p] = null; steps.push(together({ actor: a, do: 'drop', prop: p }, 0.5)); }
    // 이 CUT 에 나오지 않는 캐릭터가 길을 막으면 먼저 비켜선다(자리는 앞선 계산에서 정했다)
    for (const [who, to] of sameCut ? [] : Object.entries(aside[id] ?? {})) if (!c.down.has(who)) { steps = steps.filter((s) => s.actor !== who || (acting0 && s.do === 'expression')); steps[0] = together(steps[0], acting0 ? 0.4 : 0.3); steps.unshift({ actor: who, do: 'walk', to }, ...(acting0 ? [together({ actor: who, do: 'look', target: e.who.find((a) => a !== who) ?? e.who[0], duration: 1.8 }, 0.1)] : [])); }
    // together 의 시각은 앞 본동작 기준이다. 엔진은 바로 앞 단계를 기준으로 세므로 시간순으로 늘어놓고 차이로 바꾼다
    steps = steps.reduce((groups, s) => { if (s.parallel && groups.length) groups.at(-1).push(s); else groups.push([s]); return groups; }, []).flatMap(([main, ...rest]) => {
      let before = 0;
      return [main, ...rest.sort((x, y) => (x.delay ?? 0) - (y.delay ?? 0)).map((s) => { const { delay = 0, ...x } = s, d = r2(delay - before); before = delay; return d ? { ...x, delay: d } : x; })];
    });
    changes(e, i, steps);
    for (const a of e.who) if (wasDown.includes(a) && e.act !== 'fall') c.down.delete(a);
    const rushed = acting0 && e.act === 'fall' && c.lunged === e.who[0]; if (e.act !== 'push') c.lunged = null; // 덤비다 넘어지는 것은 끊지 않고 잇는다
    if (LOW.has(e.act)) for (const a of e.who) c.feel[a] = e.act; else if (e.act !== 'ignore') for (const a of [...e.who, ...(['pet', 'comfort', 'hug', 'help'].includes(e.act) ? [e.target] : [])]) delete c.feel[a];
    const end = i === events.length - 1, beat = !i ? 'setup' : end && (FEELING.has(e.act) || HAPPY_END.has(e.act)) ? 'reaction' : i === twist ? 'twist' : 'action';
    const feel = i === twist ? null : !i ? (G && genre !== 'scary' && (HAPPY_END.has(e.act) || e.act === 'play') ? 'playful' : G && (!LOW.has(e.act) || genre === 'touching') ? G.open : G && LOW.has(e.act) ? 'sad' : 'playful') : G?.calm && HOSTILE.has(e.act) && genre !== 'scary' ? null : HOSTILE.has(e.act) ? 'tense' : end ? (HAPPY_END.has(e.act) ? 'happy' : ['cry', 'sad'].includes(e.act) ? 'sad' : 'playful') : null;
    const bgm = i === twist ? { cue: 'stop' } : feel && feel !== mood ? { cue: !i ? 'start' : 'change', mood: feel } : null;
    if (bgm) mood = feel;
    // 빠르게: 다음 주인공이 쉬고 있었으면 앞 행동이 다 끝나기 전에 끼어든다(컷이 늘어지지 않게)
    const cutIn = quick && i && beat !== 'twist' && events[i - 1].act !== 'fall' && ![steps[0].actor].flat().some((a) => busy.has(a)) ? { pause: -0.35 } : quick && beat === 'twist' ? { pause: 0.1 } : G && beat === 'twist' ? { pause: G.twist } : dropped ? { pause: -0.3 } : {}; // 떨어진 물건이 구르는 동안 다음 행동이 시작된다
    dropped = false;
    busy = new Set(steps.filter((s) => s.do !== 'look' && s.do !== 'expression').flatMap((s) => [s.actor].flat()));
    add(e, i, id, steps, beat, {
      ...cutIn, ...(rushed ? { pause: -0.3 } : {}), ...(acting0 && !quick && TENDER.has(e.act) && i < events.length - 1 ? { hold: 0.3 } : {}), ...(e.act === 'fall' ? { hold: quick ? 0.2 : 0.35 } : {}),
      ...(SOUND[e.act] ? { sfx: SOUND[e.act].map(([name, offset]) => ({ name, offset })) } : {}), ...(bgm ? { bgm } : {}),
      ...(trophy ? { camera: { preset: 'follow', subjects: [...e.who, ids[trophy]], fill: 0.72 } } : beat === 'reaction' ? { camera: { preset: e.who.length > 1 ? 'two_shot' : info[e.who[0]].human ? 'upper_body' : 'reaction', subjects: e.who, tight: true, ...(e.who.length > 1 ? { fill: 0.84 } : {}) } } : { camera: frame(e) }),
    });
    // 당한 쪽의 얼굴을 크게 한 번 보여 준다
    const victim = e.target && ['steal', 'scare', 'tease', 'scold', 'covet'].includes(e.act) && !end ? e.target : null;
    if (victim && !c.down.has(victim) && inserts < Math.min(2, room) && !exact && !(events[i + 1]?.who.includes(victim) && FEELING.has(events[i + 1].act))) {
      inserts++; c.cut = `${id}_face`; c.v = ways[c.cut] ?? 0;
      const look = { steal: e.try ? 'afraid' : 'angry', scare: 'surprise', tease: 'angry', scold: 'sad', covet: 'surprise' }[e.act];
      busy = new Set([victim]);
      // 네발 캐릭터가 입에 문 물건은 얼굴을 가린다: 놀라서 떨어뜨리게 하면 표정이 보인다
      const mouth = info[victim].human ? null : Object.keys(holder).find((p) => holder[p] === victim), shown = { ...c.act(victim, look, 1.2), ...(info[victim].human ? {} : { duration: 1.1 }) };
      if (mouth) { holder[mouth] = null; dropped = true; }
      add({ ...e, note: `${say(victim)}의 표정` }, i, c.cut, mouth ? [{ actor: victim, do: 'drop', prop: mouth }, together(shown, 0.25)] : [shown], 'action', { camera: { preset: info[victim].human ? 'face_closeup' : 'reaction', subjects: [victim], tight: true }, sfx: [{ name: 'gasp', offset: 0.1 }] });
    }
  }
  // 감정 없이 끝나면 마지막 표정을 붙인다: 이야기의 결과를 표정으로 마무리한다
  const last = events.at(-1);
  if (film && !exact && !FEELING.has(last.act) && (!HAPPY_END.has(last.act) || last.act === 'pet')) { // 분위기와 마지막 사건에 맞는 결말
    c.cut = 'ending'; c.v = ways.ending ?? 0; c.next = null; c.after = null;
    const won = prize({ act: 'celebrate', who: last.who }, events.length), f = finale({ genre, last, cast, info, down: c.down, act: c.act, together, face, len: c.len, prize: won });
    add({ who: f.who.slice(0, 2), act: f.kind === 'hug' ? 'hug' : f.kind === 'win' ? 'celebrate' : 'moved', ...(f.who[1] ? { target: f.who[1] } : {}), ...(won ? { prop: won } : {}), note: f.note }, 0, 'ending', f.steps, 'reaction', { camera: { preset: f.who.length > 1 ? 'two_shot' : 'upper_body', subjects: [...f.who.slice(0, 2), ...(won ? [ids[won]] : [])] }, bgm: f.bgm, ...(f.sfx ? { sfx: f.sfx } : {}) });
  } else if (!exact && !FEELING.has(last.act) && !HAPPY_END.has(last.act)) {
    const sadEnd = last.act === 'fall' || last.act === 'drop', who = sadEnd ? c.others(last.who).slice(0, 2) : acting && last.target && ['nuzzle', 'comfort', 'help'].includes(last.act) ? (last.act === 'help' ? Object.keys(info).slice(0, 3) : [last.who[0], last.target]) : [last.target && ['give', 'help'].includes(last.act) ? last.target : last.who[0]];
    const cast2 = who.length ? who : last.who; c.cut = 'ending'; c.v = ways.ending ?? 0;
    add({ who: cast2, act: 'laugh', note: `${cast2.map(say).join('·')}의 마무리 표정` }, 0, 'ending', c.all(cast2, sadEnd ? 'laugh' : 'happy', 2), 'reaction', { camera: { preset: cast2.length > 1 ? 'two_shot' : info[cast2[0]].human ? 'upper_body' : 'reaction', subjects: cast2, tight: true }, bgm: { cue: 'change', mood: 'happy' }, sfx: [{ name: 'giggle', offset: 0.2 }] });
  }
  if (story.cutList) scenes.splice(0, scenes.length, ...joinCuts(scenes, events, late));
  if (scenes.at(-1)?.beat === 'reaction') scenes.at(-1).hold = quick ? 0.1 : r2(Math.min(0.7, 0.5 * pace)); // 끝에는 엔진이 1초의 여운을 더 준다
  if (G?.calm || genre === 'touching') for (const s of scenes) if (s.sfx) { s.sfx = s.sfx.filter((x) => !(genre === 'touching' && ['sad_trombone', 'boing'].includes(x.name))); if (!s.sfx.length) delete s.sfx; } // 감동 장면의 슬픔을 우스운 소리로 깨지 않는다
  const meta = { id: String(story.meta?.id ?? 'story').replace(/[^\w-]/g, '_').slice(0, 60) || 'story', title: story.meta?.title ?? '이야기' };
  if (uni?.sound) for (const s of scenes) { // 세계관의 소리: 같은 뜻의 다른 소리로 바꾸고, 쓰지 않는 소리는 뺀다
    if (s.sfx) { s.sfx = s.sfx.map((x) => ({ ...x, name: uni.sound.sfx?.[x.name] === undefined ? x.name : uni.sound.sfx[x.name] })).filter((x) => x.name); if (!s.sfx.length) delete s.sfx; }
    if (s.bgm?.mood && uni.sound.bgm?.[s.bgm.mood]) s.bgm = { ...s.bgm, mood: uni.sound.bgm[s.bgm.mood] };
  }
  return { plan: { schema: PLAN_SCHEMA, ...(story.universe ? { universe: story.universe } : {}), meta, background, world, cast: people, props: placedProps, scenes }, notes, genre, late };
}

/**
 * 같은 CUT 의 행동들을 한 장면으로 잇는다. 이어지는 행동은 앞 행동이 끝난 뒤, 함께 하는 행동(sync)은 앞 행동과 같은 때에 시작한다.
 * 동시 행동은 사람마다 제 순서(after)를 따르므로 한쪽이 길어도 다른 쪽이 기다리지 않는다.
 */
function joinCuts(scenes, events, late) {
  const groups = (steps) => steps.reduce((all, s) => { if (s.parallel && all.length) all.at(-1).push(s); else all.push([s]); return all; }, []);
  const at = (sats) => { let t = 0; return sats.map((s) => { t += s.delay ?? 0; return { s, t }; }); }; // 이어 붙은 delay → 본동작 기준 시각
  const chain = (list) => { let t = 0; return list.sort((a, b) => a.t - b.t).map(({ s, t: when }) => { const { delay: _d, ...x } = s, d = r2(when - t); t = when; return d ? { ...x, delay: d } : x; }); };
  const out = [];
  for (const [i, scene] of scenes.entries()) {
    const e = events[i], last = out.at(-1);
    if (!last || last.id !== scene.id) { out.push({ ...scene, _groups: groups(scene.steps), _parts: [], _from: 0 }); continue; }
    const mine = groups(scene.steps), who = new Set(scene.steps.flatMap((s) => [s.actor].flat())), before = last._groups.slice(last._from), clash = before.flat().some((s) => [s.actor, s.target, s.from].flat().some((a) => who.has(a)));
    if (e.sync && !clash) { // 함께: 첫 동작을 같은 때에 시작하고, 나머지는 저마다 제 앞 동작을 따른다
      const tag = `${scene.id}_${i}`, [a0, ...as] = before, [b0, ...bs] = mine, base = a0[0].after ? { after: a0[0].after } : {};
      const head = [{ ...a0[0], id: a0[0].id ?? `${tag}a0` }, { ...b0[0], parallel: true, id: `${tag}b0` }, ...chain([...at(a0.slice(1)), ...at(b0.slice(1))])]; Object.assign(head[0], base);
      const run = (list, k, first) => { let prev = first; return list.map(([m, ...sats], n) => { const id = m.id ?? `${tag}${k}${n + 1}`, step = { ...m, id, after: m.after ?? prev }; prev = id; return [step, ...sats]; }); };
      const A = run(as, 'a', head[0].id), B = run(bs, 'b', `${tag}b0`);
      last._groups.splice(last._from, before.length, head, ...Array.from({ length: Math.max(A.length, B.length) }, (_, n) => [A[n], B[n]]).flat().filter(Boolean));
      const p = last._parts.at(-1) ?? last.story; p.who = [...new Set([p.who, e.who].flat())]; p.together = true;
    } else {
      last._from = last._groups.length; last._groups.push(...mine);
      const step = last._groups.slice(0, last._from).flat().length, s = scene.story ?? {};
      last._parts.push({ step, act: s.act ?? e.act, who: e.who, ...(s.target ? { target: s.target } : {}), ...(s.prop ? { prop: s.prop } : {}) });
      for (const x of scene.sfx ?? []) (late[scene.id] ??= []).push({ step, name: x.name, offset: x.offset });
    }
    if (scene.bgm && !last.bgm) last.bgm = scene.bgm;
    if (scene.beat === 'twist' || scene.beat === 'reaction') last.beat = last.beat === 'setup' ? 'setup' : scene.beat;
    if (scene.hold) last.hold = Math.max(last.hold ?? 0, scene.hold);
    if (scene.note && !last.note.includes(scene.note)) last.note = `${last.note} → ${scene.note}`.slice(0, 200);
    const subjects = [...new Set([...(last.camera?.subjects ?? []), ...(scene.camera?.subjects ?? [])])]; last.camera = { preset: 'follow', subjects, fill: subjects.length > 1 ? 0.88 : 0.8 };
  }
  return out.map(({ _groups, _parts, _from, ...s }) => ({ ...s, steps: _groups.flat(), ...(_parts.length ? { parts: _parts.map((p) => ({ ...p, who: [p.who].flat() })) } : {}) }));
}

/** 부딪히고 잡고 넘어지는 소리는 계산된 접촉 순간에 맞춘다 */
const HIT = { helpup: 'pop', kick: 'pop', caught: 'pop', clap: 'pop', handshake: 'pop', nuzzle: 'ding', bump: 'boing', take: 'squeak', push: 'pop', pickup: 'pop', handover: 'ding', pet: 'ding', hug: 'ding', bite: 'crunch', drop: 'thud', throw: 'whoosh', dodge: 'whoosh', fall: 'thud' };
function alignSound(plan, { scene, cuts, steps }, assets, late = {}) {
  let ev = null;
  /** 놓은 물건이 처음 바닥에 닿는 때: 내려가다가 다시 튀거나 멈추는 프레임 */
  const landing = (e) => {
    const p = scene.props.find((x) => x.id === e.prop), up = new Vector3(0, (assets.registry.props[p?.asset]?.size[1] ?? 0) / 2, 0), fps = scene.meta.fps;
    if (!p) return e.t + 0.45;
    ev ??= createEvaluator(scene, assets.masters, assets.registry);
    const y = (f) => { const s = ev.frame(f).props[p.id]; return up.clone().applyQuaternion(new Quaternion(...s.q)).y + s.p[1]; }, from = Math.round(e.t * fps) + 3;
    for (let f = from; f < Math.min(ev.frames - 1, from + 45); f++) if (y(f) < y(from) - 0.05 && y(f + 1) >= y(f) - 0.002) return f / fps;
    return e.t + 0.45;
  };
  const hits = [...(scene.events ?? []).filter((e) => HIT[e.type]).map((e) => ({ t: e.type === 'drop' ? landing(e) : e.type === 'take' && e.fail ? e.t + 0.15 : e.t, name: HIT[e.type] })), ...(scene.effects ?? []).filter((e) => e.kind === 'star' && !(scene.events ?? []).some((x) => x.type === 'fall' && Math.abs(x.t - e.t) < 1)).map((e) => ({ t: e.t, name: 'thud' }))].sort((a, b) => a.t - b.t);
  let base = 0;
  for (const [i, c] of cuts.entries()) {
    const from = c.from / scene.meta.fps, to = (c.to + 1) / scene.meta.fps, list = [], start = base; base += plan.scenes[i].steps.length;
    const extra = (late[c.id] ?? []).flatMap((x) => { const t = steps?.[start + x.step]?.t0; return t === undefined ? [] : [{ name: x.name, offset: r2(Math.max(0, t - from + x.offset)) }]; }); // 같은 CUT 에서 뒤에 이어진 행동의 소리
    for (const h of hits) if (h.t >= from && h.t < to && !list.some((x) => x.name === h.name && h.t - from - x.offset < 0.5)) list.push({ name: h.name, offset: r2(h.t - from) });
    const known = new Set(Object.values(HIT)), rest = [...(plan.scenes[i].sfx ?? []), ...extra].filter((x) => !(list.length && known.has(x.name) && x.name !== 'whoosh') && x.offset < to - from);
    const all = [...rest, ...list].sort((a, b) => a.offset - b.offset);
    if (all.length) plan.scenes[i].sfx = all; else delete plan.scenes[i].sfx;
  }
}

/** 넘어질 때의 별은 몸이 실제로 바닥에 닿는 순간에 나온다(동작마다 닿는 때가 다르다) */
function alignLanding(plan, { scene, cuts }, assets) {
  let ev = null;
  for (const [i, c] of cuts.entries()) for (const [k, star] of plan.scenes[i].steps.entries()) {
    if (star.do !== 'effect' || star.kind !== 'star' || !star.parallel) continue;
    const from = c.from / scene.meta.fps, fx = (scene.effects ?? []).filter((e) => e.t >= from && e.t * scene.meta.fps <= c.to + 1 && e.actor === star.actor), hit = fx.find((e) => e.kind === 'star');
    if (!hit) continue;
    ev ??= createEvaluator(scene, assets.masters, assets.registry);
    const y = (f) => ev.frame(f).actors[star.actor].world[ev.chars[star.actor].master.joints[0].name].elements[13], end = y(c.to);
    let f = c.to;
    while (f > c.from && y(f - 1) < end + 0.06) f--;
    const move = f / scene.meta.fps - hit.t;
    if (Math.abs(move) < 0.05 || (star.delay ?? 0) + move < 0 || f >= c.to - 3) continue;
    plan.scenes[i].steps[k] = { ...star, delay: r2((star.delay ?? 0) + move) };
    for (const e of fx) e.t += move;
  }
}

/** 할 일이 끝난 뒤 서 있기만 하는 시간을 줄인다. 감정을 남기는 멈춤(분위기별 idle)은 지킨다. 다음 CUT 을 그만큼 앞당긴다 */
export function idleTails({ scene, cuts }) {
  const fps = scene.meta.fps, STILL = /^(m_wait|m_idle|m_floor_sit_idle|lie|sit)/;
  return cuts.map((c) => {
    const a = c.from / fps, b = (c.to + 1) / fps, ends = [a];
    for (const x of scene.actors) {
      for (const k of x.clips) if (k.t0 < b && k.t1 > a && (k.action || k.travel || k.gait) && !STILL.test(k.action ?? '')) ends.push(Math.min(b, k.t1));
      for (const e of x.expressions ?? []) if (e.t >= a && e.t < b) ends.push(Math.min(b, e.t + 0.8));
    }
    for (const e of scene.events ?? []) if (e.t >= a && e.t < b && !['sfx', 'bgm'].includes(e.type)) ends.push(Math.min(b, (e.until ?? e.t) + 0.5));
    return { id: c.id, seconds: b - a, idle: Math.max(0, b - Math.max(...ends)) };
  });
}
/** 빠르게 넘기다 1초보다 짧아진 CUT 은 다음 CUT 을 늦춰 1초를 채운다 */
function lengthen(best, assets) {
  const fps = best.made.scene.meta.fps, plan = structuredClone(best.plan); let add = 0;
  for (const [i, c] of best.made.cuts.entries()) {
    const next = plan.scenes[i + 1], need = TIMING.cutMin + 1 / fps - (c.to + 1 - c.from) / fps; if (!next || need <= 1 / fps + 1e-6) continue;
    next.pause = r2((next.pause ?? 0) + need); add += need;
  }
  if (!add) return;
  if (plan.meta.duration) plan.meta.duration = r2(plan.meta.duration + add);
  const made = compilePlan({ ...plan, meta: { ...plan.meta, fps } }, assets, { draft: true });
  if (made.ok) Object.assign(best, { plan, made, seconds: r2(made.scene.meta.duration) });
}
function tighten(best, assets, least, floor = -Infinity) {
  const G = GENRES[best.genre] ?? GENRES.comedy, fps = best.made.scene.meta.fps;
  let total = best.seconds, plan = structuredClone(best.plan), cut = 0;
  for (const [i, t] of idleTails(best.made).entries()) {
    const next = plan.scenes[i + 1]; if (!next) continue;
    const over = Math.min(t.idle - G.idle, total - least, 1.2, t.seconds - floor); if (over < 0.12) continue;
    next.pause = Math.round(((next.pause ?? 0) - over) * 100) / 100; total -= over; cut += over;
  }
  if (!cut) return;
  const made = compilePlan({ ...plan, meta: { ...plan.meta, fps } }, assets, { draft: true });
  if (!made.ok) return;
  const bad = (m, p) => inspect(m, p, assets, { step: 4, draft: true }).cuts.flatMap((x) => x.issues.filter((k) => k.level === 'fix')).length;
  if (bad(made, plan) > bad(best.made, best.plan)) return;
  Object.assign(best, { plan, made, seconds: Math.round(made.scene.meta.duration * 100) / 100, trimmed: Math.round(cut * 100) / 100 });
}

const LAYOUTS = [{ reach: 2.3, depth: 0 }, { reach: 2.3, depth: 0, mirror: true }, { reach: 1.8, depth: 0.2 }, { reach: 2.8, depth: 0.1 }, { reach: 1.8, depth: 0.3, mirror: true }, { reach: 2.6, depth: -0.2, mirror: true }];

/**
 * 이야기 구조 → 연출 계획. 배치와 방법을 바꿔 가며 빠르게 계산해 보고 가장 문제가 적은 것을 고른다.
 * budget: 계산량 한도(계산한 프레임 × 캐릭터 수). 시간으로 끊지 않으므로 느린 컴퓨터에서도 같은 이야기는 같은 연출이 된다.
 * @returns {ok, errors, plan, report:{tries, work, seconds, fixes, notes}}
 */
const WORK = 36_000;
export function directStory(story, assets, { fps = 30, budget = WORK } = {}) {
  connect(assets.masters);
  const rules = assets.masters.packs?.universe?.story ?? null;
  if (rules && story.beats) story = { ...story, meta: { ...(rules.genre && !story.meta?.genre ? { genre: rules.genre } : {}), ...story.meta }, beats: abilities(story, rules, assets) };
  if (Array.isArray(story.beats) && !story.settled && story.beats.every((b) => b && typeof b === 'object' && b.act && [b.who].flat().every((w) => typeof w === 'string'))) { // 외부 AI 가 쓴 이야기 구조도 같은 규칙으로 정리한다
    const beats = story.beats.map((b) => ({ ...b, who: [b.who].flat(), ...(b.into ? { into: [b.into].flat() } : {}), ...(['wear', 'doff', 'peek'].includes(b.act) && !b.prop ? { prop: 'blindfold' } : {}), ...(b.act === 'pour' ? { prop: b.prop ?? 'bottle_drink', into: [b.into ?? 'cup_clear'].flat() } : {}) })); beats.worn = story.worn ?? [];
    if (beats.some((b) => ['wear', 'doff', 'peek', 'swap', 'pour'].includes(b.act) || (['eat', 'drink'].includes(b.act) && b.who.length > 1))) { for (const b of beats) if (b.act === 'swap') b.things = [b.prop, b.other].filter(Boolean); const set = settle(beats, { registry: assets.registry, edible: (p) => FOOD.includes(p) || Boolean(assets.registry.props[p]?.eat), props: story.props ?? [] }); if (set.bad.length) return { ok: false, errors: set.bad.map((x) => ({ code: 'BAD_STORY', path: 'beats', message: x.why, fix: x.fix })), plan: null }; story = { ...story, beats: set.beats, items: { ...story.items, ...set.items }, ...(set.assume.length ? { assume: set.assume } : {}) }; }
  }
  if (Array.isArray(story.beats) && !story.cutList && (story.beats.some((b) => b?.cut !== undefined) || story.beats.length > CAPACITY.cuts)) { const per = story.beats.length > CAPACITY.cuts ? Math.ceil(story.beats.length / 12) : 1; story = { ...story, beats: story.beats.map((b, i) => ({ ...b, cut: b.cut ?? 1000 + Math.floor(i / per) })) }; story.cutList = [...new Set(story.beats.map((b) => b.cut))].map((n) => ({ n })); }
  const errors = checkStory(story, assets);
  if (errors.length) return { ok: false, errors, plan: null };
  story = { ...story, beats: story.beats.map((b) => ({ ...b, who: [b.who].flat() })) };
  let [lo, hi] = story.meta?.seconds ?? [15, 25]; if (hi > 59) { hi = 59; lo = Math.min(lo, 55); } // 정밀 계산에서 조금 늘어도 60초를 넘지 않게
  if (story.cutList) budget = Math.min(budget, 24_000); // 행동이 많은 이야기는 한 번 계산이 길다: 서버 제한 시간 안에 끝낸다
  const start = Date.now(), fixes = [];
  let best = null, tries = 0, work = 0, lastErrors = [], pace = 1, quick = false; // 앞 배치에서 맞춘 빠르기는 다음 배치도 이어 쓴다
  /** 구경하던 캐릭터가 비켜설 자리: 그 CUT 동안 다른 캐릭터가 지나지 않는 가까운 빈 곳 */
  const stepAside = (made, plan, id, cutId) => {
    const ev = createEvaluator(made.scene, assets.masters, assets.registry, { refine: false }), cut = made.cuts.find((x) => x.id === cutId), bg = backgroundOf(plan, assets.registry), zone = bg.zones[0], blocks = floorBlocks(solidBoxes(bg.placements, assets.registry));
    const at = (f, who) => { const m = ev.frame(f).actors[who].world[ev.chars[who].master.joints[0].name].elements; return [m[12], m[14]]; };
    const from = at(cut.from, id), busy = [];
    for (let f = cut.from; f <= cut.to; f += 6) for (const x of plan.cast) if (x.id !== id) { busy.push(at(f, x.id)); if (isFilm(plan.world)) for (const [j, e] of Object.entries(ev.frame(f).actors[x.id].world)) if (/_j_(head|hand_|wrist_|ankle_)/.test(j) && e.elements[13] < 0.9) busy.push([e.elements[12], e.elements[14]]); } // 누운 몸은 머리와 발끝까지 피한다
    let spot = null, score = -Infinity; const front = isActed(made.scene.world) ? Math.min(...busy.map((b) => b[1])) : null; // 카메라 앞쪽으로 비켜서면 주인공을 가린다
    for (const d of [0.7, 1.1, 1.5]) for (let k = 0; k < 16; k++) {
      const want = [from[0] + Math.sin((k / 8) * Math.PI) * d, from[1] + Math.cos((k / 8) * Math.PI) * d], q = nearestOpen(zone, blocks, want, 0.34);
      if (Math.hypot(q[0] - want[0], q[1] - want[1]) > 0.25) continue; // 벽에 살짝 걸리면 방 안쪽으로 당긴다
      const gap = Math.min(front === null ? 1.1 : 1.35, ...busy.map((b) => Math.hypot(b[0] - q[0], b[1] - q[1])));
      if (front !== null && gap < 0.95) continue;
      const free = gap - d * 0.05 - (front === null ? 0 : 0.6 * Math.max(0, q[1] - front + 0.15));
      if (free > score) { score = free; spot = q.map(r2); }
    }
    return score > (front === null ? 0.6 : 0.2) ? spot : null;
  };
  const better = (a, b) => !b || a.cost < b.cost - 1e-6;
  for (const layout of LAYOUTS) {
    const ways = {}, aside = {};
    let stuck = 0, trim = 0, last = null;
    for (let k = 0; k < 14 && work < budget; k++) {
      tries++;
      const drawn = () => draftPlan(story, assets, { layout, ways, pace, quick, aside });
      let { plan, notes, genre, late } = drawn();
      while (last && JSON.stringify(plan) === last.text && ways[last.cut] < 4) { ways[last.cut]++; ({ plan, notes, genre, late } = drawn()); } // 방법을 바꿔도 같은 계획이면 계산하지 않고 다음 방법으로
      if (last && JSON.stringify(plan) === last.text) break;
      last = null;
      const text = JSON.stringify(plan);
      const bad = notes.filter((n) => n.level === 'error');
      if (bad.length) return { ok: false, errors: bad.map((n) => ({ code: 'BAD_STORY', path: n.cut, message: n.message, fix: n.hint ?? '문장을 다르게 적으세요' })), plan: null };
      let made;
      try { made = compilePlan({ ...plan, meta: { ...plan.meta, fps } }, assets, { draft: true }); } catch (e) { lastErrors = [{ code: 'BAD_STORY', path: 'beats', message: e.message, fix: '행동 순서를 바꿔 보세요' }]; break; }
      const bump = (id, why) => { last = { cut: id, text }; ways[id] = (ways[id] ?? 0) + 1; if (!fixes.some((x) => x.cut === id && x.why === why)) fixes.push({ cut: id, why }); return ways[id] < 4; };
      work += (made.scene?.meta.duration ?? (lo + hi) / 2) * fps * Math.max(1, plan.cast.length);
      if (!made.ok) {
        const at = plan.scenes[+/^scenes\[(\d+)\]/.exec(made.errors[0].path)?.[1]]?.id;
        lastErrors = made.errors.map((x) => { const n = +/^scenes\[(\d+)\]/.exec(x.path)?.[1]; return plan.scenes[n] ? { ...x, message: `CUT ${n + 1}(${plan.scenes[n].note}): ${x.message}` } : x; }); // 어느 CUT 의 일인지 문장으로 알려 준다
        if (!at || !bump(at, made.errors[0].message)) break; // 이 배치로는 안 된다
        continue;
      }
      // 엔진이 끝에 붙이는 1초의 여운은 시간이 모자라면 0.3초까지 줄인다
      trim = quick ? Math.min(0.7, Math.max(0, made.scene.meta.duration - hi)) : 0;
      if (trim > 0) plan.meta.duration = r2(made.scene.meta.duration - trim);
      const seconds = plan.meta.duration ?? made.scene.meta.duration, off = Math.max(0, lo - seconds, seconds - hi);
      if (off > 0.05 && stuck < 3) { const next = Math.min(1.7, Math.max(0.62, pace * ((lo + hi) / 2 / seconds) ** 1.3)); if (Math.abs(next - pace) > 0.01) { if (better({ cost: 500 + off * 5 }, best)) best = { plan, notes, genre, late, made, seconds, cost: 500 + off * 5, layout, ways: { ...ways } }; pace = next; stuck++; continue; } }
      if (seconds > hi && !quick) { quick = true; stuck = 0; pace = 0.8; continue; }
      const found = inspect(made, plan, assets, { step: 4, draft: true }).cuts, soft = isFilm(plan.world) ? 0.2 * Math.min(4, found.flatMap((x) => x.issues).filter((i) => i.level === 'review' && /OCCLUDED|EDGE|BALL|PENETRATION/.test(i.code)).length) : 0; // 고칠 문제가 똑같이 없으면 얼굴이 가려지거나 잘리는 순간이 적은 배치를 고른다
      const issues = found.flatMap((x) => x.issues.filter((i) => i.level === 'fix' && !(i.code === 'CUT_SHORT' && isFilm(plan.world))).map((i) => ({ ...i, cut: x.id }))); // 짧은 CUT 은 마지막에 lengthen 이 채운다
      const cost = off * 5 + soft + issues.reduce((n, i) => n + 1 + (i.amount ?? 0) * 10, 0);
      if (better({ cost }, best)) best = { plan, notes, genre, late, made, seconds, cost, layout, ways: { ...ways } };
      if (!issues.length) break;
      const worst = issues.sort((a, b) => (b.amount ?? 0) - (a.amount ?? 0))[0];
      const scene = plan.scenes.find((x) => x.id === worst.cut), acting = new Set(scene.steps.filter((x) => x.do !== 'look' && x.do !== 'expression').flatMap((x) => [x.actor, x.target, x.from].flat().filter(Boolean)));
      const idle = (worst.who ?? []).find((x) => plan.cast.some((p) => p.id === x) && !acting.has(x) && !aside[worst.cut]?.[x]), to = idle && !plan.props.some((p) => p.id === 'stage_table') && stepAside(made, plan, idle, worst.cut);
      if (to) { (aside[worst.cut] ??= {})[idle] = to; fixes.push({ cut: worst.cut, why: `${worst.message} → ${idle} 가 비켜섬` }); continue; }
      if (!bump(worst.cut, worst.message)) break;
    }
    if (best && best.cost < 0.5) break;
  }
  if (!best) return { ok: false, errors: lastErrors.length ? lastErrors : [{ code: 'BAD_STORY', path: 'beats', message: '정해 둔 계산량 안에서 연출을 찾지 못했습니다', fix: '한 CUT 에 이어지는 행동을 나누거나 영상 길이를 늘려 보세요' }], plan: null };
  if (isFilm(best.plan.world)) { lengthen(best, assets); tighten(best, assets, lo, story.cutList ? TIMING.cutMin + 0.05 : undefined); }
  alignLanding(best.plan, best.made, assets);
  alignSound(best.plan, best.made, assets, best.late);
  if (best.plan.meta.duration) { // 끝의 여운을 줄인 길이는 빠른 계산으로 정했다. 정밀 계산의 끝이 그보다 늦으면 그만큼 늘린다
    const exact = (meta) => compilePlan({ ...best.plan, meta: { ...meta, fps } }, assets), { duration, ...open } = best.plan.meta;
    if (exact(best.plan.meta).errors?.some((e) => e.code === 'DURATION_EXCEEDED')) { const free = exact(open); if (free.ok) { best.plan.meta.duration = r2(Math.max(duration, free.scene.meta.duration - 0.7)); best.seconds = best.plan.meta.duration; } }
  }
  return { ok: true, errors: [], plan: best.plan, report: { tries, work: Math.round(work), ms: Date.now() - start, seconds: best.seconds, target: [lo, hi], layout: best.layout, replaced: best.ways, fixes, ...(best.genre ? { genre: best.genre, trimmed: best.trimmed ?? 0 } : {}), counts: { cuts: best.plan.scenes.length, actions: story.beats.length }, notes: [...best.notes, ...(best.seconds > hi + 0.5 ? [{ level: 'review', code: 'LONGER', message: `적힌 행동을 모두 담아 ${best.seconds.toFixed(1)}초가 되었습니다(요청 ${lo}~${hi}초)`, hint: '길이를 줄이려면 행동을 줄이거나 두 편으로 나누세요' }] : []),
    ...story.beats.filter((b) => b.was).map((b) => ({ level: 'review', code: 'REPLACED', message: `${say(b.who[0])} 가 할 수 없는 행동이라 바꿨습니다: ${ACTS[b.was]?.name ?? b.was} → ${ACTS[b.act]?.name ?? b.act}` })), ...(story.assume ?? []).map((m) => ({ level: 'review', code: 'ASSUMED', message: m })), ...(story.partial ?? []).filter((x) => x.minor).map((x) => ({ level: 'review', code: 'GESTURE', message: `작은 몸짓은 따로 만들지 않았습니다: ${x.part}` })), ...(story.unread ?? []).map((s) => ({ level: 'review', code: 'UNREAD', message: `읽지 못한 문장: ${s}`, hint: '다른 말로 적거나 연출 계획에 직접 추가' })), ...(story.missing ?? []).map((m) => ({ level: 'review', code: 'MISSING', message: `가진 자산에 없는 ${{ prop: '물건', character: '캐릭터', background: '배경' }[m.kind]}: ${m.word}`, hint: '빼고 연출했습니다' }))] } };
}
