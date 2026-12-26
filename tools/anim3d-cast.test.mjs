// 캐릭터 9종·청소로봇·동작 등급. 캐릭터 자산은 비공개라 장면 계산은 자산이 있는 곳에서만, 규칙은 어디서나 확인한다.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { canDo, motionGrade, VERBS, VERB_PARAMS } from '../lib/anim3d/engine/director.mjs'
import { actionFx, PATHS, ROBOT } from '../lib/anim3d/engine/robot.mjs'
import { hull, inside } from '../lib/anim3d/engine/mocap.mjs'
import { CATALOG, LIBRARY } from '../lib/anim3d/engine/library.mjs'
import { CHAR_KEY } from '../lib/anim3d/engine/stage.mjs'
import { catalog } from '../lib/anim3d/engine/plan.mjs'
import { compile } from '../lib/anim3d/engine/director.mjs'
import { loadAssets } from '../lib/anim3d/engine/assets.mjs'

const ASSETS = fileURLToPath(new URL('../poc/anim-engine/assets', import.meta.url)), V = '1.5.0-rc1'
const hasCast = existsSync(`${ASSETS}/masters-${V}/masters.json`) && existsSync(`${ASSETS}/env/motion_quality.json`)

test('nine characters share the human and rabbit action sets; only the robot adds its own', () => {
  assert.equal(Object.keys(CHAR_KEY).length, 9)
  for (const id of Object.keys(CHAR_KEY)) for (const r of CATALOG[id]) assert.ok(LIBRARY[id][r.id], `${id} ${r.id}`)
  assert.equal(CATALOG['GA-CHAR-BLACK_GUBBY'], CATALOG['GA-CHAR-GUBBY'])
  assert.ok(LIBRARY['GA-CHAR-CLEANING_ROBOT'].charge && !LIBRARY['GA-CHAR-NOOB'].charge)
  assert.ok(canDo('robot', { human: true, robot: true }) && !canDo('robot', { human: true, robot: false }) && canDo('quad', { human: false, robot: false }))
  assert.deepEqual(Object.keys(VERBS).sort(), Object.keys(VERB_PARAMS).sort())
})

test('robot moves end where they say, poses stay finite and effects end with the action', () => {
  assert.ok(Math.abs(PATHS.spin(2.2, { t0: 0, t1: 2.2 }).yaw - 720) < 1e-6)
  assert.ok(Math.abs(PATHS.crash(1.2, { t0: 0, t1: 1.2, back: 0.35 }).z + 0.35) < 1e-6)
  for (const [name, pose] of Object.entries(ROBOT)) for (const t of [0, 0.4, 1.1, 2]) for (const v of Object.values(pose({ t, dur: 2, speed: 1, params: {} })).flat()) assert.ok(Number.isFinite(v), name)
  const an = { headTop: 0.5 }, clip = { action: 'charge', t0: 1, t1: 4 }
  assert.equal(actionFx(clip, 0.9, an).length, 0)
  assert.equal(actionFx(clip, 3.9, an).filter((x) => x.kind === 'cell_on').length, 4)
  assert.equal(actionFx(clip, 4, an).length, 0)
})

test('penetration depth follows the convex shape, not its bounding box', () => {
  const ball = Array.from({ length: 400 }, (_, i) => { const y = 1 - (2 * i + 1) / 400, a = i * 2.4; return [Math.sqrt(1 - y * y) * Math.cos(a), y, Math.sqrt(1 - y * y) * Math.sin(a)] })
  const h = hull(ball)
  assert.ok(Math.abs(inside(h, { x: 0, y: 0, z: 0 }) - 1) < 0.05)
  assert.ok(inside(h, { x: 0.8, y: 0.8, z: 0 }) < 0) // 상자 안이지만 공 밖
})

test('a motion without a grade is not picked automatically once grades exist', () => {
  const master = { version: '1' }, quality = { 'noob@1': { m_a: { grade: 'PASS' }, m_b: { grade: 'FAIL' } } }
  assert.deepEqual(['m_a', 'm_b', 'm_c'].map((id) => motionGrade({ motions: { quality } }, master, 'noob', id)), ['PASS', 'FAIL', 'WARNING'])
  assert.equal(motionGrade({ motions: {} }, master, 'noob', 'm_a'), 'PASS')
})

test('grades gate the director, the rabbit rides the robot and fallen characters get up first', { skip: !hasCast }, () => {
  process.env.ANIM3D_ASSETS_DIR = ASSETS
  const assets = loadAssets({ actors: [{ master: `x@${V}` }] }), quality = assets.registry.motions.quality
  const actor = (key, x, yaw = 0) => ({ id: key, master: `GA-CHAR-${key.toUpperCase()}@${V}`, start: { pos: [x, 0.3], yaw } })
  const run = (actors, timeline) => compile({ schema: 'globloani.director/1', meta: { id: 't' }, background: 'house_yard', actors, timeline }, assets)
  const pick = (who, grade) => Object.keys(quality[`${who}@${V}`]).find((id) => quality[`${who}@${V}`][id].grade === grade)
  assert.equal(run([actor('black', 0)], [{ actor: 'black', do: 'action', action: pick('black', 'FAIL'), allowWarning: true }]).errors[0].code, 'MOTION_BLOCKED')
  assert.equal(run([actor('noob', 0)], [{ actor: 'noob', do: 'action', action: pick('noob', 'WARNING') }]).errors[0].code, 'MOTION_WARNING')
  const listed = catalog(assets).motions, blocked = pick('black', 'FAIL')
  assert.ok(!listed.some((m) => m.id === blocked) || listed.find((m) => m.id === blocked).except.includes('black'))

  const ride = run([actor('cleaning_robot', 0.6), actor('gubby', -1.2, 80)], [{ actor: 'gubby', do: 'ride', target: 'cleaning_robot' }, { actor: 'cleaning_robot', do: 'drive', to: [-1.4, 0.8] }])
  assert.ok(ride.ok, JSON.stringify(ride.errors))
  assert.equal(ride.scene.actors.find((a) => a.id === 'gubby').ride.length, 1)
  assert.equal(run([actor('cleaning_robot', 0.6), actor('gubby', -1.2, 80)], [{ actor: 'gubby', do: 'ride', target: 'cleaning_robot' }, { actor: 'gubby', do: 'walk', to: [0, 0] }]).errors[0].code, 'RIDING')
  assert.equal(run([actor('noob', 0)], [{ actor: 'noob', do: 'drive', to: [1, 0] }]).errors[0].code, 'NOT_FOR_CHARACTER')

  const fall = run([actor('noob', 0)], [{ actor: 'noob', do: 'action', action: 'm_fall_face' }, { actor: 'noob', do: 'walk', to: [1, 0.5] }])
  assert.ok(fall.ok, JSON.stringify(fall.errors))
  assert.ok(fall.scene.actors[0].clips.some((c) => c.action === 'm_getup_face' && c.turnBy))
})
