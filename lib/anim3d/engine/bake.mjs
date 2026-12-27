// Scene JSON → baked JSON (Blender 입력·자동 검사). 프레임별 해시를 함께 기록해 부분 재렌더에 쓴다.
// node bake.mjs <scene.json> <out.json>
import { readFileSync, writeFileSync } from 'node:fs';
import { bake as bakeV1 } from './motion.mjs';
import { bake as bakeV2 } from './stage.mjs';
import { loadAssets, sha, staticKey as keyOf } from './assets.mjs';

const [sceneFile, outFile] = process.argv.slice(2);
const scene = JSON.parse(readFileSync(sceneFile));
const assets = loadAssets(scene);
const t0 = performance.now();
const frames = (scene.meta.motion ?? 1) < 2 ? bakeV1(scene, assets.masters) : bakeV2(scene, assets.masters, assets.registry);
const ms = performance.now() - t0;
const staticKey = keyOf(scene, assets);
const hashes = frames.map((f) => sha(staticKey + JSON.stringify(f)));
writeFileSync(outFile, JSON.stringify({ scene, staticKey, hashes, frames }));
console.log(JSON.stringify({ scene: scene.meta.id, frames: frames.length, bakeMs: Math.round(ms) }));
