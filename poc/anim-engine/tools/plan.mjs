// 연출 계획 → 검증 → 장면.  node tools/plan.mjs <계획.json> <장면.json>
// AI 연출용 목록·JSON Schema:  node tools/plan.mjs --catalog <out.json>
import { readFileSync, writeFileSync } from 'node:fs';
import { catalog, compilePlan, planJsonSchema } from '../engine/plan.mjs';
import { loadAssets } from '../engine/assets.mjs';

const [input, out] = process.argv.slice(2);
if (input === '--catalog') {
  const c = catalog(loadAssets({ meta: { motion: 2 }, actors: [{ master: 'GA-CHAR-NOOB@1.3.0-rc1' }] }));
  writeFileSync(out, JSON.stringify({ catalog: c, jsonSchema: planJsonSchema(c) }, null, 1));
  console.log(`characters ${c.characters.length}, backgrounds ${c.backgrounds.length}, props ${c.props.length}, verbs ${c.verbs.length}, expressions ${c.expressions.length}`);
  process.exit(0);
}
const plan = JSON.parse(readFileSync(input, 'utf8'));
const versions = (plan.cast ?? []).map((c) => String(c.character).split('@')[1]).filter(Boolean);
const assets = loadAssets({ meta: { motion: 2 }, actors: [{ master: `x@${versions[0] ?? '1.3.0-rc1'}` }] });
const result = compilePlan(plan, assets);
if (!result.ok) { console.log(JSON.stringify({ ok: false, errors: result.errors }, null, 1)); process.exit(1); }
writeFileSync(out, JSON.stringify(result.scene, null, 1));
console.log(JSON.stringify({ ok: true, scene: result.scene.meta.id, duration: result.scene.meta.duration, shots: result.scene.camera.shots.map((s) => `${s.t0}-${s.t1} ${s.preset}@${s.azimuth} ${s.subjects}`), events: result.scene.events }, null, 1));
