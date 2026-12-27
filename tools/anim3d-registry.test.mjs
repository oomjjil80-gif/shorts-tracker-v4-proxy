// 캐릭터·세계관 등록(TASK 26). 시험 캐릭터는 상자로만 만든다(실제 캐릭터 형상은 비공개). 자산이 있는 곳에서는 이야기 → 장면까지 확인한다.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { CHAR_KEY, CHARACTERS } from '../lib/anim3d/engine/characters.mjs'
import { EXPRESSION_LIST } from '../lib/anim3d/engine/emotion.mjs'
import { characterSheet, checkPack, checkUniverse, connect, fitAction, fitVerb, GLOBLOANI, lightName, lightsOf, PACKS, pickAssets } from '../lib/anim3d/engine/registry.mjs'
import { BONDS } from '../lib/anim3d/engine/persona.mjs'
import { readGlb, writer } from '../lib/anim3d/glb.mjs'
import { buildCharacter } from '../lib/anim3d/register.mjs'
import { faceMarks } from '../lib/anim3d/engine/stage.mjs'

const REAL = process.env.ANIM3D_ASSETS_DIR || fileURLToPath(new URL('../poc/anim-engine/assets', import.meta.url)), V = '1.8.0-rc2'
const hasAssets = existsSync(join(REAL, `masters-${V}/masters.json`)) && existsSync(join(REAL, 'env/registry.json'))

/** 상자 캐릭터 GLB: [이름, 부모, 관절 위치, 상자 가운데(관절 기준), 상자 크기, 색] */
function boxes(rows, scale = 1) {
  const w = writer(), at = Object.fromEntries(rows.map((r) => [r[0], r[2]])), colors = [...new Set(rows.map((r) => r[5] ?? '1,1,1'))]
  const meshes = [], nodes = rows.map(([name, parent, p, mid, size, color, more = []]) => { // more: 같은 메시에 붙은 다른 덩어리 [[가운데, 크기]…]
    const o = parent ? at[parent] : [0, 0, 0], node = { name, translation: p.map((v, c) => (v - o[c]) * scale), children: rows.flatMap((r, i) => (r[1] === name ? [i] : [])) }
    if (!node.children.length) delete node.children
    if (!size) return node
    const pos = [], nor = [], idx = [] // 면마다 3×3 칸: 표정이 휘어질 점이 있어야 한다
    for (const [mid0, size0] of [[mid, size], ...more]) for (const [a, b, c, s] of [[0, 1, 2, 1], [0, 1, 2, -1], [1, 2, 0, 1], [1, 2, 0, -1], [2, 0, 1, 1], [2, 0, 1, -1]]) {
      const base = pos.length / 3
      for (let i = 0; i <= 3; i++) for (let j = 0; j <= 3; j++) { const q = [0, 0, 0], n = [0, 0, 0]; q[a] = i / 3 - 0.5; q[b] = j / 3 - 0.5; q[c] = s / 2; n[c] = s; pos.push(...q.map((v, k) => (mid0[k] + v * size0[k]) * scale)); nor.push(...n) }
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) { const v = base + i * 4 + j, f = s > 0 ? [v, v + 4, v + 5, v, v + 5, v + 1] : [v, v + 5, v + 4, v, v + 1, v + 5]; idx.push(...f) }
    }
    meshes.push({ name, primitives: [{ attributes: { POSITION: w.add(new Float32Array(pos), 'VEC3', { target: 34962, range: true }), NORMAL: w.add(new Float32Array(nor), 'VEC3', { target: 34962 }) }, indices: w.add(new Uint16Array(idx), 'SCALAR', { target: 34963 }), material: colors.indexOf(color ?? '1,1,1') }] })
    return { ...node, mesh: meshes.length - 1 }
  })
  return w.finish({ scene: 0, scenes: [{ nodes: rows.flatMap((r, i) => (r[1] ? [] : [i])) }], nodes, meshes, materials: colors.map((c, i) => ({ name: `m${i}`, pbrMetallicRoughness: { baseColorFactor: [...c.split(',').map(Number), 1] } })) })
}
const FACE = [['Eye_L', 'Head', [0.09, 1.05, 0.2], [0, 0, 0], [0.06, 0.1, 0.02], '0,0,0'], ['Eye_R', 'Head', [-0.09, 1.05, 0.2], [0, 0, 0], [0.06, 0.1, 0.02], '0,0,0'], ['Mouth', 'Head', [0, 0.92, 0.2], [0, 0, 0], [0.12, 0.02, 0.02], '0.4,0,0']]
/** 두 발 상자 캐릭터(손이 있는 것과 없는 것) */
const biped = (arms) => [['Hips', null, [0, 0.45, 0], [0, 0.12, 0], [0.3, 0.3, 0.2], '0.2,0.5,0.9'], ['Spine', 'Hips', [0, 0.55, 0], [0, 0.1, 0], [0.32, 0.2, 0.22], '0.2,0.5,0.9'], ['Head', 'Spine', [0, 0.8, 0], [0, 0.22, 0], [0.4, 0.4, 0.38], '0.9,0.8,0.6'], ...FACE,
  ...['Left', 'Right'].flatMap((s, i) => { const k = i ? -1 : 1; return [[`${s}UpLeg`, 'Hips', [0.09 * k, 0.4, 0], [0, -0.1, 0], [0.1, 0.2, 0.1], '0.2,0.2,0.3'], [`${s}Leg`, `${s}UpLeg`, [0.09 * k, 0.22, 0], [0, -0.08, 0], [0.1, 0.18, 0.1], '0.2,0.2,0.3'], [`${s}Foot`, `${s}Leg`, [0.09 * k, 0.06, 0], [0, -0.03, 0.04], [0.11, 0.06, 0.2], '0.1,0.1,0.1'],
    ...(arms ? [[`${s}Arm`, 'Spine', [0.2 * k, 0.72, 0], [0.12 * k, 0, 0], [0.24, 0.08, 0.08], '0.9,0.8,0.6'], [`${s}ForeArm`, `${s}Arm`, [0.44 * k, 0.72, 0], [0.12 * k, 0, 0], [0.24, 0.07, 0.07], '0.9,0.8,0.6'], [`${s}Hand`, `${s}ForeArm`, [0.68 * k, 0.72, 0], [0.05 * k, 0, 0], [0.1, 0.06, 0.08], '0.9,0.8,0.6']] : [])] })]
