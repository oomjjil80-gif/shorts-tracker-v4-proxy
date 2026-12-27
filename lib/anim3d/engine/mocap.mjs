// 모션 캡처 동작(id 는 m_ 로 시작)을 인간형 MASTER 에 맞춰 재생한다. 동작 자료(env/motions.json)는 비공개 자산이다.
// 자료는 캐릭터와 무관한 관절 회전이다. 캐릭터마다 다른 비율은 여기서 맞춘다:
//   ① 디딘 발을 땅에 고정(그 발을 기준으로 이동 경로를 다시 계산) ② 팔·손이 몸과 머리에 파묻히지 않게 벌림.
import { Quaternion, Vector3 } from 'three';

const V = (a) => new Vector3(...a);
const D2R = Math.PI / 180;
const Y = new Vector3(0, 1, 0), Z = new Vector3(0, 0, 1);
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const isMotion = (action) => typeof action === 'string' && action.startsWith('m_');
export const isHumanoid = (master) => ['torso', 'shoulder_L', 'knee_L', 'foot_L'].every((s) => master.joints.some((j) => j.short === s));

const bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
const int16 = (b64) => new Int16Array(bytes(b64).buffer);

const UPPER = /^(torso|head|shoulder|elbow|wrist)/;
/** 회전들의 평균(앞뒤 프레임의 부호는 이미 맞춰져 있다) */
function average(list) {
  const s = [0, 0, 0, 0];
  for (const q of list) q.toArray().forEach((v, i) => { s[i] += v; });
  return new Quaternion(...s).normalize();
}

/** 시간축 이동 평균(양 끝은 좁게) */
function soften(list, r, wrap) {
  const n = list.length;
  return list.map((_, i) => {
    let s = 0, w = 0;
    for (let k = -r; k <= r; k++) {
      const j = wrap ? (i + k + n) % n : i + k;
      if (j < 0 || j >= n) continue;
      const g = r + 1 - Math.abs(k);
      s += list[j] * g; w += g;
    }
    return s / w;
  });
}

