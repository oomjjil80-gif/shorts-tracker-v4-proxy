// 배경 상태(시간·날씨)·이동 영역·상호작용·상태값·슬로모션. 계산 규칙은 어디서나, 장면은 비공개 자산이 있는 곳에서만 확인한다.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { Quaternion, Vector3 } from 'three'
import { backgroundOf, blendFrames, floorBlocks, isOpen, isStudio, lighting, nearestOpen, outputSeconds, route, SEASONS, solidBoxes, stateAt, STATES, timeMap, TIMES, WEATHERS } from '../lib/anim3d/engine/world.mjs'
import { drips, EFFECTS } from '../lib/anim3d/engine/effects.mjs'
import { WORLD_VERBS } from '../lib/anim3d/engine/interact.mjs'
import { compile, VERB_PARAMS, VERBS } from '../lib/anim3d/engine/director.mjs'
import { createEvaluator } from '../lib/anim3d/engine/stage.mjs'
import { loadAssets } from '../lib/anim3d/engine/assets.mjs'
import { buildProject, engineVersion } from '../lib/anim3d/project.mjs'
import { balance, loadStudio, studioLight, thingSurface } from '../lib/anim3d/three/studio.js'
import { rigOf } from '../lib/anim3d/three/cinema.js'

const ASSETS = fileURLToPath(new URL('../poc/anim-engine/assets', import.meta.url)), V = '1.5.0-rc1'
const has = existsSync(`${ASSETS}/masters-${V}/masters.json`) && Boolean(JSON.parse(readFileSync(`${ASSETS}/env/registry.json`, 'utf8')).props.hamburger)
const plan = (name) => JSON.parse(readFileSync(fileURLToPath(new URL(`../poc/anim-engine/scenes/world/${name}.plan.json`, import.meta.url)), 'utf8'))

test('slow motion and freeze map output time to scene time and back', () => {
  const map = timeMap([{ t0: 1, t1: 2, rate: 0.5 }, { t: 3, hold: 0.5 }], 4)
  assert.equal(map.seconds, 5.5)
  assert.equal(map.source(2), 1.5)
  assert.equal(map.output(3.5), 5)
  assert.equal(map.source(4.2), 3) // 멈춘 동안
  assert.equal(outputSeconds({ meta: { duration: 4 } }), 4)
  assert.throws(() => timeMap([{ t0: 1, t1: 2, rate: 0.5 }, { t0: 1.5, t1: 3, rate: 0.5 }], 4))
})

test('states blend to their value and never change anything when absent', () => {
  assert.equal(stateAt([], 1), null)
  assert.equal(stateAt([{ t: 2, set: { wet: 1 } }], 1), null)
  const track = [{ t: 0, set: { dirt: 0.4 }, blend: 0 }, { t: 1, set: { dirt: 1 }, blend: 1 }]
  assert.equal(stateAt(track, 0.5).dirt, 0.4)
  assert.ok(Math.abs(stateAt(track, 1.5).dirt - 0.7) < 1e-9)
  assert.equal(stateAt(track, 3).dirt, 1)
  assert.ok(Object.keys(STATES).length >= 11)
})

test('tears run from both eyes, not from the middle of the face', () => {
  const an = { headHalf: 0.26, mouth: { x: 0, y: 0.14, z: 0.24 }, eyes: { x: 1e-9, y: 0.3, z: 0.24 } }
  const xs = drips({ tears: 1 }, 1.3, (x, y, z) => [x, y, z], an, false).filter((d) => d.kind === 'tear').map((d) => d.p[0])
  assert.ok(xs.some((x) => x > 0.05) && xs.some((x) => x < -0.05) && xs.every((x) => Math.abs(x) > 0.05))
})

test('furniture blocks the floor, open spots are found and routes go around', () => {
  const registry = { props: { table: { collision: [[[-0.5, 0, -0.5], [0.5, 0.8, 0.5]]] } } }
  const blocks = floorBlocks(solidBoxes([{ id: 't', asset: 'table', pos: [0, 0, 0], yaw: 0 }], registry))
  const zone = { walk: [-3, 3, -2, 2], areas: [] }
  assert.equal(isOpen(zone, blocks, [0, 0], 0.27), false)
  assert.equal(isOpen(zone, blocks, [1.5, 0], 0.27), true)
  assert.ok(isOpen(zone, blocks, nearestOpen(zone, blocks, [0.1, 0], 0.27), 0.27))
  const way = route(zone, blocks, [-2, 0], [2, 0], 0.27)
  assert.ok(way.length >= 2)
  let from = [-2, 0]
  for (const to of way) { for (let u = 0; u <= 1; u += 0.05) assert.ok(isOpen(zone, blocks, [from[0] + (to[0] - from[0]) * u, from[1] + (to[1] - from[1]) * u], 0.25)); from = to }
})

