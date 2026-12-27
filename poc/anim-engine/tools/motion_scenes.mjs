// 관절 연동 검수 장면: 자동 검사(joint_check.mjs)와 검수 영상(joint_video.mjs)이 같은 정의를 쓴다.
// 배우·소품·계단은 모두 yaw 를 기준으로 놓으므로 같은 동작을 여러 방향에서 볼 수 있다.
import { stairPlan } from '../engine/library.mjs';

const FPS = 24;
const SEAT = 0.52;

export function segments(version, yaw = 90, size = [540, 840]) {
  const a = (yaw * Math.PI) / 180, fwd = [Math.sin(a), Math.cos(a)];
  const at = (d, y = 0) => [fwd[0] * d, y, fwd[1] * d]; // 배우 앞 방향 거리 → 월드
  const xz = (d) => [fwd[0] * d, fwd[1] * d];
  const master = `GA-CHAR-NOOB@${version}`;

  const make = (id, label, duration, clips, { start = 0, props = [], solids = [], camera = {}, expressions } = {}) => {
    // solids: {name, along:[뒤,앞], y:[아래,위], side:반폭, color} — 진행 방향 기준 상자(검사·그리기 공용)
    const parts = solids.filter((s) => s.color).map((s) => ({
      shape: 'box', size: [s.side * 2, s.y[1] - s.y[0], s.along[1] - s.along[0]], color: s.color,
      pos: at((s.along[0] + s.along[1]) / 2, (s.y[0] + s.y[1]) / 2), rot: [0, yaw, 0],
    }));
    return {
      id, label, solids, fwd,
      scene: {
        schema: 'globloani.scene/1', meta: { id, motion: 2, fps: FPS, duration, width: size[0], height: size[1] }, background: null,
        environment: { background: '#dfe9f2', ambient: { color: '#e2e8f6', intensity: 0.72 }, sun: { color: '#fffaf3', intensity: 1.75, azimuth: 24, elevation: 50 },
          ground: { color: '#d9dee6', size: 40, roughness: 0.95 }, static: parts.length ? [{ parts, pos: [0, 0, 0] }] : [] },
        camera: { shots: [{ t0: 0, t1: duration, preset: 'follow', subjects: ['a'], elevation: 9, fill: 0.72, smooth: 0.25, ...camera }] },
        actors: [{ id: 'a', master, start: { pos: xz(start), yaw }, clips, ...(expressions ? { expressions } : {}) }], props,
      },
    };
  };
  const chairAt = -0.42; // 의자 중심: 선 자리에서 뒤로
  const stair = stairPlan();
  const stairSolids = Array.from({ length: stair.steps }, (_, k) => ({
    name: `step${k + 1}`, color: k % 2 ? '#b9a58c' : '#cbb89e', side: 0.75, y: [0, stair.rise * (k + 1)],
    along: [stair.d0 + k * stair.tread, k === stair.steps - 1 ? stair.d0 + stair.steps * stair.tread + 1.1 : stair.d0 + (k + 1) * stair.tread],
  }));
  const ballFrom = 0.62;
  // 구간 경계는 프레임 배수(1/24초): 어긋나면 이동 궤적이 경계 한 프레임에서 빨라진다
  const walks = [[0.6, 0, 2.25], [1.2, 2.25, 4.0], [2.0, 4.0, 5.5]];
  let d = 0;
  const speedClips = walks.map(([v, t0, t1]) => ({ action: 'walk', t0, t1, to: xz((d += v * (t1 - t0))), ease: 'linear' }));
  speedClips.push({ action: 'run', t0: 5.5, t1: 7.25, to: xz((d += 3.5 * 1.75)), ease: 'linear' });
  speedClips.push({ action: 'stop', t0: 7.25, t1: 8.0 });

  return [
    make('sit_floor', '바닥에 앉기 → 일어서기', 3.8, [{ action: 'sit', t0: 0.2, t1: 2.2 }, { action: 'standup', t0: 2.2, t1: 3.5 }], { camera: { elevation: 12, fill: 0.66 } }),
    make('sit_chair', '의자에 앉기 → 일어서기', 3.8, [{ action: 'sit', t0: 0.2, t1: 2.2, seat: SEAT }, { action: 'standup', t0: 2.2, t1: 3.4, seat: SEAT }], {
      props: [{ id: 'chair', asset: 'chair', pos: at(chairAt), yaw, track: [] }],
      solids: [
        { name: 'seat', side: 0.27, y: [0.435, 0.525], along: [chairAt - 0.26, chairAt + 0.26] },
        { name: 'backrest', side: 0.27, y: [0.89, 1.15], along: [chairAt - 0.26, chairAt - 0.18] },
      ],
    }),
    make('crouch', '쪼그려 앉기', 2.6, [{ action: 'crouch', t0: 0.2, t1: 2.4 }]),
    make('jump', '점프', 1.8, [{ action: 'jump', t0: 0.2, t1: 1.5 }], { camera: { fill: 0.66 } }),
    make('land', '높은 곳에서 착지', 1.6, [{ action: 'land', t0: -0.05, t1: 1.3, fadeIn: 0.001 }], { camera: { fill: 0.66 } }),
    make('stairs', '계단 오르기', 4.4, [{ action: 'stairs', t0: 0.3, t1: 3.9, to: xz(stair.D) }], { solids: stairSolids, camera: { fill: 0.6 } }),
    make('kick', '발로 차기', 2.0, [{ action: 'kick', t0: 0.3, t1: 1.6 }], {
      props: [{ id: 'ball', asset: 'ball', pos: at(ballFrom), track: [{ t0: 1.11, t1: 1.9, move: at(ballFrom + 2.6), arc: 0.45, roll: 360, ease: 'linear' }] }],
    }),
    make('fall', '넘어지기 → 일어나기', 4.6, [{ action: 'fall', t0: 0.3, t1: 2.1 }, { action: 'getup', t0: 2.1, t1: 4.3 }], { camera: { elevation: 16, fill: 0.62 } }),
    make('speed', '걷기 0.6 → 1.2 → 2.0 → 달리기 3.5 m/s → 멈추기', 8.2, speedClips, { camera: { elevation: 7, fill: 0.74, smooth: 0.01 } }),
  ];
}