const quad = [['Body', null, [0, 0.6, 0], [0, 0, 0], [0.3, 0.3, 0.8], '0.8,0.5,0.2'], ['Neck', 'Body', [0, 0.75, 0.38], [0, 0.2, 0.1], [0.3, 0.32, 0.3], '0.8,0.5,0.2'], ['Eye_L', 'Neck', [0.08, 1.0, 0.64], [0, 0, 0], [0.05, 0.08, 0.02], '0,0,0'], ['Eye_R', 'Neck', [-0.08, 1.0, 0.64], [0, 0, 0], [0.05, 0.08, 0.02], '0,0,0'],
  ...[['FrontLeg', 0.3], ['BackLeg', -0.3]].flatMap(([n, z]) => [['L', 1], ['R', -1]].map(([s, k]) => [`${n}_${s}`, 'Body', [0.1 * k, 0.5, z], [0, -0.25, 0], [0.09, 0.5, 0.09], '0.6,0.4,0.2']))]
const form = (key, id, name, body, height, more = {}) => ({ key, id, name, version: '1.0.0', source: `${key}.glb`, words: [name], rig: { body, height }, face: { eyes: '^Eye_', ...(body === 'quad' ? {} : { mouth: '^Mouth' }) }, ...more })
const FORMS = { boxy: form('boxy', 'BOX-CHAR-BOXY', '박스보이', 'human', 1.3), rollo: form('rollo', 'BOX-CHAR-ROLLO', '롤로봇', 'robot', 0.9), pony: form('pony', 'BOX-CHAR-PONY', '포니야', 'quad', 1.1) }
const GLBS = { boxy: boxes(biped(true), 100), rollo: boxes(biped(false)), pony: boxes(quad) } // boxy 는 cm 단위로 그린 파일

