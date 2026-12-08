// 06 multi-source: the server pipeline pieces that exist today (compile identity, per-cut render, publication rights), with free
// ffmpeg lavfi sources. The new source set round trip uses a mocked semantic provider.
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runOk } from '../lib/media/ffmpeg.js'
import { cutSourceIds, renderPayload, UnsupportedManifestError } from '../lib/media/render.js'
import { compileJobPlan } from '../lib/tracker-core/jobCompile.js'
import { createMemoryBlobStore, putAddressed } from '../lib/jobs/blobs.js'
import { sourceRightsPath, verifiedSourcePublication } from '../lib/jobs/sourcePublication.js'
import { analyzeExecutor } from '../worker/stages/analyze.js'
import { createPlanExecutor } from '../worker/stages/plan.js'
import { createRenderExecutor, renderExecutor } from '../worker/stages/render.js'
import { autoQcExecutor } from '../worker/stages/autoQc.js'
import { compileExecutor } from '../worker/stages/compile.js'

const dir = mkdtempSync(join(tmpdir(), 'multi-source-'))
const FF = process.env.FFMPEG_PATH || 'ffmpeg'
async function solid(out: string, color: string, seconds: number, audio: boolean) {
  const args = ['-y', '-f', 'lavfi', '-i', `color=c=${color}:s=576x1024:r=30:d=${seconds}`]
  if (audio) args.push('-f', 'lavfi', '-i', `sine=frequency=440:sample_rate=44100:duration=${seconds}`)
  args.push('-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', ...(audio ? ['-c:a', 'aac', '-shortest'] : []), out)
  await runOk(args)
}
const A = join(dir, 'a.mp4'), B = join(dir, 'b.mp4')
await solid(A, 'red', 12, true)
await solid(B, 'blue', 6, false)          // shorter than A and silent
const asset = (n: string, sha: string, d: number) => ({ sourceAssetId: `src_${n}_0000001`, blobPath: `source-collector/${n}.mp4`, sha256: sha.repeat(64), duration: d, width: 576, height: 1024 })
const a = asset('a', 'a', 12), b = asset('b', 'b', 6)
const plan = (beats: any[], ids: string[] | null = [a.sourceAssetId, b.sourceAssetId]) => ({
  schema: 'job-plan/1' as const, profile: 'source_shorts' as const, sourceAssetId: a.sourceAssetId, ...(ids ? { sourceAssetIds: ids } : {}), variantPlan: { beats }
})
const BEATS = [
  { label: '1', trimStart: 2, trimEnd: 4 },                                       // primary (A) — no sourceAssetId
  { label: '2', trimStart: 1, trimEnd: 3, sourceAssetId: b.sourceAssetId },       // B
  { label: '3', trimStart: 5, trimEnd: 7, sourceAssetId: a.sourceAssetId },
  { label: '4', trimStart: 3, trimEnd: 5.5, sourceAssetId: b.sourceAssetId }      // ends at B's last usable stretch (B is 6s)
]
const compile = (beats: any[]) => compileJobPlan({ jobId: 'j', plan: plan(beats), sourceAsset: a, sourceAssets: [a, b] })

function centerColor(file: string, t: number): 'red' | 'blue' | 'other' {
  const r = spawnSync(FF, ['-v', 'error', '-ss', String(t), '-i', file, '-frames:v', '1', '-vf', 'crop=1:1:540:960,format=rgb24', '-f', 'rawvideo', '-'])
  const [R, , Bl] = r.stdout
  return R > 150 && Bl < 100 ? 'red' : Bl > 150 && R < 100 ? 'blue' : 'other'
}

