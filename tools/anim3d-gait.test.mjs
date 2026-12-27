// 체형에 맞춘 걸음과 넘어진 뒤 일어나기(TASK 28). 비공개 자산이 필요한 검사는 자산이 없으면 건너뛴다.
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { Vector3 } from 'three'
import { bipedGait, heelRise, pelvis, quadGait, quadRig, stancePitch } from '../lib/anim3d/engine/gait.mjs'
import { twoBone } from '../lib/anim3d/engine/legs.mjs'
import { planSteps } from '../lib/anim3d/engine/library.mjs'

const V = '1.8.0-rc2', DIR = fileURLToPath(new URL('../poc/anim-engine/assets', import.meta.url)), skip = existsSync(`${DIR}/masters-${V}/masters.json`) ? false : '비공개 자산 없음'
const D = 180 / Math.PI
// 도형이 없는 시험용 다리: 사람 비율, 짧은 다리, 굵은 블록 다리
const leg = (len, foot, half = 0.15) => ({ natural: true, len, bone: len / 2, hipY: len + 0.1, ankleY: 0.1, splay: 0.02, half, heel: { z: -foot * 0.4, y: -0.07 }, toe: { z: foot * 0.6, y: -0.07 }, round: 0.04 })
const RIGS = { person: leg(0.78, 0.2), child: leg(0.45, 0.14), block: leg(0.67, 0.36) }
const kneeOf = (rig, legs, s) => { // 골반 회전을 뺀 옆모습의 무릎 각
  const d = Math.min(rig.len, Math.hypot(Math.sqrt(rig.len ** 2 - rig.splay ** 2) + legs.bob - legs[`gy${s}`], legs[`gz${s}`], rig.splay)); return 2 * Math.acos(d / rig.len) * D
}
const walk = (rig, speed, kind = 'walk') => { const rows = Array.from({ length: 150 }, () => ({ speed, want: speed })); planSteps(rows, () => kind, rig, 30); return rows.slice(50, 120).map((r) => r.loco.legs) }

test('walking bends the knee in one wave per step: no straighten-and-rebend at push-off', () => {
  for (const [name, rig] of Object.entries(RIGS)) for (const v of [0.6, 1]) {
    const speed = v * Math.sqrt(rig.len / 0.67), rows = walk(rig, speed), knee = rows.map((r) => kneeOf(rig, r, 'L'))
    assert.ok(knee.every(Number.isFinite))
    const limit = name === 'block' ? 58 : 72
    assert.ok(Math.max(...knee) < limit, `${name} ${v}: 무릎 ${Math.max(...knee).toFixed(0)}°`)
    // 뒷발을 떼는 자리(발목이 가장 뒤)의 앞뒤 3프레임에서 무릎이 되펴지지 않는다
    for (let i = 4; i < rows.length - 4; i++) if (rows[i].gzL < rows[i - 1].gzL && rows[i].gzL <= rows[i + 1].gzL) for (let k = i - 2; k <= i + 2; k++) assert.ok(knee[k] > knee[k - 1] - 4, `${name} ${v}: ${knee[k - 1].toFixed(0)}° → ${knee[k].toFixed(0)}°`)
  }
})

test('stride, clearance and rhythm follow the length of the leg; blocky legs fold less', () => {
  const at = (rig) => bipedGait(rig, Math.sqrt(rig.len / 0.67))
  const a = at(RIGS.person), b = at(RIGS.child)
  assert.ok(Math.abs(a.A / RIGS.person.len - b.A / RIGS.child.len) < 1e-9, '같은 모양의 걸음')
  assert.ok(at(RIGS.block).clear / RIGS.block.len < 0.8 * (a.clear / RIGS.person.len))
  const roll = () => ({ dy: 0, dz: 0 }), h = pelvis(RIGS.person, a, 0.05, roll), row = Array.from({ length: 40 }, (_, i) => h(i / 40))
  assert.ok(Math.max(...row) - Math.min(...row) < 0.08 * RIGS.person.len && Math.max(...row) <= 0)
  assert.equal(heelRise(RIGS.person, 0.4, -0.05, 0.7, roll), 0, '디딘 가운데까지는 뒤꿈치를 들지 않는다')
  assert.ok(stancePitch(0, a) < 0 && stancePitch(0.4, a) === 0 && stancePitch(1, a) > 0)
})