test('models with other proportions, units and missing parts become masters the engine can read', () => {
  for (const [key, f] of Object.entries(FORMS)) {
    const { pack, master, glb } = buildCharacter(GLBS[key], f); checkPack(pack)
    const out = readGlb(glb), low = Math.min(...master.parts.flatMap((p) => (p.points ?? []).map(() => 0)), 0); assert.ok(low >= -0.01)
    assert.ok(out.json.meshes.length > 0, key)
    assert.ok(Math.abs(master.height - f.rig.height) < 0.02, `${key} 키 ${master.height}`)
    for (const [id] of EXPRESSION_LIST) assert.ok(id === 'default' || (master.expressions ?? []).includes(id), `${key} 표정 ${id}`)
    assert.ok(master.cheek[0] > 0.01 && master.cheek[0] < 0.3 && out.json.meshes.some((m) => /_s_head/.test(m.name)), `${key} 얼굴 자리`) // 볼·반창고 자리와 머리 부위 표시
    assert.equal(new Set(master.joints.map((j) => j.short)).size, master.joints.length)
  }
  const robot = buildCharacter(GLBS.rollo, FORMS.rollo).master, boy = buildCharacter(GLBS.boxy, FORMS.boxy).master
  assert.ok(robot.virtual.includes('wrist_R') && !(boy.virtual ?? []).includes('wrist_R'))
  const wrist = boy.joints.find((j) => j.short === 'wrist_L'); assert.ok(wrist, '손목') // 벌린 팔은 내린 자세로 맞춘다
  assert.throws(() => buildCharacter(boxes([['Hips', null, [0, 0.5, 0], [0, 0, 0], [0.2, 0.2, 0.2]]]), FORMS.boxy), /head|머리|관절/)
})

test('a one-piece animal without separate face, head or mouth is set up from the form alone', () => {
  // 몸·머리·귀·눈이 한 메시인 모델(무료 동물 모델에 흔하다)
  const one = [['root', null, [0, 0, 0]], ['body', 'root', [0, 0, 0], [0, 0.45, 0], [0.5, 0.5, 0.7], '0.9,0.5,0.2', [[[0.15, 0.8, 0.25], [0.08, 0.2, 0.06]], [[-0.15, 0.8, 0.25], [0.08, 0.2, 0.06]], [[0.12, 0.5, 0.36], [0.08, 0.1, 0.02]], [[-0.12, 0.5, 0.36], [0.08, 0.1, 0.02]]]],
    ...[['front', 0.2], ['back', -0.2]].flatMap(([n, z]) => [['left', 1], ['right', -1]].map(([s, k]) => [`leg-${n}-${s}`, 'root', [0.15 * k, 0.2, z], [0, -0.1, 0], [0.12, 0.2, 0.12], '0.6,0.4,0.2']))]
  const f = form('cubby', 'BOX-CHAR-CUBBY', '큐비', 'quad', 0.9, { rig: { body: 'quad', height: 0.9, map: { body: 'root', head: 'body' }, at: { body: [0, 0.4, -0.1], head: [0, 0.45, 0] }, wear: { ears: { joint: 'head', above: 0.72 } } }, face: { pick: { eyes: [[0.12, 0.5, 0.37], [-0.12, 0.5, 0.37]] }, draw: { mouth: { at: [0, 0.36], w: 0.14, h: 0.02, curve: 0.2, color: '#5a2f2a' } } }, motion: { avoid: ['m_fall_face'] } })
  const { pack, master, glb } = buildCharacter(boxes(one), f), part = (n) => master.parts.find((p) => p.name.endsWith(n)), top = (p) => Math.max(...p.points.map((q) => q[1])); checkPack(pack)
  assert.ok(Math.abs(master.height - 0.9) < 0.02 && part('_m_body').vertices > 0 && part('_m_head').vertices > 0, '몸과 머리를 나눈다')
  assert.ok(part('_m_eyes') && part('_m_mouth') && part('_m_mouth').points.every((q) => q[2] > 0), '고른 눈과 그린 입')
  assert.ok(top(part('_m_wear_ears_head')) > top(part('_m_head')) + 0.1, '귀는 몸이 닿는 자리로 세지 않는다')
  for (const [id] of EXPRESSION_LIST) assert.ok(id === 'default' || master.expressions.includes(id), id)
  // 꼭짓점이 적어 턱을 못 재는 얼굴에서도 눈물은 눈 아래로 흐른다
  const face = faceMarks(master), eyes = Math.min(...part('_m_eyes').points.map((q) => q[1])); assert.ok(face.chin + 0.035 < Math.min(...face.tear.map((e) => e.y)) && face.tear.every((e) => e.y < eyes), '눈물의 끝은 눈보다 아래')
  assert.deepEqual(readGlb(glb).json.meshes.find((m) => /_m_eyes$/.test(m.name)).extras.targetNames.includes('cry'), true); assert.deepEqual(pack.motion.avoid, ['m_fall_face'])
})