test('every world verb has a name and parameters and every time, weather and season has settings', () => {
  for (const id of Object.keys(WORLD_VERBS)) assert.ok(VERBS[id] && VERB_PARAMS[id], id)
  assert.deepEqual(Object.keys(VERBS).sort(), Object.keys(VERB_PARAMS).sort())
  for (const group of [TIMES, WEATHERS, SEASONS]) assert.ok(Object.keys(group).length >= 4 && Object.values(group).every(Boolean))
  assert.ok(Object.keys(EFFECTS).length >= 6 && typeof blendFrames === 'function')
  assert.match(engineVersion(), /^[\w.+-]+$/)
})

test('scenes compile: reach, carry, enter and errors that say what to change', { skip: !has }, () => {
  process.env.ANIM3D_ASSETS_DIR = ASSETS
  const assets = loadAssets({ actors: [{ master: `x@${V}` }] })
  const run = (background, world, actors, timeline, props = []) => compile({ schema: 'globloani.director/1', meta: { id: 't', fps: 24 }, background, world, props, timeline, actors: actors.map(([k, x, z, yaw]) => ({ id: k, master: `GA-CHAR-${k.toUpperCase()}@${V}`, start: { pos: [x, z], yaw } })) }, assets)
  const eat = run('kitchen', {}, [['dad', 0.4, 0.9, 0]], [{ actor: 'dad', do: 'pick', prop: 'b' }, { actor: 'dad', do: 'eat', prop: 'b', bites: 3 }], [{ id: 'b', asset: 'hamburger', pos: [-2.2, 0.825, -0.1], paint: { '#c8743a': '#885522' } }])
  assert.ok(eat.ok, JSON.stringify(eat.errors))
  assert.equal(eat.events.filter((e) => e.type === 'bite').length, 3)
  assert.deepEqual(eat.scene.props.find((p) => p.id === 'b').paint, { '#c8743a': '#885522' })
  const ev = createEvaluator(eat.scene, assets.masters, assets.registry), picked = eat.events.find((e) => e.type === 'pickup').t
  assert.ok(ev.frame(Math.round((picked + 0.5) * 24)).props.b.attach?.actor === 'dad')

  const door = run('house_yard', { sets: ['living_room'] }, [['noob', 0.8, 0.6, 0]], [{ actor: 'noob', do: 'enter', gate: 'front' }])
  assert.ok(door.ok, JSON.stringify(door.errors))
  assert.equal(door.scene.actors[0].warps.length, 1)
  assert.equal(run('house_yard', {}, [['noob', 0.8, 0.6, 0]], [{ actor: 'noob', do: 'enter', gate: 'front' }]).errors[0].code, 'BAD_PARAM')
  assert.equal(run('park', {}, [['mom', -1, 1, 0], ['dad', 1, 1, 0]], [{ actor: 'mom', do: 'carry', target: 'dad' }]).errors[0].code, 'BAD_PARAM')
  assert.ok(run('park', {}, [['mom', -1, 1, 0], ['gubby', 1, 1, 0]], [{ actor: 'mom', do: 'carry', target: 'gubby' }, { actor: 'mom', do: 'setdown' }]).ok)
})

test('a plan with a world becomes a project whose cuts cover the slowed length', { skip: !has }, () => {
  process.env.ANIM3D_ASSETS_DIR = ASSETS
  const made = buildProject({ plan: plan('b_living_slip'), masterVersion: V })
  assert.ok(made.ok, JSON.stringify(made.errors))
  const { cuts, frames, duration } = made.summary
  assert.ok(duration > made.scene.meta.duration + 0.5)
  assert.equal(made.summary.world, true) // 견적·시간 제한이 무거운 화면을 구분한다
  assert.equal(cuts[0].from, 0)
  assert.equal(cuts.at(-1).to, frames - 1)
  for (let i = 1; i < cuts.length; i++) assert.equal(cuts[i].from, cuts[i - 1].to + 1)
  assert.equal(new Set(cuts.map((c) => c.warn).filter(Boolean)).size, 0)
})

