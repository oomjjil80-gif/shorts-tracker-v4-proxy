// 자동 촬영 감독(scene.world.film = 'cinematic'): CUT 안의 사건을 읽어 컷을 나누고(누가·무엇이 꼭 보여야 하는지),
// 후보 구도를 화면에 투영해 점수를 매겨 고른다. 장면별 좌표는 쓰지 않는다: 같은 규칙이 모든 이야기에 적용된다.
// 거리·시선 맞춤과 가림 상자 비우기는 기존 camera.mjs · shotplan.mjs 가 그대로 한다.
import { Vector3 } from 'three';
import { behindScenery, blocked, crosses, inFrame, project, snapshot } from './shotplan.mjs';

const D2R = Math.PI / 180, clamp = (x, a, b) => Math.min(b, Math.max(a, x)), wrap = (a) => ((a % 360) + 540) % 360 - 180, r3 = (x) => Math.round(x * 1000) / 1000;
export const isFilm = (world) => world?.film === 'cinematic' && world?.acting === 'full';

/** 점수 비중(합 1). 기본은 얼굴 30·행동 25·소품 15·구성 15·가림 10·연속성 5 이고 촬영 유형마다 조절한다 */
const W = (face, action, prop, comp, occl, cont) => ({ face, action, prop, comp, occl, cont });
export const SHOT_TYPES = {
  establish: { name: '전체 보여 주기', preset: 'follow', part: 'full', fill: [0.7, 0.78], el: [10, 17], head: 0.07, weights: W(0.2, 0.2, 0.15, 0.25, 0.15, 0.05) },
  two: { name: '두 사람', preset: 'follow', part: 'full', fill: [0.88, 0.94], el: [3, 9], head: 0.13, weights: W(0.3, 0.25, 0.15, 0.15, 0.1, 0.05) },
  medium: { name: '중간 크기', preset: 'follow', part: 'upper', fill: [0.7, 0.76], el: [4, 10], head: 0.2, weights: W(0.35, 0.2, 0.15, 0.15, 0.1, 0.05) },
  body: { name: '온몸 동작', preset: 'follow', part: 'full', fill: [0.8, 0.86], el: [6, 13], head: 0.12, weights: W(0.25, 0.3, 0.15, 0.15, 0.1, 0.05) },
  contact: { name: '닿는 순간', preset: 'follow', part: 'upper', fill: [0.86, 0.94], el: [4, 12], head: 0.17, weights: W(0.3, 0.4, 0.1, 0.05, 0.1, 0.05) },
  close: { name: '얼굴 크게', preset: 'face_closeup', part: 'head', fill: [0.6, 0.68], el: [1, 6], head: 0.34, weights: W(0.55, 0.05, 0.1, 0.15, 0.1, 0.05) },
  reaction: { name: '반응', preset: 'follow', part: 'upper', fill: [0.76, 0.84], el: [2, 8], head: 0.24, weights: W(0.5, 0.05, 0.1, 0.15, 0.15, 0.05) },
  shoulder: { name: '어깨 너머', preset: 'follow', part: 'upper', fill: [0.74, 0.8], el: [5, 10], head: 0.18, weights: W(0.45, 0.15, 0.05, 0.2, 0.1, 0.05) },
  track: { name: '따라 달리기', preset: 'follow', part: 'full', fill: [0.88, 0.9], el: [6, 13], head: 0.12, weights: W(0.25, 0.35, 0.05, 0.2, 0.1, 0.05) },
  reveal: { name: '드러내기', preset: 'follow', part: 'full', fill: [0.98, 0.84], el: [8, 14], head: 0.1, weights: W(0.3, 0.2, 0.2, 0.15, 0.1, 0.05) },
  result: { name: '결과 강조', preset: 'follow', part: 'full', fill: [0.84, 0.93], el: [4, 10], head: 0.13, weights: W(0.35, 0.15, 0.2, 0.15, 0.1, 0.05) },
};
const TOUCH = new Set(['pet', 'hug', 'push', 'handover', 'take', 'handshake', 'nuzzle', 'bump', 'tug', 'pickup', 'bite', 'catch', 'lend', 'kick', 'throw', 'highfive', 'wipe', 'helpup', 'pour', 'swap', 'wear', 'doff']);
const SOFT_ACT = new Set(['pet', 'hug', 'nuzzle', 'handshake', 'lend', 'comfort', 'helpup']);
const FACE_ACT = new Set(['celebrate', 'laugh', 'cry', 'sad', 'angry', 'surprise', 'afraid', 'shiver', 'bashful', 'moved', 'worry', 'think', 'ignore', 'apologize', 'yawn']);
const WORDS = new Set(['scold', 'argue', 'tease', 'talk', 'point', 'show', 'covet', 'scare']);

