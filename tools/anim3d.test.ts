// 3D 애니메이션 Job: 플래그·소유·승인·중복·취소·복구. 캐릭터 자산은 비공개라 저장소에 없으므로, 실제 계산·렌더 검사는 자산이 있는 곳에서만 돈다.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { createMemoryBlobStore, sha256 } from '../lib/jobs/blobs.js'
import { createJobStore } from '../lib/jobs/store.js'
import { createJobsHttp } from '../lib/jobs/http.js'
import { anim3dAllowed, anim3dAssets, anim3dHttp, anim3dMonthly, anim3dQuote, assetFilePath, anim3dState, anim3dUniverses, renderWorkers } from '../lib/jobs/anim3d.js'
import { firstStage, nextStage } from '../lib/jobs/pipeline.js'
import { parseFillDirectionsInput, fillDirectionsPrompt, pickAnim3dPlan } from '../lib/story/sceneDirection.js'
import { runOnce } from '../worker/runJob.js'
import { createTestDb } from './testDb.js'

const ASSETS = fileURLToPath(new URL('../poc/anim-engine/assets', import.meta.url))
const hasAssets = existsSync(ASSETS + '/env/registry.json')
const KEY = 'k'.repeat(32), ws = sha256(KEY)
const setEnv = (e: Record<string, string>) => { for (const k of ['ANIM3D_MODE', 'ANIM3D_WORKER', 'ANIM3D_ASSETS_DIR', 'ANIM3D_TIMEOUT_MS', 'ANIM3D_MAX_MB']) delete process.env[k]; Object.assign(process.env, e) }
const ON = { ANIM3D_MODE: 'test', ANIM3D_WORKER: 'on', ANIM3D_ASSETS_DIR: ASSETS }

async function world() {
  const db = await createTestDb(), store = createJobStore(db), blobs = createMemoryBlobStore()
  const handler = createJobsHttp({ getStore: async () => store, blobs } as any)
  const post = async (body: any, key = KEY) => {
    let status = 200, data: any
    const res: any = { setHeader() { return res }, status(s: number) { status = s; return res }, json(d: any) { data = d; return res }, type() { return res }, send(d: any) { data = d; return res } }
    await handler({ method: 'POST', headers: { 'x-sync-key': key }, body, query: {} } as any, res)
    return { status, data }
  }
  const save = async (anim3d: any, extra: any = {}) => {
    const ep = { id: 'ep1', productionMasterBrief: { episodeExtensions: { globloAni: { productionType: 'globloani-silent-comedy' } } }, anim3d, ...extra }
    const header = Buffer.from(JSON.stringify({ episodes: [ep], assets: [] })), prefix = Buffer.from('SPB1    ')
    prefix.writeUInt32LE(header.length, 4)
    const bytes = Buffer.concat([prefix, header]), revision = sha256(bytes).slice(0, 12), slot = 'u' + sha256(bytes).slice(0, 32)
    await blobs.putJson(`tracker-sync/${ws}/episodes/ep1.json`, { episodeId: 'ep1', revision, activeSlot: slot, byteLength: bytes.length }, { overwrite: true })
    await blobs.putBytes(`tracker-sync/${ws}/episodes/ep1/${slot}/chunk-0.bin`, bytes, 'application/octet-stream')
    return revision
  }
  const work = (anim3d: boolean, heartbeatMs?: number) => runOnce({ store, blobs, workerId: 'w1', anim3d, heartbeatMs, executors: [{ stage: 'RENDER', estimateUsd: () => 0, inputHash: () => 'x', run: async () => ({ outputRef: 'other' }) }], resolveSourceAsset: async () => { throw new Error('unused') } })
  return { db, store, blobs, post, save, work }
}
const plan = (name = 'smile') => ({
  schema: 'globloani.plan/1', meta: { id: 't', title: 't' }, background: 'house_yard',
  cast: [{ id: 'noob', character: 'noob', pos: [-0.8, 0.3], yaw: 40 }, { id: 'gubby', character: 'gubby', pos: [0.8, 0.4], yaw: -30 }],
  scenes: [{ id: 'a', beat: 'setup', steps: [{ actor: 'noob', do: 'action', action: 'wave', duration: 1.5 }] }, { id: 'b', beat: 'action', camera: { preset: 'upper_body', subjects: ['gubby'] }, sfx: [{ name: 'pop' }], steps: [{ actor: 'gubby', do: 'expression', name, duration: 0.6 }] }],
})

