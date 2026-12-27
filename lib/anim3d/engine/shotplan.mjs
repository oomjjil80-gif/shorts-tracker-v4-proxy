// 자동 카메라: 컷마다 얼굴이 가장 잘 보이는 방위각을 고르고, 필요하면 고개를 카메라 쪽으로 살짝 돌린다.
// 거리·시선 맞춤은 기존 카메라 엔진(camera.mjs)이 그대로 한다. 사용자가 지정한 컷에는 쓰지 않는다.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { createEvaluator } from './stage.mjs';
import { cameraTrack, SAFE } from './camera.mjs';
import { solidBoxes, zoneAt } from './world.mjs';

const D2R = Math.PI / 180;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const wrap = (a) => ((a % 360) + 540) % 360 - 180;
const TURN_CAP = 35, TURN_FREE = 20; // 고개를 돌리는 한도와, 돌리지 않아도 되는 각도(도)
export const FACE_OK = 65; // 머리 정면과 카메라의 각이 이 안이면 얼굴이 보인다

/** 얼굴이 향한 각도(θ)에 대한 점수: 35° 안 1, 90° 0.15, 110° 0 */
const faceScore = (t) => (t <= 35 ? 1 : t <= 90 ? 1 - ((t - 35) / 55) * 0.85 : Math.max(0, 0.15 - ((t - 90) / 20) * 0.15));

const boxesOf = (master) => master.parts.map((p) => ({
  name: p.name, joint: p.joint,
  lo: [0, 1, 2].map((i) => Math.min(...p.points.map((q) => q[i]))),
  hi: [0, 1, 2].map((i) => Math.max(...p.points.map((q) => q[i]))),
}));

/** 선분 a→b 가 상자(월드 행렬 m, 로컬 lo~hi)를 지나는가 */
export function blocked(a, b, inv, lo, hi) {
  const o = a.clone().applyMatrix4(inv), d = b.clone().applyMatrix4(inv).sub(o);
  let t0 = 0, t1 = 0.97; // 눈 바로 앞의 자기 표면은 세지 않는다
  for (let i = 0; i < 3; i++) {
    const oi = o.getComponent(i), di = d.getComponent(i);
    if (Math.abs(di) < 1e-9) { if (oi < lo[i] || oi > hi[i]) return false; continue; }
    let x = (lo[i] - oi) / di, y = (hi[i] - oi) / di;
    if (x > y) [x, y] = [y, x];
    t0 = Math.max(t0, x); t1 = Math.min(t1, y);
    if (t0 > t1) return false;
  }
  return true;
}

/** 선분 a→b 가 월드 축 상자를 지나는가 */
export function crosses(a, b, lo, hi) {
  let t0 = 0, t1 = 0.97;
  for (const [i, k] of ['x', 'y', 'z'].entries()) {
    const d = b[k] - a[k];
    if (Math.abs(d) < 1e-9) { if (a[k] < lo[i] || a[k] > hi[i]) return false; continue; }
    let p = (lo[i] - a[k]) / d, q = (hi[i] - a[k]) / d;
    if (p > q) [p, q] = [q, p];
    t0 = Math.max(t0, p); t1 = Math.min(t1, q);
    if (t0 > t1) return false;
  }
  return true;
}

const bounds = new WeakMap(); // 배경 삼각형 묶음 → 삼각형별 [최소 xyz, 최대 xyz]
function boundsOf(triangles) {
  let box = bounds.get(triangles);
  if (!box) {
    box = new Float64Array(triangles.length * 6);
    triangles.forEach((t, n) => { for (let i = 0; i < 3; i++) { box[n * 6 + i] = Math.min(t[i], t[i + 3], t[i + 6]); box[n * 6 + 3 + i] = Math.max(t[i], t[i + 3], t[i + 6]); } });
    bounds.set(triangles, box);
  }
  return box;
}

