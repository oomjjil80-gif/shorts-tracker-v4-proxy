// 휴대폰에서 바로 열어 보고 고치는 단일 HTML 미리보기(외부 요청 없음).
//   node three/preview.mjs <scene.json> <out.html>
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { build } from 'esbuild';
import { ASSETS, loadAssets } from '../engine/assets.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const [sceneFile, outFile] = process.argv.slice(2);
const scene = JSON.parse(readFileSync(sceneFile));
const { dir, masters, registry } = loadAssets(scene);
const b64 = (file) => readFileSync(file).toString('base64');
const glbs = Object.fromEntries(scene.actors.map((a) => a.master.split('@')[0].split('-').pop().toLowerCase()).map((k) => [k, b64(join(dir, masters.characters[k].glb))]));
// 이 장면에 나오는 배경·소품만 싣는다
const assets = {};
if ((scene.meta.motion ?? 1) >= 2) {
  const bg = scene.background ? registry.backgrounds[scene.background] : null;
  const ids = [...(bg?.placements ?? []), ...(scene.props ?? [])].map((p) => p.asset).filter(Boolean);
  for (const path of [bg?.glb, ...ids.map((k) => registry.props[k].glb)].filter(Boolean)) assets[path] ??= b64(join(ASSETS, path));
}

const js = (await build({
  entryPoints: [join(ROOT, 'three/preview_ui.js')], bundle: true, format: 'iife', minify: true, write: false,
  nodePaths: [ROOT + 'node_modules'], legalComments: 'inline',
})).outputFiles[0].text;
const safe = (s) => s.replace(/<\/(script)/gi, '<\\/$1');
const json = safe(JSON.stringify({ scene, masters, registry, glbs, assets, name: scene.meta.id }));
const title = String(scene.meta.title ?? scene.meta.id).replace(/[<&]/g, '');
const template = readFileSync(join(ROOT, 'three/preview.html'), 'utf8');
writeFileSync(outFile, template.replace('__TITLE__', () => title).replace('__DATA__', () => json).replace('__SCRIPT__', () => safe(js)));
console.log(outFile, Math.round(readFileSync(outFile).length / 1024) + ' KB');
