// 엔진 중립 동작 평가기. Scene JSON + masters.json → 프레임별 관절 TRS·표정·카메라·소품.
// Node(Blender용 bake)와 브라우저(Three.js 미리보기)가 같은 코드를 쓴다. 좌표는 glTF(Y-up, +Z 정면).
// three 는 수학 클래스만 쓴다.
import { Euler, Matrix4, Quaternion, Vector3 } from 'three';

export const SCENE_SCHEMA = 'globloani.scene/1';
export const EXPRESSIONS = ['default', 'happy', 'surprise', 'sad', 'angry'];
const D2R = Math.PI / 180;
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const lerp = (a, b, t) => a + (b - a) * t;
const ease = (t) => { t = clamp(t); return t * t * (3 - 2 * t); };
const sin = Math.sin, PI = Math.PI, TAU = Math.PI * 2;
const bump = (t) => (t <= 0 || t >= 1 ? 0 : sin(PI * t));
const angleDelta = (a, b) => ((b - a + 540) % 360) - 180;

// ── 동작 정의 ────────────────────────────────────────────────────────────
// 반환: { 관절short: [rx, ry, rz](도), lift(m), drop(m), back(m) }
// +rx: 위쪽이 앞(+Z)으로 / 팔·다리(아래로 뻗은 것)는 -rx 가 앞으로.
const NOOB_LEG = 0.775;

function noobWalk(ctx, run) {
  const amp = run ? 44 : 27;
  const cycle = 4 * NOOB_LEG * sin(amp * D2R); // 한 주기 이동거리 → 발 미끄러짐 방지
  const ph = (ctx.dist / cycle) * TAU;
  const s = sin(ph);
  const arm = run ? 52 : 26;
  return {
    hip_L: [-amp * s, 0, 0], hip_R: [amp * s, 0, 0],
    foot_L: [amp * s * 0.55, 0, 0], foot_R: [-amp * s * 0.55, 0, 0],
    shoulder_L: [arm * s, 0, run ? 6 : 2], shoulder_R: [-arm * s, 0, run ? -6 : -2],
    elbow_L: [run ? -70 : -12 + 8 * s, 0, 0], elbow_R: [run ? -70 : -12 - 8 * s, 0, 0],
    body: [run ? 12 : 3, 0, 0], torso: [0, (run ? 7 : 4) * s, 0], head: [run ? -8 : -2, -(run ? 6 : 3) * s, 0],
    lift: run ? 0.11 * Math.abs(sin(ph)) : 0,
  };
}

const noobIdle = (ctx) => ({
  torso: [1.2 * sin(ctx.T * 2.1), 0, 0],
  head: [-1.0 * sin(ctx.T * 2.1 + 0.6), 0, 1.2 * sin(ctx.T * 1.3)],
  shoulder_L: [2 * sin(ctx.T * 2.1), 0, 1.5 * sin(ctx.T * 2.1)],
  shoulder_R: [2 * sin(ctx.T * 2.1), 0, -1.5 * sin(ctx.T * 2.1)],
});

const sitPose = (c, b) => ({
  body: [-6, 0, 0], torso: [-3 * b, 0, 0], head: [4 - 6 * Math.abs(b), 0, 4 * b],
  hip_L: [-84, 0, 4], hip_R: [-84, 0, -4],
  shoulder_L: [30, 0, 18], shoulder_R: [30, 0, -18], elbow_L: [-20, 0, 0], elbow_R: [-20, 0, 0],
  back: 0.34,
});

