// AI 자동 연출 감독: 이야기 → 이야기 구조 → 연출 계획 → 제작 전 검사. 캐릭터 자산은 비공개라 계산은 자산이 있는 곳에서만, 읽기 규칙은 어디서나 확인한다.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { parseStory, STORY_SCHEMA } from '../lib/anim3d/auto/story.mjs'
import { checkStory, directStory, searchMotions } from '../lib/anim3d/auto/autodirect.mjs'
import { inspect } from '../lib/anim3d/auto/precheck.mjs'
import { buildProject, directorGuide } from '../lib/anim3d/project.mjs'
import { loadAssets } from '../lib/anim3d/engine/assets.mjs'
import { compilePlan } from '../lib/anim3d/engine/plan.mjs'
import { motionGrade } from '../lib/anim3d/engine/director.mjs'
import { createEvaluator } from '../lib/anim3d/engine/stage.mjs'
import { ANIM3D_GUIDE_MAX } from '../lib/story/sceneDirection.ts'

const V = '1.7.0-rc1', DIR = fileURLToPath(new URL('../poc/anim-engine/assets', import.meta.url)), skip = existsSync(`${DIR}/masters-${V}/masters.json`) ? false : '비공개 자산 없음'
const registry = { props: { ball: { name: '공' }, cake: { name: '케이크' }, icecream: { name: '아이스크림' } }, backgrounds: { park: { name: '공원' }, living_room: { name: '거실' }, street: { name: '골목' } } }
const acts = (s) => s.beats.map((b) => [b.act, b.who.join('+'), b.target ?? '', b.prop ?? '', b.try ? 'try' : ''].join(' ').trim().replace(/ +/g, ' '))

test('a story is read into who does what to whom; nothing unknown is replaced by something that exists', () => {
  const a = parseStory('제목: 공놀이\n길이: 15~20초\n장소: 공원\n등장인물: NOOB, GUBBY, BLACK\n스토리:\n구비가 공원에서 공을 가지고 놀고 있다.\n블랙이 공을 빼앗으려 한다.\n뉴비가 구비를 도와준다.\n블랙은 균형을 잃고 넘어지고, 뉴비와 구비는 기뻐한다.', { registry })
  assert.equal(a.schema, STORY_SCHEMA); assert.equal(a.background, 'park'); assert.deepEqual(a.meta.seconds, [15, 20])
  assert.deepEqual(acts(a), ['play gubby ball', 'steal black gubby ball try', 'help noob gubby', 'stumble black', 'fall black', 'celebrate noob+gubby'])
  const b = parseStory('눈 오는 밤, 거실에서 아들이 케이크를 먹는다. 아빠가 케이크를 빼앗아 도망간다. 아들이 운다.', { registry })
  assert.deepEqual(acts(b), ['eat son cake', 'steal dad son cake', 'flee dad', 'cry son'])
  assert.equal(b.background, 'living_room'); assert.equal(b.world.time, 'night'); assert.equal(b.world.weather, 'snow')
  const c = parseStory('공원에서 갈색 구비가 우주선을 던진다.', { registry })
  assert.ok(c.missing.some((m) => m.word === '갈색 구비') && c.missing.some((m) => m.word === '우주선'), JSON.stringify(c.missing))
  // 다르게 부르는 말은 그 소품이 목록에 있을 때만 읽는다. 바나나는 밟으면 껍질, 먹으면 바나나
  assert.ok(!parseStory('공원에서 아들이 사과를 먹는다.', { registry }).beats.some((b) => b.prop))
  const more = { ...registry, props: { ...registry.props, apple: { name: '빨간 사과' }, banana: { name: '통바나나' }, banana_peel: { name: '바나나 껍질' } } }
  assert.deepEqual(acts(parseStory('공원에서 아들이 사과를 먹는다. 아빠가 바나나를 먹는다. 아빠가 사과한다.', { registry: more })), ['eat son apple', 'eat dad banana', 'apologize dad'])
})

