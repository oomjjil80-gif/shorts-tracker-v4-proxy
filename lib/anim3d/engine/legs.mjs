// 무릎이 있는 두 다리: 발목 목표 위치에서 고관절(벌림·앞뒤)·무릎·발목 각을 푼다.
// 무릎 관절(knee_L/R)이 있는 MASTER 에만 쓴다. 좌표: +Y 위, +Z 앞, 무릎 굽힘은 +X 회전(뒤꿈치가 뒤로).
import { Euler, Matrix4, Quaternion, Vector3 } from 'three';

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const D2R = Math.PI / 180;
const X = new Vector3(1, 0, 0), Z = new Vector3(0, 0, 1);

export const hasKnees = (master) => master.joints.some((j) => j.short === 'knee_L');

/** 보행 계산에 쓰는 치수를 MASTER 에서 읽는다: 다리 길이, 좌우 벌어짐, 발바닥 앞뒤 모서리(발목 기준) */
export function legRig(master, round = 0.04) {
  const joint = (s) => master.joints.find((j) => j.short === s);
  const a = new Vector3(...joint('knee_L').t), b = new Vector3(...joint('foot_L').t);
  const pts = master.parts.filter((p) => /_m_foot_L$/.test(p.name)).flatMap((p) => p.points);
  const min = (i) => Math.min(...pts.map((p) => p[i])), max = (i) => Math.max(...pts.map((p) => p[i]));
  const y = +(min(1) + round).toFixed(4);
  const ankle = joint('body').t[1] + joint('hip_L').t[1] + joint('knee_L').t[1] + joint('foot_L').t[1];
  const thigh = master.parts.find((p) => /_m_thigh_L$/.test(p.name)).points;
  const arm = master.size === undefined ? {} : { arm: ['elbow_L', 'wrist_L'].map((s) => Math.hypot(...joint(s).t)), lap: joint('torso').t[1] + joint('shoulder_L').t[1] - joint('hip_L').t[1] - 0.12 * master.size }; // 등록한 캐릭터: 앉을 때 손을 무릎에 얹는 높이
  return { ...arm, hipY: joint('body').t[1] + joint('hip_L').t[1], ankleY: ankle, thighHalf: Math.max(...thigh.map((p) => p[2])), bone: a.length(), len: a.length() + b.length(), splay: Math.abs(a.x + b.x), half: Math.abs(joint('hip_L').t[0]), heel: { z: +(min(2) + round).toFixed(4), y }, toe: { z: +(max(2) - round).toFixed(4), y }, round };
}

/** 뼈 a(허벅지), b(정강이), 고관절→발목 목표 v (부모 좌표). 반환: 고관절 회전, 무릎 굽힘(rad) */
export function twoBone(a, b, v, soft = 0) {
  const la = a.length(), lb = b.length();
  const rest = Math.max(0, Math.atan2(a.z, -a.y) - Math.atan2(b.z, -b.y)); // 선 자세에서 이미 굽어 있는 만큼(곧은 다리는 0)
  const d = clamp(v.length(), Math.abs(la - lb) + 1e-4, (rest > 1e-6 ? a.clone().add(b).length() : la + lb) * (0.99995 - soft));
  const bend = Math.max(0, Math.acos(clamp((d * d - la * la - lb * lb) / (2 * la * lb), -1, 1)) - rest); // 0 = 선 자세만큼 편 상태, 음수 없음
  const c = b.clone().applyAxisAngle(X, bend).add(a);
  const t = v.clone().setLength(d);
  const y = -Math.sqrt(Math.max(c.y * c.y + c.z * c.z - t.z * t.z, 0));
  const pitch = Math.atan2(t.z, y) - Math.atan2(c.z, c.y);
  const roll = Math.atan2(t.y, t.x) - Math.atan2(y, c.x);
  const hip = new Quaternion().setFromAxisAngle(Z, roll).multiply(new Quaternion().setFromAxisAngle(X, pitch));
  return { hip, bend };
}

