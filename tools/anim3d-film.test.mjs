// 자동 촬영 감독·분위기 조명·캐릭터 상태·CUT 조각 보관함(TASK 25). 비공개 자산이 필요한 검사는 자산이 없으면 건너뛴다.
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { CONDITIONS, conditionOff, conditionPose, conditionSet, readConditions } from '../lib/anim3d/engine/condition.mjs'
import { LIGHT_NAMES, LIGHTS, lightAt, lightFor, lightKey, mixRig } from '../lib/anim3d/engine/mood.mjs'
import { STATES } from '../lib/anim3d/engine/world.mjs'
import { storyboard } from '../lib/anim3d/engine/cinematography.mjs'
import { genreFromLabel, genreOf } from '../lib/anim3d/auto/genre.mjs'
import { openStore, splitAtCuts } from '../lib/anim3d/three/store.mjs'

const V = '1.8.0-rc2', DIR = fileURLToPath(new URL('../poc/anim-engine/assets', import.meta.url)), skip = existsSync(`${DIR}/masters-${V}/masters.json`) ? false : '비공개 자산 없음'
const people = (text, ...list) => list.map(([id, word, role]) => ({ id, at: text.indexOf(word), end: text.indexOf(word) + word.length, role }))
const read = (text, ...list) => readConditions(text, people(text, ...list)).map((m) => [m.who.join(), m.set.join(), m.off.join()])

test('conditions are eleven bundles of known state values; clean wipes what sticks to the body', () => {
  assert.equal(Object.keys(CONDITIONS).length, 11)
  for (const n of Object.keys(CONDITIONS)) for (const [k, v] of Object.entries(conditionSet(n))) assert.ok(STATES[k] && v >= 0 && v <= 1, `${n}.${k}`)
  assert.deepEqual(conditionSet(['wet', 'muddy']).wet, 0.9)
  assert.ok(Object.values(conditionSet('clean')).every((v) => v === 0) && Object.values(conditionOff(['muddy'])).every((v) => v === 0))
  assert.equal(conditionPose(null, 0, true), null)
  assert.equal(conditionPose({ tired: 1 }, 0, false).faces, undefined, '네발 캐릭터의 기본 얼굴은 바꾸지 않는다')
})

test('conditions are read from context, not from one word', () => {
  assert.deepEqual(read('지친 뉴비가 앉는다', ['noob', '뉴비가', 'who']), [['noob', 'tired', '']])
  assert.deepEqual(read('추위에 떠는 구비를 뉴비가 안아 준다', ['gubby', '구비를', 'object'], ['noob', '뉴비가', 'who']), [['gubby', 'cold', '']])
  assert.deepEqual(read('뉴비가 젖은 바닥에서 미끄러진다', ['noob', '뉴비가', 'who']), [])
  assert.deepEqual(read('아들이 다친 척 운다', ['son', '아들이', 'who']), [])
  assert.deepEqual(read('구비가 뉴비를 닦아 준다', ['gubby', '구비가', 'who'], ['noob', '뉴비를', 'object']), [['noob', '', 'wet,muddy,dirty']])
  assert.deepEqual(read('비가 온다'), [], '주인이 없으면 정하지 않는다')
})

test('ten light presets blend at cuts and leave scenes without film untouched', () => {
  assert.equal(LIGHT_NAMES.length, 10)
  const track = [{ t: 0, light: 'comedy' }, { t: 4, light: 'tension' }]
  assert.deepEqual(lightAt(track, 9), lightAt([{ t: 0, light: 'tension' }], 9))
  assert.notDeepEqual(lightAt(track, 4.2), lightAt(track, 9))
  assert.ok(LIGHT_NAMES.includes(lightFor({ act: 'cry', genre: 'touching', world: {}, outdoor: true })) && LIGHTS.horror)
  assert.equal(typeof mixRig, 'function')
  assert.equal(lightKey({ world: { acting: 'full' }, light: track }, 1, 30), '')
  assert.notEqual(lightKey({ world: { film: 'cinematic' }, light: track }, 1, 30), lightKey({ world: { film: 'cinematic' }, light: track }, 9, 270))
})

test('storyboards cover the whole cut and keep both sides of a contact', () => {
  const cut = { t0: 0, t1: 6, act: 'push', subjects: ['a', 'b'], props: [], first: false, last: false }
  const shots = storyboard(cut, { events: [{ type: 'push', from: 'a', to: 'b', t: 3 }], cast: ['a', 'b', 'c'] })
  assert.equal(shots[0].t0, 0); assert.equal(shots.at(-1).t1, 6)
  for (let i = 1; i < shots.length; i++) assert.equal(shots[i].t0, shots[i - 1].t1)
  const touch = shots.find((s) => s.type === 'contact')
  assert.ok(touch && touch.subjects.includes('a') && touch.subjects.includes('b') && touch.must.points.length)
})

