// 상호작용 장면의 국소 검사: 캐릭터 간 관통, 바닥 소품 관통, 소품 순간이동·중복 부착, 주고받는 순간의 접촉, 도착 시각.
//   node tools/interaction_check.mjs <장면.json...> [--json 결과.json]
import { readFileSync, writeFileSync } from 'node:fs';
import { loadAssets } from '../engine/assets.mjs';
import { contactReport, LIMIT } from '../../../lib/anim3d/auto/contact.mjs';

const args = process.argv.slice(2);
const at = args.indexOf('--json');
const out = at >= 0 ? args.splice(at, 2)[1] : null;
const all = {};
for (const file of args) {
  const scene = JSON.parse(readFileSync(file, 'utf8'));
  const res = contactReport(scene, loadAssets(scene));
  all[scene.meta.id] = res;
  console.log(scene.meta.id, JSON.stringify({ pen: [res.penetration.max, res.penetration.at, res.penetration.pair, res.penetration.frames], overlap: res.propOverlap, ...(scene.world ? { furniture: res.furniture, held: res.held } : {}), ball: res.ballOverlap, pairs: res.pairs, step: res.propStep, contact: res.contact.map((c) => c.gap), late: res.arrival.map((c) => c.late), attach: res.attachOverlap.length, fail: res.fail }));
}
if (out) writeFileSync(out, JSON.stringify({ limit: LIMIT, scenes: all }, null, 1));