test('each cut is rendered from ITS registry source; order and the last CUT length follow the plan', async () => {
  const { manifest } = compile(BEATS)
  assert.ok(manifest.ok, JSON.stringify(manifest.issues))
  assert.deepEqual(cutSourceIds(manifest.payload), [a.sourceAssetId, b.sourceAssetId, a.sourceAssetId, b.sourceAssetId])
  const sources = { [a.sourceAssetId]: { file: A, hasAudio: true, framing: null }, [b.sourceAssetId]: { file: B, hasAudio: false, framing: null } }
  const w = join(dir, 'w1'), out = join(w, 'final.mp4')
  const r = await renderPayload(manifest.payload, { sourceFile: A, sourceHasAudio: true, workDir: w, outPath: out, caption: null, sources })
  assert.ok(Math.abs(r.total - 8.5) < 0.05, `total ${r.total}`)
  // cut midpoints: A(0-2) B(2-4) A(4-6) B(6-8.5)
  assert.deepEqual([1, 3, 5, 7].map((t) => centerColor(out, t)), ['red', 'blue', 'red', 'blue'])
  // swapping the plan order swaps the rendered picture and changes the manifest identity
  const swapped = compile([BEATS[1], BEATS[0], BEATS[2], BEATS[3]])
  assert.notEqual(swapped.manifest.manifestHash, manifest.manifestHash)
  const out2 = join(dir, 'w2', 'final.mp4')
  await renderPayload(swapped.manifest.payload, { sourceFile: A, sourceHasAudio: true, workDir: join(dir, 'w2'), outPath: out2, caption: null, sources })
  assert.deepEqual([1, 3, 5, 7].map((t) => centerColor(out2, t)), ['blue', 'red', 'red', 'blue'])
})

test('a cut whose source was not resolved is refused, never rendered from the primary file', async () => {
  const { manifest } = compile(BEATS)
  await assert.rejects(renderPayload(manifest.payload, { sourceFile: A, sourceHasAudio: true, workDir: join(dir, 'w3'), outPath: join(dir, 'w3', 'f.mp4'), caption: null,
    sources: { [a.sourceAssetId]: { file: A, hasAudio: true } } }), UnsupportedManifestError)
})

test('single-source rendering is unchanged (no sources map: every cut uses the one file)', async () => {
  const single = compileJobPlan({ jobId: 'j', plan: plan([{ label: '1', trimStart: 1, trimEnd: 3 }, { label: '2', trimStart: 6, trimEnd: 8 }], null), sourceAsset: a })
  const out = join(dir, 'w4', 'final.mp4')
  const r = await renderPayload(single.manifest.payload, { sourceFile: A, sourceHasAudio: true, workDir: join(dir, 'w4'), outPath: out, caption: null })
  assert.ok(Math.abs(r.total - 4) < 0.05)
  assert.deepEqual([1, 3].map((t) => centerColor(out, t)), ['red', 'red'])
})

function compileCtx(p: any, registry: Record<string, any>, jobSource = a.sourceAssetId) {
  const blobs = createMemoryBlobStore()
  return blobs.putJson('plans/p.json', p).then(() => ({
    job: { id: 'job_ms', profile: 'source_shorts', sourceAssetId: jobSource, planRef: 'plans/p.json', planRev: 1 }, blobs,
    previous: async () => null,
    resolveSourceAsset: async (id: string) => { const r = registry[id]; if (!r) throw Object.assign(new Error('nf'), { code: 'SOURCE_ASSET_NOT_FOUND' }); return r }
  } as unknown as Parameters<typeof compileExecutor.run>[0]))
}

test('COMPILE resolves every declared source and checks each identity against ITS registry record', async () => {
  const ok = await compileExecutor.run(await compileCtx(plan(BEATS), { [a.sourceAssetId]: a, [b.sourceAssetId]: b }))
  assert.equal(ok.wait, undefined)
  assert.equal((ok.result as any).identity.length, 2)
  // an unresolvable declared source is SOURCE_ASSET_NOT_FOUND; a primary that is not the job source is a plan error
  await assert.rejects(compileExecutor.run(await compileCtx(plan(BEATS), { [a.sourceAssetId]: a })), { code: 'SOURCE_ASSET_NOT_FOUND' })
  await assert.rejects(compileExecutor.run(await compileCtx(plan(BEATS, [b.sourceAssetId, a.sourceAssetId]), { [a.sourceAssetId]: a, [b.sourceAssetId]: b })), { code: 'PLAN_INVALID' })
  // a declared source no cut uses is blocked (never a free rider in the source set)
  const unused = await compileExecutor.run(await compileCtx(plan([BEATS[0], BEATS[2]]), { [a.sourceAssetId]: a, [b.sourceAssetId]: b }))
  assert.equal(unused.wait, 'QC_BLOCKED')
})

