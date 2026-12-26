// 수정 전후 비교 영상: 같은 장면·같은 카메라를 두 엔진으로 그려 좌(전)·우(후)로 붙인다. 콘텐츠 영상은 다시 렌더링하지 않는다.
//   node tools/flow_video.mjs <out.mp4> <수정 전 anim-engine 폴더> [전 MASTER] [후 MASTER] [id,id… | all] [장면 정의(기본: flow_scenes)]
import { execFile, execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const [outArg, beforeArg, oldMaster = '1.2.0-rc1', newMaster = '1.3.0-rc1', only = 'all', scenes = 'flow_scenes'] = process.argv.slice(2);
const { segments } = await import(`./${scenes}.mjs`);
const out = resolve(outArg), before = resolve(beforeArg);
process.chdir(ROOT);
const SIDES = [{ tag: 'before', name: '수정 전', root: before, version: oldMaster }, { tag: 'after', name: '수정 후', root: ROOT, version: newMaster }];
const YAW = 62; // 옆에 가까운 비스듬한 각도: 다리 굽힘과 팔 흔듦이 함께 보인다
const FONT = '/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc';
const DIR = `${ROOT}work/v2/flow`;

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
const list = segments(newMaster).map((s) => s.id).filter((id) => only === 'all' || only.split(',').includes(id));
const jobs = [];
for (const id of list) {
  for (const side of SIDES) {
    const seg = segments(side.version, YAW).find((s) => s.id === id);
    seg.scene.environment.static.push({ parts: floor(), pos: [0, 0, 0] });
    const file = `${DIR}/${id}_${side.tag}.json`;
    writeFileSync(file, JSON.stringify(seg.scene));
    jobs.push({ file, mp4: `${DIR}/${id}_${side.tag}.mp4`, renderer: resolve(side.root, 'three/render.mjs') });
  }
}
let next = 0;
await Promise.all([0, 1].map(async () => {
  while (next < jobs.length) {
    const job = jobs[next++];
    await run('node', [job.renderer, 'frames', job.file, job.mp4, '--ss', '1.5'], { maxBuffer: 1 << 26 });
    console.log('rendered', job.mp4);
  }
}));

const text = (t, x, y, size) => `drawtext=fontfile=${FONT}:text='${t}':x=${x}:y=${y}:fontsize=${size}:fontcolor=white:box=1:boxcolor=black@0.62:boxborderw=10`;
const clips = [];
for (const [n, id] of list.entries()) {
  const { label, captions = [] } = segments(newMaster).find((s) => s.id === id);
  const notes = captions.map(([a, b, t]) => `,${text(t, '(w-tw)/2', 76, 28)}:enable='between(t,${a},${b - 0.001})'`).join('');
  const joined = `${DIR}/${id}.mp4`;
  const filter = SIDES.map((s, i) => `[${i}:v]${text(s.name, '(w-tw)/2', 'h-60', 32)}[v${i}]`).join(';') +
    `;[v0][v1]hstack=inputs=2,drawbox=x=539:y=0:w=3:h=ih:color=black@0.7:t=fill,${text(`${n + 1}/${list.length}  ${label}`, '(w-tw)/2', 26, 32)}${notes}[v]`;
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', `${DIR}/${id}_before.mp4`, '-i', `${DIR}/${id}_after.mp4`, '-filter_complex', filter,
    '-map', '[v]', '-c:v', 'libx264', '-crf', '19', '-pix_fmt', 'yuv420p', joined]);
  clips.push(joined);
}
writeFileSync(`${DIR}/list.txt`, clips.map((c) => `file '${c.split('/').pop()}'`).join('\n'));
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', `${DIR}/list.txt`, '-c', 'copy', '-movflags', '+faststart', out]);
console.log('written', out);
