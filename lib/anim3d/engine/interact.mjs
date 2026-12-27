// 캐릭터와 소품·가구의 공통 상호작용(scene.world 장면): 집기·놓기·주고받기·먹기·마시기·앉기·눕기·기대기·문·밀고 당기기·안기·미끄러지기·들어가기.
// 특정 영상 전용 코드는 없다. 소품의 쓰는 위치(use)·손잡이(grip)·충돌 상자와 캐릭터의 팔 길이로 자리와 손 위치를 계산한다.
import { Euler, Quaternion } from 'three';
import { propPoint } from './stage.mjs';
import { EFFECTS } from './effects.mjs';
import { SEATED_MOTION } from './actdirect.mjs';
import { CONDITIONS, conditionSet } from './condition.mjs';
import { STATES, isOpen, nearestOpen, SET_GAP } from './world.mjs';

const R2D = 180 / Math.PI;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]], add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k], len = (v) => Math.hypot(v[0], v[1]);
const unit = (v) => { const l = len(v); return l > 1e-6 ? [v[0] / l, v[1] / l] : [0, 1]; };
const yawOf = (v) => Math.atan2(v[0], v[1]) * R2D, dirOf = (yaw) => [Math.sin(yaw / R2D), Math.cos(yaw / R2D)];

/** 앉을 수 있는 가구: 좌면 높이는 소품의 use, x 는 앉는 자리들 */
export const SEATS = { chair: { x: [0] }, sofa: { x: [-0.7, 0.7] }, bench: { x: [-0.5, 0.5] }, toilet: { x: [0] }, bed: { x: [0], side: true } };
export const BEDS = { bed: { head: -0.93, x: 0 }, sofa: { across: true } };
const ONE_HAND = new Set(['carrot', 'pizza_slice', 'cup', 'icecream', 'spoon', 'phone', 'bag', 'umbrella', 'plate']);
// 먹는 방법: from 베어 무는 자리(소품 좌표), step 한 입마다 들어가는 방향, r 한 입의 크기, tilt 손에 든 방향
const FOOD = {
  hamburger: { r: 0.135, from: [0, 0.18, -0.2], spots: [[0.02, 0, 0], [0.15, 0.03, 0.07], [-0.14, 0.03, 0.07], [0.04, 0.04, 0.17], [-0.12, 0.05, 0.24]], crumb: 'crumb' },
  cake: { r: 0.135, from: [0, 0.18, -0.2], spots: [[0.02, 0, 0], [0.15, 0.03, 0.07], [-0.14, 0.03, 0.07], [0.04, 0.04, 0.17], [-0.12, 0.05, 0.24]], crumb: 'crumb' },
  pizza: { r: 0.13, from: [0, 0.04, -0.34], spots: [[0, 0, 0], [0.14, 0, 0.04], [-0.14, 0, 0.04], [0, 0, 0.14], [0, 0, 0.22]], crumb: 'crumb' },
  pizza_slice: { r: 0.085, from: [0, 0.03, 0.15], spots: [[0, 0, 0], [0, 0, -0.08], [0.03, 0, -0.16], [-0.04, 0, -0.2], [0, 0, -0.26]], crumb: 'crumb', tilt: [0, 180, 0] },
  icecream: { r: 0.07, from: [0, 0.39, 0.02], spots: [[0, 0, 0], [0.03, -0.05, 0], [-0.03, -0.08, 0], [0, -0.13, 0], [0, -0.17, 0]], crumb: null },
  carrot: { r: 0.06, from: [0, 0.02, 0], spots: [[0, 0, 0], [0, 0.08, 0], [0, 0.16, 0], [0, 0.24, 0], [0, 0.3, 0]], crumb: 'crumb', tilt: [90, 0, 0] },
  ramen: { bowl: true, from: [0, 0.15, -0.18], crumb: 'sauce' },
};

/** 새로 들인 소품은 앉는 자리(seats)와 먹는 방법(eat)을 등록 정보에 함께 적는다 */
const seatsOf = (p) => SEATS[p.asset] ?? p.info.seats, foodOf = (p) => FOOD[p.asset] ?? p.info.eat;

/** 이 모듈의 동사 목록과 매개변수(연출 엔진의 표에 합쳐진다) */
export const WORLD_VERBS = {
  reach: { name: '물건을 향해 손 뻗기(집지 않음)', who: 'hands', params: 'prop, duration?' },
  peek: { name: '쓴 안대를 이마로 살짝 올리기', who: 'hands', params: 'prop' },
  pick: { name: '집기(바닥·가구 위·냉장고 안)', who: 'hands', params: 'prop' },
  place: { name: '내려놓기(가구 위·바닥)', who: 'hands', params: 'prop, on? 가구 id, at? [x,z] 가구 가운데 기준, to? [x,z] 바닥' },
  toss: { name: '던지고 받기', who: 'hands', params: 'target, prop, arc?' },
  knock: { name: '쳐서 떨어뜨리기', who: 'hands', params: 'prop' },
  drink: { name: '마시기', who: 'hands', params: 'prop, level? 마신 뒤 남는 양 0~1, fail? 마시려다 못 마심' },
  pour: { name: '병을 기울여 컵에 따르기', who: 'hands', params: 'prop 병(손에 든 것), into 컵(탁자·바닥에 놓인 것), level? 컵에 차는 양 0~1, left? 병에 남는 양 0~1' },
  swap: { name: '놓여 있는 두 물건의 자리 바꾸기', who: 'hands', params: 'prop, other' },
  wear: { name: '안대 쓰기(target 이 있으면 씌워 주기)', who: 'hands', params: 'prop, target?' },
  doff: { name: '안대 벗기(target 이 있으면 벗겨 주기)', who: 'hands', params: 'prop, target?' },
  sit: { name: '가구에 앉기', who: 'hands', params: 'on 가구 id, seat? 0부터' },
  stand: { name: '일어나기', who: 'hands', params: '' },
  lie: { name: '침대·소파에 눕기', who: 'hands', params: 'on' },
  lean: { name: '가구에 기대기', who: 'hands', params: 'on, duration?' },
  open: { name: '문·냉장고·뚜껑 열기', who: 'hands', params: 'prop' },
  close: { name: '닫기', who: 'hands', params: 'prop' },
  shove: { name: '물건 밀기', who: 'hands', params: 'prop, to [x,z]' },
  pull: { name: '물건 당기기', who: 'hands', params: 'prop, to [x,z]' },
  carry: { name: '구비 안아 들기', who: 'hands', params: 'target' },
  setdown: { name: '안은 구비 내려놓기', who: 'hands', params: '' },
  slip: { name: '밟고 미끄러져 넘어지기', who: 'hands', params: 'prop? 바나나 껍질·물웅덩이, slow? 슬로모션' },
  enter: { name: '문으로 다른 배경에 들어가기', who: 'any', params: 'gate 문 이름' },
  state: { name: '상태 바꾸기(오염·젖음·땀·눈물 등)', who: 'any', params: 'set {상태:0~1}?, condition 상태 이름?, prop?, blend? 초' },
  effect: { name: '효과(먼지·물·연기·별)', who: 'any', params: 'kind, prop?, power?' },
  slowmo: { name: '슬로모션', who: 'any', params: 'duration 장면 초, rate 0.2~0.9' },
  freeze: { name: '순간 정지(살짝 확대)', who: 'any', params: 'duration 화면 초' },
  // world.acting: "full" 에서만
  point: { name: '손가락으로 가리키기', who: 'hands', params: 'target | prop, duration?', acting: true },
  handshake: { name: '악수', who: 'hands', params: 'target, duration?', acting: true },
  helpup: { name: '손잡고 일으키기(넘어진 상대)', who: 'hands', params: 'target', acting: true },
  nuzzle: { name: '볼 비비며 애교', who: 'quad', params: 'target, duration?', acting: true },
  fetch: { name: '물어 오기', who: 'quad', params: 'target, prop', acting: true },
  kick: { name: '공 차기', who: 'hands', params: 'prop, to? [x,z], power?', acting: true },
  tug: { name: '물건을 물고 서로 당기기', who: 'quad', params: 'target, prop, win? 이긴 쪽 id, duration?', acting: true },
  lunge: { name: '덤벼들다가 헛나가기(상대가 비켜선다)', who: 'any', params: 'target', acting: true },
};
export const WORLD_VERB_PARAMS = {
  reach: ['prop', 'duration'], peek: ['prop'], pick: ['prop'], place: ['prop', 'on', 'at_on', 'to'], toss: ['target', 'prop', 'arc'], knock: ['prop'], drink: ['prop', 'level', 'fail'], pour: ['prop', 'into', 'level', 'left'], swap: ['prop', 'other'], wear: ['prop', 'target'], doff: ['prop', 'target'], sit: ['on', 'seat'], stand: [], lie: ['on'], lean: ['on', 'duration'],
  open: ['prop'], close: ['prop'], shove: ['prop', 'to'], pull: ['prop', 'to'], carry: ['target'], setdown: [], slip: ['prop', 'slow'], enter: ['gate'], state: ['set', 'prop', 'blend'], effect: ['kind', 'prop', 'power'],
  slowmo: ['duration', 'rate'], freeze: ['duration'],
  point: ['target', 'prop', 'duration'], handshake: ['target', 'duration'], helpup: ['target'], nuzzle: ['target', 'duration'], fetch: ['target', 'prop'], kick: ['prop', 'to', 'power'], tug: ['target', 'prop', 'win', 'duration'], lunge: ['target'],
};
WORLD_VERBS.place.params = 'prop, on? 가구 id, at_on? [x,z] 가구 가운데 기준, to? [x,z] 바닥';
export const SEATED_OK = new Set(['reach', 'peek', 'pick', 'place', 'eat', 'drink', 'pour', 'swap', 'wear', 'doff', 'expression', 'look', 'wait', 'state', 'effect', 'slowmo', 'freeze', 'stand', 'rejoice', 'toss', 'drop', 'action', 'point']);
const UPPER = new Set(['wave', 'clap', 'laugh', 'nod', 'shake', 'cry', 'eat', 'drink', 'point', 'angry', 'lookback', 'phone', 'chat', 'gasp', 'facepalm', 'guffaw']); // 앉은 채로 할 수 있는 동작
export const upperOnly = (action, act = false) => UPPER.has(action) || (act && SEATED_MOTION.test(action));