test('genre comes from the label first, then from what happens', () => {
  assert.equal(genreFromLabel('따뜻한 감동'), 'touching')
  assert.equal(genreOf({ meta: { genre: 'scary' } }, []), 'scary')
  assert.equal(genreOf({}, [{ act: 'cry', who: 'gubby' }, { act: 'worry', who: 'noob', target: 'gubby' }, { act: 'pet', who: 'noob', target: 'gubby' }]), 'touching')
  assert.equal(genreOf({}, [{ act: 'steal', who: 'gubby', target: 'black_gubby' }, { act: 'chase', who: 'black_gubby', target: 'gubby' }]), 'action')
})

test('the cut store splits at cuts, drops stale engines first and never touches other files', () => {
  assert.deepEqual(splitAtCuts({ a: 0, b: 99 }, [{ id: 'x', from: 0, to: 44 }, { id: 'y', from: 45, to: 99 }], 30).map((s) => [s.s, s.e, s.cut]), [[0, 29, 'x'], [30, 44, 'x'], [45, 74, 'y'], [75, 99, 'y']])
  const dir = mkdtempSync(join(tmpdir(), 'store-'))
  try {
    const store = openStore(dir, { limitMb: 0.0025 }), file = (n) => store.path(String(n).padStart(16, '0'))
    for (const n of [1, 2, 3]) writeFileSync(file(n), Buffer.alloc(1000))
    writeFileSync(join(dir, 'final.mp4'), Buffer.alloc(5000))
    store.record([{ file: file(1), cut: 'x', frames: 30, base: 'new' }, { file: file(2), cut: 'y', frames: 30, base: 'old' }, { file: file(3), cut: 'z', frames: 30, base: 'new' }])
    const r = store.prune({ base: 'new', keep: [file(3)] })
    assert.deepEqual([r.removed, existsSync(file(1)), existsSync(file(2)), existsSync(file(3))], [1, true, false, true])
    assert.ok(readdirSync(dir).includes('final.mp4'))
    utimesSync(file(1), 0, 0)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})

test('auto-direction carries conditions through the plan and does not end every story with a jump', { skip }, async () => {
  process.env.ANIM3D_ASSETS_DIR = DIR
  const { directProject } = await import('../lib/anim3d/project.mjs')
  const r = directProject({ story: '제목: 온기\n길이: 14~25초\n장소: 공원\n등장인물: NOOB, GUBBY\n스토리:\n지친 뉴비가 걸어간다.\n구비가 뉴비에게 다가간다.\n뉴비가 구비를 쓰다듬는다.', masterVersion: V })
  assert.ok(r.ok, JSON.stringify(r.errors))
  assert.deepEqual(r.plan.cast.find((c) => c.id === 'noob').condition, ['tired'])
  assert.equal(r.plan.cast.find((c) => c.id === 'gubby').condition, undefined, '적히지 않은 캐릭터는 깨끗하다')
  assert.equal(r.plan.world.film, 'cinematic')
  assert.ok(r.plan.scenes.every((s) => LIGHT_NAMES.includes(s.light)))
  assert.ok(!r.plan.scenes.at(-1).steps.some((s) => /jump|bounce|dance/.test(s.action ?? '')))
})

test('기획안의 캐릭터 상태 이름표를 읽는다', async () => {
  const { parseStory } = await import('../lib/anim3d/auto/story.mjs')
  const s = parseStory('장소: 거실\n캐릭터 상태: 아빠 지침, 아들 배고픔·눈물\n스토리: 아빠가 들어온다.', { registry: { props: {}, backgrounds: { living_room: { name: '거실' } } } })
  assert.deepEqual(s.states.map((x) => [x.who[0], x.set[0]]), [['dad', 'tired'], ['son', 'hungry'], ['son', 'tearful']])
  assert.equal(s.unread, undefined)
})

test('울 때는 눈물만, 눈 아래에서 턱까지 흐른다', async () => {
  const { faceDrops } = await import('../lib/anim3d/engine/effects.mjs')
  const an = { headHalf: 0.28, chin: 0.02, tear: [{ x: 0.05, y: 0.16, z: 0.17 }, { x: -0.05, y: 0.16, z: 0.17 }], damp: [{ x: 0.18, y: 0.35, z: 0.2 }] }, at = (x, y, z) => [x, y, z]
  for (let T = 0; T < 3; T += 0.1) {
    const cry = faceDrops({ cry: 1, sweat: 1 }, T, at, an)
    assert.ok(cry.every((d) => d.kind === 'tear' && d.p[1] <= 0.16 && d.p[1] >= 0.02 && Math.abs(d.p[0]) < 0.07))
    assert.ok(faceDrops({ sweat: 1 }, T, at, an).every((d) => d.kind === 'bead' && d.p[1] > 0.25))
  }
})
