// 캐릭터별 연기 성향과 관계(초안). 캐릭터 MASTER 에는 성격 설정이 없어서, 이미 있는 것(기본 얼굴·이름의 역할·기존 영상에서 맡은 일)에서 읽히는 만큼만 적었다.
// MASTER 를 바꾸지 않는다. 연기 연출(world.acting: "full")에서 비어 있거나 자동으로 고른 표정·반응에만 쓰고, 계획에 직접 적은 표정은 건드리지 않는다.
import { faceOf, TONES } from './emotion.mjs';

// faces: 같은 감정을 이 캐릭터가 드러내는 표정, moves: 그 감정에서 먼저 쓰는 동작, after: 모르는 이의 사고를 보고 놀란 다음의 얼굴
export const PERSONA = {
  noob: { note: '순하고 솔직하다', basis: '단순한 웃는 얼굴, 기존 영상에서 구비를 돕는 역할', faces: { satisfied: 'happy', sulky: 'sad', suspicious: 'flustered' }, moves: { happy: ['m_overjoyed', 'm_cheer_jump'], surprise: ['m_scared'] }, after: 'flustered' },
  black: { note: '장난스럽고 뻔뻔하다', basis: '한쪽 눈썹을 올린 비웃는 얼굴, 기존 영상에서 공을 빼앗는 역할', faces: { smile: 'playful', happy: 'playful', sad: 'sulky', cry: 'sulky', disappointed: 'sulky', scared: 'flustered' }, moves: { happy: ['m_giggle', 'm_laugh_back'], laugh: ['m_laugh_back', 'm_giggle'], sad: ['m_upset', 'm_mope'] }, after: 'playful' },
  rich: { note: '점잖고 우쭐하다', basis: '정장 차림, 한쪽 눈썹을 올린 얼굴, 이름', faces: { smile: 'satisfied', happy: 'satisfied', playful: 'suspicious', sad: 'disappointed', cry: 'disappointed', scared: 'flustered' }, moves: { happy: ['m_wait_strong', 'm_flex'], laugh: ['m_giggle', 'm_laugh_back'], angry: ['m_idle_angry', 'm_talk_angry_hands'] }, after: 'suspicious' },
  dad: { note: '느긋하고 너그럽다', basis: '가족의 아버지, 활짝 웃는 얼굴', faces: { sulky: 'disappointed', scared: 'surprise' }, moves: { happy: ['m_cheer_up', 'm_laugh_big'], laugh: ['m_laugh_big', 'm_laugh_knee'] }, after: 'flustered' },
  mom: { note: '다정하고 걱정이 많다', basis: '가족의 어머니, 온화한 웃는 얼굴', faces: { playful: 'smile', sulky: 'disappointed' }, moves: { happy: ['m_cheer_up', 'm_giggle'], laugh: ['m_giggle', 'm_laugh_big'] }, after: 'scared' },
  son: { note: '밝고 기운이 넘친다', basis: '가족의 아이, 입을 벌려 웃는 얼굴', faces: { smile: 'happy', satisfied: 'happy', suspicious: 'playful', disappointed: 'sad' }, moves: { happy: ['m_happy_bounce', 'm_jumping_jack'], laugh: ['m_laugh_wild', 'm_laugh_knee'] }, after: 'playful' },
  gubby: { note: '순하고 겁이 많으며 사람을 잘 따른다', basis: '기존 영상에서 공을 빼앗기고 도움을 받는 역할, 삐뚤한 입', faces: { smile: 'happy', angry: 'sulky', suspicious: 'flustered' }, after: 'scared' },
  black_gubby: { note: '당돌하다', basis: '빨간 눈의 검은 구비(기존 영상 역할은 없음)', faces: { smile: 'playful', cry: 'sulky', sad: 'sulky', scared: 'suspicious' }, after: 'suspicious' },
};
// 관계: 가족·친한 사이(close), 맞수(rival), 놀리는 상대(prey), 무서운 상대(threat). 적히지 않은 짝은 성향만 따른다
const BONDS = {
  dad: { mom: 'close', son: 'close' }, mom: { dad: 'close', son: 'close' }, son: { dad: 'close', mom: 'close' },
  noob: { gubby: 'close', black: 'rival' }, gubby: { noob: 'close', black: 'threat' },
  black: { gubby: 'prey', rich: 'rival', noob: 'rival' }, rich: { black: 'rival' },
};
const TOWARD = {
  close: { suspicious: 'flustered', sulky: 'sad' },
  rival: { smile: 'suspicious', happy: 'playful', satisfied: 'playful', sad: 'angry', disappointed: 'angry', flustered: 'angry' },
  prey: { smile: 'playful', happy: 'playful', angry: 'playful' },
  threat: { smile: 'flustered', happy: 'flustered', angry: 'scared', sulky: 'scared', suspicious: 'scared' },
};
const AFTER = { close: 'scared', rival: 'playful', prey: 'playful', threat: 'suspicious' };

export const bondOf = (char, partner) => BONDS[char]?.[partner] ?? null;
/** 이 캐릭터가 이 상대 앞에서 그 감정을 드러내는 표정. action 이 있으면 그 동작과 반대되는 표정은 고르지 않는다 */
export function tint(char, face, partner = null, action = null) {
  const bond = bondOf(char, partner), out = TOWARD[bond]?.[face] ?? PERSONA[char]?.faces[face] ?? face, tone = action ? faceOf(action)?.tone ?? 0 : 0;
  if (tone * (TONES[out] ?? 0) >= 0) return out;
  const own = PERSONA[char]?.faces[face] ?? face;
  return tone * (TONES[own] ?? 0) >= 0 ? own : face;
}
/** 상대가 다치거나 당하는 것을 보고 놀란 다음의 얼굴과 몸짓 */
export function afterShock(char, victim) {
  const face = AFTER[bondOf(char, victim)] ?? PERSONA[char]?.after ?? 'flustered';
  return { face, laugh: face === 'playful' };
}
/** 그 감정에서 이 캐릭터가 먼저 쓰는 동작을 앞에 둔다 */
export const movesOf = (char, meaning, list) => { const first = PERSONA[char]?.moves?.[meaning]; return first ? [...first, ...list.filter((x) => !first.includes(x))] : list; };
