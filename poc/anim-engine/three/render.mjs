// Headless Chromium + Three.js 영상 출력.
//   node three/render.mjs frames   <scene.json> <out.mp4> [--res WxH] [--frames a-b] [--stats f.json] [--keep dir]
//   node three/render.mjs stills   <scene.json> <outdir> --list 0,12,30 [--res WxH]
//   node three/render.mjs realtime <scene.json> <out.webm> [--res WxH] [--stats f.json]
// --ss 1.5: 1.5배 크기로 그려 lanczos 축소(계단 현상 감소). --cache dir: 바뀌지 않은 프레임은 다시 그리지 않는다.
// frames: 프레임 번호를 지정해 한 장씩 그려 인코딩(결정적). realtime: 화면을 실시간 녹화.
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { loadAssets, sha, staticKey } from '../engine/assets.mjs';
import { bake as bakeV1 } from '../engine/motion.mjs';
import { bake as bakeV2 } from '../engine/stage.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const ROOT = fileURLToPath(new URL('..', import.meta.url));
const [mode, sceneFile, outFile, ...rest] = process.argv.slice(2);
const opt = Object.fromEntries(rest.reduce((a, v, i) => (v.startsWith('--') ? [...a, [v.slice(2), rest[i + 1]]] : a), []));
const sceneData = JSON.parse(readFileSync(sceneFile));
const [W, H] = (opt.res ?? `${sceneData.meta.width}x${sceneData.meta.height}`).split('x').map(Number);
const SS = Number(opt.ss ?? 1);
const [RW, RH] = [Math.round(W * SS), Math.round(H * SS)];
const assets = loadAssets(sceneData);

