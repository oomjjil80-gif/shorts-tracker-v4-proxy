// 이야기(.txt 문장 또는 globloani.story/1 .json) → 연출 계획 + 제작 전 검사. AI·렌더 없음.
//   node tools/auto.mjs <이야기.txt|.json> <계획.json> [장면.json] [--master 1.8.0-rc2]
import { readFileSync, writeFileSync } from 'node:fs';
import { buildProject } from '../../../lib/anim3d/project.mjs';

const args = process.argv.slice(2), at = args.indexOf('--master'), masterVersion = at >= 0 ? args.splice(at, 2)[1] : '1.8.0-rc2';
const [input, planFile, sceneFile] = args, text = readFileSync(input, 'utf8');
const made = buildProject({ story: input.endsWith('.json') ? JSON.parse(text) : text, masterVersion, precheck: true });
if (!made.ok) { for (const e of made.errors) console.error(`${e.path}: ${e.message}${e.fix ? ` → ${e.fix}` : ''}`); process.exit(1); }
writeFileSync(planFile, JSON.stringify(made.plan, null, 1));
if (sceneFile) writeFileSync(sceneFile, JSON.stringify(made.scene));
for (const c of made.summary.cuts) { console.log(`${c.id} ${c.seconds.toFixed(2)}초 ${c.note}`); for (const i of c.issues ?? []) console.log(`  [${i.level}] ${i.message}${i.at !== undefined ? ` @${i.at}초` : ''}`); }
console.log(JSON.stringify({ seconds: made.summary.duration, check: made.summary.check, report: made.report }));
