// 서 있는 자세의 외형 비교: 두 MASTER 를 4방향으로 그려 둔다(픽셀 비교는 gait_rest.py).
//   node tools/gait_rest.mjs [이전 버전] [새 버전]
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));
mkdirSync('work/v2/gait', { recursive: true });
const [oldVersion = '1.1.0-rc1', newVersion = '1.2.0-rc1'] = process.argv.slice(2);
for (const version of [oldVersion, newVersion]) {
  for (const yaw of [0, 45, 90, 180]) {
    const file = `work/v2/gait/rest_${version}_${yaw}.json`;
    writeFileSync(file, JSON.stringify({
      schema: 'globloani.scene/1', meta: { id: 'rest', motion: 2, fps: 24, duration: 1, width: 540, height: 840 }, background: null,
      environment: { background: '#dfe9f2', ambient: { color: '#e2e8f6', intensity: 0.72 }, sun: { color: '#fffaf3', intensity: 1.75, azimuth: 24, elevation: 50 }, ground: { color: '#d9dee6', size: 40, roughness: 0.95 }, static: [] },
      camera: { shots: [{ t0: 0, t1: 1, preset: 'follow', subjects: ['a'], elevation: 4, fill: 0.9, smooth: 0.01 }] },
      actors: [{ id: 'a', master: `GA-CHAR-NOOB@${version}`, start: { pos: [0, 0], yaw }, clips: [] }], props: [],
    }));
    execFileSync('node', ['three/render.mjs', 'stills', file, `work/v2/gait/rest_${version}_${yaw}`, '--list', '0'], { stdio: ['ignore', 'ignore', 'inherit'] });
  }
}
