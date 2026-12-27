// 캐릭터·세계관 등록(TASK 26). 캐릭터마다 다른 것은 등록 자료(JSON)에만 있고 엔진은 그 자료를 읽는다. 새 캐릭터·세계관을 더할 때 엔진 소스는 고치지 않는다.
//   캐릭터 자료  assets/characters/<key>/<버전>/character.json  (globloani.character/1, tools/anim3d-character.mjs 가 만든다) + master.glb
//   세계관 자료  assets/universes/<id>/<버전>.json              (globloani.universe/1), assets/universes/index.json 이 지금 쓰는 버전을 가리킨다
// 기존 캐릭터 9종과 GlobloAni 세계관은 코드에 있는 표를 그대로 등록 자료로 읽는다(값을 옮겨 적지 않는다).
// 이 파일은 브라우저에서도 돈다(파일 읽기는 assets.mjs 에만 있다).
import { ARM_REST, actRows } from './acting.mjs';
import { CHAR_KEY, CHARACTERS } from './characters.mjs';
import { connectExpressions } from './emotion.mjs';
import { FINISH, setFinishes, TABLE as FINISHES } from './finish.mjs';
import { CATALOG, connectActions, LIBRARY } from './library.mjs';
import { addLights, LIGHT_NAMES, LIGHTS } from './mood.mjs';
import { BONDS, gesture, PERSONA, RESPONSE, setRelations, SOFT } from './persona.mjs';

export const CHARACTER_SCHEMA = 'globloani.character/1', UNIVERSE_SCHEMA = 'globloani.universe/1', HOME = 'globloani';
/** 몸의 종류마다 엔진이 움직이는 관절. need 는 모델에 꼭 있어야 하는 것이고, 나머지는 없으면 보이지 않는 관절로 채운다 */
const SIDES = (list) => list.flatMap((s) => [`${s}_L`, `${s}_R`]);
export const BODIES = {
  human: { joints: ['root', 'body', 'torso', 'head', 'shoulder_L', 'elbow_L', 'wrist_L', 'shoulder_R', 'elbow_R', 'wrist_R', 'hip_L', 'knee_L', 'foot_L', 'hip_R', 'knee_R', 'foot_R'], need: ['body', 'head', ...SIDES(['hip', 'foot'])] },
  quad: { joints: ['root', 'body', 'head', 'ear_L', 'ear_R', 'leg_FL', 'leg_FR', 'leg_BL', 'leg_BR', 'tail'], need: ['body', 'head', 'leg_FL', 'leg_FR', 'leg_BL', 'leg_BR'] },
};
BODIES.robot = BODIES.human;
const BUILT_IN = new Set(Object.keys(CHARACTERS));
/** 등록한 캐릭터: key → 등록 자료(pack). 기존 9종은 여기에 없다 */
export const PACKS = new Map();
export const isBuiltIn = (key) => BUILT_IN.has(key);