test('the studio look keeps the eating hand out of the head and leaves other looks unchanged', { skip: !has || !JSON.parse(readFileSync(`${ASSETS}/env/registry.json`, 'utf8')).props.pizza_slice?.slot }, () => {
  const assets = loadAssets({ actors: [{ master: `x@${V}` }] }), { grip, slot } = assets.registry.props.pizza_slice
  const make = (world) => {
    const made = compile({ schema: 'globloani.director/1', meta: { id: 'slot', fps: 24 }, background: 'living_room', world, actors: [{ id: 'n', master: `GA-CHAR-NOOB@${V}`, pos: [0, 0], yaw: 0 }], props: [{ id: 'p', asset: 'pizza_slice', heldBy: { actor: 'n' } }], timeline: [{ actor: 'n', do: 'eat', prop: 'p', bites: 1 }] }, assets)
    if (!made.scene) return made
    const { p, q } = createEvaluator(made.scene, assets.masters, assets.registry).frame(10).props.p
    return new Vector3(...(world.look ? slot.grip : grip)).applyQuaternion(new Quaternion(...q)).add(new Vector3(...p)) // 입에 문 순간 손이 잡은 자리
  }
  const plain = make({}), studio = make({ look: 'studio' })
  assert.ok(plain.z < 0.24) // 이전 화면은 그대로(손이 머리 안)
  assert.ok(studio.z > 0.24 + 0.12, `손이 얼굴에 너무 가깝다 ${studio.z}`)
  assert.ok(make({ look: 'cinema' }).equals(studio)) // 시네마 화면은 동작과 잡는 자리를 바꾸지 않는다
  assert.ok(make({ look: 'film' }).errors.length)
})

test('every time and weather has a cinema light that keeps faces readable and colours natural', () => {
  for (const outdoor of [true, false]) for (const time of Object.keys(TIMES)) for (const weather of Object.keys(WEATHERS)) {
    const r = rigOf(outdoor, { time, weather }), name = `${outdoor} ${time} ${weather}`
    for (const v of [r.key, r.amb, r.rimK, r.exposure, r.con, r.sat, ...r.keyColor, ...r.ambColor, ...r.rim, ...r.lift, ...r.gain, ...r.sky]) assert.ok(Number.isFinite(v), name)
    assert.ok(r.sat <= 1.25 && r.con <= 0.35 && r.amb >= 0.6 && r.lift.every((v) => v >= 0), name) // 과한 채도·대비와 암부 손실을 막는다
    assert.ok(outdoor || r.haze === 0, name)
  }
  assert.notEqual(rigOf(true, { weather: 'rain' }), rigOf(true, {})); assert.notEqual(rigOf(true, { time: 'night' }), rigOf(false, { time: 'night' }))
  assert.deepEqual(['studio', 'cinema', undefined].map((look) => isStudio({ look })), [true, true, false])
})

test('the studio light keeps the baked day and follows time, weather and lamps', async () => {
  const probe = (outdoor) => ({ outdoor, keyDir: [-0.4, 0.68, 0.6], light: { key: { color: [1, 0.96, 0.9], power: 3 } } }), at = (outdoor, world) => studioLight(lighting(outdoor, world), probe(outdoor), world)
  for (const outdoor of [false, true]) {
    const day = at(outdoor, { time: 'day' }), night = at(outdoor, { time: 'night' })
    assert.ok(day.day.every((v) => Math.abs(v - 1) < 1e-6) && day.lamp === 0) // 낮은 구운 그대로
    assert.ok(night.power < day.power * 0.5 && night.day.every((v) => v < 0.3))
  }
  assert.ok(at(false, { time: 'night' }).lamp > 1 && at(false, { time: 'night', lights: 'off' }).lamp === 0)
  assert.ok(at(true, { time: 'night' }).lamps > 0) // 가로등은 실시간 등불이 맡는다
  assert.ok(at(true, { weather: 'rain' }).power < at(true, {}).power * 0.6)
  assert.deepEqual([thingSurface('#a9d672', 0.95), thingSurface('#63b06a', 0.85), thingSurface('#fde8c8', 0.9), thingSurface('#20303f', 0.08, 'car'), thingSurface('#ffb3a7', 0.9, 'bed')], ['lawn', 'bush', 'wall', 'gloss', 'linen'])
  const cosy = balance([0.72, 0.63, 0.52], [0.16, 0.11, 0.06], false), pale = balance([0.9, 0.95, 1.1], [0.05, 0.05, 0.04], false) // 방의 평균 색·밝기로 화면을 고르게 맞춘다
  assert.ok(cosy.white[2] > 1 && pale.white[2] < 1 && pale.exposure < cosy.exposure && pale.lamp > cosy.lamp)
  assert.equal(await loadStudio({ background: { zones: [{ id: 'a' }] }, registry: { backgrounds: { a: {} } } }), null) // 구운 자료가 없으면 기존 화면
})

