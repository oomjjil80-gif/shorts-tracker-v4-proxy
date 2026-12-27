// 동작 확인용 연속 장면(정지 이미지만, 영상 렌더 없음): 한 줄 = 동작 하나
//   ANIM3D_ASSETS_DIR=… node tools/motions/sheet.mjs <출력 폴더> <MASTER 버전> <캐릭터> <id,id|all> [칸=7]
import { createServer } from 'node:http';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { build } from 'esbuild';
import { launchPage } from '../../../../lib/anim3d/three/browser.mjs';
import { ASSETS, loadAssets } from '../../../../lib/anim3d/engine/assets.mjs';
import { createEvaluator, CHAR_KEY } from '../../../../lib/anim3d/engine/stage.mjs';
import { CATALOG } from '../../../../lib/anim3d/engine/library.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const [out, version, who, ids = 'all', cols = '7'] = process.argv.slice(2), N = Number(cols);
mkdirSync(out, { recursive: true });
const id = Object.keys(CHAR_KEY).find((k) => CHAR_KEY[k] === who);
const { masters, registry } = loadAssets({ actors: [{ master: `x@${version}` }] }), master = masters.characters[who];
const clips = registry.motions?.clips ?? {}, list = ids === 'all' ? Object.keys(clips) : ids.split(',');
const { browser, page } = await launchPage(1400, 260);
const js = (await build({ entryPoints: [join(HERE, 'sheet_page.js')], bundle: true, format: 'iife', write: false, nodePaths: [join(HERE, '../../../../node_modules')] })).outputFiles[0].text;
const server = createServer((q, r) => (q.url === '/' ? r.end('<body style="margin:0"><canvas id="c"></canvas><script src="/p.js"></script>') : q.url === '/p.js' ? r.end(js) : q.url.startsWith('/asset/') ? r.end(readFileSync(join(ASSETS, decodeURIComponent(q.url.slice(7))))) : r.writeHead(404).end()));
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const errors = []; page.on('pageerror', (e) => errors.push(e.message));
await page.goto(`http://127.0.0.1:${server.address().port}/`); await page.waitForFunction(() => !!window.shoot);
const root = master.joints[0].name, H = master.height;
for (const m of list) {
  const c = clips[m] ?? CATALOG[id].find((r) => r.id === m), dur = Math.max(c.dur, 0.6), t0 = 0.3, D = dur + 0.8;
  const scene = { schema: 'globloani.scene/1', meta: { id: m, motion: 2, fps: 30, duration: D, width: 540, height: 960 }, background: null, environment: {}, camera: { shots: [{ t0: 0, t1: D, preset: 'follow', subjects: ['a'] }] }, props: [],
    actors: [{ id: 'a', master: `${id}@${version}`, start: { pos: [0, 0], yaw: 0 }, clips: [{ action: m, t0: 0, t1: D, ...(c.move ? { to: [0, c.move] } : {}) }], expressions: [], gaze: [] }] };
  const ev = createEvaluator(scene, masters, registry), gap = H * 0.78;
  const items = Array.from({ length: N }, (_, i) => {
    const st = ev.actor('a', Math.round((clips[m] ? t0 + ((dur - 0.3) * i) / (N - 1) : t0 + ((dur - 0.3) * i) / (N - 1)) * 30)), nodes = { ...st.nodes };
    nodes[root] = { p: [0, nodes[root].p[1], 0], q: nodes[root].q };
    return { nodes, x: (i - (N - 1) / 2) * gap };
  });
  const url = await page.evaluate((j) => window.shoot(j), { glb: `masters-${version}/${master.glb}`, w: N * 200, h: 270, H, items });
  writeFileSync(join(out, `${m}.jpg`), Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'));
}
await browser.close(); server.close();
console.log(list.length, errors.length ? errors.slice(0, 5) : 'ok'); process.exit(errors.length ? 1 : 0);