/** 한쪽만 보여 주면 무슨 일인지 알 수 없는 행동 */
const BOTH = new Set(['push', 'fight', 'highfive', 'handshake', 'give', 'throw', 'hug', 'tug', 'steal', 'bump', 'help']);

/**
 * CUT 하나 → 컷 목록. 사건(닿기·쫓기·넘어지기·표정)의 시각으로 나눈다. 컷마다 꼭 보여야 할 것을 적는다.
 * @param cut {t0,t1,act,beat,subjects(캐릭터),props(핵심 소품),first,last,tight}
 */
export function storyboard(cut, { events, cast, down = () => false, min = 1.15 }) {
  const { t0, t1, act } = cut, inside = events.filter((e) => e.t >= t0 - 0.02 && e.t < t1), people = cut.subjects, [lead, partner] = people, out = [], len = t1 - t0;
  const shot = (type, a, b, subjects, must = {}) => out.push({ type, t0: a, t1: b, subjects: [...new Set(subjects)], must: { faces: subjects, points: [], props: cut.props, ...must } });
  const pair = people.slice(0, 2), touch = inside.find((e) => TOUCH.has(e.type) && (e.from ?? e.actor) && !(e.type === 'pickup' && len < 2.4)), pursue = inside.find((e) => e.type === 'pursue'), fall = inside.find((e) => e.type === 'fall' || e.type === 'tumble');
  const all = cast.length <= 3 ? cast : [...new Set([...people, ...cast])].slice(0, 4);
  if (cut.together && people.length > 1) { // 두 사람이 동시에 다른 일을 한다: 한 화면에 함께 담는다
    const n = Math.max(1, Math.round(len / 2.6)); for (let i = 0; i < n; i++) shot('two', t0 + (len * i) / n, t0 + (len * (i + 1)) / n, people, { props: [] });
  } else if (pursue) { // 쫓기: 앞쪽에서 둘을 겹쳐 크게 → 쫓기는 얼굴 → 다시 둘
    const n = len > 5.2 ? 4 : len > 3.4 ? 3 : len > 2.4 ? 2 : 1, both = [pursue.from, pursue.to];
    for (let i = 0; i < n; i++) { const a = t0 + (len * i) / n, b = t0 + (len * (i + 1)) / n; if (i % 2) { const who = i % 4 === 1 ? pursue.to : pursue.from; shot('track', a, b, [who], { run: [who] }); } else shot('track', a, b, both, { faces: both, run: both }); }
  } else if (touch) {
    const a = touch.from ?? touch.actor, b = touch.to, both = [a, b].filter((x) => cast.includes(x)), at = touch.t, end = Math.min(t1, Math.max(touch.until ?? at, at + (SOFT_ACT.has(touch.type) ? 1.2 : 0.7)));
    const point = [{ hand: a, to: b ?? null, prop: touch.prop ?? null, t0: at - 0.1, t1: Math.min(end, (touch.until ?? at + 0.5) + 0.1) }], hold = both.length ? both : people;
    const start = at - t0 >= min + 0.35 ? at - 0.4 : t0;
    if (start > t0) shot(cut.first ? 'establish' : hold.length > 1 ? 'two' : 'body', t0, start, cut.first ? all : hold, { faces: hold, props: cut.props });
    const far = touch.type === 'throw' || touch.type === 'kick' || touch.type === 'bump', rest = t1 - end >= min && !(cut.last && t1 - end < 1.5) ? end : t1;
    shot(far ? 'body' : 'contact', start, rest, hold, { faces: hold, points: point, props: touch.prop ? [touch.prop] : cut.props });
    if (rest < t1) { const who = b && cast.includes(b) && !down(b, (rest + t1) / 2) ? b : a; if (cut.last || SOFT_ACT.has(touch.type)) shot(cut.last ? 'result' : 'two', rest, t1, cut.last ? all : hold, { faces: hold }); else if (b) shot('reaction', rest, t1, [who]); else shot('body', rest, t1, [who]); }
  } else if (fall) {
    const who = fall.actor, on = Math.min(t1, fall.t + 0.75), seen = cast.filter((x) => x !== who);
    if (t1 - on >= min && seen.length) { shot('body', t0, on, [who], { body: [who] }); shot('reaction', on, t1, seen.slice(0, 2)); } else shot('body', t0, t1, [who], { body: [who] });
  } else if (cut.first && len >= 2.3 && cast.length > 1) { // 첫 CUT: 어디에 누가 있는지 먼저
    const a = t0 + clamp(len * 0.36, 1.15, 1.7); shot('establish', t0, a, all, { faces: people }); shot(people.length > 1 ? 'two' : FACE_ACT.has(act) ? 'medium' : 'body', a, t1, people);
  } else if (WORDS.has(act) && partner) { // 말하고 겁주기: 어깨 너머 → 듣는 쪽
    if (len >= 2.5) { const say = inside.find((e) => e.type === 'speak' && e.actor === lead), a = say && say.t - t0 >= min && t1 - say.t >= min ? say.t : t0 + clamp(len * 0.42, min, 2.2); // 돌아본 뒤에 얼굴로 넘어간다
      shot('two', t0, a, pair); shot('shoulder', a, t1, [lead], { over: partner }); } else shot('two', t0, t1, pair);
  } else if (cut.last) { // 마지막: 표정 → 모두의 결과
    if (len >= 2.3 && cast.length > 1) { const a = t0 + clamp(len * 0.45, 1.1, 1.7); shot(people.length > 1 ? 'two' : 'reaction', t0, a, people); shot('result', a, t1, all, { faces: people }); } else shot(people.length > 1 ? 'result' : 'reaction', t0, t1, people);
  } else if (people.length === 1) {
    if (cut.tight) shot('close', t0, t1, people);
    else if (FACE_ACT.has(act) && len >= 2.5) { const a = t0 + len * 0.5; shot('body', t0, a, people); shot('close', a, t1, people, { props: [] }); } else shot(FACE_ACT.has(act) ? 'medium' : 'body', t0, t1, people);
  } else if (len >= 4.4) { const a = t0 + len * 0.5; shot('two', t0, a, people); shot('medium', a, t1, pair); } else shot('two', t0, t1, people);
  // 한 그림이 오래 이어지면 가까이 다가간 컷으로 나눈다(움직임이 없는 긴 뒷모습·긴 전신을 막는다)
  const slow = SOFT_ACT.has(act) ? 4.2 : 3.5;
  return out.flatMap((s) => {
    if (s.t1 - s.t0 <= slow || s.type === 'track') return [s];
    const at = s.t0 + (s.t1 - s.t0) * 0.52, next = { two: 'medium', body: 'medium', result: 'medium', establish: 'two', contact: 'two', medium: 'reaction' }[s.type] ?? 'medium';
    return [{ ...s, t1: at }, { ...s, t0: at, type: next, ...(next === 'medium' && s.subjects.length > 1 ? { subjects: s.subjects.slice(0, 2) } : {}) }];
  }).map((s) => ({ ...s, t0: r3(s.t0), t1: r3(s.t1), ...(BOTH.has(act) && s.subjects.length > 1 ? { must: { ...s.must, both: true } } : {}) }));
}

