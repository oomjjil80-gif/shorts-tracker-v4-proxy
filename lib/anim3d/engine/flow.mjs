// 동작을 끊기지 않게 잇는 공통 계산: 키 보간, 이동 관성, 관절별 후속 움직임.
// 무릎 MASTER 에만 쓴다(1.1.0 이하와 구비의 결과는 그대로).

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const TAU = Math.PI * 2;

/**
 * 단조 3차 보간(Fritsch–Carlson). 가운데 키에서는 속도를 유지한 채 지나가고, 방향이 바뀌는 키와
 * 값이 같은 구간에서만 멈춘다. 넘치지 않으므로 디딘 발처럼 같아야 하는 값은 그대로다. 처음과 끝은 속도 0.
 */
export function monotone(ts, vs, t) {
  const n = ts.length;
  if (t <= ts[0]) return vs[0];
  if (t >= ts[n - 1]) return vs[n - 1];
  let i = 0;
  while (t > ts[i + 1]) i++;
  const h = (k) => ts[k + 1] - ts[k], d = (k) => (vs[k + 1] - vs[k]) / h(k);
  const slope = (k) => {
    if (k === 0 || k === n - 1) return 0;
    const a = d(k - 1), b = d(k);
    if (a * b <= 0) return 0;
    const w1 = 2 * h(k) + h(k - 1), w2 = h(k) + 2 * h(k - 1);
    return (w1 + w2) / (w1 / a + w2 / b);
  };
  const s = (t - ts[i]) / h(i), s2 = s * s, s3 = s2 * s;
  return (2 * s3 - 3 * s2 + 1) * vs[i] + (s3 - 2 * s2 + s) * h(i) * slope(i) + (-2 * s3 + 3 * s2) * vs[i + 1] + (s3 - s2) * h(i) * slope(i + 1);
}

// 관절별 시작·정점·종료 시점 차이(초): 골반·다리가 먼저, 몸통 → 팔 → 머리·팔꿈치 순. 모든 관절이 같은 순간에 서지 않는다
const LAG = { torso: 0.02, head: 0.05, shoulder_L: 0.03, shoulder_R: 0.055, elbow_L: 0.07, elbow_R: 0.09 };

/** [[시각, 자세],…] 를 채널별로 이어 읽는다. 빠진 값은 0. unit: 키 시각 1 이 몇 초인지. 처음·끝 시각은 어긋나지 않는다 */
export function poseAt(frames, t, unit = 1) {
  const ts = frames.map((f) => f[0]), out = {};
  const span = ts[ts.length - 1] - ts[0], mid = Math.sin(Math.PI * clamp((t - ts[0]) / span, 0, 1));
  for (const key of new Set(frames.flatMap((f) => Object.keys(f[1])))) {
    const vals = frames.map((f) => f[1][key]), at = t - ((LAG[key] ?? 0) / unit) * mid;
    out[key] = Array.isArray(vals.find((v) => v !== undefined))
      ? [0, 1, 2].map((n) => monotone(ts, vals.map((v) => v?.[n] ?? 0), at))
      : monotone(ts, vals.map((v) => v ?? 0), at);
  }
  return out;
}

/**
 * 이동 관성: 걷기·달리기의 뿌리 위치를 임계 감쇠 스프링으로 따라가 출발은 서서히 빨라지고 멈출 때 밀려 나간다.
 * 도착 지점은 같고 넘어서지 않는다. soft(T) 는 그 시각의 스프링 고유 진동수(작을수록 천천히), 0 이면 원래 궤적(계단 등).
 */
export function inertia(rows, fps, soft) {
  let x = rows[0].x, z = rows[0].z, vx = 0, vz = 0;
  const sub = 8, dt = 1 / (fps * sub);
  rows.forEach((row, f) => {
    const px = x, pz = z, omega = soft(f / fps), want = row.speed; // want: 원래 궤적의 목표 빠르기
    if (omega) {
      for (let i = 0; i < sub; i++) {
        vx += (omega * omega * (row.x - x) - 2 * omega * vx) * dt; x += vx * dt;
        vz += (omega * omega * (row.z - z) - 2 * omega * vz) * dt; z += vz * dt;
      }
    } else {
      x = row.x; z = row.z; vx = (x - px) * fps; vz = (z - pz) * fps;
    }
    Object.assign(row, { x, z, want, speed: f ? Math.hypot(x - px, z - pz) * fps : 0 });
  });
}

// 관절별 고유 진동수(Hz)와 감쇠비. 몸통이 먼저, 머리와 팔꿈치가 늦게 따라오고 조금 넘었다가 돌아온다.
// 좌우 팔은 일부러 조금 다르게 둔다. 골반과 다리는 지면 접촉 때문에 여기서 건드리지 않는다.
const FOLLOW = {
  torso: [4.6, 0.78], head: [3.6, 0.6], shoulder_L: [4.6, 0.66], shoulder_R: [4.3, 0.66], elbow_L: [3.7, 0.56], elbow_R: [3.4, 0.56],
};

/** 프레임별 자세 배열을 시간 순서로 고쳐 쓴다 */
export function followThrough(poses, fps) {
  const sub = 4, dt = 1 / (fps * sub);
  for (const [joint, [hz, zeta]] of Object.entries(FOLLOW)) {
    const w = TAU * hz;
    const x = [...(poses[0][joint] ?? [0, 0, 0])], v = [0, 0, 0];
    for (let f = 1; f < poses.length; f++) {
      const a = poses[f - 1][joint] ?? [0, 0, 0], b = poses[f][joint] ?? [0, 0, 0];
      for (let i = 1; i <= sub; i++) {
        for (let k = 0; k < 3; k++) {
          const target = a[k] + (b[k] - a[k]) * (i / sub);
          v[k] += (w * w * (target - x[k]) - 2 * zeta * w * v[k]) * dt;
          x[k] += v[k] * dt;
        }
      }
      poses[f][joint] = x.map((n) => clamp(n, -175, 175));
    }
  }
}
