// 연기 단계(world.acting: "full"). 동작이 정한 자세를 바탕으로 사람이 연기하는 것처럼 보이게 하는 값을 더한다. 끄면 앞선 결과와 완전히 같다.
//   얼굴: 눈 깜빡임·눈동자·말하는 입 / 손: 주먹·펴기·가리키기 / 몸: 눌림과 늘어남·귀와 꼬리의 관성 / 바로잡기: 팔과 몸통 겹침·바닥 관통·발 미끄러짐
import { Matrix4, Quaternion, Vector3 } from 'three';
import { twoBone } from './legs.mjs';
import { CHAR_KEY, CHARACTERS } from './characters.mjs';
import { EXPRESSION_LIST } from './emotion.mjs';

const D2R = Math.PI / 180, TAU = Math.PI * 2;
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;
const ease = (t) => { t = clamp(t); return t * t * (3 - 2 * t); };
const bump = (t) => (t <= 0 || t >= 1 ? 0 : Math.sin(Math.PI * t));
const sin = Math.sin;
const V = (a) => new Vector3(...a);
export const isActed = (world) => world?.acting === 'full';

// ── 동작 → 손 모양 ───────────────────────────────────────────────────────
// 값은 [주먹, 펴기, 가리키기]. palm: 손바닥 방향(front 앞, down 아래). 소품을 든 손은 언제나 원래의 집게 모양이다
const HANDS = [
  [/^point$|give_directions|scold|poke_ground|chalkboard|phone_dial/, { point: 1 }],
  [/^wave$|wave_hello/, { flat: 1, palm: 'front' }],
  [/^clap$|m_clap_|^facepalm$|^proud$|^fret$|^snicker$|^think$|^moved$/, { palmed: 1 }],
  [/^(dodge|hesitate|brake|lend)$/, { flat: 1 }],
  [/clap|high_five|slap_hands|highfive_walk|ring_dance/, { flat: 1 }],
  [/pet$|comfort|massage|hold_baby/, { flat: 1, palm: 'down' }],
  [/push|heave|hug|peekaboo|mime_(whale|fish|penguin|bird|elephant|dinosaur|ghost)|present|invite|curtsey|sun_salute|tai_chi|karate_knife|swim|cartwheel|flip|handstand|dive_roll|floor_|gasp|surprise|recoil|scared|duck_hide|dance_(arabesque|pirouette|indian|armshigh|leap)|shrug|talk_gesture|talk_excited|chat|traffic|^bow$|walk_balance|laugh_knee/, { flat: 0.85 }],
  [/boxing|punch|karate|fists|angry|argue|quarrel|flex|strong|macho|cheer|march|^bounce$|bang_high|knock|walk_stern|run|happy_bounce|overjoyed|arm_wrestle|resist|jumping|m_dance_twist|wail|sob|^cry$|shiver|freeze/, { fist: 1 }],
];
const HAND_OF = new Map();
export const handOf = (action) => { if (!HAND_OF.has(action)) HAND_OF.set(action, HANDS.find(([re]) => re.test(action))?.[1] ?? null); return HAND_OF.get(action); };
/** 입을 움직이며 말하는 동작 */
export const TALKS = /talk_(?!listen)|argue|quarrel|scold|phone_talk|^phone$|^chat|give_directions|teach|invite/;
const LAUGHS = /laugh|giggle/;