// ── 대체 동작 ─────────────────────────────────────────────────────────────
// 사람 동작과 네발 동작 사이의 가장 가까운 짝. 캐릭터가 하지 못하는 동작은 이 표와 등록 자료의 substitute 로 바꾼다
const TO_QUAD = { standup: 'getup', stairs: 'walk', fall: 'lie', slip: 'recoil', crouch: 'bow', wave: 'tilt', clap: 'joy', point: 'tilt', pickup: 'sniff', putdown: 'bow', give: 'bow', receive: 'tilt', drink: 'eat', nod: 'bow', shake: 'tilt', lookback: 'turn', laugh: 'joy', cry: 'earsDown', angry: 'recoil', kick: 'jump', phone: 'tilt', chat: 'tilt', gasp: 'recoil', facepalm: 'bow', guffaw: 'joy', proud: 'earsUp', snicker: 'joy', fret: 'cower', bashful: 'tilt', think: 'tilt', moved: 'nuzzle', hesitate: 'peek', scratch: 'shakeoff', bounce: 'joy', comfort: 'nuzzle', lend: 'nuzzle' };
const TO_HUMAN = { follow: 'walk', lie: 'sit', tilt: 'nod', earsUp: 'nod', earsDown: 'bow', wag: 'laugh', sniff: 'crouch', joy: 'laugh', nuzzle: 'moved', cower: 'crouch', skid: 'stop', tug: 'pickup', snub: 'shake', peek: 'lookback', pounce: 'crouch', beg: 'bow', shakeoff: 'shake', bite: 'eat' };
const NEEDS = { earsUp: 'ear_L', earsDown: 'ear_L', wag: 'tail', wave: 'wrist_R', clap: 'wrist_R', point: 'wrist_R', pickup: 'wrist_R', putdown: 'wrist_R', give: 'wrist_R', receive: 'wrist_R', eat: 'wrist_R', drink: 'wrist_R', phone: 'wrist_R', facepalm: 'wrist_R', scratch: 'wrist_R', lend: 'wrist_R' };
const NO_HANDS = { wave: 'nod', clap: 'laugh', point: 'nod', pickup: 'crouch', putdown: 'crouch', give: 'bow', receive: 'nod', eat: 'nod', drink: 'nod', phone: 'nod', facepalm: 'shake', scratch: 'shake', lend: 'bow' }, NO_EARS = { earsUp: 'tilt', earsDown: 'bow', wag: 'joy' };
// 행동(이야기 동사)의 짝: 손이 없는 두 발 캐릭터, 네발 캐릭터, 사람형
const VERB_SWAP = {
  bare: { hug: 'approach', pet: 'approach', handshake: 'approach', helpup: 'approach', nuzzle: 'approach', push: 'bump', throw: 'drop', place: 'drop', point: 'look', carry: 'approach' },
  quad: { hug: 'nuzzle', pet: 'nuzzle', handshake: 'nuzzle', helpup: 'nuzzle', push: 'bump', pick: 'chase', throw: 'drop', place: 'drop', point: 'look', carry: 'approach' },
  human: { nuzzle: 'hug', fetch: 'pick', tug: 'take' },
};
/** 등록한 캐릭터가 못 하는 행동의 대신할 행동(없으면 null) */
export function fitVerb(key, verb, master) {
  const own = PACKS.get(key)?.motion?.verbs?.[verb]; if (own || !PACKS.has(key)) return own ?? null;
  return VERB_SWAP[CHARACTERS[key].body === 'quad' ? 'quad' : lacks(master, 'wrist_R') ? 'bare' : 'human'][verb] ?? null;
}
const lacks = (master, short) => Boolean(master?.virtual?.includes(short));
/** 이 캐릭터가 할 수 있는 동작 이름. 등록한 캐릭터만 바꾸고, 바꿀 것이 없으면 null(기존 캐릭터는 받은 그대로) */
export function fitAction(key, action, master, acting = true) {
  const pack = PACKS.get(key); if (!pack) return action;
  const id = CHARACTERS[key].master, can = (a) => (Boolean(LIBRARY[id][a]) || (acting && actRows(id).some((r) => r.id === a))) && !(NEEDS[a] && master && (NEEDS[a].startsWith('ear') ? lacks(master, 'ear_L') : lacks(master, NEEDS[a])));
  const own = pack.motion?.substitute ?? {}, table = CHARACTERS[key].body === 'quad' ? TO_QUAD : TO_HUMAN, less = CHARACTERS[key].body === 'quad' ? NO_EARS : NO_HANDS;
  let a = own[action] ?? action;
  for (let n = 0; n < 4 && a && !can(a); n++) a = own[a] ?? (LIBRARY[id][a] ? less[a] : table[a]) ?? null;
  return a && can(a) ? a : null;
}