test('acting words are read, and the acting stage is on for new stories only', () => {
  const a = parseStory('공원에서 구비가 뉴비에게 공을 물어 온다. 뉴비가 구비를 쓰다듬는다. 구비가 뉴비에게 애교를 부린다. 뉴비가 구비를 가리킨다. 뉴비가 박수를 친다.', { registry })
  assert.deepEqual(acts(a), ['fetch gubby noob ball', 'pet noob gubby', 'nuzzle gubby noob', 'point noob gubby', 'clap noob'])
  assert.deepEqual(acts(parseStory('거실에서 아빠가 엄마와 악수한다. 아빠가 전화를 받는다. 엄마가 아빠와 이야기를 나눈다. 아들이 기절한다.', { registry })), ['handshake dad mom', 'phone dad', 'talk mom dad', 'fall son'])
  const story = parseStory('공원에서 뉴비가 구비를 쓰다듬는다.', { registry })
  assert.equal(story.world.acting, undefined, '이야기 구조에는 적지 않고 연출을 만들 때 정한다')
})

test('motions are found by meaning, graded, and FAIL never comes back; a wrong story is explained', { skip }, () => {
  process.env.ANIM3D_ASSETS_DIR ??= DIR
  const assets = loadAssets({ actors: [{ master: `x@${V}` }] }), found = searchMotions('바이올린을 켠다', assets, 'mom')
  assert.equal(found[0].id, 'm_violin'); assert.equal(found[0].grade, 'PASS')
  const worse = structuredClone(assets.registry); worse.motions.quality = JSON.parse(JSON.stringify(worse.motions.quality).replaceAll('"PASS"', '"FAIL"'))
  if (motionGrade(worse, assets.masters.characters.mom, 'mom', 'm_violin') === 'FAIL') assert.ok(!searchMotions('바이올린을 켠다', { ...assets, registry: worse }, 'mom').some((m) => m.id === 'm_violin'))
  const errors = checkStory({ schema: STORY_SCHEMA, cast: ['noob', 'dragon'], background: 'moon', beats: [{ act: 'fly', who: ['noob'] }, { act: 'eat', who: ['noob'], prop: 'laser' }] }, assets)
  for (const word of ['dragon', 'moon', 'fly', 'laser']) assert.ok(errors.some((e) => e.message.includes(word)), word)
  assert.ok(directorGuide(V).prompt.length < ANIM3D_GUIDE_MAX, '기존 AI 연출 감독 호출에 들어가는 길이')
})

test('different stories become plans made only of existing assets, with cues, checks and an honest grade list', { skip }, () => {
  process.env.ANIM3D_ASSETS_DIR ??= DIR
  const assets = loadAssets({ actors: [{ master: `x@${V}` }] })
  const made = buildProject({ story: '교실에서 로봇이 청소를 한다. 엄마가 바이올린을 켠다. 로봇이 신나게 춤을 춘다. 엄마는 깜짝 놀란다. 둘은 함께 웃는다.', masterVersion: V, precheck: true })
  assert.ok(made.ok, JSON.stringify(made.errors))
  const { plan, summary } = made
  assert.equal(plan.background, 'classroom'); assert.deepEqual(plan.cast.map((c) => c.character).sort(), ['cleaning_robot', 'mom'])
  for (const s of plan.scenes) for (const step of s.steps.filter((x) => x.do === 'action' && assets.registry.motions.clips[x.action])) for (const id of [step.actor].flat()) assert.notEqual(motionGrade(assets.registry, assets.masters.characters[id], id, step.action), 'FAIL')
  assert.equal(summary.cuts.length, plan.scenes.length); assert.ok(summary.duration >= 14 && summary.duration <= 26, String(summary.duration))
  assert.equal(summary.bgm[0].cue, 'start'); assert.ok(summary.cuts.some((c) => c.sfx.length)); assert.ok(summary.check.motions.UNVERIFIED.length, '등급이 없는 기본 동작은 검증된 것으로 적지 않는다')
  assert.ok(summary.studio && summary.world)
  // 저장한 계획만으로 같은 승인 해시가 나온다(이야기를 다시 풀지 않는다)
  assert.equal(buildProject({ plan, masterVersion: V }).summary.approvalHash, summary.approvalHash)
  // 두 캐릭터를 겹쳐 세우면 그 CUT 만 지적한다
  const bad = { schema: 'globloani.plan/1', meta: { id: 'x', title: 'x' }, background: 'park', world: {}, cast: [{ id: 'noob', character: 'noob', pos: [0, 1.4] }, { id: 'dad', character: 'dad', pos: [0.45, 1.4] }], props: [], scenes: [{ id: 'one', steps: [{ actor: 'noob', do: 'wait', duration: 1.5 }] }] }
  const c = compilePlan(bad, assets, { draft: true })
  if (c.ok) assert.ok(inspect(c, bad, assets, { step: 6, draft: true }).cuts[0].issues.some((i) => i.code === 'PENETRATION' && i.level === 'fix'))
  else assert.equal(c.errors[0].path.startsWith('cast'), true)
})