// ── 새 동작과 고친 동작(연기 장면에서만) ─────────────────────────────────────
const at = (x, y, z, w) => ({ at: [x, y, z], w, fit: true }); // fit: 팔 길이에 맞춰 자리를 줄인다
const inOut = (c, a = 0.3, b = 0.3) => ease(c.t / a) * (1 - ease((c.t - c.dur + b) / b));
/** 손바닥을 대는 목표(몸통 기준): 닿는 자리, 손가락 방향, 손바닥이 보는 방향 */
const palm = (x, y, z, finger, normal, w) => ({ local: [x, y, z], fit: true, palm: { finger, normal, body: true }, w });
/** 배나 가슴 바로 앞(아래팔이 옷에 닿는 거리)에 두는 손 */
const belly = (x, y, z, w) => ({ local: [x, y, z], fit: true, front: true, w });
export const HUMAN_ACTS = {
  // 두 손바닥이 가슴 앞에서 실제로 만난다. 손뼉이 닿는 순간은 clapBeat 로 소리와 맞춘다
  clap: (c) => {
    const k = ease(c.t / 0.28), p = c.t < 0.3 + 0.5 / CLAP_HZ ? 1 : Math.abs(sin(Math.PI * CLAP_HZ * (c.t - 0.3))), open = 1 - (1 - p) ** 1.6, beat = (1 - p) ** 4;
    return { ik: { L: palm(0.002 + 0.17 * open, 0.45 + 0.03 * open, 0.32, [-0.1 - 0.3 * open, 1.25, 1], [-1, 0, -0.35 * open], k), R: palm(-0.002 - 0.17 * open, 0.46 + 0.03 * open, 0.32, [0.1 + 0.3 * open, 0.95, 1], [1, 0, -0.35 * open], k) }, torso: [(2 - 3 * open + 2 * beat) * k, 0, 0], head: [(-3 + 3 * beat) * k, 0, 4 * sin(c.t * TAU * 1.2) * k] };
  },
  // 팔을 높이 들고 아래팔로 흔든다
  wave: (c) => {
    const k = ease(c.t / 0.36), s = sin(Math.max(0, c.t - 0.25) * TAU * 2.1), lead = sin(Math.max(0, c.t - 0.32) * TAU * 2.1);
    return { shoulder_R: [-14 * k, 0, -112 * k], elbow_R: [0, 0, (-52 + 24 * s) * k], wrist_R: [0, 0, 14 * lead * k], torso: [0, 0, (4 + 1.4 * s) * k], head: [-2 * k, 0, (-7 - 2 * s) * k], shoulder_L: [4 * k, 0, 7 * k] };
  },
  // 뒤로 살짝 당겼다가 쭉 뻗어 가리킨다. 대상이 있으면 stage 가 방향을 계산한다
  point: (c) => {
    const wind = bump(c.t / 0.26), go = ease((c.t - 0.14) / 0.2), over = bump((c.t - 0.3) / 0.22), k = go * (1 - ease((c.t - c.dur + 0.28) / 0.28));
    return { ...(c.params.target ? {} : { ik: { R: at(-0.36, 0.5 + 0.03 * over, 1.2, k) } }), shoulder_R: [26 * wind * (1 - go), 0, 0], elbow_R: [-70 * wind * (1 - go), 0, 0], torso: [(-5 * wind + 7 * over + 4 * k), (-7 * wind + 6 * k), 0], head: [5 * over, -5 * k, 0], shoulder_L: [8 * k, 0, 8 * k], elbow_L: [-14 * k, 0, 0] };
  },
  phone: (c) => {
    const k = inOut(c, 0.45, 0.4), n = sin(c.t * TAU * 0.42), s = c.params.side ?? 'R', g = s === 'R' ? -1 : 1, free = s === 'R' ? 'L' : 'R', talk = sin(c.t * TAU * 0.8);
    return { ik: { [s]: { self: 'ear', side: s, w: k }, [free]: belly(-g * (0.3 + 0.05 * talk), 0.27 + 0.08 * Math.max(0, talk), 0.14, 0.95 * k) }, head: [(2 + 3 * n) * k, g * -4 * k, g * -7 * k], torso: [(1.5 * n) * k, 5 * n * k, 0] };
  },
  // 대화: 말마디마다 손이 나오고 고개가 따라온다
  chat: (c) => {
    const k = inOut(c, 0.35, 0.35), a = sin(c.t * TAU * 0.55), b = sin(c.t * TAU * 0.55 + 2.1), nod = sin(c.t * TAU * 1.3);
    return { ik: { R: at(-0.3 - 0.06 * a, 0.2 + 0.13 * Math.max(0, a), 0.49, 0.92 * k), L: at(0.3 + 0.05 * b, 0.14 + 0.12 * Math.max(0, b), 0.47, 0.86 * k) }, torso: [(2 + 1.5 * a) * k, 3.5 * b * k, 0], head: [(1 + 3.2 * nod) * k, -3 * b * k, 3 * a * k] };
  },
  // 헉: 움찔 눌렸다가 몸을 젖히며 두 손을 볼 옆으로 올리고 잠깐 멈춘다
  gasp: (c) => {
    const dip = bump(c.t / 0.18), k = ease((c.t - 0.08) / 0.16) * (1 - ease((c.t - c.dur + 0.3) / 0.3)), shake = sin(c.t * TAU * 7) * k * Math.exp(-3 * Math.max(0, c.t - 0.24)), o = bump((c.t - 0.2) / 0.24);
    return { ik: { L: belly(0.37, 0.77 + 0.05 * o, 0.03, k), R: belly(-0.37, 0.77 + 0.05 * o, 0.03, k) }, g: 1, bob: -0.05 * dip - 0.015 * k, torso: [8 * dip - 9 * k - 3 * o, 0, 1.2 * shake], head: [6 * dip - 5 * k - 4 * o, 0, 1.6 * shake] };
  },
  // 이마를 짚고 고개를 젓는다
  facepalm: (c) => {
    const k = inOut(c, 0.34, 0.34), s = sin(Math.max(0, c.t - 0.5) * TAU * 1.1) * ease((c.t - 0.45) / 0.2);
    return { ik: { R: { self: 'eyes', offset: [-0.02, 0.04, 0.03], palm: { finger: [1, 0.7, -0.3], normal: [0, -0.2, -1], body: 'head' }, w: k } }, torso: [9 * k, 0, 0], head: [(15 * k), 7 * s * k, 0], shoulder_L: [2 * k, 0, 5 * k] };
  },
  // 껴안는 동안 고개를 옆으로 기울여 얼굴이 부딪히지 않게 하고 천천히 흔들린다
  embrace: (c) => {
    const k = inOut(c, 0.5, 0.4) * (c.params.power ?? 1), s = sin(c.t * TAU * 0.45);
    return { torso: [3 * k, 0, (-8 + 1.5 * s) * k], head: [5 * k, -8 * k, (-10 + 2 * s) * k] };
  },
  // 우쭐대기: 가슴을 내밀고 턱을 든 채 한 손을 가슴에 얹는다
  proud: (c) => {
    const k = inOut(c, 0.4, 0.35), n = sin(c.t * TAU * 0.55), pat = bump((c.t - 0.5) / 0.24) + bump((c.t - 0.8) / 0.24);
    return { ik: { R: { ...palm(-0.03, 0.43, 0.24 + 0.05 * pat, [1, 0.35, 0], [0, 0, -1], k) } }, torso: [(-6 + 1.2 * n) * k, 4 * n * k, 0], head: [(-8 - 2 * pat) * k, 7 * n * k, 3 * k], shoulder_L: [10 * k, 0, 10 * k], elbow_L: [-22 * k, 0, 0] };
  },
  // 킥킥대기: 한 손으로 입가를 가리고 어깨를 들썩인다
  snicker: (c) => {
    const k = inOut(c, 0.28, 0.45), b = sin(c.t * TAU * 4.2);
    return { ik: { R: { self: 'mouth', offset: [-0.07, -0.05, 0.035], palm: { finger: [1, 0.35, -0.4], normal: [0.2, -0.1, -1], body: 'head' }, w: k }, L: belly(0.24, 0.24, 0.1, 0.95 * k) }, torso: [(7 + 1.8 * b) * k, 7 * k, 0], head: [(5 + 2.2 * b) * k, 9 * k, 7 * k] };
  },
  // 안절부절: 두 손을 가슴 앞에 모으고 몸을 숙여 살핀다
  fret: (c) => {
    const k = inOut(c, 0.26, 0.35), s = sin(c.t * TAU * 1.5), rub = 0.012 * sin(c.t * TAU * 2.6);
    return { ik: { L: palm(0.024, 0.47 + rub, 0.36, [-0.1, 1.3, 0.8], [-1, 0, 0], k), R: palm(-0.024, 0.46 - rub, 0.36, [0.1, 1.1, 0.8], [1, 0, 0], k) }, torso: [(8 + 1.2 * s) * k, 0, 2 * s * k], head: [(2 - 1.5 * s) * k, 6 * s * k, 7 * k] };
  },
  // 머쓱하게 뒤통수 긁기
  scratch: (c) => {
    const k = inOut(c, 0.36, 0.34), s = sin(c.t * TAU * 3.4) * ease((c.t - 0.3) / 0.15);
    return { ik: { R: { self: 'ear', side: 'R', offset: [-0.03, 0.1 + 0.022 * s, -0.08], w: k } }, torso: [-3 * k, -4 * k, 2 * k], head: [(7 + 0.8 * s) * k, 7 * k, 9 * k], shoulder_L: [5 * k, 0, 7 * k], elbow_L: [-10 * k, 0, 0] };
  },
  // 방방 뛰듯 두 주먹을 흔든다
  bounce: (c) => {
    const k = inOut(c, 0.22, 0.3), p = c.t * TAU * 2.3, b = Math.abs(sin(p / 2)), a = sin(p / 2) * 0.05;
    return { ik: { L: belly(0.36, 0.6 + a, 0.1, 0.97 * k), R: belly(-0.36, 0.6 - a, 0.1, 0.97 * k) }, g: 1, bob: -0.055 * b * k, torso: [(3 - 4 * b) * k, 0, 3 * sin(p / 2) * k], head: [(-5 + 5 * b) * k, 0, 6 * sin(p / 2 + 0.5) * k] };
  },
  // 배를 잡고 웃기: 앉아서도 쓴다
  guffaw: (c) => {
    const k = inOut(c, 0.3, 0.35), b = sin(c.t * TAU * 3.1), sway = sin(c.t * TAU * 0.6);
    return { ik: { L: belly(0.25, 0.27, 0.13, 0.98 * k), R: belly(-0.25, 0.31, 0.13, 0.98 * k) }, torso: [(-6 * sway + 4 + 2.4 * b) * k, 0, 3 * sway * k], head: [(-9 * Math.max(0, sway) + 4 + 3 * b) * k, 0, 6 * sway * k] };
  },
};
/** 편 손의 길이(손목 관절 → 손끝, m): 아래팔의 70%. 아래팔이 손목을 덮는 캐릭터는 덮인 만큼 더한다. 그리는 쪽(hands.js)과 손을 대는 쪽(stage.mjs)이 함께 쓴다 */
export const OPEN_HAND = 0.7;
export function openHand(master, side) {
  if (master.hand === 'fixed') { const own = master.parts.find((p) => p.name.endsWith(`_m_hand_${side}`)).points, long = Math.max(0.01, -Math.min(...own.map((p) => p[1]))); return { fore: long, over: 0, long }; } // 모양이 바뀌지 않는 손: 있는 그대로
  const fore = Math.hypot(...(master.joints.find((j) => j.short === `wrist_${side}`)?.t ?? [0, 9, 0])), pts = master.parts?.find((p) => p.name.endsWith(`_m_forearm_${side}`))?.points ?? [];
  const over = pts.length ? Math.max(0, -Math.min(...pts.map((p) => p[1])) - fore) : 0;
  return { fore, over, long: over + OPEN_HAND * fore };
}

