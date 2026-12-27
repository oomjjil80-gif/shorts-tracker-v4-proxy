// Headless Chromium + Three.js 영상 출력.
//   node three/render.mjs frames   <scene.json> <out.mp4> [--res WxH] [--frames a-b] [--stats f.json] [--keep dir]
//        [--workers N] [--segment 30] [--cache dir] [--require-approval approval.json] [--max-mb N]
//        [--ranges 이름:a-b,이름:c-d]: 브라우저를 한 번만 띄워 구간마다 <out 폴더>/<이름>.mp4 를 만든다(끝난 것부터 나타난다)
// 환경: ANIM3D_BROWSER=sparticuz(기본, 운영 Worker 와 같음)|playwright · ANIM3D_CHROMIUM_PATH · ANIM3D_GL=lavapipe|swiftshader · FFMPEG_PATH · ANIM3D_ASSETS_DIR
//        [--preset preview|standard|final] : 360p 빠른 확인 / 720p 검수 / 1080×1920 30fps 최종. 장면·MASTER 는 같고 화면 크기와 계산량만 다르다
//   node three/render.mjs stills   <scene.json> <outdir> --list 0,12,30 [--res WxH]
//   node three/render.mjs realtime <scene.json> <out.webm> [--res WxH] [--stats f.json]
// --ss 1.5: 1.5배 크기로 그려 lanczos 축소(계단 현상 감소).
// frames: 구간(기본 30프레임)으로 나눠 작업자(브라우저) 여러 개가 그리고, 구간 영상을 다시 인코딩 없이 잇는다.
//   구간 파일은 "그 안의 프레임 + 렌더러 + 자산 + 설정" 해시를 이름에 담는다. 같은 이름이 있으면 건너뛰므로
//   중단 뒤 다시 실행하면 이어서 하고, --cache dir 를 주면 바뀐 구간만 다시 그린다. realtime: 화면을 실시간 녹화.
//   --store dir [--store-mb 1500]: 끝난 조각을 보관함에 남겨 다음 렌더에서 바뀐 CUT 만 다시 그린다(three/store.mjs). CUT 경계는 --cuts a-b,c-d 또는 장면의 cutList 를 따른다
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism, freemem } from 'node:os';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { ASSETS, loadAssets, readAsset, sha, staticKey } from '../engine/assets.mjs';
import { bake as bakeV1 } from '../engine/motion.mjs';
import { bake as bakeV2 } from '../engine/stage.mjs';
import { FFMPEG, launchPage } from './browser.mjs';
import { openStore, splitAtCuts } from './store.mjs';
import { lightKey } from '../engine/mood.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const [mode, sceneFile, outFile, ...rest] = process.argv.slice(2);
const opt = Object.fromEntries(rest.reduce((a, v, i) => (v.startsWith('--') ? [...a, [v.slice(2), rest[i + 1]]] : a), []));
const sceneData = JSON.parse(readFileSync(sceneFile));
// 품질 단계. quality 는 scene.world 장면의 화면 계산량(three/look.js QUALITY)이고, 기존 장면은 크기만 바뀐다
const PRESETS = { preview: { short: 360, quality: 'preview' }, standard: { short: 720, quality: 'standard' }, final: { short: 1080, quality: 'final' } };
const preset = opt.preset ? PRESETS[opt.preset] : null;
if (opt.preset && !preset) { console.error(`없는 품질 단계: ${opt.preset}(${Object.keys(PRESETS).join('|')})`); process.exit(5); }
const quality = opt.quality ?? preset?.quality ?? 'final';
const sized = (() => { const { width: w, height: h } = sceneData.meta, k = preset ? preset.short / Math.min(w, h) : 1; return `${2 * Math.round((w * k) / 2)}x${2 * Math.round((h * k) / 2)}`; })();
const [W, H] = (opt.res ?? sized).split('x').map(Number);
const SS = Number(opt.ss ?? 1);
const [RW, RH] = [Math.round(W * SS), Math.round(H * SS)];
const assets = loadAssets(sceneData);
const ENCODE = ['-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p'];
// 승인 확인: 승인한 장면 파일과 한 글자라도 다르면 렌더하지 않는다
if (opt['require-approval']) {
  const approval = existsSync(opt['require-approval']) ? JSON.parse(readFileSync(opt['require-approval'])) : null;
  if (approval?.scene !== sha(readFileSync(sceneFile))) { console.error('승인되지 않은 장면입니다: node tools/approve.mjs <장면.json>'); process.exit(3); }
}
const encoders = new Map(); // 실행 중인 ffmpeg → 임시 파일
// 같은 출력 파일을 두 번 동시에 만들지 않는다(중복 비용 방지). 죽은 프로세스의 잠금은 무시
const lock = `${outFile}.lock`;
if (mode === 'frames') {
  try { writeFileSync(lock, String(process.pid), { flag: 'wx' }); } catch {
    const other = Number(readFileSync(lock, 'utf8'));
    try { process.kill(other, 0); console.error(`이미 렌더 중입니다(pid ${other}): ${outFile}`); process.exit(2); } catch { writeFileSync(lock, String(process.pid)); }
  }
  process.on('exit', () => {
    for (const [child, tmp] of encoders) { child.kill('SIGKILL'); rmSync(tmp, { force: true }); } // 중단해도 인코더와 임시 파일을 남기지 않는다
    rmSync(lock, { force: true });
  });
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => process.exit(130));
}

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
const sampler = setInterval(() => {
  peakMB = Math.max(peakMB, treePss());
  if (opt['max-mb'] && peakMB > Number(opt['max-mb'])) { console.error(`메모리 한도 초과: ${Math.round(peakMB)}MB > ${opt['max-mb']}MB`); process.exit(4); }
}, 500);