const PART = { head: /_m_(head|eyes|mouth|ear_)/, upper: /_m_(head|eyes|mouth|ear_|torso|upperarm|forearm|hand|body)/, full: /./ };
const UI = { top: 0.86, bottom: -0.66, side: 0.93, column: [0.74, -0.72, 0.12] }; // 유튜브 쇼츠의 제목·버튼이 덮는 곳(화면 좌표 -1~1)
const inUi = ([x, y]) => y > UI.top || y < UI.bottom || Math.abs(x) > UI.side || (x > UI.column[0] && y > UI.column[1] && y < UI.column[2]);

/** 한 이야기의 컷을 차례로 고른다. prev 를 기억해 이동 방향과 180도 선을 지킨다 */
export function createDirector({ ev, scene, aspect, fps }) {
  const cache = new Map();
  /** 한 프레임에서 캐릭터 부위의 상자 꼭짓점과 손·키를 읽는다(정점 전체보다 훨씬 가볍다) */
  const look = (f) => {
    if (cache.has(f)) return cache.get(f);
    const snap = snapshot(ev, scene, f), corners = {}, hands = {}, height = {};
    for (const a of scene.actors) {
      const st = ev.actor(a.id, f), c = ev.chars[a.id];
      corners[a.id] = c.boxes.map((b) => ({ name: b.name, pts: [0, 1, 2, 3, 4, 5, 6, 7].map((k) => new Vector3(k & 1 ? b.hi[0] : b.lo[0], k & 2 ? b.hi[1] : b.lo[1], k & 4 ? b.hi[2] : b.lo[2]).applyMatrix4(st.world[b.joint])) }));
      const mid = (re) => c.boxes.filter((b) => re.test(b.name)).map((b) => new Vector3((b.lo[0] + b.hi[0]) / 2, (b.lo[1] + b.hi[1]) / 2, (b.lo[2] + b.hi[2]) / 2).applyMatrix4(st.world[b.joint]));
      hands[a.id] = mid(/_m_hand_[LR]$/); if (!hands[a.id].length) hands[a.id] = mid(/_m_mouth$/);
      const head = c.boxes.find((b) => /_m_head$/.test(b.name)); height[a.id] = head.hi[1] - head.lo[1];
    }
    const boxes = Object.fromEntries((scene.props ?? []).filter((p) => snap.props[p.id]).map((p) => [p.id, ev.points(p.id, 'full', f)]));
    const row = { snap, corners, hands, height, boxes }; cache.set(f, row); return row;
  };
  const pts = (row, id, part) => (row.corners[id] ? row.corners[id].filter((b) => PART[part].test(b.name)).flatMap((b) => b.pts) : row.boxes[id] ?? []);
  /** 기존 카메라와 같은 방법으로 한 프레임의 카메라를 어림한다 */
  const frameOn = (points, az, el, fov, fill, shift, far) => {
    const tanV = Math.tan((fov * D2R) / 2), tanH = tanV * aspect, dir = new Vector3(Math.sin(az * D2R) * Math.cos(el * D2R), Math.sin(el * D2R), Math.cos(az * D2R) * Math.cos(el * D2R)), right = new Vector3(0, 1, 0).cross(dir).normalize(), up = new Vector3().crossVectors(dir, right);
    const lo = new Vector3(Infinity, Infinity, Infinity), hi = lo.clone().negate(); for (const p of points) { lo.min(p); hi.max(p); }
    const c = lo.add(hi).multiplyScalar(0.5), q = new Vector3(); let need = 0;
    for (const p of points) { q.subVectors(p, c); need = Math.max(need, q.dot(dir) + Math.max(Math.abs(q.dot(right)) / tanH, Math.abs(q.dot(up)) / tanV)); }
    const want = need / fill, d = clamp(want, 1.15, far), wide = want > d ? Math.min(50, (2 * Math.atan((tanV * want) / d)) / D2R) : fov, t = c.addScaledVector(up, -shift * tanV * d);
    return { target: t.toArray(), pos: [t.x + dir.x * d, Math.max(0.18, t.y + dir.y * d), t.z + dir.z * d], fov: wide };
  };
  let prev = null; const sides = new Map();
  const side = (row, a, b, pos) => Math.sign((row.snap.actors[b].body.x - row.snap.actors[a].body.x) * (pos.z - row.snap.actors[a].body.z) - (row.snap.actors[b].body.z - row.snap.actors[a].body.z) * (pos.x - row.snap.actors[a].body.x)) || 1;

  /** 계획한 컷이 잘 안 보이면(가림·뒷모습) 주인공만, 상대만 잡은 컷과 견준다 */
  function choose(shot, space) {
    if (['establish', 'result'].includes(shot.type) && shot.subjects.length > 2) { // 멀리 떨어진 구경꾼까지 담느라 모두 작아지지 않게
      const at = look(clamp(Math.round(((shot.t0 + shot.t1) / 2) * fps), 0, ev.frames - 1)).snap.actors, main = shot.must.faces.filter((id) => at[id]), far = shot.type === 'result' ? 2.1 : 2.9;
      if (main.length) shot = { ...shot, subjects: shot.subjects.filter((id) => main.includes(id) || !at[id] || main.some((m) => at[m].body.distanceTo(at[id].body) < far)) };
      if (shot.type === 'result') shot = { ...shot, must: { ...shot.must, faces: shot.subjects.filter((id) => at[id]) } }; // 결말에서는 함께 담은 이의 얼굴도 보인다
    }
    const keep = prev, first = attempt(shot, space);
    let pick = first;
    if (first.score < 0.8 && !shot.must.points.length && shot.type !== 'establish' && shot.subjects.length > 1) for (const id of shot.subjects.slice(0, 2)) {
      prev = keep; const x = attempt({ ...shot, type: shot.type === 'track' ? 'track' : 'medium', subjects: [id], must: { ...shot.must, faces: [id], ...(shot.must.run ? { run: [id] } : {}) } }, space);
      if (x.score - (keep && keep.ids.length === 1 && keep.ids[0] === id ? 0.22 : 0.07) - (shot.type === 'result' ? 0.16 : shot.must.both ? 0.1 : 0) > pick.score) pick = x; // 같은 얼굴만 잇따라 나오지 않게
    }
    if (first.score < 0.72 && shot.type === 'contact' && shot.subjects.length > 1) { // 닿는 손을 보이려다 얼굴이 가려지면 두 사람이 다 보이는 그림이 낫다
      prev = keep; const x = attempt({ ...shot, type: 'two', must: { ...shot.must, points: [] } }, space); if (x.score - 0.14 > pick.score) pick = x;
    }
    if (shot.type === 'close' && first.score < 0.68) for (const id of scene.actors.map((x) => x.id).filter((k) => !shot.subjects.includes(k))) { // 얼굴 컷 뒤에 다른 사람이 걸리면 둘을 함께 담아 그 반응까지 보인다
      prev = keep; const x = attempt({ ...shot, type: 'two', subjects: [...shot.subjects, id], must: { ...shot.must, faces: [...shot.subjects, id] } }, space); if (x.score > pick.score + 0.1 && x.own >= 0.5 * first.own) pick = { ...x, sides: null }; // 짧은 끼움 컷이라 뒤 컷의 방향은 정하지 않는다
    }
    if (pick.sides) sides.set(...pick.sides);
    prev = pick.prev; const { prev: _p, sides: _s, own: _o, ...out } = pick; return out;
  }
  /** 후보를 투영해 고른다. 돌려주는 값은 cameraTrack 이 읽는 컷 설정이다 */
  function attempt(shot, { angles, range, home, scenery, up = 0, zoom = 1 }) {
    const T = SHOT_TYPES[shot.type], a = Math.max(0, Math.round(shot.t0 * fps)), b = Math.min(ev.frames, Math.round(shot.t1 * fps)), n = b - a < fps * 1.6 ? 4 : 6;
    const times = Array.from({ length: n }, (_, i) => Math.min(b - 1, a + Math.round(((i + 0.5) * (b - a)) / n)));
    for (const p of shot.must.points) { const mid = Math.round(((p.t0 + p.t1) / 2) * fps); if (mid > a && mid < b) times.push(mid); }
    if (a > 0) times.push(Math.min(b - 1, a + 1)); // 컷이 바뀌는 순간도 본다
    const rows = times.map(look), ids = shot.subjects, others = scene.actors.map((x) => x.id).filter((id) => !ids.includes(id));
    // 들고 있는 물건은 함께 담는다(가장자리에 반만 걸리지 않게). 얼굴만 크게 잡는 컷은 뺀다
    const held = Object.entries(rows[0].snap.props).filter(([id, p]) => p.holder && ids.includes(p.holder) && rows.every((r) => r.snap.props[id])).map(([id]) => id);
    const props = [...new Set([...shot.must.props.filter((id) => rows.some((r) => r.snap.props[id])), ...held])].filter((id) => shot.type !== 'close' || held.includes(id));
    const near = props.filter((id) => rows.every((r) => { const c = r.snap.props[id]?.center; return c && ids.some((k) => r.snap.actors[k].body.distanceTo(c) < (shot.must.props.includes(id) ? 2.4 : 1.6)); })); // 멀리 놓인 소품까지 담느라 사람이 작아지지 않게
    const pushed = Array.isArray(T.fill) ? T.fill : [T.fill, T.fill], mean = clamp(((pushed[0] + pushed[1]) / 2) * zoom, 0.5, 0.95), fov = { close: 24, track: 34, establish: 32 }[shot.type] ?? 30;
    const parts = T.part === 'upper' && ids.some((id) => rows.some((r) => r.snap.actors[id].body.y < 0.5 && r.hands[id].length > 1)) ? ['upper', 'full'] : [T.part]; // 누워 있거나 주저앉으면 온몸도 견준다
    const heading = {}; // 달리는 방향(도)
    for (const id of shot.must.run ?? []) { const p = rows[0].snap.actors[id].body, q = rows[n - 1].snap.actors[id].body, m = rows[n >> 1].snap.actors[id].body; heading[id] = Math.hypot(q.x - m.x, q.z - m.z) > 0.15 ? Math.atan2(q.x - m.x, q.z - m.z) / D2R : Math.atan2(m.x - p.x, m.z - p.z) / D2R; }
    /** 화면에서 놓을 높이: 키를 채우는 구도는 조금 위로, 넓게 벌어져 작게 잡히는 구도는 아래로 내려 빈 바닥을 줄인다 */
    const lay = (az, el, part) => { const row = rows[n >> 1], cam = frameOn([...ids.flatMap((id) => pts(row, id, part)), ...near.flatMap((id) => row.boxes[id])], az, el, fov, mean, 0, range.maxDistance), ys = ids.flatMap((id) => pts(row, id, 'full')).map((p) => project(cam, p, aspect)[1]), tall = (Math.max(...ys) - Math.min(...ys)) / 2; return part === 'head' ? 0.04 : r3(clamp((tall - 0.55) * 0.5, -0.1, 0.05)); };
    let best = null;
    for (const part of parts) for (const el0 of T.el) for (const az of angles) {
      const el = clamp(el0 + up, -4, 40), shift = lay(az, el, part), s = { face: 0, action: 0, prop: 0, comp: 0, occl: 0, cont: 0 }; let miss = 0, edge = 0, worst = 1, faces = 0, own = 0, side0 = 0, flow = 0, size = 0;
      for (const row of rows) {
        const cam = frameOn([...ids.flatMap((id) => pts(row, id, part)), ...near.flatMap((id) => row.boxes[id])], az, el, fov, mean, shift, range.maxDistance), pos = new Vector3(...cam.pos), P = (p) => project(cam, p, aspect), open = (p, self, held2) => !row.snap.solids.some((k) => k.owner !== self && k.owner !== held2 && blocked(pos, p, k.inv, k.lo, k.hi));
        const tan = Math.tan((cam.fov * D2R) / 2), wall = (p) => behindScenery(pos, p, scenery);
        // 얼굴: 각도 × 보임 × 크기
        let f1 = 0; const F = shot.must.faces.filter((id) => row.snap.actors[id]);
        for (const id of F) {
          const me = row.snap.actors[id], t = Math.abs(wrap(Math.atan2(pos.x - me.eye.x, pos.z - me.eye.z) / D2R - me.yaw)), turned = Math.max(0, t - 18), angle = turned <= 32 ? 1 : turned <= 85 ? 1 - ((turned - 32) / 53) * 0.8 : Math.max(0, 0.2 - (turned - 85) / 90);
          const vis = me.face.filter((q) => open(q, id) && !wall(q)).length / me.face.length * (inFrame(P(me.eye)) ? 1 : 0), big = clamp(row.height[id] / (2 * tan * pos.distanceTo(me.eye)) / T.head, 0, 1), ui = inUi(P(me.eye)) ? 0.6 : 1, v = angle * (0.25 + 0.75 * vis) * vis ** 0.5 * (0.5 + 0.5 * big) * ui;
          f1 += v / F.length; if (id === ids[0]) own += v / rows.length; // 그 컷 주인공의 얼굴이 보이는 정도
          size += big / (F.length * rows.length); if (v < 0.22) faces += 1 / (F.length * rows.length);
        }
        if (F.length > 1) f1 = 0.6 * f1 + 0.4 * Math.min(...F.map((id) => { const me = row.snap.actors[id], t = Math.abs(wrap(Math.atan2(pos.x - me.eye.x, pos.z - me.eye.z) / D2R - me.yaw)); return open(me.eye, id) ? clamp(1.25 - t / 110, 0, 1) : 0; }));
        s.face += (F.length ? f1 : 0.6) / rows.length;
        // 주요 행동: 닿는 손, 넘어지는 온몸, 달리는 방향
        let act = null; const time = times[rows.indexOf(row)] / fps;
        const live = shot.must.points.filter((p) => time >= p.t0 - 0.35 && time <= p.t1 + 0.35);
        if (live.length) act = live.reduce((sum, p) => { const goal = p.to ? row.snap.actors[p.to].body : p.prop && row.snap.props[p.prop] ? row.snap.props[p.prop].center : null, h = row.hands[p.hand] ?? [], hand = goal ? h.reduce((m, q) => (!m || q.distanceTo(goal) < m.distanceTo(goal) ? q : m), null) : h[0]; if (!hand) return sum + 0.5; const [x, y] = P(hand), v = Math.abs(x) < 0.9 && y > -0.75 && y < 0.88 ? (open(hand.clone().addScaledVector(pos.clone().sub(hand).normalize(), 0.12), p.hand, p.prop) ? 1 : 0.15) : 0; if (v < 0.5) miss += 0.6 / rows.length; return sum + v; }, 0) / live.length;
        const runs = Object.entries(heading);
        if (runs.length) act = runs.reduce((sum, [id, h]) => { const t = Math.abs(wrap(az - h)); return sum + (t < 12 ? 0.75 : t <= 62 ? 1 : clamp(1 - (t - 62) / 75, 0.05, 1)); }, 0) / runs.length;
        if (act === null) { const all = [...(shot.must.body ?? ids)].flatMap((id) => pts(row, id, shot.must.body ? 'full' : part)); act = all.filter((p) => { const [x, y] = P(p); return Math.abs(x) < 0.95 && Math.abs(y) < 0.95; }).length / Math.max(1, all.length); if (shot.must.body) act = act * 0.7 + 0.3 * clamp(Math.abs(Math.sin((az - row.snap.actors[shot.must.body[0]].yaw) * D2R)) * 1.4, 0, 1); }
        s.action += act / rows.length;
        // 핵심 소품: 네 귀퉁이가 모두 화면 안에 있고 가려지지 않는다
        const P1 = props.filter((id) => row.boxes[id]);
        if (P1.length) s.prop += P1.reduce((sum, id) => { const inside = row.boxes[id].filter((p) => { const [x, y] = P(p); return Math.abs(x) < 0.94 && y > -0.92 && y < 0.92; }).length / 8, holder = row.snap.props[id].holder, v = (inside === 1 ? 1 : inside > 0.05 ? 0 : 0.35) * (open(row.snap.props[id].center.clone().addScaledVector(pos.clone().sub(row.snap.props[id].center).normalize(), 0.2), id, holder && open(row.snap.props[id].center, id, null) ? holder : null) && !wall(row.snap.props[id].center) ? 1 : 0.3); if (v < 0.5 && inside > 0.05 && inside < 1) miss += 0.5 / (rows.length * P1.length); return sum + v; }, 0) / (P1.length * rows.length); else s.prop += 1 / rows.length;
        // 구성: 화면을 채우는 정도, 머리 위 여백, 두 얼굴의 간격
        const box = ids.flatMap((id) => pts(row, id, part)).map(P), ys = box.map((q) => q[1]), xs = box.map((q) => q[0]), tall = (Math.max(...ys) - Math.min(...ys)) / 2, broad = (Math.max(...xs) - Math.min(...xs)) / 2, fillUp = ids.length > 1 ? 0.65 * clamp(tall / 0.55, 0, 1) + 0.35 * clamp(broad / 0.7, 0, 1) : clamp((tall * broad) / 0.3, 0, 1), top = Math.max(...ys);
        const eyes = ids.filter((id) => row.snap.actors[id]).map((id) => P(row.snap.actors[id].eye)); let gap = 1; for (let i = 0; i < eyes.length; i++) for (let j = i + 1; j < eyes.length; j++) gap = Math.min(gap, clamp((Math.abs(eyes[i][0] - eyes[j][0]) + 0.7 * Math.abs(eyes[i][1] - eyes[j][1])) / 0.42, 0, 1));
        s.comp += (0.5 * fillUp + 0.15 * (top < 0.9 ? 1 : 0.3) + 0.35 * gap) / rows.length;
        // 가림: 다른 캐릭터와 배경이 몸을 막는 정도, 가장자리에 걸린 구경꾼
        let o = 0; for (const id of ids) { const me = row.snap.actors[id]; if (!me) continue; const q = [me.body, ...me.feet, ...me.face.slice(0, 2)].slice(shot.type === 'close' ? 3 : 0); o += q.filter((p) => !row.snap.solids.some((k) => k.owner !== id && k.holder !== id && blocked(pos, p, k.inv, k.lo, k.hi)) && !wall(p)).length / (q.length * ids.length); }
        s.occl += o / rows.length; worst = Math.min(worst, o);
        // 머리 바로 뒤에 기둥이 서면 머리에 꽂힌 것처럼 보인다
        if (T.part !== 'full' && scenery?.boxes?.some((k) => !k.soft && k.hi[1] > 1.6 && k.hi[0] - k.lo[0] < 0.6 && k.hi[2] - k.lo[2] < 0.6 && k.lo[1] < 0.85 && Number.isFinite(k.lo[0] + k.hi[0]) && ids.some((id) => { const e = row.snap.actors[id].eye, q = new Vector3((k.lo[0] + k.hi[0]) / 2, e.y, (k.lo[2] + k.hi[2]) / 2); return pos.distanceTo(q) > pos.distanceTo(e) && inFrame(P(q)) && Math.abs(P(q)[0] - P(e)[0]) < (0.32 * row.height[id]) / (tan * aspect * pos.distanceTo(e)); }))) edge += 0.8 / rows.length;
        for (const id of others) { const k = pts(row, id, 'full').filter((p) => inFrame(P(p))).length / Math.max(1, pts(row, id, 'full').length); if (k > 0.06 && k < 0.85 && id !== shot.must.over) edge += 1 / (rows.length * others.length); }
        for (const id of others) if (id !== shot.must.over && row.snap.actors[id]) { const [ex, ey] = P(row.snap.actors[id].eye), [bx, by] = P(row.snap.actors[id].body); if (Math.abs(bx) < 0.95 && Math.abs(by) < 0.95 && (ey > 0.9 || Math.abs(ex) > 1)) edge += 1.2 / rows.length; } // 뒤에 선 사람이 머리 없이 몸만 보이지 않게
        for (const id of others) { const q = row.snap.actors[id].body, eye = row.snap.actors[id].eye; if (Math.min(pos.distanceTo(q), pos.distanceTo(eye)) < 1.35 && [q, eye].some((p) => { const [x] = P(p); return Math.abs(x) < 1.3 && inFrame([0, 0, ...P(p).slice(2)]); })) edge += 2.5 / rows.length; } // 카메라 바로 앞을 지나는 몸이 화면을 덮지 않게
        for (const [id, p] of Object.entries(row.snap.props)) if (p.holder && !ids.includes(p.holder) && row.boxes[id] && ((k) => k > 0 && k < 1)(row.boxes[id].filter((q) => inFrame(P(q))).length / 8)) edge += 0.8 / rows.length; // 남이 든 물건만 화면 가장자리에 떠 보이지 않게
        if (scenery?.boxes?.some((k) => !k.soft && k.hi[1] > 1.8 && k.hi[0] - k.lo[0] < 0.9 && k.hi[2] - k.lo[2] < 0.9 && k.lo[1] < 0.85 && Number.isFinite(k.lo[0] + k.hi[0]) && ((c) => pos.distanceTo(c) < pos.distanceTo(row.snap.actors[ids[0]].body) + 1 && Math.abs(P(c)[0]) < 0.5)(new Vector3((k.lo[0] + k.hi[0]) / 2, 1, (k.lo[2] + k.hi[2]) / 2)))) edge += 0.6 / rows.length;
        if (scenery?.boxes?.some((k) => !k.soft && k.hi[1] > 1.8 && k.hi[0] - k.lo[0] < 0.9 && k.hi[2] - k.lo[2] < 0.9 && k.lo[1] < 0.85 && Number.isFinite(k.lo[0] + k.hi[0]) && ((c) => pos.distanceTo(c) < 0.75 * pos.distanceTo(row.snap.actors[ids[0]].body) && Math.abs(P(c)[0]) >= 0.5 && Math.abs(P(c)[0]) < 0.97 && inFrame(P(c)))(new Vector3((k.lo[0] + k.hi[0]) / 2, 1, (k.lo[2] + k.hi[2]) / 2)))) edge += 0.9 / rows.length; // 화면 앞 가장자리를 세로로 자르는 기둥
        if (ids.length > 1 && row.snap.actors[ids[1]] && row.snap.actors[ids[0]]) side0 += side(row, ids[0], ids[1], pos);
        for (const [id, h] of runs) flow += Math.sign(Math.sin((h - az) * D2R)) || 0;
      }
      // 연속성: 같은 두 사람을 볼 때 카메라가 반대편으로 넘어가지 않고, 비슷한 그림끼리 붙지 않는다
      const pair = ids.length > 1 ? [ids[0], ids[1]].sort().join() : null, sign = pair ? Math.sign(side0) * (ids[0] < ids[1] ? 1 : -1) : 0, turn = prev ? Math.abs(wrap(az - prev.az)) : 0, same = prev && String(prev.ids) === String(ids) && Math.abs(size - prev.size) < 0.12 && prev.type !== shot.type;
      let k = 1; if (pair && sides.has(pair) && sign && sides.get(pair) !== sign) k -= 0.7; if (prev && turn > 110) k -= 0.4; if (same && turn < 25) k -= 0.5; if (runs(heading) && prev?.flow && flow && Math.sign(flow) !== prev.flow) k -= 0.8;
      s.cont = clamp(k, 0, 1);
      let over = 0; if (shot.must.over) { const row = rows[n >> 1], me = row.snap.actors[shot.must.over], you = row.snap.actors[ids[0]], back = Math.atan2(me.body.x - you.body.x, me.body.z - you.body.z) / D2R, t = Math.abs(wrap(az - back)); over = t > 14 && t < 48 ? 0.08 : 0; }
      const score = Object.entries(T.weights).reduce((x, [key, w]) => x + w * s[key], 0) - 0.22 * miss - 0.3 * faces - 0.12 * edge - (shot.type === 'close' ? 0 : 0.25 * Math.max(0, 0.8 - worst)) - (sign && pair && sides.has(pair) && sides.get(pair) !== sign ? 0.06 : 0) - 0.02 * (Math.abs(wrap(az - home)) / 90) + over;
      if (!best || score > best.score) best = { score, own, az, el, part, s, miss, faces, sign, pair, size, shift, flow: Math.sign(flow) };
    }
    const z = clamp(zoom, 0.88, 1.08), hold = b - a < fps * 1.3; // 짧은 컷은 움직이지 않는다
    return { ...(best.pair && best.sign ? { sides: [best.pair, best.sign] } : {}), prev: { az: best.az, ids, size: best.size, type: shot.type, flow: best.flow }, azimuth: best.az, elevation: r3(best.el), preset: T.preset, part: best.part, subjects: [...ids, ...near], fov, fill: hold ? r3(mean) : pushed.map((v) => r3(clamp(v * z, 0.5, 0.96))), shift: [0, best.shift], type: shot.type, ...(['close', 'reaction'].includes(shot.type) ? { tight: true } : {}), score: r3(best.score), own: best.own, check: Object.fromEntries(Object.entries(best.s).map(([key, v]) => [key, r3(v)])), miss: r3(best.miss), blind: r3(best.faces) };
  }
  return { choose };
}
const runs = (h) => Object.keys(h).length;