// ── 캐릭터 등록 ───────────────────────────────────────────────────────────
class BadPack extends Error { constructor(path, message) { super(`${path}: ${message}`); this.path = path; } }
const need = (ok, path, message) => { if (!ok) throw new BadPack(path, message); };
const gestures = (table) => Object.fromEntries(Object.entries(table ?? {}).map(([k, v]) => [k, gesture(v)]));
/** 등록 자료의 형식 검사. 틀린 곳을 경로로 알려 준다 */
export function checkPack(pack) {
  need(pack?.schema === CHARACTER_SCHEMA, 'schema', `${CHARACTER_SCHEMA} 여야 합니다`);
  need(/^[a-z][a-z0-9_]{1,30}$/.test(pack.key ?? ''), 'key', '영문 소문자·숫자·밑줄');
  need(/^[A-Z][A-Z0-9]{1,11}-CHAR-[A-Z][A-Z0-9_]{1,30}$/.test(pack.id ?? ''), 'id', '세계관약자-CHAR-이름 형식(예: ACORN-CHAR-TORI)');
  need(/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(pack.version ?? ''), 'version', '1.0.0 형식');
  need(BODIES[pack.rig?.body], 'rig.body', Object.keys(BODIES).join('·'));
  need(!BUILT_IN.has(pack.key), 'key', `기존 캐릭터의 이름입니다: ${pack.key}`);
  need(!pack.id.startsWith('GA-'), 'id', 'GA- 는 기존 GlobloAni 캐릭터의 번호입니다');
  need(Array.isArray(pack.words) && pack.words.length, 'words', '이야기 글에서 부르는 이름이 1개 이상 필요합니다');
  for (const [i, row] of (pack.finish ?? []).entries()) { need(Array.isArray(row) && typeof row[0] === 'string', `finish[${i}]`, '["부위 이름 정규식", "마감 이름"]'); need(row[1] === null || FINISH[row[1]] || pack.finishes?.[row[1]], `finish[${i}]`, `없는 마감: ${row[1]}`); }
  const like = pack.persona?.like; need(!like || PERSONA[like] || PACKS.has(like), 'persona.like', `없는 캐릭터: ${like}`);
  return pack;
}
/** 캐릭터 하나를 공통 엔진에 연결한다. 같은 자료를 다시 넣어도 결과가 같고, 새 버전을 넣으면 그 캐릭터만 바뀐다 */
export function registerCharacter(pack) {
  const had = PACKS.get(pack.key); if (had && JSON.stringify(had) === JSON.stringify(pack)) return pack.key;
  checkPack(pack);
  need(!CHAR_KEY[pack.id] || CHAR_KEY[pack.id] === pack.key, 'id', `다른 캐릭터가 쓰는 번호입니다: ${pack.id}`);
  const { key, id } = pack, { body } = pack.rig, p = pack.persona ?? {}, like = p.like ?? null, stand = like ?? (body === 'quad' ? 'gubby' : body === 'robot' ? 'cleaning_robot' : 'dad');
  if (had && had.id !== id) delete CHAR_KEY[had.id];
  CHARACTERS[key] = { master: id, body, words: pack.words }; CHAR_KEY[id] = key;
  connectActions(id, body); connectExpressions(id, body);
  const from = like ? PERSONA[like] : {};
  PERSONA[key] = { note: p.note ?? from.note ?? '', traits: p.traits ?? from.traits ?? [], reflex: p.reflex ?? from.reflex ?? 0.3, faces: p.faces ?? from.faces ?? {}, moves: p.moves ?? from.moves ?? {}, idle: p.idle ? gesture(p.idle) : from.idle, body: { ...from.body, ...gestures(p.body) } };
  if (!PERSONA[key].idle) delete PERSONA[key].idle;
  RESPONSE[key] = { ...RESPONSE[stand], ...p.response };
  if (p.soft ?? SOFT[like]) SOFT[key] = p.soft ?? SOFT[like]; else delete SOFT[key];
  if (pack.finish) FINISHES[key] = pack.finish.map(([re, name]) => [new RegExp(re), name]); else delete FINISHES[key];
  for (const [name, f] of Object.entries(pack.finishes ?? {})) FINISH[name] ??= { ...FINISH[f.base ?? 'toy'], ...f };
  ARM_REST[key.toUpperCase()] = pack.motion?.armRest ?? 0;
  PACKS.set(key, pack);
  return key;
}

