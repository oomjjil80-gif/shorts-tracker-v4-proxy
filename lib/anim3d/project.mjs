// Tracker 가 쓰는 3D 제작 규칙: 계획 + 저장한 편집 → 장면·CUT 구간·승인 해시. 같은 입력이면 어디서 계산해도 같은 결과다.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { loadAssets, loadUniverse, readUniverse, staticKey, universes } from './engine/assets.mjs';
import { connect, HOME } from './engine/registry.mjs';
import { CHAR_KEY } from './engine/characters.mjs';
import { catalog, compilePlan, planJsonSchema, PLAN_SCHEMA } from './engine/plan.mjs';
import { createEditor } from './engine/editor.mjs';
import { bake } from './engine/stage.mjs';
import { lightKey } from './engine/mood.mjs';
import { framingStats } from './engine/shotplan.mjs';
import { directStory, searchMotions } from './auto/autodirect.mjs';
import { inspect } from './auto/precheck.mjs';
import { HOME_CAST, parseStory, storyGuide, STORY_SCHEMA, wordsOf } from './auto/story.mjs';
import { isStudio, outputSeconds, timeMap } from './engine/world.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
export const SETTINGS = Object.freeze({ width: 1080, height: 1920, fps: 30, codec: 'h264', crf: 18, preset: 'medium' });
export const LIMITS = Object.freeze({ seconds: 60, scenes: 20, steps: 120, cast: 4, props: 12, ops: 300, bytes: 120_000, story: 8_000 });
const sha256 = (x) => createHash('sha256').update(x).digest('hex');
const stable = (v) => (Array.isArray(v) ? v.map(stable) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, stable(v[k])])) : v);
export const hashOf = (v) => sha256(JSON.stringify(stable(v)));

/** 결과 그림에 영향을 주는 코드의 해시(미리보기 화면 코드는 제외). 엔진이 바뀌면 이전 승인으로는 렌더하지 않는다. */
export function engineVersion() {
  const files = [...readdirSync(join(HERE, 'engine')).sort().map((f) => join(HERE, 'engine', f)), ...['player.js', 'env.js', 'fastenv.js', 'look.js', 'limb.js', 'studio.js', 'cinema.js', 'shade.js', 'coarse.js', 'pack.js', 'store.mjs', 'render.mjs'].map((f) => join(HERE, 'three', f))];
  return sha256(files.map((f) => sha256(readFileSync(f))).join()).slice(0, 16);
}

const refuse = (code, path, message, fix) => ({ ok: false, errors: [{ code, path, message, fix }] });
const isObject = (x) => x && typeof x === 'object' && !Array.isArray(x);

/** 신뢰할 수 없는 입력의 크기·숫자 한도. 통과한 뒤에만 계산한다. */
function guard(plan, ops) {
  if (!isObject(plan)) return refuse('BAD_SCHEMA', '$', '연출 계획이 JSON 객체가 아닙니다', `"schema": "${PLAN_SCHEMA}" 로 시작하는 JSON`);
  if (JSON.stringify([plan, ops]).length > LIMITS.bytes) return refuse('TOO_LARGE', '$', '연출 계획이 너무 큽니다', '장면을 나누세요');
  for (const [key, max] of [['scenes', LIMITS.scenes], ['cast', LIMITS.cast], ['props', LIMITS.props]]) {
    const list = plan[key] ?? [];
    if (!Array.isArray(list) || !list.every(isObject)) return refuse('BAD_PARAM', key, `${key} 는 객체 목록이어야 합니다`, '');
    if (list.length > max) return refuse('TOO_LARGE', key, `${key} 는 ${max}개까지입니다`, '');
  }
  if (!plan.scenes?.length || !plan.cast?.length) return refuse('BAD_PARAM', '$', 'cast 와 scenes 가 필요합니다', '캐릭터와 장면을 1개 이상');
  if (plan.scenes.some((s) => !Array.isArray(s.steps) || !s.steps.every(isObject)) || plan.scenes.reduce((n, s) => n + s.steps.length, 0) > LIMITS.steps) return refuse('BAD_PARAM', 'scenes', `장면마다 steps 목록이 필요하고 세부 동작(steps)은 모두 ${LIMITS.steps}개까지입니다`, '');
  if (!Array.isArray(ops) || ops.length > LIMITS.ops || !ops.every(isObject)) return refuse('BAD_OPS', 'ops', '저장된 수정 내용이 올바르지 않습니다', '미리보기를 다시 열어 저장');
  let bad = null;
  const walk = (v, path) => {
    if (typeof v === 'number' && !(Math.abs(v) <= 360)) bad ??= path;
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) if (path !== '$.meta') walk(x, `${path}.${k}`);
  };
  walk(plan, '$');
  walk(ops, 'ops');
  return bad ? refuse('BAD_PARAM', bad, '숫자가 허용 범위를 벗어났습니다', '-360~360') : null;
}