test('registration never touches the nine existing characters and rejects bad forms', () => {
  const before = JSON.stringify([CHARACTERS.noob, CHARACTERS.gubby, BONDS]), keys = Object.keys(CHAR_KEY).length, { pack } = buildCharacter(GLBS.rollo, FORMS.rollo)
  connect({ packs: { characters: [pack], universe: { id: 'boxland', bonds: {} } } })
  assert.equal(CHAR_KEY['BOX-CHAR-ROLLO'], 'rollo')
  connect({}); connect(null)
  assert.equal(JSON.stringify([CHARACTERS.noob, CHARACTERS.gubby, BONDS]), before)
  assert.equal(Object.keys(CHAR_KEY).length, keys + 1)
  assert.deepEqual([GLOBLOANI.characters.length, GLOBLOANI.characters.includes('rollo')], [9, false])
  for (const [change, why] of [[{ key: 'noob' }, /기존 캐릭터/], [{ id: 'GA-CHAR-NEW' }, /GA-/], [{ words: [] }, /words/], [{ rig: { ...pack.rig, body: 'fish' } }, /rig\.body/], [{ version: 'new' }, /version/]]) assert.throws(() => checkPack({ ...pack, ...change }), why)
  for (const key of GLOBLOANI.characters) assert.equal(characterSheet(key).builtIn, true, key)
})

test('unsupported actions fall back to something the body can do; existing characters are left alone', () => {
  const made = Object.fromEntries(Object.keys(FORMS).map((k) => [k, buildCharacter(GLBS[k], FORMS[k])])); connect({ packs: { characters: Object.values(made).map((m) => m.pack), universe: null } })
  assert.equal(fitAction('rollo', 'wave', made.rollo.master), 'nod'); assert.equal(fitAction('boxy', 'wave', made.boxy.master), 'wave')
  assert.equal(fitAction('pony', 'crouch', made.pony.master), 'bow'); assert.equal(fitVerb('rollo', 'hug', made.rollo.master), 'approach'); assert.equal(fitVerb('pony', 'hug', made.pony.master), 'nuzzle'); assert.equal(fitVerb('boxy', 'hug', made.boxy.master), null)
  assert.equal(fitAction('noob', 'earsUp', null), 'earsUp'); assert.equal(fitVerb('gubby', 'hug', null), null)
  assert.ok(PACKS.size >= 3); connect(null)
})

const WORLD = { schema: 'globloani.universe/1', id: 'boxland', name: '상자 나라', version: '1.0.0', words: ['상자나라'], characters: ['boxy@1.0.0', 'rollo@1.0.0', 'pony@1.0.0'], bonds: { boxy: { rollo: 'close' } }, backgrounds: ['park'], props: ['ball', 'apple'], light: { own: { noon: { name: '한낮', base: 'outdoor', sat: 0.02 } }, map: { outdoor: 'noon', comedy: 'noon' } }, story: { silent: true } }
test('a universe sees only its own assets and lights', () => {
  checkUniverse(WORLD)
  for (const [change, why] of [[{ id: 'globloani' }, /id/], [{ characters: ['boxy'] }, /characters\[0\]/], [{ bonds: { boxy: { rollo: 'friend' } } }, /없는 관계/], [{ bonds: { boxy: { noob: 'close' } } }, /등장인물/], [{ light: { own: { x: { sat: 1.12 } } } }, /sat/], [{ light: { map: { outdoor: 'none' } } }, /light\.map/]]) assert.throws(() => checkUniverse({ ...WORLD, ...change }), why)
  const table = { ball: { glb: 'a' }, sword: { glb: 'b' } }; assert.deepEqual(Object.keys(pickAssets(table, ['ball'])), ['ball']); assert.equal(pickAssets(table, ['ball']).ball, table.ball); assert.throws(() => pickAssets(table, ['gun']), /gun/)
  connect({ packs: { characters: [], universe: WORLD } })
  assert.equal(lightName(WORLD, 'outdoor'), 'boxland/noon'); assert.ok(lightsOf(WORLD).includes('boxland/noon') && !lightsOf(null).some((n) => n.includes('/'))); connect(null)
})