test('planted feet stay where they landed', () => {
  for (const rig of Object.values(RIGS)) for (const kind of ['walk', 'run']) {
    const speed = (kind === 'run' ? 2.8 : 1) * Math.sqrt(rig.len / 0.67), rows = walk(rig, speed, kind)
    let planted = 0
    for (let i = 1; i < rows.length; i++) if ([rows[i], rows[i - 1]].every((r) => Math.abs(r.gyL) < 1e-6 && Math.abs(r.gpL) < 1e-6)) { planted++; assert.ok(Math.abs(rows[i].gzL - rows[i - 1].gzL + speed / 30) < 2e-3) }
    assert.ok(planted > 4)
  }
})

test('running keeps its own rules: the original run for every leg that can reach the ground, a shorter stride only for very short legs', () => {
  const run = (rig, natural) => walk({ ...rig, natural }, 2.8, 'run')
  for (const rig of [RIGS.person, RIGS.block, RIGS.child]) { const a = run(rig, true), b = run(rig, false); for (const [i, r] of a.entries()) for (const k of Object.keys(b[i])) assert.ok(Math.abs(r[k] - b[i][k]) < 1e-9, `${k} ${r[k]} ${b[i][k]}`) }
  const tiny = leg(0.23, 0.17, 0.08), rows = run(tiny, true), sum = (r) => Math.hypot(Math.sqrt(tiny.len ** 2 - tiny.splay ** 2) + r.bob - r.gyL, r.gzL)
  assert.ok(rows.filter((r) => Math.abs(r.gyL) < 1e-6).every((r) => sum(r) < tiny.len * 1.05), '디딘 발은 다리가 닿는 곳에 놓인다')
})

test('a leg that is already bent at rest reaches its target instead of overshooting', () => {
  const a = new Vector3(0, -0.14, 0.005), b = new Vector3(0, -0.09, -0.016), full = a.clone().add(b)
  const end = (v) => { const { hip, bend } = twoBone(a, b, v); return b.clone().applyAxisAngle(new Vector3(1, 0, 0), bend).add(a).applyQuaternion(hip) }
  for (const v of [full.clone().multiplyScalar(0.98), new Vector3(0, -0.2, 0.08), new Vector3(0, -0.17, -0.1)]) assert.ok(end(v).distanceTo(v) < 1e-3, `${end(v).distanceTo(v)}`)
  assert.ok(twoBone(a, b, full).bend < 0.02)
})

const box = (w, h, d) => [-1, 1].flatMap((x) => [0, -1].flatMap((y) => [-1, 1].map((z) => [x * w, y * h, z * d])))
const quad = (len, gap) => { const legs = { FL: [0.1, gap / 2], FR: [-0.1, gap / 2], BL: [0.1, -gap / 2], BR: [-0.1, -gap / 2] }; return { joints: Object.entries(legs).map(([s, [x, z]]) => ({ short: `leg_${s}`, name: `leg_${s}`, t: [x, -0.05, z] })), parts: Object.keys(legs).map((s) => ({ joint: `leg_${s}`, points: box(0.04, len, 0.05) })) } }