/** 선분 a→b 가 배경 삼각형에 가리는가(Möller–Trumbore) */
export function behindScenery(a, b, triangles) {
  if (!triangles) return false;
  if (triangles.boxes) return triangles.boxes.some((k) => !k.soft && crosses(a, b, k.lo, k.hi));
  const d = [b.x - a.x, b.y - a.y, b.z - a.z];
  const lo = [Math.min(a.x, b.x), Math.min(a.y, b.y), Math.min(a.z, b.z)], hi = [Math.max(a.x, b.x), Math.max(a.y, b.y), Math.max(a.z, b.z)];
  const box = boundsOf(triangles);
  for (let n = 0, o = 0; n < triangles.length; n++, o += 6) {
    if (box[o + 3] < lo[0] || box[o] > hi[0] || box[o + 4] < lo[1] || box[o + 1] > hi[1] || box[o + 5] < lo[2] || box[o + 2] > hi[2]) continue;
    const t = triangles[n];
    const e1 = [t[3] - t[0], t[4] - t[1], t[5] - t[2]], e2 = [t[6] - t[0], t[7] - t[1], t[8] - t[2]];
    const p = [d[1] * e2[2] - d[2] * e2[1], d[2] * e2[0] - d[0] * e2[2], d[0] * e2[1] - d[1] * e2[0]];
    const det = e1[0] * p[0] + e1[1] * p[1] + e1[2] * p[2];
    if (Math.abs(det) < 1e-9) continue;
    const s = [a.x - t[0], a.y - t[1], a.z - t[2]];
    const u = (s[0] * p[0] + s[1] * p[1] + s[2] * p[2]) / det;
    if (u < 0 || u > 1) continue;
    const q = [s[1] * e1[2] - s[2] * e1[1], s[2] * e1[0] - s[0] * e1[2], s[0] * e1[1] - s[1] * e1[0]];
    const v = (d[0] * q[0] + d[1] * q[1] + d[2] * q[2]) / det;
    if (v < 0 || u + v > 1) continue;
    const k = (e2[0] * q[0] + e2[1] * q[1] + e2[2] * q[2]) / det;
    if (k > 0.001 && k < 0.999) return true;
  }
  return false;
}

/** 한 프레임의 얼굴·가림 정보. 카메라와 무관해서 후보 방위각마다 다시 쓴다. */
export function snapshot(ev, scene, f) {
  const actors = {}, solids = [];
  for (const a of scene.actors) {
    const st = ev.actor(a.id, f), c = ev.chars[a.id], m = st.world[`${c.master.prefix}_j_head`];
    const eye = c.anchors.eyes.clone().applyMatrix4(m);
    const fwd = new Vector3().setFromMatrixColumn(m, 2).normalize();
    const boxes = (c.boxes ??= boxesOf(c.master));
    const headBox = boxes.find((b) => /_m_head$/.test(b.name)), trunk = boxes.find((b) => /_m_(torso|body)$/.test(b.name));
    // 얼굴 둘레 네 점과 몸 가운데: 눈은 보여도 손이나 울타리가 화면을 가리는 경우를 가려낸다
    const at = (b, x, y, z) => new Vector3(b.lo[0] + (b.hi[0] - b.lo[0]) * x, b.lo[1] + (b.hi[1] - b.lo[1]) * y, b.lo[2] + (b.hi[2] - b.lo[2]) * z).applyMatrix4(st.world[b.joint]);
    const face = [[0.15, 0.3], [0.85, 0.3], [0.15, 0.75], [0.85, 0.75]].map(([x, y]) => at(headBox, x, y, 0.95));
    const body = at(trunk, 0.5, 0.5, 0.5), root = new Vector3().setFromMatrixPosition(st.world[c.master.joints[0].name]);
    // 발치 양옆: 앞쪽 울타리가 화면 아래를 막는지 본다
    const feet = [-0.45, 0.45].map((x) => new Vector3(root.x + x, 0.12, root.z));
    actors[a.id] = { eye, face, body, feet, yaw: Math.atan2(fwd.x, fwd.z) / D2R };
    for (const b of boxes) solids.push({ owner: a.id, name: b.name, inv: st.world[b.joint].clone().invert(), lo: b.lo, hi: b.hi });
  }
  const props = {};
  for (const p of scene.props ?? []) {
    const s = ev.prop(p.id, f), info = ev.registry.props[p.asset];
    if (s.visible === false) continue;
    const m = new Matrix4().compose(new Vector3(...s.p), new Quaternion(...s.q), new Vector3(1, 1, 1));
    const [lo, hi] = info.bounds, holder = s.attach?.actor ?? null;
    props[p.id] = { center: new Vector3(0, info.size[1] / 2, 0).applyMatrix4(m), holder };
    solids.push({ owner: p.id, holder, name: p.id, inv: m.clone().invert(), lo, hi });
  }
  return { actors, props, solids };
}