// ── TASK 24: 이어지는 연기 ──
Object.assign(HUMAN_ACTS, {
  // 달리다 멈추기: 몸이 뒤로 버티고 팔이 벌어졌다가, 관성에 앞으로 한 번 쏠린 뒤 선다(다리는 걸음 계획이 맡는다)
  brake: (c) => {
    const k = ease(c.t / 0.12) * (1 - ease((c.t - 0.34) / 0.22)), over = bump((c.t - 0.36) / 0.4), p = c.params.power ?? 1;
    return { torso: [(-13 * k + 9 * over) * p, 0, 0], head: [(9 * k - 6 * over) * p, 0, 0], shoulder_L: [(-10 * k + 14 * over) * p, 0, 30 * k * p], shoulder_R: [(-16 * k + 14 * over) * p, 0, -30 * k * p], elbow_L: [-34 * k * p, 0, 0], elbow_R: [-34 * k * p, 0, 0] };
  },
  // 곰곰이 생각하기: 턱에 손을 대고 고개를 갸웃하다가, 끝에 '그거야!' 하고 고개를 든다
  think: (c) => {
    const k = inOut(c, 0.36, 0.3), n = sin(c.t * TAU * 0.5), idea = ease((c.t - c.dur + 0.62) / 0.14);
    return { ik: { R: { self: 'mouth', offset: [-0.16, -0.08, 0.1], palm: { finger: [0.3, 1, -0.1], normal: [0.1, 0.1, -1], body: 'head' }, w: k * (1 - idea) }, L: belly(0.2, 0.26, 0.12, 0.92 * k * (1 - idea)) }, torso: [(3 + n) * k - 7 * idea * k, -3 * k, 0], head: [(-3 * k) - 6 * idea * k, (5 + 6 * n) * k * (1 - idea), (9 + 2 * n) * k * (1 - idea)] };
  },
  // 부끄러워하기: 뒤통수를 긁으며 눈을 피하고 몸을 비튼다
  bashful: (c) => {
    const k = inOut(c, 0.4, 0.35), s = sin(Math.max(0, c.t - 0.3) * TAU * 2.6), w = sin(c.t * TAU * 0.6);
    return { ik: { R: { self: 'ear', side: 'R', offset: [-0.03, 0.09 + 0.018 * s, -0.09], w: k } }, torso: [4 * k, (-9 + 5 * w) * k, 2 * w * k], head: [(12 + 1.5 * w) * k, (15 + 4 * w) * k, 8 * k], shoulder_L: [4 * k, 0, 5 * k], elbow_L: [-12 * k, 0, 0] };
  },
  // 감동·안도: 한 손을 가슴에 얹고 숨을 크게 들이쉬었다가 어깨를 내리며 고개를 끄덕인다
  moved: (c) => {
    const k = inOut(c, 0.55, 0.45), sigh = bump((c.t - 0.4) / 0.9), drop = ease((c.t - 1.1) / 0.5);
    return { ik: { R: palm(-0.03, 0.42 + 0.012 * sigh, 0.25, [1, 0.35, 0], [0, 0, -1], k) }, torso: [(-4 * sigh + 5 * drop) * k, 0, 2 * k], head: [(-5 * sigh + 9 * drop) * k, 0, 6 * k], shoulder_L: [3 * k, 0, 4 * k] };
  },
  // 망설이기: 다가가려다 손을 반쯤 내밀고, 멈칫하며 거둔 뒤 다시 본다
  hesitate: (c) => {
    const go = ease((c.t - 0.1) / 0.35), stop = ease((c.t - 0.62) / 0.16), k = go * (1 - 0.72 * stop) * (1 - ease((c.t - c.dur + 0.35) / 0.35)), h = bump((c.t - 0.62) / 0.5);
    return { ik: { R: { local: [-0.2, 0.36 + 0.05 * k, 0.32 + 0.22 * go * (1 - 0.8 * stop)], fit: true, w: k } }, torso: [8 * go * (1 - 1.3 * stop) * (1 - ease((c.t - c.dur + 0.35) / 0.35)) - 2 * h, 0, 0], head: [3 * go * (1 - stop) + 5 * h, 5 * h, 7 * h] };
  },
  // 옆으로 비켜서기: 몸을 옆으로 빼며 두 팔을 올린다(이동은 연출이 준다)
  dodge: (c) => {
    const w = bump(c.t / 0.16), k = ease((c.t - 0.1) / 0.14) * (1 - ease((c.t - c.dur + 0.4) / 0.4)), g = c.params.side === 'R' ? -1 : 1;
    return { ik: { L: belly(0.36, 0.72, 0.06, 0.96 * k), R: belly(-0.36, 0.72, 0.06, 0.96 * k) }, torso: [5 * w - 5 * k, 0, g * (4 * w - 14 * k)], head: [-3 * k, 0, g * 9 * k] };
  },
  // 넘어진 이에게 손 내밀기: 무릎을 굽히고 몸을 숙여 손바닥을 위로 내민 뒤, 끌어올리듯 몸을 세운다
  lend: (c) => {
    const k = inOut(c, 0.4, 0.45), up = ease((c.t - c.dur * 0.55) / 0.6);
    return { drop: 0.09 * k * (1 - up), ik: { R: { local: [-0.24, 0.16 + 0.26 * up, 0.56 - 0.1 * up], fit: true, w: k } }, torso: [(30 - 24 * up) * k, 6 * k, 0], head: [(-8 + 8 * up) * k, 0, 5 * k], shoulder_L: [14 * k, 0, 9 * k], elbow_L: [-30 * k, 0, 0] };
  },
  // 버티며 당기기: 몸 전체로 뒤로 젖혔다가 끌려온다
  tugging: (c) => {
    const k = inOut(c, 0.2, 0.2), s = sin(c.t * TAU * 1.5 + (c.params.phase ?? 0));
    return { torso: [(-9 + 8 * s) * k, 0, 0], head: [(6 - 5 * s) * k, 0, 4 * s * k] };
  },
});
export const CLAP_HZ = 3.1;
/** 박수가 닿는 시각들(동작 시작 기준 초) */
export const clapBeats = (dur) => Array.from({ length: Math.floor((dur - 0.35) * CLAP_HZ) }, (_, i) => 0.3 + (i + 1) / CLAP_HZ);

