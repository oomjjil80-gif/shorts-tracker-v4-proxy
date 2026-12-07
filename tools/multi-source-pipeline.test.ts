// 06 multi-source: the server pipeline pieces that exist today (compile identity, per-cut render, publication rights), with free
// ffmpeg lavfi sources. Intake stays closed (source-publication-gate.test.ts), and AUTO_QC holds any multi-source manifest.
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runOk } from '../lib/media/ffmpeg.js'
import { cutSourceIds, renderPayload, UnsupportedManifestError } from '../lib/media/render.js'
import { compileJobPlan } from '../lib/tracker-core/jobCompile.js'
import { createMemoryBlobStore } from '../lib/jobs/blobs.js'
import { sourceRightsPath, verifiedSourcePublication } from '../lib/jobs/sourcePublication.js'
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
