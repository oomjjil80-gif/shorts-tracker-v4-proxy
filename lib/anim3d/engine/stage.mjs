// motion 2 씬 평가: 배경·소품·IK·표정 몸짓·카메라 프리셋. motion 1 씬은 motion.mjs 로 그대로 처리한다.
import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { hasKnees, legRig, solveLegs, twoBone } from './legs.mjs';
import { blocky, isCloth, proppedUp, quadRig } from './gait.mjs';
import { createEvaluator as createV1, lowestPoint, solve, trajectories, SCENE_SCHEMA } from './motion.mjs';
import { followThrough, inertia } from './flow.mjs';
import { simulate } from './physics.mjs';
import { LIBRARY, planSteps, stairPlan } from './library.mjs';
import { EMOTION } from './emotion.mjs';
import { bodyOf, idleOf } from './persona.mjs';
import { conditionPose } from './condition.mjs';
import { cameraTrack, PRESETS } from './camera.mjs';
import { createMotions, isHumanoid, isMotion } from './mocap.mjs';
import { PATHS, actionFx } from './robot.mjs';
import { CHAR_KEY, isRobot } from './characters.mjs';
import { connect } from './registry.mjs';
import { backgroundOf, blendFrames, isStudio, solidBoxes, stateAt, timeMap } from './world.mjs';
import { MASK } from './masks.mjs';
import { burst, drips, faceDrops } from './effects.mjs';
import { armClearance, BLEND, blinkTimes, depop, earTrack, faceAt, footLock, hairTrack, handOf, held, HUMAN_ACTS, isActed, mouthMorph, moveFoot, openHand, quadFace, armRest, QUAD_ACTS, squashTrack } from './acting.mjs';

const D2R = Math.PI / 180, TAU = Math.PI * 2;
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;
const ease = (t) => { t = clamp(t); return t * t * (3 - 2 * t); };
const bump = (t) => (t <= 0 || t >= 1 ? 0 : Math.sin(Math.PI * t));
const euler = (d) => new Quaternion().setFromEuler(new Euler(d[0] * D2R, d[1] * D2R, d[2] * D2R, 'YXZ'));
const V = (a) => new Vector3(...a);
const FADE = 0.22;
const PARTS = { head: /_m_(head|eyes|mouth|ear_)/, upper: /_m_(head|eyes|mouth|ear_|torso|upperarm|forearm|hand|body)/, full: /./ };

/** 소품 상태 → 월드 좌표의 점(로컬 좌표 입력). open 상태면 문·뚜껑 위의 점은 함께 돈다. */
export function propPoint(info, state, local, onDoor = false) {
  const p = V(local);
  const o = info.openable;
  if (onDoor && o && state.open && o.axis !== 'lift') {
    const axis = o.axis === 'y' ? new Vector3(0, 1, 0) : new Vector3(1, 0, 0);
    p.sub(V(o.pivot)).applyAxisAngle(axis, state.open * o.openDeg * D2R).add(V(o.pivot));
  }
  return p.applyQuaternion(new Quaternion(...state.q)).add(V(state.p));
}

// 강도(intensity)를 곱하면 접지가 깨지는 값
const UNSCALED = new Set(['hands', 'seat', 'g', 'gzL', 'gyL', 'gpL', 'gzR', 'gyR', 'gpR', 'sway', 'bob', 'pyaw', 'proll', 'soft']);
// 다리를 직접 움직이는 동작: 걸음과 겹치면 그만큼 걸음이 물러난다
const LEG_OWNERS = new Set(['sit', 'sitlaugh', 'standup', 'crouch', 'jump', 'land', 'stairs', 'kick', 'fall', 'getup', 'slip', 'turn', 'angry', 'recoil', 'lie', 'rouse', 'lean', 'tumble']);
const DRIFTS = new Set(['drive', 'ride']); // 가속과 회전에 몸이 쏠리는 동작
const CLAPS = { m_clap_fast: 1.15, m_clap_slow: 0.62 };
const FX_ACTIONS = new Set(['charge', 'lowbattery', 'broken', 'clean']);
const isGait = (action) => action === 'walk' || action === 'run';

/** 눈물이 맺히는 곳(두 눈의 아래 가장자리)과 땀이 맺히는 곳(눈보다 위, 머리카락이 덮었으면 그 바깥 면) */
export function faceMarks(master) {
  const of = (re) => master.parts.filter((p) => re.test(p.name) && /_j_(head|body)$/.test(p.joint)).flatMap((p) => p.points), head = master.parts.find((p) => /_m_head$/.test(p.name)).points, eyes = of(/_m_eyes$/), skin = head /* 머리카락까지 들어 있다 */;
  const top = Math.max(...head.map((p) => p[1])), jaw = head.filter((p) => Math.abs(p[0]) < 0.12 && p[2] > 0.1), low = Math.min(...(jaw.length ? jaw : head).map((p) => p[1])), half = Math.max(...head.map((p) => p[0])), brow = Math.max(...eyes.map((p) => p[1])) + 0.05;
  const front = (x, y, w) => { const near = skin.filter((p) => Math.abs(p[0] - x) < w && Math.abs(p[1] - y) < w); return near.length ? Math.max(...near.map((p) => p[2])) : Math.max(...eyes.map((p) => p[2])); };
  const tear = [1, -1].map((k) => { const e = eyes.filter((p) => p[0] * k > 0), n = Math.max(1, e.length); return { x: e.reduce((s, p) => s + p[0], 0) / n, y: Math.min(...e.map((p) => p[1])) - 0.008, z: Math.max(...e.map((p) => p[2])) }; });
  const ex = Math.abs(tear[0].x), wide = Math.min(half * 0.72, ex + 0.13), tall = top - brow; // 땀은 얼굴에서만: 양쪽 관자놀이와 이마
  const damp = [[wide, 0.02], [-wide, 0.06], [ex * 0.5, 0.16]].map(([px, y]) => { const py = brow + tall * y; return { x: px, y: py, z: front(px, py, 0.06) + 0.01 }; });
  // 꼭짓점이 적은 외부 모델은 턱에 꼭짓점이 없어 위에서 잰 턱이 눈보다 높을 수 있다. 그때는 입 바로 아래를 턱으로 본다(눈물이 위로 흐르지 않게)
  const under = Math.min(...tear.map((e) => e.y)), lip = Math.min(...of(/_m_mouth$/).map((p) => p[1]), under - 0.03);
  return { tear, chin: low + 0.035 < under - 0.02 ? low : lip - 0.06, damp };
}

/** 관절 회전을 범위 안으로. lim: [[x 최소, 최대], [y …], [z …]] (도, 앞뒤·비틀기·옆). 범위 안이면 그대로 둔다 */
function limited(q, lim) {
  const e = new Euler().setFromQuaternion(new Quaternion(...q), 'YXZ'), v = [e.x, e.y, e.z].map((a) => a / D2R), w = v.map((a, i) => (lim[i] ? clamp(a, ...lim[i]) : a));
  return w.every((a, i) => Math.abs(a - v[i]) < 1e-6) ? q : euler(w).toArray();
}

function anchors(master) {
  const mean = (re) => {
    const pts = master.parts.filter((p) => re.test(p.name)).flatMap((p) => p.points);
    return pts.reduce((a, p) => a.add(V(p)), new Vector3()).multiplyScalar(1 / Math.max(pts.length, 1));
  };
  const joint = (s) => master.joints.find((j) => j.short === s);
  const headPts = master.parts.find((p) => /_m_head$/.test(p.name)).points;
  const bodyPart = master.parts.find((p) => /_m_(torso|body)$/.test(p.name));
  const axis = (i) => bodyPart.points.map((p) => p[i]);
  const bodyMid = V([0, 1, 2].map((i) => (Math.min(...axis(i)) + Math.max(...axis(i))) / 2));
  const bodyHalf = [0, 1, 2].map((i) => (Math.max(...axis(i)) - Math.min(...axis(i))) / 2);
  let eyeY = mean(/_m_eyes$/).y;
  for (let j = joint('head'); j; j = master.joints.find((x) => x.name === j.parent)) eyeY += j.t[1];
  const own = Object.fromEntries(Object.entries(master.contact ?? {}).map(([k, v]) => [k, Array.isArray(v) ? V(v) : { L: V(v.L), R: V(v.R) }])); // 등록 자료가 정한 접촉 자리(없으면 형상에서 잰다)
  return {
    ...faceMarks(master), joint, bodyJoint: bodyPart.joint.replace(`${master.prefix}_j_`, ''), bodyMid, bodyHalf, eyeHeight: eyeY,
    mouth: mean(/_m_mouth$/), eyes: mean(/_m_eyes$/), faceZ: Math.max(...master.parts.filter((p) => /_m_eyes$/.test(p.name)).flatMap((p) => p.points.map((q) => q[2]))),
    headTop: Math.max(...headPts.map((p) => p[1])), headHalf: Math.max(...headPts.map((p) => p[0])),
    hand: { L: mean(/_m_hand_L$/), R: mean(/_m_hand_R$/) },
    fore: Math.max(0, ...master.parts.filter((p) => /_m_forearm_R$/.test(p.name)).flatMap((p) => p.points.map((q) => q[2]))), // 아래팔 두께의 절반
    arm: Math.max(0, ...master.parts.filter((p) => /_m_upperarm_L$/.test(p.name)).flatMap((p) => p.points.filter((q) => q[1] < 0).map((q) => q[0]))), // 위팔 바깥면
    armTop: Math.max(0, ...master.parts.filter((p) => /_m_upperarm_L$/.test(p.name)).flatMap((p) => p.points.map((q) => q[1]))),
    palm: joint('wrist_R') ? { L: palmOf(master, 'L'), R: palmOf(master, 'R') } : null, // hands.js 의 REACH.palm 과 같은 길이
    crown: (z) => { const near = headPts.filter((p) => Math.abs(p[0]) < 0.1 && Math.abs(p[2] - z) < 0.07); return near.length ? Math.max(...near.map((p) => p[1])) : Math.max(...headPts.map((p) => p[1])); },
    ...own,
  };
}

// ── 손바닥 ── hands.js 의 palm 모양(엄지를 접은 손)에서 손바닥 면의 가운데와, 그 면이 팔 방향에서 기운 각도
const PALM_TILT = 0, SHRUG = 0.8, SHRUG_IN = 0.92, WIDEN = 26, TWIST = 14, LEAD = 5; // 어깨가 앞으로 나오는 한도(몸통 두께의 절반에 대한 비율)
const LUMBAR = 40, BALANCE = 0.3; // 척추만으로 숙이는 한도(도), 숙일 때 엉덩이가 뒤로 빠지는 거리(엉덩이에서 머리 끝까지 길이 비율)
const palmY = ({ over, long }) => -(over + 0.54 * (long - over)); // 보이는 손바닥의 가운데
function palmOf(master, side) {
  const pts = master.parts.find((p) => p.name.endsWith(`_m_hand_${side}`)).points, lim = (i) => [Math.min(...pts.map((p) => p[i])), Math.max(...pts.map((p) => p[i]))], [x0, x1] = lim(0), [z0, z1] = lim(2), out = (x1 - x0) / 2;
  return V([(x0 + x1) / 2 + (side === 'L' ? -1 : 1) * 0.33 * ((z1 - z0) / 2), palmY(openHand(master, side)), (z0 + z1) / 2]);
}
/** 세워서 드는 물건(컵·아이스크림)을 옆에서 감싸 쥐는 손목의 방향: 손가락은 finger 쪽, 물건의 축은 위로 */
function holdTurn(side, finger) {
  const y = V(finger).normalize().negate(), x = y.clone().cross(new Vector3(0, 1, 0)).normalize();
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, y, x.clone().cross(y)));
}
const UPRIGHT = /^(cup|icecream|umbrella|bottle|juice|trophy|flower|microphone)/;
/** 손가락이 finger, 손바닥이 normal 을 향하는 손목의 방향 */
function palmTurn(side, finger, normal) {
  const y = V(finger).normalize().negate(), n = V(normal), x = n.addScaledVector(y, -n.dot(y)).normalize().multiplyScalar(side === 'L' ? -1 : 1);
  return new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(x, y, x.clone().cross(y))).multiply(euler([0, 0, side === 'L' ? -PALM_TILT : PALM_TILT]));
}

/** refine: false 면 연기 단계의 바로잡기(팔·발·귀·눌림)를 건너뛴다. 연출 후보를 비교하거나 접촉 자리를 미리 볼 때 쓴다 */
/** 놀라거나 겁먹은 뒤 잠깐 얼어붙는다: 숨·버릇·떨림의 시계가 그동안 멈춘다 */
const FROZEN = { surprise: 0.34, scared: 0.22, flustered: 0.14 };
const thawed = (actor, T) => (actor.expressions ?? []).reduce((t, e) => (FROZEN[e.name] ? t - clamp(T - e.t - 0.08, 0, FROZEN[e.name]) : t), T);
const MOODS = { sad: -0.5, cry: -0.55, disappointed: -0.5, tired: -0.5, sulky: -0.35, scared: -0.3, happy: 0.22, playful: 0.2, angry: 0.28, satisfied: 0.12 };
const gaitMood = (morph) => clamp(Object.entries(morph).reduce((k, [n, w]) => k + (MOODS[n] ?? 0) * w, 1), 0.4, 1.3);