const ears = (l, r = l) => ({ ear_L: l, ear_R: r });
const front = (v, z = 0) => ({ leg_FL: [v, 0, z], leg_FR: [v, 0, -z] }), rear = (v, z = 0) => ({ leg_BL: [v, 0, z], leg_BR: [v, 0, -z] });
export const QUAD_ACTS = {
  // 애교: 상대에게 몸을 기울여 볼을 비빈다
  nuzzle: (c) => {
    const k = inOut(c, 0.35, 0.3), s = sin(c.t * TAU * 1.25), q = sin(c.t * TAU * 2.6);
    return { body: [(5 + 2 * s) * k, 6 * s * k, 5 * s * k], head: [(-7 + 5 * q * 0.4) * k, 11 * s * k, (15 * s) * k], ...ears([-30 * k, 0, -10 * k], [-30 * k, 0, 10 * k]), ...front(-7 * k), ...rear(6 * k), tail: [10 * k, 40 * q * k, 0] };
  },
  // 겁먹고 움츠리기: 뒤로 빠지며 납작 엎드리고 귀를 접은 채 떤다
  cower: (c) => {
    const back = bump(c.t / 0.3), k = ease((c.t - 0.06) / 0.24) * (1 - ease((c.t - c.dur + 0.35) / 0.35)), j = sin(c.t * TAU * 8.5) * k, peek = ease((c.t - 1.1) / 0.25);
    return { drop: 0.085 * k, body: [(-4 + 8 * back) * k, 0, 1.5 * j], head: [(19 - 13 * peek) * k, 0, 1.6 * j], ...ears([(-80 + 22 * peek) * k, 0, -14 * k], [(-80 + 10 * peek) * k, 0, 14 * k]), ...front(-24 * k, 7 * k), ...rear(20 * k, 7 * k), tail: [-26 * k, 0, 0] };
  },
  // 급정지: 앞발로 버티며 엉덩이가 들리고, 멈춘 뒤 앞뒤로 출렁인다
  skid: (c) => {
    const k = ease(c.t / 0.1) * (1 - ease((c.t - 0.5) / 0.3)), wob = Math.exp(-4.5 * Math.max(0, c.t - 0.5)) * sin(Math.max(0, c.t - 0.5) * TAU * 2.6);
    return { body: [(-13) * k + 6 * wob, 0, 0], head: [16 * k - 9 * wob, 0, 0], ...front(-42 * k + 5 * wob, 5 * k), ...rear(-30 * k), ...ears([26 * k - 20 * wob, 0, -6 * k], [26 * k - 14 * wob, 0, 6 * k]), tail: [24 * k, 0, 0] };
  },
  // 기뻐서 깡충깡충: 뛰기 전에 웅크리고, 뜰 때 몸을 펴고, 내려올 때 다시 눌린다
  joy: (c) => {
    const T = 0.52, n = Math.max(1, Math.round((c.dur - 0.1) / T)), L = c.dur / n, i = Math.floor(clamp(c.t / c.dur, 0, 0.9999) * n), u = (c.t - i * L) / L;
    const dip = bump(u / 0.3), a = clamp((u - 0.24) / 0.56), air = 4 * a * (1 - a), side = i % 2 ? 1 : -1, high = 0.17 + 0.05 * (i % 3 === 1), out = 1 - ease((c.t - c.dur + 0.12) / 0.12);
    return { lift: high * air, drop: 0.04 * dip * out, body: [(5 * dip - 9 * air * (1 - a) + 9 * air * a) * out, 0, side * 5 * air], head: [(7 * dip - 9 * air) * out, side * 8 * air, side * 8 * air], ...front((10 * dip - 34 * air) * out, 5 * air), ...rear((-8 * dip + 30 * air) * out, 5 * air), ...ears([(8 * dip - 12 * air) * out, 0, -6 * air], [(8 * dip - 12 * air) * out, 0, 6 * air]), tail: [10 * air, 30 * sin(c.t * TAU * 3) * out, 0] };
  },
  // 궁금해하며 고개 기울이기: 갸웃하는 쪽의 귀가 처진다
  tilt: (c) => {
    const k = inOut(c, 0.24, 0.3), o = bump((c.t - 0.2) / 0.26);
    return { head: [-5 * k, 0, (19 + 5 * o) * k], body: [0, 0, 2.5 * k], ...ears([14 * k, 0, 6 * k], [-34 * k, 0, 9 * k]), tail: [0, 16 * sin(c.t * TAU * 1.6) * k, 0] };
  },
  // 앞발을 들고 조르기
  beg: (c) => {
    const k = inOut(c, 0.34, 0.3), s = sin(c.t * TAU * 2.2);
    return { body: [-46 * k, 0, 1.5 * s * k], head: [30 * k, 0, 7 * sin(c.t * TAU * 0.8) * k], leg_FL: [(-34 + 20 * s) * k, 0, 0], leg_FR: [(-34 - 20 * s) * k, 0, 0], ...rear(-40 * k, 4 * k), ...ears([10 * k, 0, 0], [-8 * k, 0, 0]), tail: [18 * k, 34 * sin(c.t * TAU * 2.4) * k, 0] };
  },
  // 온몸 털기
  shakeoff: (c) => { const k = inOut(c, 0.12, 0.3), s = sin(c.t * TAU * 6.5); return { body: [0, 0, 7 * s * k], head: [4 * k, 0, -15 * s * k], ...ears([-24 * k, 0, 24 * s * k], [-24 * k, 0, 24 * s * k]), tail: [0, 30 * s * k, 0], ...front(-4 * k, 5 * k), ...rear(4 * k, 5 * k) }; },
};
Object.assign(QUAD_ACTS, {
  // 물건을 물고 당기기: 앞발로 버티며 엉덩이를 뒤로 빼고, 끌려갔다가 다시 당긴다
  tug: (c) => {
    const k = inOut(c, 0.18, 0.16), s = sin(c.t * TAU * 1.7 + (c.params.phase ?? 0)), j = sin(c.t * TAU * 5.1) * 0.3;
    return { body: [(-9 - 6 * s) * k, 0, 2 * j * k], head: [(12 + 6 * s) * k, 7 * j * k, 6 * j * k], ...front((-20 - 12 * s) * k, 6 * k), ...rear((-16 - 10 * s) * k, 5 * k), ...ears([(-34 + 14 * s) * k, 0, -8 * k], [(-34 + 14 * s) * k, 0, 8 * k]), tail: [16 * k, 18 * s * k, 0] };
  },
  // 외면하기: 콧대를 세우고 고개를 홱 돌린다
  snub: (c) => {
    const w = bump(c.t / 0.2), k = ease((c.t - 0.12) / 0.16) * (1 - ease((c.t - c.dur + 0.35) / 0.35)), o = bump((c.t - 0.26) / 0.24), g = c.params.side === 'L' ? 1 : -1;
    return { head: [4 * w - 9 * k, g * (-10 * w + 46 * k + 7 * o), 0], body: [0, g * 7 * k, 0], ...ears([(-26 * k) + 10 * o, 0, -5 * k], [(-26 * k) + 10 * o, 0, 5 * k]), tail: [14 * k, 0, 0] };
  },
  // 조심조심 살피기: 몸은 뒤에 둔 채 목만 앞으로 내밀고 귀를 하나씩 세운다
  peek: (c) => {
    const k = inOut(c, 0.5, 0.35), s = sin(c.t * TAU * 1.1), back = bump((c.t - 0.95) / 0.3);
    return { drop: 0.03 * k, body: [(4 - 6 * back) * k, 0, 0], head: [(4 + 2 * s - 6 * back) * k, 4 * s * k, 9 * k], ...front((-12 + 6 * back) * k), ...rear((12 - 6 * back) * k), ...ears([(-46 + 54 * ease((c.t - 0.5) / 0.3)) * k, 0, -4 * k], [(-52 + 38 * ease((c.t - 1.0) / 0.3)) * k, 0, 6 * k]), tail: [-10 * k, 5 * s * k, 0] };
  },
  // 덮치기 전 엉덩이 흔들기
  pounce: (c) => {
    const k = inOut(c, 0.18, 0.1), s = sin(c.t * TAU * 3.4);
    return { drop: 0.035 * k, body: [9 * k, 5 * s * k, 0], head: [-12 * k, -5 * s * k, 0], ...front(-20 * k, 4 * k), ...rear(9 * k, 4 * k), ...ears([18 * k, 0, -4 * k], [18 * k, 0, 4 * k]), tail: [22 * k, 38 * s * k, 0] };
  },
});
/** 연기 장면에서만 고를 수 있는 동작 목록 */
const row = (id, name, dur) => ({ id, name, dur, acting: true });
export const ACT_ROWS = {
  human: [row('phone', '전화하기', 2.6), row('chat', '대화하기', 2.6), row('gasp', '헉 놀라기', 1.4), row('facepalm', '이마 짚기', 1.8), row('guffaw', '배 잡고 웃기', 2.2), row('proud', '우쭐대기', 2.2), row('snicker', '킥킥대기', 1.8), row('fret', '안절부절못하기', 2), row('think', '곰곰이 생각하기', 2), row('bashful', '부끄러워하기', 2), row('moved', '감동받아 가슴에 손 얹기', 2.2), row('hesitate', '다가가려다 망설이기', 1.6), row('lend', '넘어진 이에게 손 내밀기', 1.9), row('dodge', '옆으로 몸 빼기', 0.9), row('brake', '달리다 멈추기', 0.8), row('scratch', '머쓱하게 머리 긁기', 1.8), row('bounce', '방방 뛰며 조르기', 1.8)],
  quad: [row('nuzzle', '볼 비비며 애교', 2.2), row('cower', '겁먹고 움츠리기', 2), row('skid', '급정지', 1.2), row('tug', '물고 당기기', 1.2), row('snub', '홱 외면하기', 1.6), row('peek', '조심조심 살피기', 1.8), row('pounce', '덮칠 준비', 0.7), row('beg', '앞발 들고 조르기', 2), row('shakeoff', '몸 털기', 1)],
};