test('rich decor changes only what is drawn, never where actors and cameras go', () => {
  const base = { glb: 'env/bg/a.glb', root: 'BG_a', sky: '#fff', walk: [-2, 2, -1, 2], walls: [], camera: { azimuth: [-50, 50], elevation: [2, 30], maxDistance: 9 }, placements: [{ id: 'sofa', asset: 'sofa', pos: [0, 0, -1] }], more: { front: 'env/bg/a_front.glb', occluders: [[[0, 0, 0], [1, 1, 1]]] } }
  const registry = { props: {}, backgrounds: { a: { ...base, rich: { glb: 'env/rich/a.glb', front: 'env/rich/a_front.glb', plain: ['env/rich/a_trees.glb'], studio: { dir: 'env/s/a' } } }, b: base } }
  const at = (background, decor) => backgroundOf({ background, world: { look: 'cinema', ...(decor ? { decor } : {}) } }, registry)
  const plain = at('a'), rich = at('a', 'rich'), strip = (b) => JSON.stringify({ ...b, rich: undefined, zones: b.zones.map(({ glbs, rich: _, ...z }) => z) })
  assert.deepEqual(plain.zones[0].glbs, ['env/bg/a.glb', 'env/bg/a_front.glb'])
  assert.equal(plain.zones[0].rich, undefined)
  assert.deepEqual(at('a', 'basic').zones[0].glbs, plain.zones[0].glbs)
  assert.deepEqual(rich.zones[0].glbs, ['env/rich/a.glb', 'env/rich/a_front.glb'])
  assert.deepEqual(rich.zones[0].rich.plain, ['env/rich/a_trees.glb'])
  assert.equal(strip(rich), strip(plain))
  assert.deepEqual(at('b', 'rich').zones[0].glbs, plain.zones[0].glbs) // 확장판이 없는 배경은 원본 그대로
})

test('props say in the registry how they are eaten or sat on', { skip: !has || !JSON.parse(readFileSync(`${ASSETS}/env/registry.json`, 'utf8')).props.apple }, () => {
  process.env.ANIM3D_ASSETS_DIR = ASSETS
  const run = (steps, props) => compile({ schema: 'globloani.director/1', meta: { id: 't', fps: 24 }, background: 'park', world: { decor: 'rich' }, props, timeline: steps, actors: [{ id: 'noob', master: `GA-CHAR-NOOB@${V}`, start: { pos: [-0.9, 0.9], yaw: 20 } }] }, loadAssets({ actors: [{ master: `x@${V}` }] }))
  const eat = run([{ actor: 'noob', do: 'pick', prop: 'x' }, { actor: 'noob', do: 'eat', prop: 'x', bites: 3 }], [{ id: 'x', asset: 'apple', pos: [-0.3, 0, 1.6] }])
  assert.ok(eat.ok, JSON.stringify(eat.errors))
  assert.equal(eat.events.filter((e) => e.type === 'bite').length, 3)
  const sit = run([{ actor: 'noob', do: 'sit', on: 'x' }], [{ id: 'x', asset: 'armchair', pos: [0, 0, -0.1] }])
  assert.ok(sit.ok, JSON.stringify(sit.errors))
  // 꾸밈 배경에만 있는 나무가 카메라를 막으면 그 컷에서만 비우고, 각도는 원래 배경과 같다
  const shot = (decor) => { const b = compile({ schema: 'globloani.director/1', meta: { id: 't', fps: 24 }, background: 'street', world: { look: 'cinema', decor }, props: [], timeline: [{ actor: 'noob', do: 'action', action: 'wave' }], shots: [{ t0: 0, preset: 'full_front', subjects: ['noob'], fill: 0.4 }], actors: [{ id: 'noob', master: `GA-CHAR-NOOB@${V}`, start: { pos: [-0.6, 0.6], yaw: -60 } }] }, loadAssets({ actors: [{ master: `x@${V}` }] })); assert.ok(b.ok, JSON.stringify(b.errors)); return b.scene.camera.shots[0] }
  const [basic, rich] = [shot('basic'), shot('rich')]
  assert.equal(rich.azimuth, basic.azimuth)
  assert.ok((rich.gone?.length ?? 0) >= (basic.gone?.length ?? 0))
  assert.equal(run([{ actor: 'noob', do: 'sit', on: 'x' }], [{ id: 'x', asset: 'taxi', pos: [2.4, 0, 1.5] }]).ok, false) // 외형만 있는 소품
})