export function createEvaluator(scene, masters, registry, { refine = true } = {}) {
  if ((scene.meta.motion ?? 1) < 2) return createV1(scene, masters);
  connect(masters);
  if (scene.schema !== SCENE_SCHEMA) throw new Error(`schema must be ${SCENE_SCHEMA}`);
  const { fps, duration, width, height } = scene.meta;
  const frames = Math.round(fps * duration);
  const bg = backgroundOf(scene, registry), act = isActed(scene.world);

  // ── 자산·소품 목록 ────────────────────────────────────────────────────
  const chars = {};
  const motions = createMotions(registry.motions);
  for (const a of scene.actors) {
    const [id, version] = a.master.split('@');
    const m = masters.characters[CHAR_KEY[id]];
    if (!m) throw new Error(`unknown master ${id}`);
    if (version !== m.version) throw new Error(`${a.id}: master version ${version} != ${m.version}`);
    for (const c of a.clips) {
      if (c.action && !LIBRARY[id][c.action] && !(act && (hasKnees(m) ? HUMAN_ACTS : QUAD_ACTS)[c.action]) && !(isMotion(c.action) && isHumanoid(m) && motions.has(c.action))) throw new Error(`${a.id}: unknown action ${c.action}`);
      if (!(c.t1 > c.t0)) throw new Error(`${a.id}: clip ${c.action} needs t1 > t0`);
    }
    for (const e of a.expressions ?? []) if (!m.expressions.includes(e.name)) throw new Error(`${a.id}: unknown expression ${e.name}`);
    chars[a.id] = { id, master: m, anchors: anchors(m), rig: hasKnees(m) ? legRig(m) : null };
    if (scene.world?.film === 'cinematic' && !isRobot(CHAR_KEY[id])) { if (chars[a.id].rig) Object.assign(chars[a.id].rig, { natural: true, propped: proppedUp(m) }); else chars[a.id].quad = quadRig(m); } // 체형에 맞춘 걸음
    chars[a.id].lib = !act || isRobot(CHAR_KEY[id]) ? LIBRARY[id] : { ...LIBRARY[id], ...(hasKnees(m) ? HUMAN_ACTS : QUAD_ACTS) };
    const an = chars[a.id].anchors, shoulder = an.joint('shoulder_R');
    chars[a.id].wide = shoulder ? Math.max(0, an.headHalf + shoulder.t[0] + 0.15) * 165 : 0;
  }
  const props = new Map();
  for (const pl of bg?.placements ?? []) props.set(pl.id, { ...pl, track: [] });
  for (const p of scene.props ?? []) props.set(p.id, { ...(props.get(p.id) ?? {}), ...p, track: [...(p.track ?? [])] });
  for (const p of props.values()) {
    if (!registry.props[p.asset]) throw new Error(`${p.id}: unknown prop asset ${p.asset}`);
    p.track.sort((x, y) => (x.t0 ?? x.t) - (y.t0 ?? y.t));
  }
  const info = (p) => registry.props[p.asset];

  // ── 이동 궤적: dir/dist/speed → to, 소품 바라보기·따라가기 → 좌표 ──────────
  const release = new Map(), sims = new Map();
  const restState = (prop, T) => propState(prop, T, false);
  const actorsIn = scene.actors.map((a) => {
    let [x, z] = a.start.pos;
    const clips = a.clips.map((c) => {
      const out = { ...c };
      if (a.warps && out.to) { const past = a.warps.filter((w) => c.t0 >= w.t - 1e-9); out.to = [0, 1].map((i) => out.to[i] - past.reduce((s, w) => s + w.by[i], 0)); }
      // sync: 관성이 붙는 걸음은 지연(2/ω)만큼 일찍 출발해 지정한 시각에 도착한다(상호작용 동기화용)
      if (c.sync && isGait(c.action) && chars[a.id].rig) {
        const lead = Math.min(c.t0, 2 / (c.action === 'run' ? 5 : 6.5));
        out.t0 = c.t0 - lead; out.t1 = c.t1 - lead;
      }
      if (c.dist !== undefined && !c.to) {
        const dir = c.dir ?? a.start.yaw ?? 0;
        out.to = [x + Math.sin(dir * D2R) * c.dist, z + Math.cos(dir * D2R) * c.dist];
      }
      if (out.to && c.speed) out.t1 = out.t0 + Math.hypot(out.to[0] - x, out.to[1] - z) / c.speed;
      if (out.to) [x, z] = out.to;
      else if (isMotion(c.action) && !c.follow) { // 동작이 스스로 이동한다
        const way = (t) => motions.path(chars[a.id].master, c.action, held(c, t)[0] * (c.rate ?? 1)), base = c.skip ? way(0) : null;
        out.path = base ? (t) => { const p = way(t), k = 1 - Math.min(1, t / 0.5); return { x: p.x - base.x * k, z: p.z - base.z * k, yaw: p.yaw - base.yaw * k }; } : way;
      }
      else if (PATHS[c.action] && LIBRARY[chars[a.id].id][c.action]) out.path = (t) => PATHS[c.action](t, c);
      if (typeof c.face === 'string' && c.face.startsWith('prop:')) {
        const s = restState(props.get(c.face.slice(5)), c.t0);
        out.face = [s.p[0], s.p[2]];
      }
      return out;
    });
    return { ...a, clips };
  });
  const extra = {};
  for (const p of props.values()) {
    extra[p.id] = Array.from({ length: frames }, (_, f) => { const s = restState(p, f / fps); return { x: s.p[0], z: s.p[2], yaw: 0, dist: 0, speed: 0 }; });
  }
  const traj = trajectories({ ...scene, actors: actorsIn }, frames, fps, extra);
  // 무릎 MASTER: 걷기·달리기의 출발과 멈춤에 가속·감속(관성)을 준다
  const movingClip = (a, T) => [...a.clips].reverse().find((k) => (k.to || k.follow) && T >= k.t0 - 1e-9);
  for (const a of actorsIn) if (chars[a.id].rig) inertia(traj[a.id], fps, (T) => {
    const clip = movingClip(a, T), action = clip?.action;
    if (action === 'drive' && !a.clips.some((k) => PATHS[k.action] && T >= k.t0 - 1e-9 && T < k.t1)) return clip.soft ?? 5.5;
    return isGait(action) ? (action === 'run' ? 5 : 6.5) : 0; // 달리기는 더 천천히 붙고 더 길게 밀려난다
  });
  // 탑승(actor.ride): 타고 있는 동안의 위치와 방향은 태운 쪽을 따른다. 정확한 자리는 actorAt 이 태운 쪽의 자세로 정한다
  const HOP = 0.55; // 뛰어오르고 내리는 시간
  const rideAt = (actor, T) => {
    const r = actor.ride?.find((k) => T >= k.t0 - 1e-9 && T < k.t1 + HOP);
    if (!r) return null;
    const up = clamp((T - r.t0) / HOP), down = clamp((T - r.t1) / HOP);
    return { on: r.on, w: ease(up) * (1 - ease(down)), arc: (r.at === 'arms' ? 0.06 : scene.world ? 0.95 : 0.42) * (bump(up) + bump(down)), ...(r.at ? { at: r.at } : {}) };
  };
  const seated = new Set();
  const seatRows = (a) => { // 태운 쪽을 먼저 정한다(겹쳐 타기)
    if (!a?.ride || seated.has(a.id)) return;
    seated.add(a.id);
    for (const r of a.ride) seatRows(actorsIn.find((o) => o.id === r.on));
    traj[a.id].forEach((row, f) => {
      const r = rideAt(a, f / fps);
      if (!r) return;
      const lead = traj[r.on][f];
      Object.assign(row, { x: lerp(row.x, lead.x, r.w), z: lerp(row.z, lead.z, r.w), yaw: row.yaw + r.w * ((((lead.yaw - row.yaw) % 360) + 540) % 360 - 180), speed: 0 });
    });
  };
  actorsIn.forEach(seatRows);
  /** 궤적의 앞뒤 가속(m/s²)·회전(도/s)·빠르기: 주행과 탑승 자세가 쏠리는 양 */
  const drift = (id, f) => {
    const rows = traj[id], at = (k) => rows[clamp(k, 0, frames - 1)], head = at(f).yaw * D2R;
    const v = (k) => ((at(k + 1).x - at(k - 1).x) * Math.sin(head) + (at(k + 1).z - at(k - 1).z) * Math.cos(head)) * fps * 0.5;
    return { accel: ((v(f + 2) - v(f - 2)) * fps) / 4, turn: ((at(f + 2).yaw - at(f - 2).yaw) * fps) / 4, speed: Math.abs(v(f)) };
  };
  // 걸음 위상은 이어지는 이동 클립 사이에서 끊기지 않게 누적 거리를 쓴다(2프레임 넘게 멈추면 새로 시작)
  for (const a of actorsIn) {
    let dist = 0, still = 0;
    for (const row of traj[a.id]) {
      const step = row.speed / fps;
      still = step > 0.002 ? 0 : still + 1;
      if (still > 2) dist = 0;
      row.dist = dist += step;
    }
  }

  // 벽과 가구: 이어진 배경이 있으면 물건이 있는 쪽의 벽만 부딪힌다. 가구 충돌은 scene.world 장면에서만 계산한다
  const wallsNear = (x) => (bg?.zones ? bg.walls.filter((w) => Math.abs(w.point[0] - x) < 30) : bg?.walls ?? []);
  let boxes = null;
  const solids = (self) => {
    if (!scene.world) return [];
    boxes ??= solidBoxes([...props.values()].filter((p) => !p.track.some((ev) => ev.attach || ev.physics)), registry);
    return boxes.filter((b) => b.id !== self.id);
  };

  // 연기 장면의 공은 캐릭터의 몸에 튕긴다: 이동 궤적을 따라가는 원기둥. 쓰러지거나 탄 캐릭터는 세지 않는다
  const bodiesFrom = (t0) => actorsIn.map((a) => {
    const an = chars[a.id].anchors, quad = !isHumanoid(chars[a.id].master), row = traj[a.id], k = chars[a.id].master.size ?? 1, r = quad ? 0.25 * k : an.bodyHalf[0] * 0.92, h = quad ? 0.62 * k : an.eyeHeight * 1.1;
    return (s) => {
      const x = (t0 + s) * fps, i = clamp(Math.floor(x), 0, frames - 1), j = Math.min(frames - 1, i + 1), u = clamp(x - i), p = row[i], q = row[j], T = i / fps;
      if (a.clips.some((k) => /^(fall|tumble|lie)$|m_fall|m_slip|m_rug/.test(k.action ?? '') && T >= k.t0 + 0.3 && T < k.t1) || a.ride?.some((k) => T >= k.t0 && T < k.t1)) return null;
      return { id: a.id, x: lerp(p.x, q.x, u), z: lerp(p.z, q.z, u), vx: (q.x - p.x) * fps, vz: (q.z - p.z) * fps, r, h };
    };
  });
  /** 공이 누구 몸에 언제 맞았나(연출이 반응을 붙인다) */
  const hitsOf = (id) => { propAt(id, frames - 1); return [...sims].filter(([k]) => k.startsWith(`${id}:`) && !k.endsWith(':f')).flatMap(([k, v]) => { const ev = props.get(id).track[+k.split(':')[1]]; return (v.hits ?? []).map((h) => ({ ...h, t: h.t + (ev.t0 ?? ev.t) })); }); };

  // ── 소품 상태 ────────────────────────────────────────────────────────
  function propState(prop, T, resolveAttach = true) {
    let p = [...(prop.pos ?? [0, -20, 0])], rot = [0, prop.yaw ?? 0, 0], q = null;
    let visible = prop.visible ?? true, open = prop.open ?? 0, attach = null, squash = null, center = null, look = null, level;
    const bites = [];
    const hide = new Set(prop.hide ?? []);
    for (const [i, ev] of prop.track.entries()) {
      const t0 = ev.t0 ?? ev.t, t1 = ev.t1 ?? t0;
      if (T < t0 - 1e-9) break;
      const u = t1 > t0 ? clamp((T - t0) / (t1 - t0)) : 1;
      if (ev.open) open = lerp(ev.open[0], ev.open[1], ease(u));
      if (ev.set) { p = [...ev.set]; q = null; center = null; }
      if (ev.rotation) { rot = ev.rotation; q = null; }
      if (ev.visible !== undefined) visible = ev.visible;
      if (ev.bite) bites.push([...ev.bite.slice(0, 3), ev.bite[3] * clamp((T - t0) / 0.08)]);
      if (ev.state) look = stateAt(prop.track.filter((k) => k.state).map((k) => ({ t: k.t0 ?? k.t, set: k.state, blend: k.blend })), T);
      if (ev.squash) squash = { node: ev.squash.node, v: lerp(ev.squash.range[0], ev.squash.range[1], ease(u)) };
      if (ev.level) level = lerp(ev.level[0], ev.level[1], u);
      for (const n of ev.hide ?? []) hide.add(n);
      for (const n of ev.show ?? []) hide.delete(n);
      if (ev.attach) {
        if (!resolveAttach) continue;
        if (T < t1 - 1e-9) attach = ev;
        else {
          const key = `${prop.id}:${i}${raw ? '' : ':f'}`;
          if (!release.has(key)) {
            const f = Math.max(0, Math.ceil(t1 * fps - 1e-9) - 1);
            release.set(key, attached(prop, ev, actorAt(ev.attach.actor, f), f / fps, q ?? euler(rot).toArray()));
          }
          p = [...release.get(key).p]; q = release.get(key).q;
        }
      }
      if (ev.physics && resolveAttach) { // 놓은 위치를 알아야 하므로 부착을 푸는 계산에서만
        // 직전 상태(놓은 위치)에서 시작해 t1 까지 계산하고, 그 뒤에는 멈춘 자리에 남는다
        const key = `${prop.id}:${i}${raw ? '' : ':f'}`;
        if (!sims.has(key)) sims.set(key, simulate(p, q ?? euler(rot).toArray(), ev.physics, t1 - t0, fps, wallsNear(p[0]), solids(prop), ev.physics.bodies ? bodiesFrom(t0) : []));
        const sim = sims.get(key).frames, s = sim[Math.max(0, Math.min(sim.length - 1, Math.round((T - t0) * fps)))];
        p = [...s.p]; q = s.q; center = s.center;
      }
      if (ev.move) {
        const k = ev.ease === 'linear' ? u : ease(u);
        p = p.map((v, j) => lerp(v, ev.move[j], k));
        p[1] += (ev.arc ?? 0) * 4 * u * (1 - u);
        if (ev.roll) { rot = [rot[0] + ev.roll * k, rot[1], rot[2]]; q = null; }
      }
    }
    const quat = q ?? euler(rot).toArray();
    const state = { p, q: quat, visible, open, hide: [...hide] };
    if (squash) state.squash = squash;
    if (level !== undefined) state.level = level;
    if (bites.length) state.bites = bites;
    if (look) state.look = look;
    if (center && !attach) state.center = center;
    if (attach) {
      const held = attached(prop, attach, actorAt(attach.attach.actor, Math.round(T * fps)), T, quat);
      // 잡는 순간의 작은 위치 차이는 짧게 이어 준다
      const k = attach.blend === 0 || !prop.pos ? 1 : ease((T - attach.t0 + 1 / fps) / (attach.blend ?? 0.14));
      Object.assign(state, held, { attach: attach.attach });
      if (k < 1 && p[1] > -5) {
        state.p = p.map((v, i) => lerp(v, held.p[i], k));
        state.q = new Quaternion(...quat).slerp(new Quaternion(...held.q), k).toArray();
      }
    }
    if (resolveAttach) {
      const bite = prop.track.find((ev) => ev.keepSpin && ev.attach?.at === 'mouth' && T >= ev.t0 - 1e-9 && T < ev.t1 + 0.4);
      if (bite && (!attach || attach === bite)) clearBall(state, prop, bite.attach.actor, T);
    }
    return state;
  }

  // ── 끼워 잡기(world.look 'studio'): 납작한 소품을 C자 손의 틈에 끼운다. 손목을 돌려 손 구멍을 소품 옆면에 맞춘다 ──
  const slotFor = (prop) => (isStudio(scene.world) ? info(prop).slot : null);
  /** 끼워 잡은 소품의 방향. eat 0: 앞으로 든 자세, 1: 끝이 입을 향한 자세(손은 얼굴 앞 바깥쪽) */
  const slotQuat = (slot, side, yaw, head, eat) => {
    const s = side === 'L' ? -1 : 1, bite = head.clone().multiply(euler([0, s * slot.eat[0], 0])).multiply(euler([-slot.eat[1], 0, 0]));
    return yaw.clone().slerp(bite, eat);
  };
  /** 그 소품을 끼운 손목의 방향: 손가락 틈 → 소품 앞(+z), 엄지 쪽 → 소품 위(+y) */
  const slotWrist = (q, side) => {
    const s = side === 'L' ? -1 : 1, open = V([0.24 * s, -1, 0]).normalize(), thumb = V([s, 0.24, 0]).normalize(), cross = open.clone().cross(thumb);
    const local = new Matrix4().makeBasis(open, thumb, cross), z = V([0, 0, 1]), y = V([0, 1, 0]);
    return q.clone().multiply(new Quaternion().setFromRotationMatrix(new Matrix4().makeBasis(z, y, z.clone().cross(y)).multiply(local.transpose())));
  };

  /** 입에 문(또는 막 놓은) 공이 머리·몸통에 2cm 넘게 파고들면 그만큼 밖으로 밀어낸다. 바닥에서 집을 때와 고개가 갑자기 움직일 때 */
  function clearBall(state, prop, actorId, T) {
    const c = chars[actorId], r = info(prop).size[1] / 2, up = new Vector3(0, r, 0).applyQuaternion(new Quaternion(...state.q)), center = V(state.p).add(up), from = center.clone();
    const world = actorAt(actorId, Math.round(T * fps)).world;
    c.solid ??= c.master.parts.filter((x) => /_m_(head|torso|body)$/.test(x.name)).map((x) => ({ joint: x.joint, lo: [0, 1, 2].map((i) => Math.min(...x.points.map((q) => q[i]))), hi: [0, 1, 2].map((i) => Math.max(...x.points.map((q) => q[i]))) }));
    for (let n = 0; n < 6; n++) {
      for (const b of c.solid) {
        const v = center.clone().applyMatrix4(world[b.joint].clone().invert()), near = V([0, 1, 2].map((i) => clamp(v.getComponent(i), b.lo[i], b.hi[i]))), d = v.clone().sub(near), gap = d.length();
        if (gap < 1e-6 || gap >= r - 0.02) continue;
        const out = d.divideScalar(gap).transformDirection(world[b.joint]), flat = Math.hypot(out.x, out.z);
        if (center.y + out.y * (r - 0.02 - gap) < r && flat > 1e-6) out.set(out.x / flat, 0, out.z / flat).divideScalar(Math.max(0.35, flat)); // 바닥에 있으면 옆으로만 밀린다
        center.addScaledVector(out, r - 0.02 - gap);
      }
      center.y = Math.max(r, center.y);
    }
    if (center.distanceTo(from) < 1e-6) return;
    state.p = center.clone().sub(up).toArray();
    if (state.center) state.center = center.toArray();
  }

  /** 손잡이가 한쪽에 달린 컵: 드는 손과 반대쪽에 손잡이가 있으면 반 바퀴 돌려 든다 */
  const turned = (prop, side) => act && UPRIGHT.test(prop.asset) && (info(prop).grip?.[0] ?? 0) * (side === 'L' ? 1 : -1) < -0.03;
  function attached(prop, ev, st, T, spin) {
    const c = chars[ev.attach.actor], an = c.anchors, m = st.world;
    const grip = V(info(prop).grip ?? [0, info(prop).size[1] / 2, 0]);
    const yaw = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), st.yaw * D2R);
    const tilt = euler(ev.tilt ?? [0, 0, 0]);
    let q = yaw.clone().multiply(tilt), p;
    const at = ev.attach.at ?? 'hand_R';
    const J = (s) => m[`${c.master.prefix}_j_${s}`];
    if (at === 'mouth') {
      q = new Quaternion().setFromRotationMatrix(J('head')).multiply(tilt);
      p = an.mouth.clone().add(V([0, -0.01, 0.06])).applyMatrix4(J('head')).sub(grip.applyQuaternion(q));
    } else if (at === 'eyes' || at === 'forehead') { // 쓴 안대: 머리를 따라 돌고, 눈 앞면에 맞춰 크기를 정한다
      const k = (an.faceZ + 0.008) / MASK.radius;
      q = new Quaternion().setFromRotationMatrix(J('head'));
      return { p: V([an.eyes.x, an.eyes.y - MASK.eye * k + (at === 'forehead' ? 0.16 * k : 0), 0]).applyMatrix4(J('head')).toArray(), q: q.toArray(), scale: k };
    } else if (at === 'both') {
      // 양손으로 감싼 소품은 두 손의 가운데를 따라간다
      const l = an.hand.L.clone().applyMatrix4(J('wrist_L')), r = an.hand.R.clone().applyMatrix4(J('wrist_R'));
      p = l.add(r).multiplyScalar(0.5).sub(new Vector3(0, ev.gripHeight ?? 0.06, 0));
    } else if (at === 'front') { // 밀고 당기는 물건: 몸 앞에 붙어 함께 움직인다
      const r = m[c.master.joints[0].name];
      const base = new Vector3().setFromMatrixPosition(r);
      return { p: V(ev.rel).applyQuaternion(yaw).add(V([base.x, 0, base.z])).toArray(), q: yaw.clone().multiply(euler([0, ev.spin ?? 0, 0])).toArray() };
    } else if (at === 'chest') {
      p = V(ev.offset ?? [0, 0.2, 0.55]).applyMatrix4(J('torso')).sub(new Vector3(0, grip.y, 0));
    } else {
      const side = at.endsWith('L') ? 'L' : 'R';
      if (st.slot?.[side]) { q = st.slot[side].clone(); grip.copy(V(slotFor(prop).grip)); }
      else if (turned(prop, side)) q.multiply(new Quaternion(0, 1, 0, 0)); // 손잡이가 든 손 쪽으로 오게 돌려 든다
      p = an.hand[side].clone().applyMatrix4(J(`wrist_${side}`)).sub(grip.applyQuaternion(q));
    }
    if (ev.offset && at !== 'chest') p.add(V(ev.offset).applyQuaternion(yaw));
    if (ev.keepSpin && spin) { // 둥근 것: 중심만 옮기고 방향은 잡기 전 그대로
      const r = info(prop).size[1] / 2, up = new Vector3(0, r, 0), was = new Quaternion(...spin);
      // 입에 문 공은 고개를 숙여도 얼굴에 2cm 만 눌리게, 입에서 고개 방향으로 반지름만큼 앞에 둔다. 눈을 가리지 않게 입보다 조금 아래를 문다
      const center = at === 'mouth' ? an.mouth.clone().add(V([0, -r / 2, r - 0.02])).applyMatrix4(J('head')) : up.clone().applyQuaternion(q).add(p);
      p = center.sub(up.applyQuaternion(was));
      q = was;
    }
    p.y = Math.max(0, p.y);
    return { p: p.toArray(), q: q.toArray() };
  }

  // ── 자세 ───────────────────────────────────────────────────────────
  const carried = (actorId, T) => {
    const out = [];
    for (const prop of props.values()) {
      for (const ev of prop.track) if (ev.attach?.actor === actorId && T >= ev.t0 - 1e-9 && T < ev.t1 - 1e-9) out.push({ prop, ev });
    }
    return out;
  };

  function composePose(actor, T, f) {
    const c = chars[actor.id], lib = c.lib, tr = traj[actor.id][f];
    const base = { T, t: T, dur: 1, dist: tr.dist, speed: tr.speed, params: {}, rig: c.rig, ...(c.master.stride ? { stride: c.master.stride } : {}), ...(c.quad ? { quad: c.quad, cruise: tr.cruise ?? tr.speed } : {}) }; // stride: 등록한 네발 캐릭터의 다리 길이와 흔드는 폭
    const owned = {}; let legOwner = 0, footOwner = 0; // 동작이 직접 정한 채널·다리의 비중(걸음이 그만큼 물러난다)
    const acc = {}, ik = { L: [], R: [] }, mocap = [];
    const add = (pose, w, scale = 1) => {
      for (const [k, v] of Object.entries(pose)) {
        if (Array.isArray(v)) acc[k] = [0, 1, 2].map((i) => lerp(acc[k]?.[i] ?? 0, v[i] * scale, w));
        else if (typeof v === 'number') acc[k] = lerp(acc[k] ?? 0, v * (UNSCALED.has(k) ? 1 : scale), w);
      }
      for (const k of Object.keys(acc)) {
        if (k in pose) continue;
        acc[k] = Array.isArray(acc[k]) ? acc[k].map((x) => x * (1 - w)) : acc[k] * (1 - w);
      }
    };
    add(lib.idle(base), 1);

    // 들고 있는 소품에 맞춘 팔 자세(동작이 지정하면 그쪽이 우선). 놓은 뒤에는 서서히 푼다. 던지기 중에는 쓰지 않는다.
    if (c.anchors.joint('shoulder_R')) {
      const throwing = actor.clips.filter((k) => k.action === 'throw').reduce((m, k) => Math.max(m, ease((T - k.t0 + 0.2) / 0.25) * (1 - ease((T - k.t1) / 0.3))), 0);
      for (const prop of props.values()) {
        for (const ev of prop.track) {
          if (ev.attach?.actor !== actor.id || T < ev.t0 - 1e-9 || T >= ev.t1 + 0.35) continue;
          // 같은 소품이 이어서 다시 붙는 구간은 끊김 없이 유지
          const next = prop.track.some((n) => n !== ev && n.attach?.actor === actor.id && Math.abs(n.t0 - ev.t1) < 0.02);
          const prevSame = prop.track.some((n) => n !== ev && n.attach?.actor === actor.id && Math.abs(n.t1 - ev.t0) < 0.02);
          const out = T < ev.t1 ? 1 : next ? 0 : 1 - ease((T - ev.t1) / 0.35);
          const w = (prevSame || (ev.keepSpin && ev.t0 <= 0) ? 1 : ease((T - ev.t0) / 0.3)) * out * (1 - throwing); // 처음부터 든 공은 첫 프레임부터 손에
          if (w <= 1e-3 || (next && T >= ev.t1)) continue;
          if (ev.attach.at === 'both' || ev.attach.at === 'chest') {
            const half = info(prop).size[0] / 2 + (ev.keepSpin ? 0.09 : 0.01), off = ev.keepSpin ? [0, 0.16, 0.56] : ev.offset ?? [0, 0.16, 0.56]; // 둥근 것은 손 두께만큼 벌린다
            ik.L.push({ local: [half, off[1], off[2]], w });
            ik.R.push({ local: [-half, off[1], off[2]], w });
          } else if (ev.attach.at?.startsWith('hand')) {
            const side = ev.attach.at.endsWith('L') ? 'L' : 'R';
            const [x, y, z] = ev.keepSpin ? [0.47, 0.27, 0.46] : [0.4, 0.22, 0.42]; // 공은 몸에서 조금 더 떼어 든다
            const wrap = act && c.rig && UPRIGHT.test(prop.asset) && !slotFor(prop); // 세워 드는 물건은 옆에서 감싸 쥔다
            ik[side].push({ local: [side === 'L' ? x : -x, y, wrap ? Math.max(z, c.anchors.bodyHalf[2] + c.anchors.fore + 0.12) : z], w, ...(wrap ? { palm: { hold: true, finger: [side === 'L' ? -0.55 : 0.55, 0.05, 1], body: true } } : {}) });
          }
        }
      }
    }

    for (const clip of actor.clips) {
      if (!clip.action) continue;
      if (c.rig && isGait(clip.action)) continue; // 아래에서 걸음 계획(loco)으로 더한다
      // 무릎 MASTER: 앞 동작이 끝 자세를 남기는 연결(앉기→일어서기, 넘어지기→일어나기)은 되돌아가지 않고 바로 잇는다
      const joined = c.rig && (clip.action === 'standup' || clip.action === 'getup') && actor.clips.some((k) => /^(sit|sitlaugh|fall)$/.test(k.action) && Math.abs(k.t1 - clip.t0) < 0.05);
      const climbed = clip.action === 'stairs';
      // 계단은 선 자세에서 시작하므로 바로 잇는다(섞으면 디딘 발이 몸을 따라 끌린다)
      const fadeIn = clip.fadeIn ?? (joined || climbed ? 0.001 : FADE), fadeOut = clip.fadeOut ?? (clip.action === 'wave' ? 0.42 : 0.26);
      // 시작·종료 자세: startPose 에서 출발해 동작으로 섞이고, endPose 로 끝나 다음 동작까지 유지한다
      let end = 0;
      if (clip.endPose && T >= clip.t1 - fadeIn) {
        const next = actor.clips.reduce((m, k) => (k !== clip && k.action && k.t0 >= clip.t1 - 1e-9 ? Math.min(m, k.t0) : m), Infinity);
        end = ease((T - (clip.t1 - fadeIn)) / fadeIn) * (T > next ? 1 - ease((T - next) / fadeIn) : 1);
      }
      const still = (id) => {
        if (!lib[id]) throw new Error(`unknown pose action ${id}`);
        return lib[id]({ ...base, t: 1.2, dur: 2, params: {} });
      };
      if (end > 0) add(still(clip.endPose), end, 1);
      if (clip.startPose && T >= clip.t0 && T < clip.t0 + fadeIn) add(still(clip.startPose), 1 - ease((T - clip.t0) / fadeIn), 1);
      if (T < clip.t0 - 1e-9 || T >= clip.t1 + fadeOut) continue;
      let local = Math.min(T, clip.t1) - clip.t0, dur = clip.t1 - clip.t0;
      const rate = clip.rate ?? 1; // rate: 동작 배속
      if (clip.pause || clip.skip) [local, dur] = held(clip, local);
      if (clip.over && isMotion(clip.action) && act) { // 앉은 채 하는 연기: 등록된 동작의 상체만 쓴다
        const w = ease((T - clip.t0) / 0.3) * (T > clip.t1 ? 1 - ease((T - clip.t1) / 0.3) : 1), m = motions.pose(c.master, clip.action, local * rate, clip.intensity);
        mocap.push({ q: Object.fromEntries(Object.entries(m.q).filter(([k]) => /^(torso|head|shoulder|elbow|wrist)/.test(k))), w, free: {} });
        continue;
      }
      if (clip.over && lib[clip.action]) { // 앉거나 걷는 중에 상체만 더하는 동작: 다리·골반은 하던 대로 둔다
        const w = ease((T - clip.t0) / fadeIn) * (T > clip.t1 ? 1 - ease((T - clip.t1) / fadeOut) : 1), up = lib[clip.action]({ ...base, t: local * rate, dur: dur * rate, params: clip });
        for (const [k, v] of Object.entries(up)) if (/^(torso|head|shoulder|elbow|wrist)/.test(k)) { acc[k] = [0, 1, 2].map((i) => lerp(acc[k]?.[i] ?? 0, v[i], w)); owned[k] = Math.max(owned[k] ?? 0, w); }
        for (const [side, spec] of Object.entries(up.ik ?? {})) ik[side].push({ ...(spec.at ? { local: spec.at, ...(spec.fit ? { fit: true } : {}) } : spec), w: spec.w * w });
        if (clip.target?.path) ik[clip.hand].push({ target: clip.target, clip, side: clip.hand, w: ease((T - clip.t0) / (dur * clip.contact)) * w, bend: true }); // 일어서는 중에 맞잡은 손
        continue;
      }
      const w = ease((T - clip.t0) / fadeIn) * (T > clip.t1 ? 1 - ease((T - clip.t1) / fadeOut) : 1) * (1 - end);
      if (climbed && T >= clip.t1) continue; // 끝 자세는 선 자세와 같고 높이는 floorHeight 가 잇는다
      let travel;
      if (climbed) {
        const from = traj[actor.id][Math.max(0, Math.round(clip.t0 * fps) - 1)];
        travel = Math.hypot(tr.x - from.x, tr.z - from.z);
      }
      let pose;
      if (isMotion(clip.action)) {
        const from = clip.to || clip.follow ? traj[actor.id][Math.max(0, Math.round(clip.t0 * fps) - 1)] : null;
        const along = from && motions.get(c.master, clip.action).mode === 'loco';
        const m = motions.pose(c.master, clip.action, along ? motions.timeAt(c.master, clip.action, Math.hypot(tr.x - from.x, tr.z - from.z)) : local * rate, clip.intensity);
        pose = { lift: m.lift, hands: m.hands };
        // 누운 방향을 맞춰 일어나는 동작(turnBy)이 이어지면 그만큼 되돌려, 바닥의 몸이 갑자기 돌지 않게 한다
        const next = T >= clip.t1 && actor.clips.find((k) => k.turnBy && Math.abs(k.t0 - clip.t1) < 0.05 && T >= k.t0 - 1e-9);
        if (next) m.q.body.premultiply(new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), -next.turnBy * D2R));
        mocap.push({ q: m.q, w, free: {} });
        const beat = act && c.lib.clap && CLAPS[clip.action]; // 가져온 박수 동작은 몸집이 달라 두 손이 만나지 않는다. 손은 박수 자세로 맞춘다
        if (beat) pose.ik = c.lib.clap({ ...base, t: local * rate * beat, dur: dur * rate * beat, params: clip }).ik;
      } else {
        pose = lib[clip.action]({ ...base, t: local * rate, dur: dur * rate, params: clip, travel, ...(DRIFTS.has(clip.action) ? { drift: drift(actor.id, f) } : {}) });
        // 머리가 어깨보다 넓은 캐릭터는 든 손이 머리카락에 가리지 않게 더 벌린다
        if (clip.action === 'wave' && c.wide && pose.shoulder_R) pose = { ...pose, shoulder_R: pose.shoulder_R.map((v, i) => (i === 2 ? v + c.wide * clamp(local / 0.42) : v)) };
        // 뒤에 얹은 동작(손 흔들기 등)이 정한 관절은 그 동작이 맡는다
        for (const m of mocap) for (const k of Object.keys(pose)) m.free[k] = Math.max(m.free[k] ?? 0, w);
      }
      // 앉은 채로 손만 뻗을 때(집기·내려놓기)는 앉은 자세를 그대로 둔다
      const perched = act && !Object.keys(pose).length && actor.clips.some((k) => k !== clip && /^(sit|lounge)/.test(k.action ?? '') && T >= k.t0 && T < k.t1);
      if (!perched) add(pose, w, clip.intensity ?? 1);
      // 먼저 시작한 동작이 마무리되는 중에 걸음이 시작되면 발과 팔은 걸음이 바로 넘겨받는다
      // (섞으면 디딘 발이 끌리고, 상체가 잠깐 서 있는 것처럼 보인다)
      const legs = LEG_OWNERS.has(clip.action) || isMotion(clip.action);
      const handover = legs && tr.loco && clip.t0 < tr.loco.from - 1e-9 && T >= clip.t1 - 0.2;
      if (!handover) for (const key of Object.keys(pose)) owned[key] = Math.max(owned[key] ?? 0, w);
      if (legs) {
        legOwner = Math.max(legOwner, w);
        if (!handover) footOwner = Math.max(footOwner, w);
      }
      for (const [side, spec] of Object.entries(pose.ik ?? {})) {
        if (clip.target && side === (clip.hand ?? 'R')) continue;
        ik[side].push({ ...(spec.at ? { local: spec.at, ...(spec.fit ? { fit: true } : {}) } : spec), w: spec.w * w * Math.min(1, clip.intensity ?? 1) });
      }
      if (clip.target) {
        const u = (T - clip.t0) / dur, at = clip.contact ?? 0.5;
        const reach = u < at ? ease(u / at) : clip.hold ? 1 : 1 - ease((u - at) / Math.max(1 - at, 1e-6));
        const hold = T > clip.t1 ? 1 - ease((T - clip.t1) / fadeOut) : 1;
        for (const side of clip.hand === 'both' ? ['L', 'R'] : [clip.hand ?? 'R']) {
          ik[side].push({ target: clip.target, clip, side, w: reach * hold, bend: clip.action !== 'point' });
        }
        // 예비 동작: 뻗기 직전에 몸을 아주 조금 뒤로 당긴다
        if (act && c.rig && clip.action === 'putdown') acc.torso = [0, 1, 2].map((i) => (acc.torso?.[i] ?? 0) - (i ? 0 : 5 * bump(u / Math.min(0.4, at))));
      }
    }

    if (c.rig) {
      const legW = 1 - legOwner;
      if (tr.loco && (legW > 1e-3 || footOwner < 1)) {
        for (const [k, v] of Object.entries(tr.loco.legs)) acc[k] = lerp(acc[k] ?? 0, v, /^g[zyp]/.test(k) ? 1 - footOwner : legW);
        const swing = act ? gaitMood(morphWeights(actor, c.master, T)) : 1;
        for (const [k, v] of Object.entries(tr.loco.upper)) {
          const by = c.rig.natural && /shoulder|elbow/.test(k) ? beside(actor, f, k.at(-1)) * (1 - tr.loco.run) : 0, w = (1 - footOwner) * (1 - (owned[k] ?? 0)) * (/shoulder/.test(k) ? swing : 1) * (1 - 0.8 * by); // 신나면 크게, 풀이 죽으면 작게 흔든다
          acc[k] = [0, 1, 2].map((i) => (acc[k]?.[i] ?? 0) + v[i] * w);
          if (by && /shoulder/.test(k)) acc[k][2] += (k.endsWith('L') ? -7 : 7) * by * w;
        }
      }
      if (act && !tr.loco) { // 출발 준비: 걸음이 시작되기 몇 프레임 앞에서 무게를 옮기며 첫발을 뗀다(첫 프레임에 다리가 확 접히지 않게)
        const row = traj[actor.id]; let n = 1; while (n <= LEAD && !row[f + n]?.loco) n++;
        const w = n <= LEAD ? ease(1 - n / (LEAD + 1)) * legW * (1 - footOwner) : 0, go = row[f + n]?.loco;
        if (w > 1e-3) {
          for (const [k, v] of Object.entries(go.legs)) acc[k] = lerp(acc[k] ?? 0, v, w);
          for (const [k, v] of Object.entries(go.upper)) { const u = w * (1 - (owned[k] ?? 0)); acc[k] = [0, 1, 2].map((i) => (acc[k]?.[i] ?? 0) + v[i] * u); }
          acc.torso = [(acc.torso?.[0] ?? 0) - 3.5 * Math.sin(Math.PI * w) * clamp((row[Math.min(frames - 1, f + n + 8)].speed - 0.8) / 1.6, 0.25, 1), acc.torso?.[1] ?? 0, acc.torso?.[2] ?? 0]; // 달려나가기 전에는 몸을 살짝 뒤로 뺀다
        }
      }
      // 무게중심: 빨라질 때 앞으로, 멈출 때 뒤로 기운다(걸음 중에는 planSteps 가 골반부터 기울인다)
      const prev = traj[actor.id][Math.max(f - 1, 0)], lean = tr.loco ? 0 : clamp((tr.speed - prev.speed) * scene.meta.fps * 1.3, -8, 8) * legW;
      // 가만히 있어도 숨 쉬는 만큼은 움직인다
      const Tz = act ? thawed(actor, T) : T, breath = Math.sin(Tz * TAU * 0.34);
      const more = { torso: [lean + 0.9 * breath, 0, 0], head: [-0.5 * lean - 0.6 * breath, 0.7 * Math.sin(Tz * TAU * 0.17), 0], shoulder_L: [0, 0, 0.9 * breath], shoulder_R: [0, 0, -0.9 * breath] };
      for (const [k, v] of Object.entries(more)) acc[k] = [0, 1, 2].map((i) => (acc[k]?.[i] ?? 0) + v[i]);
    }

    const cold = c.rig ? stateAt(actor.state, T)?.cold ?? 0 : 0;
    if (cold > 0.05) { // 추위: 몸을 웅크리고 떤다
      const s = Math.sin(T * TAU * 9) * cold;
      for (const [k, v] of Object.entries({ torso: [9 * cold, 0, 0.7 * s], head: [4 * cold, 0, -0.9 * s], shoulder_L: [2 * s, 0, 0], shoulder_R: [-2 * s, 0, 0] })) acc[k] = [0, 1, 2].map((i) => (acc[k]?.[i] ?? 0) + v[i]);
      if (!legOwner && !ik.L.length && !ik.R.length) { ik.L.push({ local: [-0.1, 0.36, 0.34], w: ease((cold - 0.3) / 0.4) }); ik.R.push({ local: [0.1, 0.3, 0.37], w: ease((cold - 0.3) / 0.4) }); }
    }

    const worn = act && !tr.fall ? conditionPose(stateAt(actor.state, T), T, Boolean(c.rig)) : null;
    if (worn) { // 지침·배고픔·젖음: 다른 동작이 몸을 쓰는 동안에는 약해진다
      const k = 1 - 0.65 * legOwner; for (const [joint, v] of Object.entries(worn.add)) acc[joint] = [0, 1, 2].map((i) => (acc[joint]?.[i] ?? 0) + v[i] * k);
      if (worn.belly && !legOwner && !tr.loco && !ik.L.length && !ik.R.length) { ik.L.push({ local: [-0.09, 0.13, 0.34], w: worn.belly }); ik.R.push({ local: [0.09, 0.09, 0.36], w: worn.belly }); }
    }

    // 표정에 따른 몸짓
    const morph = morphWeights(actor, c.master, T), who = act ? CHAR_KEY[c.id] : null;
    if (act && idleOf(who) && !tr.fall) { // 가만히 있을 때의 버릇: 표정이 뚜렷하거나 걷거나 다른 동작을 하는 동안에는 줄어든다
      const calm = (1 - 0.7 * Math.min(1, Object.values(morph).reduce((x, y) => x + y, 0))) * (1 - ease(tr.speed / 0.6)) * actor.clips.reduce((w, k) => (k.action && k.action !== 'sit' && T > k.t0 - 0.3 && T < k.t1 + 0.3 ? Math.min(w, Math.max(1 - ease((T - k.t0 + 0.3) / 0.3), ease((T - k.t1) / 0.3))) : w), 1);
      if (calm > 0.01) for (const [joint, v] of Object.entries(idleOf(who)(thawed(actor, T)))) acc[joint] = [0, 1, 2].map((i) => (acc[joint]?.[i] ?? 0) + v[i] * calm);
    }
    if (worn?.faces && worn.faces[0] in morph) morph[worn.faces[0]] += worn.faces[1] * Math.max(0, 1 - Object.values(morph).reduce((x, y) => x + y, 0)); // 뚜렷한 표정이 없을 때만 상태가 얼굴에 드러난다
    for (const [name, w] of Object.entries(morph)) {
      const make = (act && bodyOf(who, name)) || EMOTION[c.id][name];
      if (!make || w <= 0) continue;
      for (const [joint, v] of Object.entries(make(act ? thawed(actor, T) : T))) acc[joint] = [0, 1, 2].map((i) => (acc[joint]?.[i] ?? 0) + v[i] * w);
    }
    for (const k of ['ear_L', 'ear_R']) if (acc[k]) acc[k][0] = clamp(acc[k][0], -82, 36);
    // 뒤로 똑바로 눕는 귀는 앞에서 끝만 보인다: 고개를 숙인 만큼까지만 눕히고, 나머지는 옆으로 처지게 한다
    if (scene.world?.acting === 'full') for (const [k, side] of [['ear_L', -1], ['ear_R', 1]]) if (acc[k]) {
      const cap = -10 - clamp(acc.head?.[0] ?? 0, 0, 45), rest = Math.max(0, cap - acc[k][0]);
      acc[k] = [acc[k][0] + rest * 0.85, acc[k][1], acc[k][2] + side * rest * 0.38];
    }
    return { pose: acc, ik, morph, tr, mocap };
  }

  function morphWeights(actor, master, T) {
    let cur = { name: 'default' }, prev = { name: 'default' };
    for (const e of actor.expressions ?? []) if (T >= e.t) { prev = cur; cur = e; }
    const k = cur.t === undefined ? 1 : ease((T - cur.t) / (cur.blend ?? (act ? BLEND[cur.name] ?? 0.25 : 0.16)));
    const w = Object.fromEntries(master.expressions.slice(1).map((n) => [n, 0]));
    if (prev.name !== 'default') w[prev.name] += (prev.intensity ?? 1) * (1 - k);
    if (cur.name !== 'default') w[cur.name] += (cur.intensity ?? 1) * k * (act ? 1 + (cur.name === 'surprise' ? 0.14 : 0.07) * bump((T - cur.t - 0.06) / 0.4) : 1); // 살짝 넘쳤다가 자리 잡는다
    return w;
  }

  /** 상대 캐릭터의 접촉 지점. at: mouth | head | body | back | hands. offset 은 상대의 방향 기준(m) */
  function actorPoint(id, at, f, offset = [0, 0, 0]) {
    const st = actorAt(id, f), c = chars[id], an = c.anchors;
    const J = (s) => st.world[`${c.master.prefix}_j_${s}`];
    const yaw = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), st.yaw * D2R);
    let p;
    if (at === 'mouth') p = an.mouth.clone().applyMatrix4(J('head'));
    else if (at === 'head') p = V([0, an.headTop + 0.03, an.mouth.z * 0.35]).applyMatrix4(J('head'));
    else if (at === 'crown') p = V([0, an.crown(an.mouth.z * 0.3), an.mouth.z * 0.3]).applyMatrix4(J('head')); // 머리(머리카락) 겉면
    else if (/^shoulder_[LR]$/.test(at)) p = new Vector3().setFromMatrixPosition(J(at)).add(V([0, an.armTop, 0])); // 어깨 위
    else if (/^temple_[LR]$/.test(at)) p = an.eyes.clone().add(V([(at.endsWith('L') ? 1 : -1) * 0.2, 0, -0.02])).applyMatrix4(J('head')); // 눈 옆(안대를 씌우는 손)
    else if (at === 'back') p = an.bodyMid.clone().add(V([0, 0, -an.bodyHalf[2]])).applyMatrix4(J(an.bodyJoint));
    else if (at === 'hands') p = an.hand.R.clone().applyMatrix4(J('wrist_R')).add(an.hand.L.clone().applyMatrix4(J('wrist_L'))).multiplyScalar(0.5);
    else p = an.bodyMid.clone().applyMatrix4(J(an.bodyJoint));
    return p.add(V(offset).applyQuaternion(yaw));
  }

  /** 시선 대상의 대략적인 위치(손·입의 IK 와 서로 물리지 않게 궤적과 키만 쓴다) */
  function lookPoint(at, f) {
    if (at.actor) {
      const r = traj[at.actor][f], an = chars[at.actor].anchors;
      return V([r.x, an.eyeHeight, r.z]);
    }
    if (at.prop) {
      const prop = props.get(at.prop), ev = prop.track.find((e) => e.attach && f / fps >= e.t0 && f / fps < e.t1);
      if (ev) { const r = traj[ev.attach.actor][f]; return V([r.x, chars[ev.attach.actor].anchors.eyeHeight * 0.7, r.z]); }
      return V(propState(prop, f / fps, false).p).add(V([0, info(prop).size[1] / 2, 0]));
    }
    return V(at.point);
  }

  /** actor.gaze: [{t0,t1,at,turn?}] — 머리(뉴비는 몸통도 조금)를 대상 쪽으로. 범위를 넘으면 끝까지만 돌린다.
   *  대상이 순간적으로 바뀌어도(놓은 공 등) 고개가 튀지 않게 최근 0.4초의 각도를 평균하고, 겹치는 시선은 섞는다 */
  function applyGaze(actor, nodes, f, T) {
    const c = chars[actor.id], master = c.master, head = `${master.prefix}_j_head`;
    const active = (actor.gaze ?? []).map((g) => ({ g, w: ease((T - g.t0) / 0.3) * (1 - ease((T - g.t1) / 0.3)) })).filter((x) => x.w > 1e-3);
    if (!active.length) return null;
    const world = solve(master, nodes, new Matrix4());
    const eye = c.anchors.eyes.clone().applyMatrix4(world[head]);
    const K = Math.round(fps * 0.4);
    let total = 0, yaw = 0, want = 0, full = 0;
    for (const { g, w } of active) {
      let y = 0, p = 0;
      for (let k = 0; k <= K; k++) {
        const d = lookPoint(g.at, Math.max(0, f - k)).sub(eye);
        const side = ((Math.atan2(d.x, d.z) / D2R - traj[actor.id][f].yaw + 540) % 360) - 180, seen = act ? 1 - ease((Math.abs(side) - 90) / 85) : 1; // 등 뒤로 넘어간 것은 앞을 본다(고개가 반대쪽 끝으로 뒤집히지 않는다)
        y += Math.max(-65, Math.min(65, side)) * seen * (act ? ease((Math.hypot(d.x, d.z) - 0.04) / 0.4) : 1); // 바로 발밑에 있는 것은 고개를 숙여서만 본다
        p += (-Math.atan2(d.y, act ? Math.max(0.25, Math.hypot(d.x, d.z)) : Math.hypot(d.x, d.z)) / D2R) * seen;
      }
      total += w;
      yaw += (w * (g.turn ?? 1) * y) / (K + 1);
      want += (w * p) / (K + 1);
      full += (w * y) / (K + 1);
    }
    const weight = Math.min(1, total);
    if (act && actor.turn) { // 카메라 쪽으로 연 얼굴을 시선이 도로 돌려놓지 않게: 고개는 조금만, 나머지는 눈동자가 본다
      const open = actor.turn.reduce((s, k) => s + k.yaw * ease((T - k.t0 + 0.15) / 0.3) * (1 - ease((T - k.t1 + 0.15) / 0.3)), 0);
      if (open * yaw < 0) yaw *= 1 - 0.65 * clamp(Math.abs(open) / 20);
    }
    const left = (full * weight) / total - (yaw * weight) / total; // 고개가 덜 돌아간 만큼은 눈동자가 본다
    yaw *= weight / total; want /= total;
    const forward = new Vector3(0, 0, 1).applyQuaternion(new Quaternion().setFromRotationMatrix(world[head]));
    const now = -Math.asin(clamp(forward.y, -1, 1)) / D2R;
    const pitch = Math.max(-20, Math.min(45, want - now)) * weight; // 올려다보기는 얼굴이 가려지지 않는 만큼만
    const torso = master.joints.some((j) => j.short === 'torso') ? 0.2 : 0;
    if (torso) nodes[`${master.prefix}_j_torso`].q = new Quaternion(...nodes[`${master.prefix}_j_torso`].q).premultiply(euler([0, yaw * torso, 0])).toArray();
    nodes[head].q = new Quaternion(...nodes[head].q).premultiply(euler([0, yaw * (1 - torso), 0])).multiply(euler([pitch, 0, 0])).toArray();
    return [left, (want - now) * weight - pitch];
  }

  /** actor.turn: [{t0,t1,yaw}] — 카메라에 얼굴이 보이도록 고개를 살짝 돌린다(연기용, 도) */
  function applyTurn(actor, nodes, T) {
    let total = 0, yaw = 0;
    for (const k of actor.turn) {
      const w = ease((T - k.t0 + 0.15) / 0.3) * (1 - ease((T - k.t1 + 0.15) / 0.3));
      if (w > 1e-3) { total += w; yaw += w * k.yaw; }
    }
    if (!total) return;
    yaw /= Math.max(1, total);
    const master = chars[actor.id].master, head = nodes[`${master.prefix}_j_head`];
    head.q = new Quaternion(...head.q).premultiply(euler([0, yaw, 0])).toArray();
  }

  /** 껴안기: 두 손바닥이 상대의 양옆에 닿는 자리. over 상대의 팔 바깥, under 허리, flank 네발 캐릭터의 몸 */
  function hugSide(t, actorId, side, T) {
    const f = Math.min(frames - 1, Math.round(T * fps)), me = traj[actorId][f], it = traj[t.actor][f], c = chars[t.actor], an = c.anchors, d = new Vector3(it.x - me.x, 0, it.z - me.z).normalize(), left = V([d.z, 0, -d.x]).multiplyScalar(side === 'L' ? 1 : -1), up = (n) => { let y = 0; for (let j = an.joint(n); j; j = c.master.joints.find((x) => x.name === j.parent)) y += j.t[1]; return y; };
    let at, half;
    if (t.hug === 'under') { at = V([it.x, up('torso') + 0.16 * an.eyeHeight / 1.66 - (t.low ?? 0), it.z]); half = an.bodyHalf[0]; } // 상대도 나를 안으므로 자세 대신 선 자리만 본다
    else {
      const m = actorAt(t.actor, f).world, body = m[`${c.master.prefix}_j_${an.bodyJoint}`], quad = !an.joint('torso');
      if (t.hug === 'push') { // 밀기: 손바닥이 상대 몸의 내 쪽 겉면에 닿는다(가운데를 겨냥하면 손이 몸속에 들어간다)
        const turn = new Quaternion().setFromRotationMatrix(body), back = turn.clone().invert(), way = d.clone().negate().applyQuaternion(back), from = left.clone().multiplyScalar(Math.min(0.17, 0.62 * an.bodyHalf[0])).applyQuaternion(back);
        const out = Math.min(...[0, 2].map((i) => { const k = way.getComponent(i), h = an.bodyHalf[i] + 0.06; return Math.abs(k) < 1e-6 ? Infinity : (Math.sign(k) * h - from.getComponent(i)) / k; }));
        at = an.bodyMid.clone().add(from).addScaledVector(way, Math.max(0, out)).applyMatrix4(body); if (!quad) at.y = V(an.joint('shoulder_L').t).applyMatrix4(body).y - 0.17 * an.eyeHeight / 1.66;
        return { at, palm: { finger: V([0, 1, 0]).addScaledVector(d, 0.2).addScaledVector(left, 0.1).toArray(), normal: d.toArray() } };
      }
      at = an.bodyMid.clone().applyMatrix4(body); half = quad ? an.bodyHalf[2] * 0.96 : Math.abs(an.joint('shoulder_L').t[0]) + an.arm;
      if (!quad) at.y = V(an.joint('shoulder_L').t).applyMatrix4(body).y - 0.1 * an.eyeHeight / 1.66;
    }
    return { at: at.addScaledVector(left, half), palm: { finger: d.clone().addScaledVector(left, -0.1).add(V([0, t.hug === 'over' ? 0.05 : -0.15, 0])).toArray(), normal: left.clone().negate().toArray() } };
  }
  function targetWorld(spec, actorId, T) {
    const t = spec.target;
    const both = spec.clip?.hand === 'both';
    // 양손: 배우 기준 좌우에서 소품을 감싼다
    const around = (center, width) => {
      const yaw = traj[actorId][Math.round(T * fps)].yaw * D2R;
      return center.add(new Vector3(Math.cos(yaw), 0, -Math.sin(yaw)).multiplyScalar((spec.side === 'L' ? 1 : -1) * (width / 2 + 0.01))).add(new Vector3(0, t.height ?? 0.06, 0));
    };
    if (t.shake) return V(t.point).add(V([0, t.shake * Math.sin((T - spec.clip.t0) * TAU * 2.2) * ease((T - spec.clip.t0 - 0.35 * (spec.clip.t1 - spec.clip.t0)) / 0.25) * (1 - ease((T - spec.clip.t1 + 0.35) / 0.3)), 0])); // 악수: 위아래로 흔든다
    if (t.path) { // 맞잡은 손이 지나는 길 [시각, x, y, z]…
      const i = t.path.findIndex((k) => k[0] > T), p = t.path;
      if (i <= 0) return V((i ? p.at(-1) : p[0]).slice(1));
      return V(p[i - 1].slice(1)).lerp(V(p[i].slice(1)), (T - p[i - 1][0]) / (p[i][0] - p[i - 1][0]));
    }
    if (t.hug) return hugSide(t, actorId, spec.side, T).at;
    if (t.point) return both ? around(V(t.point), t.width ?? info(props.get(t.of)).size[0]) : V(t.point);
    if (t.actor) {
      // 이미 내 품에 안긴 상대는 안기기 직전 자리를 겨냥한다(서로의 자세를 끝없이 되묻지 않게)
      const lap = actorsIn.find((o) => o.id === t.actor)?.ride?.find((k) => k.on === actorId && T >= k.t0 - 1e-9);
      const p = actorPoint(t.actor, t.at ?? 'body', lap ? Math.max(0, Math.ceil(lap.t0 * fps) - 1) : Math.round(T * fps), t.offset);
      if (t.stroke) { // 쓰다듬기: 상대의 앞뒤 방향으로 오간다
        const yaw = traj[t.actor][Math.round(T * fps)].yaw * D2R;
        p.add(V([Math.sin(yaw), 0, Math.cos(yaw)]).multiplyScalar(t.stroke * Math.sin((T - spec.clip.t0) * TAU * 1.4)));
      }
      return both ? around(p, t.width ?? chars[t.actor].anchors.bodyHalf[0] * 2) : p;
    }
    const prop = props.get(t.prop);
    let state = propState(prop, T, false);
    // 이미 내 손에 있으면 잡기 직전 위치를 겨냥한다
    const held = carried(actorId, T).find((h) => h.prop === prop);
    if (held) state = propState(prop, held.ev.t0 - 1e-4, true);
    else {
      // 놓였던 적이 있거나 지금 다른 캐릭터가 들고 있으면 실제 위치를 계산한다(아니면 처음 위치를 겨냥하게 된다)
      const moved = prop.track.some((ev) => ev.attach && (ev.t1 <= T + 1e-9 || (ev.attach.actor !== actorId && T >= ev.t0 - 1e-9 && T < ev.t1)));
      if (moved) state = propState(prop, T, true);
    }
    const i = info(prop);
    if (both) {
      // 구른 공은 원점이 돌아가 있으므로 중심에서 바닥점을 다시 잡는다(새 장면의 물리·공 소품만)
      const spun = prop.track.some((e) => e.physics || e.keepSpin);
      const base = spun ? V([0, i.size[1] / 2, 0]).applyQuaternion(new Quaternion(...state.q)).add(V(state.p)).sub(V([0, i.size[1] / 2, 0])) : V(state.p);
      return around(base, t.width ?? i.size[0]);
    }
    const local = t.at ?? i.grip ?? [0, i.size[1] / 2, 0];
    if (act && !t.at && !held && prop.asset === 'ball' && prop.track.some((ev) => ev.attach && ev.attach.actor !== actorId && T >= ev.t0 - 1e-9 && T < ev.t1)) {
      // 남이 물고 있는 공은 내 쪽 겉면을 잡는다(가운데를 겨냥하면 손이 공 속에 들어간다)
      const mid = propPoint(i, state, [0, i.size[1] / 2, 0], true), me = traj[actorId][Math.min(frames - 1, Math.round(T * fps))];
      return mid.clone().add(V([me.x - mid.x, 0.55, me.z - mid.z]).normalize().multiplyScalar(i.size[0] / 2 + 0.13));
    }
    return propPoint(i, state, local, !t.at || t.door);
  }

  // 네발 걸음의 순서는 한 번의 이동에서 바뀌지 않는다: 그 이동의 가장 빠른 속도를 적어 둔다
  for (const a of actorsIn) if (chars[a.id].quad) {
    const row = traj[a.id];
    for (let f = 0; f < frames; f++) if (row[f].speed > 0.02) {
      let e = f, top = 0; while (e < frames && row[e].speed > 0.02) top = Math.max(top, row[e++].speed);
      for (; f < e; f++) row[f].cruise = top;
      for (let i = f; i < Math.min(frames, f + 12); i++) row[i].cruise = top; // 멈춘 뒤 자세가 풀리는 동안
    }
  }

  // 무릎 MASTER: 걸음은 궤적 전체를 보고 미리 정한다
  for (const a of actorsIn) {
    if (!chars[a.id].rig) continue;
    planSteps(traj[a.id], (f) => {
      const T = f / fps, gait = a.clips.find((k) => isGait(k.action) && T >= k.t0 - 1e-9 && T < k.t1);
      if (gait) return gait.action;
      return a.clips.some((k) => (k.action === 'stairs' || isMotion(k.action)) && T >= k.t0 - 1e-9 && T < k.t1) ? 'other' : null;
    }, chars[a.id].rig, fps);
  }

  // 문으로 다른 배경에 들어가기(actor.warps): 걸음은 이어서 계산하고, 그 시각부터 자리만 옮긴다
  for (const a of actorsIn) for (const w of a.warps ?? []) traj[a.id].forEach((row, f) => { if (f / fps >= w.t - 1e-9) { row.x += w.by[0]; row.z += w.by[1]; } });

  // 무릎 MASTER: 자세를 처음부터 끝까지 만든 뒤 상체에 후속 움직임(관성·잔여 흔들림)을 준다
  const flows = new Map();
  function flowPose(actor, f) {
    if (!flows.has(actor.id)) {
      const list = Array.from({ length: frames }, (_, i) => composePose(actor, i / fps, i));
      const poses = list.map((x) => x.pose);
      followThrough(poses, fps);
      flows.set(actor.id, list);
    }
    return flows.get(actor.id)[f];
  }

  /** 걸으며 곁을 지나는 다른 캐릭터가 그 팔 쪽에 얼마나 가까운가(0~1): 가까우면 그쪽 팔은 흔들지 않고 몸에 붙인다 */
  function beside(actor, f, side) {
    const me = traj[actor.id][f], yaw = me.yaw * D2R, out = side === 'L' ? [Math.cos(yaw), -Math.sin(yaw)] : [-Math.cos(yaw), Math.sin(yaw)], fwd = [Math.sin(yaw), Math.cos(yaw)]; let k = 0;
    for (const o of actorsIn) if (o.id !== actor.id && chars[o.id].rig && !o.ride?.length) {
      const p = traj[o.id][f], d = [p.x - me.x, p.z - me.z], x = d[0] * out[0] + d[1] * out[1], z = d[0] * fwd[0] + d[1] * fwd[1]; if (x < 0.2) continue;
      k = Math.max(k, (1 - ease((x - 0.95) / 0.3)) * (1 - ease((Math.abs(z) - 0.55) / 0.4)));
    }
    return k;
  }

  const cache = new Map();
  let raw = !act || !refine; // 연기 단계를 거치기 전의 자세를 읽는 중인가(서로의 자세를 끝없이 되묻지 않게)
  const finals = new Map(), tracks = new Map();
  /** 연기 단계: 배우의 처음부터 끝까지를 먼저 계산하고, 그 움직임에서 바로잡을 양과 되튀는 움직임을 구해 더한다 */
  function actorAt(actorId, f) {
    if (raw) return baseAt(actorId, f);
    const key = `${actorId}:${f}`;
    if (!finals.has(key)) finals.set(key, settled(actorId, f));
    return finals.get(key);
  }
  function baseAt(actorId, f) {
    const was = raw; raw = true;
    try { return poseAt(actorId, f); } finally { raw = was; }
  }
  const human = (c) => Boolean(isHumanoid(c.master) && c.rig);
  const CALM = ['head', 'shoulder_L', 'elbow_L', 'wrist_L', 'shoulder_R', 'elbow_R', 'wrist_R'], calms = new Map();
  /** 마지막 손질: 접촉이 끝나거나 시선이 바뀔 때 팔과 고개가 한두 프레임에 튀는 곳만 나눠 준다 */
  function settled(actorId, f) {
    const c = chars[actorId]; if (!human(c)) return finish(actorId, f);
    if (!calms.has(actorId)) {
      const actor = actorsIn.find((a) => a.id === actorId), all = Array.from({ length: frames }, (_, i) => finish(actorId, i)), fast = actor.clips.filter((k) => /^throw$|^clap$|pitch|punch|kick|flip|slap|high_five/.test(k.action ?? ''));
      const free = (i) => (fast.some((k) => i / fps > k.t0 - 0.1 && i / fps < k.t1 + 0.1) ? 60 : undefined), fixed = {};
      for (const s of CALM) { const n = `${c.master.prefix}_j_${s}`, q = depop(all.map((st) => new Quaternion(...st.nodes[n].q)), (i) => free(i) ?? 21); if (q) fixed[n] = q; }
      calms.set(actorId, { all, fixed });
    }
    const { all, fixed } = calms.get(actorId), st = all[f], names = Object.keys(fixed);
    if (!names.some((n) => fixed[n][f].angleTo(new Quaternion(...st.nodes[n].q)) > 1e-3)) return st;
    const nodes = { ...st.nodes }; for (const n of names) nodes[n] = { ...nodes[n], q: fixed[n][f].toArray() };
    const world = solve(c.master, nodes, new Matrix4()), root = c.master.joints[0].name;
    if (nodes[root].s) { const R = world[root].clone(), S = R.clone().multiply(new Matrix4().makeScale(...nodes[root].s)).multiply(R.clone().invert()); for (const n of Object.keys(world)) world[n].premultiply(S); }
    return { ...st, nodes, world };
  }
  /**
   * 사람의 허리 숙이기(모든 동작이 거친다). 윗몸을 숙인 각도를 골반과 척추가 나눠 맡고(골반이 더 많이, 척추는 LUMBAR 도까지),
   * 엉덩이는 무게 중심이 발 위에 남을 만큼 뒤로 빠진다. 발은 그 자리에 있고 고관절·무릎·발목이 따라온다.
   * 두꺼운 블록형 몸통은 앞 모서리가 허벅지를 파고들지 않게 앞 모서리 쪽을 축으로 접는다.
   */
  function humanBend(c, nodes, pose, pitch, w) {
    const { master } = c, J = (s) => `${master.prefix}_j_${s}`, joint = (s) => V(master.joints.find((j) => j.short === s).t), body = nodes[J('body')], torso = nodes[J('torso')], rest = joint('torso');
    const t = c.anchors.bodyHalf[2] * blocky(c.rig), a = Math.max(0, pitch - 10) * D2R, fold = new Vector3(0, t * Math.sin(a), t * (1 - Math.cos(a))), tilt = w * Math.max(0.6 * Math.max(0, pitch - 8), pitch - LUMBAR) * D2R;
    if (tilt < 0.002) { torso.p = rest.add(fold).toArray(); return; }
    const m4 = (n) => new Matrix4().compose(V(n.p), new Quaternion(...n.q), new Vector3(1, 1, 1)), B0 = m4(body), Rx = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), tilt), turn = Rx.clone().invert();
    const feet = Object.fromEntries(['L', 'R'].map((s) => { const m = [`hip_${s}`, `knee_${s}`, `foot_${s}`].reduce((x, n) => x.multiply(m4(nodes[J(n)])), B0.clone()); return [s, { p: new Vector3().setFromMatrixPosition(m), q: new Quaternion().setFromRotationMatrix(m) }]; }));
    const back = Math.max(0, Math.min(0.34 * c.rig.len, BALANCE * (c.anchors.headTop + joint('head').y) * Math.sin(Math.min(pitch, 90) * D2R)) * w - Math.max(0, pose.back ?? 0));
    body.q = new Quaternion(...body.q).multiply(Rx).toArray(); body.p = [body.p[0], body.p[1], body.p[2] - back];
    // 다리가 닿지 않으면 그만큼 몸을 낮춘다(발은 떨어지지 않는다)
    const hipAt = (s) => V(nodes[J(`hip_${s}`)].p).applyMatrix4(m4(body)), len = 0.998 * Math.min(c.rig.len, joint('knee_L').add(joint('foot_L')).length());
    let low = 0; for (const s of ['L', 'R']) { const d = feet[s].p.clone().sub(hipAt(s)), flat = d.x * d.x + d.z * d.z; low = Math.max(low, -d.y - Math.sqrt(Math.max(0, len * len - flat))); }
    if (low > 0 && low < 0.3 * c.rig.len) body.p[1] -= low;
    const inv = m4(body).invert(), bodyQ = new Quaternion(...body.q), was0 = B0.clone().invert();
    for (const s of ['L', 'R']) {
      const h = nodes[J(`hip_${s}`)], k = nodes[J(`knee_${s}`)], A = joint(`knee_${s}`), F = joint(`foot_${s}`), s0 = twoBone(A, F, feet[s].p.clone().applyMatrix4(was0).sub(V(h.p))), s1 = twoBone(A, F, feet[s].p.clone().applyMatrix4(inv).sub(V(h.p)));
      const hip = s1.hip.clone().multiply(s0.hip.clone().invert()).multiply(new Quaternion(...h.q)), knee = new Quaternion(...k.q).multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), s1.bend - s0.bend));
      h.q = hip.toArray(); k.q = knee.toArray(); nodes[J(`foot_${s}`)].q = bodyQ.clone().multiply(hip).multiply(knee).invert().multiply(feet[s].q).toArray();
    }
    torso.q = turn.clone().multiply(new Quaternion(...torso.q)).toArray(); torso.p = rest.add(fold.applyQuaternion(turn)).toArray();
  }
  /** 이 관절들에 달린 겉모습의 점(최대 160개씩) */
  const some = (c, key, names) => ((c.somePoints ??= {})[key] ??= c.master.parts.filter((p) => names.includes(p.joint) && !isCloth(p)).map((p) => ({ joint: p.joint, points: p.points.filter((_, i) => i % Math.ceil(p.points.length / 160) === 0) })));
  /** 몸통(엉덩이·배)이 바닥에 닿아 있는 정도 0~1 */
  function grounding(c, world) {
    const v = new Vector3(), J = (x) => `${c.master.prefix}_j_${x}`; let low = Infinity;
    for (const p of some(c, 'trunk', [J('body'), J('hip_L'), J('hip_R')])) for (const q of p.points) low = Math.min(low, v.set(...q).applyMatrix4(world[p.joint]).y);
    return 1 - ease((low - (c.quad ? 0.015 : 0.06)) / 0.07); // 네발은 배가 낮아 걷는 중에도 바닥에 가깝다
  }
  /** 눕거나 바닥에 앉으면 할 일이 없는 팔(네발은 다리)은 무게대로 바닥에 놓인다. 떠 있으면 내려놓고, 바닥을 뚫으면 그만큼 든다(손 때문에 몸이 뜨지 않게) */
  function restLimb(c, nodes, world, short, down, flat = 0) {
    const { master } = c, names = short.map((x) => `${master.prefix}_j_${x}`), parent = master.joints.find((j) => j.name === names[0]).parent; if (down < 0.01) return false;
    const own = some(c, short[0], names), v = new Vector3();
    const look = (w) => { // 어깨(다리 뿌리)에서 본 점들과, 아래로 내리는 회전축
      const at = new Vector3().setFromMatrixPosition(w[names[0]]), pts = own.flatMap((p) => p.points.map((q) => V(q).applyMatrix4(w[p.joint]).sub(at))), arm = names[2] ? new Vector3().setFromMatrixPosition(w[names[2]]).sub(at) : pts.reduce((m, p) => (p.length() > m.length() ? p : m), new Vector3());
      const axis = new Vector3(arm.x, 0, arm.z).normalize().cross(new Vector3(0, -1, 0)).normalize();
      return { arm, axis, low: (a) => pts.reduce((m, p) => Math.min(m, v.copy(p).applyAxisAngle(axis, a).y), Infinity) + at.y - 0.004 };
    };
    let k = look(world); if (Math.hypot(k.arm.x, k.arm.z) < 1e-3) return false;
    const now = k.low(0), near = now < 0 ? 1 : 1 - (1 - flat) * ease((now - 0.2) / 0.15); if (near < 0.01) return false;
    const reach = () => (now < 0 ? -0.9 : Math.min(0.9 + 0.7 * flat, k.arm.angleTo(new Vector3(0, -1, 0))));
    if (now > 0 && names[1] && k.low(reach()) > 0) { // 굽힌 팔로 닿지 않으면 닿을 만큼만 팔꿈치를 편다. 다 펴도 짧으면 가장 가까이 내린다
      const elbow = nodes[names[1]], bent = new Quaternion(...elbow.q), open = (e) => { elbow.q = bent.clone().slerp(new Quaternion(), e).toArray(); k = look(solve(master, nodes, new Matrix4())); return k.low(reach()); };
      let lo = 0, hi = 1; if (open(1) < 0) { for (let i = 0; i < 6; i++) { const m = (lo + hi) / 2; if (open(m) > 0) lo = m; else hi = m; } open(hi); }
      elbow.q = bent.clone().slerp(new Quaternion(...elbow.q), down * near).toArray();
    }
    let a = 0, b = reach(); if (k.low(b) * now < 0) for (let i = 0; i < 12; i++) { const m = (a + b) / 2; if (k.low(m) * now > 0) a = m; else b = m; }
    const n = nodes[names[0]], T = new Quaternion().setFromRotationMatrix(world[parent]), turn = new Quaternion().setFromAxisAngle(k.axis, b * down * near);
    n.q = T.clone().invert().multiply(turn).multiply(T).multiply(new Quaternion(...n.q)).toArray();
    return true;
  }
  /** 바닥에 닿은 몸의 팔다리를 내려놓는다. 바꾼 것이 있으면 true */
  function restLimbs(c, nodes, world, base) {
    const { master } = c, has = (x) => world[`${master.prefix}_j_${x}`], on = grounding(c, world);
    if (has('leg_FL')) return ['leg_FL', 'leg_FR', 'leg_BL', 'leg_BR'].filter((x) => restLimb(c, nodes, world, [x], on * (1 - ease((base.hop ?? 0) / 0.02)))).length > 0;
    if (!has('wrist_L')) return false;
    const flat = 1 - ease((new Vector3(0, 1, 0).transformDirection(has('torso')).y - 0.45) / 0.25);
    return ['L', 'R'].filter((s) => restLimb(c, nodes, world, [`shoulder_${s}`, `elbow_${s}`, `wrist_${s}`], Math.max(flat, on) * (1 - Math.min(1, base.touch?.[s] ?? 0)), flat)).length > 0;
  }
  /** 손끝이 바닥 아래로 내려가면 손가락이 앞을 보도록 손목만 돌린다 */
  function liftHand(master, nodes, world, s) {
    const name = `${master.prefix}_j_wrist_${s}`, parts = master.parts.filter((p) => p.joint === name); if (!parts.length) return;
    const pts = parts.flatMap((p) => p.points), W = world[name].clone(), at = new Vector3().setFromMatrixPosition(W), side = new Vector3(1, 0, 0).transformDirection(world[master.joints[0].name]), v = new Vector3(), q0 = new Quaternion().setFromRotationMatrix(W), rel = pts.map((p) => V(p).applyQuaternion(q0));
    const low = (deg) => rel.reduce((m, p) => Math.min(m, at.y + v.copy(p).applyAxisAngle(side, -deg * D2R).y), Infinity);
    if (low(0) >= 0.004) return;
    let lo = 0, hi = 0; while (hi < 90 && low(hi) < 0.004) hi += 6;
    lo = Math.max(0, hi - 6); for (let i = 0; i < 7; i++) { const mid = (lo + hi) / 2; if (low(mid) < 0.004) lo = mid; else hi = mid; }
    const parent = new Quaternion().setFromRotationMatrix(world[master.joints.find((j) => j.name === name).parent]), q = new Quaternion().setFromAxisAngle(side, -hi * D2R).multiply(q0);
    nodes[name].q = parent.invert().multiply(q).toArray(); world[name].copy(new Matrix4().compose(at, q, new Vector3(1, 1, 1)));
  }
  function finish(actorId, f) {
    const actor = actorsIn.find((a) => a.id === actorId), c = chars[actorId], { master } = c, J = (s) => `${master.prefix}_j_${s}`, base = baseAt(actorId, f), T = f / fps;
    if (!tracks.has(actorId)) {
      const all = Array.from({ length: frames }, (_, i) => baseAt(actorId, i)), h = human(c);
      tracks.set(actorId, { blinks: blinkTimes(actor, duration), squash: squashTrack(actor, all, fps, h ? 0.7 : c.rig ? 0 : 1.15), ears: c.rig ? null : earTrack(all, fps, master.prefix), arms: h ? armClearance(all, c) : null, feet: h ? footLock(all, c, fps) : null, hair: h && isActed(scene.world) ? hairTrack(all, fps, master.prefix) : null });
    }
    const k = tracks.get(actorId), nodes = Object.fromEntries(Object.entries(base.nodes).map(([n, v]) => [n, { ...v }])), root = master.joints[0].name;
    if (k.ears) for (const [s, v] of Object.entries(k.ears[f])) {
      const n = nodes[J(s)], q = new Quaternion(...n.q).multiply(euler(v)); n.q = q.toArray();
      const root = (k.roots ??= {})[s] ??= master.parts.filter((p) => p.joint === J(s)).flatMap((p) => p.points).reduce((b, p) => (p[2] - p[1] > b[2] - b[1] ? p : b), [0, 0, 0]), r = V(root).applyQuaternion(q); // 귀 뿌리의 앞쪽 끝
      const up = r.y - root[1]; if (up > 0) n.p = V(n.p).add(V(root).sub(r).multiply(V([0, 0.24, 0])).multiplyScalar(ease(up / 0.06))).toArray(); // 귀를 뒤로 접으면 뿌리가 머리에서 들리지 않게 따라 붙인다
    }
    if (k.arms) for (const s of ['L', 'R']) {
      const r = k.arms[s][f], angle = r.length();
      if (angle > 1e-4) nodes[J(`shoulder_${s}`)].q = new Quaternion().setFromAxisAngle(r.clone().divideScalar(angle), angle).multiply(new Quaternion(...nodes[J(`shoulder_${s}`)].q)).toArray();
    }
    if (k.arms) for (const s of ['L', 'R']) {
      const a = k.arms.swing[s][f]; if (Math.abs(a) < 0.01) continue;
      const at = (x) => new Vector3().setFromMatrixPosition(base.world[J(`${x}_${s}`)]), turn = new Quaternion().setFromAxisAngle(at('wrist').sub(at('shoulder')).normalize(), a), local = (x, q) => { const w = new Quaternion().setFromRotationMatrix(base.world[J(x)]); return w.clone().invert().multiply(q).multiply(w); };
      nodes[J(`shoulder_${s}`)].q = local('torso', turn).multiply(new Quaternion(...nodes[J(`shoulder_${s}`)].q)).toArray();
      nodes[J(`wrist_${s}`)].q = local(`elbow_${s}`, turn.clone().invert()).multiply(new Quaternion(...nodes[J(`wrist_${s}`)].q)).toArray(); // 손의 방향은 그대로
    }
    if (human(c)) for (const s of ['L', 'R']) { const a = armRest(actor, master.prefix, T, base.busy[s]); if (a > 0.05) nodes[J(`shoulder_${s}`)].q = euler([0, 0, s === 'L' ? a : -a]).multiply(new Quaternion(...nodes[J(`shoulder_${s}`)].q)).toArray(); }
    if (k.feet) for (const s of ['L', 'R']) if (k.feet[s][f]) moveFoot(master, nodes, base.world, s, k.feet[s][f]);
    if (human(c)) { // 손을 뻗어 깊이 숙일 때 앞머리가 얼굴을 덮지 않게, 고개는 바닥 쪽 33도까지만 숙인다
      const pitch = (n) => Math.asin(clamp(-new Vector3(0, 0, 1).transformDirection(base.world[J(n)]).y, -1, 1)) / D2R, down = pitch('head');
      const lean = Math.max(base.busy.L, base.busy.R), up = Math.max(clamp(down - 33, 0, 42) * ease(lean / 0.6), clamp(down - Math.max(0, pitch('torso')) - 17, 0, 30)); // 턱이 가슴에 묻혀 입이 가리지 않게 몸보다 17도까지만 숙인다
      if (up > 0.2) nodes[J('head')].q = new Quaternion(...nodes[J('head')].q).multiply(euler([-up, 0, 0])).toArray();
    }
    // 손 모양과 손바닥 방향
    const hands = { L: [0, 0, 0, 0], R: [0, 0, 0, 0] };
    if (c.anchors.joint('wrist_R') && isHumanoid(master)) for (const s of ['L', 'R']) {
      const mine = carried(actorId, T).find((h) => h.ev.attach.at === `hand_${s}` || h.ev.attach.at === 'both');
      let twist = 0;
      if (mine) { if (mine.ev.attach.at === 'both') hands[s][1] = 0.8; }
      else for (const clip of actor.clips) {
        const row = clip.action && (clip.palm ? { flat: 1, palm: clip.palm } : clip.target?.palm || clip.target?.hug ? { palmed: 1, fist: clip.target.palm?.grip ?? 0 } : clip.target && clip.action === 'putdown' ? { flat: clip.target.prop ? 0.5 : 1 } : handOf(clip.action));
        if (!row || T < clip.t0 || T > clip.t1 + 0.16 || (clip.target && ![clip.hand ?? 'R', 'both'].flatMap((h) => (h === 'both' ? ['L', 'R'] : [h])).includes(s) && clip.hand !== 'both')) continue;
        if (row.point && !clip.target && s === 'L' && !isMotion(clip.action)) continue;
        const w = ease((T - clip.t0) / 0.16) * (1 - ease((T - clip.t1) / 0.16));
        ['fist', 'flat', 'point', 'palmed'].forEach((n, i) => { hands[s][i] = lerp(hands[s][i], row[n] ?? 0, w); });
        if (row.palm && !(clip.action === 'wave' && s === 'L')) twist = lerp(twist, row.palm === 'front' ? -88 : 80, w);
      }
      if (Math.abs(twist) > 0.5) nodes[J(`wrist_${s}`)].q = new Quaternion(...nodes[J(`wrist_${s}`)].q).multiply(euler([0, s === 'R' ? twist : -twist, 0])).toArray();
    }
    const y = k.squash[f] ?? 0; let world = solve(master, nodes, new Matrix4()); if ((c.rig?.natural || c.quad) && !base.seated && restLimbs(c, nodes, world, base)) world = solve(master, nodes, new Matrix4());
    if (human(c) && !base.seated) { // 고친 자세가 바닥을 뚫거나 뜨면 그만큼만 옮긴다
      const own = c.rig?.natural && !base.palms; // 손을 짚는 동작이 아니면 몸은 발로 서 있고, 바닥에 닿는 손은 손목을 젖혀 피한다(손끝 때문에 몸이 떠오르지 않게)
      if (own) for (const s of ['L', 'R']) liftHand(master, nodes, world, s);
      const low = lowestPoint(own ? c.noArms ??= { ...master, parts: master.parts.filter((p) => !/_(elbow|wrist|shoulder)_/.test(p.joint) && !isCloth(p)) } : master, world);
      if (low < -0.004 || (low > 0.012 && base.hop < 0.004 && lowestPoint(master, base.world) < 0.01)) { nodes[root].p = [nodes[root].p[0], nodes[root].p[1] - low - 0.002, nodes[root].p[2]]; for (const n of Object.keys(world)) world[n].elements[13] -= low + 0.002; }
    }
    if (Math.abs(y) > 1e-4) { // 부피를 지키며 눌리고 늘어난다. 발이 닿은 바닥을 기준으로 한다
      const s = [1 - y / 2, 1 + y, 1 - y / 2], R = world[root].clone(), S = R.clone().multiply(new Matrix4().makeScale(...s)).multiply(R.clone().invert());
      nodes[root].s = s;
      for (const n of Object.keys(world)) world[n].premultiply(S);
    }
    const quad = !human(c) && !master.freeFace && Boolean(k.ears && master.joints.some((j) => j.short === 'ear_L')), seen = faceAt(actor, k.blinks, T, base.morph), face = quad ? quadFace(seen, base.morph) : seen, aim = base.aim;
    if (aim) { face.x = clamp(aim[0] / 40, -1, 1) * 0.02; face.y = clamp(-aim[1] / 40, -1, 1) * 0.008; }
    const mouth = mouthMorph(base.morph, face.mouth);
    return { ...base, ...(quad ? { morph: {} } : {}), nodes, world, face: { blink: face.blink, wide: face.wide, x: face.x, y: face.y }, ...(mouth ? { mouth } : {}), hands, ...(k.hair ? { hair: k.hair[f] } : {}) };
  }
  function poseAt(actorId, f) {
    const key = `${actorId}:${f}`;
    if (cache.has(key)) return cache.get(key);
    const actor = actorsIn.find((a) => a.id === actorId);
    const c = chars[actorId], master = c.master, an = c.anchors, T = f / fps;
    const { pose, ik, morph, tr, mocap } = chars[actorId].rig ? flowPose(actor, f) : composePose(actor, T, f);
    const J = (s) => `${master.prefix}_j_${s}`;
    const nodes = {};
    for (const j of master.joints) nodes[j.name] = { p: [...j.t], q: euler(pose[j.short] ?? [0, 0, 0]).toArray() };
    const root = master.joints[0].name, body = J('body');
    const yawQ = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), tr.yaw * D2R);
    nodes[root] = { p: [tr.x, 0, tr.z], q: yawQ.toArray() };
    const floorHeight = actor.clips.reduce((h, k) => (k.action === 'stairs' && T >= k.t1 ? h + stairPlan(k).H : h), 0);
    if (pose.back) nodes[body].p[2] -= pose.back;
    const knees = hasKnees(master);
    if (knees) solveLegs(master, nodes, pose); // 낮추기·발 들기·보행은 무릎을 굽혀 처리한다
    else {
      if (pose.drop) {
        nodes[body].p[1] -= pose.drop;
        for (const j of master.joints) if (j.parent === body && /_(hip|leg)_/.test(j.name)) nodes[j.name].p[1] += pose.drop;
      }
      for (const [short, key2] of [['hip_L', 'stepL'], ['hip_R', 'stepR'], ['leg_FL', 'stepFL'], ['leg_FR', 'stepFR'], ['leg_BL', 'stepBL'], ['leg_BR', 'stepBR']]) {
        if (pose[key2] && nodes[J(short)]) nodes[J(short)].p[1] += pose[key2];
      }
    }
    for (const m of mocap) {
      for (const [s, q] of Object.entries(m.q)) nodes[J(s)].q = new Quaternion(...nodes[J(s)].q).slerp(q, m.w * (1 - (m.free[s] ?? 0))).toArray();
    }
    if (master.limits) for (const [s, lim] of Object.entries(master.limits)) if (nodes[J(s)]) nodes[J(s)].q = limited(nodes[J(s)].q, lim); // 등록 자료가 정한 관절 회전 범위
    // 보행 중(무릎 MASTER)에는 발 위치를 IK 가 정하므로 자동 접지를 쓰지 않는다(달리기의 뜨는 구간 유지)
    // 걷거나 뛰는 중이 아니면 몸은 언제나 땅에 닿아 있다(일어나는 도중에 떠오르지 않게)
    const gait = knees && !(c.rig?.natural && !tr.loco && !floorHeight && !actor.clips.some((k) => k.action === 'stairs' && T >= k.t0 && T < k.t1)) ? clamp(pose.g ?? 0) : 0;
    // 접지: 팔을 뺀 최저점을 지면에(앉으면 좌면에) 맞춘다
    const grounded = () => {
      const world = solve(master, nodes, new Matrix4());
      const noArms = (pose.hands ?? 0) > 0.5 ? master : { ...master, parts: master.parts.filter((p) => !/_m_(upperarm|forearm|hand)_/.test(p.name) && !(c.rig?.natural && isCloth(p))) }; // 손을 짚는 동작은 손도 땅에 닿는다
      nodes[root].p[1] = 0;
      const w0 = solve(master, nodes, new Matrix4());
      nodes[root].p[1] = -lowestPoint(noArms, w0) * (1 - gait) + (pose.lift ?? 0) + (pose.seat ?? 0) + floorHeight;
      return world;
    };
    grounded();
    // 마시거나 먹는 동안에는 고개를 멀리 돌리지 않는다(입이 손에서 멀어져 팔이 가슴을 가로지른다)
    const sip = act && c.rig ? actor.clips.reduce((w, k) => (/^(sip|bite|snicker|facepalm)$/.test(k.action ?? '') && T > k.t0 - 0.2 && T < k.t1 + 0.2 ? Math.max(w, ease((T - k.t0 + 0.2) / 0.4) * (1 - ease((T - k.t1 + 0.2) / 0.4))) : w), 0) : 0, facing = sip ? nodes[J('head')].q : null;
    const aim = actor.gaze ? applyGaze(actor, nodes, f, T) : null;
    if (actor.turn) applyTurn(actor, nodes, T);
    if (sip) nodes[J('head')].q = new Quaternion(...nodes[J('head')].q).slerp(new Quaternion(...facing), 0.7 * sip).toArray();

    // 앉거나 누운 몸, 모션 캡처(이미 사람의 골반 움직임이 들어 있다)는 그대로 둔다
    const standing = c.rig?.natural && knees ? ease((new Vector3(0, 1, 0).applyQuaternion(new Quaternion(...nodes[body].q)).y - 0.8) / 0.15) * (1 - ease((pose.seat ?? 0) / 0.05)) * (1 - Math.min(1, mocap.reduce((n, m) => n + m.w, 0))) * (1 - (tr.loco?.run ?? 0)) : 0, unbent = c.rig?.natural ? structuredClone(nodes) : null;
    if (unbent) humanBend(c, nodes, pose, pose.torso?.[0] ?? 0, standing);
    const eat = { L: 0, R: 0 }, slot = {};
    if (an.joint('shoulder_R')) applyArmIK();

    function applyArmIK() {
      const specs = {};
      for (const side of ['L', 'R']) specs[side] = ik[side].filter((s) => s.w > 1e-3);
      if (!specs.L.length && !specs.R.length) return;
      const torso = J('torso');
      const baseTorso = new Quaternion(...(unbent ?? nodes)[torso].q);
      const worldOf = (s, m) => {
        if (s.local && s.fit) { // 어깨 가운데에서 잰 거리를 팔 길이에 맞춘다(기준은 뉴비)
          const mid = an.joint('shoulder_R').t[1], k = clamp(reachOf('R').max / 0.72, 0.4, 1.1), wide = Math.abs(an.joint('shoulder_R').t[0]) / 0.477;
          if (s.palm) { // 가슴 앞에서 손바닥을 맞댄다. 어깨가 넓어 팔이 모자라면 닿을 때까지 몸 쪽으로 당긴다
            const side = Math.sign(s.palm.normal[0]) < 0 ? 'L' : 'R', from = V(an.joint(`shoulder_${side}`).t).multiply(V([SHRUG_IN, 1, 0])).add(V([0, 0, SHRUG * 0.95 * an.bodyHalf[2]])), long = (V(an.joint(`elbow_${side}`).t).length() + V(an.joint(`wrist_${side}`).t).length()) * 0.975, off = an.palm[side].clone().applyQuaternion(palmTurn(side, s.palm.finger, s.palm.normal)), p = V([s.local[0] * k, mid + (s.local[1] - 0.595) * k, an.bodyHalf[2] + s.local[2] * k]);
            for (let n = 0; n < 12 && p.clone().sub(off).distanceTo(from) > long; n++) p.z -= 0.02;
            return p.applyMatrix4(m[torso]);
          }
          return V([s.local[0] * (Math.abs(s.local[0]) < 0.25 ? k : wide), mid + (s.local[1] - 0.595) * k, s.front ? an.bodyHalf[2] + an.fore + s.local[2] * k : Math.max(an.bodyHalf[2] + 0.06, s.local[2] * k)]).applyMatrix4(m[torso]);
        }
        if (s.local) { const at = V(s.local).applyMatrix4(m[torso]); if (s.palm?.hold) at.y = Math.max(at.y, m[torso].elements[13] + s.local[1] + 0.05); return at; } // 몸을 숙여도 든 물건은 탁자 아래로 내려가지 않는다
        if (s.self === 'ear') return V([(s.side === 'L' ? 1 : -1) * (Math.min(an.headHalf, 0.34) + 0.07), an.mouth.y * 0.45 + an.eyes.y * 0.55, an.mouth.z * 0.35]).add(V(s.offset ?? [0, 0, 0])).applyMatrix4(m[J('head')]);
        if (s.rootAt) return V(s.rootAt).applyQuaternion(yawQ).add(V([tr.x, 0, tr.z])); // 몸 앞의 고정된 높이(물건 밀기)
        if (s.self) {
          const local = an[s.self].clone().add(V(s.offset ?? [0, 0, 0]));
          if (s.useProp) {
            // 손에 든 소품의 '쓰는 위치'가 입에 오도록 손 위치를 역산
            const held = carried(actorId, T).find((h) => h.ev.attach.at?.startsWith('hand') || (s.both && h.ev.attach.at === 'both'));
            if (held && s.both) { // 두 손으로 든 음식: 먹는 자리가 입에 오도록 두 손을 양옆에 둔다
              const i = info(held.prop), yaw = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), tr.yaw * D2R), side = s.sideOf === 'L' ? 1 : -1;
              return local.applyMatrix4(m[J('head')]).sub(V(s.use ?? i.use ?? [0, i.size[1], 0]).applyQuaternion(yaw.clone().multiply(euler(held.ev.tilt ?? [0, 0, 0])))).add(V([side * (i.size[0] / 2 + 0.01), held.ev.gripHeight ?? 0.06, 0]).applyQuaternion(yaw));
            }
            if (held) {
              const i = info(held.prop);
              const g = i.grip ?? [0, 0, 0], own = turned(held.prop, held.ev.attach.at.slice(-1)) ? [-g[0], g[1], -g[2]] : g;
              local.sub(V(s.use ?? i.use ?? [0, i.size[1], 0]).sub(V(own)).applyQuaternion(euler(held.ev.tilt ?? [0, 0, 0])));
            } else local.add(V([-0.04, -0.09, 0.06]));
          }
          return local.applyMatrix4(m[J('head')]);
        }
        const at = targetWorld(s, actorId, T);
        if (act && c.rig && s.target?.prop && s.clip.hand !== 'both') { // 물건이 몸에 바짝 붙어도 손은 몸 안으로 들어가지 않는다
          const v = at.clone().applyMatrix4(m[torso].clone().invert()), out = an.bodyHalf[2] + an.fore + 0.02;
          if (Math.abs(v.x) < an.bodyHalf[0] + 0.08 && v.z < out && v.z > -0.1 && v.y < an.joint('shoulder_R').t[1] + 0.1 && v.y > -0.05) { v.z = out; at.copy(v.applyMatrix4(m[torso])); }
        }
        return at;
      };
      const reachOf = (side) => {
        const a = V(an.joint(`elbow_${side}`).t), b = V(an.joint(`wrist_${side}`).t).add(an.hand[side]);
        return { a, b, max: a.clone().add(b).length() };
      };
      /** 손바닥을 대는 목표: 손목이 있을 자리와 방향(월드) */
      const palmAt = (s, side, m, goal) => {
        const g = s.palm, q = g.hold ? holdTurn(side, g.finger) : palmTurn(side, g.finger, g.normal);
        if (g.body) q.premultiply(new Quaternion().setFromRotationMatrix(m[g.body === 'head' ? J('head') : torso]));
        return { q, goal: goal.clone().sub((g.hold ? an.hand : an.palm)[side].clone().applyQuaternion(q)) };
      };
      const gripAt = (s, side) => s.palm ?? s.target?.palm ?? (s.target?.hug ? hugSide(s.target, actorId, side, T).palm : null);
      if (act && c.rig) { // 한 손을 뻗으면 그쪽 어깨가 앞으로 따라 나온다(아래팔이 가슴 모서리를 지나지 않는다). 얼굴은 그대로 앞을 본다
        const pull = (side) => specs[side].reduce((m, s) => (s.target && s.clip.action === 'putdown' && s.clip.hand !== 'both' ? Math.max(m, s.w) : m), 0), twist = TWIST * (pull('R') - pull('L'));
        if (Math.abs(twist) > 0.1) { baseTorso.multiply(euler([0, twist, 0])); nodes[J('head')].q = euler([0, -twist, 0]).multiply(new Quaternion(...nodes[J('head')].q)).toArray(); }
      }
      // 손이 닿지 않으면 허리를 숙인다
      const lower = [body, ...['hip', 'knee', 'foot'].flatMap((x) => [J(`${x}_L`), J(`${x}_R`)])];
      const bendTo = (deg) => { // 손이 닿을 만큼 더 숙인다: 상체만이 아니라 골반·다리까지 사람처럼 함께 움직인다
        if (unbent) for (const n of lower) nodes[n] = structuredClone(unbent[n]);
        nodes[torso].q = baseTorso.clone().multiply(euler([deg, 0, 0])).toArray();
        if (unbent) humanBend(c, nodes, pose, (pose.torso?.[0] ?? 0) + deg, standing);
      };
      let bend = 0;
      for (const side of ['L', 'R']) {
        for (const s of specs[side]) {
          if (!s.bend) continue;
          let need = 0;
          for (let pitch = 0; pitch <= (s.clip?.maxBend ?? 86); pitch += 2) {
            bendTo(pitch);
            const m = solve(master, nodes, new Matrix4());
            const shoulder = V(an.joint(`shoulder_${side}`).t).applyMatrix4(m[torso]);
            need = pitch;
            const palm = gripAt(s, side), far = palm ? palmAt({ palm }, side, m, worldOf(s, m)).goal : worldOf(s, m), max = palm ? reachOf(side).a.length() + V(an.joint(`wrist_${side}`).t).length() : reachOf(side).max;
            if (shoulder.distanceTo(far) <= max * 0.985) break;
          }
          bend = Math.max(bend, need * s.w);
        }
      }
      bendTo(bend);
      const head = J('head');
      nodes[head].q = new Quaternion(...nodes[head].q).multiply(euler([(act ? -0.7 : -0.45) * bend, 0, 0])).toArray(); // 연기 장면은 숙여도 얼굴이 보이게 고개를 더 든다
      for (const side of ['L', 'R']) {
        const reach = reachOf(side), { a } = reach;
        const sj = J(`shoulder_${side}`), ej = J(`elbow_${side}`);
        for (const s of specs[side]) {
          const m = solve(master, nodes, new Matrix4());
          const held = s.useProp && !s.both ? carried(actorId, T).find((h) => h.ev.attach.at === `hand_${side}` && slotFor(h.prop)) : null;
          const palm = gripAt(s, side); let goal, b = reach.b, face = null;
          if (held) { // 끼워 잡은 소품: 손목 방향이 정해져 있으므로 손목 자리를 맞춘다
            const slot = slotFor(held.prop), q = slotQuat(slot, side, yawQ, new Quaternion().setFromRotationMatrix(m[head]), 1);
            goal = an[s.self].clone().add(V(s.offset ?? [0, 0, 0])).applyMatrix4(m[head]).sub(V(s.use ?? info(held.prop).use).sub(V(slot.grip)).applyQuaternion(q)).sub(an.hand[side].clone().applyQuaternion(slotWrist(q, side)));
            b = V(an.joint(`wrist_${side}`).t); eat[side] = Math.max(eat[side], s.w);
          } else if (palm) { ({ q: face, goal } = palmAt({ palm }, side, m, worldOf(s, m))); b = V(an.joint(`wrist_${side}`).t); }
          else goal = worldOf(s, m);
          goal.applyMatrix4(m[torso].clone().invert());
          let cross = 0;
          if (act && c.rig) { // 손이 가슴 앞을 가로지르면 어깨도 앞으로 따라 나온다(팔이 몸통 모서리를 뚫지 않는다)
            const t = V(an.joint(`shoulder_${side}`).t), wide = Math.abs(t.x); cross = ease((wide - goal.x * Math.sign(t.x)) / (0.95 * wide)) * ease((goal.z + 0.05) / 0.3) * ease((0.62 - (goal.y - t.y)) / 0.25);
            nodes[sj].p = V(nodes[sj].p).lerp(V([t.x * SHRUG_IN, t.y, Math.max(t.z, SHRUG * an.bodyHalf[2])]), cross * s.w).toArray();
          }
          const v = goal.sub(V(nodes[sj].p));
          const want = v.length();
          // 팔꿈치 각도: 어깨-손 거리가 목표와 같아지도록
          let best = 0, err = Infinity;
          for (let phi = 0; phi >= -145; phi -= 1) {
            const d = Math.abs(a.clone().add(b.clone().applyAxisAngle(new Vector3(1, 0, 0), phi * D2R)).length() - want);
            if (d < err - 1e-9) { err = d; best = phi; }
          }
          const chain = a.clone().add(b.clone().applyAxisAngle(new Vector3(1, 0, 0), best * D2R)).normalize();
          const q = new Quaternion().setFromUnitVectors(chain, v.normalize());
          let flat = new Quaternion();
          if (face) { // 손목은 다 닿았을 때의 팔을 기준으로 잰다(풀리는 도중에 도는 방향이 뒤집히지 않는다)
            const keep = [nodes[sj].q, nodes[ej].q]; nodes[sj].q = q.toArray(); nodes[ej].q = euler([best, 0, 0]).toArray();
            flat = new Quaternion().setFromRotationMatrix(solve(master, nodes, new Matrix4())[ej]).invert().multiply(face); [nodes[sj].q, nodes[ej].q] = keep;
          }
          nodes[sj].q = new Quaternion(...nodes[sj].q).slerp(q, s.w).toArray();
          if (cross > 0 && s.w < 1) nodes[sj].q = euler([0, 0, (side === 'L' ? 1 : -1) * WIDEN * cross * 4 * s.w * (1 - s.w)]).multiply(new Quaternion(...nodes[sj].q)).toArray(); // 옆구리에서 가슴 앞으로 옮기는 동안 몸통을 돌아서 간다
          nodes[ej].q = new Quaternion(...nodes[ej].q).slerp(euler([best, 0, 0]), s.w).toArray();
          nodes[J(`wrist_${side}`)].q = new Quaternion(...nodes[J(`wrist_${side}`)].q).slerp(flat, s.w).toArray();
        }
      }
    }

    if (isStudio(scene.world) && isHumanoid(master)) for (const { prop, ev } of carried(actorId, T)) {
      const side = ev.attach.at === 'hand_L' ? 'L' : ev.attach.at === 'hand_R' ? 'R' : null;
      if (!side || !slotFor(prop)) continue;
      const m = solve(master, nodes, new Matrix4()), turn = (j) => new Quaternion().setFromRotationMatrix(m[J(j)]), arm = turn(`elbow_${side}`);
      const q = slotQuat(slotFor(prop), side, yawQ, turn('head'), eat[side]);
      // 손목이 꺾이는 한계: 넘으면 소품이 팔을 따라 돈다
      const z = V([0, 0, 1]).applyQuaternion(q), fore = V([0, -1, 0]).applyQuaternion(arm), over = z.angleTo(fore) - (50 + 60 * eat[side]) * D2R;
      if (over > 0) q.premultiply(new Quaternion().setFromAxisAngle(z.cross(fore).normalize(), over));
      nodes[J(`wrist_${side}`)].q = arm.invert().multiply(slotWrist(q, side)).toArray();
      slot[side] = q;
    }
    grounded();
    let height = 0;
    const ride = rideAt(actor, T);
    if (ride) { // 태운 쪽의 머리(네발이면 등) 위로 옮긴다
      const on = chars[ride.on], st = actorAt(ride.on, f), quad = !on.anchors.joint('torso');
      const seat = ride.at === 'arms' // 안긴 자리: 가슴 앞, 옆으로 누운 방향
        ? st.world[`${on.master.prefix}_j_torso`].clone().multiply(new Matrix4().makeTranslation(0.05, 0.1 * on.anchors.eyeHeight / 1.66 - 0.08, on.anchors.bodyHalf[2] + an.bodyHalf[0] + 0.09)).multiply(new Matrix4().makeRotationY(Math.PI / 2)).multiply(new Matrix4().makeTranslation(0, -an.bodyMid.y * 0.72, 0))
        : st.world[`${on.master.prefix}_j_${quad ? on.anchors.bodyJoint : 'head'}`].clone().multiply(new Matrix4().makeTranslation(...(quad ? [on.anchors.bodyMid.x, on.anchors.bodyMid.y + on.anchors.bodyHalf[1], on.anchors.bodyMid.z] : [0, on.anchors.headTop, 0])));
      const q = new Quaternion().setFromRotationMatrix(seat), own = V(nodes[root].p);
      const top = V([0, own.y, 0]).applyQuaternion(q).add(new Vector3().setFromMatrixPosition(seat));
      nodes[root].p = own.lerp(top, ride.w).add(V([0, ride.arc, 0])).toArray();
      nodes[root].q = yawQ.clone().slerp(q, ride.w).toArray();
      height = nodes[root].p[1];
    }
    const look = stateAt(actor.state, T);
    const state = { ...(look ? { look } : {}), master, nodes, morph, lift: (pose.lift ?? 0) + (pose.seat ?? 0) + height, yaw: tr.yaw, speed: tr.speed, world: solve(master, nodes, new Matrix4()), ...(slot.L || slot.R ? { slot } : {}) };
    if (act) { // 연기 단계가 쓰는 값: 손이 할 일이 있는가, 뜬 높이, 눌러도 되는가, 눈동자가 볼 쪽
      const busy = Object.fromEntries(['L', 'R'].map((s) => [s, Math.min(1, ik[s].reduce((n, x) => n + x.w, 0))]));
      Object.assign(state, { busy, touch: Object.fromEntries(['L', 'R'].map((s) => [s, Math.min(1, ik[s].reduce((n, x) => n + (x.target || x.self ? x.w : 0), 0))])), hop: ride ? 0 : pose.lift ?? 0, palms: (pose.hands ?? 0) > 0.5, planted: Boolean(c.rig?.natural && tr.loco && tr.loco.run < 0.5 && (pose.g ?? 0) > 0.6), seated: Boolean(ride) || (pose.seat ?? 0) > 0.05, loose: ride ? 0 : 1 - 0.8 * Math.max(busy.L, busy.R), ...(aim ? { aim } : {}) });
    }
    cache.set(key, state);
    return state;
  }

  // ── 효과(눈물·땀·크림) ────────────────────────────────────────────────
  function effects(T, actors) {
    const out = [];
    for (const actor of actorsIn) {
      const st = actors[actor.id], c = chars[actor.id], an = c.anchors, m = st.world[`${c.master.prefix}_j_head`];
      const at = (x, y, z) => V([x, y, z]).applyMatrix4(m).toArray();
      const quad = !isHumanoid(c.master), big = quad ? 0.8 : 1;
      const own = act && scene.world?.film === 'cinematic', last = own && quad ? (actor.expressions ?? []).findLast((x) => x.t <= T) : null; // 네발 캐릭터는 기본 얼굴을 지키므로(모양이 바뀌지 않는다) 표정 이름으로 운다
      const cry = Math.max(st.morph.cry ?? 0, last?.name === 'cry' ? 0.9 * Math.min(1, (T - last.t) / 0.4) : 0), crying = own && (cry > 0.4 || (st.look?.tears ?? 0) > 0.08);
      if (own) out.push(...faceDrops({ cry, tears: st.look?.tears ?? 0, sweat: st.look?.sweat ?? 0 }, T, at, an));
      if (!own && (st.morph.cry ?? 0) > 0.4) {
        for (const sx of [-1, 1]) {
          const u = (T * 1.5 + (sx > 0 ? 0.5 : 0)) % 1;
          out.push({ kind: 'tear', p: at(sx * (quad ? 0.075 : 0.085), an.eyes.y - 0.06 - 0.2 * u * big, an.eyes.z + 0.03), s: 0.032 * big * st.morph.cry * (1 - 0.5 * u) });
        }
      }
      if (!crying && (st.morph.flustered ?? 0) > 0.4) {
        const u = (T * 0.9) % 1;
        if (own) { const d = an.damp[0]; out.push({ kind: 'bead', p: at(d.x, d.y + 0.03 - 0.07 * u, d.z), s: 0.042 * big * st.morph.flustered * (u > 0.8 ? (1 - u) / 0.2 : 1), a: 1 }); } // 허공이 아니라 관자놀이에서 흐른다
        else out.push({ kind: 'sweat', p: at(an.headHalf * 0.92, an.headTop - 0.08 - 0.09 * u, an.mouth.z - 0.02), s: 0.05 * big * st.morph.flustered });
      }
      for (const clip of actor.clips) {
        for (const fx of FX_ACTIONS.has(clip.action) ? actionFx(clip, T, an) : []) {
          const p = fx.joint === 'above' ? V(at(0, an.headTop, 0)).add(V(fx.p).applyAxisAngle(V([0, 1, 0]), st.yaw * D2R)) : V(fx.p).applyMatrix4(st.world[`${c.master.prefix}_j_${fx.joint}`]);
          out.push({ kind: fx.kind, p: p.toArray(), s: fx.s });
        }
      }
      if (st.look) out.push(...drips(own ? { ...st.look, tears: 0, sweat: 0 } : st.look, T, at, an, quad));
      for (const fx of actor.fx ?? []) {
        if (T < fx.t0 || T >= fx.t1) continue;
        if (fx.kind === 'cream') {
          for (const [dx, dy, r] of [[-0.07, -0.005, 0.034], [-0.035, -0.035, 0.022], [0.085, 0.02, 0.026]]) {
            out.push({ kind: 'cream', p: at(an.mouth.x + dx, an.mouth.y + dy, an.mouth.z + 0.008), s: r });
          }
        }
      }
    }
    for (const e of scene.effects ?? []) {
      if (T < e.t || T > e.t + 4) continue;
      out.push(...(e.kind === 'pour' ? stream(e, T) : burst(e, effectOrigin(e), T)));
    }
    return out;
  }
  /** 병 입구에서 컵까지 이어지는 음료 줄기 */
  function stream(e, T) {
    if (T > e.t + e.duration) return [];
    const top = (id, y) => { const p = props.get(id), s = propState(p, T); return V([0, y ?? info(p).size[1], 0]).applyQuaternion(new Quaternion(...s.q)).add(V(s.p)); }, a = top(e.prop), b = top(e.to, 0.05), out = [], n = 18, on = Math.min(1, (T - e.t) / 0.18), off = Math.max(0, (T - e.t - e.duration + 0.18) / 0.18);
    for (let i = 0; i < n; i++) { const u = (i + ((T * 9) % 1)) / n; if (u > on || u < off) continue; const k = Math.min(1, u * 2.2); out.push({ kind: e.color ?? 'juice', p: [lerp(a.x, b.x, k), lerp(a.y, b.y, u * u * 0.75 + u * 0.25), lerp(a.z, b.z, k)], s: 0.0125 * (1 - 0.25 * u), a: 1, stream: true }); }
    return out;
  }
  const origins = new Map();
  /** 효과가 시작된 자리(그 순간의 캐릭터·소품 위치) */
  function effectOrigin(e) {
    if (e.pos) return e.pos;
    if (!origins.has(e)) {
      const f = clamp(Math.round(e.t * fps), 0, frames - 1);
      const p = e.actor ? actorPoint(e.actor, e.at ?? 'body', f, e.offset) : V(propAt(e.prop, f).center ?? propAt(e.prop, f).p).add(V(e.offset ?? [0, 0, 0]));
      if (e.floor) p.y = 0.03;
      origins.set(e, p.toArray());
    }
    return origins.get(e);
  }

  // ── 카메라 ─────────────────────────────────────────────────────────
  const propStates = new Map();
  const propAt = (id, f) => {
    const key = `${id}:${f}`;
    if (!propStates.has(key)) propStates.set(key, propState(props.get(id), f / fps));
    return propStates.get(key);
  };
  const subjectPoints = (id, part, f) => {
    if (chars[id]) {
      const st = actorAt(id, f);
      return chars[id].master.parts.filter((p) => PARTS[part].test(p.name)).flatMap((p) => p.points.map((q) => V(q).applyMatrix4(st.world[p.joint])));
    }
    const prop = props.get(id);
    if (!prop) throw new Error(`camera subject ${id} 가 없음`);
    const s = propAt(id, f), [lo, hi] = info(prop).bounds;
    const out = [];
    for (const x of [lo[0], hi[0]]) for (const y of [lo[1], hi[1]]) for (const z of [lo[2], hi[2]]) out.push(propPoint(info(prop), s, [x, y, z]));
    return out;
  };
  const range = bg?.camera ?? { azimuth: [-75, 75], maxDistance: 16 };
  for (const s of scene.camera.shots) if (!PRESETS[s.preset]) throw new Error(`unknown camera preset ${s.preset}`);
  let track = null;
  // 연기 장면: 멀리 물러난 카메라가 배경 건물 속에 들어가면 건물 앞까지만 물러난다(보는 방향은 그대로)
  const blocks = scene.world?.acting === 'full' ? (bg?.zones ?? []).flatMap((z) => (registry.backgrounds[z.id].occluders ?? registry.backgrounds[z.id].more?.occluders ?? []).filter(([lo, hi]) => lo[1] < 0.1 && hi[0] - lo[0] > 1).map(([lo, hi]) => [[lo[0] + z.dx, lo[1], lo[2]], [hi[0] + z.dx, hi[1], hi[2]]])) : [];
  const outside = (c) => {
    const p = c?.pos, box = p && blocks.find(([lo, hi]) => p.every((v, i) => v > lo[i] - 0.1 && v < hi[i] + 0.1));
    if (!box) return c;
    const q = c.target, into = Math.max(...p.map((v, i) => { const d = v - q[i]; return Math.abs(d) < 1e-6 ? -Infinity : ((d > 0 ? box[0][i] - 0.1 : box[1][i] + 0.1) - q[i]) / d; }));
    return into > 0.3 && into < 1 ? { ...c, pos: p.map((v, i) => q[i] + (v - q[i]) * into) } : c;
  };
  const camera = () => (track ??= cameraTrack({
    shots: scene.camera.shots, frames, fps, aspect: width / height, range, points: subjectPoints,
    yawOf: (id, f) => (chars[id] ? ((actorAt(id, f).yaw + 540) % 360) - 180 : 0),
  }).map(outside));

  const frame = (f) => {
    const T = f / fps;
    const actors = Object.fromEntries(actorsIn.map((a) => [a.id, actorAt(a.id, f)]));
    const state = {};
    for (const p of props.values()) state[p.id] = { asset: p.asset, ...propAt(p.id, f) };
    return { actors, props: state, camera: camera()[f], fx: effects(T, actors) };
  };
  // actor·prop·points 는 카메라를 정하는 쪽(shotplan)이 카메라 없이 자세만 읽을 때 쓴다
  const base = { frames, fps, frame, props, chars, registry, background: bg, actor: actorAt, prop: propAt, points: subjectPoints, hits: hitsOf };
  if (!scene.time?.length) return base;
  // 슬로모션·순간 정지: 화면 프레임 → 장면 시각. 사이 프레임은 앞뒤를 이어 만들고, 멈춘 동안에는 천천히 다가간다
  const map = timeMap(scene.time, duration), total = Math.round(map.seconds * fps);
  const warped = (i) => {
    const x = map.source(i / fps) * fps, f = Math.min(frames - 1, Math.floor(x + 1e-6)), fr = blendFrames(frame(f), frame(Math.min(frames - 1, f + 1)), Math.max(0, x - f));
    const s = map.span(i / fps);
    if (s.kind !== 'hold') return fr;
    const u = (i / fps - s.o0) / (s.o1 - s.o0);
    return { ...fr, camera: { ...fr.camera, fov: fr.camera.fov * (1 - 0.12 * ease(u / 0.35)) } };
  };
  return { ...base, frames: total, frame: warped, sourceFrames: frames };
}