test('feelings and consequences are read as their own acts', () => {
  assert.deepEqual(acts(parseStory('공원에서 구비가 겁을 먹는다. 뉴비가 구비를 걱정한다. 뉴비가 생각한다. 구비가 감동한다. 블랙이 부끄러워한다. 구비가 블랙을 외면한다. 블랙이 뉴비를 밀어 넘어뜨린다.', { registry })),
    ['afraid gubby', 'worry noob gubby', 'think noob', 'moved gubby', 'bashful black', 'ignore gubby black', 'topple black noob'])
})

const skip2 = existsSync(`${DIR}/masters-1.8.0-rc2/masters.json`) ? false : '비공개 자산 없음'
test('the acting director links cause to effect and gives the same plan every time', { skip: skip2 }, () => {
  process.env.ANIM3D_ASSETS_DIR ??= DIR
  const story = '제목: 헛손질\n길이: 8~25초\n장소: 공원\n등장인물: BLACK, NOOB\n스토리:\n블랙이 뉴비를 밀치려고 달려간다.\n블랙이 넘어진다.\n뉴비가 블랙을 도와준다.\n블랙이 부끄러워한다.'
  const [a, b] = [1, 2].map(() => buildProject({ story, masterVersion: '1.8.0-rc2' }))
  assert.ok(a.ok, JSON.stringify(a.errors)); assert.deepEqual(a.plan, b.plan)
  const steps = a.plan.scenes.flatMap((s) => s.steps), at = (f) => steps.findIndex(f)
  assert.ok(at((s) => s.do === 'lunge') >= 0 && at((s) => s.do === 'lunge') < at((s) => s.action === 'm_fall_face'), '덤비다가 → 넘어진다')
  assert.ok(steps.some((s) => (s.do === 'stand' && s.actor === 'black') || (s.do === 'helpup' && s.target === 'black')), '도움을 받으면 일어난다')
  // 달려들던 쪽으로 고꾸라진다: 누운 몸의 머리가 엉덩이보다 달려간 쪽에 있다
  const { masters, registry } = loadAssets(a.scene), clips = a.scene.actors.find((x) => x.id === 'black').clips, run = clips.find((k) => k.action === 'run'), fall = clips.find((k) => k.action === 'm_fall_face')
  const ev = createEvaluator(a.scene, masters, registry), pose = (t, j) => { const e = ev.actor('black', Math.round(t * a.scene.meta.fps)).world[`${ev.chars.black.master.prefix}_j_${j}`].elements; return [e[12], e[14]] }
  const from = pose(run.t0, 'torso'), dir = [run.to[0] - from[0], run.to[1] - from[1]], land = fall.t0 + 1.6, head = pose(land, 'head'), hip = pose(land, 'body')
  assert.ok((head[0] - hip[0]) * dir[0] + (head[1] - hip[1]) * dir[1] > 0, '관성과 같은 쪽으로 넘어진다')
})

