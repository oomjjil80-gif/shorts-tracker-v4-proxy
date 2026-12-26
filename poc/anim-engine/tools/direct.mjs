// 기획 문장(.txt) 또는 연출 JSON(.json) → 검증 → 엔진 장면.
//   node tools/direct.mjs <입력> <장면 출력.json> [--spec 연출.json]
// 실패하면 원인과 고칠 항목을 JSON 으로 내고 종료 코드 1.
import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { compile } from '../engine/director.mjs';
import { parseBrief } from '../engine/brief.mjs';
import { loadAssets } from '../engine/assets.mjs';

const args = process.argv.slice(2);
const specAt = args.indexOf('--spec');
const specOut = specAt >= 0 ? args.splice(specAt, 2)[1] : null;
const [input, out] = args;
const text = readFileSync(input, 'utf8');
let spec;
if (input.endsWith('.json')) spec = JSON.parse(text);
else {
  const parsed = parseBrief(text, { id: basename(input).split('.')[0], title: /^#\s*(.+)$/m.exec(text)?.[1] });
  if (!parsed.ok) { console.log(JSON.stringify({ ok: false, errors: parsed.errors }, null, 1)); process.exit(1); }
  spec = parsed.spec;
}
if (specOut) writeFileSync(specOut, JSON.stringify(spec, null, 1));
const assets = loadAssets({ meta: { motion: 2 }, actors: spec.actors });
const result = compile(spec, assets);
if (!result.ok) { console.log(JSON.stringify({ ok: false, errors: result.errors }, null, 1)); process.exit(1); }
writeFileSync(out, JSON.stringify({ ...result.scene, events: result.events }, null, 1));
console.log(JSON.stringify({ ok: true, scene: result.scene.meta.id, duration: result.scene.meta.duration, shots: result.scene.camera.shots.map((s) => `${s.t0}-${s.t1} ${s.preset} ${s.subjects}`), events: result.events }, null, 1));