const NOOB = {
  idle: noobIdle,
  walk: (c) => noobWalk(c, false),
  run: (c) => noobWalk(c, true),
  wave: (c) => {
    const up = ease(c.t / 0.42);
    const w = sin(c.t * TAU * 2.4);
    return {
      shoulder_R: [-8 * up, 0, -146 * up], elbow_R: [0, 0, (-18 + 26 * w) * up],
      head: [0, 0, -7 * up], torso: [0, 0, -3 * up],
    };
  },
  surprise: (c) => {
    const k = ease(c.t / 0.16);
    return {
      body: [-9 * k, 0, 0], head: [-10 * k, 0, 0],
      shoulder_L: [-28 * k, 0, 52 * k], shoulder_R: [-28 * k, 0, -52 * k],
      elbow_L: [-45 * k, 0, 0], elbow_R: [-45 * k, 0, 0],
      lift: 0.16 * bump(c.t / 0.36),
    };
  },
  sad: (c) => {
    const k = ease(c.t / 0.4);
    return {
      head: [24 * k, 0, 6 * k], torso: [8 * k, 0, 0],
      shoulder_L: [-6 * k, 0, -4 * k], shoulder_R: [-6 * k, 0, 4 * k], body: [2 * k, 0, 0],
    };
  },
  think: (c) => {
    const k = ease(c.t / 0.3);
    return { shoulder_R: [-62 * k, 0, 14 * k], elbow_R: [-108 * k, 0, 0], head: [5 * k, 0, 12 * k] };
  },
  offer: (c) => {
    const k = ease(c.t / 0.45);
    return {
      shoulder_R: [-72 * k, 0, 8 * k], elbow_R: [-14 * k, 0, 0],
      body: [9 * k, 0, 0], torso: [6 * k, 0, 0], head: [6 * k, 0, -8 * k],
    };
  },
  laugh: (c) => {
    const b = sin(c.t * TAU * 3.2);
    const k = ease(c.t / 0.2);
    return {
      torso: [(-5 + 4 * b) * k, 0, 0], head: [(-7 - 4 * b) * k, 0, 3 * b * k],
      shoulder_L: [-14 * k, 0, (24 + 5 * b) * k], shoulder_R: [-14 * k, 0, -(24 + 5 * b) * k],
      elbow_L: [-52 * k, 0, 0], elbow_R: [-52 * k, 0, 0],
    };
  },
  sit: (c) => sitPose(c, 0),
  sitlaugh: (c) => sitPose(c, sin(c.t * TAU * 3.2)),
  // 뒤로 넘어지기: 0.55초 낙하 → 반동 → 누운 채 유지
  fall: (c) => {
    const k = clamp(c.t / 0.52);
    const g = k * k;
    const bounce = c.t > 0.52 ? sin(clamp((c.t - 0.52) / 0.3) * PI) * 9 : 0;
    const flail = bump(c.t / 0.62);
    return {
      body: [-84 * g + bounce, 0, 0], head: [22 * g - 8 * flail, 0, 0],
      hip_L: [-22 * g - 16 * flail, 0, 4 * g], hip_R: [-10 * g + 10 * flail, 0, -4 * g],
      shoulder_L: [-105 * flail - 12 * g, 0, 40 * flail + 30 * g],
      shoulder_R: [-120 * flail - 12 * g, 0, -40 * flail - 30 * g],
      elbow_L: [-30 * flail, 0, 0], elbow_R: [-30 * flail, 0, 0],
      back: 0.34 * ease(c.t / 0.52),
    };
  },
  // 일어나기: 누움 → 앉기 → 무릎 없이 상체를 숙이며 일어섬
  getup: (c) => {
    const u = clamp(c.t / c.dur);
    const sit = ease(u / 0.42);
    const stand = ease((u - 0.48) / 0.52);
    const lying = { body: -84, head: 22, hip: -22, sh: -12, shz: 30, el: 0 };
    const sitting = { body: -6, head: 4, hip: -84, sh: 34, shz: 16, el: -20 };
    const crouch = bump((u - 0.48) / 0.52);
    const v = (key, end) => lerp(lerp(lying[key], sitting[key], sit), end, stand);
    return {
      body: [v('body', 0) + 30 * crouch, 0, 0], head: [v('head', 0) - 10 * crouch, 0, 0],
      hip_L: [v('hip', 0), 0, 4 * (1 - stand)], hip_R: [v('hip', 0), 0, -4 * (1 - stand)],
      shoulder_L: [v('sh', 0) - 40 * crouch, 0, v('shz', 0)],
      shoulder_R: [v('sh', 0) - 40 * crouch, 0, -v('shz', 0)],
      elbow_L: [v('el', 0), 0, 0], elbow_R: [v('el', 0), 0, 0],
      back: 0.34 * (1 - stand),
    };
  },
};