test('flag is off by default, needs rights in production and never runs test mode there', async () => {
  assert.equal(anim3dState({}).enabled, false)
  assert.equal(anim3dState({ ANIM3D_MODE: 'on' }).enabled, false)
  assert.equal(anim3dState({ ANIM3D_MODE: 'on', ANIM3D_RIGHTS_CONFIRMED: 'yes' }).enabled, true)
  // 권리를 확인한 세계관만 먼저 열기: GlobloAni 는 이름을 적어도 전체 권리 확인 전에는 열리지 않는다
  assert.equal(anim3dState({ ANIM3D_MODE: 'on', ANIM3D_UNIVERSES: 'starwood' }).enabled, true)
  assert.equal(anim3dState({ ANIM3D_MODE: 'on', ANIM3D_UNIVERSES: 'globloani' }).enabled, false)
  assert.deepEqual(anim3dUniverses({ ANIM3D_MODE: 'on', ANIM3D_UNIVERSES: 'globloani, starwood' }), ['starwood'])
  assert.deepEqual(anim3dUniverses({ ANIM3D_MODE: 'on', ANIM3D_UNIVERSES: 'globloani,starwood', ANIM3D_RIGHTS_CONFIRMED: 'yes' }), ['globloani', 'starwood'])
  assert.equal(anim3dUniverses({ ANIM3D_MODE: 'test' }), undefined)
  assert.equal(anim3dState({ ANIM3D_MODE: 'test', RAILWAY_ENVIRONMENT_NAME: 'production' }).enabled, false)
  assert.equal(anim3dState({ ANIM3D_MODE: 'on', ANIM3D_RIGHTS_CONFIRMED: 'yes', ANIM3D_ASSETS_PACK: 'test-1' }).enabled, false) // 시험용 자산은 운영에서 쓰지 않는다
  setEnv({})
  const w = await world()
  assert.equal((await w.post({ taskType: 'job_anim3d_check', probe: true })).data.enabled, false)
  for (const taskType of ['job_anim3d_check', 'job_anim3d', 'job_anim3d_status']) assert.equal((await w.post({ taskType, projectId: 'ep1', approvalHash: 'a'.repeat(64), plan: plan() })).data.error.code, 'ANIM3D_DISABLED')
})

test('in production only listed workspaces reach 3D assets or start a render', async () => {
  const mine = 'a'.repeat(64), other = 'b'.repeat(64), on = { ANIM3D_MODE: 'on', ANIM3D_RIGHTS_CONFIRMED: 'yes' }
  assert.equal(anim3dAllowed(mine, on), false, '목록이 없으면 아무도 쓰지 못한다')
  assert.equal(anim3dAllowed(mine, { ...on, ANIM3D_WORKSPACES: 'aaaa' }), false, '짧은 코드는 무시한다')
  const env = { ...on, ANIM3D_WORKSPACES: ` ${mine.slice(0, 16)} , ${'c'.repeat(16)}` }
  assert.equal(anim3dAllowed(mine, env), true); assert.equal(anim3dAllowed(other, env), false)
  assert.equal(anim3dAllowed(other, { ANIM3D_MODE: 'test' }), true)
  assert.equal(anim3dAllowed(other, { ANIM3D_MODE: 'test', RAILWAY_ENVIRONMENT_NAME: 'anim3d-test' }), false, '인터넷에 열린 시험 서버도 목록이 있어야 한다')
  const fail = async () => assert.fail('허용되지 않은 작업공간은 저장소에 닿지 않는다')
  const probe: any = await anim3dHttp(fail as any, {} as any, other, { taskType: 'job_anim3d_check', probe: true }, undefined, env)
  assert.equal(probe.enabled, false); assert.match(probe.message, /b{16}/)
  for (const taskType of ['job_anim3d_check', 'job_anim3d', 'job_anim3d_status', 'job_anim3d_download']) await assert.rejects(anim3dHttp(fail as any, {} as any, other, { taskType, guide: true }, undefined, env), /허용되지/)
})