test('the acting stage is opt-in: hands, blinks and squash appear only with world.acting, and contacts meet', { skip: has && existsSync(`${ASSETS}/masters-1.7.0-rc1/masters.json`) ? false : '비공개 자산 없음' }, async () => {
  const { armClearance, clapBeats, held } = await import('../lib/anim3d/engine/acting.mjs')
  assert.equal(typeof armClearance, 'function'); assert.ok(clapBeats(2).length >= 4)
  const [mid, dur] = held({ t0: 0, t1: 2, pause: [0.8, 0.4] }, 1); assert.ok(mid > 0.8 && mid < 0.83 && dur < 1.63) // 멈춘 동안에는 거의 그대로
  process.env.ANIM3D_ASSETS_DIR ??= ASSETS
  const make = (acting) => buildProject({ masterVersion: '1.7.0-rc1', plan: { schema: 'globloani.plan/1', meta: { id: 'act', title: 'act' }, background: 'park', world: { ...(acting ? { acting } : {}) }, cast: [{ id: 'dad', character: 'dad', pos: [-1.2, 1], yaw: 90 }, { id: 'son', character: 'son', pos: [1, 1], yaw: -90 }, { id: 'gubby', character: 'gubby', pos: [2.4, 1.4], yaw: -90 }], props: [], scenes: [{ id: 'a', beat: 'setup', steps: acting ? [{ actor: 'dad', do: 'handshake', target: 'son' }, { actor: 'gubby', do: 'nuzzle', target: 'son' }] : [{ actor: 'dad', do: 'approach', target: 'son' }, { actor: 'gubby', do: 'approach', target: 'son' }] }] } })
  const plain = make(), acted = make('full')
  assert.ok(plain.ok && acted.ok, JSON.stringify(plain.errors ?? acted.errors)); assert.equal(plain.scene.world.acting, undefined)
  const see = (b) => { const a = loadAssets(b.scene), ev = createEvaluator(b.scene, a.masters, a.registry); return { a, ev } }
  const one = see(plain), two = see(acted), old = one.ev.frame(20).actors.dad, now = two.ev.frame(20).actors.dad
  assert.ok(!old.hands && !old.face && now.hands && now.face, '표시가 없는 장면의 프레임에는 새 값이 없다')
  const shake = acted.scene.events.find((e) => e.type === 'handshake'), fr = two.ev.frame(Math.round((shake.t + 0.6) * 30))
  const hand = (id) => new Vector3().setFromMatrixPosition(fr.actors[id].world[two.ev.chars[id].master.joints.find((j) => j.name.endsWith('wrist_R')).name])
  assert.ok(hand('dad').distanceTo(hand('son')) < 0.42, `맞잡은 손 ${hand('dad').distanceTo(hand('son')).toFixed(2)}m`)
})

