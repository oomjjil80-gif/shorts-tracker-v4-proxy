// 표정 MASTER 15종의 ID 와 몸짓 조합. 얼굴 모양(모프)은 MASTER 에 있고, 여기는 관절에 더하는 값만 둔다.
import { CHARACTERS } from './characters.mjs';

export const EXPRESSION_LIST = [
  ['default', '기본'], ['smile', '미소'], ['happy', '크게 웃기'], ['surprise', '놀람'], ['flustered', '당황'],
  ['sad', '슬픔'], ['cry', '울음'], ['angry', '화남'], ['sulky', '삐짐'], ['suspicious', '의심'],
  ['scared', '무서움'], ['tired', '피곤함'], ['disappointed', '실망'], ['playful', '장난'], ['satisfied', '만족'],
];

const sin = Math.sin, TAU = Math.PI * 2;
const ears = (l, r = l) => ({ ear_L: l, ear_R: r });

const NOOB = {
  happy: () => ({ head: [-4, 0, 0] }),
  surprise: () => ({ head: [-4, 0, 0] }),
  flustered: (T) => ({ head: [0, 4 * sin(T * TAU * 1.6), 6] }),
  sad: () => ({ head: [10, 0, 0], torso: [4, 0, 0] }),
  cry: () => ({ head: [4, 0, 0] }),
  angry: () => ({ torso: [4, 0, 0], head: [-2, 0, 0] }),
  sulky: () => ({ head: [3, -20, -5], torso: [0, -7, 0] }),
  suspicious: () => ({ head: [3, 8, 10] }),
  scared: (T) => ({ torso: [-6, 0, 1.2 * sin(T * TAU * 7)], head: [0, 0, -4], shoulder_L: [-24, 0, -4], shoulder_R: [-24, 0, 4] }),
  tired: () => ({ head: [15, 0, 4], torso: [9, 0, 0], shoulder_L: [-7, 0, 0], shoulder_R: [-7, 0, 0] }),
  disappointed: () => ({ head: [18, 0, 0], torso: [7, 0, 0] }),
  playful: () => ({ head: [-2, 6, 12] }),
  satisfied: () => ({ head: [-8, 0, 4] }),
};

const GUBBY = {
  smile: () => ears([5, 0, 0]),
  happy: (T) => ({ ...ears([11, 0, 4], [11, 0, -4]), tail: [0, 26 * sin(T * TAU * 2.4), 0] }),
  surprise: () => ({ ...ears([13, 0, -8], [13, 0, 8]), head: [-5, 0, 0] }),
  flustered: (T) => ({ ...ears([10, 0, -6], [-46, 0, 8]), head: [0, 5 * sin(T * TAU * 1.8), 8] }),
  sad: () => ({ ...ears([-48, 0, -10], [-48, 0, 10]), head: [13, 0, 0], tail: [-16, 0, 0] }),
  cry: (T) => ({ ...ears([-62, 0, -12], [-62, 0, 12]), head: [16 + 3 * sin(T * TAU * 2.2), 0, 0], tail: [-18, 0, 0] }),
  angry: () => ({ ...ears([-30, 0, 6], [-30, 0, -6]), head: [9, 0, 0], body: [3, 0, 0] }),
  sulky: () => ({ ...ears([-24, 0, 0]), head: [4, -28, 0] }),
  suspicious: () => ({ ...ears([9, 0, 0], [-42, 0, 6]), head: [2, 0, 12] }),
  scared: (T) => ({ ...ears([-72, 0, -8], [-72, 0, 8]), head: [7, 0, 0], body: [2, 0, 1.6 * sin(T * TAU * 8)] }),
  tired: () => ({ ...ears([-36, 0, -14], [-36, 0, 14]), head: [19, 0, 5] }),
  disappointed: () => ({ ...ears([-52, 0, -8], [-52, 0, 8]), head: [21, 0, 0], tail: [-12, 0, 0] }),
  playful: (T) => ({ ...ears([13, 0, 0], [-22, 0, 8]), head: [0, 0, 15], tail: [0, 24 * sin(T * TAU * 2), 0] }),
  satisfied: (T) => ({ ...ears([-12, 0, -6], [-12, 0, 6]), head: [-11, 0, 3], tail: [0, 14 * sin(T * TAU * 1.1), 0] }),
};

/** 캐릭터 번호 → 표정에 따르는 몸짓. 몸의 종류로 정한다 */
export const EMOTION = {};
export function connectExpressions(id, body) { EMOTION[id] = body === 'quad' ? GUBBY : NOOB; }
for (const c of Object.values(CHARACTERS)) connectExpressions(c.master, c.body);

// ── 동작 ↔ 감정 ──────────────────────────────────────────────────────────
// 앞이 우선. 이름의 낱말로 402종 전체를 나눈다. 맞는 것이 없으면 감정이 정해지지 않은 동작(이동·일상)이다. tone: 1 밝음, -1 어두움, 0 어느 쪽도 어색하지 않다
const FACES = [
  [/listen_angry|walk_angry|idle_angry|fists_anger|argue|quarrel|talk_angry|scold|^angry$|walk_stern|resist_pull/, 'angry', -1],
  [/wail|sob|^cry$/, 'cry', -1],
  [/walk_sad|depressed|mope|^m_sad$|upset|talk_sad|comfort_kneel|^sad$/, 'sad', -1],
  [/scared|duck_hide|nervous|^fret$|cower|shelter|block_guard/, 'scared', -1],
  [/shiver|freeze_cold|stomach|walk_old|yawn|dragleg|injured|hobble|cough|wait_drunk|talk_stressed|drag_heavy|push_heavy|pull_heavy/, 'tired', -0.5],
  [/laugh|giggle|guffaw|overjoyed|happy_bounce|cheer|jaunty|excited|elated|^joy$|childish|clap|high_five|slap_hands|swing_partner|ring_dance|jumping_jack|hopscotch|dance|nuzzle|beg$|bouncy|^joy$/, 'happy', 1],
  [/mime|peekaboo|^snicker$|cartwheel|flip|funny|toocool|walk_cool|wait_graceful|sneaky|spin_swing/, 'playful', 1],
  [/^proud$|wait_strong|flex|macho|cast_raise|curtsey|bow_arrow|sit_relax|soup|coffee|drink|eat|^eat$|walk_lavish/, 'satisfied', 1],
  [/wave|greet|hold_hands|comfort|help_up|invite|present|talk_gesture|give_directions|nod$|handshake|phone|hold_baby|chat$/, 'smile', 1],
  [/slip|rug_pull|fall|stumble|hit_stagger|recoil|tumble|drunk|dodge|skid|knockout|collapse|flop|gasp/, 'surprise', 0],
  [/facepalm|^scratch$/, 'flustered', 0],
  [/stealth|creep|sneak|search|look_around|listen_door|walk_crouch|tiptoe|scratch_head|boxing|punch|karate|sword|kick/, 'suspicious', 0],
];
const HIT = new Map();
/** 그 동작에 어울리는 표정 {face, tone}. 감정이 정해지지 않은 동작이면 null */
export function faceOf(action) {
  if (!HIT.has(action)) { const row = FACES.find(([re]) => re.test(action)); HIT.set(action, row ? { face: row[1], tone: row[2] } : null); }
  return HIT.get(action);
}
/** 표정의 밝기(1 밝음, -1 어두움) */
export const TONES = { smile: 1, happy: 1, satisfied: 1, playful: 1, angry: -1, sad: -1, cry: -1, scared: -1, disappointed: -1, sulky: -1, tired: -0.5 };
