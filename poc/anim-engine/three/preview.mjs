// 휴대폰에서 바로 열어 보는 단일 HTML 미리보기(외부 요청 없음). 실제 기기 성능 확인용.
//   node three/preview.mjs <scene.json> <out.html>
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const [sceneFile, outFile] = process.argv.slice(2);
const scene = JSON.parse(readFileSync(sceneFile));
const masters = JSON.parse(readFileSync(ROOT + 'assets/masters.json'));
const glbs = Object.fromEntries(Object.entries(masters.characters).map(([k, m]) => [k, readFileSync(ROOT + 'assets/' + m.glb).toString('base64')]));

const app = `
import { createPlayer } from './three/player.js';
const data = window.__data, canvas = document.getElementById('c'), hud = document.getElementById('hud');
const [w, h] = [540, 960];
const bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer;
const t0 = performance.now();
createPlayer({ canvas, scene: data.scene, masters: data.masters, width: w, height: h, loadGlb: async (k) => bytes(data.glbs[k]) }).then((p) => {
  const load = ((performance.now() - t0) / 1000).toFixed(1);
  let start = performance.now(), playing = true, pausedAt = 0, times = [], last = -1;
  canvas.onclick = () => {
    const now = performance.now();
    if (playing) pausedAt = now; else start += now - pausedAt;
    playing = !playing;
  };
  const tick = (now) => {
    if (playing) {
      const f = Math.floor((Math.max(0, now - start) / 1000) * p.fps) % p.frames;
      if (f !== last) {
        p.renderFrame(f);
        last = f;
        // 최근 3초 동안 실제로 그린 새 프레임 수 → 표시 fps (GPU 지연이 반영된다)
        times.push(now);
        while (times[0] < now - 3000) times.shift();
        const span = (now - times[0]) / 1000;
        const fps = span > 1 ? ((times.length - 1) / span).toFixed(1) : '측정 중';
        hud.textContent = '로딩 ' + load + 's · 표시 ' + fps + ' fps (목표 ' + p.fps + ') · ' + (f / p.fps).toFixed(1) + 's\\n' + p.gpu;
      }
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}).catch((e) => (hud.textContent = '실행 실패: ' + e.message));
`;
const js = (await build({
  stdin: { contents: app, resolveDir: ROOT, loader: 'js' }, bundle: true, format: 'iife', minify: true, write: false,
  nodePaths: [ROOT + 'node_modules'], legalComments: 'inline',
})).outputFiles[0].text;
const safe = (s) => s.replace(/<\/(script)/gi, '<\\/$1');
const json = safe(JSON.stringify({ scene, masters, glbs }));
writeFileSync(outFile, `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>GlobloAni 미리보기 · ${scene.meta.title.replace(/[<&]/g, '')}</title>
<style>body{margin:0;background:#111;display:flex;justify-content:center}canvas{width:100vw;max-width:calc(100vh*9/16);height:auto}
#hud{position:fixed;left:8px;top:8px;color:#fff;background:#0009;font:12px/1.5 monospace;padding:6px 8px;white-space:pre-wrap;max-width:90vw}</style></head>
<body><canvas id="c"></canvas><div id="hud">불러오는 중…</div>
<script>window.__data=${json};</script><script>${safe(js)}</script></body></html>
`);
console.log(outFile, Math.round(readFileSync(outFile).length / 1024) + ' KB');
