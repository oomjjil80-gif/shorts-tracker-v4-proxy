// 연출 계획 검증 검사: 미지원 항목이 조용히 바뀌거나 버려지지 않고 제안과 함께 거절되는가. node tools/plan_check.mjs
import { readFileSync } from 'node:fs';
import { catalog, compilePlan, planJsonSchema } from '../engine/plan.mjs';
import { loadAssets } from '../engine/assets.mjs';

const read = () => JSON.parse(readFileSync(new URL('../scenes/plan/comedy_icecream.plan.json', import.meta.url)));
const assets = loadAssets({ meta: { motion: 2 }, actors: [{ master: 'GA-CHAR-NOOB@1.3.0-rc1' }] });
const step = (p) => p.scenes[0].steps[0];
const CASES = [
  ['없는 캐릭터', 'UNKNOWN_CHARACTER', (p) => { p.cast[1].character = 'gubbi'; }, 'gubby'],
  ['없는 행동', 'UNKNOWN_VERB', (p) => { step(p).do = 'dance'; }, 'rejoice'],
  ['없는 동작', 'UNKNOWN_ACTION', (p) => { p.scenes[1].steps[0].action = 'slipp'; }, 'slip'],
  ['없는 표정', 'UNKNOWN_EXPRESSION', (p) => { p.scenes[1].steps[2].name = 'surprised'; }, 'surprise'],
  ['없는 전환', 'UNSUPPORTED_TRANSITION', (p) => { p.scenes[1].transition = 'fade'; }, 'cut'],
  ['없는 효과음', 'UNKNOWN_SFX', (p) => { p.scenes[0].sfx[0].name = 'dingg'; }, 'ding'],
  ['모르는 항목', 'UNSUPPORTED_FIELD', (p) => { step(p).intensity = 3; }],
  ['모르는 장면 항목', 'UNSUPPORTED_FIELD', (p) => { p.scenes[0].music = 'x'; }],
  ['없는 소품', 'UNKNOWN_ASSET', (p) => { p.props[0].asset = 'icecreem'; }],
  ['빈 장면', 'BAD_PARAM', (p) => { p.scenes[0].steps = []; }],
];
let pass = 0;
for (const [name, code, change, expected] of CASES) {
  const plan = read();
  change(plan);
  const r = compilePlan(plan, assets);
  const hit = r.errors.find((e) => e.code === code);
  const ok = !r.ok && !r.scene && !!hit && (!expected || hit.suggest?.some((s) => s.includes(expected)));
  pass += ok;
  console.log(ok ? 'PASS' : 'FAIL', name, hit ? `${hit.code} ${hit.path} ${hit.suggest ?? ''}` : JSON.stringify(r.errors).slice(0, 200));
}
const a = compilePlan(read(), assets), b = compilePlan(read(), assets);
const same = a.ok && JSON.stringify(a.scene) === JSON.stringify(b.scene) && a.scene.events.filter((e) => e.type === 'sfx').length === read().scenes.flatMap((s) => s.sfx ?? []).length;
pass += same;
console.log(same ? 'PASS' : 'FAIL', '정상 계획·재현·효과음 이벤트');
const schema = planJsonSchema(catalog(assets));
const listed = schema.properties.scenes.items.properties.steps.items.anyOf.length === catalog(assets).verbs.length;
pass += listed;
console.log(listed ? 'PASS' : 'FAIL', 'JSON Schema 가 목록과 같음');
console.log(`${pass}/${CASES.length + 2}`);
process.exit(pass === CASES.length + 2 ? 0 : 1);