export const seen = (snap, from, to, self) => !snap.solids.some((s) => s.owner !== self && blocked(from, to, s.inv, s.lo, s.hi));

/** 카메라(pos,target,fov)에서 본 점의 화면 좌표(-1~1) */
export function project(cam, p, aspect) {
  const pos = new Vector3(...cam.pos), dir = new Vector3(...cam.target).sub(pos).normalize();
  const right = new Vector3().crossVectors(dir, new Vector3(0, 1, 0)).normalize(), up = new Vector3().crossVectors(right, dir);
  const r = p.clone().sub(pos), z = r.dot(dir), t = Math.tan((cam.fov * D2R) / 2);
  return z <= 0.01 ? [9, 9] : [r.dot(right) / (z * t * aspect), r.dot(up) / (z * t)];
}
export const inFrame = ([x, y]) => Math.abs(x) <= 0.97 && Math.abs(y) <= 0.97;
export const headingTo = (from, to) => Math.atan2(to.x - from.x, to.z - from.z) / D2R;

/** 컷마다 azimuth 를 정하고 actor.turn 을 채운다. scene 을 직접 고친다. */
export function planShots(scene, masters, registry, { contacts = [], drops = [], scenery = null, zones = null, home = 0, film = null } = {}) {
  const ev = createEvaluator(scene, masters, registry, { refine: false });
  const fps = scene.meta.fps, aspect = scene.meta.width / scene.meta.height, act = scene.world?.acting === 'full'; // 연기 장면은 얼굴이 보이는 각도를 더 크게 친다
  let range = ev.background?.camera ?? { azimuth: [-75, 75], maxDistance: 16 };
  // scene.world: 배경마다 가리는 덩어리(건물·나무·키 큰 가구)를 상자로 본다. 벽은 카메라가 뒤로 가면 숨으므로 세지 않는다
  const bulk = zones?.map((z) => ({ boxes: [...((registry.backgrounds[z.id].occluders ?? registry.backgrounds[z.id].more?.occluders ?? []).map(([lo, hi]) => ({ lo: [lo[0] + z.dx, lo[1], lo[2]], hi: [hi[0] + z.dx, hi[1], hi[2]], soft: lo[1] > 0.85 || hi[0] - lo[0] < 0.75 }))), ...solidBoxes(z.placements.filter((p) => registry.props[p.asset].size[1] > 0.6 && !/door/.test(p.asset)), registry)] }));
  // 꾸밈 확장판(decor: rich)에만 있는 나무·자동차: 각도를 고를 때는 세지 않고(원본과 같은 구도) 가릴 때만 비운다
  const extra = scene.world?.decor === 'rich' ? zones?.map((z) => (registry.backgrounds[z.id].rich?.blocks ?? []).map(([lo, hi]) => ({ lo: [lo[0] + z.dx, lo[1], lo[2]], hi: [hi[0] + z.dx, hi[1], hi[2]] }))) : null;
  const cache = new Map();
  const points = (id, part, f) => {
    const key = `${id}:${part}:${f}`;
    if (!cache.has(key)) cache.set(key, ev.points(id, part, f));
    return cache.get(key);
  };
  const turns = Object.fromEntries(scene.actors.map((a) => [a.id, []]));
  const report = [], director = film?.({ ev, scene, aspect, fps }) ?? null;
  let prev = null, place = 0;
  // 연기 장면: 표정 컷이 입에 문 것을 놓으며 시작하면, 떨어지는 동안(0.4초)은 앞 컷에 남겨 물건이 얼굴을 가리지 않게 한다
  if (act) for (const [i, s] of scene.camera.shots.entries()) {
    const drop = i && s.tight && s.subjects.length === 1 && drops.find((e) => e.actor === s.subjects[0] && Math.abs(e.t - s.t0) < 0.1);
    if (drop && s.t1 - s.t0 > 1) { s.t0 = Math.round((s.t0 + 0.4) * fps) / fps; scene.camera.shots[i - 1].t1 = s.t0; }
  }
  const queue = [...scene.camera.shots];
  for (let i = 0; i < queue.length; i++) {
    const shot = queue[i];
    const a = Math.max(0, Math.round(shot.t0 * fps)), b = Math.min(ev.frames, Math.round(shot.t1 * fps));
    if (b <= a) continue;
    const cast = scene.actors.map((x) => x.id).filter((id) => shot.subjects.includes(id));
    const things = shot.subjects.filter((id) => !cast.includes(id));
    const samples = [];
    for (let f = a; f < b; f += 4) samples.push({ f, snap: snapshot(ev, scene, f) });
    const rows = [];
    const angles = [];
    if (zones) {
      const zone = zoneAt(ev.background, ev.points(shot.subjects[0], 'full', Math.min(b - 1, a + 2))[0].x), wide = zone.azimuth[1] - zone.azimuth[0] >= 340;
      range = { azimuth: zone.azimuth, maxDistance: zone.maxDistance };
      if (zone.id !== zones[0].id) shot.range = range;
      place = zones.findIndex((z) => z.id === zone.id); scenery = bulk[place];
      for (let k = -90; k <= 90; k += 10) { const az = wide ? wrap(home + k) : clamp(home + k, ...zone.azimuth); if (!angles.includes(az)) angles.push(az); }
    } else for (let az = Math.max(range.azimuth[0], -55); az <= Math.min(range.azimuth[1], 55) + 1e-6; az += 5) angles.push(az);
    const others = scene.actors.map((x) => x.id).filter((id) => !shot.subjects.includes(id) && !shot.hide?.includes(id));
    const measure = (az, subjects) => { // subjects: 화면에 맞출 대상
      const track = cameraTrack({ shots: [{ ...shot, subjects, azimuth: az }], frames: ev.frames, fps, aspect, range, points, yawOf: () => 0 });
      let face = 0, worst = 0, prop = 0, dist = 0, clear = 0, cut = 0, lined = 0, trees = 0, hidden = 0, post = 0;
      const each = Object.fromEntries(cast.map((id) => [id, 0]));
      for (const { f, snap } of samples) {
        const cam = track[f], pos = new Vector3(...cam.pos);
        for (const id of cast) {
          const me = snap.actors[id], t = Math.abs(wrap(headingTo(me.eye, pos) - me.yaw));
          const score = inFrame(project(cam, me.eye, aspect)) && seen(snap, pos, me.eye, id) ? 0.75 * faceScore(Math.max(0, t - TURN_CAP + TURN_FREE)) + 0.25 * faceScore(t) : 0;
          // 다른 캐릭터·소품이 얼굴 둘레를 가리면 감점, 울타리·벽은 얼굴과 몸을 모두 본다
          const open = me.face.filter((q) => !snap.solids.some((s) => s.owner !== id && blocked(pos, q, s.inv, s.lo, s.hi)) && !behindScenery(pos, q, scenery)).length / me.face.length;
          each[id] += (score * (0.4 + 0.6 * open)) / samples.length;
          const open2 = [me.eye, me.body, ...me.feet].filter((q) => !behindScenery(pos, q, scenery)).length / (2 + me.feet.length);
          clear += open2 / (samples.length * cast.length);
          // scene.world: 다른 캐릭터가 주인공의 몸을 막아서는 각도를 피한다
          if (zones) hidden += [me.body, ...me.feet, ...me.face.slice(0, 2)].filter((q) => snap.solids.some((s) => s.owner !== id && scene.actors.some((o) => o.id === s.owner) && blocked(pos, q, s.inv, s.lo, s.hi))).length / (5 * samples.length * cast.length);
          if (scenery?.boxes?.some((k) => k.soft && crosses(pos, me.body, k.lo, k.hi))) trees += 1 / (samples.length * cast.length);
        }
        // 연기 장면: 나무 기둥이나 가로등처럼 가는 것이 카메라와 주인공 사이, 화면 가운데에 서 있는 구도를 피한다
        if (act && cast.length) {
          const far = Math.min(...cast.map((id) => pos.distanceTo(snap.actors[id].body)));
          if (scenery?.boxes?.some((k) => (k.soft || (k.hi[1] > 1.8 && k.hi[0] - k.lo[0] < 0.9 && k.hi[2] - k.lo[2] < 0.9)) && k.lo[1] < 0.85 && k.hi[1] > 1.2 && [k.lo[0], k.lo[2], k.hi[0], k.hi[2]].every(Number.isFinite) && ((c) => pos.distanceTo(c) < far && Math.abs(project(cam, c, aspect)[0]) < 0.7)(new Vector3((k.lo[0] + k.hi[0]) / 2, snap.actors[cast[0]].body.y, (k.lo[2] + k.hi[2]) / 2)))) post += 1 / samples.length;
        }
        for (const id of things) {
          const p = snap.props[id];
          if (p) prop += (inFrame(project(cam, p.center, aspect)) && !snap.solids.some((s) => s.owner !== id && blocked(pos, p.center, s.inv, s.lo, s.hi)) && !behindScenery(pos, p.center, scenery) ? 1 : 0) / (samples.length * things.length);
        }
        if (others.some((id) => !subjects.includes(id) && isCut(insideShare(cam, points(id, 'full', f), aspect)))) cut += 1 / samples.length;
        // scene.world: 두 사람이 화면에서 한 줄로 겹치는 구도를 피한다
        if (zones && cast.length === 2) lined += Math.max(0, 1 - Math.abs(project(cam, snap.actors[cast[0]].body, aspect)[0] - project(cam, snap.actors[cast[1]].body, aspect)[0]) / 0.5) / samples.length;
        dist += Math.hypot(...cam.pos.map((v, i) => v - cam.target[i])) / samples.length;
      }
      const values = Object.values(each);
      if (values.length) { face = values.reduce((s, v) => s + v, 0) / values.length; worst = Math.min(...values); }
      rows.push({ az, subjects, cut, lined, trees, post, hidden, face, worst, prop: things.length ? prop : 0, dist, clear: cast.length ? clear : 1 });
    };
    if (director && shot.must) { // 촬영 감독(engine/cinematography.mjs)이 고른 구도를 쓴다. 고개 돌리기·가림 상자 비우기는 아래에서 똑같이 한다
      const wide = zones && zoneAt(ev.background, points(shot.subjects[0], 'full', Math.min(b - 1, a + 2))[0].x).azimuth, all = [];
      for (let k = -120; k <= 120; k += 12) { const az = wide && wide[1] - wide[0] >= 340 ? wrap(home + k) : clamp(home + k, ...range.azimuth); if (!all.includes(az)) all.push(az); }
      const pick = director.choose(shot, { angles: all, range, home, scenery, up: shot.up ?? 0, zoom: shot.zoom ?? 1 });
      for (const k of ['must', 'up', 'zoom', 'over']) delete shot[k];
      const { score, check, miss, blind, ...cam } = pick; Object.assign(shot, cam, { safe: true }); prev = pick.azimuth;
      report.push({ t0: shot.t0, t1: shot.t1, preset: shot.preset, type: shot.type, azimuth: pick.azimuth, face: check.face, score, check, miss, blind });
    } else {
    for (const az of shot.fixed ? [shot.azimuth] : angles) measure(az, shot.subjects); // 지정한 각도는 바꾸지 않는다
    const near = Math.min(...rows.map((r) => r.dist));
    const rate = (r) => (act ? 2 : 1) * r.face + (act ? 1.8 : 0.8) * r.worst + 0.25 * r.prop + 0.45 * (near / r.dist) + 3 * r.clear - 1.2 * r.cut - 1.5 * r.lined - (act ? 0.8 : 0.3) * r.trees - 0.9 * r.post - 2 * r.hidden
      - 0.12 * (Math.abs(wrap(r.az - home)) / 55) - (prev === null ? 0 : 0.08 * (Math.abs(r.az - prev) / 60));
    let best = rows.reduce((m, r) => (rate(r) > rate(m) ? r : m));
    // 어느 각도에서도 다른 캐릭터가 가장자리에 잘리면 그 캐릭터까지 함께 담는다
    if (best.cut > 0.25 && !shot.tight) { // tight: 표정이 중요한 컷은 멀어지지 않는다
      const from = rows.length;
      for (const az of shot.fixed ? [shot.azimuth] : angles) measure(az, [...shot.subjects, ...others]);
      const pair = rows.slice(from).reduce((m, r) => (rate(r) > rate(m) ? r : m));
      if (pair.clear >= best.clear - 0.1) best = pair;
    }
    // 어느 각도에서도 얼굴이 안 보이는 리액션 컷은 만들지 않고, 그 자리를 원래 컷 구성으로 되돌린다
    if (shot.kind === 'reaction' && best.face < 0.6 && shot.was) {
      const { t0, t1, was } = shot;
      for (const k of Object.keys(shot)) delete shot[k];
      Object.assign(shot, was, { t0, t1 });
      i--;
      continue;
    }
    shot.azimuth = best.az;
    shot.subjects = best.subjects;
    shot.safe = true; // 각도를 고른 뒤에만 켠다(후보 계산에는 차이가 거의 없고 시간만 든다)
    prev = best.az;
    report.push({ t0: shot.t0, t1: shot.t1, preset: shot.preset, azimuth: best.az, face: Math.round(best.face * 100) / 100 });
    }

    // 고른 방위각에서도 얼굴이 옆을 보면 고개를 돌려 준다
    const track = cameraTrack({ shots: [shot], frames: ev.frames, fps, aspect, range, points, yawOf: () => 0 });
    // 표정이 중요한 컷(tight)은 물러나지 않으므로, 가장자리에 손발만 걸리는 구경꾼을 이 컷에서 뺀다. 그 사이 닿거나 물건을 든 캐릭터는 그대로 둔다
    // 자동 촬영(type)의 넓은 컷도, 머리는 화면 밖이고 팔다리만 가장자리에 걸린 구경꾼은 뺀다
    const tight = shot.tight || shot.kind === 'reaction';
    if (tight || shot.type) {
      const linked = (id) => contacts.some((c) => (shot.type && c.who?.length ? c.who : c.actors).includes(id) && (c.end ?? c.t) >= shot.t0 && c.t <= shot.t1) || (scene.props ?? []).some((p) => p.track?.some((e) => e.attach?.actor === id && (e.t0 ?? e.t) < shot.t1 && (e.t1 ?? 1e4) > shot.t0)) || scene.actors.some((x) => x.ride?.some((k) => k.on === id || x.id === id));
      const share = (id) => { const list = samples.map(({ f }) => insideShare(track[f], points(id, 'full', f), aspect)); return Math.max(...list); };
      const gone = others.filter((id) => !shot.subjects.includes(id) && !linked(id)).filter((id) => { const k = share(id); return k > 0 && (tight ? k <= (act ? 0.88 : 0.35) : k <= 0.5 && samples.every(({ f, snap }) => insideShare(track[f], [snap.actors[id].eye], aspect) === 0)); });
      if (gone.length) shot.hide = [...(shot.hide ?? []), ...gone];
    }
    if (scenery?.boxes) { // 카메라와 대상 사이의 나무·기둥은 이 컷에서만 비운다(그림자는 남는다)
      const between = (k, room) => samples.some(({ f, snap }) => {
        const pos = new Vector3(...track[f].pos), pad = (v, d) => v.map((x) => x + d);
        return cast.some((id) => [snap.actors[id].eye, ...snap.actors[id].feet].some((q) => crosses(pos, q, pad(k.lo, -room), pad(k.hi, room))));
      });
      const gone = scenery.boxes.filter((k) => k.soft && between(k, 0.5));
      // 연기 장면: 카메라 바로 앞을 가로막는 기둥도 비운다(대상을 가리지 않아도 화면의 한쪽을 덮는다)
      const near = (k) => act && samples.some(({ f }) => { const p = track[f].pos; return Math.hypot(...[0, 2].map((i) => p[i] - clamp(p[i], k.lo[i], k.hi[i]))) < 1.6; });
      gone.push(...scenery.boxes.filter((k) => k.soft && !gone.includes(k) && near(k)));
      if (extra) gone.push(...extra[place].filter((k) => between(k, 0.3) || near(k)));
      if (act) { const r3 = (v) => Math.round(v * 1000) / 1000; // 카메라가 길 건너 건물 안까지 물러났을 때: 카메라 둘레(대상까지 거리의 절반 안쪽)의 벽·기둥도 비운다. 바닥은 남긴다
        const eyes = samples.map(({ f, snap }) => { const c = track[f].pos, d = Math.min(...cast.map((id) => Math.hypot(snap.actors[id].body.x - c[0], snap.actors[id].body.z - c[2]))); return { c, r: Math.min(2.8, d * 0.5 - 0.35) }; }), r = Math.min(...eyes.map((e) => e.r));
        if (r > 0.6) gone.unshift({ lo: [Math.min(...eyes.map((e) => e.c[0])) - r, 0.36, Math.min(...eyes.map((e) => e.c[2])) - r].map(r3), hi: [Math.max(...eyes.map((e) => e.c[0])) + r, 9, Math.max(...eyes.map((e) => e.c[2])) + r].map(r3) });
      }
      if (gone.length) shot.gone = gone.slice(0, 8).map((k) => [k.lo, k.hi]);
    }
    const [free, cap] = act ? [TURN_FREE - 10, TURN_CAP + 12] : [TURN_FREE, TURN_CAP]; // 연기 장면은 얼굴을 조금 더 카메라로 열고, 상대는 눈으로 본다
    for (const id of cast) {
      let x = 0, y = 0;
      for (const { f, snap } of samples) {
        const me = snap.actors[id], d = wrap(headingTo(me.eye, new Vector3(...track[f].pos)) - me.yaw) * D2R;
        x += Math.cos(d); y += Math.sin(d);
      }
      const need = Math.atan2(y, x) / D2R;
      if (Math.abs(need) <= free || Math.abs(need) > 125) continue; // 등을 돌린 상태는 고개로 해결하지 않는다
      const yaw = Math.round(Math.sign(need) * clamp(Math.abs(need) - free, 0, cap));
      // 건네기·뺏기처럼 몸이 닿는 순간에는 고개를 돌리지 않는다(물건·귀가 겹친다)
      let spans = [[shot.t0, shot.t1]];
      for (const c of contacts.filter((x) => x.actors.includes(id) && !(act && x.soft))) {
        spans = spans.flatMap(([x, y]) => ((c.end ?? c.t) + 0.6 <= x || c.t - 0.3 >= y ? [[x, y]] : [[x, c.t - 0.3], [(c.end ?? c.t) + 0.6, y]].filter(([p, q]) => q - p > 0.3)));
      }
      turns[id].push(...spans.map(([t0, t1]) => ({ t0: Math.round(t0 * 1000) / 1000, t1: Math.round(t1 * 1000) / 1000, yaw })));
    }
  }
  for (const shot of queue) delete shot.was;
  // 연기 장면: 같은 각도로 이어지는 컷은 비우는 것도 같게 한다(앞의 덤불이 컷 사이에서 나타났다 사라지지 않게)
  if (act) for (let i = 1; i < queue.length; i++) {
    const [p, n] = [queue[i - 1], queue[i]]; if (!p.gone || !n.gone || Math.abs(wrap(p.azimuth - n.azimuth)) > 5) continue;
    const all = [...new Map([...p.gone, ...n.gone].map((k) => [JSON.stringify(k), k])).values()]; if (all.length <= 8) { p.gone = all; n.gone = all; }
  }
  // 설정이 똑같은 컷이 이어지면 하나로 합친다(각 컷이 따로 구도를 잡아 같은 그림 사이에서 화면이 튄다). 확대 연출은 그대로
  const same = (s) => JSON.stringify([s.preset, s.subjects, s.azimuth, s.fill, s.elevation, s.part, ...(s.type ? [s.type] : []), ...(s.gone ? [s.gone] : []), ...(s.hide ? [s.hide] : [])]);
  const list = scene.camera.shots;
  for (let i = list.length - 1; i > 0; i--) {
    if (/zoom/.test(list[i].preset) || same(list[i]) !== same(list[i - 1])) continue;
    list[i - 1].t1 = list[i].t1;
    list.splice(i, 1);
  }
  for (const a of scene.actors) if (turns[a.id].length) a.turn = turns[a.id];
  return report;
}