const GUBBY_LEG = 0.22;

function gubbyGait(ctx, run) {
  const amp = run ? 38 : 27;
  const cycle = 4 * GUBBY_LEG * sin(amp * D2R) * (run ? 1.7 : 1);
  const ph = (ctx.dist / cycle) * TAU;
  const s = sin(ph);
  const back = run ? sin(ph + 2.2) : -s; // 걷기: 대각 보행, 달리기: 앞뒤 번갈아
  return {
    leg_FL: [-amp * s, 0, 0], leg_FR: [-amp * (run ? s : -s), 0, 0],
    leg_BL: [-amp * back, 0, 0], leg_BR: [-amp * (run ? back : -back), 0, 0],
    body: [run ? 7 * sin(ph + 0.8) : 0, 0, run ? 0 : 2.5 * s],
    head: [run ? -5 * sin(ph + 0.8) : 2 * sin(ph * 2), 0, 0],
    ear_L: [run ? -22 - 12 * sin(ph) : 5 * sin(ph * 2), 0, 0],
    ear_R: [run ? -22 - 12 * sin(ph + 0.5) : 5 * sin(ph * 2 + 0.7), 0, 0],
    tail: [0, 14 * s, 0],
    lift: run ? 0.09 * Math.abs(sin(ph)) : 0.012 * Math.abs(sin(ph * 2)),
  };
}

const gubbyIdle = (ctx) => {
  const twitch = bump(((ctx.T + 0.4) % 2.3) / 0.28);
  return {
    head: [1.6 * sin(ctx.T * 2.4), 0, 0], body: [0.6 * sin(ctx.T * 2.4 + 1), 0, 0],
    ear_L: [2 * sin(ctx.T * 2.4), 0, -14 * twitch], ear_R: [2 * sin(ctx.T * 2.4 + 0.5), 0, 0],
    tail: [0, 7 * sin(ctx.T * 3), 0],
  };
};

function mixPose(a, b, w) {
  const out = {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (Array.isArray(a[k] ?? b[k])) out[k] = [0, 1, 2].map((i) => lerp(a[k]?.[i] ?? 0, b[k]?.[i] ?? 0, w));
    else out[k] = lerp(a[k] ?? 0, b[k] ?? 0, w);
  }
  return out;
}

