// 캐릭터 성격·관계 MASTER 초안. 사용자 최종 승인 전이라 확정 설정이 아니다(PERSONA_STATUS).
// 캐릭터 MASTER(외형)는 바꾸지 않는다. 연기 연출(world.acting: "full")에서 비어 있거나 자동으로 고른 표정·몸짓에만 쓰고, 계획에 직접 적은 것은 건드리지 않는다.
import { faceOf, TONES } from './emotion.mjs';

export const PERSONA_STATUS = 'draft';

const sin = Math.sin, TAU = Math.PI * 2;
// note·traits: 성격, reflex: 일이 벌어지고 알아차리기까지(초), faces: 같은 감정을 이 캐릭터가 드러내는 표정, moves: 그 감정에서 먼저 쓰는 동작,
// idle: 가만히 있을 때의 버릇(관절에 더하는 각도), body: 표정에 따르는 몸짓 중 이 캐릭터만 다른 것
export const PERSONA = {
  noob: {
    note: '순수하고 착하며 엉뚱하다. 약한 상대를 보호한다', traits: ['순수', '친절', '엉뚱'], reflex: 0.34,
    faces: { satisfied: 'happy', sulky: 'sad', suspicious: 'flustered', angry: 'sulky' }, moves: { happy: ['m_overjoyed', 'm_cheer_jump'], surprise: ['m_scared'] },
    idle: (T) => ({ head: [0, 0, 3.2 * sin(T * TAU * 0.13)] }),
    body: { flustered: (T) => ({ head: [2, 7 * sin(T * TAU * 0.9), 9], torso: [-2, 0, 0] }), happy: (T) => ({ head: [-5, 0, 4 * sin(T * TAU * 1.1)], torso: [-2, 0, 0] }), sad: () => ({ head: [13, 0, 4], torso: [5, 0, 0] }) },
  },
  black: {
    note: '장난과 심술이 많고 경쟁심이 강하다. 갈등을 만들지만 늘 악하게 굴지는 않는다', traits: ['장난', '심술', '경쟁심'], reflex: 0.24,
    faces: { smile: 'playful', happy: 'playful', sad: 'sulky', cry: 'sulky', disappointed: 'sulky', scared: 'flustered' }, moves: { happy: ['m_giggle', 'm_laugh_back'], laugh: ['m_laugh_back', 'm_giggle'], sad: ['m_upset', 'm_mope'] },
    idle: (T) => ({ torso: [3, 0, 0], head: [2, 0, 5 + 1.5 * sin(T * TAU * 0.21)] }),
    body: { playful: (T) => ({ torso: [5, 5, 0], head: [5, 8, 9 + 3 * sin(T * TAU * 1.4)] }), sulky: () => ({ head: [7, -24, -4], torso: [3, -9, 0] }), angry: (T) => ({ torso: [9, 0, 0], head: [-6, 3 * sin(T * TAU * 1.8), 0] }) },
  },
  rich: {
    note: '자신감과 과시욕이 강하다. 우월감을 드러내고 지기 싫어한다', traits: ['자신감', '과시욕', '우월감'], reflex: 0.4,
    faces: { smile: 'satisfied', happy: 'satisfied', playful: 'suspicious', sad: 'disappointed', cry: 'disappointed', scared: 'flustered' }, moves: { happy: ['m_wait_strong', 'm_flex'], laugh: ['m_giggle', 'm_laugh_back'], angry: ['m_idle_angry', 'm_talk_angry_hands'] },
    idle: () => ({ torso: [-3, 0, 0], head: [-4, 0, 0] }),
    body: { satisfied: (T) => ({ torso: [-5, 0, 0], head: [-9, 5 * sin(T * TAU * 0.35), 3] }), suspicious: () => ({ torso: [-4, -6, 0], head: [-6, 10, 7] }), flustered: (T) => ({ torso: [-6, 0, 0], head: [3, 4 * sin(T * TAU * 2.4), 0] }), disappointed: () => ({ torso: [-2, 0, 0], head: [9, -14, 5] }), angry: () => ({ torso: [-3, 0, 0], head: [-7, 0, 0] }) },
  },
  dad: {
    note: '가족을 아끼지만 허당스럽고 엉뚱해서 웃음을 준다', traits: ['다정', '허당', '엉뚱'], reflex: 0.52,
    faces: { sulky: 'disappointed', suspicious: 'flustered' }, moves: { happy: ['m_cheer_up', 'm_laugh_big'], laugh: ['m_laugh_big', 'm_laugh_knee'] },
    idle: (T) => ({ torso: [0, 0, 1.6 * sin(T * TAU * 0.16)], head: [1, 0, -1.6 * sin(T * TAU * 0.16)] }),
    body: { happy: (T) => ({ torso: [-6, 0, 2 * sin(T * TAU * 1.2)], head: [-6, 0, 0] }), surprise: (T) => ({ torso: [-7, 0, 0], head: [-6, 6 * sin(T * TAU * 1.7), 0] }), flustered: (T) => ({ torso: [-3, 0, 0], head: [5, 9 * sin(T * TAU * 1.2), 7] }) },
  },
  mom: {
    note: '가족을 아끼고 상황 판단이 빠르다. 놀람·걱정·기쁨·답답함이 분명하다', traits: ['다정', '판단이 빠름', '걱정'], reflex: 0.12,
    faces: { playful: 'smile', sulky: 'disappointed', suspicious: 'disappointed' }, moves: { happy: ['m_cheer_up', 'm_giggle'], laugh: ['m_giggle', 'm_laugh_big'] },
    idle: () => ({ torso: [-1, 0, 0], head: [2, 0, 3] }),
    body: { scared: (T) => ({ torso: [6, 0, 0.6 * sin(T * TAU * 5)], head: [3, 0, 7] }), happy: () => ({ torso: [2, 0, 0], head: [-2, 0, 8] }), disappointed: (T) => ({ torso: [2, 0, 0], head: [11, 7 * sin(T * TAU * 0.8), 0] }), angry: () => ({ torso: [7, 0, 0], head: [1, 0, 4] }) },
  },
  son: {
    note: '호기심과 장난기가 많다. 솔직하고 과장되게 반응한다', traits: ['호기심', '장난기', '솔직'], reflex: 0.16,
    faces: { smile: 'happy', satisfied: 'happy', suspicious: 'playful', disappointed: 'cry', sulky: 'cry' }, moves: { happy: ['m_happy_bounce', 'm_jumping_jack'], laugh: ['m_laugh_wild', 'm_laugh_knee'] },
    idle: (T) => ({ torso: [0, 5 * sin(T * TAU * 0.42), 0], head: [-2, 5 * sin(T * TAU * 0.42 + 0.9), 3 * sin(T * TAU * 0.3)] }),
    body: { happy: (T) => ({ torso: [-3, 0, 4 * sin(T * TAU * 1.9)], head: [-9, 0, 7 * sin(T * TAU * 1.9 + 0.6)] }), playful: (T) => ({ torso: [4, 8 * sin(T * TAU * 0.9), 0], head: [-3, 8, 15] }), cry: (T) => ({ torso: [6, 0, 0], head: [-6 + 5 * sin(T * TAU * 1.5), 0, 4] }), surprise: () => ({ torso: [-8, 0, 0], head: [-10, 0, 0] }) },
  },
  // 구비 둘은 기본 눈·입을 그대로 두고 귀·고개·몸·꼬리로만 드러낸다
  gubby: {
    note: '뉴비를 좋아하고 의지한다. 호기심이 많고 귀엽다', traits: ['호기심', '의지', '애교'], reflex: 0.1,
    faces: { smile: 'happy', angry: 'sulky', suspicious: 'flustered' },
    idle: (T) => ({ head: [0, 0, 5 * sin(T * TAU * 0.19)], ear_L: [5 * sin(T * TAU * 0.27), 0, 0], ear_R: [5 * sin(T * TAU * 0.27 + 1.3), 0, 0] }),
  },
  black_gubby: {
    note: '구비와 닮았지만 경계심이 있고 장난스럽다(후보)', traits: ['경계심', '장난'], reflex: 0.14,
    faces: { smile: 'playful', happy: 'playful', cry: 'sulky', sad: 'sulky', scared: 'suspicious' },
    idle: (T) => ({ head: [6, 7 * sin(T * TAU * 0.15), 0], body: [2, 0, 0], ear_L: [8, 0, 0], ear_R: [-16 + 5 * sin(T * TAU * 0.33), 0, 0] }),
    body: { suspicious: (T) => ({ ear_L: [16, 0, 0], ear_R: [-34, 0, 8], head: [10, 6 * sin(T * TAU * 0.5), 6], body: [5, 0, 0] }), playful: (T) => ({ ear_L: [18, 0, -4], ear_R: [-30, 0, 8], head: [8, 0, -15], body: [6, 0, 0], tail: [6, 34 * sin(T * TAU * 2.6), 0] }), surprise: () => ({ ear_L: [22, 0, -6], ear_R: [22, 0, 6], head: [4, 0, 0], body: [-7, 0, 0] }) },
  },
  cleaning_robot: { note: '기계적으로 움직이고 상황에 따라 코믹하게 반응한다', traits: ['기계적', '코믹'], reflex: 0.3, faces: {} },
};
// 관계: 가족(family)·좋아하는 사이(close)·맞수(rival)·깔보는 상대(boast)·놀리는 상대(prey)·무서운 상대(threat). 적히지 않은 짝은 성격만 따른다
export const BONDS = {
  dad: { mom: 'family', son: 'family' }, mom: { dad: 'family', son: 'family' }, son: { dad: 'family', mom: 'family' },
  noob: { gubby: 'close', black: 'rival', rich: 'rival' }, gubby: { noob: 'close', black: 'threat' },
  black: { gubby: 'prey', rich: 'rival', noob: 'rival' }, rich: { black: 'rival', noob: 'boast' }, black_gubby: { gubby: 'prey' },
};
const CARE = { suspicious: 'flustered', sulky: 'sad' };
const TOWARD = {
  family: CARE, close: CARE,
  rival: { smile: 'suspicious', happy: 'playful', satisfied: 'playful', sad: 'angry', disappointed: 'angry', flustered: 'angry' },
  boast: { smile: 'satisfied', happy: 'satisfied', sad: 'angry' },
  prey: { smile: 'playful', happy: 'playful', angry: 'playful' },
  threat: { smile: 'flustered', happy: 'flustered', angry: 'scared', sulky: 'scared', suspicious: 'scared' },
};
// 순한 캐릭터는 맞수 앞에서도 비웃거나 노려보지 않는다
const SOFT = { noob: { rival: { smile: 'smile', happy: 'happy', satisfied: 'happy', sad: 'sad', disappointed: 'sad', flustered: 'flustered' } } };