/** 검수용: 완성된 장면에서 캐릭터별 얼굴이 보이는 시간 비율과, 대상이 화면 높이를 채우는 비율 */
export function faceStats(scene, masters, registry) {
  const ev = createEvaluator(scene, masters, registry, { refine: false });
  const aspect = scene.meta.width / scene.meta.height;
  const faces = Object.fromEntries(scene.actors.map((a) => [a.id, { visible: 0, cast: 0 }]));
  let all = 0, both = 0, height = 0, counted = 0;
  for (let f = 0; f < ev.frames; f += 2) {
    const snap = snapshot(ev, scene, f), cam = ev.frame(f).camera;
    const pos = new Vector3(...cam.pos);
    const cast = scene.actors.map((x) => x.id).filter((id) => !cam.subjects || cam.subjects.includes(id));
    let ok = 0;
    for (const id of cast) {
      const me = snap.actors[id];
      const vis = Math.abs(wrap(headingTo(me.eye, pos) - me.yaw)) <= FACE_OK && inFrame(project(cam, me.eye, aspect)) && seen(snap, pos, me.eye, id);
      faces[id].cast++; if (vis) { faces[id].visible++; ok++; }
    }
    if (cast.length > 1) { all++; if (ok === cast.length) both++; }
    let lo = 1, hi = -1;
    for (const id of cam.subjects ?? []) for (const p of ev.points(id, cam.part ?? 'full', f)) {
      const [, y] = project(cam, p, aspect); lo = Math.min(lo, y); hi = Math.max(hi, y);
    }
    if (hi > lo) { height += (Math.min(hi, 1) - Math.max(lo, -1)) / 2; counted++; }
  }
  const pct = (a, b) => (b ? Math.round((a / b) * 1000) / 10 : null);
  return {
    face: Object.fromEntries(Object.entries(faces).map(([id, v]) => [id, pct(v.visible, v.cast)])),
    bothFaces: pct(both, all),
    fillHeight: pct(height, counted),
  };
}