const round = (x) => Math.round(x * 1e5) / 1e5;

export function bake(scene, masters, registry) {
  const ev = createEvaluator(scene, masters, registry);
  const out = [];
  const R = (a) => a.map(round), R2 = (o) => Object.fromEntries(Object.entries(o).map(([n, v]) => [n, round(v)]));
  const falling = /^(rain|snow)$/.test(scene.world?.weather ?? ''); // 비·눈은 시간에 따라 움직인다
  for (let f = 0; f < ev.frames; f++) {
    const fr = ev.frame(f);
    const entry = {
      actors: Object.fromEntries(Object.entries(fr.actors).map(([id, a]) => [id, {
        nodes: Object.fromEntries(Object.entries(a.nodes).map(([n, v]) => [n, { p: R(v.p), q: R(v.q), ...(v.s ? { s: R(v.s) } : {}) }])),
        morph: Object.fromEntries(Object.entries(a.morph).map(([n, v]) => [n, round(v)])),
        lift: round(a.lift),
        ...(a.look ? { look: R2(a.look) } : {}),
        ...(a.face ? { face: R2(a.face), hands: { L: R(a.hands.L), R: R(a.hands.R) }, ...(a.mouth ? { mouth: R2(a.mouth) } : {}), ...(a.hair ? { hair: R(a.hair) } : {}) } : {}),
      }])),
      props: Object.fromEntries(Object.entries(fr.props).map(([id, p]) => {
        const row = { visible: p.visible, p: R(p.p), q: R(p.q) };
        if (p.asset) Object.assign(row, { asset: p.asset, open: round(p.open), hide: p.hide });
        if (p.bites) row.bites = p.bites.map(R);
        if (p.look) row.look = R2(p.look);
        if (p.level !== undefined) row.level = round(p.level);
        if (p.scale) row.scale = round(p.scale);
        if (p.squash) row.squash = { node: p.squash.node, v: round(p.squash.v) };
        if (p.center) row.center = R(p.center); // 접지 그림자 위치를 정한다(렌더 캐시 키에 필요)
        return [id, row];
      })),
      camera: { pos: R(fr.camera.pos), target: R(fr.camera.target), fov: round(fr.camera.fov) },
    };
    if (fr.camera.preset) Object.assign(entry.camera, { preset: fr.camera.preset, part: fr.camera.part, subjects: fr.camera.subjects });
    if (fr.camera.hide) entry.camera.hide = fr.camera.hide;
    if (fr.camera.gone) entry.camera.gone = fr.camera.gone;
    if (fr.fx?.length) entry.fx = fr.fx.map((x) => ({ kind: x.kind, p: R(x.p), s: round(x.s), ...(x.a !== undefined ? { a: round(x.a), r: round(x.r ?? 0) } : {}), ...(x.stream ? { stream: true } : {}) }));
    if (falling) entry.t = f;
    out.push(entry);
  }
  return out;
}

export { CHAR_KEY };