test('worker count follows CPU and memory; the quote never promises zero cost', () => {
  assert.equal(renderWorkers({}, { cpus: 8, availableMb: 16000 }).workers, 1)
  assert.equal(renderWorkers({ ANIM3D_RENDER_WORKERS: '4' }, { cpus: 4, availableMb: 16000 }).workers, 2)
  assert.equal(renderWorkers({ ANIM3D_RENDER_WORKERS: '4' }, { cpus: 8, availableMb: 2000 }).workers, 1)
  assert.equal(renderWorkers({}, { cpus: 2, availableMb: 900 }).enough, false)
  assert.deepEqual([4, 8].map((cpus) => renderWorkers({ ANIM3D_RENDER_WORKERS: '4' }, { cpus, availableMb: 16000 }, true).workers), [1, 2], 'studio 는 작업자마다 3코어')
  // 실측 최대 3.6GB(별빛 숲 1080p)보다 넉넉하고, 남은 메모리가 적으면 그 안에서 멈춘다
  assert.ok(renderWorkers({}, { cpus: 4, availableMb: 16000 }, true).maxMb >= 4000 && renderWorkers({}, { cpus: 4, availableMb: 3000 }, true).maxMb <= 2700 && !renderWorkers({}, { cpus: 4, availableMb: 1700 }, true).enough)
  assert.ok(anim3dQuote(600).usd >= 0.01)
  assert.ok(anim3dQuote(600, true).seconds > anim3dQuote(600).seconds)
  assert.ok(anim3dQuote(600, true, true).seconds > anim3dQuote(600, true).seconds)
  const [preview, standard, final] = (['preview', 'standard', 'final'] as const).map((quality) => anim3dQuote(600, true, true, { quality }))
  assert.ok(preview.seconds < standard.seconds && standard.seconds < final.seconds)
  assert.equal(final.aiUsd, 0)
  const fix = anim3dQuote(100, true, true, { allFrames: 600 })
  assert.ok(fix.serverUsd < final.serverUsd / 3 && fix.storageMb === final.storageMb, 'only the CUTs left to draw are charged')
  assert.ok(anim3dQuote(600, true, true, { software: true }).seconds > final.seconds * 2)
  assert.deepEqual(anim3dMonthly(600, true, true).months.map((m) => m.videos), [50, 100, 150])
})

test('existing workers never claim a 3D job and a 3D worker takes other jobs first', async () => {
  const w = await world()
  assert.equal(firstStage('tracker_anim3d', true), 'RENDER')
  assert.equal(nextStage('tracker_anim3d', 'RENDER'), null)
  const mk = (profile: string, key: string) => w.store.createJob({ workspaceId: ws, profile, sourceAssetId: 's', idempotencyKey: key, planRef: 'p', budgetUsd: 1 })
  const three = (await mk('tracker_anim3d', 'k1')).job
  assert.deepEqual(await w.work(false), { ran: false })
  assert.equal(await w.store.nextClaimAt(['RENDER']), null)
  assert.ok(await w.store.nextClaimAt(['RENDER'], true))
  const other = (await mk('source_shorts', 'k2')).job
  await w.db.query(`UPDATE production_jobs SET stage='RENDER' WHERE id=$1`, [other.id])
  assert.equal((await w.store.claimJob({ workerId: 'w', stages: ['RENDER'], anim3d: true }))?.id, other.id)
  assert.equal((await w.store.claimJob({ workerId: 'w', stages: ['RENDER'], anim3d: true }))?.id, three.id)
  assert.equal((await w.store.listJobs(ws, 10)).some((j) => j.id === three.id), false)
})

