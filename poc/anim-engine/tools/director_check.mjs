// 연출 엔진의 검증 검사: 잘못된 기획은 정해진 오류 코드로 거절되고, 정상 기획은 같은 입력에 같은 장면을 낸다.
//   node tools/director_check.mjs [--json 결과.json]
import { readFileSync, writeFileSync } from 'node:fs';
import { compile } from '../engine/director.mjs';
import { parseBrief } from '../engine/brief.mjs';
import { loadAssets } from '../engine/assets.mjs';

const out = process.argv.includes('--json') ? process.argv[process.argv.indexOf('--json') + 1] : null;
const read = (v) => JSON.parse(readFileSync(`scenes/director/${v}.director.json`, 'utf8'));
const base = read('video_a');
const assets = loadAssets({ meta: { motion: 2 }, actors: base.actors });
const edit = (fn) => { const s = structuredClone(base); fn(s); return s; };
const only = (...steps) => edit((s) => { s.timeline = steps; });
const CASES = [
  ['없는 소품', edit((s) => { s.props[0].asset = 'rocket'; }), 'UNKNOWN_ASSET'],
  ['없는 배경', edit((s) => { s.background = 'moon'; }), 'UNKNOWN_BACKGROUND'],
  ['없는 캐릭터', edit((s) => { s.actors[1].master = 'GA-CHAR-CAT@1.0.0'; }), 'UNKNOWN_CHARACTER'],
  ['다른 MASTER 버전', edit((s) => { s.actors[0].master = 'GA-CHAR-NOOB@9.9.9'; }), 'UNKNOWN_CHARACTER'],
  ['없는 동사', only({ actor: 'noob', do: 'fly' }), 'UNKNOWN_VERB'],
  ['없는 동작', only({ actor: 'gubby', do: 'action', action: 'backflip' }), 'UNKNOWN_ACTION'],
  ['없는 표정', only({ actor: 'gubby', do: 'expression', name: 'smug' }), 'UNKNOWN_EXPRESSION'],
  ['손 없는 캐릭터가 안기', only({ actor: 'gubby', do: 'hug', target: 'noob' }), 'NO_HANDS'],
  ['갖지 않은 물건 건네기', only({ actor: 'gubby', do: 'give', target: 'noob', prop: 'carrot' }), 'PROP_NOT_HELD'],
  ['먹은 뒤 다시 쓰기', only({ actor: 'noob', do: 'give', target: 'gubby', prop: 'carrot' }, { actor: 'gubby', do: 'eat', prop: 'carrot' }, { actor: 'gubby', do: 'eat', prop: 'carrot' }), 'PROP_GONE'],
  ['이동 영역 밖', only({ actor: 'noob', do: 'walk', to: [9, 0] }), 'OUT_OF_AREA'],
  ['길이 부족', edit((s) => { s.meta.duration = 3; }), 'DURATION_EXCEEDED'],
  ['없는 카메라', edit((s) => { s.camera = { shots: [{ t0: 0, t1: 5, preset: 'drone', subjects: ['noob'] }] }; }), 'BAD_PARAM'],
];
const rows = CASES.map(([name, spec, code]) => {
  const r = compile(spec, assets);
  const hit = r.errors.find((e) => e.code === code);
  return { name, expect: code, pass: !r.ok && !r.scene && Boolean(hit?.message && hit.fix && hit.path), got: r.errors.map((e) => `${e.code} ${e.path}`) };
});
const bad = parseBrief('뉴비가 하늘을 날아다님');
rows.push({ name: '모르는 기획 문장', expect: 'UNPARSED', pass: !bad.ok && !bad.spec && bad.errors[0]?.code === 'UNPARSED', got: bad.errors.map((e) => `${e.code} ${e.path}`) });
for (const v of ['video_a', 'video_b']) {
  const a = compile(read(v), assets), b = compile(read(v), assets);
  rows.push({ name: `${v} 정상·재현`, expect: 'ok', pass: a.ok && JSON.stringify(a.scene) === JSON.stringify(b.scene), got: a.errors.map((e) => e.code) });
}
for (const r of rows) console.log(r.pass ? 'PASS' : 'FAIL', r.name, r.got.join(' | '));
console.log(`${rows.filter((r) => r.pass).length}/${rows.length}`);
if (out) writeFileSync(out, JSON.stringify(rows, null, 1));
process.exit(rows.every((r) => r.pass) ? 0 : 1);