/** 캐릭터가 연기 장면에서 더 쓸 수 있는 동작 */
export const actRows = (id) => { const body = CHARACTERS[CHAR_KEY[id]]?.body; return body === 'robot' ? [] : body === 'quad' ? ACT_ROWS.quad : ACT_ROWS.human; };

// ── 얼굴 ────────────────────────────────────────────────────────────────
const seed = (s) => { let h = 2166136261; for (const c of String(s)) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return () => { h = Math.imul(h ^ (h >>> 15), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); return ((h ^= h >>> 16) >>> 0) / 4294967296; }; };
const SHUT = new Set(['happy', 'satisfied', 'cry']); // 이미 눈을 감은 표정
/** 깜빡이는 시각: 2.2~4.6초마다, 가끔 두 번. 표정이 바뀌거나 다른 곳을 볼 때도 깜빡여 바뀌는 순간을 감춘다 */
export function blinkTimes(actor, seconds) {
  const rand = seed(actor.id), out = [];
  for (let t = 0.9 + 1.6 * rand(); t < seconds; t += 2.2 + 2.4 * rand()) { out.push(t); if (rand() < 0.18) out.push(t + 0.26); }
  for (const e of actor.expressions ?? []) if (e.name !== 'surprise' && e.t > 0.3) out.push(e.t - 0.02);
  for (const g of actor.gaze ?? []) if (g.t0 > 0.3) out.push(g.t0 + 0.06);
  return out.sort((a, b) => a - b).filter((t, i, l) => !i || t - l[i - 1] > 0.24);
}
const lid = (d) => (d < 0 || d > 0.2 ? 0 : d < 0.066 ? ease(d / 0.066) : d < 0.1 ? 1 : 1 - ease((d - 0.1) / 0.1));
export function faceAt(actor, times, T, morph) {
  const shut = Math.max(...[...SHUT].map((n) => morph[n] ?? 0)), blink = Math.max(0, ...times.map((t) => lid(T - t))) * (1 - clamp(shut * 1.6));
  const pop = (actor.expressions ?? []).reduce((m, e) => (['surprise', 'scared', 'flustered'].includes(e.name) ? Math.max(m, bump((T - e.t) / 0.42) * (e.name === 'surprise' ? 1 : 0.5)) : m), 0);
  const clip = actor.clips.find((k) => k.action && T >= k.t0 && T < k.t1 && (TALKS.test(k.action) || k.talk || LAUGHS.test(k.action) || k.action === 'guffaw'));
  const out = { blink, wide: 1 + 0.22 * pop, x: 0, y: 0 };
  if (clip) {
    const t = T - clip.t0, w = ease(t / 0.15) * (1 - ease((T - clip.t1 + 0.15) / 0.15));
    if (LAUGHS.test(clip.action) || clip.action === 'guffaw') out.mouth = { open: 'happy', w: w * (0.72 + 0.28 * Math.abs(sin(t * TAU * 1.55))) };
    else { const phrase = ease((sin(t * TAU * 0.31 + 0.9) + 0.75) / 0.5), syl = 0.5 + 0.5 * sin(t * TAU * 4.1 + 1.3 * sin(t * TAU * 1.1)); out.mouth = { open: (morph.angry ?? 0) + (morph.sad ?? 0) + (morph.cry ?? 0) > 0.4 ? 'surprise' : 'happy', w: w * phrase * (0.12 + 0.75 * syl) }; }
  }
  return out;
}
/** 원본의 서 있는 모습처럼 팔을 바깥으로 조금 더 벌리는 각도(도). 손을 쓰는 동작 중에는 쓰지 않는다 */
export const ARM_REST = { NOOB: 4, SON: 3 };
export function armRest(actor, prefix, T, busy) {
  const w = actor.clips.reduce((m, k) => (k.action && !k.to && !['idle', 'sit', 'stand'].includes(k.action) ? Math.min(m, 1 - ease((T - k.t0) / 0.25) * (1 - ease((T - k.t1) / 0.25))) : m), 1);
  return (ARM_REST[prefix] ?? 0) * w * (1 - clamp(busy));
}
/** 기존 네발 캐릭터(GUBBY 등)의 얼굴: 확정된 눈·입의 모양을 바꾸지 않는다. 눈은 크기와 깜빡임만 쓰고, 감정은 귀·고개·꼬리·자세(emotion.mjs)로 드러낸다. 새로 등록한 네발 캐릭터(master.freeFace)는 자기 표정 모양을 쓴다 */
const QUAD_EYES = { happy: [1.06, 0.12], playful: [1.08, 0], satisfied: [1, 0.42], surprise: [1.24, 0], scared: [1.12, 0], sad: [1, 0.24], cry: [1, 0.4], disappointed: [1, 0.28], tired: [1, 0.45], angry: [1, 0.24], sulky: [1, 0.3], suspicious: [1, 0.26], flustered: [1.05, 0] };
export function quadFace(face, morph) {
  let wide = 1, lid = 0; for (const [n, w] of Object.entries(morph)) { const q = QUAD_EYES[n]; if (q) { wide += (q[0] - 1) * clamp(w); lid += q[1] * clamp(w); } }
  return { ...face, wide: Math.min(wide, 1.24), blink: Math.max(face.blink, clamp(lid)), mouth: null };
}
/** 말하는 입: 입·이·혀에만 쓰는 표정 값 */
export function mouthMorph(morph, mouth) {
  if (!mouth || mouth.w < 0.01) return null;
  const out = {}; for (const [k, v] of Object.entries(morph)) out[k] = v * (1 - mouth.w);
  out[mouth.open] = (out[mouth.open] ?? 0) + mouth.w * (mouth.open === 'surprise' ? 0.8 : 0.9);
  return out;
}
/** 표정이 바뀌는 데 걸리는 시간: 놀람은 순식간에, 슬픔은 천천히 */
export const BLEND = { surprise: 0.09, scared: 0.12, angry: 0.18, flustered: 0.18, happy: 0.2, sad: 0.4, cry: 0.34, disappointed: 0.4, tired: 0.45, sulky: 0.3, smile: 0.28, satisfied: 0.3, playful: 0.22, suspicious: 0.26, default: 0.3 };
export const FACE_NAMES = new Set(EXPRESSION_LIST.map(([id]) => id));

/** 중요한 순간의 짧은 정지(clip.pause [시각, 길이]): 동작 안의 시각과 길이로 바꾼다. 멈춘 동안에도 아주 조금은 움직인다 */
export function held(clip, local) {
  const dur = clip.t1 - clip.t0;
  if (clip.skip) return [local + clip.skip, dur + clip.skip]; // 앞의 준비 동작을 건너뛰고 시작한다(달리던 기세 그대로)
  if (!clip.pause) return [local, dur];
  const [at, len] = clip.pause, drift = 0.05 * len;
  return [local < at ? local : local < at + len ? at + drift * clamp((local - at) / len) : local - len + drift, dur - len + drift];
}

// ── 되튀는 움직임 ─────────────────────────────────────────────────────────
/** 목표 값의 배열을 용수철로 따라간다: 늦게 따라오고 조금 넘었다가 돌아온다 */
function spring(target, fps, hz, zeta, out = []) {
  const w = TAU * hz, sub = 6, dt = 1 / (fps * sub); let x = target[0], v = 0;
  for (let f = 0; f < target.length; f++) { const a = target[Math.max(0, f - 1)], b = target[f]; for (let i = 1; f && i <= sub; i++) { v += (w * w * (lerp(a, b, i / sub) - x) - 2 * zeta * w * v) * dt; x += v * dt; } out.push(x); }
  return out;
}
const smooth = (list, r) => list.map((_, i) => { let s = 0, n = 0; for (let k = -r; k <= r; k++) { const v = list[clamp(i + k, 0, list.length - 1)], w = 1 + Math.cos((Math.PI * k) / (r + 1)); s += v * w; n += w; } return s / n; });

