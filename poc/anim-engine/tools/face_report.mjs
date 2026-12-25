// 얼굴 가시성 보고: node tools/face_report.mjs <scene.json> ...
import { readFileSync } from 'node:fs';
import { loadAssets } from '../engine/assets.mjs';
import { faceStats } from '../engine/shotplan.mjs';
for (const file of process.argv.slice(2)) {
  const scene = JSON.parse(readFileSync(file));
  const { masters, registry } = loadAssets(scene);
  console.log(file.split('/').pop(), JSON.stringify(faceStats(scene, masters, registry)));
}
