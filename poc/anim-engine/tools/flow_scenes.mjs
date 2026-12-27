// 대표 연결 동작 5종: 연속성 검사(smooth_check.mjs)와 전후 비교 영상(flow_video.mjs)이 같은 정의를 쓴다.
// 장면 데이터만 만들므로 수정 전 엔진으로도 그대로 그릴 수 있다(동일 조건).
const FPS = 24;

export function segments(version, yaw = 90, size = [540, 840]) {
  const a = (yaw * Math.PI) / 180, fwd = [Math.sin(a), Math.cos(a)];
  const at = (d, y = 0) => [fwd[0] * d, y, fwd[1] * d];
  const xz = (d) => [fwd[0] * d, fwd[1] * d];
  const master = `GA-CHAR-NOOB@${version}`;
  const make = (id, label, duration, clips, { props = [], camera = {} } = {}) => ({
    id, label, fwd,
    scene: {
      schema: 'globloani.scene/1', meta: { id, motion: 2, fps: FPS, duration, width: size[0], height: size[1] }, background: null,
      environment: { background: '#dfe9f2', ambient: { color: '#e2e8f6', intensity: 0.72 }, sun: { color: '#fffaf3', intensity: 1.75, azimuth: 24, elevation: 50 },
        ground: { color: '#d9dee6', size: 40, roughness: 0.95 }, static: [] },
      camera: { shots: [{ t0: 0, t1: duration, preset: 'follow', subjects: ['a'], elevation: 9, fill: 0.72, smooth: 0.25, ...camera }] },
      actors: [{ id: 'a', master, start: { pos: [0, 0], yaw }, clips }], props,
    },
  });
  // 이동 구간: [동작, 시작, 끝, 속도 m/s] — 거리는 이어서 더한다
  const moves = (list) => { let d = 0; return list.map(([action, t0, t1, v]) => ({ action, t0, t1, to: xz((d += v * (t1 - t0))), ease: 'linear' })); };
  const KICK = [0.5, 2.1], contact = KICK[0] + 0.62 * (KICK[1] - KICK[0]);

  return [
    make('run_stop', '걷기 → 달리기 → 멈추기', 5.5, [...moves([['walk', 0.25, 2.0, 1.2], ['run', 2.0, 3.75, 3.2]]), { action: 'stop', t0: 3.75, t1: 5.0 }], { camera: { elevation: 7, fill: 0.74, smooth: 0.06 } }),
    make('sit_stand', '서 있기 → 앉기 → 일어서기', 4.75, [{ action: 'sit', t0: 0.5, t1: 2.5 }, { action: 'standup', t0: 2.5, t1: 4.25 }], { camera: { elevation: 12, fill: 0.66 } }),
    make('walk_fall', '걷기 → 넘어지기 → 일어나기', 6.25, [...moves([['walk', 0.25, 1.75, 1.2]]), { action: 'fall', t0: 1.75, t1: 3.5 }, { action: 'getup', t0: 3.5, t1: 5.75 }], { camera: { elevation: 15, fill: 0.62 } }),
    make('jump_walk', '점프 → 착지 → 걷기', 4.25, [{ action: 'jump', t0: 0.25, t1: 1.75 }, ...moves([['walk', 1.625, 3.375, 1.2]])], { camera: { fill: 0.66 } }),
    make('kick', '발차기 → 균형 회복', 3.0, [{ action: 'kick', t0: KICK[0], t1: KICK[1] }], {
      props: [{ id: 'ball', asset: 'ball', pos: at(0.62), track: [{ t0: contact, t1: contact + 0.8, move: at(3.2), arc: 0.45, roll: 360, ease: 'linear' }] }],
    }),
  ];
}