test('private asset pack is verified file by file and one stored file serves every pack', async () => {
  setEnv({})
  const blobs = createMemoryBlobStore(), file = Buffer.from(`glb ${process.pid} ${Date.now()}`), light = Buffer.from('baked light') // 내용이 매번 달라야 앞 실행의 임시 캐시를 읽지 않는다
  const files = [{ path: 'env/a.glb', sha256: sha256(file) }, { path: 'env/studio/room.e5', sha256: sha256(light) }, { path: 'env/copy/a.glb', sha256: sha256(file) }]
  await blobs.putJson('anim3d/masters/p1/manifest.json', { files })
  await blobs.putBytes(assetFilePath('env/a.glb', sha256(file)), file, 'model/gltf-binary')
  await assert.rejects(anim3dAssets(blobs, { ANIM3D_ASSETS_PACK: 'p1' }), /손상/) // 구운 조명이 빠진 묶음은 쓰지 않는다
  await blobs.putBytes(assetFilePath('env/studio/room.e5', sha256(light)), light, 'application/octet-stream')
  const dir = await anim3dAssets(blobs, { ANIM3D_ASSETS_PACK: 'p1' })
  for (const f of files) assert.equal(sha256(readFileSync(`${dir}/${f.path}`)), f.sha256)
  assert.equal(blobs.binaries.size, 2)
})

test('asset import takes only the exact pack named by the server and never opens by itself', async () => {
  const blobs = createMemoryBlobStore(), ws = 'a'.repeat(64), a = Buffer.from('model a'), b = Buffer.from('light b')
  const manifest = JSON.stringify({ schema: 'anim3d-pack/1', files: [{ path: 'env/a.glb', sha256: sha256(a) }, { path: 'env/room.e5', sha256: sha256(b) }] })
  const env = { ANIM3D_MODE: 'on', ANIM3D_RIGHTS_CONFIRMED: 'yes', ANIM3D_WORKSPACES: ws.slice(0, 16), ANIM3D_ASSETS_PACK: 'prod-1', ANIM3D_ASSETS_SHA256: sha256(manifest) }
  const send = (input: any, e: any = env, who = ws): Promise<any> => anim3dHttp((() => assert.fail('DB 를 쓰지 않는다')) as any, blobs, who, { taskType: 'job_anim3d_asset', ...input }, undefined, e)
  await assert.rejects(send({ manifest }, { ...env, ANIM3D_ASSETS_SHA256: '' }), /닫혀/)
  await assert.rejects(send({ manifest }, env, 'b'.repeat(64)), /허용되지/)
  await assert.rejects(send({ path: 'env/a.glb', data: a.toString('base64') }), /먼저/)
  await assert.rejects(send({ manifest: manifest + ' ' }), /다른 목록/)
  assert.deepEqual(await send({ manifest }), { missing: 2, registered: false })
  await assert.rejects(send({ path: 'env/a.glb', data: Buffer.from('other').toString('base64') }), /없는 파일/)
  await send({ path: 'env/a.glb', data: a.toString('base64') })
  assert.equal((await send({ manifest })).registered, false)
  await send({ path: 'env/room.e5', data: b.toString('base64') })
  assert.deepEqual(await send({ manifest }), { missing: 0, registered: true })
  assert.deepEqual(await blobs.getJson('anim3d/masters/prod-1/manifest.json'), JSON.parse(manifest))
})