const GUBBY = {
  idle: gubbyIdle,
  walk: (c) => gubbyGait(c, false),
  run: (c) => gubbyGait(c, true),
  // 속도에 따라 대기 ↔ 걷기 ↔ 달리기를 연속으로 섞는다(끊어 바꾸면 관절이 튄다)
  follow: (c) => mixPose(
    mixPose(gubbyGait(c, false), gubbyGait(c, true), ease((c.speed - 0.5) / 0.9)),
    gubbyIdle(c), 1 - ease(c.speed / 0.35),
  ),
  turn: (c) => ({ ...gubbyGait({ ...c, dist: c.t * 0.55 }, false), head: [0, 14 * bump(c.t / c.dur), 0] }),
  lookAway: (c) => {
    const k = ease(c.t / 0.3);
    return { head: [-8 * k, -34 * k, 0], ear_L: [-10 * k, 0, 0], ear_R: [-16 * k, 0, 0] };
  },
  tilt: (c) => {
    const k = ease(c.t / 0.3);
    return { head: [3 * k, 0, 19 * k], ear_L: [0, 0, 10 * k], ear_R: [0, 0, -6 * k] };
  },
  ears: (c) => ({ ear_L: [26 * sin(c.t * TAU * 2.6), 0, 0], ear_R: [26 * sin(c.t * TAU * 2.6 + PI), 0, 0] }),
  jump: (c) => {
    const u = clamp(c.t / c.dur);
    const crouch = bump(u / 0.2);
    const air = bump((u - 0.18) / 0.66);
    const land = bump((u - 0.84) / 0.16);
    const h = c.params.height ?? 0.34;
    return {
      lift: h * air, drop: 0.045 * (crouch + land),
      body: [8 * crouch - 13 * air * (u < 0.5 ? 1 : -0.6), 0, 0],
      leg_FL: [-34 * air, 0, 0], leg_FR: [-34 * air, 0, 0], leg_BL: [34 * air, 0, 0], leg_BR: [34 * air, 0, 0],
      ear_L: [12 * crouch - 34 * air, 0, 0], ear_R: [12 * crouch - 34 * air, 0, 0],
      tail: [20 * air, 0, 0],
    };
  },
  surprise: (c) => {
    const k = ease(c.t / 0.14);
    return {
      lift: 0.2 * bump(c.t / 0.34), body: [-7 * k, 0, 0], head: [-9 * k, 0, 0],
      ear_L: [13 * k, 0, -12 * k], ear_R: [13 * k, 0, 12 * k],
      leg_FL: [-14 * bump(c.t / 0.34), 0, 8 * k], leg_FR: [-14 * bump(c.t / 0.34), 0, -8 * k],
    };
  },
  joy: (c) => {
    const hop = Math.abs(sin(c.t * PI * 2.6));
    const k = ease(c.t / 0.15);
    return {
      lift: 0.16 * hop * k, drop: 0.02 * (1 - hop) * k, head: [-6 * k, 0, 8 * sin(c.t * PI * 2.6) * k],
      ear_L: [(-8 - 20 * hop) * k, 0, 0], ear_R: [(-8 - 20 * hop) * k, 0, 0],
      tail: [0, 28 * sin(c.t * TAU * 2.6) * k, 0],
      leg_FL: [-20 * hop * k, 0, 0], leg_FR: [-20 * hop * k, 0, 0],
    };
  },
  nibble: (c) => {
    const k = ease(c.t / 0.3);
    return { body: [13 * k, 0, 0], head: [(27 + 8 * sin(c.t * TAU * 3)) * k, 0, 0], tail: [0, 26 * sin(c.t * TAU * 2.5) * k, 0] };
  },
};

export const ACTIONS = { 'GA-CHAR-NOOB': NOOB, 'GA-CHAR-GUBBY': GUBBY };
const CHAR_KEY = { 'GA-CHAR-NOOB': 'noob', 'GA-CHAR-GUBBY': 'gubby' };

// ── 씬 평가 ──────────────────────────────────────────────────────────────
export function validateScene(scene, masters) {
  if (scene.schema !== SCENE_SCHEMA) throw new Error(`schema must be ${SCENE_SCHEMA}`);
  for (const a of scene.actors) {
    const [id, version] = a.master.split('@');
    const m = masters.characters[CHAR_KEY[id]];
    if (!m) throw new Error(`unknown master ${id}`);
    if (version !== m.version) throw new Error(`${a.id}: master version ${version} != ${m.version}`);
    for (const c of a.clips) {
      if (!ACTIONS[id][c.action]) throw new Error(`${a.id}: unknown action ${c.action}`);
      if (!(c.t1 > c.t0)) throw new Error(`${a.id}: clip ${c.action} needs t1 > t0`);
    }
    for (const e of a.expressions ?? []) if (!EXPRESSIONS.includes(e.name)) throw new Error(`unknown expression ${e.name}`);
  }
}

