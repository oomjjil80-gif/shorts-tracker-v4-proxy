// 관절 연동 통합 검수 영상: 동작마다 옆모습(왼쪽)과 비스듬한 모습(오른쪽)을 나란히 놓고 이어 붙인다.
// 장면은 자동 검사(joint_check.mjs)와 같은 motion_scenes.mjs 를 쓴다. 콘텐츠 영상은 다시 렌더링하지 않는다.
//   node tools/joint_video.mjs <out.mp4> [MASTER 버전] [id,id…]
import { execFile, execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { segments } from './motion_scenes.mjs';

const run = promisify(execFile);
process.chdir(fileURLToPath(new URL('..', import.meta.url)));
const [out, version = '1.2.0-rc1', only] = process.argv.slice(2);
const FONT = '/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc';
const DIR = 'work/v2/joint';
const SIDE = { yaw: 90, name: '옆' };
const VIEWS = { default: [SIDE, { yaw: 30, name: '앞 비스듬히' }], stairs: [SIDE, { yaw: 140, name: '뒤 비스듬히' }] };

const floor = () => { // 발 미끄러짐을 눈으로 볼 수 있는 0.5 m 바닥 눈금
  const parts = [];
  for (let i = -30; i <= 30; i++) {
    parts.push({ shape: 'box', size: [0.015, 0.002, 30], color: '#aab4c4', pos: [i * 0.5, 0, 0] });
    parts.push({ shape: 'box', size: [30, 0.002, 0.015], color: '#aab4c4', pos: [0, 0, i * 0.5] });
  }
  return parts;
};

mkdirSync(DIR, { recursive: true });
mkdirSync(dirname(out), { recursive: true });
const list = segments(version).map((s) => s.id).filter((id) => !only || only.split(',').includes(id));
const jobs = [];
for (const id of list) {
  for (const [i, view] of (VIEWS[id] ?? VIEWS.default).entries()) {
    const seg = segments(version, view.yaw).find((s) => s.id === id);
    seg.scene.environment.static.push({ parts: floor(), pos: [0, 0, 0] });
    const file = `${DIR}/${id}_${i}.json`;
    writeFileSync(file, JSON.stringify(seg.scene));
    jobs.push({ file, mp4: `${DIR}/${id}_${i}.mp4` });
  }
}
// SwiftShader 4 vCPU: 두 개씩 함께 그리면 더 빠르다
let next = 0;
await Promise.all([0, 1].map(async () => {
  while (next < jobs.length) {
    const job = jobs[next++];
    await run('node', ['three/render.mjs', 'frames', job.file, job.mp4, '--ss', '1.5'], { maxBuffer: 1 << 26 });
    console.log('rendered', job.mp4);
  }
}));

const text = (t, x, y, size) => `drawtext=fontfile=${FONT}:text='${t}':x=${x}:y=${y}:fontsize=${size}:fontcolor=white:box=1:boxcolor=black@0.62:boxborderw=10`;
const clips = [];
for (const [n, id] of list.entries()) {
  const seg = segments(version).find((s) => s.id === id);
  const views = VIEWS[id] ?? VIEWS.default;
  const joined = `${DIR}/${id}.mp4`;
  const title = `${n + 1}/${list.length}  ${seg.label.replace(/:/g, '\\:')}`;
  const filter = views.map((v, i) => `[${i}:v]${text(v.name, '(w-tw)/2', 'h-58', 28)}[v${i}]`).join(';') +
    `;[v0][v1]hstack=inputs=2,drawbox=x=539:y=0:w=3:h=ih:color=black@0.7:t=fill,${text(title, '(w-tw)/2', 26, 32)}[v]`;
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', `${DIR}/${id}_0.mp4`, '-i', `${DIR}/${id}_1.mp4`, '-filter_complex', filter,
    '-map', '[v]', '-c:v', 'libx264', '-crf', '19', '-pix_fmt', 'yuv420p', joined]);
  clips.push(joined);
}
writeFileSync(`${DIR}/list.txt`, clips.map((c) => `file '${c.split('/').pop()}'`).join('\n'));
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', `${DIR}/list.txt`, '-c', 'copy', '-movflags', '+faststart', out]);
console.log('written', out);
