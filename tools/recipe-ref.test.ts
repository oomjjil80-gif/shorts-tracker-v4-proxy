// G05 (07): a client's pinned catalog recipe version is verified by the server before any write or paid work.
// Free: real synced catalog copy, PGlite, memory blobs, no network. Run: node --import tsx --test tools/recipe-ref.test.ts
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createTestDb } from './testDb.js'
import { createJobStore } from '../lib/jobs/store.js'
import { createBlockStore } from '../lib/jobs/blockStore.js'
import { createJobsHttp } from '../lib/jobs/http.js'
import { createMemoryBlobStore, sha256 } from '../lib/jobs/blobs.js'
import { sourceRightsPath } from '../lib/jobs/sourcePublication.js'
import { recipeRefError } from '../lib/jobs/recipeRef.js'
import { RECIPES } from '../lib/jobs/recipes.js'
import { PROFILES } from '../lib/jobs/profiles.js'
import { readSyncedProductionRecipes } from '../lib/production-recipes/readCatalog.mjs'

const PLAN = JSON.parse(await readFile(new URL('./fixtures/approved-cheese-plan.json', import.meta.url), 'utf8'))
const PNG1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
const panelBytes = (n: number) => Buffer.concat([PNG1, Buffer.from(`storyboard-panel-${String(n).padStart(2, '0')}`)])
const scenes = PLAN.steps[0].config.script.sections.map((x: any) => x.scenes[0])
const { catalog } = await readSyncedProductionRecipes()
const refOf = (id: string, version = 1) => ({ recipeId: id, recipeVersion: version, bindingHash: (catalog as any).versions[`recipe/${id}@${version}`] })
const LONG = refOf('odd-creative-longform'), CARD = refOf('odd-cardnews'), SOURCE = refOf('source-animal-short')
const SPEC = { profile: 'senior_longform', recipe: 'longform_script_approval' }

test('every server-job route in the synced catalog names an existing profile and an enforced recipe bound to it', async () => {
  const versions = Object.keys((catalog as any).versions).filter((k) => k.startsWith('recipe/'))
  assert.ok(versions.length >= 3)
  for (const key of versions) {
    const [id, version] = key.slice('recipe/'.length).split('@')
    const route = (catalog as any).resolveSaved(refOf(id, Number(version))).binding.recipe.routes['server-job']
    if (!route) continue
    assert.ok(route.profile in PROFILES, `${id}: profile`)
    assert.equal(RECIPES[route.recipe]?.enforced, true, `${id}: enforced recipe`)
    assert.ok(RECIPES[route.recipe].profiles.includes(route.profile), `${id}: recipe is meant for the profile`)
  }
})