const t0 = performance.now();
const bundle = (await build({
  entryPoints: [join(ROOT, 'three/player.js')], bundle: true, format: 'esm', write: false, nodePaths: [join(ROOT, '../../node_modules')],
})).outputFiles[0].text;

const types = { '.json': 'application/json', '.glb': 'model/gltf-binary' };
const server = createServer((req, res) => {
  const url = decodeURIComponent(req.url.split('?')[0]);
  if (url === '/favicon.ico') return res.writeHead(204).end();
  if (url === '/') return res.end(`<!doctype html><body style="margin:0"><canvas id="c" width="${RW}" height="${RH}"></canvas></body>`);
  if (url === '/masters.json') return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(assets.masters)); // 앞 버전에서 넘어온 캐릭터까지 묶음 버전으로 읽은 값
  if (url === '/env/registry.json' && assets.registry) { const { motions: _m, ...rest } = assets.registry; return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(rest)); } // 이 세계관에 있는 배경·소품만
  if (url === '/player.js') return res.writeHead(200, { 'content-type': 'text/javascript' }).end(bundle);
  try {
    const safe = normalize(url).replace(/^(\.\.[/\\])+/, '');
    const path = url === '/scene.json' ? sceneFile
      : url.startsWith('/char/') ? join(assets.dir, safe.slice(6))
      : null;
    const body = path ? readFileSync(path) : readAsset(safe.replace(/^\/+/, '')); // 없으면(예: favicon) 헤더를 쓰기 전에 404 로 간다
    res.writeHead(200, { 'content-type': types[extname(path ?? safe)] ?? 'application/octet-stream' }).end(body);
  } catch { res.writeHead(404).end(); }
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
// 프레임 전송로: 그린 화면을 yuv420p 그대로 웹소켓으로 받는다. 쓸 수 없으면(크기·모듈) PNG 로 돌아간다
let feeds = null;
try {
  const { WebSocketServer } = createRequire(createRequire(import.meta.url).resolve('puppeteer-core'))('ws'), waiting = new Map();
  if (SS === 1 && mode === 'frames') {
    // 두 프레임이 함께 오가므로 기다리는 차례를 줄로 세운다(뒤 프레임이 앞 프레임의 자리를 덮으면 영원히 기다린다)
    feeds = { next: 0, take: (id) => new Promise((r) => { if (!waiting.has(id)) waiting.set(id, []); waiting.get(id).push(r); }), drop: (id) => waiting.delete(id) };
    new WebSocketServer({ server, maxPayload: 64e6, perMessageDeflate: false }).on('connection', (ws, req) => { const id = new URL(req.url, 'http://x').searchParams.get('w'); ws.on('error', () => {}); ws.on('message', (data) => { waiting.get(id)?.shift()?.(data); }); });
  }
} catch { feeds = null; }