// 카메라 계획 계산이 10초쯤 걸리므로 같은 계획의 결과를 이 기계의 임시 폴더에 둔다(없어도 결과는 같다)
const CACHE = join(tmpdir(), 'anim3d-compiled');
function compileCached(plan, assets, opts) {
  const file = join(CACHE, `${hashOf([plan, opts, engineVersion(), assets.masters, assets.registry])}.json`);
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { /* 처음 계산하는 계획 */ }
  const { ok, errors, scene, cuts, swapped } = compilePlan(plan, assets, opts), more = swapped ? { swapped } : {};
  if (ok) {
    mkdirSync(CACHE, { recursive: true, mode: 0o700 });
    writeFileSync(`${file}.${process.pid}`, JSON.stringify({ ok, errors, scene, cuts, ...more }), { mode: 0o600 });
    renameSync(`${file}.${process.pid}`, file);
  }
  return { ok, errors, scene, cuts, ...more };
}

/** 세계관을 적지 않은 계획·이야기는 GlobloAni 다. only: 계획에 나오는 캐릭터만 싣는다 */
const referenceAssets = (version, universe = null, only = null) => (universe && universe !== HOME ? loadUniverse(universe, only) : loadAssets({ actors: [{ master: `x@${version}` }] }));
/** 이야기 글의 "세계관: …" 줄 → 등록된 세계관(id@버전). 적지 않으면 null(GlobloAni) */
function universeIn(text) {
  const asked = /^[\s\-*•■#]*세계관\s*[:：]\s*(.+?)\s*$/m.exec(text)?.[1]; if (!asked) return { rest: text, universe: null };
  const flat = (s) => s.toLowerCase().replace(/\s+/g, ''), known = Object.entries(universes()), hit = known.find(([id]) => [id, readUniverse(id).name, ...readUniverse(id).words].some((w) => flat(w) === flat(asked)));
  return { rest: text.replace(/^[\s\-*•■#]*세계관\s*[:：].*$/m, ''), universe: !hit || hit[0] === HOME ? null : hit.join('@'), ...(hit ? {} : { unknown: asked, known: known.map(([id]) => readUniverse(id).name) }) };
}

/** 이 서버에서 만들 수 있는 세계관인가. allowed 를 주지 않으면 모두 된다(권리 확인을 마쳤거나 시험 환경) */
function notAllowed(universe, allowed) {
  const id = String(universe ?? HOME).split('@')[0]; const guest = allowed && !allowed.includes(HOME) && allowed.includes(id) && readUniverse(id).characters.some((c) => HOME_CAST.includes(String(c).split('@')[0])); // GlobloAni 캐릭터가 나오는 다른 세계관은 GlobloAni 와 같은 권리가 필요하다
  if (!allowed || (allowed.includes(id) && !guest)) return null;
  const name = (x) => { try { return readUniverse(x).name; } catch { return x; } };
  return refuse('UNIVERSE_NOT_ALLOWED', 'universe', `${name(id)} 세계관은 캐릭터 이용 권리를 확인하기 전이라 이 서버에서 만들 수 없습니다`, allowed.length && !guest ? `기획안에 "세계관: ${name(allowed[0])}" 한 줄을 넣으세요(사용 가능: ${allowed.map(name).join(', ')})` : '권리를 확인한 세계관을 고르세요');
}
/** 화면의 세계관 목록: 등록된 순서대로 이름과 등장인물. 자산이 없는 세계관은 뺀다 */
export function listUniverses({ masterVersion, allowed }) {
  return Object.keys(universes()).filter((id) => !notAllowed(id, allowed)).flatMap((id) => { try { const a = referenceAssets(masterVersion, id); connect(a.masters); return [{ id, ref: `${id}@${universes()[id]}`, name: readUniverse(id).name, characters: catalog(a).characters.map((c) => ({ id: c.id, name: wordsOf(c.id)?.find((w) => /[가-힣]/.test(w)) ?? c.id })) }]; } catch { return []; } });
}

/** 기획안에서 만들 수 없는 내용. 조용히 빼거나 비슷한 것으로 바꾸지 않고 먼저 알린다(allowSkip 이면 알고서 빼고 만든다) */
function unsupported(story) {
  const at = (cut) => (cut === undefined ? '' : `CUT ${cut} · `), what = { prop: '물건', character: '캐릭터', background: '배경' };
  return [
    ...(story.conflicts ?? []).map((x) => ({ message: `${x.why}: ${x.note}`, fix: x.fix })),
    ...(story.unread ?? []).map((s) => ({ message: `만들 수 있는 동작에서 찾지 못한 문장: ${s}`, fix: '비슷한 다른 동작으로 바꿔 적으세요' })),
    ...(story.partial ?? []).filter((x) => !x.minor).map((x) => ({ message: `${at(x.cut)}만들 수 있는 동작에서 찾지 못한 부분: “${x.part}”`, fix: `문장: ${x.sentence}` })),
    ...(story.missing ?? []).map((m) => ({ message: `가진 자산에 없는 ${what[m.kind] ?? '것'}: ${m.word}`, fix: '있는 것으로 바꿔 적으세요' })),
    ...(story.idle ?? []).map((n) => ({ message: `CUT ${n} 에 만들 수 있는 행동이 없습니다`, fix: '누가 무엇을 하는지 한 문장으로 적으세요' })),
  ].map((e) => ({ code: 'UNSUPPORTED', path: '', ...e, skippable: true }));
}

/** 이야기(문장 또는 globloani.story/1) → 연출 계획. AI 호출 없음. 저장·승인하는 것은 여기서 나온 연출 계획이다. */
export function directProject({ story, masterVersion, allowed, allowSkip = false }) {
  if (typeof story === 'string' ? !story.trim() : !isObject(story)) return refuse('BAD_STORY', 'story', '이야기가 비어 있습니다', '누가 무엇을 하는지 한 문장씩 적으세요');
  if (JSON.stringify(story).length > LIMITS.story) return refuse('TOO_LARGE', 'story', '이야기가 너무 깁니다', `${LIMITS.seconds}초 안에 담을 CUT 내용만 남기고 ${LIMITS.story.toLocaleString()}자 아래로 줄이세요`);
  let universe = isObject(story) ? story.universe ?? null : null;
  if (typeof story === 'string') {
    const found = universeIn(story); if (found.unknown) return refuse('UNKNOWN_UNIVERSE', 'story', `등록되지 않은 세계관: ${found.unknown}`, `사용 가능: ${found.known.join(', ')}`);
    ({ rest: story, universe } = found);
  }
  const closed = notAllowed(universe, allowed); if (closed) return closed;
  let assets; try { assets = referenceAssets(masterVersion, universe && !universe.includes('@') && universe !== HOME ? `${universe}@${universes()[universe]}` : universe); } catch (e) { return refuse('UNKNOWN_UNIVERSE', 'universe', e.message, `사용 가능: ${Object.keys(universes()).join(', ')}`); }
  connect(assets.masters); // 등록한 캐릭터의 이름을 먼저 알아야 글에서 찾는다
  if (typeof story === 'string') story = { ...(universe ? { universe: `${assets.universe.id}@${assets.universe.version}` } : {}), ...parseStory(story, { registry: assets.registry, characters: Object.keys(assets.masters.characters), match: (text, who) => searchMotions(text, assets, who)[0]?.id ?? null }) };
  if (assets.universe) story = { ...story, universe: `${assets.universe.id}@${assets.universe.version}` };
  const lost = allowSkip ? [] : unsupported(story); if (lost.length && story.beats?.length) return { ok: false, errors: lost, story };
  const made = directStory(story, assets, { fps: SETTINGS.fps });
  return made.ok ? { ok: true, errors: [], story, plan: made.plan, report: made.report } : { ok: false, errors: made.errors, story };
}

/** 계획(+편집) → 장면. 실패하면 {ok:false, errors}. 이야기를 주면 먼저 연출 계획으로 바꾼다. precheck: 제작 전 검사까지 한다(렌더는 막지 않는다) */
export function buildProject({ plan, story, ops = [], minSeconds = {}, masterVersion, precheck = false, allowed, allowSkip = false }) {
  let directed = null;
  if (story === undefined && plan?.schema === STORY_SCHEMA) story = plan;
  if (story !== undefined) {
    directed = directProject({ story, masterVersion, allowed, allowSkip });
    if (!directed.ok) return directed;
    plan = directed.plan;
  }
  const blocked = guard(plan, ops);
  if (blocked) return blocked;
  const world = plan.universe && plan.universe !== HOME ? plan.universe : null, names = plan.cast.map((c) => String(c.character ?? '').split('@')[0]).map((k) => CHAR_KEY[k] ?? k);
  if (world && !String(world).includes('@')) return refuse('UNKNOWN_UNIVERSE', 'universe', `세계관은 버전까지 적습니다: ${world}`, `"universe": "${world}@${universes()[world] ?? '1.0.0'}"`); // 나중에 세계관이 바뀌어도 저장한 계획의 결과가 달라지지 않게
  const closed = notAllowed(world, allowed); if (closed) return closed;
  let assets = null; if (world) try { assets = referenceAssets(masterVersion, world, names); } catch (e) { return refuse('UNKNOWN_UNIVERSE', 'universe', e.message, `사용 가능: ${Object.keys(universes()).join(', ')}`); }
  const versionOf = (i) => (world ? assets.masters.characters[names[i]]?.version : masterVersion);
  const foreign = plan.cast.findIndex((c, i) => String(c.character ?? '').includes('@') && String(c.character).split('@')[1] !== versionOf(i));
  if (foreign >= 0) return refuse('UNKNOWN_MASTER', `cast[${foreign}].character`, `쓸 수 없는 MASTER 버전: ${plan.cast[foreign].character}`, `현재 버전: ${versionOf(foreign) ?? masterVersion}`);
  assets ??= referenceAssets(masterVersion);
  const { width, height, fps } = SETTINGS;
  const meta = isObject(plan.meta) ? plan.meta : {};
  const made = compileCached({ ...plan, meta: { ...meta, id: String(meta.id ?? 'scene').replace(/[^\w-]/g, '_').slice(0, 60) || 'scene', width, height, fps } }, assets, { minSeconds });
  if (!made.ok) return { ok: false, errors: made.errors };
  if (outputSeconds(made.scene) > LIMITS.seconds) return refuse('TOO_LONG', 'scenes', `영상이 ${outputSeconds(made.scene).toFixed(1)}초입니다`, `${LIMITS.seconds}초 이하로 줄이세요`);
  const editor = createEditor(made.scene, Object.values(assets.registry.motions?.clips ?? {}), assets.registry.motions?.quality);
  for (const [i, op] of ops.entries()) {
    try { editor.apply(op); } catch (e) { return refuse('BAD_OPS', `ops[${i}]`, `저장된 수정이 이 계획에 맞지 않습니다: ${e.message}`, '미리보기에서 다시 수정하고 저장'); }
  }
  const scene = editor.scene;
  const used = [scene.background && assets.registry.backgrounds[scene.background], ...(scene.props ?? []).map((p) => assets.registry.props[p.asset])];
  const masters = Object.fromEntries(Object.entries(assets.masters.characters).map(([k, m]) => [k, m.version]));
  const locked = { scene: hashOf(scene), assets: hashOf([staticKey(scene, assets), used, assets.masters]), engine: engineVersion(), settings: { ...SETTINGS } };
  // 안전영역 검사: 위치·카메라를 손으로 고친 뒤 캐릭터가 화면 가장자리에 잘리는 CUT 을 알려 준다(렌더는 막지 않는다)
  const framing = framingStats(scene, assets.masters, assets.registry, 4);
  const map = timeMap(scene.time, scene.meta.duration), shown = (t) => (scene.time?.length ? map.output(Math.min(t, scene.meta.duration - 1e-6)) : t); // CUT 구간은 화면 시간, 카메라 구간은 장면 시간
  const warnOf = (from, to) => framing.some((s) => (s.subjectOut > 0.25 || s.otherCut > 0.25) && Math.min(shown(s.t1) * fps, to + 1) - Math.max(shown(s.t0) * fps, from) > fps * 0.3) ? '캐릭터가 화면 가장자리에 잘립니다' : null;
  const checked = precheck ? inspect({ scene, cuts: made.cuts }, plan, assets, { step: 4 }) : null;
  const bgm = (scene.events ?? []).filter((e) => e.type === 'bgm').map(({ t, cue, mood }) => ({ t, cue, ...(mood ? { mood } : {}) }));
  const sfx = (scene.events ?? []).filter((e) => e.type === 'sfx').map(({ t, name }) => ({ t, name }));
  return {
    ok: true, errors: [], base: made.scene, scene, assets, ...(directed ? { plan, story: directed.story, report: directed.report } : {}),
    summary: {
      approvalHash: hashOf(locked), locked, masters, duration: outputSeconds(scene), frames: Math.round(outputSeconds(scene) * fps), fps, ...(scene.world ? { world: true } : {}), ...(isStudio(scene.world) ? { studio: true } : {}), ...(bgm.length ? { bgm } : {}),
      ...(world ? { universe: world } : {}), ...(made.swapped ? { swapped: made.swapped } : {}),
      ...(checked ? { check: { ok: checked.ok, total: checked.total, motions: checked.motions } } : {}),
      cuts: made.cuts.map((c, i) => ({ ...c, note: String(plan.scenes[i].note ?? ''), warn: warnOf(c.from, c.to), ...(checked?.cuts[i]?.issues.length ? { issues: checked.cuts[i].issues } : {}), seconds: Math.round(((c.to - c.from + 1) / fps) * 1000) / 1000, sfx: sfx.filter((e) => e.t * fps >= c.from && e.t * fps < c.to + 1).map((e) => ({ name: e.name, offset: Math.round((e.t - c.from / fps) * 1000) / 1000 })) })),
    },
  };
}

/** CUT 결과 파일의 이름. 그 구간의 그림이 같으면 같은 이름이라, 일부만 고친 뒤 다시 렌더해도 바뀐 CUT 만 그린다. */
export function cutKeys({ scene, assets, summary }, renderer) {
  const frames = bake(scene, assets.masters, assets.registry);
  const { scene: _s, ...rest } = summary.locked;
  const lit = (c) => (scene.light?.length ? [sha256(Array.from({ length: c.to - c.from + 1 }, (_, i) => lightKey(scene, (c.from + i) / summary.fps, c.from + i)).join())] : []); // 분위기 조명이 바뀐 CUT 도 다시 그린다
  return Object.fromEntries(summary.cuts.map((c) => [c.id, hashOf([rest, renderer, sha256(JSON.stringify(frames.slice(c.from, c.to + 1))), ...lit(c)])]));
}

/** 외부 AI·기존 AI 연출 감독에게 주는 지시문. 목록은 실제 자산에서 만든다. */
export function directorGuide(masterVersion, universe = null, allowed = undefined) {
  const closed = notAllowed(universe, allowed); if (closed) return closed;
  const assets = referenceAssets(masterVersion, universe); connect(assets.masters); const c = catalog(assets);
  const line = (name, list) => `- ${name}: ${list.join(', ')}`;
  const lead = (c.characters.find((x) => x.human) ?? c.characters[0])?.id, own = (s) => (assets.universe ? s.replaceAll('"noob"', `"${lead}"`).replace('구비 안아 들기', '네발 친구 안아 들기').replace('안은 구비 내려놓기', '안은 네발 친구 내려놓기') : s); // 다른 세계관의 지시문에 GlobloAni 캐릭터가 예시로 남지 않게
  return {
    catalog: c, schema: planJsonSchema(c, assets.masters.packs?.universe),
    prompt: storyGuide({ registry: assets.registry, characters: c.characters }), // AI 는 이야기 구조만 쓴다(짧다). 연출 계획은 서버가 만든다
    planPrompt: own([
      '아래 목록에 있는 값만 써서 무언 코미디의 3D 연출 계획을 JSON 하나로 작성한다. 목록에 없는 캐릭터·동작·표정·배경·소품·카메라를 만들지 않는다. 목록만으로 표현할 수 없는 기획이면 {"unsupported":["이유"]} 만 돌려준다.',
      `형식: {"schema":"${PLAN_SCHEMA}","meta":{"id":"영문_id","title":"제목"},"background":"…","cast":[{"id":"noob","character":"noob","pos":[-1,0.3],"yaw":60}],"props":[{"id":"ball","asset":"…","pos":[x,y,z]} 또는 "heldBy":{"actor":"noob"}],"scenes":[{"id":"영문_id","beat":"setup|action|twist|reaction","note":"화면 설명","camera":{"preset":"…"},"sfx":[{"name":"…","offset":0.3}],"steps":[{"actor":"noob","do":"행동","…":"…"}]}]}`,
      '- 장면 하나가 CUT 하나다. 4~7개, 합계 15~25초. 위치 [x,z] 단위는 m, x 는 오른쪽이 +, yaw 는 카메라 쪽이 0도.',
      `- 같은 시각에 함께 하는 행동은 "parallel":true. ${c.characters.filter((x) => x.human).map((x) => x.id).join('·')} 만 손이 있고 ${c.characters.filter((x) => !x.human).map((x) => x.id).join('·')} 는 네발 동물이다.`,
      '- action 의 speed(0.5~2 배속)·intensity(0.3~1.25 강도)·repeat(횟수)·fade(전환 초)·expression(함께 짓는 표정)은 필요할 때만 쓴다.',
      line('캐릭터', c.characters.map((x) => `${x.id}(동작: ${x.actions.join(' ')})`)),
      ...(c.motions.length ? [line('손 있는 캐릭터의 추가 동작(do:"action" 에만 쓴다)', c.motions.map((m) => `${m.id}(${m.name}, ${m.dur}초${m.loop ? ', 반복' : ''}${m.except ? `, ${m.except.join('·')} 제외` : ''})`))] : []),
      line('배경', c.backgrounds.map((b) => `${b.id}(${b.name}, 이동 범위 ${JSON.stringify(b.walk)})`)),
      line('배경 가구(소품 이름처럼 on·prop 에 쓴다)', c.backgrounds.map((b) => `${b.id}(${b.furniture.join(' ')}${b.gates.length ? `; 문 ${b.gates.join(' ')}` : ''})`)),
      `- "world":{} 를 넣으면 가구 충돌·길 찾기·상태 변화·개선된 조명이 켜지고 (world) 표시가 있는 행동을 쓸 수 있다. 시간 ${Object.keys(c.world.time).join('·')}, 날씨 ${Object.keys(c.world.weather).join('·')}, 계절 ${Object.keys(c.world.season).join('·')}, sets 는 문으로 이어진 배경, view 0~5 는 같은 배경의 다른 구도. state 의 set 은 0~1: ${Object.entries(c.world.states).map(([k, v]) => `${k}(${v})`).join(', ')}.`,
      line('소품', c.props.map((p) => `${p.id}(${p.name})`)),
      line('행동 do', c.verbs.map((v) => `${v.id}(${v.name}; ${v.params.join('/')}${{ hands: '; 손 있는 캐릭터 전용', quad: '; 네발 캐릭터 전용', robot: '; cleaning_robot 전용' }[v.who] ?? ''}${v.world ? '; world' : ''})`)),
      line('표정', c.expressions.map((e) => `${e.id}(${e.name})`)),
      line('카메라', c.cameraPresets.map((p) => `${p.id}(${p.name})`)),
      line('전환', c.transitions), line('효과음 이름', c.sfx),
    ].join('\n')),
  };
}