const DIRS = Array.from({ length: 96 }, (_, i) => { const y = 1 - (2 * i + 1) / 96, a = i * 2.399963; return [Math.sqrt(1 - y * y) * Math.cos(a), y, Math.sqrt(1 - y * y) * Math.sin(a)]; })
  .concat([[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]);
/** 볼록 껍질: 96+6 방향의 끝까지 거리. keep 은 옷 주름·머리카락처럼 살짝 겹쳐도 되는 만큼 줄인 비율 */
export const hull = (points, keep = 1) => {
  const c = [0, 1, 2].map((i) => points.reduce((s, p) => s + p[i], 0) / points.length);
  return { c, h: DIRS.map((d) => Math.max(...points.map((p) => (p[0] - c[0]) * d[0] + (p[1] - c[1]) * d[1] + (p[2] - c[2]) * d[2])) * keep) };
};
/** 껍질 표면에서 안으로 들어간 깊이(m). 밖이면 음수 */
export const inside = ({ c, h }, p) => {
  const x = p.x - c[0], y = p.y - c[1], z = p.z - c[2];
  let depth = Infinity;
  for (let i = 0; i < DIRS.length; i++) { const d = DIRS[i], v = h[i] - (x * d[0] + y * d[1] + z * d[2]); if (v < depth) depth = v; }
  return depth;
};

function rigOf(master) {
  const joint = (s) => V(master.joints.find((j) => j.short === s).t);
  const points = (re) => master.parts.filter((p) => re.test(p.name)).flatMap((p) => p.points);
  const box = (pts) => [0, 1, 2].map((i) => [Math.min(...pts.map((p) => p[i])), Math.max(...pts.map((p) => p[i]))]);
  const rig = { joint: Object.fromEntries(master.joints.map((j) => [j.short, V(j.t)])), leg: joint('knee_L').length() + joint('foot_L').length() };
  rig.sole = {};
  for (const side of ['L', 'R']) {
    const [x, y, z] = box(points(new RegExp(`_m_foot_${side}$`)));
    rig.sole[side] = [[x[0], z[1]], [x[1], z[1]], [x[0], z[0]], [x[1], z[0]]].map(([a, b]) => new Vector3(a, y[0], b));
  }
  // 몸통·머리는 볼록한 덩어리로 본다(상자로 보면 머리카락 모서리의 빈 곳까지 몸으로 친다)
  rig.solids = [['torso', hull(points(/_m_torso$/), 0.97)], ['head', hull(points(/_m_head$/), 0.95)]];
  const hand = { L: box(points(/_m_hand_L$/)), R: box(points(/_m_hand_R$/)) };
  rig.hand = Object.fromEntries(['L', 'R'].map((s) => [s, V(hand[s].map(([a, z]) => (a + z) / 2))]));
  rig.handR = Math.min(...hand.L.map(([a, z]) => (z - a) / 2)) * 0.8;
  const arm = box(points(/_m_forearm_L$/));
  rig.armR = (arm[0][1] - arm[0][0]) * 0.4;
  return rig;
}

/** 자료 하나를 이 MASTER 의 비율에 맞춘다 */
function fit(raw, joints, rig) {
  const n = raw.frames, J = joints.length, at = Object.fromEntries(joints.map((s, i) => [s, i]));
  const q16 = int16(raw.q), src = int16(raw.path), yaw10 = int16(raw.yaw), lift16 = int16(raw.lift), con = bytes(raw.contact);
  const q = Array.from({ length: n }, (_, f) => Array.from({ length: J }, (_, j) => new Quaternion().fromArray(q16, (f * J + j) * 4).normalize()));
  const yaw = Array.from(yaw10, (v) => (v / 10) * D2R), lift = Array.from(lift16, (v) => (v / 1000) * rig.leg);
  const wrap = raw.loop;
  const touch = { L: soften(Array.from(con, (c) => c & 1), 2, wrap), R: soften(Array.from(con, (c) => (c >> 1) & 1), 2, wrap) };

  /** 뿌리 기준 전역 자세 */
  const world = (f) => {
    const p = {}, g = {};
    const put = (s, parent) => {
      const j = q[f][at[s]];
      g[s] = parent ? g[parent].clone().multiply(j) : j.clone();
      p[s] = parent ? rig.joint[s].clone().applyQuaternion(g[parent]).add(p[parent]) : rig.joint[s].clone();
    };
    put('body'); put('torso', 'body'); put('head', 'torso');
    for (const s of ['L', 'R']) { put(`shoulder_${s}`, 'torso'); put(`elbow_${s}`, `shoulder_${s}`); put(`wrist_${s}`, `elbow_${s}`); put(`hip_${s}`, 'body'); put(`knee_${s}`, `hip_${s}`); put(`foot_${s}`, `knee_${s}`); }
    return { p, g };
  };
  const soles = (w, s) => rig.sole[s].map((c) => c.clone().applyQuaternion(w.g[`foot_${s}`]).add(w.p[`foot_${s}`]));

  // ① 디딘 발은 발바닥을 바닥에 붙인다(원본의 작은 기울기를 없앤다)
  for (let f = 0; f < n; f++) {
    const w = world(f);
    for (const s of ['L', 'R']) {
      const up = Y.clone().applyQuaternion(w.g[`foot_${s}`]), tilt = up.angleTo(Y) / D2R, k = touch[s][f] * (1 - clamp((tilt - 14) / 14));
      if (k < 1e-3) continue;
      const flat = new Quaternion().setFromUnitVectors(up, Y).multiply(w.g[`foot_${s}`]);
      q[f][at[`foot_${s}`]] = w.g[`knee_${s}`].clone().invert().multiply(w.g[`foot_${s}`].clone().slerp(flat, k));
    }
  }

  // 다리 IK: 무릎이 굽은 면을 지키며 발목을 옮긴다(발의 방향은 그대로)
  const reach = (f, s, target, w) => {
    const hip = `hip_${s}`, knee = `knee_${s}`, foot = `foot_${s}`;
    const a = rig.joint[knee], b = rig.joint[foot];
    const inv = w.g.body.clone().multiply(q[f][at[hip]]).invert();
    const v = target.clone().sub(w.p[hip]).applyQuaternion(inv);
    const kb = b.clone().applyQuaternion(q[f][at[knee]]);
    // 무릎이 굽는 축: 거의 편(또는 완전히 접은) 다리에서는 굽은 면을 알 수 없으므로 앞뒤로 굽는 축을 섞는다(축이 뒤집혀 무릎이 튀지 않게)
    const now = a.angleTo(kb), axis = a.clone().cross(kb).normalize();
    // 원본에서 무릎이 살짝 뒤로 꺾인 순간도 앞으로 굽힌 것으로 본다
    const bent = clamp((now / D2R - 4) / 18) * clamp((176 - now / D2R) / 18) * clamp(axis.x * 3);
    axis.multiplyScalar(bent).x += 1 - bent;
    axis.addScaledVector(a, -axis.dot(a) / a.lengthSq()).normalize();
    const la = a.length(), lb = b.length(), d = clamp(v.length(), Math.abs(la - lb) + 0.02, (la + lb) * 0.9995);
    const want = Math.acos(clamp((d * d - la * la - lb * lb) / (2 * la * lb), -1, 1));
    const turn = new Quaternion().setFromUnitVectors(kb.normalize(), a.clone().normalize().applyAxisAngle(axis, want));
    q[f][at[knee]] = turn.multiply(q[f][at[knee]]);
    const tip = a.clone().add(b.clone().applyQuaternion(q[f][at[knee]])).normalize();
    q[f][at[hip]] = q[f][at[hip]].clone().multiply(new Quaternion().setFromUnitVectors(tip, v.normalize()));
    q[f][at[foot]] = w.g.body.clone().multiply(q[f][at[hip]]).multiply(q[f][at[knee]]).invert().multiply(w.g[foot]);
  };

  // 두 발이 모두 닿은 순간 높이가 다르면 뜬 발을 내린다
  const turned = (f, v) => v.clone().applyAxisAngle(Y, yaw[f]);
  for (let f = 0; f < n; f++) {
    const both = Math.min(touch.L[f], touch.R[f]);
    if (both < 1e-3) continue;
    const w = world(f), low = { L: Math.min(...soles(w, 'L').map((p) => p.y)), R: Math.min(...soles(w, 'R').map((p) => p.y)) };
    const s = low.L > low.R ? 'L' : 'R', gap = Math.abs(low.L - low.R);
    if (gap > 0.004 && gap < 0.3) reach(f, s, w.p[`foot_${s}`].clone().add(new Vector3(0, -gap * both, 0)), w);
  }

  // 앞으로 옮기는 발이 바닥을 쓸면 발목을 살짝 들어 준다(큰 신발은 원본보다 발끝이 길다)
  for (const s of ['L', 'R']) {
    const o = s === 'L' ? 'R' : 'L';
    const up = q.map((_, f) => {
      if (touch[s][f] > 0.6 || touch[o][f] < 0.4) return 0;
      const w = world(f), gap = Math.min(...soles(w, s).map((p) => p.y)) - Math.min(...soles(w, o).map((p) => p.y));
      return clamp(0.035 * (1 - touch[s][f] / 0.6) - gap, 0, 0.2);
    });
    if (up.some(Boolean)) for (const [f, h] of soften(up, 3, wrap).entries()) {
      if (h < 0.002) continue;
      const w = world(f);
      reach(f, s, w.p[`foot_${s}`].clone().add(new Vector3(0, h, 0)), w);
    }
  }

  // ② 이동 경로: 디딘 발이 움직이지 않도록 뿌리를 옮긴다. 두 발이 모두 떠 있으면 원본의 이동을 다리 길이에 맞춘다
  const path = [new Vector3()];
  const worlds = Array.from({ length: n }, (_, f) => world(f));
  for (let f = 1; f < n; f++) {
    const step = new Vector3((src[f * 2] - src[f * 2 - 2]) / 1000, 0, (src[f * 2 + 1] - src[f * 2 - 1]) / 1000).multiplyScalar(rig.leg);
    const foot = new Vector3(); let sum = 0;
    for (const s of ['L', 'R']) {
      const k = Math.min(touch[s][f], touch[s][f - 1]) ** 2;
      if (k < 1e-3) continue;
      const p0 = soles(worlds[f - 1], s), p1 = soles(worlds[f], s);
      let i = 0;
      for (let c = 1; c < 4; c++) if (p0[c].y + p1[c].y < p0[i].y + p1[i].y - 1e-4) i = c;
      foot.add(turned(f - 1, p0[i]).sub(turned(f, p1[i])).multiplyScalar(k)); sum += k;
    }
    foot.setY(0);
    path.push(path[f - 1].clone().add(sum > 1e-3 ? step.lerp(foot.multiplyScalar(1 / sum), clamp(sum)) : step));
  }
  // 남은 미끄러짐: 디딘 구간마다 발을 한 자리에 잠근다
  for (const s of ['L', 'R']) {
    let f = 0;
    while (f < n) {
      if (touch[s][f] < 0.6) { f++; continue; }
      const a = f; while (f < n && touch[s][f] >= 0.6) f++;
      const at0 = (k) => turned(k, soles(worlds[k], s).reduce((m, p) => m.add(p), new Vector3()).multiplyScalar(0.25)).add(path[k]);
      const span = Array.from({ length: f - a }, (_, k) => at0(a + k)), mid = span.reduce((m, p) => m.add(p), new Vector3()).multiplyScalar(1 / span.length);
      if (span.length < 3 || Math.max(...span.map((p) => Math.hypot(p.x - mid.x, p.z - mid.z))) > 0.14) continue;
      const off = span.map((p) => new Vector3(mid.x - p.x, 0, mid.z - p.z));
      for (let k = a - 4; k < f + 4; k++) {
        if (k < 0 || k >= n) continue;
        const e = off[clamp(k - a, 0, off.length - 1)], fade = k < a ? 1 - (a - k) / 5 : k >= f ? 1 - (k - f + 1) / 5 : 1;
        if (e.length() * fade < 0.002) continue;
        const w = world(k);
        reach(k, s, w.p[`foot_${s}`].clone().add(e.clone().multiplyScalar(fade).applyAxisAngle(Y, -yaw[k])), w);
      }
    }
  }

  // 원본에서 두 발이 모두 뜬 순간인데 발이 바닥을 끌고 가면 그만큼 살짝 띄운다(누웠거나 손을 짚은 자세는 그대로)
  if (!raw.hands) {
    const air = q.map((_, f) => {
      if (Math.max(touch.L[f], touch.R[f]) > 0.45) return 0;
      const w = world(f), low = Math.min(...soles(w, 'L').map((p) => p.y), ...soles(w, 'R').map((p) => p.y));
      return Math.min(w.p.hip_L.y, w.p.hip_R.y) - low > rig.leg * 0.62 ? 0.03 : 0;
    });
    if (air.some(Boolean)) for (const [f, h] of soften(air.map((_, f) => Math.max(air[f], air[f - 1] ?? 0, air[f + 1] ?? 0)), 1, wrap).entries()) lift[f] = Math.max(lift[f], h);
  }

  // ③ 팔: 손·팔뚝이 몸통이나 머리 안으로 들어가면 어깨를 벌린다
  const deep = (w, s) => {
    let worst = 0;
    const hand = rig.hand[s].clone().applyQuaternion(w.g[`wrist_${s}`]).add(w.p[`wrist_${s}`]), elbow = w.p[`elbow_${s}`], wrist = w.p[`wrist_${s}`];
    for (const [p, r] of [[hand, rig.handR], [wrist, rig.armR], [elbow.clone().lerp(wrist, 0.5), rig.armR]]) {
      for (const [name, box] of rig.solids) {
        worst = Math.max(worst, r + inside(box, p.clone().sub(w.p[name]).applyQuaternion(w.g[name].clone().invert())));
      }
    }
    return worst;
  };
  for (const s of ['L', 'R', 'L', 'R']) { // 두 번: 앞뒤 프레임과 섞으며 남은 겹침을 한 번 더 푼다
    const side = s === 'L' ? 1 : -1, sh = at[`shoulder_${s}`], base = q.map((row) => row[sh].clone());
    // 앞으로 뻗은 팔은 몸 앞쪽으로, 내린 팔은 옆으로 벌린다: 둘 중 덜 돌려도 되는 쪽
    // (팔짱처럼 가슴 앞을 가로지르는 팔은 수직축으로 연다)
    // 머리 위로 든 팔은 반대로 돌려야 벌어진다
    const X = new Vector3(1, 0, 0), around = [[Z, side], [X, -1], [Y, side], [Z, -side], [X, 1]];
    const axes = around.map(([v, k]) => new Quaternion().setFromAxisAngle(v, k * 4 * D2R));
    const need = axes.map(() => new Array(n).fill(0));
    for (let f = 0; f < n; f++) {
      if (deep(world(f), s) < 0.012) continue;
      let best = null;
      for (const [i, turn] of axes.entries()) {
        q[f][sh] = base[f].clone();
        for (let k = 1; k <= 14; k++) {
          q[f][sh] = turn.clone().multiply(q[f][sh]);
          const d = deep(world(f), s);
          if (!best || d < best.d - 0.004) best = { i, k, d };
          if (d < 0.008) break;
        }
      }
      q[f][sh] = base[f].clone();
      need[best.i][f] = best.k * 4;
    }
    for (const [i, list] of need.entries()) {
      if (!list.some(Boolean)) continue;
      const wide = list.map((_, f) => Math.max(...[-3, -2, -1, 0, 1, 2, 3].map((k) => list[wrap ? (f + k + n) % n : clamp(f + k, 0, n - 1)])));
      const amount = soften(wide, 4, wrap);
      for (let f = 0; f < n; f++) q[f][sh] = new Quaternion().setFromAxisAngle(around[i][0], around[i][1] * amount[f] * D2R).multiply(q[f][sh]);
    }
  }
  // 보정이 한 프레임에 몰려 다리가 튀면 그 앞뒤 몇 프레임에 나눈다
  for (const s of ['hip_L', 'knee_L', 'foot_L', 'hip_R', 'knee_R', 'foot_R']) {
    const j = at[s], turn = q.map((row, f) => (f ? row[j].angleTo(q[f - 1][j]) / D2R : 0));
    const spike = turn.map((v, f) => (f > 1 && Math.abs(v - turn[f - 1]) > 26 ? 1 : 0));
    if (!spike.some(Boolean)) continue;
    const near = soften(spike, 4, false).map((v) => clamp(v * 6)), src = q.map((row) => row[j].clone());
    for (let f = 0; f < n; f++) {
      if (!near[f]) continue;
      const mean = src[f].clone(); let sum = 1;
      for (const k of [-1, 1, -2, 2, -3, 3]) if (src[f + k]) { const g = 1 - Math.abs(k) / 4; sum += g; mean.slerp(src[f + k], g / sum); }
      q[f][j] = src[f].clone().slerp(mean, near[f]);
    }
    // 크게 도는 순간(공중돌기)에는 평균이 오히려 어긋날 수 있다: 나아지지 않으면 되돌린다
    const worst = (row) => { let w = 0, last = 0; for (let f = 1; f < n; f++) { const v = row(f).angleTo(row(f - 1)) / D2R; if (f > 1) w = Math.max(w, Math.abs(v - last)); last = v; } return w; };
    if (worst((f) => q[f][j]) > worst((f) => src[f])) for (let f = 0; f < n; f++) q[f][j] = src[f];
  }
  for (let f = 1; f < n; f++) for (let j = 0; j < J; j++) if (q[f][j].dot(q[f - 1][j]) < 0) q[f][j].set(-q[f][j].x, -q[f][j].y, -q[f][j].z, -q[f][j].w);

  // 이동 반복: 옆으로 흐르거나 방향이 틀어지지 않게 한 바퀴의 끝을 진행 방향에 맞춘다
  const net = path[n - 1].clone();
  if (raw.mode === 'loco') {
    const main = Math.abs(raw.net[0]) > Math.abs(raw.net[1]) ? 'x' : 'z', other = main === 'x' ? 'z' : 'x';
    path.forEach((p, f) => { p[other] -= (net[other] * f) / (n - 1); });
    net[other] = 0;
  } else if (raw.loop) { path.forEach((p, f) => p.addScaledVector(net, -f / (n - 1))); net.set(0, 0, 0); }
  return { n, fps: raw.fps, loop: raw.loop, mode: raw.mode, hands: raw.hands ? 1 : 0, dur: (n - 1) / raw.fps, joints, q, path, yaw, lift, net, turn: yaw[n - 1], reach: path.map((p) => Math.hypot(p.x, p.z)) };
}

/** motions: env/motions.json 의 내용. master 별로 한 번만 맞추고 기억한다 */
export function createMotions(motions) {
  const cache = new Map();
  const get = (master, id) => {
    const key = `${master.id}@${master.version}:${id}`;
    if (!cache.has(key)) {
      const raw = motions?.clips?.[id];
      if (!raw) throw new Error(`unknown motion ${id}`);
      if (!isHumanoid(master)) throw new Error(`${id} 는 인간형 캐릭터 전용 동작입니다`);
      const rig = cache.get(master) ?? rigOf(master);
      cache.set(master, rig);
      cache.set(key, fit(raw, motions.joints, rig));
    }
    return cache.get(key);
  };
  const locate = (m, t) => {
    const turns = m.loop ? Math.floor(Math.max(t, 0) / m.dur + 1e-9) : 0, x = clamp((t - turns * m.dur) * m.fps, 0, m.n - 1), f = Math.min(Math.floor(x), m.n - 2);
    return { turns, f, u: x - f };
  };
  return {
    get,
    has: (id) => !!motions?.clips?.[id],
    /** 시각 t 의 관절 회전(short → Quaternion) 과 띄우기. gain: 상체 동작의 크기(1 = 원본). 다리는 디딘 발이 어긋나지 않게 그대로 둔다 */
    pose(master, id, t, gain = 1) {
      const m = get(master, id), { f, u } = locate(m, t);
      const at = (s, j) => {
        const q = m.q[f][j].clone().slerp(m.q[f + 1][j], u);
        if (gain === 1 || !UPPER.test(s)) return q;
        m.mean ??= m.joints.map((_, i) => average(m.q.map((row) => row[i])));
        const d = m.mean[j].clone().invert().multiply(q), half = Math.acos(clamp(Math.abs(d.w)));
        if (half < 1e-4) return q;
        const axis = new Vector3(d.x, d.y, d.z).multiplyScalar(Math.sign(d.w) || 1).normalize();
        return m.mean[j].clone().multiply(new Quaternion().setFromAxisAngle(axis, 2 * half * gain));
      };
      return { q: Object.fromEntries(m.joints.map((s, j) => [s, at(s, j)])), lift: m.lift[f] + (m.lift[f + 1] - m.lift[f]) * u, hands: m.hands };
    },
    /** 시작점 기준 이동(x, z: m, yaw: 도). 시작할 때 보던 쪽이 +z */
    path(master, id, t) {
      const m = get(master, id), { turns, f, u } = locate(m, t);
      const p = m.path[f].clone().lerp(m.path[f + 1], u), yaw = m.yaw[f] + (m.yaw[f + 1] - m.yaw[f]) * u;
      for (let k = 0; k < turns; k++) p.applyAxisAngle(Y, m.turn).add(m.net); // 앞선 바퀴의 이동과 회전
      return { x: p.x, z: p.z, yaw: (yaw + turns * m.turn) / D2R };
    },
    /** 동작하는 동안 몸통이 평균으로 보는 쪽(시작할 때 보던 쪽 기준, 도). 비스듬히 서서 하는 동작을 상대에게 맞출 때 쓴다 */
    facing(master, id) {
      const m = get(master, id), body = m.joints.indexOf('body'), torso = m.joints.indexOf('torso'), sum = new Vector3();
      for (let f = 0; f < m.n; f++) sum.add(Z.clone().applyQuaternion(m.q[f][body].clone().multiply(m.q[f][torso])).setY(0).normalize().applyAxisAngle(Y, m.yaw[f]));
      return Math.atan2(sum.x, sum.z) / D2R;
    },
    /** 시작·끝 자세가 바닥에 있는가. down: 골반이 낮다 · prone: 엎드렸다 · heading: 머리가 향한 쪽(보는 방향 기준, 도) */
    stance(master, id, end = true) {
      const m = get(master, id), f = end ? m.n - 1 : 0, at = (s) => m.q[f][m.joints.indexOf(s)];
      const body = at('body'), torso = body.clone().multiply(at('torso')), up = Y.clone().applyQuaternion(torso), front = Z.clone().applyQuaternion(torso);
      const rig = cache.get(master), low = Math.min(...['L', 'R'].map((s) => { // 골반에서 발목까지의 높이
        const hip = body.clone().multiply(at(`hip_${s}`)), knee = hip.clone().multiply(at(`knee_${s}`));
        return rig.joint[`knee_${s}`].clone().applyQuaternion(hip).add(rig.joint[`foot_${s}`].clone().applyQuaternion(knee)).y;
      }));
      return { down: -low < rig.leg * 0.5, prone: front.y < -0.35, flat: Math.hypot(up.x, up.z), heading: Math.atan2(up.x, up.z) / D2R };
    },
    /** 이동 반복: 간 거리에 맞는 시각(발이 미끄러지지 않는다) */
    timeAt(master, id, distance) {
      const m = get(master, id), stride = m.reach[m.n - 1];
      const turns = Math.floor(distance / stride), d = distance - turns * stride;
      let f = 0;
      while (f < m.n - 2 && m.reach[f + 1] < d) f++;
      const span = m.reach[f + 1] - m.reach[f];
      return turns * m.dur + (f + (span > 1e-6 ? clamp((d - m.reach[f]) / span) : 0)) / m.fps;
    },
    /** 이동 반복의 자연스러운 빠르기(m/s) */
    speed(master, id) { const m = get(master, id); return m.reach[m.n - 1] / m.dur; },
  };
}