const errors = [];
async function openWorker() {
  const { browser, page, version } = await launchPage(RW, RH);
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  const info = await page.evaluate(async ([w, h, quality]) => {
    const { createPlayer } = await import('/player.js');
    const json = (u) => fetch(u).then((r) => r.json());
    const masters = await json('/masters.json');
    const scene = await json('/scene.json');
    window.player = await createPlayer({
      canvas: document.getElementById('c'), scene, masters, width: w, height: h, quality,
      registry: (scene.meta.motion ?? 1) >= 2 ? await json('/env/registry.json') : null,
      loadGlb: (key) => fetch('/char/' + masters.characters[key].glb).then((r) => r.arrayBuffer()),
      loadAsset: (path) => fetch('/' + path).then((r) => r.arrayBuffer()),
    });
    window.player.renderFrame(0);
    return { gpu: window.player.gpu, frames: window.player.frames, fps: window.player.fps, ...window.player.stats() };
  }, [RW, RH, quality]);
  const feed = feeds ? String(++feeds.next) : null;
  const raw = feed && await page.evaluate(async (id) => {
    window.pack = window.player.packer?.();
    if (!window.pack) return false;
    window.feed = new WebSocket(`ws://${location.host}/feed?w=${id}`);
    return new Promise((r) => { window.feed.onopen = () => r(true); window.feed.onerror = () => r(false); });
  }, feed).catch(() => false);
  return { browser, page, info, version, feed: raw ? feed : null };
}
const first = await openWorker();
const { browser, page, info, version } = first;
const loadSeconds = (performance.now() - t0) / 1000;
const stats = {
  engine: 'three.js 0.185.1', mode, browser: `Chromium ${version}`, gpu: info.gpu, resolution: `${W}x${H}`,
  drawCalls: info.calls, triangles: info.triangles, loadSeconds: +loadSeconds.toFixed(2), supersample: SS, ...(sceneData.world ? { quality } : {}),
};

const grab = (i, on = page) => on.evaluate((f) => {
  const t = performance.now();
  window.player.renderFrame(f);
  const canvas = document.getElementById('c');
  const gl = canvas.getContext('webgl2');
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4)); // GPU 작업 완료 대기
  const t2 = performance.now();
  const url = canvas.toDataURL('image/png');
  return { url, render: t2 - t, read: performance.now() - t2 };
}, i);
/** 한 프레임을 그리고 yuv420p 로 보낸다. data 는 나중에 도착하므로 그동안 다음 프레임을 그릴 수 있다 */
async function grabRaw(i, worker) {
  const data = feeds.take(worker.feed);
  try {
    const r = await worker.page.evaluate((f) => { const t = performance.now(); window.player.renderFrame(f); const px = window.pack(), t2 = performance.now(); if (window.feed.readyState !== 1) throw new Error('프레임 전송로가 끊겼습니다'); window.feed.send(px); return { render: t2 - t, read: performance.now() - t2 }; }, i);
    return { ...r, data };
  } catch (e) { feeds.drop(worker.feed); throw e; }
}
/** 멈춘 브라우저를 끝없이 기다리지 않는다: 정한 시간 안에 끝나지 않으면 실패로 보고 그 구간을 다시 그린다 */
const STALL_MS = Number(process.env.ANIM3D_STALL_MS) || 180_000;
const within = (work, what, ms = STALL_MS) => { let timer; return Promise.race([work, new Promise((_, no) => { timer = setTimeout(() => no(new Error(`${what} 이(가) ${Math.round(ms / 1000)}초 동안 끝나지 않았습니다`)), ms); })]).finally(() => clearTimeout(timer)); };
const toPng = (url) => Buffer.from(url.slice(url.indexOf(',') + 1), 'base64');
const ffmpeg = (args, stdin = 'ignore') => {
  const child = spawn(FFMPEG, ['-y', '-v', 'error', ...args], { stdio: [stdin, 'inherit', 'inherit'] });
  return { child, done: new Promise((res, rej) => child.on('close', (code) => (code === 0 ? res() : rej(new Error(`ffmpeg exit ${code}`))))) };
};