test('the same moment is played differently by character and partner, and never against the motion', async () => {
  const { afterShock, moodOf, PERSONA, PERSONA_STATUS, respond, tint } = await import('../lib/anim3d/engine/persona.mjs'), { EXPRESSION_LIST, faceOf, TONES } = await import('../lib/anim3d/engine/emotion.mjs')
  const names = new Set(EXPRESSION_LIST.map(([id]) => id)), cast = Object.keys(PERSONA)
  assert.ok(new Set(cast.map((c) => tint(c, 'smile'))).size >= 4)
  assert.notEqual(tint('gubby', 'smile', 'noob'), tint('gubby', 'smile', 'black')) // 같은 미소도 상대가 다르면 다르다
  assert.equal(afterShock('noob', 'gubby').face, 'scared'); assert.equal(afterShock('noob', 'black').face, 'flustered') // 착한 뉴비는 맞수가 넘어져도 비웃지 않는다
  assert.equal(PERSONA_STATUS, 'confirmed')
  for (const c of cast.filter((x) => x !== 'cleaning_robot')) for (const p of cast) for (const mine of [false, true]) assert.ok((TONES[respond(c, 'harm', p, { mine, hurt: true }).face] ?? 0) <= 0, `${c} 는 정말 다친 ${p} 를 비웃지 않는다`)
  for (const c of ['black', 'rich']) for (const f of ['sad', 'scared', 'flustered', 'happy', 'cry']) assert.equal(tint(c, f), f) // 슬픔·공포·당황·기쁨을 그대로 드러낼 수 있다
  assert.deepEqual([respond('black', 'harm', 'noob', { mine: true, hurt: true }).face, respond('rich', 'kind').face], ['sad', 'flustered']) // 뉘우침과 감동
  assert.notDeepEqual(respond('black', 'harm', 'noob'), respond('black', 'harm', 'noob', { mood: 'thanks' })) // 앞서 있었던 일에 따라 달라진다
  assert.equal(respond('gubby', 'harm', 'black', { mood: 'grudge' }).face, 'happy')
  const past = [{ type: 'take', t: 1, from: 'gubby', to: 'black' }, { type: 'hug', t: 2, from: 'mom', to: 'gubby' }], self = (x) => x
  assert.deepEqual([moodOf('gubby', 'black', past, 3, self), moodOf('noob', 'black', past, 3, self), moodOf('gubby', 'mom', past, 3, self), moodOf('gubby', 'black', past, 0.5, self)], ['grudge', 'grudge', 'thanks', null])
  assert.equal(new Set(['noob', 'black', 'rich', 'dad', 'mom', 'son'].map((c) => JSON.stringify([respond(c, 'harm'), respond(c, 'mess'), respond(c, 'robbed'), respond(c, 'gift')]))).size, 6)
  assert.equal(tint('cleaning_robot', 'happy'), 'happy') // 성향이 없는 캐릭터는 그대로
  const { polish } = await import('../lib/anim3d/engine/actdirect.mjs'), given = (to) => { // 같은 선물도 받는 이에 따라 다르게 받는다
    const actors = new Map([['noob', { id: 'noob', char: 'noob', human: true, clips: [], expressions: [], gaze: [] }], [to, { id: to, char: to, human: true, clips: [], expressions: [], gaze: [] }]]);
    polish({ actors, events: [{ type: 'handover', t: 2, from: 'noob', to }], duration: 4, r3: (x) => x, look: null }); return actors.get(to).expressions.at(-1)?.name;
  };
  assert.deepEqual([given('mom'), given('rich'), given('black')], ['happy', 'satisfied', 'suspicious']);
  for (const c of cast) for (const n of names) for (const p of [null, ...cast]) {
    assert.ok(names.has(tint(c, n, p)))
    for (const action of ['m_laugh_big', 'm_talk_angry', 'm_sob']) if ((faceOf(action).tone * (TONES[n] ?? 0)) >= 0) assert.ok(faceOf(action).tone * (TONES[tint(c, n, p, action)] ?? 0) >= 0, `${c} ${n} ${p} ${action}`)
  }
})

test('quads keep the confirmed face in acted scenes; only eye size, blink, ears and head move', { skip: has && existsSync(`${ASSETS}/masters-1.7.0-rc1/masters.json`) ? false : '비공개 자산 없음' }, () => {
  const steps = ['happy', 'cry', 'angry', 'surprise', 'default'].map((name) => ({ actor: 'gubby', do: 'expression', name, duration: 1 }))
  const scenes = ['', 'full'].map((acting) => { const r = buildProject({ masterVersion: '1.7.0-rc1', plan: { schema: 'globloani.plan/1', meta: { id: 'q', title: 'q' }, background: 'park', world: acting ? { acting } : {}, cast: [{ id: 'gubby', character: 'gubby', pos: [0, 1] }], scenes: [{ id: 'a', beat: 'setup', steps }] } }); assert.ok(r.ok, JSON.stringify(r.errors)); return r.scene })
  const [plain, acted] = scenes.map((s) => { const { masters, registry } = loadAssets(s); return createEvaluator(s, masters, registry) }), ear = (e, f) => e.actor('gubby', f).nodes.GUBBY_j_ear_L.q[0]
  assert.ok(plain.actor('gubby', 24).morph.happy > 0.9)
  let low = 9, high = -9
  for (let f = 0; f < acted.frames; f += 3) { const s = acted.actor('gubby', f); assert.deepEqual(s.morph, {}); assert.ok(!s.mouth); assert.ok(s.face.wide >= 1 && s.face.wide <= 1.25); low = Math.min(low, ear(acted, f)); high = Math.max(high, ear(acted, f)) }
  assert.ok(high - low > 0.4) // 감정은 귀로 드러난다
})