test('a registered cast is directed end to end without engine changes and never mixes with GlobloAni', { skip: !hasAssets && '비공개 자산이 없음' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'anim3d-registry-')), assets = join(dir, 'assets'); mkdirSync(assets)
  try {
    for (const f of readdirSync(REAL)) if (!['characters', 'universes'].includes(f)) symlinkSync(join(REAL, f), join(assets, f))
    const env = { ...process.env, ANIM3D_ASSETS_DIR: assets }, cli = (...a) => JSON.parse(execFileSync(process.execPath, [fileURLToPath(new URL('./anim3d-character.mjs', import.meta.url)), ...a], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }))
    for (const [k, f] of Object.entries(FORMS)) { writeFileSync(join(dir, `${k}.glb`), GLBS[k]); writeFileSync(join(dir, `${k}.json`), JSON.stringify(f)); assert.equal(cli('add', join(dir, `${k}.json`), '--motions', 'none').ok, true) }
    assert.throws(() => cli('add', join(dir, 'boxy.json'), '--motions', 'none'), /덮어쓰지 않습니다/)
    writeFileSync(join(dir, 'u.json'), JSON.stringify(WORLD)); assert.deepEqual(cli('universe', join(dir, 'u.json')).characters, ['boxy', 'rollo', 'pony'])
    const run = (input) => JSON.parse(execFileSync(process.execPath, [fileURLToPath(new URL('../lib/anim3d/run.mjs', import.meta.url))], { env, encoding: 'utf8', input: JSON.stringify({ op: 'check', masterVersion: V, ...input }), maxBuffer: 64e6 }))
    const ok = run({ story: '세계관: 상자 나라\n장소: 공원\n1. 박스보이가 롤로봇에게 손을 흔든다.\n2. 롤로봇이 박스보이에게 손을 흔든다.\n3. 포니야가 기뻐한다.' })
    assert.equal(ok.ok, true, JSON.stringify(ok.errors)); assert.equal(ok.plan.universe, 'boxland@1.0.0'); assert.deepEqual(ok.plan.cast.map((c) => c.character.split('@')[0]).sort(), ['boxy', 'pony', 'rollo'])
    const mixed = run({ plan: { ...ok.plan, cast: [...ok.plan.cast, { id: 'noob', character: 'noob', pos: [2, 1] }] } }); assert.equal(mixed.ok, false) // 다른 세계관의 캐릭터
    assert.equal(run({ plan: { ...ok.plan, props: [{ id: 'x', asset: 'carrot', pos: [0, 0, 1] }] } }).ok, false) // 다른 세계관의 소품
    assert.equal(run({ plan: { ...ok.plan, universe: undefined } }).ok, false) // 새 캐릭터는 GlobloAni 에 나오지 않는다
    const guide = run({ op: 'guide', universe: 'boxland@1.0.0' }), home = run({ op: 'guide' }); assert.ok(JSON.stringify(guide.schema).includes('boxland/noon') && !JSON.stringify(guide.schema).includes('GA-CHAR')); assert.ok(!JSON.stringify(home).includes('boxland') && !JSON.stringify(home).includes('박스보이'))
    assert.equal(run({ story: '세계관: 없는 나라\n1. 뉴비가 웃는다.' }).ok, false)
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