/** 눌림(-)과 늘어남(+): 뛰기 직전 눌리고, 떠 있는 동안 늘어나고, 닿는 순간 다시 눌렸다가 되돌아온다. 놀랄 때도 한 번 튄다 */
export function squashTrack(actor, base, fps, power) {
  const n = base.length, lift = base.map((s) => Math.max(0, s.hop ?? 0)), v = lift.map((x, f) => (f ? (x - lift[f - 1]) * fps : 0)), want = new Array(n).fill(0);
  for (let f = 1; f < n; f++) {
    if (lift[f] > 0.015) { want[f] += Math.min(0.09, Math.abs(v[f]) * 0.045); continue; }
    let up = 0, down = 0;
    for (let k = 1; k <= 4 && f + k < n; k++) if (lift[f + k] > 0.015) { up = Math.max(up, v[Math.min(n - 1, f + k)]); break; }
    for (let k = 1; k <= 4 && f - k > 0; k++) if (lift[f - k] > 0.015) { down = Math.max(down, -v[f - k + 1], -v[f - k]); break; }
    want[f] -= Math.min(0.1, up * 0.04) + Math.min(0.12, down * 0.05);
  }
  for (const e of actor.expressions ?? []) if (e.name === 'surprise') for (let f = Math.max(0, Math.round((e.t - 0.1) * fps)); f < Math.min(n, (e.t + 0.16) * fps); f++) want[f] += f / fps < e.t ? -0.05 : 0.075;
  return spring(want, fps, 5.2, 0.42).map((x, f) => clamp(x * power, -0.12, 0.12) * base[f].loose);
}

/** 머리카락: 고개가 돌거나 몸이 움직일 때 바깥쪽 끝이 늦게 따라왔다가 되돌아온다. 형상은 바꾸지 않고, 머리 기준의 작은 회전(rad)과 밀림(m)만 넘긴다 */
export function hairTrack(base, fps, prefix) {
  const pitch = [], roll = [], yaw = [], pos = [], v = new Vector3(), name = `${prefix}_j_head`;
  for (const s of base) {
    const m = s.world[name], z = new Vector3(0, 0, 1).transformDirection(m), x = new Vector3(1, 0, 0).transformDirection(m);
    pitch.push(-Math.asin(clamp(z.y, -1, 1))); roll.push(Math.asin(clamp(x.y, -1, 1))); yaw.push(Math.hypot(z.x, z.z) > 0.2 ? Math.atan2(z.x, z.z) : yaw.at(-1) ?? 0); pos.push(v.setFromMatrixPosition(m).toArray());
  }
  for (let f = 1; f < yaw.length; f++) while (Math.abs(yaw[f] - yaw[f - 1]) > Math.PI) yaw[f] += (yaw[f] < yaw[f - 1] ? 2 : -2) * Math.PI;
  const lag = (list, hz, max) => { const s = spring(list, fps, hz, 0.32); let at = 0; return smooth(s.map((x, f) => (at += clamp(max * Math.tanh((0.5 * (x - list[f])) / max) - at, -0.55 / fps, 0.55 / fps))), 1); }; // 몸이 뒤집히는 순간에도 튀지 않게 변화 속도를 묶는다
  const push = (i) => spring(smooth(base.map((s, f) => { const q = pos[Math.max(0, f - 1)], d = pos[f].map((x, k) => (x - q[k]) * fps); const w = new Vector3(...d).transformDirection(s.world[name].clone().invert()).multiplyScalar(Math.hypot(...d)); return clamp(-0.007 * w.getComponent(i), -0.014, 0.014); }), 1), fps, 2.8, 0.34);
  const r = [lag(pitch, 2.7, 0.055), lag(yaw, 2.3, 0.07), lag(roll, 2.5, 0.055)], d = [push(0), push(1), push(2)];
  return base.map((_, f) => [...r.map((x) => x[f]), ...d.map((x) => x[f])]);
}

/** 귀와 꼬리: 고개와 몸의 움직임을 늦게 따라오며 출렁인다. 반환: 프레임별로 더할 각도 */
export function earTrack(base, fps, prefix) {
  const J = (s) => `${prefix}_j_${s}`, n = base.length, pitch = [], roll = [], yaw = [], pos = [], e = new Vector3();
  for (const s of base) {
    const m = s.world[J('head')], z = new Vector3(0, 0, 1).transformDirection(m), x = new Vector3(1, 0, 0).transformDirection(m);
    pitch.push(-Math.asin(clamp(z.y, -1, 1)) / D2R); roll.push(Math.asin(clamp(x.y, -1, 1)) / D2R); yaw.push(s.yaw); pos.push(e.setFromMatrixPosition(m).toArray());
  }
  for (let f = 1; f < n; f++) while (Math.abs(yaw[f] - yaw[f - 1]) > 180) yaw[f] += yaw[f] < yaw[f - 1] ? 360 : -360;
  const speed = pos.map((p, f) => { const q = pos[Math.max(0, f - 1)], a = base[f].yaw * D2R; return [(p[1] - q[1]) * fps, ((p[0] - q[0]) * Math.sin(a) + (p[2] - q[2]) * Math.cos(a)) * fps]; });
  const drag = smooth(speed.map(([up, fwd]) => clamp(-17 * up - 7 * fwd, -34, 26)), 1);
  const lag = (list, hz, zeta) => { const s = spring(list, fps, hz, zeta); return s.map((x, f) => x - list[f]); };
  const p = [lag(pitch, 3.1, 0.3), lag(pitch, 2.8, 0.28)], d = [spring(drag, fps, 3.1, 0.34), spring(drag, fps, 2.8, 0.32)], r = lag(roll, 2.9, 0.3), t = lag(yaw, 2.6, 0.3);
  return base.map((_, f) => ({ ear_L: [clamp(p[0][f] + d[0][f], -48, 34), 0, clamp(r[f], -26, 26)], ear_R: [clamp(p[1][f] + d[1][f], -48, 34), 0, clamp(r[f], -26, 26)], tail: [clamp(-0.6 * d[0][f], -20, 20), clamp(t[f], -40, 40), 0] }));
}