test('publication needs EVERY used source registered and permitted; the credit names every creator', async () => {
  const { manifest } = compile(BEATS)
  const blobs = createMemoryBlobStore()
  const job = { workspaceId: 'ws', sourceAssetId: a.sourceAssetId }
  await blobs.putJson('manifests/m.json', { manifestHash: manifest.manifestHash, payload: manifest.payload })
  const right = (creator: string, permits = true) => ({ status: 'license', creator, scope: 'edit and publish', evidence: 'doc', permitsPublication: permits })
  const verify = (registered?: (id: string) => Promise<boolean>) => verifiedSourcePublication(blobs, job, manifest.manifestHash, 'manifests/m.json', registered)
  await blobs.putJson(sourceRightsPath('ws', a.sourceAssetId), right('Creator A'))
  assert.equal(await verify(), null, 'the second source has no rights record')
  await blobs.putJson(sourceRightsPath('ws', b.sourceAssetId), right('Creator B', false))
  assert.equal(await verify(), null, 'the second source does not permit publication')
  await blobs.putJson(sourceRightsPath('ws', b.sourceAssetId), right('Creator B'), { overwrite: true })
  assert.equal((await verify())?.creator, 'Creator A, Creator B')
  assert.equal(await verify(async (id) => id !== b.sourceAssetId), null, 'an unregistered source blocks publication')
})