test('four legs: walk is a four-beat, trot pairs the diagonals, and front and hind feet stay down equally long', () => {
  for (const [len, gap] of [[0.24, 0.4], [0.12, 0.25], [0.5, 0.9]]) {
    const rig = quadRig(quad(len, gap)), slow = 0.3 * Math.sqrt(9.81 * len), fast = 0.9 * Math.sqrt(9.81 * len)
    const down = (cruise) => { const n = 400, span = 4 * len, on = { FL: [], FR: [], BL: [], BR: [] }; for (let i = 0; i < n; i++) { const p = quadGait(rig, (i / n) * span, cruise), low = Object.keys(on).map((l) => p[`step${l}`]); for (const [k, l] of Object.keys(on).entries()) on[l].push([p[`leg_${l}`][0], low[k]]) } return on }
    for (const v of [slow, fast]) for (const row of Object.values(down(v))) { const back = row.filter((q, i) => i && q[0] > row[i - 1][0]).length / row.length; assert.ok(back > 0.5 && back < 0.76, `디딘 비율 ${back}`) }
    const lag = (row, other) => { const n = row.length; let best = 0, err = Infinity; for (let s = 0; s < n; s++) { let e = 0; for (let i = 0; i + s < n; i += 5) e += (row[i + s][0] - other[i][0]) ** 2; e /= n - s; if (n - s > 150 && e < err) { err = e; best = s } } return err }
    const t = down(fast); assert.ok(lag(t.FL, t.BR) < 4 && lag(t.FR, t.BL) < 4, '속보는 대각선이 함께')
    const s = quadGait(rig, 0.4 * len, slow); assert.ok(Math.abs(s.leg_FL[0] - s.leg_BR[0]) > 3, '걷기는 네 발이 따로')
  }
})

test('the change applies to cinematic scenes only, robots keep their own gait, and a fall is followed by getting up', { skip }, async () => {
  const { buildProject } = await import('../lib/anim3d/project.mjs'), { createEvaluator } = await import('../lib/anim3d/engine/stage.mjs')
  const plan = (id, film, steps) => ({ schema: 'globloani.plan/1', meta: { id: 'g', title: 'g' }, background: 'park', world: { look: 'cinema', acting: 'full', ...(film ? { film: 'cinematic' } : {}) }, cast: [{ id, character: id, pos: [-1.5, 1.2], yaw: 90 }], props: [], scenes: [{ id: 'a', beat: 'action', note: 'x', camera: { preset: 'full_side', subjects: [id] }, steps }] })
  const make = (...a) => { const b = buildProject({ plan: plan(...a), masterVersion: V }); assert.ok(b.ok, JSON.stringify(b.errors)); return { scene: b.scene, ev: createEvaluator(b.scene, b.assets.masters, b.assets.registry) } }
  const go = (id) => [{ actor: id, do: 'walk', to: [1, 1.2] }]
  assert.ok(make('noob', true, go('noob')).ev.chars.noob.rig.natural && !make('noob', false, go('noob')).ev.chars.noob.rig.natural)
  assert.ok(make('gubby', true, go('gubby')).ev.chars.gubby.quad && !make('gubby', false, go('gubby')).ev.chars.gubby.quad)
  assert.ok(!make('cleaning_robot', true, [{ actor: 'cleaning_robot', do: 'walk', to: [1, 1.2] }]).ev.chars.cleaning_robot.rig?.natural)
  const { scene } = make('noob', true, [{ actor: 'noob', do: 'action', action: 'fall' }, ...go('noob')]), clips = scene.actors[0].clips.map((c) => c.action)
  assert.deepEqual(clips.filter(Boolean), ['fall', 'getup', 'walk'])
  const twice = make('noob', true, [{ actor: 'noob', do: 'action', action: 'fall' }, { actor: 'noob', do: 'action', action: 'getup' }, ...go('noob')])
  assert.equal(twice.scene.actors[0].clips.filter((c) => c.action === 'getup').length, 1, '일어나기를 직접 적은 계획은 그대로')
})