// ── 바로잡기 ────────────────────────────────────────────────────────────
const SWING = 1.25; // 팔꿈치를 돌리는 한계(rad)
/** 팔이 몸통·머리·바닥에 파고들지 않게 어깨에 더할 회전(몸통 기준 회전 벡터)을 프레임마다 구한다 */
export function armClearance(base, c, solve) {
  const m = c.master, J = (s) => `${m.prefix}_j_${s}`, n = base.length, out = { L: [], R: [], swing: { L: [], R: [] } };
  const box = (re, pad) => { const pts = m.parts.filter((p) => re.test(p.name)).flatMap((p) => p.points); return [0, 1, 2].map((i) => [Math.min(...pts.map((q) => q[i])) + pad, Math.max(...pts.map((q) => q[i])) - pad]); };
  const face = c.anchors.headHalf, head = box(/_m_head$/, 0.05).map(([a, b], i) => (i === 0 ? [-Math.min(face, b, 0.3), Math.min(face, b, 0.3)] : [a, b]));
  const solids = [{ joint: J('torso'), box: box(/_m_torso$/, 0.016) }, { joint: J('head'), box: head }];
  const few = (list, k) => list.filter((_, i) => i % Math.max(1, Math.floor(list.length / k)) === 0).map(V);
  const parts = Object.fromEntries(['L', 'R'].map((s) => [s, m.parts.filter((p) => new RegExp(`_m_(forearm|hand|upperarm)_${s}$`).test(p.name)).map((p) => ({ joint: p.joint, at: p.name.includes('upperarm') ? 'shoulder' : p.name.includes('forearm') ? 'elbow' : 'wrist', points: few(p.points.filter((q) => !p.name.includes('upperarm') || q[1] < -0.16), 26) }))]));
  const v = new Vector3(), q = new Quaternion(), inv = new Matrix4(), rel = new Matrix4();
  for (const s of ['L', 'R']) {
    const chain = ['shoulder', 'elbow', 'wrist'].map((k) => J(`${k}_${s}`)), tj = J('torso');
    /** 어깨에 r 을 더했을 때 남는 겹침을 없애는 회전 벡터 */
    const fix = (st, r, pre = null) => {
      const T = st.world[tj], S = new Vector3().setFromMatrixPosition(st.world[chain[0]]), total = new Quaternion(), start = r.length();
      if (start > 1e-5) total.setFromAxisAngle(r.clone().divideScalar(start), start);
      const Tq = new Quaternion().setFromRotationMatrix(T);
      for (let k = 0; k < 7; k++) {
        const world = Tq.clone().multiply(total).multiply(Tq.clone().invert()); let deep = 0.004, normal = null, point = null; // 어깨를 지나는 회전(월드)
        for (const part of parts[s]) for (const pt of part.points) {
          const p = v.copy(pt).applyMatrix4(st.world[part.joint]).sub(S); if (pre) p.applyQuaternion(pre); p.applyQuaternion(world).add(S);
          if (-p.y > deep) { deep = -p.y; normal = new Vector3(0, 1, 0); point = p.clone(); }
          for (const b of solids) {
            const w = p.clone().applyMatrix4(b.inv), d = [0, 2].map((i) => [w.getComponent(i) - b.box[i][0], b.box[i][1] - w.getComponent(i)]);
            if (w.y < b.box[1][0] || w.y > b.box[1][1] || d.flat().some((x) => x <= 0)) continue;
            const best = Math.min(d[0][s === 'L' ? 1 : 0], d[1][1]); // 옆이나 앞으로만 밀어낸다
            if (best > deep) { deep = best; point = p.clone(); normal = (best === d[1][1] ? new Vector3(0, 0, 1) : new Vector3(s === 'L' ? 1 : -1, 0, 0)).transformDirection(b.world); }
          }
        }
        if (!normal) break;
        const arm = point.sub(S), axis = arm.clone().cross(normal);
        if (axis.length() < 1e-4) break;
        q.setFromAxisAngle(axis.normalize(), clamp((deep + 0.004) / Math.max(0.12, arm.length()), 0, 0.3));
        total.premultiply(Tq.clone().invert().multiply(q).multiply(Tq));
      }
      const w = clamp(Math.abs(total.w)), angle = 2 * Math.acos(w), k = Math.sqrt(1 - w * w);
      return k < 1e-5 ? new Vector3() : new Vector3(total.x, total.y, total.z).multiplyScalar((Math.sign(total.w) || 1) * Math.min(angle, 0.75) / k);
    };
    let track = new Array(n).fill(0).map(() => new Vector3());
    for (const soft of [3, 3, 2, 2]) { // 앞뒤로 나누면서 줄어든 만큼을 다시 채운다
      track = track.map((r, f) => {
        const st = base[f]; for (const b of solids) { b.world = st.world[b.joint]; b.inv = inv.copy(b.world).invert().clone(); }
        return st.busy[s] > 0.4 ? r.multiplyScalar(0) : fix(st, r);
      });
      const axes = [0, 1, 2].map((i) => smooth(track.map((r) => r.getComponent(i)), soft)); // 갑자기 튀지 않게 앞뒤로 나눈다
      track = track.map((_, f) => new Vector3(axes[0][f], axes[1][f], axes[2][f]));
    }
    out[s] = track;
    // 손이 정해진 자리에 있는 동안(잡기·박수·마시기)은 손을 두고, 어깨와 손목을 잇는 축으로 팔꿈치만 돌려 몸통 밖으로 뺀다
    const body = solids[0], skin = parts[s].filter((p) => p.at !== 'wrist').map((p) => ({ ...p, points: few(m.parts.filter((q) => q.joint === p.joint && /_m_(forearm|upperarm)_/.test(q.name)).flatMap((q) => q.points).filter((q) => p.at === 'elbow' || q[1] < -0.16), 90) })), W = new Vector3(), axis = new Vector3();
    const turns = Array.from({ length: 25 }, (_, i) => ((i - 12) / 12) * SWING), costs = base.map((st) => {
      if (st.busy[s] <= 0.4) return null;
      const S = new Vector3().setFromMatrixPosition(st.world[chain[0]]); axis.setFromMatrixPosition(st.world[chain[2]]).sub(S).normalize(); inv.copy(st.world[tj]).invert();
      const pts = skin.flatMap((p) => p.points.map((pt) => pt.clone().applyMatrix4(st.world[p.joint]).sub(S)));
      const depth = (a) => pts.reduce((m, p) => { W.copy(p).applyAxisAngle(axis, a).add(S).applyMatrix4(inv); return Math.max(m, Math.min(...[0, 1, 2].map((i) => Math.min(W.getComponent(i) - body.box[i][0], body.box[i][1] - W.getComponent(i))))); }, 0.012);
      return turns.map((a) => depth(a) + 0.009 * Math.abs(a));
    });
    // 프레임마다 따로 고르면 팔꿈치가 위아래로 튄다. 이어지는 구간 전체에서 겹침과 움직임의 합이 가장 작은 길을 고른다
    const angles = new Array(n).fill(0), step = (i, j) => 0.3 * (turns[i] - turns[j]) ** 2;
    for (let f = 0; f < n; f++) {
      if (!costs[f]) continue;
      const from = f, sum = [costs[f]], back = [null];
      for (f++; f < n && costs[f]; f++) { const prev = sum.at(-1), b = turns.map((_, i) => prev.reduce((m, v, j) => (v + step(i, j) < prev[m] + step(i, m) ? j : m), 0)); back.push(b); sum.push(turns.map((_, i) => costs[f][i] + prev[b[i]] + step(i, b[i]))); }
      for (let k = sum.length - 1, i = sum[k].reduce((m, v, j, l) => (v < l[m] - 1e-9 ? j : m), 12); k >= 0; k--) { angles[from + k] = turns[i]; if (k) i = back[k][i]; }
    }
    out.swing[s] = smooth(smooth(angles, 4), 3);
    // 손이 아직 닿기 전이거나 돌아오는 길이면(손이 목표에서 떨어져 있으면) 남은 겹침은 팔 전체를 밖으로 돌려 없앤다. 닿아 있는 동안에는 손을 옮기지 않는다
    let late = new Array(n).fill(0).map(() => new Vector3());
    const free = base.map((st) => (st.busy[s] <= 0.4 ? 0 : 1 - ease(((st.touch ?? st.busy)[s] - 0.93) / 0.06)));
    if (free.some((x) => x > 0.01)) for (const soft of [3, 2, 2]) {
      late = late.map((r, f) => {
        if (free[f] < 0.01) return r.multiplyScalar(0);
        const st = base[f]; for (const b of solids) { b.world = st.world[b.joint]; b.inv = inv.copy(b.world).invert().clone(); }
        const S = new Vector3().setFromMatrixPosition(st.world[chain[0]]), ax = new Vector3().setFromMatrixPosition(st.world[chain[2]]).sub(S).normalize();
        return fix(st, r, new Quaternion().setFromAxisAngle(ax, out.swing[s][f])).multiplyScalar(free[f]);
      });
      const axes = [0, 1, 2].map((i) => smooth(late.map((r) => r.getComponent(i)), soft));
      late = late.map((_, f) => new Vector3(axes[0][f], axes[1][f], axes[2][f]));
    }
    out[s] = out[s].map((r, f) => r.add(late[f]));
  }
  return out;
}