export const bondOf = (char, partner) => BONDS[char]?.[partner] ?? null;
/** 이 캐릭터가 이 상대 앞에서 그 감정을 드러내는 표정. action 이 있으면 그 동작과 반대되는 표정은 고르지 않는다 */
export function tint(char, face, partner = null, action = null) {
  const bond = bondOf(char, partner), out = SOFT[char]?.[bond]?.[face] ?? TOWARD[bond]?.[face] ?? PERSONA[char]?.faces[face] ?? face, tone = action ? faceOf(action)?.tone ?? 0 : 0;
  if (tone * (TONES[out] ?? 0) >= 0) return out;
  const own = PERSONA[char]?.faces[face] ?? face;
  return tone * (TONES[own] ?? 0) >= 0 ? own : face;
}

// ── 사건에 대한 반응 ──────────────────────────────────────────────────────
// 사건 종류: harm(넘어짐·부딪힘·밀침을 봄) loss(빼앗기는 것을 봄) mess(떨어뜨림·엎음을 봄) robbed(내 것을 빼앗김) shoved(내가 밀쳐짐) gift(선물을 받음)
// 칸 이름은 좁은 것부터 찾는다: defend(당한 일을 갚거나 아끼는 이를 지키려고 내가 벌인 일) → mine(내가 벌인 일) → grudge / thanks(앞서 당한 일·고마운 일) → 관계 → any. 값은 [표정, 몸짓]
const HOME = ['family', 'close'];
export const RESPONSE = {
  noob: { harm: { defend: ['angry', null], mine: ['flustered', 'fret'], close: ['scared', 'fret'], any: ['flustered', 'gasp'] }, loss: { close: ['angry', 'gasp'], any: ['flustered', 'scratch'] }, mess: { any: ['flustered', 'scratch'] }, robbed: { any: ['sad', 'scratch'] }, shoved: { any: ['flustered', 'scratch'] }, gift: { any: ['happy', 'bounce'] } },
  black: { harm: { mine: ['playful', 'snicker'], thanks: ['flustered', 'gasp'], grudge: ['playful', 'guffaw'], rival: ['playful', 'guffaw'], prey: ['playful', 'snicker'], any: ['flustered', 'scratch'] }, loss: { any: ['playful', 'snicker'] }, mess: { any: ['playful', 'snicker'] }, robbed: { any: ['angry', 'bounce'] }, shoved: { any: ['angry', null] }, gift: { rival: ['suspicious', 'scratch'], any: ['playful', 'snicker'] } },
  rich: { harm: { mine: ['suspicious', 'proud'], grudge: ['satisfied', 'proud'], rival: ['satisfied', 'proud'], boast: ['satisfied', 'proud'], any: ['suspicious', null] }, loss: { rival: ['satisfied', 'proud'], any: ['suspicious', null] }, mess: { any: ['disappointed', 'facepalm'] }, robbed: { any: ['angry', 'facepalm'] }, shoved: { any: ['angry', 'proud'] }, gift: { any: ['satisfied', 'proud'] } },
  dad: { harm: { defend: ['angry', null], mine: ['flustered', 'scratch'], family: ['scared', 'fret'], any: ['flustered', 'scratch'] }, loss: { family: ['flustered', 'gasp'], any: ['flustered', 'scratch'] }, mess: { mine: ['flustered', 'scratch'], any: ['happy', 'guffaw'] }, robbed: { any: ['flustered', 'scratch'] }, shoved: { any: ['happy', 'guffaw'] }, gift: { any: ['happy', 'clap'] } },
  mom: { harm: { defend: ['angry', null], mine: ['scared', 'fret'], family: ['scared', 'fret'], any: ['scared', 'gasp'] }, loss: { family: ['angry', null], any: ['disappointed', 'facepalm'] }, mess: { any: ['disappointed', 'facepalm'] }, robbed: { family: ['disappointed', 'facepalm'], any: ['angry', null] }, shoved: { any: ['angry', null] }, gift: { family: ['happy', 'fret'], any: ['happy', 'clap'] } },
  son: { harm: { mine: ['flustered', 'gasp'], family: ['scared', 'gasp'], any: ['playful', 'guffaw'] }, loss: { any: ['surprise', 'gasp'] }, mess: { any: ['playful', 'snicker'] }, robbed: { any: ['cry', 'bounce'] }, shoved: { any: ['cry', null] }, gift: { any: ['happy', 'bounce'] } },
  gubby: { harm: { close: ['scared', 'cower'], grudge: ['happy', 'joy'], threat: ['suspicious', 'tilt'], any: ['flustered', 'tilt'] }, loss: { close: ['sad', 'earsDown'], any: ['flustered', 'tilt'] }, mess: { any: ['suspicious', 'tilt'] }, robbed: { threat: ['sad', 'cower'], any: ['sad', 'beg'] }, shoved: { any: ['sad', 'cower'] }, gift: { close: ['happy', 'joy'], threat: ['flustered', 'tilt'], any: ['happy', 'wag'] } },
  black_gubby: { harm: { mine: ['playful', 'wag'], prey: ['playful', 'wag'], any: ['suspicious', 'earsUp'] }, loss: { any: ['playful', 'wag'] }, mess: { any: ['suspicious', 'tilt'] }, robbed: { any: ['sulky', 'shakeoff'] }, shoved: { any: ['suspicious', 'shakeoff'] }, gift: { any: ['suspicious', 'tilt'] } },
};
/** 사건에 대한 반응 {face, act}. mood: 앞서 그 상대에게 당한 일이 많으면 'grudge', 고마운 일이 많으면 'thanks' */
export function respond(char, kind, partner = null, { mine = false, mood = null } = {}) {
  const row = RESPONSE[char]?.[kind]; if (!row) return null;
  const bond = bondOf(char, partner), hit = (mine && mood === 'grudge' && row.defend) || (mine && row.mine) || (HOME.includes(bond) ? row[bond] : null) || (mood && row[mood]) || row[bond] || row.any;
  return { face: hit[0], act: hit[1] };
}
const GOOD = new Set(['handover', 'hug', 'pet', 'handshake', 'nuzzle', 'carry']), BAD = new Set(['take', 'push', 'bump', 'pursue']);
/** t 까지 있었던 일로 본 이 상대에 대한 마음. 나나 내가 아끼는 이가 당한 일은 원망, 내가 받은 것은 고마움으로 남는다 */
export function moodOf(me, partner, events, t, charOf) {
  let sum = 0;
  for (const e of events) {
    if (e.t >= t - 0.05) continue;
    const by = e.type === 'take' ? e.to : e.type === 'bump' ? e.actor : e.from, on = e.type === 'take' ? e.from : e.to;
    if (by !== partner || !on || on === partner) continue;
    if (GOOD.has(e.type) && on === me) sum += 1;
    else if (BAD.has(e.type) && (on === me || HOME.includes(bondOf(charOf(me), charOf(on))))) sum -= 1;
  }
  return sum < 0 ? 'grudge' : sum > 0 ? 'thanks' : null;
}
/** 다른 이가 다치거나 당하는 것을 보고 놀란 다음의 얼굴과 몸짓 */
export function afterShock(char, victim, more) {
  const r = respond(char, 'harm', victim, more) ?? { face: 'flustered', act: null };
  return { ...r, laugh: TONES[r.face] > 0 };
}
/** 연기 장면에서 표정에 따르는 이 캐릭터만의 몸짓. 없으면 공통 몸짓을 쓴다 */
export const bodyOf = (char, face) => PERSONA[char]?.body?.[face] ?? null;
export const idleOf = (char) => PERSONA[char]?.idle ?? null;
/** 그 감정에서 이 캐릭터가 먼저 쓰는 동작을 앞에 둔다 */
export const movesOf = (char, meaning, list) => { const first = PERSONA[char]?.moves?.[meaning]; return first ? [...first, ...list.filter((x) => !first.includes(x))] : list; };