test('every registered character walks and runs within natural limits, new ones included', { skip }, async () => {
  const { buildProject } = await import('../lib/anim3d/project.mjs'), { createEvaluator } = await import('../lib/anim3d/engine/stage.mjs'), { loadUniverse, universes } = await import('../lib/anim3d/engine/assets.mjs')
  const homes = ['noob', 'dad', 'mom', 'son', 'black', 'rich', 'gubby', 'black_gubby'].map((id) => [null, id])
  for (const [u, v] of Object.entries(universes())) if (u !== 'globloani') for (const id of Object.keys(loadUniverse(`${u}@${v}`).masters.characters)) if (!homes.some(([, x]) => x === id)) homes.push([`${u}@${v}`, id])
  assert.ok(homes.length > 8)
  for (const [universe, id] of homes) for (const act of ['walk', 'run']) {
    const b = buildProject({ masterVersion: V, plan: { schema: 'globloani.plan/1', ...(universe ? { universe } : {}), meta: { id: 'g', title: 'g' }, background: 'park', world: { look: 'cinema', acting: 'full', film: 'cinematic' }, cast: [{ id, character: id, pos: [-2.4, 1.2], yaw: 90 }], props: [], scenes: [{ id: 'a', beat: 'action', note: 'x', camera: { preset: 'full_side', subjects: [id] }, steps: [{ actor: id, do: act, to: [1.8, 1.2] }] }] } })
    if (!b.ok && b.errors[0].code === 'BACKGROUND_NOT_IN_UNIVERSE') continue
    assert.ok(b.ok, `${id}: ${JSON.stringify(b.errors)}`)
    const ev = createEvaluator(b.scene, b.assets.masters, b.assets.registry), c = ev.chars[id], m = c.master, J = (s) => `${m.prefix}_j_${s}`; if (!c.quad && !c.rig?.natural) continue // 로봇
    const clip = b.scene.actors[0].clips.find((k) => k.action === act), from = Math.ceil(clip.t0 * 30) + 14, to = Math.floor(clip.t1 * 30) - 8, legs = c.quad ? ['FL', 'FR', 'BL', 'BR'] : ['L', 'R'], down = Object.fromEntries(legs.map((l) => [l, 0])); let knee = 0, low = 0
    for (let f = from; f < to; f++) {
      const w = ev.actor(id, f).world
      for (const l of legs) {
        const joint = J(c.quad ? `leg_${l}` : `foot_${l}`), e = w[joint].elements, y = Math.min(...m.parts.filter((p) => p.joint === joint && (c.quad || /_m_foot_/.test(p.name))).flatMap((p) => p.points.map((q) => e[1] * q[0] + e[5] * q[1] + e[9] * q[2] + e[13])))
        low = Math.min(low, y); if (y < 0.012) down[l]++
        if (!c.quad) { const [h, k, a] = ['hip', 'knee', 'foot'].map((s) => new Vector3().setFromMatrixPosition(w[J(`${s}_${l}`)])); knee = Math.max(knee, a.sub(k).angleTo(k.clone().sub(h)) * D) }
      }
    }
    const n = to - from; assert.ok(low > -0.012, `${id} ${act}: 바닥을 ${(low * 100).toFixed(1)}cm 뚫음`)
    if (act === 'run') assert.ok(c.quad || knee < 150, `${id} run: 무릎 ${knee.toFixed(0)}°`) // 달리기는 원래의 역동적인 동작을 지킨다: 뚫거나 뒤집히지만 않으면 된다
    else if (c.quad) assert.ok(Math.abs(down.FL + down.FR - down.BL - down.BR) / 2 / n < 0.2 && legs.every((l) => down[l] > 0.15 * n), `${id} ${act}: 앞뒤 발 디딤 ${JSON.stringify(down)}/${n}`)
    else assert.ok(knee < 72, `${id} ${act}: 무릎 ${knee.toFixed(0)}°`)
  }
})

