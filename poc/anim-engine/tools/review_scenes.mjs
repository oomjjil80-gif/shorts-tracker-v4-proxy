// 영상 검수 4종(걷기·달리기·의자에 앉기·일어서기): 국소 검사(review_check.mjs)와 전후 비교 영상이 같은 정의를 쓴다.
// 측면 카메라. 캐릭터는 화면 오른쪽(+X)을 보고 간다.
const FPS = 24;
export const SEAT = 0.27; // 발이 바닥에 닿는 낮은 의자 좌면 높이(m). 기존 의자 소품(0.52)은 이 캐릭터의 골반 높이와 거의 같다
export const BACK = 0.336; // 앉을 때 골반이 뒤로 가는 거리(m)

const box = (size, pos, color) => ({ parts: [{ shape: 'box', size, color, pos: [0, 0, 0] }], pos });
const chair = () => [
  box([0.46, 0.06, 1.02], [-0.45, SEAT - 0.03, 0], '#c98d52'),
  box([0.07, 0.62, 1.02], [-0.715, SEAT + 0.3, 0], '#b77b42'),
  ...[[-0.26, 0.47], [-0.26, -0.47], [-0.66, 0.47], [-0.66, -0.47]].map(([x, z]) => box([0.07, SEAT - 0.06, 0.07], [x, (SEAT - 0.06) / 2, z], '#8d5c33')),
];

export function segments(version) {
  const master = `GA-CHAR-NOOB@${version}`;
  const make = (id, label, duration, clips, { statics = [], camera = {}, captions = [] } = {}) => ({
    id, label, captions,
    scene: {
      schema: 'globloani.scene/1', meta: { id, motion: 2, fps: FPS, duration, width: 540, height: 840 }, background: null,
      environment: { background: '#dfe9f2', ambient: { color: '#e2e8f6', intensity: 0.72 }, sun: { color: '#fffaf3', intensity: 1.75, azimuth: 24, elevation: 50 },
        ground: { color: '#d9dee6', size: 60, roughness: 0.95 }, static: statics },
      camera: { shots: [{ t0: 0, t1: duration, preset: 'follow', subjects: ['a'], azimuth: 0, elevation: 4, fill: 0.78, smooth: 0.08, ...camera }] },
      actors: [{ id: 'a', master, start: { pos: [0, 0], yaw: 90 }, clips }], props: [],
    },
  });
  const moves = (list) => { let d = 0; return list.map(([action, t0, t1, v]) => ({ action, t0, t1, to: [(d += v * (t1 - t0)), 0], ease: 'linear' })); };
  const seat = { seat: SEAT, back: BACK };
  const seated = { camera: { fill: 0.7, smooth: 0.9, elevation: 6 }, statics: chair() };

  return [
    make('walk', '걷기', 9.0, moves([['walk', 0.5, 4.5, 0.9], ['walk', 4.5, 7.5, 1.6]]), { captions: [[0, 4.6, '보통 걷기 0.9 m/s'], [4.6, 9.0, '빠른 걷기 1.6 m/s']] }),
    make('run', '달리기', 6.0, moves([['run', 0.75, 3.75, 3.2]]), { captions: [[0, 6.0, '정지 → 달리기 3.2 m/s → 멈추기']] }),
    make('sit', '의자에 앉기', 4.5, [{ action: 'sit', t0: 0.6, t1: 4.5, ...seat }], seated),
    make('stand', '일어서기', 4.75, [{ action: 'sit', t0: -3.0, t1: 1.0, ...seat }, { action: 'standup', t0: 1.0, t1: 4.0, ...seat }], seated),
  ];
}