// ── 세계관 ────────────────────────────────────────────────────────────────
/** 첫 번째 세계관. 등장인물·관계·배경·소품·조명은 엔진과 자산에 이미 있는 것을 가리키기만 한다. '*' 는 공통 목록 전체 */
export const GLOBLOANI = Object.freeze({
  schema: UNIVERSE_SCHEMA, id: HOME, name: 'GlobloAni', version: '1.0.0', words: ['GlobloAni', '글로블로애니', '글로블로'],
  characters: [...BUILT_IN], bonds: BONDS, backgrounds: '*', props: '*', motions: '*',
  style: { look: 'cinema', decor: 'rich' }, light: { use: [...LIGHT_NAMES], map: {} }, camera: {}, sound: { sfx: {}, bgm: {} }, story: { silent: true },
});
const BOND_KINDS = ['family', 'close', 'rival', 'boast', 'prey', 'threat']; // 뜻은 persona.mjs 의 BONDS
const list = (x) => x === '*' || Array.isArray(x);
/** 세계관 자료의 형식 검사 */
const LIGHT_RANGE = { key: [0.5, 1.6], amb: [0.4, 1.6], fill: [0, 1], rim: [0, 3.5], back: [0.4, 1.2], keyTint: [0.6, 1.4], ambTint: [0.6, 1.4], rimTint: [0.6, 1.4], sat: [-0.4, 0.25], con: [-0.15, 0.2], exposure: [0.7, 1.4], bloom: [0, 0.5], dof: [0.5, 2], haze: [-0.03, 0.03], fog: [0, 1.5], edge: [0, 0.6] };
export function checkUniverse(u) {
  need(u?.schema === UNIVERSE_SCHEMA, 'schema', `${UNIVERSE_SCHEMA} 여야 합니다`);
  need(/^[a-z][a-z0-9_]{1,30}$/.test(u.id ?? '') && u.id !== HOME, 'id', '영문 소문자·숫자·밑줄(globloani 는 기존 세계관)');
  need(/^\d+\.\d+\.\d+(-[\w.]+)?$/.test(u.version ?? ''), 'version', '1.0.0 형식');
  need(u.name && Array.isArray(u.words) && u.words.length, 'words', '세계관을 부르는 이름이 필요합니다');
  need(Array.isArray(u.characters) && u.characters.length, 'characters', '등장인물이 1명 이상 필요합니다');
  for (const [i, c] of u.characters.entries()) need(/^[a-z][a-z0-9_]*@[\w.-]+$/.test(c), `characters[${i}]`, '"key@버전" 형식');
  const cast = u.characters.map((c) => c.split('@')[0]);
  for (const [a, row] of Object.entries(u.bonds ?? {})) for (const [b, bond] of Object.entries(row)) { need(cast.includes(a) && cast.includes(b), `bonds.${a}.${b}`, '이 세계관의 등장인물이 아닙니다'); need(BOND_KINDS.includes(bond), `bonds.${a}.${b}`, `없는 관계: ${bond} (${BOND_KINDS.join(', ')})`); }
  need(list(u.backgrounds) || typeof u.backgrounds === 'object', 'backgrounds', '배경 목록이 필요합니다');
  need(list(u.props) || typeof u.props === 'object', 'props', '소품 목록이 필요합니다');
  for (const k of Object.keys(u.light?.own ?? {})) need(/^[a-z][a-z0-9_]*$/.test(k), `light.own.${k}`, '영문 소문자·숫자·밑줄');
  for (const [k, { base, ...v }] of Object.entries(u.light?.own ?? {})) { // 기존 조명과 같은 뜻의 값만, 화면이 망가지지 않는 범위에서
    need(!base || LIGHTS[base], `light.own.${k}.base`, `없는 조명: ${base}`);
    for (const [f, x] of Object.entries(v)) if (f !== 'name') { const lim = LIGHT_RANGE[f]; need(lim, `light.own.${k}.${f}`, `쓸 수 없는 값(${Object.keys(LIGHT_RANGE).join(', ')})`); need([x].flat().every((n) => typeof n === 'number' && n >= lim[0] && n <= lim[1]) && Array.isArray(x) === /Tint$/.test(f), `light.own.${k}.${f}`, `${lim[0]} ~ ${lim[1]} 사이${/^(sat|con|haze)$/.test(f) ? '(0 이 원래 값이고 더하는 값입니다)' : ''}`); }
  }
  const known = [...Object.keys(u.light?.own ?? {}), ...Object.keys(LIGHTS)]; for (const [k, v] of Object.entries(u.light?.map ?? {})) need(known.includes(v), `light.map.${k}`, `없는 조명: ${v}`);
  return u;
}
/** 이 세계관에서 쓸 조명: 정해 둔 짝(map)으로 바꾸고, 세계관이 가져온 조명이면 <세계관>/<이름> 이다 */
export const lightName = (u, name) => { const to = u?.light?.map?.[name] ?? name; return u?.light?.own?.[to] ? `${u.id}/${to}` : to; };
/** 목록('*' · 이름 배열 · {이름: 덮어쓸 값})을 공통 자산 목록에서 골라낸다. 자산 파일은 복사하지 않고 같은 파일을 가리킨다 */
export function pickAssets(table, use, own = {}) {
  const base = use === '*' ? table : Object.fromEntries((Array.isArray(use) ? use.map((k) => [k, {}]) : Object.entries(use ?? {})).map(([k, over]) => { need(table[k], k, '공통 자산에 없는 이름입니다'); return [k, Object.keys(over ?? {}).length ? { ...table[k], ...over } : table[k]]; }));
  return { ...base, ...own };
}
let current; // 지금 계산하는 장면의 등록 자료(masters.packs)
/**
 * 이제부터 계산할 장면의 등록 캐릭터와 세계관(관계·그림체·조명)을 엔진에 연결한다. 등록 자료가 없는 장면은 GlobloAni 다.
 * 계산은 모두 한 번에 끝까지 이어지므로 도중에 다른 세계관과 섞이지 않는다. 화면(브라우저)에서도 같은 자료로 부른다.
 */