test('sitting, crouching, picking up and falling keep every two-legged character on the ground', { skip }, async () => {
  const { buildProject } = await import('../lib/anim3d/project.mjs'), { createEvaluator } = await import('../lib/anim3d/engine/stage.mjs'), { loadUniverse, universes } = await import('../lib/anim3d/engine/assets.mjs')
  const homes = ['noob', 'dad', 'son'].map((id) => [null, id]); for (const [u, v] of Object.entries(universes())) if (u !== 'globloani') for (const id of Object.keys(loadUniverse(`${u}@${v}`).masters.characters)) if (!homes.some(([, x]) => x === id)) homes.push([`${u}@${v}`, id])
  for (const [universe, id] of homes) {
    const act = (action, duration) => ({ actor: id, do: 'action', action, duration })
    const b = buildProject({ masterVersion: V, plan: { schema: 'globloani.plan/1', ...(universe ? { universe } : {}), meta: { id: 'g', title: 'g' }, background: 'park', world: { look: 'cinema', acting: 'full', film: 'cinematic' }, cast: [{ id, character: id, pos: [-0.8, 1.2], yaw: 90 }], props: [{ id: 'ball', asset: 'ball', pos: [0.2, 0, 1.2] }], scenes: [{ id: 'a', beat: 'action', note: 'x', camera: { preset: 'full_side', subjects: [id] }, steps: [act('sit', 2.2), act('standup', 1.7), { actor: id, do: 'pick', prop: 'ball' }, { actor: id, do: 'drop' }, act('fall', 1.8)] }] } })
    if (!b.ok && /UNIVERSE|QUAD|HANDS|HUMAN/.test(b.errors[0].code)) continue
    const human = b.ok && createEvaluator(b.scene, b.assets.masters, b.assets.registry); if (!human || !human.chars[id].rig?.natural) continue
    const m = human.chars[id].master, clips = b.scene.actors[0].clips, y = (w, test) => Math.min(...m.parts.filter(test).flatMap((p) => { const e = w[p.joint].elements; return p.points.map((q) => e[1] * q[0] + e[5] * q[1] + e[9] * q[2] + e[13]) })), foot = (p) => /_m_foot_/.test(p.name), at = (t) => human.actor(id, Math.round(t * 30)).world
    for (const k of clips.filter((c) => /^(sit|crouch|putdown)$/.test(c.action))) for (let t = k.t0 + 0.4; t < k.t1 - 0.3; t += 0.2) { const h = y(at(t), foot); assert.ok(h > -0.012 && h < 0.03, `${id} ${k.action} ${t.toFixed(1)}초: 발이 ${(h * 100).toFixed(1)}cm 떠 있음`) }
    const fall = clips.find((c) => c.action === 'fall'), w = at(fall.t0 + 1.5), seat = y(w, (p) => /_m_(pelvis|thigh|torso)/.test(p.name)); assert.ok(seat < 0.05 && seat > -0.02, `${id} 넘어짐: 몸이 ${(seat * 100).toFixed(1)}cm 떠 있음`)
  }
})

test('stopping sets the trailing foot down once: it never hangs in the air or snaps back', () => {
  for (const [name, rig] of Object.entries(RIGS)) for (let stop = 40; stop < 60; stop += 3) {
    const v = Math.sqrt(rig.len / 0.67), rows = Array.from({ length: 110 }, (_, i) => ({ speed: v * Math.max(0, Math.min(1, 1 - (i - stop) / 14)), want: v }))
    planSteps(rows, (f) => (f < stop + 5 ? 'walk' : null), rig, 30)
    let s = 0; const foot = { L: [], R: [] }
    rows.forEach((r, i) => { s += r.speed / 30; if (i > stop && r.loco) for (const k of ['L', 'R']) foot[k].push([s + r.loco.legs[`gz${k}`], r.loco.legs[`gy${k}`]]) })
    for (const k of ['L', 'R']) {
      const l = foot[k]; for (let i = 1; i < l.length; i++) assert.ok(l[i][0] - l[i - 1][0] > -0.03 * rig.len, `${name} ${stop}: 발이 ${((l[i][0] - l[i - 1][0]) * 100).toFixed(1)}cm 되돌아감`)
      assert.ok(l.at(-1)[1] < 0.01, `${name} ${stop}: 멈춘 뒤 발이 ${(l.at(-1)[1] * 100).toFixed(1)}cm 떠 있음`)
    }
  }
})