// 프로세스 트리의 PSS(공유 메모리 중복 제거) 합을 주기적으로 측정
function treePss() {
  const kids = new Map();
  for (const d of readdirSync('/proc')) {
    if (!/^\d+$/.test(d)) continue;
    try {
      const stat = readFileSync(`/proc/${d}/stat`, 'utf8');
      const ppid = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]);
      kids.set(ppid, [...(kids.get(ppid) ?? []), Number(d)]);
    } catch { /* 종료된 프로세스 */ }
  }
  let total = 0;
  const walk = (pid) => {
    try { total += Number(/^Pss:\s+(\d+)/m.exec(readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8'))?.[1] ?? 0); } catch { /* 무시 */ }
    for (const k of kids.get(pid) ?? []) walk(k);
  };
  walk(process.pid);
  return total / 1024;
}
let peakMB = 0;
const sampler = setInterval(() => (peakMB = Math.max(peakMB, treePss())), 500);

const t0 = performance.now();
const bundle = (await build({
  entryPoints: [join(ROOT, 'three/player.js')], bundle: true, format: 'esm', write: false, nodePaths: [join(ROOT, 'node_modules')],
})).outputFiles[0].text;

const types = { '.json': 'application/json', '.glb': 'model/gltf-binary' };
const server = createServer((req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0]);
  if (url === '/') return res.end(`<!doctype html><body style="margin:0"><canvas id="c" width="${RW}" height="${RH}"></canvas></body>`);
  if (url === '/player.js') return res.writeHead(200, { 'content-type': 'text/javascript' }).end(bundle);
  try {
    const safe = normalize(url).replace(/^(\.\.[/\\])+/, '');
    const path = url === '/scene.json' ? sceneFile
      : url === '/masters.json' ? join(assets.dir, 'masters.json')
      : url.startsWith('/char/') ? join(assets.dir, safe.slice(6))
      : join(ROOT, 'assets', safe);
    res.writeHead(200, { 'content-type': types[extname(path)] ?? 'application/octet-stream' }).end(readFileSync(path));
  } catch { res.writeHead(404).end(); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: RW, height: RH } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
await page.goto(`http://127.0.0.1:${server.address().port}/`);
const info = await page.evaluate(async ([w, h]) => {
  const { createPlayer } = await import('/player.js');
  const json = (u) => fetch(u).then((r) => r.json());
  const masters = await json('/masters.json');
  const scene = await json('/scene.json');
  window.player = await createPlayer({
    canvas: document.getElementById('c'), scene, masters, width: w, height: h,
    registry: (scene.meta.motion ?? 1) >= 2 ? await json('/env/registry.json') : null,
    loadGlb: (key) => fetch('/char/' + masters.characters[key].glb).then((r) => r.arrayBuffer()),
    loadAsset: (path) => fetch('/' + path).then((r) => r.arrayBuffer()),
  });
  window.player.renderFrame(0);
  return { gpu: window.player.gpu, frames: window.player.frames, fps: window.player.fps, ...window.player.stats() };
}, [RW, RH]);
const loadSeconds = (performance.now() - t0) / 1000;
const stats = {
  engine: 'three.js 0.185.1', mode, browser: `Chromium ${browser.version()}`, gpu: info.gpu, resolution: `${W}x${H}`,
  drawCalls: info.calls, triangles: info.triangles, loadSeconds: +loadSeconds.toFixed(2), supersample: SS,
};

const grab = (i) => page.evaluate((f) => {
  const t = performance.now();
  window.player.renderFrame(f);
  const canvas = document.getElementById('c');
  const gl = canvas.getContext('webgl2');
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); // GPU 작업 완료 대기
  const t2 = performance.now();
  const url = canvas.toDataURL('image/png');
  return { url, render: t2 - t, read: performance.now() - t2 };
}, i);
const toPng = (url) => Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
const scale = SS === 1 ? [] : ['-vf', `scale=${W}:${H}:flags=lanczos`];

if (mode === 'stills') {
  mkdirSync(outFile, { recursive: true });
  for (const f of opt.list.split(',').map(Number)) {
    const file = join(outFile, `f_${String(f).padStart(4, '0')}.png`);
    writeFileSync(file, toPng((await grab(f)).url));
  }
  stats.stills = opt.list.split(',').length;
} else if (mode === 'frames') {
  const [a, b] = (opt.frames ?? `0-${info.frames - 1}`).split('-').map(Number);
  if (opt.keep) mkdirSync(opt.keep, { recursive: true });
  // 프레임 캐시: 동작·카메라·자산·렌더러 코드·해상도가 같은 프레임은 재사용
  let keys = null, manifest = {};
  const manifestFile = opt.cache && join(opt.cache, 'manifest.json');
  if (opt.cache) {
    mkdirSync(opt.cache, { recursive: true });
    const frames = (sceneData.meta.motion ?? 1) < 2 ? bakeV1(sceneData, assets.masters) : bakeV2(sceneData, assets.masters, assets.registry);
    const base = staticKey(sceneData, assets) + sha(bundle) + `${RW}x${RH}`;
    keys = frames.map((f) => sha(base + JSON.stringify(f)));
    if (existsSync(manifestFile)) manifest = JSON.parse(readFileSync(manifestFile));
  }
  const ff = spawn('ffmpeg', ['-y', '-v', 'error', '-f', 'image2pipe', '-framerate', String(info.fps), '-i', '-', ...scale,
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', outFile],
    { stdio: ['pipe', 'inherit', 'inherit'] });
  let renderMs = 0, readMs = 0, drawn = 0, reused = 0;
  const start = performance.now();
  for (let f = a; f <= b; f++) {
    const cached = opt.cache && join(opt.cache, `f_${String(f).padStart(4, '0')}.png`);
    let png;
    if (cached && manifest[f] === keys[f] && existsSync(cached)) {
      png = readFileSync(cached);
      reused++;
    } else {
      const r = await grab(f);
      renderMs += r.render;
      readMs += r.read;
      drawn++;
      png = toPng(r.url);
      if (cached) { writeFileSync(cached, png); manifest[f] = keys[f]; }
    }
    if (opt.keep) writeFileSync(join(opt.keep, `f_${String(f).padStart(4, '0')}.png`), png);
    if (!ff.stdin.write(png)) await new Promise((res) => ff.stdin.once('drain', res));
  }
  const tEnc = performance.now();
  ff.stdin.end();
  const code = await new Promise((res) => ff.on('close', res));
  if (code !== 0) throw new Error(`ffmpeg exit ${code}`);
  if (opt.cache) writeFileSync(manifestFile, JSON.stringify(manifest));
  Object.assign(stats, {
    framesRendered: drawn, framesReused: reused, meanRenderMs: +(renderMs / Math.max(drawn, 1)).toFixed(1), meanReadbackMs: +(readMs / Math.max(drawn, 1)).toFixed(1),
    totalSeconds: +((performance.now() - start) / 1000).toFixed(2), encodeFlushSeconds: +((performance.now() - tEnc) / 1000).toFixed(2),
  });
} else {
  const r = await page.evaluate(async () => {
    const p = window.player, canvas = document.getElementById('c');
    const stream = canvas.captureStream(p.fps);
    const rec = new MediaRecorder(stream, { mimeType: 'video/webm;codecs=vp8', videoBitsPerSecond: 6e6 });
    const chunks = [];
    rec.ondataavailable = (e) => chunks.push(e.data);
    const done = new Promise((res) => (rec.onstop = res));
    const drawn = new Set();
    rec.start();
    const start = performance.now();
    await new Promise((res) => {
      const tick = () => {
        const f = Math.floor(((performance.now() - start) / 1000) * p.fps);
        if (f >= p.frames) return res();
        if (!drawn.has(f)) { p.renderFrame(f); drawn.add(f); }
        requestAnimationFrame(tick);
      };
      tick();
    });
    rec.stop();
    await done;
    const buf = new Uint8Array(await new Blob(chunks).arrayBuffer());
    let bin = '';
    for (let i = 0; i < buf.length; i += 32768) bin += String.fromCharCode(...buf.subarray(i, i + 32768));
    return { b64: btoa(bin), drawn: drawn.size, total: p.frames, seconds: (performance.now() - start) / 1000 };
  });
  writeFileSync(outFile, Buffer.from(r.b64, 'base64'));
  Object.assign(stats, { framesDrawn: r.drawn, framesExpected: r.total, droppedFrames: r.total - r.drawn, wallSeconds: +r.seconds.toFixed(2) });
}
clearInterval(sampler);
stats.peakPssMB = Math.round(Math.max(peakMB, treePss()));
stats.errors = errors;
await browser.close();
server.close();
if (opt.stats) writeFileSync(opt.stats, JSON.stringify(stats, null, 1));
console.log(JSON.stringify(stats));