test('every shader switch the studio look reads is one the renderer defines', () => {
  const read = (f: string) => readFileSync(new URL(`../lib/anim3d/three/${f}`, import.meta.url), 'utf8')
  const look = read('look.js') + read('cinema.js'), used = [...(look + read('studio.js')).matchAll(/#ifdef ([A-Z]+)\b/g)].map((m) => m[1]).filter((n) => n !== 'OPAQUE') // three.js 가 켜는 것
  for (const name of new Set(used)) assert.ok(new RegExp(`\\b${name}: |defines\\.${name}\\b`).test(look + read('studio.js')), `${name} 을 켜는 곳이 없다`)
})

test('the existing director call can carry a 3D plan; without it nothing changes', () => {
  const scenes = [{ label: '자랑', narration: '', prompt: '' }]
  assert.ok('error' in parseFillDirectionsInput({ scenes, targets: [1] }))
  const p = parseFillDirectionsInput({ scenes, targets: [1], anim3d: { guide: '목록만 사용' } }) as any
  assert.match(fillDirectionsPrompt(p), /anim3dPlanJson[\s\S]*목록만 사용/)
  assert.doesNotMatch(fillDirectionsPrompt({ ...p, anim3dGuide: undefined }), /3D/)
  assert.deepEqual(pickAnim3dPlan({ anim3dPlanJson: '{"unsupported":["비행"]}' }), { unsupported: ['비행'] })
  assert.ok('error' in pickAnim3dPlan({ anim3dPlanJson: 'x' }))
  assert.deepEqual(pickAnim3dPlan({ anim3dPlanJson: '{"schema":"globloani.plan/1"}' }), { plan: { schema: 'globloani.plan/1' } })
})

test('ball stays off the face, bystanders are not cut at the edge, three people indoors do not collide', { skip: hasAssets ? false : '비공개 자산 없음', timeout: 120_000 }, async () => {
  setEnv(ON)
  const { buildProject } = await import(new URL('../lib/anim3d/project.mjs', import.meta.url).href)
  const issues = (story: string) => {
    const made = buildProject({ story, masterVersion: '1.7.0-rc1', precheck: true })
    assert.equal(made.ok, true, JSON.stringify(made.errors))
    return { made, codes: made.summary.cuts.flatMap((c: any) => (c.issues ?? []).map((i: any) => `${i.level}:${i.code}`)) }
  }
  const park = issues('제목: 공\n길이: 15~20초.\n장소: 공원.\n등장인물: NOOB, GUBBY, BLACK.\n스토리:\n구비가 공원에서 공을 가지고 놀고 있다.\n블랙이 공을 빼앗으려 한다.\n뉴비가 구비를 도와준다.\n블랙은 균형을 잃고 넘어지고, 뉴비와 구비는 기뻐한다.')
  assert.deepEqual(park.codes.filter((c: string) => /BALL|OCCLUDED|EDGE|^fix/.test(c)), [])
  // 결말의 구경꾼은 빼거나 온전히 담는다(가장자리에 걸치지 않는다)
  const last = park.made.scene.camera.shots.at(-1)
  assert.ok(last.hide?.includes('black') || last.subjects.includes('black'), JSON.stringify(last))
  const home = issues('제목: 케이크\n눈 오는 겨울 밤, 거실에서 아들이 케이크를 먹으려 한다. 아빠가 몰래 다가와 케이크를 빼앗아 도망간다. 아들은 엉엉 울고, 엄마가 아빠를 혼낸다. 아빠는 사과하며 아들에게 케이크를 돌려준다. 모두 웃는다.')
  assert.deepEqual(home.codes.filter((c: string) => c.startsWith('fix')), [])
})

test('check → approve → render → edit → recover', { skip: hasAssets ? false : '비공개 자산 없음', timeout: 600_000 }, async (t) => {
  setEnv(ON)
  const w = await world()
  const check = async (body: any) => (await w.post({ taskType: 'job_anim3d_check', ...body })).data
  const approve = async (source: any) => {
    const c = await check(source)
    assert.equal(c.valid, true, JSON.stringify(c.errors))
    const hash = c.summary.approvalHash as string
    return { hash, summary: c.summary, cloudRevision: await w.save({ ...source, approval: { hash, at: 'now' } }) }
  }
  const start = async (a: any, extra: any = {}) => {
    const body = { taskType: 'job_anim3d', projectId: 'ep1', approvalHash: a.hash, cloudRevision: a.cloudRevision, ...extra }
    const q = await w.post(body)
    if (q.status !== 402) return q
    return w.post({ ...body, costApproved: true, approvedUsd: q.data.estimate.usd, approvalId: q.data.approval.approvalId })
  }
  const status = async (hash: string, run?: number) => (await w.post({ taskType: 'job_anim3d_status', projectId: 'ep1', approvalHash: hash, ...(run ? { run } : {}) })).data
  let first: any, firstCuts: any

  await t.test('invalid values are explained, never rendered', async () => {
    const c = await check({ plan: plan('laughing') })
    assert.equal(c.valid, false)
    assert.equal(c.errors[0].code, 'UNKNOWN_EXPRESSION')
    assert.equal((await check({ plan: { ...plan(), cast: [{ id: 'noob', character: 'noob@9.9.9' }] } })).errors[0].code, 'UNKNOWN_MASTER')
    assert.equal((await check({ plan: { ...plan(), scenes: [{ steps: [{ actor: 'noob', do: 'wait', duration: 1e9 }] }] } })).errors[0].code, 'BAD_PARAM')
    assert.equal((await check({ plan: plan(), ops: [{ type: 'expression', actor: 'nobody', t: 0, name: 'smile' }] })).errors[0].code, 'BAD_OPS')
  })
  await t.test('a story is directed for free: the answer carries the plan to save, its checks and no job', async () => {
    const c = await check({ story: '제목: 공 선물\n공원에서 뉴비가 구비에게 공을 준다. 구비가 공을 가지고 논다. 둘이 함께 기뻐한다.' })
    assert.equal(c.valid, true, JSON.stringify(c.errors))
    assert.equal(c.plan.schema, 'globloani.plan/1')
    assert.equal(c.summary.cuts.length, c.plan.scenes.length)
    assert.equal((await check({ plan: c.plan })).summary.approvalHash, c.summary.approvalHash)
    assert.equal((await check({ story: '공룡이 달에서 춤춘다.' })).valid, false)
  })
  await t.test('automatic shots keep characters inside the safe area; a manual move that cuts one off is flagged, not blocked', async () => {
    const auto = await check({ plan: plan() })
    assert.deepEqual(auto.summary.cuts.map((c: any) => c.warn), [null, null])
    const zoomed = await check({ plan: plan(), ops: [{ type: 'camera', shot: 0, fill: 1.3 }] })
    assert.equal(zoomed.valid, true)
    assert.match(zoomed.summary.cuts[0].warn, /가장자리/)
  })
  await t.test('only the saved, approved project of this workspace can start a job', async () => {
    first = await approve({ plan: plan(), ops: [] })
    const body = { taskType: 'job_anim3d', projectId: 'ep1', approvalHash: first.hash, cloudRevision: first.cloudRevision }
    assert.equal((await w.post(body, 'z'.repeat(32))).data.error.code, 'ANIM3D_CLOUD_SNAPSHOT_REQUIRED')
    assert.equal((await w.post({ ...body, cloudRevision: 'old' })).data.error.code, 'ANIM3D_CLOUD_SNAPSHOT_REQUIRED')
    const forged = await w.save({ plan: plan('cry'), ops: [], approval: { hash: first.hash } })
    assert.equal((await w.post({ ...body, cloudRevision: forged })).data.error.code, 'ANIM3D_APPROVAL_CHANGED')
    first = await approve({ plan: plan(), ops: [] })
    assert.equal((await status(first.hash)).status, 'NOT_STARTED')
  })
  await t.test('one approval makes one job; repeated requests return it', async () => {
    const a = await start(first), b = await start(first)
    assert.equal(a.data.status, 'QUEUED')
    assert.equal(b.data.jobId, a.data.jobId)
    assert.equal((await start(first, { run: 2 })).data.error.code, 'JOB_BUSY')
    assert.deepEqual(await w.work(false), { ran: false })
  })
  await t.test('renders every CUT with exact frame counts', async () => {
    const out: any = await w.work(true)
    assert.equal(out.outcome, 'completed', JSON.stringify((await w.store.listStageRuns(out.jobId)).at(-1)?.error))
    const s = await status(first.hash)
    assert.equal(s.status, 'COMPLETE')
    assert.deepEqual(s.cuts.map((c: any) => [c.id, c.reused]), [['a', false], ['b', false]])
    const progress = await w.blobs.getJson<any>(`anim3d/${ws}/progress/${s.jobId}.json`)
    assert.deepEqual([progress.done, progress.frames], [2, progress.totalFrames])
    assert.ok(s.render.cpuSeconds > 0 && s.render.usd > 0)
    // 다 그린 연출은 다시 그릴 것이 없고, 다른 품질은 따로 그린다
    const c = await check({ plan: plan() })
    assert.deepEqual([c.estimates.final.cuts, c.estimates.standard.cuts], [[], ['a', 'b']])
    assert.equal((await w.post({ taskType: 'job_anim3d_status', projectId: 'ep1', approvalHash: first.hash, quality: 'standard' })).data.status, 'NOT_STARTED')
    assert.equal((await w.post({ taskType: 'job_anim3d_status', projectId: 'ep1', approvalHash: first.hash, quality: '4k' })).data.ok, false)
    assert.equal(s.cuts[1].from, s.cuts[0].to + 1)
    assert.equal(s.cuts[1].sfx[0].name, 'pop')
    firstCuts = s.cuts
    const mp4 = (await w.post({ taskType: 'job_anim3d_download', jobId: s.jobId, cutId: 'a' })).data
    assert.equal(sha256(mp4), s.cuts[0].sha256)
    assert.equal((await w.post({ taskType: 'job_anim3d_download', jobId: s.jobId, cutId: 'a' }, 'z'.repeat(32))).data.error.code, 'NOT_FOUND')
    assert.deepEqual(await w.work(true), { ran: false })
    assert.ok((await w.blobs.getJson(`anim3d/${ws}/scenes/${first.hash}.json`) as any)?.actors?.length, 'the approved scene is kept')
  })
  await t.test('an edit needs a new approval and re-renders only the changed CUT (a shot shared by both would change both)', async () => {
    const ops = [{ type: 'expression', actor: 'gubby', t: firstCuts[1].from / 30 + 0.4, name: 'surprise' }]
    const next = await approve({ plan: plan(), ops })
    assert.notEqual(next.hash, first.hash)
    assert.deepEqual((await check({ plan: plan(), ops })).estimates.final.cuts, ['b'], 'the quote counts only the changed CUT')
    assert.equal((await start(next)).data.status, 'QUEUED')
    assert.equal(((await w.work(true)) as any).outcome, 'completed')
    const s = await status(next.hash)
    assert.deepEqual(s.cuts.map((c: any) => c.reused), [true, false])
    assert.equal(s.cuts[0].sha256, firstCuts[0].sha256)
  })
  await t.test('cancel stops a running render and a retry continues it', async () => {
    const next = await approve({ plan: plan('cry'), ops: [{ type: 'expression', actor: 'noob', t: 0.3, name: 'happy' }] })
    const jobId = (await start(next)).data.jobId
    const running = w.work(true, 300)
    await new Promise((r) => setTimeout(r, 7000))
    await w.post({ taskType: 'job_cancel', jobId })
    assert.equal(((await running) as any).outcome, 'cancelled')
    assert.equal((await start(next)).data.status, 'CANCELLED')
    const again = await start(next, { run: 2 })
    assert.equal(again.data.status, 'QUEUED')
    assert.equal(((await w.work(true)) as any).outcome, 'completed')
    assert.equal((await status(next.hash, 2)).status, 'COMPLETE')
  })
  await t.test('time and memory limits fail the job without a partial result', async () => {
    for (const [env, code] of [[{ ANIM3D_TIMEOUT_MS: '3000' }, 'ANIM3D_TIMEOUT'], [{ ANIM3D_MAX_MB: '100' }, 'ANIM3D_MEMORY']] as const) {
      const next = await approve({ plan: plan('angry'), ops: [{ type: 'expression', actor: 'noob', t: 0.3, name: code === 'ANIM3D_TIMEOUT' ? 'sad' : 'tired' }] })
      assert.equal((await start(next)).data.status, 'QUEUED')
      setEnv({ ...ON, ...env })
      assert.equal(((await w.work(true)) as any).outcome, 'failed')
      setEnv(ON)
      const s = await status(next.hash)
      assert.equal(s.error.code, code)
      assert.equal(s.cuts, undefined)
    }
  })
})