// 1단계: 루트 궤적(x, z, yaw, 클립 내 누적거리)
export function trajectories(scene, frames, fps, extra = {}) {
  const out = { ...extra };
  const order = [...scene.actors].sort((a, b) => Number(a.clips.some((c) => c.follow)) - Number(b.clips.some((c) => c.follow)));
  for (const actor of order) {
    const rows = [];
    let [x, z] = actor.start.pos;
    let yaw = actor.start.yaw ?? 0;
    let clipRef = null, from = [x, z], turn0 = 0, dist = 0;
    for (let f = 0; f < frames; f++) {
      const T = f / fps;
      const clip = [...actor.clips].reverse().find((c) => T >= c.t0 - 1e-9 && T < c.t1 && (c.to || c.follow || c.path));
      const prevX = x, prevZ = z;
      if (clip && clip !== clipRef) { clipRef = clip; from = [x, z]; turn0 = yaw + (clip.turnBy ?? 0); dist = 0; }
      let wantYaw = null;
      if (clip?.to) {
        const u = clamp((T + 1 / fps - clip.t0) / (clip.t1 - clip.t0));
        const k = clip.ease === 'linear' ? u : u * u * (3 - 2 * u) * 0.35 + u * 0.65;
        x = lerp(from[0], clip.to[0], k);
        z = lerp(from[1], clip.to[1], k);
      } else if (clip?.follow) {
        const lead = out[clip.follow];
        const past = lead[Math.max(0, f - Math.round((clip.lag ?? 0.4) * fps))];
        const tx = past.x + clip.offset[0], tz = past.z + clip.offset[1];
        const step = (clip.maxSpeed ?? 1.4) / fps;
        const dx = tx - x, dz = tz - z, d = Math.hypot(dx, dz);
        const m = Math.min(step, d * 0.22);
        if (d > 1e-4) { x += (dx / d) * m; z += (dz / d) * m; }
      }
      let own = null;
      if (clip?.path && !clip.to && !clip.follow) { // 모션 캡처: 이동과 회전이 동작 안에 들어 있다
        own = clip.path(T - clip.t0);
        const s = Math.sin(turn0 * D2R), c = Math.cos(turn0 * D2R);
        x = from[0] + own.x * c + own.z * s;
        z = from[1] - own.x * s + own.z * c;
        yaw = turn0 + own.yaw;
        if (clip.spin) yaw += clip.spin.by * ease((T - clip.t0 - clip.spin.at) / clip.spin.for); // 공중에 뜬 동안 도는 만큼 보탠다
      }
      const moved = Math.hypot(x - prevX, z - prevZ);
      dist += moved;
      if (moved > 0.004 && !own) wantYaw = Math.atan2(x - prevX, z - prevZ) / D2R;
      // 바라보는 방향 지시가 이동 방향보다 우선한다
      const face = [...actor.clips].reverse().find((c) => T >= c.t0 - 1e-9 && T < c.t1 && c.face !== undefined);
      if (face) {
        if (typeof face.face === 'number') wantYaw = face.face;
        else if (Array.isArray(face.face)) wantYaw = Math.atan2(face.face[0] - x, face.face[1] - z) / D2R;
        else {
          const tgt = out[face.face]?.[f] ?? { x: scene.actors.find((a) => a.id === face.face).start.pos[0], z: scene.actors.find((a) => a.id === face.face).start.pos[1] };
          wantYaw = Math.atan2(tgt.x - x, tgt.z - z) / D2R;
        }
      }
      if (wantYaw !== null) {
        const rate = 420 / fps; // 초당 최대 회전각 → 순간 회전 방지
        yaw += clamp(angleDelta(yaw, wantYaw), -rate, rate);
      }
      rows.push({ x, z, yaw, dist, speed: moved * fps });
    }
    out[actor.id] = rows;
  }
  return out;
}

const FADE = 0.22;
function addPose(acc, pose, w) {
  for (const [k, v] of Object.entries(pose)) {
    if (Array.isArray(v)) acc[k] = v.map((x, i) => lerp(acc[k]?.[i] ?? 0, x, w));
  }
  // 클립이 지정하지 않은 관절은 기본 자세로 되돌린다
  for (const k of Object.keys(acc)) {
    if (Array.isArray(acc[k]) && !(k in pose)) acc[k] = acc[k].map((x) => x * (1 - w));
  }
  for (const k of ['lift', 'drop', 'back']) acc[k] = lerp(acc[k] ?? 0, pose[k] ?? 0, w);
}