test('bending is shared by pelvis and spine, hips go back over still feet, and idle hands rest on the floor', { skip }, async () => {
  const { buildProject } = await import('../lib/anim3d/project.mjs'), { createEvaluator } = await import('../lib/anim3d/engine/stage.mjs')
  for (const [universe, id, background] of [[null, 'noob', 'park'], [null, 'dad', 'park'], ['starwood@1.0.0', 'luna', 'witch_glade']]) {
    const act = (action, duration) => ({ actor: id, do: 'action', action, duration })
    const b = buildProject({ masterVersion: V, plan: { schema: 'globloani.plan/1', ...(universe ? { universe } : {}), meta: { id: 'g', title: 'g' }, background, world: { look: 'cinema', acting: 'full', film: 'cinematic' }, cast: [{ id, character: id, pos: [0, 1.2], yaw: 90 }], props: [], scenes: [{ id: 'c1', camera: { preset: 'full_side', subjects: [id] }, beat: 'action', note: 'x', steps: [act('bow', 1.8), act('sit', 2), act('standup', 1.6), act('fall', 1.8), act('getup', 2)] }] } })
    if (!b.ok && universe && b.errors.some((e) => /UNIVERSE/.test(e.code))) continue
    assert.ok(b.ok, `${id}: ${JSON.stringify(b.errors)}`)
    const ev = createEvaluator(b.scene, b.assets.masters, b.assets.registry), m = ev.chars[id].master, clips = Object.fromEntries(b.scene.actors[0].clips.map((c) => [c.action, c])), J = (s) => `${m.prefix}_j_${s}`
    const at = (t) => ev.actor(id, Math.round(t * 30)).world, pos = (w, s) => new Vector3().setFromMatrixPosition(w[J(s)]), up = (w, s) => { const e = w[J(s)].elements; return new Vector3(e[4], e[5], e[6]).angleTo(new Vector3(0, 1, 0)) * D }
    const low = (w, test) => Math.min(...m.parts.filter((p) => test.test(p.joint) && !/_wear_(cape|cloak|robe|skirt|dress|scarf)/.test(p.name)).flatMap((p) => { const e = w[p.joint].elements; return p.points.map((q) => e[1] * q[0] + e[5] * q[1] + e[9] * q[2] + e[13]) }))
    const stand = at(clips.bow.t0), bow = at(clips.bow.t0 + 0.9), lean = up(bow, 'torso')
    assert.ok(lean > 20 && up(bow, 'body') > 0.4 * lean, `${id}: 몸통 ${lean.toFixed(0)}° 골반 ${up(bow, 'body').toFixed(0)}°`)
    const e = stand[J('body')].elements, front = new Vector3(e[8], 0, e[10]).normalize(); assert.ok(pos(bow, 'body').sub(pos(stand, 'body')).dot(front) < -0.01, `${id}: 엉덩이가 뒤로`)
    for (const s of ['foot_L', 'foot_R']) assert.ok(pos(bow, s).distanceTo(pos(stand, s)) < 0.02, `${id}: 발이 움직임`)
    for (const [n, dt] of [['sit', 1.7], ['fall', 1.7]]) for (const s of ['L', 'R']) { const h = low(at(clips[n].t0 + dt), new RegExp(`_j_(wrist|hand|elbow)_${s}$`)); const arm = new RegExp(`_j_(wrist|hand|elbow)_${s}$`), short = low(stand, arm) - pos(stand, `shoulder_${s}`).y + pos(at(clips[n].t0 + dt), `shoulder_${s}`).y; assert.ok(h < Math.max(0.08, short + 0.05) && h > -0.03, `${id} ${n}: 손이 ${(h * 100).toFixed(0)}cm`) } // 다 펴도 닿지 않는 짧은 팔은 닿는 데까지
    for (let t = clips.getup.t0; t < clips.getup.t1; t += 1 / 15) { const h = low(at(t), /./); assert.ok(Math.abs(h) < 0.03, `${id} 일어나기 ${t.toFixed(2)}초: 몸이 ${(h * 100).toFixed(1)}cm`) }
  }
})