test('recipeRefError accepts only the exact registered server-job version for this profile and recipe', async () => {
  assert.equal(await recipeRefError(LONG, SPEC.profile, SPEC.recipe), null)
  assert.match((await recipeRefError({ ...LONG, bindingHash: 'f'.repeat(64) }, SPEC.profile, SPEC.recipe))!, /hash-mismatch/)
  assert.match((await recipeRefError({ ...LONG, recipeVersion: 2 }, SPEC.profile, SPEC.recipe))!, /unknown-version/)
  assert.match((await recipeRefError({ ...LONG, recipeId: 'nope' }, SPEC.profile, SPEC.recipe))!, /not a registered version/)
  assert.match((await recipeRefError(LONG, 'wisdom_longform', SPEC.recipe))!, /runs profile senior_longform/)
  assert.match((await recipeRefError(LONG, SPEC.profile, 'wisdom_shorts_script_approval'))!, /runs recipe longform_script_approval/)
  assert.match((await recipeRefError(LONG, SPEC.profile, undefined))!, /runs recipe/)
  assert.match((await recipeRefError(CARD, SPEC.profile, SPEC.recipe))!, /not a server-job route/)
  assert.match((await recipeRefError(SOURCE, 'source_shorts', undefined))!, /not a server-job route/)
  assert.match((await recipeRefError({ ...LONG, extra: 1 }, SPEC.profile, SPEC.recipe))!, /must be \{recipeId/)
  assert.match((await recipeRefError('x', SPEC.profile, SPEC.recipe))!, /must be an object/)
  assert.match((await recipeRefError(null, SPEC.profile, SPEC.recipe))!, /must be an object/)
  assert.match((await recipeRefError(LONG, SPEC.profile, SPEC.recipe, async () => { throw new Error('x') }))!, /unavailable/)
})

test('HTTP job_create: a verified pin creates the same Job as the legacy request; a bad pin is refused with no Job and no blob write', async () => {
  const db = await createTestDb(), store = createJobStore(db), blocks = createBlockStore(db), blobs = createMemoryBlobStore()
  for (const [i, sc] of scenes.entries()) { assert.equal(sha256(panelBytes(i + 1)), sc.panel.sha256); await blobs.putBytes(sc.panel.ref, panelBytes(i + 1), 'image/png') }
  let writes = 0; const put = blobs.putJson.bind(blobs); blobs.putJson = (async (...a: any[]) => { writes++; return (put as any)(...a) }) as any
  const call = async (input: Record<string, unknown>, key: string, profile = 'senior_longform') => {
    let status = 0, json: any
    await createJobsHttp({ getStore: async () => store, getBlocks: async () => blocks, blobs })({ method: 'POST', headers: { 'x-sync-key': 'k'.repeat(32) }, query: {}, body: { taskType: 'job_create', profile, idempotencyKey: key, budgetUsd: 10, input: { kind: 'text', text: `${PLAN.title} — 요약`, targetSeconds: 120, recipe: 'longform_script_approval', productionPlan: PLAN, ...input } } } as any, { setHeader() {}, status(c: number) { status = c; return this }, json(x: any) { json = x } } as any)
    return { status, json }
  }
  const jobs = async () => ((await db.query('SELECT count(*)::int AS n FROM production_jobs')).rows[0] as any).n
  const bad = [
    ['hash', { recipeRef: { ...LONG, bindingHash: '0'.repeat(64) } }, 'senior_longform'],
    ['card route', { recipeRef: CARD }, 'senior_longform'],
    ['wrong profile', { recipeRef: LONG }, 'wisdom_longform'],
    ['shape', { recipeRef: 'odd-creative-longform' }, 'senior_longform'],
  ] as const
  for (const [name, input, profile] of bad) {
    const before = writes
    const r = await call(input as any, `idem-ref-bad-${name.replace(' ', '')}`, profile)
    assert.equal(r.status, 400, `${name}: ${JSON.stringify(r.json)}`)
    assert.equal(await jobs(), 0, `${name}: no Job`); assert.equal(writes, before, `${name}: no blob write`)
  }
  const legacy = await call({}, 'idem-ref-approved-1'); assert.equal(legacy.status, 201, JSON.stringify(legacy.json))
  const pinned = await call({ recipeRef: LONG }, 'idem-ref-approved-1'); assert.equal(pinned.status, 200, JSON.stringify(pinned.json)); assert.equal(pinned.json.created, false)
  assert.equal(pinned.json.job.id, legacy.json.job.id, 'same approved plan and key → same Job (no duplicate paid work)')
  assert.equal(await jobs(), 1)
  assert.equal((await blocks.bindingOf(legacy.json.job.id))!.recipeId, 'longform_script_approval', 'the existing enforced recipe still gates the job')
})

test('source-set intake is closed by default and requires an exact recipe, all rights and one cost approval', async () => {
  const flag = process.env.TRACKER_SOURCE_SET_AUTO
  const db = await createTestDb(), store = createJobStore(db), blocks = createBlockStore(db), blobs = createMemoryBlobStore()
  const syncKey = 'fixture-source-set'.repeat(3), ws = sha256(syncKey)
  const ids = ['src_fixture_set01', 'src_fixture_set02']
  const recipeRef = refOf('source-explainer-short', 2)
  const call = async (input: any = {}) => {
    let status = 0, data: any
    await createJobsHttp({ getStore: async () => store, getBlocks: async () => blocks, blobs,
      sourceDetails: async id => ids.includes(id) ? { sha256: sha256(id) } : null,
    })({
      method: 'POST', headers: { 'x-sync-key': syncKey }, query: {},
      body: { taskType: 'job_create', profile: 'source_shorts', sourceAssetId: ids[0],
        idempotencyKey: 'source-set-fixture', budgetUsd: 2, input: { sourceAssetIds: ids, recipeRef, ...input } }
    } as any, { setHeader() {}, status(code: number) { status = code; return this }, json(out: any) { data = out } } as any)
    return { status, data }
  }
  try {
    delete process.env.TRACKER_SOURCE_SET_AUTO
    assert.equal((await call()).status, 400)
    process.env.TRACKER_SOURCE_SET_AUTO = '1'
    assert.equal((await call({ recipeRef: refOf('source-explainer-short') })).status, 400)
    assert.equal((await call({ sourceAssetIds: [ids[0], ids[0]] })).status, 400)
    const permission = { status: 'permission', creator: 'Fixture', scope: 'fixture use', evidence: 'fixture grant', permitsPublication: true }
    await blobs.putJson(sourceRightsPath(ws, ids[0]), permission)
    assert.equal((await call()).status, 400)
    assert.equal((await store.listJobs(ws)).length, 0)
    await blobs.putJson(sourceRightsPath(ws, ids[1]), permission)
    const quote = await call()
    assert.equal(quote.status, 402)
    assert.equal(await store.getJobByIdempotencyKey(ws, 'source-set-fixture'), null)
    const approved = { approvalId: quote.data.approval.approvalId, approvedUsd: quote.data.estimate.usd, costApproved: true }
    assert.equal((await call({ ...approved, approvedUsd: 0.1 })).status, 402)
    const started = await call(approved)
    assert.equal(started.status, 201, JSON.stringify(started.data))
    const job = await store.getJob(started.data.job.id)
    assert.equal(job?.stage, 'ANALYZE')
    assert.deepEqual(await blobs.getJson(job!.planRef!), {
      schema: 'source-set-input/1', workspaceId: ws, sourceAssetIds: ids, sha256BySource: Object.fromEntries(ids.map(id => [id, sha256(id)])), recipeRef
    })
    assert.equal((await blocks.bindingOf(job!.id))?.recipeId, 'source_explainer_auto')
    assert.equal((await call(approved)).data.job.id, job!.id)
    assert.equal((await store.listJobs(ws)).length, 1)
    // The recipe survives replacement of the intake blob with a compiled plan.
    await db.query("UPDATE production_jobs SET status='WAITING_USER', wait_reason='BUDGET', plan_ref='plans/compiled.json' WHERE id=$1", [job!.id])
    await assert.rejects(store.resumeJob({ jobId: job!.id, workspaceId: ws, budgetUsd: 2.01 }), { code: 'BUDGET_APPROVAL_REQUIRED' })
    assert.equal((await store.getJob(job!.id))?.budgetUsd, 2)
    assert.equal((await store.resumeJob({ jobId: job!.id, workspaceId: ws, budgetUsd: 2 })).status, 'QUEUED')

  } finally {
    if (flag === undefined) delete process.env.TRACKER_SOURCE_SET_AUTO
    else process.env.TRACKER_SOURCE_SET_AUTO = flag
  }
})