/**
 * nodes(관절별 p, q)를 고쳐 쓴다. pose 의 다리 관련 값:
 *   g(발 위치 지정 비중: 0 = 지금 자세(FK)의 발, 1 = 선 자세 기준 위치), gzL/gyL/gpL(발목 앞뒤·높이·발 기울기°),
 *   sway/bob(골반만 좌우·상하 m), pyaw/proll(골반 회전°), drop(몸 낮춤 m), stepL/stepR(발 들기 m)
 *   soft(다리를 완전히 펴지 않는 여유, 길이 비율),
 *   g 가 1 이면 back(몸을 뒤로)은 골반만 옮기고 발은 제자리에 남는다.
 */
export function solveLegs(master, nodes, pose) {
  const has = (k) => Math.abs(pose[k] ?? 0) > 1e-6;
  if (!['g', 'drop', 'stepL', 'stepR'].some(has)) return; // 다리를 옮기는 동작이 아니면 FK 그대로
  const J = (s) => `${master.prefix}_j_${s}`;
  const joint = (s) => master.joints.find((j) => j.name === J(s));
  const root = master.joints[0].name, body = J('body');
  const local = (name, n = nodes[name]) => new Matrix4().compose(new Vector3(...n.p), new Quaternion(...n.q), new Vector3(1, 1, 1));

  // 1) 지금 자세에서의 발목 위치와 발 방향(루트 기준) = 골반을 움직이기 전의 목표
  const ref = {};
  for (const side of ['L', 'R']) {
    const m = [body, J(`hip_${side}`), J(`knee_${side}`), J(`foot_${side}`)].reduce((acc, n) => acc.multiply(local(n)), new Matrix4());
    const p = new Vector3(), q = new Quaternion();
    m.decompose(p, q, new Vector3());
    // 선 자세의 발목 위치(관절 기본값의 합)
    const rest = [body, J(`hip_${side}`), J(`knee_${side}`), J(`foot_${side}`)].reduce((v, n) => v.add(new Vector3(...master.joints.find((j) => j.name === n).t)), new Vector3());
    const k = clamp(pose.g ?? 0, 0, 1);
    ref[side] = { p: p.lerp(rest, k), q: q.slerp(new Quaternion(), k) };
  }
  // 2) 골반(body) 이동·회전
  nodes[body].p = [nodes[body].p[0] + (pose.sway ?? 0), nodes[body].p[1] + (pose.bob ?? 0) - (pose.drop ?? 0), nodes[body].p[2]];
  nodes[body].q = new Quaternion(...nodes[body].q)
    .multiply(new Quaternion().setFromEuler(new Euler(0, (pose.pyaw ?? 0) * D2R, (pose.proll ?? 0) * D2R, 'YXZ'))).toArray();
  const inv = local(body).invert();
  const bodyQ = new Quaternion(...nodes[body].q);
  // 3) 다리별 IK
  for (const side of ['L', 'R']) {
    const target = ref[side].p.clone().add(new Vector3(0, (pose[`gy${side}`] ?? 0) + (pose[`step${side}`] ?? 0), pose[`gz${side}`] ?? 0));
    const v = target.applyMatrix4(inv).sub(new Vector3(...nodes[J(`hip_${side}`)].p));
    const { hip, bend } = twoBone(new Vector3(...joint(`knee_${side}`).t), new Vector3(...joint(`foot_${side}`).t), v, pose.soft ?? 0);
    const knee = new Quaternion().setFromAxisAngle(X, bend);
    nodes[J(`hip_${side}`)].q = hip.toArray();
    nodes[J(`knee_${side}`)].q = knee.toArray();
    const want = ref[side].q.clone().multiply(new Quaternion().setFromAxisAngle(X, (pose[`gp${side}`] ?? 0) * D2R));
    nodes[J(`foot_${side}`)].q = bodyQ.clone().multiply(hip).multiply(knee).invert().multiply(want).toArray();
  }
  nodes[root].p[1] = 0;
}
