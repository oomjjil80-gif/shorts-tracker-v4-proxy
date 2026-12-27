// TASK 28: actual user brief, no shortened story. This test isolates document parsing
// and does not claim to validate actor/prop placement or the final rendered video.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { parseStory } from '../lib/anim3d/auto/story.mjs';
import { checkStory } from '../lib/anim3d/auto/autodirect.mjs';
import { directProject } from '../lib/anim3d/project.mjs';
import { loadAssets } from '../lib/anim3d/engine/assets.mjs';
import { compilePlan } from '../lib/anim3d/engine/plan.mjs';
import { BUILTIN } from '../lib/anim3d/engine/builtin.mjs';

const brief = readFileSync(new URL('./fixtures/anim3d/blind-food-challenge.txt', import.meta.url), 'utf8');
const registry = {
  props: {
    dining_table: { name: '식탁', movable: false }, chair: { name: '의자', movable: true },
    apple: { name: '빨간 사과', eat: true, movable: true },
    donut: { name: '도넛', eat: true, movable: true },
    cup: { name: '컵', movable: true }, ...BUILTIN,
  },
  backgrounds: { kitchen: { name: '주방' } },
};

test('원문 번호 장면과 영상 길이, 연출 조건을 서로 구분한다', () => {
  const story = parseStory(brief, { registry });
  assert.equal(story.meta.title, 'NOOB vs BLACK - Blind Food Challenge');
  assert.deepEqual(story.meta.seconds, [28, 32]);
  assert.deepEqual(story.cutList.map(c => c.n), [1,2,3,4,5,6,7,8]);
  assert.equal(story.background, 'kitchen');
  assert.deepEqual(story.cast, ['noob','black']);
  assert.equal(story.memos.length, 8);
  assert.ok(story.memos.some(m => m.includes('대사, 더빙, 자막 없음')));
  assert.ok(!story.unread?.some(m => /세계관:|영상 길이:|제작 형식:|연출 조건|클로즈업/.test(m)));
  assert.ok(story.beats.every(b => b.cut >= 1 && b.cut <= 8));
});

test('원문의 핵심 사건: 올바른 사람이 행동하고 빈 병·찬 컵의 인과가 보존된다', () => {
  const story = parseStory(brief, { registry });
  const b = (cut, act, actor) => story.beats.find(x => x.cut === cut && x.act === act && x.who.includes(actor));
  assert.ok(!story.unread && !story.partial && !story.missing && !story.conflicts && !story.idle);
  assert.deepEqual(b(1,'sit','noob').who, ['noob','black']);
  assert.equal(b(2,'wear','noob').prop, 'blindfold');
  assert.deepEqual([b(2,'put','black').prop, ...b(2,'put','black').also], ['apple','donut']);
  assert.equal(b(3,'reach','noob').prop, 'donut');
  assert.deepEqual(b(3,'swap','black').who,['black']);
  assert.deepEqual([b(3,'swap','black').prop,b(3,'swap','black').other],['donut','apple']);
  assert.equal(b(3,'swap','black').sync,true);
  assert.equal(b(4,'eat','noob').prop,'apple');
  assert.equal(b(4,'eat','black').prop,'donut');
  assert.equal(b(5,'peek','noob').prop,'blindfold');
  assert.equal(b(5,'watch','noob').target,'black');
  assert.notEqual(b(6,'wear','black').prop,'blindfold');
  assert.deepEqual(b(6,'put','noob').empty,['cup_clear']);
  assert.deepEqual(b(7,'pour','noob').into,['cup_clear']);
  assert.equal(b(7,'pour','noob').prop,'bottle_drink');
  const failed=b(7,'drink','black');
  assert.equal(failed.prop,'bottle_drink');
  assert.equal(failed.try,true);
  assert.ok(story.beats.indexOf(b(7,'pour','noob')) < story.beats.indexOf(failed));
  assert.equal(b(7,'pick','noob').prop,'cup_clear');
  assert.equal(b(8,'doff','black').prop,b(6,'wear','black').prop);
  assert.ok(b(8,'surprise','black'));
  assert.equal(b(8,'drink','noob').prop,'cup_clear');
  assert.ok(b(8,'laugh','noob'));
  assert.equal(story.beats.length,24);
  const person = {joints:['torso','shoulder_L','knee_L','foot_L'].map(short=>({short}))};
  assert.deepEqual(checkStory(story,{registry,masters:{characters:{noob:person,black:person}}}), []);
});

const VERSION='1.8.0-rc2';
const assetRoot=process.env.ANIM3D_ASSETS_DIR ?? new URL('../poc/anim-engine/assets',import.meta.url).pathname;
test('실제 MASTER로 원문 8 CUT을 컴파일하고 상태 전이를 확인한다', {skip:!existsSync(assetRoot+'/masters-'+VERSION+'/masters.json')?'승인된 비공개 MASTER 자산 필요':false,timeout:170_000}, () => {
  const r=directProject({story:brief,masterVersion:VERSION});
  assert.ok(r.ok,JSON.stringify(r.errors));
  assert.equal(r.report.counts.cuts,8);
  assert.ok(r.report.seconds>=27.5 && r.report.seconds<=32.5);
  const assets=loadAssets({actors:[{master:'x@'+VERSION}]});
  const made=compilePlan({...r.plan,meta:{...r.plan.meta,fps:30}},assets);
  assert.ok(made.ok,JSON.stringify(made.errors));
  const event=(type,actor,prop)=>made.scene.events.find(e=>e.type===type && e.actor===actor && (!prop || e.prop===prop));
  for(const [type,actor,prop] of [
    ['sit','noob'],['sit','black'],['wear','noob','blindfold'],['reach','noob','donut'],['swap','black'],
    ['eaten','noob','apple'],['eaten','black','donut'],['peek','noob','blindfold'],
    ['wear','black'],['pour','noob','bottle_drink'],['drink_attempt','black','bottle_drink'],
    ['doff','black'],['drink','noob','cup_clear']
  ]) assert.ok(event(type,actor,prop),[type,actor,prop].join(' '));
  assert.ok(event('pour','noob','bottle_drink').t<event('drink_attempt','black','bottle_drink').t);
  const level=id=>made.scene.props.find(p=>p.id===id).track.filter(k=>k.level).map(k=>k.level.at(-1));
  assert.equal(level('bottle_drink').at(-1),0);
  assert.deepEqual(level('cup_clear').slice(-2),[0.9,0]);
});