export function interactions(ctx) {
  const { spec, bg, actors, props, fps, r3, Invalid, actorOf, propOf, clampArea, inArea, move, face, clip, express, gaze, mark, shot, hold, release, reachClip, crouchFor, meet, within, probe, at2, zoneOf, blocksFor, effects, time, sideAz, canReach, ROUND, RADIUS, CHEAT } = ctx;
  const spin = (p) => new Quaternion().setFromEuler(new Euler(0, (p.rotation?.[1] ?? 0) / R2D, 0));
  const world = (p, local, open = p.open ?? 0) => propPoint(p.info, { p: p.pos, q: spin(p).toArray(), open }, local, true).toArray();
  const flat = (v) => [v[0], v[2]];
  const front = (p) => dirOf(p.rotation?.[1] ?? 0);
  const small = (p) => (ONE_HAND.has(p.asset) || p.info.oneHand) || p.info.size[0] <= 0.25;
  const bodyR = (a) => (a.human ? 0.27 * a.size : 0.3);
  const busy = (a, side) => [...props.values()].some((p) => p.holder?.actor === a.id && (p.holder.at === 'both' || p.holder.at === `hand_${side}`));
  const held = (a, p) => { if (p.holder?.actor !== a.id) throw new Invalid('PROP_NOT_HELD', 'prop', `${a.id} 가 ${p.id} 를 갖고 있지 않습니다`, '먼저 pick 으로 집습니다'); };
  const fx = (t, kind, where, more = {}) => effects.push({ t: r3(t), kind, ...where, ...more });
  const soak = (a, t, set, blend) => a.state.push({ t: r3(t), set, ...(blend === undefined ? {} : { blend }) });
  const raise = (a, name, t, more) => { a.levels[name] = clamp((a.levels[name] ?? 0) + more, 0, 1); soak(a, t, { [name]: a.levels[name] }, 0.3); };

  /** 물건 앞에 설 자리: 이동 영역 안, 가구·사람과 겹치지 않는 가장 가까운 곳. 되도록 얼굴이 카메라 쪽을 보게 한다 */
  function spotBy(a, point, { min = 0.42, max = 1.05, from = null, spread = 180, on = null } = {}) {
    const zone = zoneOf(a), blocks = blocksFor(a), R = bodyR(a);
    const found = [];
    for (let d = min; d <= max + 1e-6; d += 0.07) for (let k = 0; k < 24; k++) {
      const yaw = k * 15, dir = dirOf(yaw), q = add(point, dir, d);
      if (from && Math.abs(((yaw - yawOf(from) + 540) % 360) - 180) > spread) continue;
      if (!isOpen(zone, blocks, q, R) || [...actors.values()].some((o) => o !== a && !o.onto && len(sub(q, o.pos)) < 0.62)) continue;
      // 사이에 의자 같은 다른 가구가 끼면 몸을 숙일 때 파고든다
      const over = blocks.some((b) => b.id !== on && [0.35, 0.55, 0.75, 0.9].some((u) => { const m = add(point, dir, d * u); return m[0] > b.rect[0] - 0.12 && m[0] < b.rect[1] + 0.12 && m[1] > b.rect[2] - 0.12 && m[1] < b.rect[3] + 0.12; })) ? 3 : 0;
      const score = over + 0.3 * len(sub(q, a.pos)) + 1.5 * d + 0.25 * Math.max(0, dir[1]);
      found.push({ q, score });
    }
    return found.sort((x, y) => x.score - y.score).filter((_, i) => i % 3 === 0).slice(0, 12).find((x) => canReach(a, x.q))?.q ?? null;
  }
  /** 볼일을 보러 가는 걸음: 조금 빠르게, 멀면 달려간다 */
  const go = (a, to, t, more) => (len(sub(to, a.pos)) > 3 ? move(a, to, t, 'run', undefined, null, more) : move(a, to, t, 'walk', a.human ? 1.25 * a.pace : undefined, null, more));
  /** 가서 point 를 바라보고 선다 */
  function stepTo(a, spot, point, t) {
    if (len(sub(spot, a.pos)) > 0.1) t = go(a, spot, t) - 0.15;
    face(a, yawOf(sub(point, a.pos)), t);
    return t + 0.3;
  }
  const seatedReach = (a, point) => a.seat?.kind === 'sit' && len(sub(point, a.pos)) < 1.15;
  /** 탁자 위 물건이 선 자리에서 손에 닿는가. 닿으면 걷지 않고 몸만 돌린다 */
  const handy = (a, point, y) => { const d = len(sub(point, a.pos)); return !a.seat && a.human && y > 0.5 && y < 1.1 && d > 0.38 && d < 0.96 * Math.max(0.8, Math.min(1.05, a.size)); };
  const turnTo = (a, point, t) => { const turn = Math.abs(((yawOf(sub(point, a.pos)) - a.yaw + 540) % 360) - 180); if (turn < 6) return t; face(a, yawOf(sub(point, a.pos)), t); return t + (turn < 45 ? 0.12 : 0.28); };
  const near = (a, p, point) => { const s = spotBy(a, point, { min: 0.4 + Math.min(0.25, (p?.info.size[2] ?? 0) / 2) }); if (!s) throw new Invalid('PATH_BLOCKED', 'prop', `${a.id} 가 ${p?.id ?? '그 자리'} 앞에 설 곳이 없습니다`, '물건을 이동 영역 가까이에 둡니다'); return s; };
  const gripHeight = (p) => r3(clamp(p.info.size[1] * 0.4, 0.02, 0.16));
  const both = (p) => ({ width: r3(p.info.size[0] + (ROUND.has(p.asset) ? 0.26 : 0.04)), height: ROUND.has(p.asset) ? 0.06 : gripHeight(p) });
  const grab = (p, a, at, t, blend = 0.16) => { hold(p, a, at, t, blend); Object.assign(p.holder.ev, { ...(at.startsWith('hand') && ROUND.has(p.asset) ? { offset: [0, 0, r3(p.info.size[1] / 2 + 0.03)] } : {}),  ...(at === 'both' && !ROUND.has(p.asset) ? { gripHeight: gripHeight(p) } : {}), ...(foodOf(p)?.tilt && at !== 'both' ? { tilt: foodOf(p).tilt } : {}) }); };
  /** 손에서 놓인 물건을 그 자리에 정확히 앉힌다(뜨거나 파묻히지 않게) */
  function settleAt(p, pos, yaw, t) {
    release(p, t);
    p.track.push({ t0: r3(t), t1: r3(t + 0.12), move: pos.map(r3) });
    p.pos = pos.map(r3); p.rotation = [0, r3(yaw), 0]; p.center = null;
  }
  /** 물건을 놓친 뒤의 움직임: 공은 구르고 나머지는 돌며 떨어져 눕는다 */
  function fly(p, v, t, seconds = 2.2) {
    const [w, h, d] = p.info.size;
    const physics = ROUND.has(p.asset) ? { v, radius: RADIUS[p.asset], friction: 2.6 } : { v, size: [Math.min(w, d), h], tumble: { turns: Math.round(clamp(Math.hypot(...v) * 0.35, 0, 2)), lay: h > Math.min(w, d) * 1.15 && !/banana/.test(p.asset) ? 90 : 0 }, restitution: 0.3, friction: 4 };
    p.track.push({ t0: r3(t), t1: r3(t + seconds), physics: { ...physics, v: v.map(r3) } });
    const rest = probe(t + seconds).props[p.id];
    p.pos = rest.p.map(r3); p.center = rest.center ? [r3(rest.center[0]), r3(rest.center[2])] : null; p.rotation = [0, 0, 0];
  }
  const lengthwise = (p, dir) => { const f = front(p), side = [f[1], -f[0]], [w, , d] = p.info.size; return (Math.abs(dir[0] * side[0] + dir[1] * side[1]) * w + Math.abs(dir[0] * f[0] + dir[1] * f[1]) * d) / 2; };

  /** 여닫기: 손잡이까지 손을 뻗고, 문이 움직이는 동안 손이 손잡이를 따라간다 */
  function swing(a, p, t, opening) {
    if (!p.info.openable) throw new Invalid('BAD_PARAM', 'prop', `${p.id} 는 열고 닫는 물건이 아닙니다`, `열 수 있는 것: ${[...props.values()].filter((x) => x.info.openable).map((x) => x.id).join(', ') || '(없음)'}`);
    if ((p.open ?? 0) === (opening ? 1 : 0)) return t;
    const o = p.info.openable, g = p.info.grip ?? [0, p.info.size[1] * 0.6, p.info.size[2] / 2], s = Math.sign(g[0] - o.pivot[0]) || 1;
    // 여닫이 문은 문이 쓸고 지나가지 않는 손잡이 바깥쪽에 선다
    const at = o.axis === 'y' ? flat(world(p, [g[0] + s * 0.22, 0, g[2] + 0.55 * a.size], 0)) : flat(world(p, [0, 0, p.info.size[2] / 2 + 0.42], 0));
    const spot = nearestOpen(zoneOf(a), blocksFor(a), at, bodyR(a) * 0.8), grip = world(p, g);
    t = stepTo(a, spot, flat(grip), t);
    const dur = 1.5, tc = t + 0.5, side = yawOf(sub(flat(grip), a.pos)) - a.yaw > 0 ? 'L' : 'R', hand = busy(a, side) ? (side === 'L' ? 'R' : 'L') : side;
    reachClip(a, t, dur, { prop: p.id, at: g, door: true }, { hand, contact: 0.33, hold: true, maxBend: 34 });
    crouchFor(a, grip[1] / a.size, t, dur);
    p.track.push({ t0: r3(tc), t1: r3(tc + 0.75), open: opening ? [0, 1] : [1, 0] });
    p.open = opening ? 1 : 0;
    gaze(a, { prop: p.id }, t - 0.2, t + 1.1, 0.5);
    shot(t - 0.4, 'follow', [a.id], { fill: 0.74 });
    mark(opening ? 'open' : 'close', tc, { actor: a.id, prop: p.id });
    return t + dur;
  }

  /** 앉은 자리에서 일어난다(앉기·눕기·기대기 공통) */
  function getUp(a, t) {
    const s = a.seat;
    if (!s) return t;
    a.seat = null;
    s.clip.t1 = r3(t);
    if (s.kind === 'lie') {
      clip(a, 'rouse', t, t + 1.5, { h: s.h, to: s.exit.map(r3), face: r3(s.exitYaw), ease: 'smooth' });
      a.pos = s.exit; a.yaw = s.exitYaw;
      return t + 1.6;
    }
    if (s.kind === 'lean') return t + 0.35;
    if (s.clip.action === 'fall') { clip(a, 'getup', t, t + 2.1, {}); return t + 2.2; } // 뒤로 넘어진 자리에서: 무릎을 당겨 앉고 → 발을 딛고 → 일어선다
    if (s.pulled) { // 식탁에서 의자를 뒤로 물린 뒤 일어난다
      const p = props.get(s.prop), f = dirOf(a.yaw), step = f.map((v) => -v * (s.pulled - 0.1)), to = add(a.pos, step), seat = [r3(p.pos[0] + step[0]), p.pos[1], r3(p.pos[2] + step[1])];
      clip(a, null, t, t + 0.5, { to: to.map(r3), face: r3(a.yaw), ease: 'linear' });
      p.track.push({ t0: r3(t), t1: r3(t + 0.5), move: seat, ease: 'linear' });
      a.pos = to; p.pos = seat; t += 0.55; s.clip.t1 = r3(t);
    }
    clip(a, 'standup', t, t + (s.dur ?? 1.6), { seat: s.h, back: s.back, ...s.short });
    return t + (s.dur ?? 1.6) + 0.1;
  }

  /** 안대를 쓰고 벗는다. target 이 있으면 상대의 눈에 씌우거나 벗겨 준다 */
  function mask(s, a, t, on) {
    const p = propOf(s.prop), b = s.target ? actorOf(s.target, 'target') : a;
    if (p.info.wear !== 'eyes') throw new Invalid('BAD_PARAM', 'prop', `${p.id} 는 눈에 쓰는 물건이 아닙니다`, 'blindfold');
    if (!b.human) throw new Invalid('NOT_FOR_CHARACTER', 'target', `${b.id} 의 얼굴에는 안대가 맞지 않습니다`, '사람 캐릭터');
    const now = [...props.values()].find((x) => x.holder?.actor === b.id && ['eyes', 'forehead'].includes(x.holder.at));
    if (on) { held(a, p); if (now) throw new Invalid('BAD_PARAM', 'prop', `${b.id} 는 이미 안대를 쓰고 있습니다`, '먼저 벗습니다'); }
    else if (now !== p) throw new Invalid('PROP_NOT_HELD', 'prop', `${b.id} 는 ${p.id} 를 쓰고 있지 않습니다`, '쓴 뒤에 벗습니다');
    const dur = 1.35, tc = () => t + dur * 0.5;
    if (b === a) clip(a, 'mask', t, t + dur, { over: true });
    else {
      t = meet(a, b, within(a, b, 0.78), t);
      for (const hand of ['L', 'R']) reachClip(a, t, dur, { actor: b.id, at: `temple_${hand === 'L' ? 'R' : 'L'}` }, { hand, contact: 0.5, maxBend: 22 });
      gaze(a, { actor: b.id }, t - 0.3, t + dur, 0.3);
    }
    const side = busy(a, 'R') && !(on && p.holder.at === 'hand_R') ? 'L' : 'R', fold = p.info.hidden, open = p.info.nodes.filter((n) => !fold.includes(n));
    release(p, tc()); hold(p, on ? b : a, on ? 'eyes' : `hand_${side}`, tc(), 0.2);
    p.track.push({ t: r3(tc()), ...(on ? { show: fold, hide: open } : { show: open, hide: fold }) });
    shot(t - 0.2, 'upper_body', [...new Set([a.id, b.id])], { fill: 0.84 });
    mark(on ? 'wear' : 'doff', tc(), { actor: a.id, prop: p.id, ...(b === a ? {} : { to: b.id }) });
    return t + dur + 0.1;
  }

  const recipe = {
    reach(s, a, t) {
      const p = propOf(s.prop), point = at2(p), y = p.pos[1], duration = clamp(s.duration ?? 1.05, 0.5, 2);
      if (p.holder) throw new Invalid('PROP_HELD', 'prop', '놓여 있는 물건을 향해 손을 뻗습니다', '물건을 먼저 놓습니다');
      if (handy(a, point, y)) t = turnTo(a, point, t); else if (!seatedReach(a, point)) t = stepTo(a, near(a, p, point), point, getUp(a, t));
      const g = p.info.grip ?? [0, p.info.size[1] / 2, 0], side = busy(a, 'R') ? 'L' : 'R';
      // 처음 물건이 있던 점을 향한다. 상대가 물건을 바꿔도 손은 목표 지점에 머무른다.
      reachClip(a, t, duration, { point: [point[0], y + g[1], point[1]] }, { hand: side, contact: 0.65, maxBend: a.seat ? 46 : 60 });
      shot(t, 'upper_body', [a.id], { fill: 0.82 });
      mark('reach', t + duration * 0.65, { actor: a.id, prop: p.id });
      return t + duration + 0.1;
    },
    peek(s, a, t) {
      const p = propOf(s.prop);
      if (p.info.wear !== 'eyes' || p.holder?.actor !== a.id || p.holder.at !== 'eyes') throw new Invalid('PROP_NOT_HELD', 'prop', '눈에 쓰고 있는 안대만 올릴 수 있습니다', '먼저 안대를 씁니다');
      const duration = 1.0, tc = t + 0.5;
      clip(a, 'mask', t, t + duration, { over: true });
      release(p, tc); hold(p, a, 'forehead', tc, 0.3);
      shot(t, 'upper_body', [a.id], { fill: 0.88 });
      mark('peek', tc, { actor: a.id, prop: p.id });
      return t + duration + 0.1;
    },
    pick(s, a, t) {
      const p = propOf(s.prop);
      if (p.holder) throw new Invalid('PROP_HELD', 'prop', `${p.id} 는 ${p.holder.actor} 가 갖고 있습니다`, 'take 를 사용');
      if (!p.info.movable) throw new Invalid('BAD_PARAM', 'prop', `${p.id} 는 들 수 없는 물건입니다`, '작은 소품을 고르거나 shove 로 밉니다');
      const point = at2(p), y = p.pos[1];
      if (handy(a, point, y)) t = turnTo(a, point, t); else if (!seatedReach(a, point)) t = stepTo(a, near(a, p, point), point, getUp(a, t));
      const one = small(p), side = yawOf(sub(point, a.pos)) - a.yaw > 2 || busy(a, 'R') ? 'L' : 'R';
      const dur = y < 0.4 ? 1.5 : 1.15, tc = t + dur * 0.5;
      reachClip(a, t, dur, one ? { prop: p.id } : { prop: p.id, ...both(p) }, { hand: one ? side : 'both', contact: 0.5, maxBend: a.seat ? 46 : 60 });
      if (!a.seat) crouchFor(a, y + 0.15 + 0.3 * (2 / Math.max(1, 2 * a.size) - 1), t, dur + 0.35);
      gaze(a, { prop: p.id }, t - 0.4, tc + 0.2, 0.5);
      grab(p, a, one ? `hand_${side}` : 'both', tc);
      shot(t - 0.4, 'follow', [a.id], { fill: 0.76 });
      mark('pickup', tc, { actor: a.id, prop: p.id });
      return t + dur + 0.1;
    },
    place(s, a, t) {
      const p = propOf(s.prop), on = s.on ? propOf(s.on, 'on') : null;
      held(a, p);
      let point;
      if (on) {
        const off = s.at_on ?? [0, 0], top = Math.max(...(on.info.collision ?? [[[0, 0, 0], [0, on.info.size[1], 0]]]).map((b) => b[1][1]));
        const y = /table|desk|counter/.test(on.asset) ? on.info.size[1] : seatsOf(on) ? on.info.use[1] : top, [w, , d] = on.info.size;
        // 가운데에 손이 닿지 않으면 닿는 쪽으로 옮겨 놓는다
        const tries = s.at_on ? [off] : [0, 0.17, 0.3].flatMap((k) => [[0, k], [k, 0], [-k, 0], [0, -k]]).map(([x, z]) => [x * w, z * d]);
        point = tries.map((q) => world(on, [q[0], y, q[1]])).sort((p1, p2) => len(sub(flat(p1), a.pos)) - len(sub(flat(p2), a.pos))).find((q) => seatedReach(a, flat(q)) || spotBy(a, flat(q), { min: 0.4 })) ?? world(on, [off[0], y, off[1]]);
      } else { const to = inArea(s.to ?? add(a.pos, dirOf(a.yaw), 0.6), 'to'); point = [to[0], 0, to[1]]; }
      const spot = flat(point);
      if (handy(a, spot, point[1])) t = turnTo(a, spot, t); else if (!seatedReach(a, spot)) t = stepTo(a, near(a, p, spot), spot, getUp(a, t));
      const at = p.holder.at, dur = 1.2, tc = t + dur * 0.55, g = p.info.grip ?? [0, 0, 0];
      const target = at === 'both' ? { point, ...both(p) } : { point: [point[0], point[1] + g[1], point[2]] };
      reachClip(a, t, dur, target, { hand: at === 'both' ? 'both' : at.slice(-1), contact: 0.55, maxBend: 60 });
      if (!a.seat) crouchFor(a, point[1] + 0.15, t, dur + 0.35);
      settleAt(p, point, a.yaw, tc);
      shot(t - 0.3, 'follow', [a.id], { fill: 0.76 });
      mark('place', tc, { actor: a.id, prop: p.id, ...(on ? { on: on.id } : {}) });
      return t + dur + 0.1;
    },
    toss(s, a, t) {
      const b = actorOf(s.target, 'target'), p = propOf(s.prop);
      held(a, p);
      const d = len(sub(b.pos, a.pos)), ground = !b.human && a.human ? 0 : 1;
      if (d < 1.4) { const q = clampArea(add(b.pos, unit(sub(a.pos, b.pos)), 1.8)); t = move(a, q, getUp(a, t), 'walk'); }
      if (!a.seat) face(a, yawOf(sub(b.pos, a.pos)), t);
      if (!b.seat) face(b, yawOf(sub(a.pos, b.pos)), t);
      const start = t + 0.45, dur = 1.3, tr = start + dur * 0.62, flight = clamp(0.38 + 0.13 * len(sub(b.pos, a.pos)), 0.5, 1.1), tc = tr + flight;
      if (p.holder.at !== 'hand_R') { release(p, t + 0.1); grab(p, a, 'hand_R', t + 0.1, 0.2); }
      clip(a, 'throw', start, start + dur, { release: 0.62, ...(a.seat ? { over: true } : {}) });
      release(p, tr);
      const u = unit(sub(a.pos, b.pos)), reach = b.human ? 0.5 * b.size : 0.55, y = b.human ? 1.0 * b.size : 0.3, r = p.info.size[1] / 2;
      const point = [r3(b.pos[0] + u[0] * reach), r3(y), r3(b.pos[1] + u[1] * reach)];
      p.track.push({ t0: r3(tr), t1: r3(tc), move: [point[0], r3(point[1] - r * ground), point[2]], arc: s.arc ?? r3(0.22 + 0.1 * d), ease: 'linear', ...(ROUND.has(p.asset) ? { roll: 540 } : {}) });
      if (b.human) reachClip(b, tc - 0.55, 1.2, { point, width: r3(p.info.size[0] + (ROUND.has(p.asset) ? 0.26 : 0.04)), height: 0 }, { hand: 'both', contact: 0.46, hold: true, maxBend: 20 });
      else clip(b, 'grab', tc - 0.5, tc + 0.6);
      p.pos = point; p.center = null;
      grab(p, b, b.human ? 'both' : 'mouth', tc, 0.22);
      gaze(a, { actor: b.id }, t, tc + 0.6, 0.4); gaze(b, { actor: a.id }, t, tr, 0.4); gaze(b, { prop: p.id }, tr, tc + 0.5);
      express(b, 'surprise', tr + 0.1); express(b, 'happy', tc + 0.15); express(a, 'playful', start);
      shot(t, 'two_shot', [a.id, b.id], { azimuth: sideAz(a.pos, b.pos), fill: 0.86 });
      mark('catch', tc, { from: a.id, to: b.id, prop: p.id });
      return tc + 0.8;
    },
    knock(s, a, t) {
      const p = propOf(s.prop), point = at2(p), y = p.pos[1] + p.info.size[1] * 0.6;
      if (p.holder) throw new Invalid('PROP_HELD', 'prop', `${p.id} 는 ${p.holder.actor} 가 갖고 있습니다`, 'drop 을 사용');
      t = stepTo(a, near(a, p, point), point, getUp(a, t));
      const side = busy(a, 'R') ? 'L' : 'R', dur = 0.9, tc = t + 0.4, away = unit(sub(point, a.pos)), across = side === 'R' ? [away[1], -away[0]] : [-away[1], away[0]];
      reachClip(a, t, dur, { point: [point[0] - across[0] * -0.02, y, point[1]] }, { hand: side, contact: 0.44, maxBend: 40 });
      // 받침 위에 그대로 얹히면 더 세게, 그래도 안 되면 다른 쪽으로 쳐서 바닥까지 떨어뜨린다
      const was = { pos: p.pos, center: p.center, rotation: p.rotation }, ways = [across.map((v) => -v), away, across];
      hits: for (const [k, up] of [[1.3, 1.5], [1.9, 1.5], [2.6, 1.5], [2.4, 3], [3.2, 3.2]]) for (const dir of ways) {
        fly(p, [dir[0] * k + away[0] * 0.5, up, dir[1] * k + away[1] * 0.5], tc);
        if (p.pos[1] < Math.max(0.12, was.pos[1] - 0.3) || (dir === across && k === 3.2)) break hits;
        p.track.pop(); Object.assign(p, was);
      }
      const down = tc + Math.sqrt((2 * (y + 0.12)) / 9.81) + 0.15;
      fx(down, foodOf(p) ? foodOf(p).crumb ?? 'crumb' : 'dust', { prop: p.id }, { floor: true, n: 8 });
      express(a, 'surprise', tc + 0.15); gaze(a, { prop: p.id }, tc, tc + 1.6);
      shot(t - 0.3, 'follow', [a.id, p.id], { fill: 0.78 });
      mark('knock', tc, { actor: a.id, prop: p.id });
      return tc + 1.5;
    },
    eat(s, a, t) {
      const p = propOf(s.prop), how = foodOf(p);
      held(a, p);
      if (!how) throw new Invalid('BAD_PARAM', 'prop', `${p.id} 는 먹는 물건이 아닙니다`, `먹을 수 있는 것: ${Object.keys(FOOD).join(', ')}`);
      const over = { over: true };
      if (spec.world?.acting === 'full' && p.holder.at === 'both' && how.tilt && !how.tilt[0]) p.holder.ev.tilt = how.tilt; // 두 손으로 들 때도 먹을 쪽이 입을 향한다
      if (!a.human) { // 네발: 입에 문 채 갉아 먹는다
        clip(a, 'eat', t, t + 2);
        for (const [i, off] of how.bowl ? [] : how.spots.slice(0, 4).entries()) p.track.push({ t0: r3(t + 0.35 + i * 0.4), t1: r3(t + 0.45 + i * 0.4), bite: [...how.from.map((v, k) => r3(v + off[k])), how.r * 1.1] });
        for (let i = 0; i < 4; i++) fx(t + 0.4 + i * 0.4, 'crumb', { actor: a.id, at: 'mouth' }, { n: 5 });
        p.track.push({ t: r3(t + 1.85), visible: false }); release(p, t + 1.85); p.gone = true;
        express(a, 'satisfied', t + 0.3); shot(t, 'two_shot', [a.id], { fill: 0.9 }); mark('eaten', t + 1.85, { actor: a.id, prop: p.id });
        return t + 2.1;
      }
      const two = p.holder.at === 'both' || how.bowl, side = p.holder.at.slice(-1), brisk = ctx.film && s.bites === undefined && !how.bowl, bites = how.bowl ? 3 : clamp(Math.round(s.bites ?? (brisk ? 2 : 4)), 1, 5), pace = brisk ? 1.15 : 1.3; // 자동 연출은 두 입 먹고 나머지를 한입에
      const left = how.bowl ? null : how.spots.slice(p.bites ?? 0, (p.bites ?? 0) + bites);
      shot(t - 0.1, 'upper_body', [a.id], { fill: 0.86, azimuth: a.seat ? undefined : clamp(a.yaw * 0.3, -40, 40) });
      if (!a.seat && Math.abs(((a.yaw + 540) % 360) - 180) > 50) { face(a, Math.sign(((a.yaw + 540) % 360) - 180) * 28, t); t += 0.35; } // 얼굴이 보이게
      for (let i = 0; i < (left?.length ?? bites); i++) {
        const t0 = t + i * pace, tb = t0 + 0.46, off = left?.[i] ?? [0, 0, 0], use = how.from.map((v, k) => r3(v + off[k] * 0.75));
        clip(a, 'bite', t0, t0 + pace, { ...over, use, both: two, side, bowl: Boolean(how.bowl) });
        express(a, 'happy', t0 + 0.12); express(a, 'satisfied', tb + 0.12);
        if (left) p.track.push({ t0: r3(tb), t1: r3(tb + 0.08), bite: [...how.from.map((v, k) => r3(v + off[k])), how.r] });
        if (how.crumb) fx(tb, how.crumb, { actor: a.id, at: 'mouth' }, { n: 7 });
        raise(a, 'food', tb, how.bowl ? 0.16 : 0.24);
        mark('bite', tb, { actor: a.id, prop: p.id });
      }
      p.bites = (p.bites ?? 0) + (left?.length ?? 0);
      const end = t + (left?.length ?? bites) * pace;
      if (left && (brisk || s.finish === true || p.bites >= how.spots.length - (s.bites ? 0 : 1)) && s.finish !== false) { // 남은 것은 한입에
        clip(a, 'bite', end, end + 1.1, { ...over, use: how.from.map((v, k) => r3(v + how.spots.at(-1)[k])), both: two, side });
        p.track.push({ t0: r3(end + 0.3), t1: r3(end + 0.52), squash: { node: '*', range: [1, 0.35] } }, { t: r3(end + 0.54), visible: false });
        release(p, end + 0.54); p.gone = true; express(a, 'satisfied', end + 0.6); mark('eaten', end + 0.54, { actor: a.id, prop: p.id });
        return end + 1.5;
      }
      return end;
    },
    drink(s, a, t) {
      const p = propOf(s.prop);
      held(a, p);
      if (!p.holder.at.startsWith('hand')) throw new Invalid('BAD_PARAM', 'prop', `${p.id} 는 한 손으로 드는 물건이 아닙니다`, 'cup');
      const at = p.holder.at, dur = 2.2;
      clip(a, 'sip', t, t + dur, { over: true, side: at.slice(-1), use: [0, p.info.size[1], r3(p.info.bounds[0][2] + 0.01)], ...(spec.world?.acting === 'full' && a.human && !(spec.world.look === 'studio' && p.info.slot) ? { wrap: true } : {}) });
      for (const [when, tilt] of [[t + 0.55, [-34, 0, 0]], [t + 1.6, [0, 0, 0]]]) { release(p, when); hold(p, a, at, when, 0.35); p.holder.ev.tilt = tilt; }
      express(a, s.fail ? 'flustered' : 'satisfied', t + dur - 0.3); shot(t, 'upper_body', [a.id], { fill: 0.86 }); mark(s.fail ? 'drink_attempt' : 'drink', t + 0.7, { actor: a.id, prop: p.id });
      if (s.fail) return t + dur + 0.1; // 실패한 시늉은 내용물을 줄이지 않는다
      if (p.info.fill !== undefined) { // 마신 만큼 컵의 음료가 줄어든다
        const now = p.level ?? p.info.fill; if (now < 0.03) throw new Invalid('EMPTY', 'prop', `${p.id} 이 비어 있어 마실 수 없습니다`, '먼저 pour 로 따릅니다');
        p.level = clamp(s.level ?? 0, 0, now); p.track.push({ t0: r3(t + 0.75), t1: r3(t + 1.6), level: [now, p.level] });
      }
      return t + dur + 0.1;
    },
    /** 따르기: 병을 컵 위로 가져가 기울인다. 줄기가 나오는 동안 병은 줄고 컵은 찬다 */
    pour(s, a, t) {
      const p = propOf(s.prop), c = propOf(s.into, 'into');
      held(a, p);
      if (!p.info.pours || !p.holder.at.startsWith('hand')) throw new Invalid('BAD_PARAM', 'prop', `${p.id} 로는 따를 수 없습니다`, 'bottle_drink 를 한 손에 들고');
      if (c.info.fill === undefined || c === p) throw new Invalid('BAD_PARAM', 'into', `${c.id} 에는 음료가 차는 모습을 보여 줄 수 없습니다`, 'cup_clear');
      if (c.holder) throw new Invalid('PROP_HELD', 'into', `${c.id} 는 ${c.holder.actor} 가 들고 있습니다`, '컵을 내려놓은 뒤 따릅니다');
      const full = p.level ?? p.info.fill; if (full < 0.03) throw new Invalid('EMPTY', 'prop', `${p.id} 이 비어 있어 따를 수 없습니다`, '빈 병으로는 따르지 않습니다');
      const top = world(c, [0, c.info.size[1], 0]), spot = flat(top), at = p.holder.at, side = at.slice(-1);
      if (handy(a, spot, c.pos[1])) t = turnTo(a, spot, t); else if (!seatedReach(a, spot)) t = stepTo(a, near(a, c, spot), spot, getUp(a, t));
      const dur = 2.5, lean = 112, long = p.info.size[1] - (p.info.grip?.[1] ?? 0), f = dirOf(a.yaw), up = 0.05 - Math.cos(lean / R2D) * long, back = Math.sin(lean / R2D) * long, from = t + 0.75, to = t + dur - 0.65;
      reachClip(a, t, dur, { point: [r3(spot[0] - f[0] * back), r3(top[1] + up), r3(spot[1] - f[1] * back)] }, { hand: side, contact: 0.24, hold: true, maxBend: 36, ...(a.seat ? { over: true } : {}) });
      for (const [when, tilt] of [[t + 0.45, [lean, 0, 0]], [to + 0.1, [0, 0, 0]]]) { release(p, when); hold(p, a, at, when, 0.32); p.holder.ev.tilt = tilt; }
      const was = c.level ?? 0; c.level = clamp(s.level ?? 0.9, was, 1); p.level = clamp(s.left ?? 0, 0, full);
      p.track.push({ t0: r3(from), t1: r3(to), level: [full, p.level] }); c.track.push({ t0: r3(from + 0.12), t1: r3(to + 0.1), level: [was, c.level] });
      const paint = p.paint ? Object.values(p.paint)[0] : null;
      effects.push({ t: r3(from), kind: 'pour', prop: p.id, to: c.id, duration: r3(to - from + 0.1), color: { '#4a2413': 'cola', '#fbf6ea': 'milk', '#bfe4fa': 'water' }[paint] ?? 'juice' });
      gaze(a, { prop: c.id }, t, t + dur, 0.4); shot(t - 0.2, 'follow', [a.id], { fill: 0.8 });
      mark('pour', from, { actor: a.id, prop: p.id, into: c.id, until: r3(to) });
      return t + dur + 0.1;
    },
    /** 자리 바꾸기: 두 손이 하나씩 잡고, 하나는 앞으로 하나는 뒤로 비켜 가며 서로의 자리로 옮긴다 */
    swap(s, a, t) {
      const x = propOf(s.prop), y = propOf(s.other, 'other');
      if (x === y) throw new Invalid('BAD_PARAM', 'other', '서로 다른 물건 두 개가 필요합니다', '');
      for (const p of [x, y]) { if (p.holder) throw new Invalid('PROP_HELD', 'prop', `${p.id} 는 ${p.holder.actor} 가 들고 있습니다`, '내려놓은 뒤 바꿉니다'); if (!p.info.movable) throw new Invalid('BAD_PARAM', 'prop', `${p.id} 는 옮길 수 없는 물건입니다`, '작은 소품'); }
      const A = [...x.pos], B = [...y.pos], mid = [(A[0] + B[0]) / 2, (A[2] + B[2]) / 2], apart = len([A[0] - B[0], A[2] - B[2]]);
      if (apart > 1.1) throw new Invalid('PATH_BLOCKED', 'other', `${x.id} 와 ${y.id} 가 너무 멀리 떨어져 있습니다`, '한 탁자에 나란히 둡니다');
      if (!(seatedReach(a, mid) || (len(sub(mid, a.pos)) < 0.92 && len(sub(mid, a.pos)) > 0.45))) t = stepTo(a, near(a, null, mid), mid, getUp(a, t));
      else if (!a.seat) t = turnTo(a, mid, t);
      const f = dirOf(a.yaw), right = [-f[1], f[0]], lean = (p) => (p[0] - mid[0]) * right[0] + (p[2] - mid[1]) * right[1], [r, l] = lean(A) >= lean(B) ? [x, y] : [y, x];
      const dur = 1.9, t0 = t + 0.5, t1 = t + 0.95, t2 = t + 1.4, gap = Math.max(...[x, y].map((p) => Math.min(p.info.size[0], p.info.size[2]))) * 0.55 + 0.03;
      for (const [p, hand] of [[r, 'R'], [l, 'L']]) reachClip(a, t, dur, { prop: p.id }, { hand, contact: 0.26, hold: true, maxBend: 48, ...(a.seat ? { over: true } : {}) });
      for (const [p, end, k] of [[r, r === x ? B : A, 1], [l, l === x ? B : A, -1]]) {
        p.track.push({ t0: r3(t0), t1: r3(t1), move: [r3(mid[0] + f[0] * gap * k), r3((p.pos[1] + end[1]) / 2), r3(mid[1] + f[1] * gap * k)], ease: 'linear' }, { t0: r3(t1), t1: r3(t2), move: [r3(end[0]), r3(p.pos[1]), r3(end[2])], ease: 'linear' });
        p.pos = [end[0], p.pos[1], end[2]].map(r3); p.center = null;
      }
      gaze(a, { point: [mid[0], A[1], mid[1]] }, t - 0.2, t + dur, 0.4); shot(t - 0.2, 'follow', [a.id], { fill: 0.8 });
      mark('swap', t0, { actor: a.id, prop: x.id, other: y.id, until: r3(t2) });
      return t + dur + 0.1;
    },
    wear(s, a, t) { return mask(s, a, t, true); },
    doff(s, a, t) { return mask(s, a, t, false); },
    sit(s, a, t) {
      const p = propOf(s.on, 'on'), kind = seatsOf(p);
      if (!kind) throw new Invalid('BAD_PARAM', 'on', `${p.id} 에는 앉을 수 없습니다`, `앉을 수 있는 가구: ${Object.keys(SEATS).join(', ')}`);
      t = getUp(a, t);
      const taken = [...actors.values()].filter((o) => o.seat?.prop === p.id).map((o) => o.seat.index), index = s.seat ?? kind.x.findIndex((_, i) => !taken.includes(i));
      if (index < 0 || taken.includes(index) || kind.x[index] === undefined) throw new Invalid('SEAT_TAKEN', 'on', `${p.id} 에 빈자리가 없습니다`, '다른 가구에 앉습니다');
      const f = kind.side ? [front(p)[1], -front(p)[0]] : front(p), h = p.info.use[1], deep = kind.side ? p.info.size[0] / 2 - 0.2 : p.info.use[2], edge = kind.side ? 0.2 : r3(p.info.bounds[1][2] - deep), back = r3(Math.max(clamp(0.34 * a.size, 0.2, 0.36), a.fit ? edge + 0.16 * a.size : 0)), short = a.fit ? { edge } : {}; // edge: 엉덩이에서 좌면 앞끝까지(다리가 짧으면 뻗고 앉는다)
      const base = () => add([p.pos[0], p.pos[2]], kind.side ? [0, 0] : [f[1], -f[0]], kind.side ? 0 : kind.x[index]);
      const others = () => blocksFor(a).filter((b) => b.id !== p.id), R = 0.2 * a.size;
      let spot = add(base(), f, deep + back), pulled = 0;
      // 가구 앞은 이동 영역 밖일 수 있다: 앉을 자리 둘레까지 넓혀서 길을 찾는다
      const roomy = (q) => { const z = zoneOf(a); return { ...z, areas: [...z.areas, { rect: [q[0] - 0.9, q[0] + 0.9, q[1] - 0.9, q[1] + 0.9] }] }; };
      if (p.info.movable && !isOpen(roomy(spot), others(), spot, R)) { // 식탁에 밀어 넣은 의자는 빼고 앉는다
        const room = [0.2, 0.3, 0.4, 0.5, 0.6].find((k) => isOpen(roomy(add(spot, f, -k)), others(), add(spot, f, -k), R)) ?? 0.5;
        p.pos = [r3(p.pos[0] - f[0] * room), p.pos[1], r3(p.pos[2] - f[1] * room)];
        spot = add(spot, f, -room); pulled = room;
      }
      // 앞이나 옆에서 다가가 좌면 앞에 선다
      const zone = roomy(spot), side = [f[1], -f[0]], ways = [add(spot, f, 0.4), ...[0.45, 0.6, 0.75].flatMap((k) => [add(spot, side, k), add(spot, side, -k)])].filter((q) => isOpen(zone, others(), q, bodyR(a) * 0.75));
      const way = ways.sort((x, y) => len(sub(x, a.pos)) - len(sub(y, a.pos))).find((q) => canReach(a, q, zone));
      if (!way && len(sub(spot, a.pos)) > 0.3) throw new Invalid('PATH_BLOCKED', 'on', `${a.id} 가 ${p.id} 까지 갈 길이 없습니다`, '다른 자리를 고르거나 의자를 pull 로 뺍니다');
      if (way && len(sub(way, a.pos)) > 0.25 && len(sub(spot, a.pos)) > 0.3) t = go(a, way, t, { zone }) - 0.4;
      if (pulled) { // 의자 옆에 와서 등받이를 잡아 뺀다
        face(a, yawOf(sub([p.pos[0], p.pos[2]], a.pos)), t); t += 0.25;
        const busy = ['R', 'L'].filter((h) => [...props.values()].some((q) => q.holder?.actor === a.id && (q.holder.at === `hand_${h}` || q.holder.at === 'both'))), back = flat(world(p, [0, 1, r3(p.info.bounds[0][2] + 0.04)])), d = sub([p.pos[0], p.pos[2]], a.pos), e = sub(back, a.pos), near = d[1] * e[0] - d[0] * e[1] > 0 ? 'L' : 'R', // 등받이가 있는 쪽 손
          free = spec.world?.acting !== 'full' ? 'R' : !busy.includes(near) ? near : near === 'R' ? 'L' : 'R'; // 물건을 든 손으로는 끌지 않는다
        if (busy.length < 2 || spec.world?.acting !== 'full') reachClip(a, t, 0.95, { prop: p.id, at: [0, r3(p.info.size[1] * 0.9), r3(p.info.bounds[0][2] + 0.04)] }, { hand: free, contact: 0.32, hold: true, maxBend: 30 });
        p.track.push({ t0: r3(t + 0.32), t1: r3(t + 0.8), move: p.pos });
        mark('chair', t + 0.32, { actor: a.id, prop: p.id });
        t += 0.95;
      }
      if (len(sub(spot, a.pos)) > 0.05) t = move(a, spot, t, 'walk', undefined, null, { via: [], direct: true }) - 0.1;
      face(a, yawOf(f), t); t += 0.35;
      clip(a, 'sit', t, 1e4, { seat: h, back, ...short });
      const dur = 1.9;
      a.seat = { kind: 'sit', prop: p.id, index, clip: a.clips.at(-1), h, back, short, dur };
      shot(t - 0.4, 'follow', [a.id], { fill: 0.72 });
      mark('sit', t + 0.9, { actor: a.id, on: p.id });
      if (pulled > 0.15) { // 앉은 채로 의자를 식탁 쪽으로 당긴다
        const step = f.map((v) => v * (pulled - 0.1)), t0 = t + dur - 0.1, t1 = t0 + 0.6, to = add(spot, step), seat = [r3(p.pos[0] + step[0]), p.pos[1], r3(p.pos[2] + step[1])];
        clip(a, null, t0, t1, { to: to.map(r3), face: r3(a.yaw), ease: 'linear' });
        p.track.push({ t0: r3(t0), t1: r3(t1), move: seat, ease: 'linear' });
        a.pos = to; p.pos = seat; a.seat.pulled = pulled;
        return t1 + 0.15;
      }
      return t + dur;
    },
    stand(s, a, t) { return getUp(a, t); },
    lie(s, a, t) {
      const p = propOf(s.on, 'on'), kind = BEDS[p.asset];
      if (!kind) throw new Invalid('BAD_PARAM', 'on', `${p.id} 에는 누울 수 없습니다`, `누울 수 있는 가구: ${Object.keys(BEDS).join(', ')}`);
      t = getUp(a, t);
      const f = front(p), side = [f[1], -f[0]], h = p.info.use[1], reach = 1.53 * a.size; // 뿌리에서 정수리까지(누운 자세)
      const long = kind.across ? side : f, half = (kind.across ? p.info.size[0] : p.info.size[2]) / 2, center = kind.across ? add([p.pos[0], p.pos[2]], f, 0.12) : [p.pos[0], p.pos[2]];
      const spot = add(center, long, -half + 0.16 + reach), exits = kind.across ? [add(center, f, 0.45 + bodyR(a))] : [1, -1].map((k) => add(add(center, side, k * (p.info.size[0] / 2 + bodyR(a) + 0.06)), f, 0.35));
      const exit = exits.map((q) => nearestOpen(zoneOf(a), blocksFor(a), q, bodyR(a) * 0.9)).sort((x, y) => len(sub(x, center)) - len(sub(y, center)) + 0.2 * (len(sub(x, a.pos)) - len(sub(y, a.pos))))[0];
      t = go(a, exit, t) - 0.1;
      const away = yawOf(sub(exit, center)), yaw = yawOf(long);
      face(a, away, t); t += 0.4;
      clip(a, 'lie', t, 1e4, { h, move: 1.7 });
      const down = a.clips.at(-1);
      clip(a, null, t + 0.35, t + 1.6, { to: spot.map(r3), face: r3(yaw) }); clip(a, null, t + 1.6, t + 2.0, { face: r3(yaw) });
      a.seat = { kind: 'lie', prop: p.id, clip: down, h, exit, exitYaw: away }; a.pos = spot; a.yaw = yaw;
      express(a, 'satisfied', t + 1.4);
      shot(t - 0.3, 'follow', [a.id], { fill: 0.7, elevation: 24 });
      mark('lie', t + 1.3, { actor: a.id, on: p.id });
      return t + 2.1;
    },
    lean(s, a, t) {
      const p = propOf(s.on, 'on'), f = front(p), at = add([p.pos[0], p.pos[2]], f, p.info.size[2] / 2 + 0.24 * a.size), spot = nearestOpen(zoneOf(a), blocksFor(a).filter((b) => b.id !== p.id), at, 0.2);
      t = move(a, add(spot, f, 0.02), getUp(a, t), 'walk') - 0.1;
      face(a, yawOf(f), t); t += 0.35;
      clip(a, 'lean', t, 1e4, {});
      a.seat = { kind: 'lean', prop: p.id, clip: a.clips.at(-1) };
      shot(t - 0.3, 'follow', [a.id], { fill: 0.72 }); mark('lean', t + 0.5, { actor: a.id, on: p.id });
      return t + (s.duration ?? 1.4);
    },
    open(s, a, t) { return swing(a, propOf(s.prop), getUp(a, t), true); },
    close(s, a, t) { return swing(a, propOf(s.prop), getUp(a, t), false); },
    shove(s, a, t) { return haul(s, a, getUp(a, t), 1); },
    pull(s, a, t) { return haul(s, a, getUp(a, t), -1); },
    carry(s, a, t) {
      const b = actorOf(s.target, 'target');
      if (b.human) throw new Invalid('BAD_PARAM', 'target', `${b.id} 는 안아 들 수 없습니다`, '구비를 target 으로');
      if (a.held) throw new Invalid('BAD_PARAM', 'target', `${a.id} 는 이미 ${a.held.id} 를 안고 있습니다`, '먼저 setdown');
      t = getUp(a, t);
      const spot = clampArea(add(b.pos, unit(sub(a.pos, b.pos)), 0.8));
      t = stepTo(a, spot, b.pos, t);
      face(b, a.yaw + 90, t - 0.3);
      reachClip(a, t, 1.0, { actor: b.id, at: 'body', width: 0.5 }, { hand: 'both', contact: 0.6, maxBend: 16 });
      crouchFor(a, 0.42, t, 1.35);
      const tc = t + 0.8; // 숙인 고개를 들기 시작할 때 함께 들어 올린다
      b.onto = a; a.held = b;
      b.ride.push({ t0: r3(tc), t1: 1e4, on: a.id, at: 'arms' });
      b.board = { ride: b.ride.at(-1), clip: { t1: 0 } };
      clip(b, 'cuddle', tc, 1e4); b.board.clip = b.clips.at(-1);
      clip(a, 'cradle', tc + 0.1, 1e4, { over: true }); a.cradle = a.clips.at(-1);
      express(b, 'happy', tc + 0.4); express(a, 'smile', tc + 0.3);
      gaze(a, { actor: b.id }, t - 0.2, tc - 0.2, 0.4); // 들어 올릴 때는 고개를 든다(귀가 얼굴에 겹치지 않게)
      shot(t - 0.3, 'two_shot', [a.id, b.id], { azimuth: sideAz(a.pos, b.pos), fill: 0.86 });
      mark('carry', tc, { from: a.id, to: b.id, until: r3(tc + 0.6) });
      return tc + 1.0;
    },
    setdown(s, a, t) {
      const b = a.held;
      if (!b) throw new Invalid('BAD_PARAM', 'do', `${a.id} 는 아무도 안고 있지 않습니다`, '먼저 carry');
      const to = clampArea(add(a.pos, dirOf(a.yaw), 0.75));
      a.cradle.t1 = r3(t + 0.25); a.held = a.cradle = null;
      crouchFor(a, 0.55, t, 1.3);
      clip(b, null, b.board.ride.t0 + 0.55, t + 0.1, { to: to.map(r3), face: r3(a.yaw + 90) });
      b.board.ride.t1 = b.board.clip.t1 = r3(t + 0.1);
      b.onto = b.board = null; b.pos = to; b.yaw = a.yaw + 90;
      face(b, 20, t + 0.9);
      shot(t - 0.2, 'two_shot', [a.id, b.id], { azimuth: sideAz(a.pos, to), fill: 0.84 }); mark('setdown', t + 0.6, { actor: a.id, target: b.id });
      return t + 1.3;
    },
    slip(s, a, t) {
      const p = s.prop ? propOf(s.prop) : null, wet = p?.asset === 'puddle', muddy = wet && ctx.film && zoneOf(a).outdoor;
      t = getUp(a, t);
      if (p) {
        const goal = at2(p), dir = unit(sub(goal, a.pos)), spot = add(goal, dir, -0.12);
        shot(t, 'follow', [a.id], { fill: 0.76, elevation: 9 });
        express(a, 'happy', t);
        if (len(sub(spot, a.pos)) > 0.2) t = move(a, spot, t, 'run', 2.1 * a.pace, null, { through: p.id }) - 0.45;
      }
      const dir = dirOf(a.yaw), start = t;
      if (p && !wet && p.info.movable) { fly(p, [dir[0] * 1.9, 2.9, dir[1] * 1.9], t + 0.08, 2.4); mark('banana', t, { prop: p.id }); }
      if (wet) fx(t, 'splash', { prop: p.id }, { floor: true, power: 1.1 });
      express(a, 'surprise', t);
      clip(a, 'tumble', t, 1e4, {});
      const lay = a.clips.at(-1), slide = clampArea(add(a.pos, dir, 0.55)), hit = t + 0.62;
      clip(a, null, t, t + 0.75, { to: slide.map(r3), face: r3(a.yaw) });
      a.pos = slide;
      a.seat = { kind: 'fallen', clip: lay };
      fx(hit, 'dust', { actor: a.id, at: 'body' }, { floor: true, power: 1.2, n: 16 });
      if (wet) { fx(hit, 'splash', { actor: a.id, at: 'body' }, { floor: true, power: 0.9 }); raise(a, 'wet', hit, 0.8); if (muddy) raise(a, 'mud', hit, 0.85); } else raise(a, 'dirt', hit, zoneOf(a).outdoor ? 0.35 : 0.08);
      fx(hit + 0.12, 'star', { actor: a.id, at: 'head' }, { power: 1 }); fx(hit + 0.6, 'star', { actor: a.id, at: 'head' }, { power: 0.8, n: 5 });
      express(a, 'flustered', hit + 0.5);
      if (s.slow) time.push({ t0: r3(start + 0.1), t1: r3(start + 0.58), rate: 0.32 });
      shot(start - 0.05, 'follow', [a.id], { fill: 0.7, elevation: 7 });
      mark('slip', start, { actor: a.id, ...(p ? { prop: p.id } : {}) }); mark('fall', hit, { actor: a.id });
      return hit + 1.1;
    },
    enter(s, a, t) {
      const zone = zoneOf(a), g = zone.gates[s.gate];
      if (!g) throw new Invalid('BAD_PARAM', 'gate', `${zone.id} 에 없는 문: ${s.gate}`, `문: ${Object.keys(zone.gates).join(', ') || '(없음)'}`);
      const [bgId, other] = g.to, next = bg.zones.findIndex((z) => z.id === bgId);
      if (next < 0) throw new Invalid('BAD_PARAM', 'gate', `${bgId} 가 장면에 없습니다`, `"world": {"sets": ["${bgId}"]}`);
      const into = bg.zones[next], g2 = into.gates[other], door = props.get(g.prop), out = [g.pos[0], g.pos[2]];
      if (!door.open) t = swing(a, door, getUp(a, t), true);
      t = move(a, g.inside, t, 'walk') - 0.45;
      const past = add(out, unit(sub(out, g.inside)), 0.12);
      const tw = Math.round((move(a, past, t, 'walk', undefined, null, { direct: true }) - 0.45) * fps) / fps;
      door.track.push({ t0: r3(tw + 0.5), t1: r3(tw + 1.1), open: [1, 0] }); door.open = 0;
      const from = g2 ? [g2.pos[0], g2.pos[2]] : flat(into.slots[other] ?? [into.dx, 0, 0]), start = g2 ? add(from, unit(sub(from, g2.inside)), 0.12) : from;
      for (const x of [a, ...[...actors.values()].filter((o) => o.onto === a)]) { x.warps.push({ t: tw, by: sub(start, past).map(r3) }); x.pos = start; x.zone = next; }
      if (g2) { const d2 = props.get(g2.prop); d2.track.push({ t0: r3(tw - 0.2), t1: r3(tw), open: [0, 1] }, { t0: r3(tw + 1.9), t1: r3(tw + 2.5), open: [1, 0] }); d2.open = 0; face(a, yawOf(sub(g2.inside, start)), tw); }
      shot(t - 0.2, 'follow', [a.id], { fill: 0.72 });
      shot(tw + 0.3, 'follow', [a.id], { fill: 0.72, cut: true });
      mark('enter', tw, { actor: a.id, to: bgId });
      return g2 ? move(a, g2.inside, tw + 0.2, 'walk', undefined, null, { direct: true }) : tw + 0.4;
    },
    state(s, a, t) {
      if (s.condition !== undefined) {
        const list = [s.condition].flat(), no = list.find((n) => !CONDITIONS[n]);
        if (no !== undefined || !list.length) throw new Invalid('BAD_PARAM', 'condition', `없는 상태: ${no}`, `상태: ${Object.keys(CONDITIONS).join(', ')}`);
        s = { ...s, set: { ...conditionSet(list), ...s.set } };
      }
      const bad = Object.entries(s.set ?? {}).find(([k, v]) => !STATES[k] || !(v >= 0 && v <= 1));
      if (!s.set || bad) throw new Invalid('BAD_PARAM', 'set', bad ? `상태 ${bad[0]}: ${bad[1]} 은 쓸 수 없습니다` : 'set 이 필요합니다', `상태: ${Object.keys(STATES).join(', ')} (0~1)`);
      if (s.prop) propOf(s.prop).track.push({ t: r3(t), state: s.set, blend: s.blend ?? 0.6 });
      else { Object.assign(a.levels, s.set); soak(a, t, s.set, s.blend ?? 0.6); if (s.set.tired !== undefined) a.pace = a.fresh * (1 - 0.22 * s.set.tired); }
      return t + 0.1;
    },
    effect(s, a, t) {
      if (!EFFECTS[s.kind]) throw new Invalid('BAD_PARAM', 'kind', `없는 효과: ${s.kind}`, `효과: ${Object.keys(EFFECTS).join(', ')}`);
      fx(t, s.kind, s.prop ? { prop: propOf(s.prop).id } : { actor: a.id, at: /dust|splash|snow/.test(s.kind) ? 'body' : 'head' }, { ...(s.power ? { power: s.power } : {}), ...(/dust|splash|snow/.test(s.kind) ? { floor: true } : {}) });
      return t + 0.1;
    },
    slowmo(s, a, t) {
      const d = s.duration ?? 0.6, rate = s.rate ?? 0.35;
      if (!(d > 0 && d <= 3 && rate >= 0.2 && rate <= 0.9)) throw new Invalid('BAD_PARAM', 'rate', '슬로모션은 duration 3초 이하, rate 0.2~0.9', '"duration": 0.6, "rate": 0.35');
      time.push({ t0: r3(t), t1: r3(t + d), rate });
      return t;
    },
    freeze(s, a, t) {
      const d = s.duration ?? 0.7;
      if (!(d > 0 && d <= 2)) throw new Invalid('BAD_PARAM', 'duration', '정지는 2초 이하', '"duration": 0.7');
      time.push({ t: r3(t), hold: d });
      return t;
    },
  };
  /** 밀기(+1)와 당기기(-1): 물건을 몸 앞에 붙여 함께 움직인다 */
  function haul(s, a, t, sign) {
    const p = propOf(s.prop), to = inArea(s.to, 'to'), from = [p.pos[0], p.pos[2]], dir = unit(sub(to, from)), half = lengthwise(p, dir), gap = half + 0.44 * a.size;
    if (p.holder) throw new Invalid('PROP_HELD', 'prop', `${p.id} 는 ${p.holder.actor} 가 갖고 있습니다`, '바닥에 놓인 물건');
    if (p.info.size[1] < 0.35) throw new Invalid('BAD_PARAM', 'prop', `${p.id} 는 밀기에 너무 낮습니다`, '상자·의자·탁자처럼 큰 물건');
    const spot = add(from, dir, -sign * gap), end = add(to, dir, -sign * gap), others = blocksFor(a).filter((b) => b.id !== p.id);
    if (!isOpen(zoneOf(a), others, spot, 0.2) || !isOpen(zoneOf(a), others, end, 0.2)) throw new Invalid('PATH_BLOCKED', 'to', `${a.id} 가 ${p.id} 를 옮길 자리가 없습니다`, 'to 를 바꾸거나 반대 동작(shove ↔ pull)을 씁니다');
    t = go(a, spot, t) - 0.1;
    const yaw = yawOf(sub(from, a.pos));
    face(a, yaw, t); t += 0.45;
    const hands = clamp(p.info.size[1] * 0.82, 0.3, 1.05 * a.size), act = sign > 0 ? 'heave' : 'tug', walk = len(sub(to, from)) / 0.55 + 0.4, tc = t + 0.55;
    clip(a, act, t, tc + walk + 0.45, { over: true, height: r3(hands), gap: r3(gap - half), width: r3(Math.min(p.info.size[0], 0.6 * a.size)) });
    crouchFor(a, Math.min(1.2, hands + 0.35), t, 0.9);
    p.track.push({ t0: r3(tc), t1: 1e4, attach: { actor: a.id, at: 'front' }, rel: [0, p.pos[1], r3(gap)], spin: r3((p.rotation?.[1] ?? 0) - yaw), blend: 0.1 });
    p.holder = { actor: a.id, at: 'front', ev: p.track.at(-1) };
    const t1 = move(a, end, tc, 'walk', 0.55, null, { direct: true, extra: { face: r3(yaw) } });
    release(p, t1); p.pos = [r3(to[0]), p.pos[1], r3(to[1])];
    fx(tc + 0.2, 'dust', { prop: p.id }, { floor: true, n: 6, power: 0.6 });
    express(a, sign > 0 ? 'angry' : 'flustered', tc); a.yaw = yaw;
    shot(t - 0.3, 'follow', [a.id, p.id], { fill: 0.76 });
    mark(sign > 0 ? 'shove' : 'pull', tc, { actor: a.id, prop: p.id, until: r3(t1) });
    return t1 + 0.3;
  }
  return { recipe, getUp, fly };
}
export { SET_GAP };