export function connect(masters) {
  const packs = masters?.packs ?? null; if (packs === current) return;
  current = packs;
  for (const pack of packs?.characters ?? []) registerCharacter(pack);
  const u = packs?.universe ?? null;
  setRelations(u ? u.bonds ?? {} : null);
  setFinishes(u?.style?.finishes ?? null);
  if (u?.light?.own) addLights(Object.fromEntries(Object.entries(u.light.own).map(([k, v]) => [`${u.id}/${k}`, v])));
}
/** 이 세계관에서 쓸 수 있는 조명 이름 */
export const lightsOf = (universe) => LIGHT_NAMES.filter((n) => !n.includes('/') || n.startsWith(`${universe?.id}/`));

/** 캐릭터 한 명의 등록 내용(기존 9종과 새 캐릭터가 같은 모양). 목록·보고·새 등록의 견본으로 쓴다 */
export function characterSheet(key, master = null) {
  const c = CHARACTERS[key]; if (!c) return null;
  const pack = PACKS.get(key), p = PERSONA[key] ?? {}, id = c.master, joints = master?.joints.map((j) => j.short) ?? BODIES[c.body].joints;
  return {
    schema: CHARACTER_SCHEMA, key, id, name: master?.name ?? pack?.name ?? key, version: master?.version ?? pack?.version ?? null, builtIn: BUILT_IN.has(key), words: c.words,
    rig: { body: c.body, height: master?.height ?? pack?.rig.height ?? null, joints, virtual: master?.virtual ?? [], limits: master?.limits ?? null, hands: c.body !== 'quad' && !lacks(master, 'wrist_R') },
    model: master?.glb ?? null, parts: master?.parts.length ?? null, expressions: master?.expressions ?? null,
    persona: { note: p.note, traits: p.traits, reflex: p.reflex, faces: p.faces, moves: p.moves ?? {}, gestures: Object.keys(p.body ?? {}), idle: Boolean(p.idle), reacts: Object.keys(RESPONSE[key] ?? {}) },
    bonds: BONDS[key] ?? {}, finish: (FINISHES[key] ?? []).map(([re, name]) => [re.source, name]),
    motion: { basic: CATALOG[id].map((r) => r.id), acting: actRows(id).map((r) => r.id), substitute: pack?.motion?.substitute ?? {} },
  };
}
