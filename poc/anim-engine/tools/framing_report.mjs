// 안전영역 보고: node tools/framing_report.mjs <scene.json> ...
import { readFileSync } from 'node:fs';
import { loadAssets } from '../engine/assets.mjs';
import { faceStats, framingStats } from '../../../lib/anim3d/engine/shotplan.mjs';
for (const file of process.argv.slice(2)) {
  const scene = JSON.parse(readFileSync(file)), { masters, registry } = loadAssets(scene);
  const rows = framingStats(scene, masters, registry), sum = (k) => rows.reduce((n, r) => n + r[k] * (r.t1 - r.t0), 0) / scene.meta.duration;
  console.log(file.split('/').pop(), `주인공 벗어남 ${(sum('subjectOut') * 100).toFixed(1)}% · 다른 캐릭터 잘림 ${(sum('otherCut') * 100).toFixed(1)}%`, JSON.stringify(faceStats(scene, masters, registry)));
  for (const r of rows) console.log(' ', r.t0.toFixed(2), r.t1.toFixed(2), r.preset, r.subjects.join('+'), 'out', r.subjectOut, 'cut', r.otherCut);
}
