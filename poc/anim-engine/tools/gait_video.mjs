// 보행 검수 영상: 같은 씬을 두 MASTER 로 그려 좌(수정 전)·우(수정 후)로 붙인다. 전체 콘텐츠는 다시 렌더링하지 않는다.
//   node tools/gait_video.mjs <out.mp4> [--before 1.1.0-rc1] [--after 1.2.0-rc1]
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
process.chdir(ROOT);
const [out, ...rest] = process.argv.slice(2);
const opt = Object.fromEntries(rest.reduce((a, v, i) => (v.startsWith('--') ? [...a, [v.slice(2), rest[i + 1]]] : a), []));
const VERSIONS = [['before', opt.before ?? '1.1.0-rc1', '수정 전'], ['after', opt.after ?? '1.2.0-rc1', '수정 후']];
const FONT = '/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc';
const SEC = 3, FPS = 24;
// yaw 90 = 옆모습, 0 = 카메라 쪽으로, 180 = 멀어짐
const SEGMENTS = [
  ['side_slow', '측면 · 저속 0.5 m/s', 'walk', 0.5, 90],
  ['side_normal', '측면 · 보통 1.2 m/s', 'walk', 1.2, 90],
  ['side_fast', '측면 · 고속 2.0 m/s', 'walk', 2.0, 90],
  ['front', '정면 · 1.2 m/s', 'walk', 1.2, 0],
  ['back', '후면 · 1.2 m/s', 'walk', 1.2, 180],
  ['run', '측면 · 달리기 3.2 m/s', 'run', 3.2, 90],
];
const floor = () => { // 발 미끄러짐을 눈으로 볼 수 있는 0.5 m 바닥 눈금
  const parts = [];
  for (let i = -20; i <= 20; i++) {
    parts.push({ shape: 'box', size: [0.02, 0.004, 20], color: '#97a3b6', pos: [i * 0.5, 0, 0] });
    parts.push({ shape: 'box', size: [20, 0.004, 0.02], color: '#97a3b6', pos: [0, 0, i * 0.5] });
  }
  return parts;
};

mkdirSync('work/v2/gait', { recursive: true });
const clips = [];
for (const [id, label, action, speed, yaw] of SEGMENTS) {
  const a = (yaw * Math.PI) / 180, d = speed * SEC;
  const start = [-Math.sin(a) * d / 2, -Math.cos(a) * d / 2];
  const videos = VERSIONS.map(([tag, version]) => {
    const scene = {
      schema: 'globloani.scene/1', meta: { id: `gait_${id}`, motion: 2, fps: FPS, duration: SEC, width: 540, height: 840 }, background: null,
      environment: { background: '#dfe9f2', ambient: { color: '#e2e8f6', intensity: 0.72 }, sun: { color: '#fffaf3', intensity: 1.75, azimuth: 24, elevation: 50 },
        ground: { color: '#d9dee6', size: 40, roughness: 0.95 }, static: [{ parts: floor(), pos: [0, 0, 0] }] },
      camera: { shots: [{ t0: 0, t1: SEC, preset: 'follow', subjects: ['a'], elevation: 7, fill: 0.8, smooth: 0.01 }] },
      actors: [{ id: 'a', master: `GA-CHAR-NOOB@${version}`, start: { pos: start, yaw }, clips: [{ action, t0: 0, t1: SEC, to: [-start[0], -start[1]], ease: 'linear', fadeIn: 0.05 }] }], props: [],
    };
    const file = `work/v2/gait/${id}_${tag}.json`, mp4 = `work/v2/gait/${id}_${tag}.mp4`;
    writeFileSync(file, JSON.stringify(scene));
    execFileSync('node', ['three/render.mjs', 'frames', file, mp4, '--ss', '1.5'], { stdio: ['ignore', 'ignore', 'inherit'] });
    return mp4;
  });
  const text = (t, x, y, size) => `drawtext=fontfile=${FONT}:text='${t}':x=${x}:y=${y}:fontsize=${size}:fontcolor=white:box=1:boxcolor=black@0.62:boxborderw=10`;
  const joined = `work/v2/gait/${id}.mp4`;
  const filter = VERSIONS.map(([, , name], i) => `[${i}:v]${text(name, '(w-tw)/2', 'h-64', 34)}[v${i}]`).join(';') +
    `;[v0][v1]hstack=inputs=2,drawbox=x=539:y=0:w=3:h=ih:color=black@0.7:t=fill,${text(label, '(w-tw)/2', 26, 34)}[v]`;
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', videos[0], '-i', videos[1], '-filter_complex', filter, '-map', '[v]', '-c:v', 'libx264', '-crf', '19', '-pix_fmt', 'yuv420p', joined]);
  clips.push(joined);
  console.log('segment', id);
}
writeFileSync('work/v2/gait/list.txt', clips.map((c) => `file '${c.split('/').pop()}'`).join('\n'));
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', 'work/v2/gait/list.txt', '-c', 'copy', '-movflags', '+faststart', out]);
console.log('written', out);
