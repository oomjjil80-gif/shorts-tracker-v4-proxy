// Scene JSON → baked JSON (Blender 입력). 프레임별 해시를 함께 기록해 부분 재렌더에 쓴다.
// node bake.mjs <scene.json> <out.json>
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { bake } from './motion.mjs';

const root = new URL('..', import.meta.url);
const [sceneFile, outFile] = process.argv.slice(2);
const masters = JSON.parse(readFileSync(new URL('assets/masters.json', root)));
const scene = JSON.parse(readFileSync(sceneFile));
const t0 = performance.now();
const frames = bake(scene, masters);
const ms = performance.now() - t0;

const sha = (x) => createHash('sha256').update(x).digest('hex').slice(0, 16);
// 프레임 외의 렌더 입력(환경·소품 형상·자산)이 바뀌면 전체가 무효가 되도록 함께 해시한다
const assets = ['noob', 'gubby'].map((k) => sha(readFileSync(new URL(`assets/${masters.characters[k].glb}`, root))));
const staticKey = sha(JSON.stringify([scene.environment, (scene.props ?? []).map((p) => p.parts), assets]));
const hashes = frames.map((f) => sha(staticKey + JSON.stringify(f)));
writeFileSync(outFile, JSON.stringify({ scene, staticKey, hashes, frames }));
console.log(JSON.stringify({ scene: scene.meta.id, frames: frames.length, bakeMs: Math.round(ms) }));