test('approved source set carries distinct source clocks through ANALYZE, PLAN, RENDER and AUTO_QC', async () => {
  const blobs = createMemoryBlobStore()
  const ids = [a.sourceAssetId, b.sourceAssetId]
  const ws = 'source-set-fixture'
  const input = await putAddressed(blobs, 'source-set-inputs', {
    schema: 'source-set-input/1', workspaceId: ws, sourceAssetIds: ids,
    sha256BySource: { [ids[0]]: a.sha256, [ids[1]]: b.sha256 }
  })
  const job = { id: 'source_set_fixture', profile: 'source_shorts', workspaceId: ws, sourceAssetId: ids[0], planRef: input.path, planRev: 1 }
  const runs = new Map()
  const context = {
    job, blobs, signal: new AbortController().signal, attempt: 1,
    previous: async (stage: string) => runs.get(stage) ?? null,
    resolveSourceAsset: async (id: string) => { if (id === ids[0]) return a; if (id === ids[1]) return b; throw new Error('unknown test source') },
    resolveSourceFile: async (asset: typeof a) => ({ path: asset.sourceAssetId === ids[0] ? A : B, cleanup: async () => {} }),
  } as unknown as Parameters<typeof analyzeExecutor.run>[0]
  const permitted = { status: 'permission', creator: 'Fixture', scope: 'fixture edit', evidence: 'fixture grant', permitsPublication: true }
  await blobs.putJson(sourceRightsPath(ws, ids[0]), permitted)
  await assert.rejects(analyzeExecutor.run(context), { code: 'SOURCE_RIGHTS_REQUIRED' })
  await blobs.putJson(sourceRightsPath(ws, ids[1]), permitted)
  async function run(executor: typeof analyzeExecutor) {
    const result = await executor.run(context)
    runs.set(executor.stage, { ...result, attempt: 1 })
    return result
  }
  const analysis = await run(analyzeExecutor)
  const report: any = await blobs.getJson(analysis.outputRef!)
  assert.deepEqual(report.sources.map((s: any) => [s.sourceAssetId, s.sha256]), [[ids[0], a.sha256], [ids[1], b.sha256]])
  assert.ok(report.sources[0].media.hasAudio && !report.sources[1].media.hasAudio)
  const offset = report.sources[0].media.duration
  const story = {
    storyType: 'single_event', confidence: 0.9, causalStart: offset - 5,
    setupRanges: [{ start: offset - 5, end: offset - 2 }], escalationRanges: [{ start: offset - 2, end: offset + 1 }],
    payoffRange: { start: offset + 1, end: offset + 3 }, recommendedEnd: offset + 3.4, excludeRanges: [],
    hookStrategy: 'chronological', previewRange: null, hookConfidence: 0.1, hookReason: '',
    openingHook: { start: offset - 5, end: offset - 4, text: '화면이 바뀌는 순간', basis: 'red setup before blue payoff' },
    minimalCaptions: [
      { kind: 'context', start: offset - 3.5, end: offset - 2, text: '붉은 화면이 이어진다', basis: 'red frames' },
      { kind: 'payoff', start: offset + 1, end: offset + 2.5, text: '파란 화면으로 전환', basis: 'blue frames' },
    ], publishabilityWarnings: []
  }
  const plan = await run(createPlanExecutor({ openAi: {
    apiKey: 'fixture', model: 'fixture-no-network',
    fetchImpl: async () => Response.json({ model: 'fixture', output_text: JSON.stringify(story) })
  } }))
  job.planRef = plan.planRef!
  const selected: any = await blobs.getJson(job.planRef)
  assert.deepEqual(selected.sourceAssetIds, ids)
  assert.ok(selected.variantPlan.beats.some((beat: any) => beat.sourceAssetId === ids[1] && beat.trimStart < 1))
  assert.ok(selected.variantPlan.events.some((cue: any) => cue.text === '파란 화면으로 전환' && cue.start > 5))
  await run(compileExecutor)
  const rendered = await run(renderExecutor)
  assert.deepEqual((rendered.result as any).variants[0].geometryReceipt.cutSources.map((source: any) => source.id), ids)
  const qc = await run(autoQcExecutor)
  const qcVariant = (qc.result as any).variants[0]
  for (const key of ['source.multi_source_qc', 'timeline.segment_order_and_trim', 'visual.no_unexplained_freeze', 'audio.present_and_alive', 'screen_dna.geometry_contract']) {
    const check = qcVariant.gate.checks.find((c: any) => c.id === key)
    assert.equal(check?.status, 'PASS', JSON.stringify(check))
  }
  assert.equal(qcVariant.publishable, true, JSON.stringify([qcVariant.gate.reasons, qcVariant.contentGate.reasons]))
  await blobs.putJson(sourceRightsPath(ws, ids[1]), { ...permitted, permitsPublication: false }, { overwrite: true })
  assert.equal((await run(autoQcExecutor)).wait, 'QC_BLOCKED')
})


test('source-set dubbing for all variants must fit the remaining approved budget before render or paid calls', async () => {
  const blobs = createMemoryBlobStore()
  const planRef = 'plans/dub-budget.json'
  await blobs.putJson(planRef, {
    ...plan(BEATS),
    variantPlan: { beats: BEATS, voiceover: { timeDomain: 'output', lines: [{ start: 0, end: 2, text: '가'.repeat(100) }] } }
  })
  const variants = ['v1', 'v2'].map(variantId => ({ variantId, planRef, identity: [a, b], gate: { decision: 'PASS' } }))
  let providerCalls = 0
  const executor = createRenderExecutor({ narration: async () => { providerCalls++; throw new Error('unexpected narration') } })
  const context = {
    job: { profile: 'source_shorts', spentUsd: 0, budgetUsd: 0.015 }, blobs,
    previous: async () => ({ result: { variants } }),
    costSoFar: async () => ({ confirmed: 0.004, unconfirmed: 0.004 }),
    resolveSourceAsset: async () => { throw new Error('render began') },
  } as unknown as Parameters<typeof executor.run>[0]
  const result = await executor.run(context)
  assert.equal(result.wait, 'BUDGET')
  assert.deepEqual(result.result, { budget: { spentUsd: 0.008, dubbingUsd: 0.00806, budgetUsd: 0.015 } })
  assert.equal(providerCalls, 0)
  await assert.rejects(executor.run({ ...context, job: { ...context.job, budgetUsd: 0.02 } }), /render began/)
  assert.equal(providerCalls, 0)
})