function actorPose(actor, traj, T) {
  const id = actor.master.split('@')[0];
  const lib = ACTIONS[id];
  const base = { T, t: T, dur: 1, dist: traj.dist, speed: traj.speed, params: {} };
  const acc = {};
  addPose(acc, lib.idle(base), 1);
  for (const c of actor.clips) {
    if (T < c.t0 || T >= c.t1 + Math.max(FADE, c.fadeOut ?? 0.42) || !c.action) continue;
    const local = Math.min(T, c.t1) - c.t0;
    const fadeOut = c.fadeOut ?? (c.action === 'wave' ? 0.42 : FADE);
    const w = ease((T - c.t0) / (c.fadeIn ?? FADE)) * (T > c.t1 ? 1 - ease((T - c.t1) / fadeOut) : 1);
    addPose(acc, lib[c.action]({ ...base, t: local, dur: c.t1 - c.t0, params: c }), w);
  }
  return acc;
}

function morphWeights(actor, T) {
  const keys = actor.expressions ?? [];
  let cur = 'default', prev = 'default', at = -1;
  for (const e of keys) if (T >= e.t) { prev = cur; cur = e.name; at = e.t; }
  const k = at < 0 ? 1 : ease((T - at) / 0.14);
  const w = Object.fromEntries(EXPRESSIONS.slice(1).map((n) => [n, 0]));
  if (prev !== 'default') w[prev] += 1 - k;
  if (cur !== 'default') w[cur] += k;
  return w;
}

// 관절 월드 행렬 계산 (지면 접촉·소품 부착용)
export function solve(master, nodes, rootMatrix) {
  const world = {};
  for (const j of master.joints) {
    const n = nodes[j.name];
    const m = new Matrix4().compose(new Vector3(...n.p), new Quaternion(...n.q), new Vector3(1, 1, 1));
    world[j.name] = (j.parent ? world[j.parent].clone() : rootMatrix.clone()).multiply(m);
  }
  return world;
}

const tmp = new Vector3();
export function lowestPoint(master, world) {
  let min = Infinity;
  for (const part of master.parts) {
    const m = world[part.joint];
    for (const p of part.points) min = Math.min(min, tmp.set(...p).applyMatrix4(m).y);
  }
  return min;
}

function actorFrame(scene, masters, actor, traj, T) {
  const id = actor.master.split('@')[0];
  const master = masters.characters[CHAR_KEY[id]];
  const pose = actorPose(actor, traj, T);
  const nodes = {};
  for (const j of master.joints) {
    const r = pose[j.short] ?? [0, 0, 0];
    const q = new Quaternion().setFromEuler(new Euler(r[0] * D2R, r[1] * D2R, r[2] * D2R, 'YXZ'));
    nodes[j.name] = { p: [...j.t], q: [q.x, q.y, q.z, q.w] };
  }
  const rootName = master.joints[0].name;
  const bodyName = `${master.prefix}_j_body`;
  const yaw = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), traj.yaw * D2R);
  nodes[rootName] = { p: [traj.x, 0, traj.z], q: [yaw.x, yaw.y, yaw.z, yaw.w] };
  if (pose.back) nodes[bodyName].p[2] -= pose.back;
  if (pose.drop) {
    // 웅크림: 몸통만 내려 다리가 몸 속으로 들어간다(크기 변형 없음)
    nodes[bodyName].p[1] -= pose.drop;
    for (const j of master.joints) if (j.parent === bodyName && /_(hip|leg)_/.test(j.name)) nodes[j.name].p[1] += pose.drop;
  }
  // 자동 접지: 가장 낮은 점이 지면(y=0)에 닿게 한 뒤 점프 높이를 더한다
  const world = solve(master, nodes, new Matrix4());
  nodes[rootName].p[1] = -lowestPoint(master, world) + (pose.lift ?? 0);
  return { master, nodes, lift: pose.lift ?? 0, morph: morphWeights(actor, T) };
}

export function sampleKeys(keys, T, field) {
  if (T <= keys[0].t) return keys[0][field];
  for (let i = 1; i < keys.length; i++) {
    const a = keys[i - 1], b = keys[i];
    if (T <= b.t) {
      const u = (T - a.t) / (b.t - a.t);
      const k = b.ease === 'linear' ? u : ease(u);
      return Array.isArray(a[field]) ? a[field].map((v, j) => lerp(v, b[field][j], k)) : lerp(a[field], b[field], k);
    }
  }
  return keys[keys.length - 1][field];
}

