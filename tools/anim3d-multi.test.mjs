// 한 CUT 에 여러 행동, 30초 이상, 안대·자리 바꾸기·따르기: 읽기 규칙은 어디서나, 연출 계산은 자산이 있는 곳에서만 확인한다.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { parseStory } from '../lib/anim3d/auto/story.mjs'
import { actionLimit, checkStory } from '../lib/anim3d/auto/autodirect.mjs'
import { directProject } from '../lib/anim3d/project.mjs'
import { loadAssets } from '../lib/anim3d/engine/assets.mjs'
import { compilePlan } from '../lib/anim3d/engine/plan.mjs'
import { BUILTIN, builtinFile } from '../lib/anim3d/engine/builtin.mjs'

const V = '1.8.0-rc2', DIR = fileURLToPath(new URL('../poc/anim-engine/assets', import.meta.url)), skip = existsSync(`${DIR}/masters-${V}/masters.json`) ? false : '비공개 자산 없음'
const registry = { props: { hamburger: { name: '햄버거', movable: true }, carrot: { name: '당근', movable: true }, cup: { name: '컵', movable: true }, ball: { name: '공', movable: true }, ...BUILTIN }, backgrounds: { restaurant: { name: '식당' }, park: { name: '공원' } } }
const acts = (s) => s.beats.map((b) => `${b.cut ?? '-'} ${b.who.join('+')} ${b.act}${b.prop ? ` ${b.prop}` : ''}${b.other ? `/${b.other}` : ''}${b.sync ? ' sync' : ''}`)
const HEAD = '제목: 안대 맛 대결\n길이: 30초\n장소: 식당\n등장인물: 뉴비, 블랙\n'
const LINES = ['뉴비가 안대를 쓴다. 블랙이 뉴비를 바라본다.', '블랙이 햄버거와 당근의 위치를 몰래 바꾼다.', '뉴비가 당근을 먹고 깜짝 놀란다.', '뉴비가 안대를 벗고 블랙을 노려본다.', '블랙이 웃으면서 병을 들고 컵에 음료를 따른다.', '뉴비가 음료를 마신다. 동시에 블랙이 햄버거를 먹는다.', '빈 병과 빈 컵을 보고 뉴비가 당황한다.', '뉴비와 블랙이 함께 웃는다.']
const WANT = ['1 noob wear blindfold', '1 black watch', '2 black swap hamburger/carrot', '3 noob eat carrot', '3 noob surprise', '4 noob doff blindfold', '4 noob covet', '5 black laugh', '5 black pour bottle_drink sync', '6 noob drink cup_clear', '6 black eat hamburger sync', '7 noob behold bottle_drink', '7 noob surprise', '8 noob+black laugh']

test('CUT 과 행동을 따로 센다: CUT 표기가 달라도 8 CUT·14 행동으로 읽는다', () => {
  const forms = [
    (l, i) => `CUT ${i + 1} (${i * 3}~${i * 3 + 3}초)\n${l}`, (l, i) => `${i + 1}컷: ${l}`, (l, i) => `[CUT ${i + 1}] ${l}`, (l, i) => `### CUT ${i + 1} — 제목 (${i * 3}~${i * 3 + 3}초)\n- 행동: ${l}\n- 카메라: 클로즈업으로 웃는 얼굴을 잡는다\n- 효과음: 띵`,
    (l, i) => `| CUT ${i + 1} | ${i * 3}~${i * 3 + 3}초 | ${l} |`, (l, i) => `장면 ${i + 1}. ${l}`,
  ]
  for (const [k, f] of forms.entries()) {
    const s = parseStory(HEAD + LINES.map(f).join('\n'), { registry })
    assert.deepEqual(acts(s), WANT, `표기 ${k + 1}`); assert.equal(s.cutList.length, 8); assert.deepEqual(s.meta.seconds, [28, 32]); assert.ok(!s.unread && !s.missing && !s.partial && !s.idle && !s.conflicts, JSON.stringify([k, s.unread, s.missing, s.partial, s.idle]))
  }
  const free = parseStory(HEAD + '스토리:\n' + LINES.join('\n'), { registry }) // CUT 표기가 없어도 12개를 넘으면 줄 단위로 묶는다
  assert.equal(free.beats.length, 14); assert.ok(free.cutList.length >= 8 && free.cutList.length <= 10)
})

test('짧은 이야기는 예전과 같은 구조로 읽는다', () => {
  const s = parseStory('공원에서 뉴비가 공을 들고 웃는다. 블랙이 공을 빼앗는다. 뉴비가 화를 낸다.', { registry })
  assert.equal(s.cutList, undefined); assert.ok(s.beats.every((b) => b.cut === undefined && b.sync === undefined)); assert.deepEqual(s.meta.seconds, [15, 25])
})