/** 화면에 걸친 정도. 1 이면 전부 안, 0 이면 전부 밖 */
const insideShare = (cam, pts, aspect) => pts.filter((p) => inFrame(project(cam, p, aspect))).length / (pts.length || 1);
/** 캐릭터가 화면 가장자리에 어정쩡하게 잘린 상태인가(조금만 걸리거나 거의 다 보이면 괜찮다) */
export const isCut = (share) => share > 0.04 && share < 0.88;

/**
 * 안전영역 검사: 샷마다 주인공이 안전영역을 벗어난 시간과, 다른 캐릭터가 가장자리에 잘려 보이는 시간의 비율.
 */
export function framingStats(scene, masters, registry, step = 3) {
  const ev = createEvaluator(scene, masters, registry, { refine: false }), fps = scene.meta.fps, aspect = scene.meta.width / scene.meta.height;
  const ids = scene.actors.map((a) => a.id);
  return scene.camera.shots.map((shot) => {
    const a = Math.max(0, Math.round(shot.t0 * fps)), b = Math.min(ev.frames, Math.round(shot.t1 * fps));
    let n = 0, out = 0, cut = 0;
    for (let f = a; f < b; f += step) {
      const cam = ev.frame(f).camera;
      n++;
      const subjects = ids.filter((id) => cam.subjects?.includes(id));
      if (subjects.some((id) => ev.points(id, cam.part ?? 'full', f).some((p) => project(cam, p, aspect).some((v) => Math.abs(v) > SAFE)))) out++;
      if (ids.some((id) => !cam.subjects?.includes(id) && !cam.hide?.includes(id) && isCut(insideShare(cam, ev.points(id, 'full', f), aspect)))) cut++;
    }
    return { t0: shot.t0, t1: shot.t1, preset: shot.preset, subjects: shot.subjects, subjectOut: n ? Math.round((out / n) * 100) / 100 : 0, otherCut: n ? Math.round((cut / n) * 100) / 100 : 0 };
  });
}
