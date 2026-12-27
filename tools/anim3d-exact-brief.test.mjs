// TASK 28: actual user brief, no shortened story. This test isolates document parsing
// and does not claim to validate actor/prop placement or the final rendered video.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { parseStory } from '../lib/anim3d/auto/story.mjs';
import { BUILTIN } from '../lib/anim3d/engine/builtin.mjs';

const brief = readFileSync(new URL('./fixtures/anim3d/blind-food-challenge.txt', import.meta.url), 'utf8');
const registry = {
  props: {
    dining_table: { name: '테이블' }, chair: { name: '의자' },
    apple: { name: '사과', eat: true, movable: true },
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