const POP = 21; // 한 프레임에 이보다 많이(도) 돌면 튄 것으로 본다. 던지기처럼 일부러 빠른 동작은 따로 둔다
/** 팔·고개가 한두 프레임에 확 도는 곳만 찾아 앞뒤 몇 프레임으로 나눈다. frames: 관절별 회전의 배열 → 고칠 프레임만 담은 Map */
export function depop(frames, limit = () => POP) {
  const n = frames.length, out = frames.map((q) => q.clone()); let touched = false;
  for (let pass = 0; pass < 3; pass++) {
    const over = out.map((q, f) => (f ? clamp((q.angleTo(out[f - 1]) / D2R - limit(f)) / 9) : 0));
    if (!over.some((x) => x > 0)) break;
    touched = true;
    const R = 4, k = out.map((_, f) => { let m = 0; for (let g = Math.max(1, f - R); g <= Math.min(n - 1, f + R + 1); g++) m = Math.max(m, over[g] * (1 - Math.max(0, g > f ? g - f - 1 : f - g) / (R + 1))); return m; });
    const was = out.map((q) => q.clone());
    for (let f = 0; f < n; f++) if (k[f] > 0.001) {
      const sum = [0, 0, 0, 0], c = was[f];
      for (let g = -R; g <= R; g++) { const q = was[clamp(f + g, 0, n - 1)], w = (1 + Math.cos((Math.PI * g) / (R + 1))) * (q.dot(c) < 0 ? -1 : 1); sum[0] += q.x * w; sum[1] += q.y * w; sum[2] += q.z * w; sum[3] += q.w * w; }
      out[f].slerp(new Quaternion(...sum).normalize(), k[f]);
    }
  }
  return touched ? out : null;
}

/** 디딘 발이 밀리지 않게 발목을 옮길 양(월드 x, z). 떨어지면 서서히 되돌린다. 체형에 맞춘 걸음(planted)은 이미 발자리를 정해 걸으므로 다시 고치지 않는다 */
export function footLock(base, c, fps) {
  const m = c.master, out = { L: [], R: [] }, paths = {};
  for (const s of ['L', 'R']) {
    const part = m.parts.find((p) => new RegExp(`_m_foot_${s}$`).test(p.name)); if (!part) { out[s] = base.map(() => null); continue; }
    const low = Math.min(...part.points.map((q) => q[1])), sole = part.points.filter((q) => q[1] < low + 0.02).map(V), at = (f) => sole.map((q) => q.clone().applyMatrix4(base[f].world[part.joint]));
    // 디딘 구간마다 발바닥이 밀린 양을 모아, 구간 가운데를 기준으로 되돌린다(앞뒤로 나눠 옮기므로 다리에 무리가 적다). 구간 사이는 부드럽게 잇는다
    const n = base.length, off = new Array(n).fill(null); let prev = at(0), run = null;
    const close = () => {
      if (run && run.path.length > 2) for (const i of [0, 1]) {
        const l = run.path.map((q) => q[i]), mid = (Math.min(...l) + Math.max(...l)) / 2;
        l.forEach((v, k) => { (off[run.from + k] ??= [0, 0])[i] = clamp(mid - v, -0.12, 0.12); });
      }
      run = null;
    };
    for (let f = 1; f < n; f++) {
      const now = at(f); let best = null;
      if (!base[f].seated && !base[f].planted) now.forEach((q, i) => { if (q.y < 0.022 && prev[i].y < 0.022) { const d = [q.x - prev[i].x, q.z - prev[i].z], k = Math.hypot(...d) * fps; if (k < 1.2 && (!best || k < best.k)) best = { k, d }; } });
      if (best) { run ??= { from: f - 1, path: [[0, 0]] }; const l = run.path.at(-1), q = [l[0] + best.d[0], l[1] + best.d[1]]; run.path.push(q); const far = [0, 1].some((i) => { const v = run.path.map((e) => e[i]); return Math.max(...v) - Math.min(...v) > 0.24; }); if (far) close(); } else close();
      prev = now;
    }
    close();
    let last = -1;
    for (let f = 0; f <= n; f++) if (f === n || off[f]) {
      const gap = f - last - 1, from = last < 0 ? null : off[last], to = f === n ? null : off[f], reach = Math.round(0.3 * fps);
      for (let k = 1; k <= gap; k++) { const g = last + k, a = from ? 1 - ease(k / Math.min(gap + 1, reach)) : 0, b = to ? 1 - ease((gap + 1 - k) / Math.min(gap + 1, reach)) : 0; off[g] = [0, 1].map((i) => (from?.[i] ?? 0) * a + (to?.[i] ?? 0) * b); }
      last = f;
    }
    out[s] = off; paths[s] = base.map((_, f) => { const q = at(f), l = Math.min(...q.map((e) => e.y)); return { q, low: l < 0.022 }; });
  }
  // 다른 발로 딛고 있는데 이 발이 바닥에 붙은 채 빠르게 자리를 옮기면 살짝 들어 한 걸음으로 만든다
  const n = base.length, speed = (s, f) => (paths[s] && f > 0 && paths[s][f].low && paths[s][f - 1].low ? Math.min(...paths[s][f].q.map((e, i) => (e.y < 0.022 ? Math.hypot(...[e.x - paths[s][f - 1].q[i].x + (out[s][f]?.[0] ?? 0) - (out[s][f - 1]?.[0] ?? 0), e.z - paths[s][f - 1].q[i].z + (out[s][f]?.[1] ?? 0) - (out[s][f - 1]?.[1] ?? 0)]) * fps : Infinity))) : null);
  for (const [s, o] of [['L', 'R'], ['R', 'L']]) {
    if (!paths[s] || !paths[o]) continue;
    const raw = base.map((b, f) => { const v = speed(s, f), w = speed(o, f); return !b.seated && !b.planted && v !== null && v < Infinity && v > 0.22 && w !== null && w < Math.min(0.2, v * 0.5) ? 0.03 : 0; });
    if (!raw.some(Boolean)) continue;
    const wide = raw.map((_, f) => Math.max(...raw.slice(Math.max(0, f - 2), f + 2))); // 옮기기 직전에 떼고 끝난 뒤에 내려놓는다
    for (let f = 0; f < n; f++) { const l = wide.slice(Math.max(0, f - 1), f + 2), y = l.reduce((x, v) => x + v, 0) / l.length; if (y) out[s][f] = [out[s][f]?.[0] ?? 0, out[s][f]?.[1] ?? 0, y]; }
  }
  return out;
}
/** 발목을 옮긴 자리에 맞춰 다리를 다시 푼다(발 방향은 그대로) */
export function moveFoot(master, nodes, world, side, [dx, dz, dy = 0]) {
  if (Math.hypot(dx, dz, dy) < 0.0015) return;
  const J = (s) => `${master.prefix}_j_${s}`, joint = (s) => V(master.joints.find((j) => j.short === s).t), foot = world[J(`foot_${side}`)], parent = world[J('body')];
  const v = new Vector3().setFromMatrixPosition(foot).add(new Vector3(dx, dy, dz)).applyMatrix4(parent.clone().invert()).sub(V(nodes[J(`hip_${side}`)].p));
  const a = joint(`knee_${side}`), b = joint(`foot_${side}`), old = new Quaternion(...nodes[J(`hip_${side}`)].q), knee = new Quaternion(...nodes[J(`knee_${side}`)].q);
  // 무릎이 향하던 쪽을 지킨다: 옮기기 전과 뒤의 해를 견줘 달라진 만큼만 더한다
  const was = b.clone().applyQuaternion(knee).add(a).applyQuaternion(old), s0 = twoBone(a, b, was), s1 = twoBone(a, b, v);
  const hip = s1.hip.clone().multiply(s0.hip.clone().invert()).multiply(old), k1 = knee.clone().multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), s1.bend - s0.bend));
  const bodyQ = new Quaternion().setFromRotationMatrix(parent), want = new Quaternion().setFromRotationMatrix(foot);
  nodes[J(`hip_${side}`)].q = hip.toArray(); nodes[J(`knee_${side}`)].q = k1.toArray();
  nodes[J(`foot_${side}`)].q = bodyQ.multiply(hip).multiply(k1).invert().multiply(want).toArray();
}