test('없는 것을 다른 것으로 바꾸거나 조용히 빼지 않는다', () => {
  const s = parseStory(HEAD + 'CUT 1: 뉴비가 로켓을 조립하고 웃는다.\nCUT 2: 뉴비가 사과를 먹는다.\nCUT 3: 하늘이 파랗다.', { registry })
  assert.ok(s.partial.some((x) => x.part.includes('조립'))); assert.ok(s.missing.some((m) => m.word === '로켓')); assert.ok(!s.beats.find((b) => b.act === 'eat')?.prop, '사과를 다른 음식으로 바꾸지 않는다'); assert.deepEqual(s.idle, [3])
})

test('행동 한도는 길이에 맞춰 늘고, 안내는 CUT 과 행동을 나눠 말한다', () => {
  assert.equal(actionLimit(20), 16); assert.equal(actionLimit(32), 25); assert.equal(actionLimit(60), 30); assert.equal(actionLimit(10), 12)
  const masters = { characters: { noob: { joints: [] }, black: { joints: [] } } }, beats = Array.from({ length: 26 }, (_, i) => ({ act: 'laugh', who: ['noob'], cut: 1 + (i % 8) }))
  const story = { schema: 'globloani.story/1', meta: { seconds: [28, 32] }, cast: ['noob'], beats, cutList: Array.from({ length: 8 }, (_, i) => ({ n: i + 1 })) }, errors = checkStory(story, { registry, masters })
  assert.equal(errors.length, 1); assert.match(errors[0].message, /CUT 8개, 행동 26개/)
  assert.equal(checkStory({ ...story, beats: beats.slice(0, 14) }, { registry, masters }).length, 0)
})

test('코드로 만드는 소품은 올바른 GLB 다', () => {
  for (const [id, p] of Object.entries(BUILTIN)) { const b = builtinFile(p.glb); assert.equal(Buffer.from(b).toString('latin1', 0, 4), 'glTF', id); assert.equal(Buffer.from(b).readUInt32LE(8), b.length, id) }
  assert.equal(builtinFile('env/props/ball.glb'), null)
})

test('30초·8 CUT·14 행동 기획안이 줄이지 않고 연출된다: 순서, 동시 행동, 병과 컵의 양', { skip, timeout: 170_000 }, () => {
  process.env.ANIM3D_ASSETS_DIR ??= DIR
  const r = directProject({ story: HEAD + LINES.map((l, i) => `CUT ${i + 1}: ${l}`).join('\n'), masterVersion: V })
  assert.ok(r.ok, JSON.stringify(r.errors)); assert.deepEqual(r.report.counts, { cuts: 8, actions: 14 }); assert.ok(r.report.seconds >= 27.5 && r.report.seconds <= 32.5, String(r.report.seconds))
  const assets = loadAssets({ actors: [{ master: `x@${V}` }] }), made = compilePlan({ ...r.plan, meta: { ...r.plan.meta, fps: 30 } }, assets); assert.ok(made.ok, JSON.stringify(made.errors)); assert.equal(made.cuts.length, 8)
  const seen = made.scene.events.map((e) => e.type), at = (type, actor) => made.scene.events.find((e) => e.type === type && (!actor || e.actor === actor)), cut = (n) => [made.cuts[n - 1].from / 30, (made.cuts[n - 1].to + 1) / 30], inside = (e, n) => e.t >= cut(n)[0] - 0.05 && e.t < cut(n)[1] + 0.05
  for (const type of ['wear', 'swap', 'doff', 'pour', 'drink', 'eaten']) assert.ok(seen.includes(type), type)
  assert.ok(inside(at('wear'), 1) && inside(at('swap', 'black'), 2) && inside(at('doff', 'noob'), 4) && inside(at('pour', 'black'), 5) && inside(at('drink', 'noob'), 6) && inside(at('eaten', 'black'), 6), '행동이 저마다의 CUT 안에서 일어난다')
  assert.ok(Math.abs(at('drink', 'noob').t - at('bite', 'black').t) < 1.2 || made.scene.events.some((e) => e.type === 'bite' && e.actor === 'black' && Math.abs(e.t - at('drink', 'noob').t) < 1.2), '마시기와 먹기가 겹친다')
  const levels = (id) => made.scene.props.find((p) => p.id === id).track.filter((k) => k.level).map((k) => k.level.at(-1))
  assert.equal(levels('bottle_drink').at(-1), 0); assert.deepEqual(levels('cup_clear').slice(-2), [0.9, 0])
  const lost = directProject({ story: HEAD + 'CUT 1: 뉴비가 로켓을 조립하고 웃는다.', masterVersion: V }); assert.equal(lost.ok, false); assert.ok(lost.errors.every((e) => e.skippable && e.code === 'UNSUPPORTED'))
  assert.ok(directProject({ story: HEAD + 'CUT 1: 뉴비가 로켓을 조립하고 웃는다.', masterVersion: V, allowSkip: true }).ok)
  const quad = directProject({ story: '장소: 식당\n등장인물: 뉴비, 구비\n구비가 안대를 쓴다. 뉴비가 웃는다.', masterVersion: V }); assert.equal(quad.ok, false); assert.match(quad.errors[0].message, /손이 없어/)
})
