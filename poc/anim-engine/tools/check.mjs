// 빠른 회귀 검사(렌더 없음): 결정성, 필수 동작 구현, 부분 수정의 영향 범위.  node tools/check.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ACTIONS, bake } from '../engine/motion.mjs';

const read = (p) => JSON.parse(readFileSync(new URL('../' + p, import.meta.url)));
const masters = read('assets/masters.json');
const required = {
  'GA-CHAR-NOOB': ['idle', 'walk', 'run', 'wave', 'fall', 'getup'],
  'GA-CHAR-GUBBY': ['idle', 'walk', 'run', 'turn', 'follow', 'jump', 'tilt', 'ears', 'surprise', 'joy'],
};
const actions = read('scenes/actions.json');
for (const [id, list] of Object.entries(required)) {
  const used = new Set(actions.actors.find((a) => a.master.startsWith(id)).clips.map((c) => c.action));
  for (const name of list) {
    assert.ok(ACTIONS[id][name], `${id} ${name} 미구현`);
    assert.ok(used.has(name), `${id} ${name} 점검 장면에 없음`);
  }
}

const spans = (xs) => xs.reduce((out, x) => {
  if (out.length && out.at(-1)[1] + 1 === x) out.at(-1)[1] = x;
  else out.push([x, x]);
  return out;
}, []);
const compare = read('scenes/compare.json');
const a = bake(compare, masters).map((f) => JSON.stringify(f));
assert.deepEqual(a, bake(compare, masters).map((f) => JSON.stringify(f)), '같은 입력의 결과가 다름');
const b = bake(read('scenes/compare_edit.json'), masters).map((f) => JSON.stringify(f));
const changed = a.map((_, i) => i).filter((i) => a[i] !== b[i]);
assert.ok(changed.length > 0 && changed[0] >= 4 * 24, '수정 구간 앞 프레임이 바뀜');
// 보이는 소품은 한 프레임에 0.35 m 넘게 움직이지 않아야 한다(순간이동 검사)
const story = bake(read('scenes/story.json'), masters);
let maxPropStep = 0;
for (let i = 1; i < story.length; i++) for (const [id, p] of Object.entries(story[i].props)) {
  const q = story[i - 1].props[id];
  if (p.visible && q.visible) maxPropStep = Math.max(maxPropStep, Math.hypot(...p.p.map((v, k) => v - q.p[k])));
}
assert.ok(maxPropStep < 0.35, `소품 순간이동 ${maxPropStep.toFixed(2)} m`);
console.log(JSON.stringify({ ok: true, editedSeconds: [4, 6], changedFrames: changed.length, totalFrames: a.length, maxPropStepM: +maxPropStep.toFixed(3),
  changedRanges: spans(changed).map(([s, e]) => ({ frames: [s, e], seconds: [+(s / 24).toFixed(2), +((e + 1) / 24).toFixed(2)] })) }));