function propFrame(scene, prop, T, actors) {
  const seg = (prop.track ?? []).find((s) => T >= s.t0 && T < s.t1);
  if (!seg) return { visible: false, p: [0, -10, 0], q: [0, 0, 0, 1] };
  const rq = new Quaternion().setFromEuler(new Euler(...(seg.rotation ?? [0, 0, 0]).map((d) => d * D2R), 'YXZ'));
  if (seg.attach) {
    const a = actors[seg.attach.actor];
    const world = solve(a.master, a.nodes, new Matrix4());
    const m = world[`${a.master.prefix}_j_${seg.attach.joint}`];
    const p = new Vector3(...seg.attach.offset).applyMatrix4(m);
    const q = new Quaternion().setFromRotationMatrix(m).multiply(rq);
    return { visible: true, p: p.toArray(), q: [q.x, q.y, q.z, q.w] };
  }
  const u = seg.to ? ease((T - seg.t0) / (seg.t1 - seg.t0)) : 0;
  const p = seg.pos.map((v, i) => lerp(v, seg.to?.[i] ?? v, u));
  p[1] += (seg.arc ?? 0) * bump((T - seg.t0) / (seg.t1 - seg.t0));
  return { visible: true, p, q: [rq.x, rq.y, rq.z, rq.w] };
}

export function createEvaluator(scene, masters) {
  validateScene(scene, masters);
  const { fps, duration } = scene.meta;
  const frames = Math.round(fps * duration);
  const traj = trajectories(scene, frames, fps);
  const actorsAt = (f) => Object.fromEntries(scene.actors.map((a) => [a.id, actorFrame(scene, masters, a, traj[a.id][f], f / fps)]));
  // 손에서 놓는 소품(pos 없는 구간)은 직전 부착 위치에서 이어 받는다 → 순간이동 방지
  const resolved = {
    ...scene,
    props: (scene.props ?? []).map((p) => ({
      ...p,
      track: p.track.map((seg, i) => {
        if (seg.pos || seg.attach) return seg;
        const prev = p.track[i - 1];
        if (!prev?.attach) throw new Error(`${p.id}: pos 가 없는 구간은 attach 구간 뒤에만 올 수 있음`);
        const f = Math.max(0, Math.ceil(prev.t1 * fps - 1e-9) - 1);
        return { ...seg, pos: propFrame(scene, p, f / fps, actorsAt(f)).p };
      }),
    })),
  };
  const frame = (f) => {
    const T = f / fps;
    const actors = actorsAt(f);
    const props = {};
    for (const p of resolved.props) props[p.id] = propFrame(resolved, p, T, actors);
    const camera = {
      pos: sampleKeys(scene.camera.keys, T, 'pos'),
      target: sampleKeys(scene.camera.keys, T, 'target'),
      fov: sampleKeys(scene.camera.keys, T, 'fov'),
    };
    return { actors, props, camera };
  };
  return { frames, fps, frame };
}

const round = (x) => Math.round(x * 1e5) / 1e5;
export function bake(scene, masters) {
  const ev = createEvaluator(scene, masters);
  const out = [];
  for (let f = 0; f < ev.frames; f++) {
    const fr = ev.frame(f);
    out.push({
      actors: Object.fromEntries(Object.entries(fr.actors).map(([id, a]) => [id, {
        nodes: Object.fromEntries(Object.entries(a.nodes).map(([n, v]) => [n, { p: v.p.map(round), q: v.q.map(round) }])),
        morph: Object.fromEntries(Object.entries(a.morph).map(([n, v]) => [n, round(v)])),
        lift: round(a.lift),
      }])),
      props: Object.fromEntries(Object.entries(fr.props).map(([id, p]) => [id, { visible: p.visible, p: p.p.map(round), q: p.q.map(round) }])),
      camera: { pos: fr.camera.pos.map(round), target: fr.camera.target.map(round), fov: round(fr.camera.fov) },
    });
  }
  return out;
}