if (mode === 'stills') {
  mkdirSync(outFile, { recursive: true });
  for (const f of opt.list.split(',').map(Number)) {
    const file = join(outFile, `f_${String(f).padStart(4, '0')}.png`);
    writeFileSync(file, toPng((await grab(f)).url));
  }
  stats.stills = opt.list.split(',').length;
} else if (mode === 'frames') {
  const ranges = opt.ranges
    ? opt.ranges.split(',').map((x) => { const [name, span] = x.split(':'), [a, b] = span.split('-').map(Number); return { a, b, out: join(outFile, `${name}.mp4`) }; })
    : [(([a, b]) => ({ a, b, out: outFile }))((opt.frames ?? `0-${info.frames - 1}`).split('-').map(Number))];
  if (opt.ranges) mkdirSync(outFile, { recursive: true });
  const start = performance.now();
  const baked = (sceneData.meta.motion ?? 1) < 2 ? bakeV1(sceneData, assets.masters) : bakeV2(sceneData, assets.masters, assets.registry);
  // 결과에 영향을 주는 것: 장면 환경·GLB(staticKey), 배경·소품 등록 정보, MASTER, 렌더러 코드, 브라우저, 크기, 인코딩
  const used = assets.registry ? [sceneData.background && assets.registry.backgrounds[sceneData.background], ...(sceneData.props ?? []).map((p) => assets.registry.props[p.asset])] : [];
  const base = sha(JSON.stringify([staticKey(sceneData, assets), sha(bundle), used, sha(JSON.stringify(assets.masters)), version, info.gpu, RW, RH, W, H, ENCODE, info.fps, ...(sceneData.world ? [quality, sceneData.world] : [])]));
  const keys = baked.map((f, i) => sha(base + JSON.stringify(f) + lightKey(sceneData, i / info.fps, i)));
  const size = Number(opt.segment ?? 30);
  const dir = opt.store ?? opt.cache ?? `${outFile}.parts`, store = opt.store ? openStore(opt.store, { limitMb: Number(opt['store-mb'] ?? 1500) }) : null;
  const cuts = opt.cuts ? opt.cuts.split(',').map((x, i) => { const [from, to] = x.split('-').map(Number); return { id: `cut${i + 1}`, from, to }; }) : sceneData.cutList;
  mkdirSync(dir, { recursive: true });
  if (opt.keep) mkdirSync(opt.keep, { recursive: true });
  for (const range of ranges) {
    range.segments = [];
    if (store) { range.segments = splitAtCuts(range, cuts, size).map((g) => ({ ...g, file: store.path(sha(keys.slice(g.s, g.e + 1).join())) })); continue; } // 이름에 프레임 번호를 넣지 않아 앞 CUT 의 길이가 바뀌어도 뒤 CUT 을 다시 쓴다
    for (let s = range.a; s <= range.b;) { // 절대 프레임 번호에 맞춰 잘라 범위가 달라도 재사용된다
      const e = Math.min(range.b, (Math.floor(s / size) + 1) * size - 1);
      range.segments.push({ s, e, file: join(dir, `seg_${String(s).padStart(5, '0')}_${sha(keys.slice(s, e + 1).join())}.mp4`) });
      s = e + 1;
    }
  }
  const segments = ranges.flatMap((r) => r.segments);
  const seen = new Set(), todo = segments.filter((g) => !existsSync(g.file) && !seen.has(g.file) && seen.add(g.file));
  const reused = segments.reduce((n, g) => n + (todo.some((x) => x.file === g.file) ? 0 : g.e - g.s + 1), 0);
  const free = process.availableMemory?.() ?? freemem(); // 컨테이너 메모리 한도를 반영한다
  const wanted = Number(opt.workers ?? Math.min(availableParallelism(), Math.max(1, Math.floor(free / 1.4e9))));
  const count = Math.max(1, Math.min(wanted, todo.length));
  let renderMs = 0, readMs = 0, drawn = 0, repeated = 0, retries = 0, next = 0, failed = null;

  async function encode(worker, g) {
    const tmp = `${g.file}.tmp.mp4`;
    const scale = SS === 1 ? [] : ['-vf', `scale=${W}:${H}:flags=lanczos`];
    const raw = Boolean(worker.feed), input = raw ? ['-f', 'rawvideo', '-pix_fmt', 'yuv420p', '-s', `${W}x${H}`] : ['-f', 'image2pipe'];
    const ff = ffmpeg([...input, '-framerate', String(info.fps), '-i', '-', ...scale, ...ENCODE, tmp], 'pipe');
    ff.done.catch(() => {});
    ff.child.stdin.on('error', () => {});
    encoders.set(ff.child, tmp);
    let last = null, sent = Promise.resolve();
    const write = async (buf) => {
      last = buf;
      if (!ff.child.stdin.write(buf)) await new Promise((res) => ff.child.stdin.once('drain', res));
    };
    try {
      for (let f = g.s; f <= g.e; f++) {
        if (f > g.s && keys[f] === keys[f - 1]) { await sent; await write(last); repeated++; continue; } // 완전히 같은 프레임은 다시 그리지 않는다
        const r = await within(raw ? grabRaw(f, worker) : grab(f, worker.page), `프레임 ${f}`);
        renderMs += r.render; readMs += r.read; drawn++;
        await within(sent, `프레임 ${f - 1} 전송`); // 앞 프레임이 인코더에 들어간 뒤에 이 프레임을 넣는다(순서 유지, 밀려도 한 장)
        sent = raw ? r.data.then(write) : write(toPng(r.url));
        sent.catch(() => {});
      }
      await within(sent, '마지막 프레임 전송');
      ff.child.stdin.end();
      await ff.done;
      renameSync(tmp, g.file); // 끝까지 만든 구간만 남는다
    } finally {
      // 실패한 시도의 ffmpeg 는 입력 파이프를 닫고 강제로 끝낸다(SIGTERM 만으로는 읽기에 묶여 남는다)
      if (ff.child.exitCode === null) { ff.child.stdin.destroy(); ff.child.kill('SIGKILL'); }
      rmSync(tmp, { force: true });
      encoders.delete(ff.child);
    }
  }
  // 구간이 다 모인 범위부터 다시 인코딩 없이 잇는다(한 번에 하나씩)
  let joinMs = 0, joining = Promise.resolve();
  const joinReady = () => (joining = joining.then(async () => {
    for (const range of ranges) {
      if (range.done || !range.segments.every((g) => existsSync(g.file))) continue;
      range.done = true;
      const t = performance.now(), list = join(dir, `list_${process.pid}.txt`);
      writeFileSync(list, range.segments.map((g) => `file '${resolve(g.file).replaceAll("'", "'\\''")}'`).join('\n'));
      await ffmpeg(['-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', '-movflags', '+faststart', `${range.out}.tmp.mp4`]).done;
      renameSync(`${range.out}.tmp.mp4`, range.out);
      rmSync(list);
      joinMs += performance.now() - t;
    }
  }));
  async function run(id) {
    let worker = id === 0 ? first : null;
    while (!failed && next < todo.length) {
      const g = todo[next++];
      for (let attempt = 1; ; attempt++) {
        try {
          worker ??= await within(openWorker(), '브라우저 열기');
          await encode(worker, g);
          await joinReady();
          break;
        } catch (e) { // 브라우저가 죽으면 새로 띄워 그 구간만 다시
          console.error(`구간 ${g.s}-${g.e} 실패(${attempt}/3): ${e.message.split('\n')[0]}`);
          await within(Promise.resolve(worker?.browser.close()), '브라우저 닫기', 10_000).catch(() => worker?.browser.process?.()?.kill('SIGKILL'));
          worker = null;
          if (attempt >= 3) { failed = e; return; }
          retries++;
        }
      }
    }
    if (worker && worker !== first) await worker.browser.close();
  }
  if (todo.length) await Promise.all(Array.from({ length: count }, (_, id) => run(id)));
  if (failed) throw new Error(`렌더 실패: ${failed.message}. 끝난 구간은 ${dir} 에 남아 있어 다시 실행하면 이어서 합니다`);

  await joinReady();
  if (opt.keep) await ffmpeg(['-i', outFile, '-start_number', String(ranges[0].a), join(opt.keep, 'f_%04d.png')]).done;
  if (store) { store.record(segments.map((g) => ({ file: g.file, cut: g.cut, frames: g.e - g.s + 1, base }))); const p = store.prune({ base, keep: segments.map((g) => g.file) }); Object.assign(stats, { cutsRendered: [...new Set(todo.map((g) => g.cut).filter(Boolean))], storeMB: +(p.bytes / 1e6).toFixed(1), storeParts: p.parts, storeRemoved: p.removed }); }
  else if (!opt.cache) rmSync(dir, { recursive: true, force: true });
  Object.assign(stats, {
    workers: todo.length ? count : 0, segments: segments.length, segmentsRendered: todo.length, framesRendered: drawn, framesRepeated: repeated, framesReused: reused, retries,
    meanRenderMs: +(renderMs / Math.max(drawn, 1)).toFixed(1), meanReadbackMs: +(readMs / Math.max(drawn, 1)).toFixed(1),
    joinSeconds: +(joinMs / 1000).toFixed(2), totalSeconds: +((performance.now() - start) / 1000).toFixed(2),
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
await within(browser.close(), '브라우저 닫기', 10_000).catch(() => {});
server.close();
if (opt.stats) writeFileSync(opt.stats, JSON.stringify(stats, null, 1));
console.log(JSON.stringify(stats));