test('kick, tug and a shove that knocks someone down leave marks the actors react to', { skip: skip2 }, () => {
  process.env.ANIM3D_ASSETS_DIR ??= DIR
  const assets = loadAssets({ actors: [{ master: 'x@1.8.0-rc2' }] }), c = (id, x, z, yaw) => ({ id, character: id, pos: [x, z], yaw })
  const run = (cast, props, steps) => compilePlan({ schema: 'globloani.plan/1', meta: { id: 't', title: 't' }, background: 'park', world: { acting: 'full' }, cast, props, scenes: [{ id: 'a_1', beat: 'action', note: 't', steps }] }, assets, { draft: true })
  const kick = run([c('son', -1.7, 1, 70), c('dad', 1.4, 0.9, -60)], [{ id: 'ball', asset: 'ball', pos: [-0.6, 0, 1] }], [{ actor: 'son', do: 'kick', prop: 'ball', to: [1.4, 0.9] }])
  assert.ok(kick.ok, JSON.stringify(kick.errors)); assert.ok(kick.scene.props[0].track.some((e) => e.physics?.bodies), '찬 공은 몸에도 부딪힌다')
  const tug = run([c('gubby', -0.8, 1, 70), c('black_gubby', 0.7, 1, -70)], [{ id: 'ball', asset: 'ball', heldBy: { actor: 'gubby' } }], [{ actor: 'black_gubby', do: 'tug', target: 'gubby', prop: 'ball', win: 'black_gubby' }])
  assert.ok(tug.ok, JSON.stringify(tug.errors)); assert.equal(tug.scene.props[0].track.findLast((e) => e.attach)?.attach.actor, 'black_gubby')
  const shove = run([c('black', -1.1, 0.9, 70), c('noob', 0.3, 0.9, -70)], [], [{ actor: 'black', do: 'push', target: 'noob', fall: true }, { actor: 'noob', do: 'stand' }])
  assert.ok(shove.ok, JSON.stringify(shove.errors)); assert.deepEqual(shove.scene.actors.find((a) => a.id === 'noob').clips.map((k) => k.action).filter((k) => /^(fall|getup)$/.test(k)), ['fall', 'getup'])
})

test('a story that opens with someone holding a thing starts with it in the hand', { skip: skip2 }, () => {
  const heldBy = (line) => { const r = buildProject({ story: `등장인물: 뉴비, 구비\n장소: 공원\n스토리:\n${line} 구비가 공을 본다.`, masterVersion: '1.8.0-rc2' }); assert.ok(r.ok, JSON.stringify(r.errors)); return r.plan.props.find((p) => p.asset === 'ball').heldBy?.actor }
  assert.equal(heldBy('뉴비가 공을 들고 기뻐한다.'), 'noob')
  assert.notEqual(heldBy('뉴비가 공을 보고 기뻐한다.'), 'noob')
})

test('a universe can be opened alone: the screen list, the guide and every build are limited to it', { skip: skip2 }, async () => {
  const { buildProject, directorGuide, listUniverses } = await import('../lib/anim3d/project.mjs'), masterVersion = '1.8.0-rc2'
  const all = listUniverses({ masterVersion }); assert.ok(all[0].id === 'globloani' && all[0].characters.some((c) => c.name === '뉴비') && all.every((u) => u.name && u.characters.length))
  const other = all.find((u) => u.id === 'starwood') ?? all[1]; if (!other) return
  assert.deepEqual(listUniverses({ masterVersion, allowed: [other.id] }).map((u) => u.id), [other.id])
  const mixed = all.find((u) => u.id !== 'globloani' && u.characters.some((c) => c.id === 'noob')); if (mixed) assert.deepEqual(listUniverses({ masterVersion, allowed: [mixed.id] }), []) // GlobloAni 캐릭터를 빌려 쓰는 세계관으로 차단을 피해 갈 수 없다
  const guide = directorGuide(masterVersion, other.id, [other.id]); for (const w of ['noob', 'gubby', '구비', '뉴비']) assert.ok(!(guide.prompt + guide.planPrompt).includes(w), `다른 세계관의 지시문에 ${w} 가 남았다`)
  assert.equal(directorGuide(masterVersion, null, [other.id]).errors[0].code, 'UNIVERSE_NOT_ALLOWED')
  assert.equal(buildProject({ story: '뉴비가 달린다.', masterVersion, allowed: [other.id] }).errors[0].code, 'UNIVERSE_NOT_ALLOWED')
  assert.equal(buildProject({ plan: { schema: 'globloani.plan/1', background: 'park', cast: [{ id: 'noob', character: 'noob', pos: [0, 0] }], scenes: [{ steps: [] }] }, masterVersion, allowed: [other.id] }).errors[0].code, 'UNIVERSE_NOT_ALLOWED')
})
