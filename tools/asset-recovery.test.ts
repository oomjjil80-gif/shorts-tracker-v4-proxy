import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { createTestDb } from './testDb.js'
import { createJobStore } from '../lib/jobs/store.js'
import { createMemoryBlobStore, sha256 } from '../lib/jobs/blobs.js'
import { createJobsHttp } from '../lib/jobs/http.js'
import { claimFlight, readFlight } from '../lib/generative/paidFlight.js'
import { anchorAssetScript, quoteAssetRecovery, runAssetOnce, runPackageTextOnce, wisdomImageCacheKey } from '../lib/jobs/assetRecovery.js'
import { briefVoice } from '../lib/generative/creativeProfile.js'
import { ttsCacheIdentity } from '../lib/generative/voiceProfile.js'
import { createGenerativeAssetExecutor } from '../worker/stages/generative.js'
import { runOnce } from '../worker/runJob.js'
import { runOk } from '../lib/media/ffmpeg.js'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const key = 'k'.repeat(32)
const workspaceId = createHash('sha256').update(key).digest('hex')
const brief = { text: '오늘 행복을 미루지 않는 법', derivedFrom: { parentLongformJobId: 'long-job', candidateId: 'cut-1' } }
const script = { schema: 'wisdom-script/1', title: '행복을 오늘로 당기기', hook: '오늘 하루', beats: [
  { id: 'beat-a', imagePrompt: 'A quiet garden', narration: '오늘을 즐기세요.', durationSec: 0.5 },
  { id: 'beat-b', imagePrompt: 'A sunny path', narration: '다음으로 미루지 마세요.', durationSec: 0.5 }
] }

for (const failedProvider of ['image', 'tts'] as const) test(`same derived job resumes ASSET after ${failedProvider} 402 without regenerating saved media`, async () => {
  const db = await createTestDb(), dir = await mkdtemp(join(tmpdir(), 'asset-recovery-test-'))
  const store = createJobStore(db), blobs = createMemoryBlobStore()
  try {
    const parent = (await store.createJob({ profile: 'wisdom_longform', idempotencyKey: 'parent-original', workspaceId, sourceAssetId: 'parent' })).job
    await db.query("UPDATE production_jobs SET status='WAITING_USER', wait_reason='DECISION' WHERE id=$1", [parent.id])
    const successes = await Promise.all(['done-first', 'done-second'].map(async idempotencyKey => {
      const { job } = await store.createJob({ profile: 'wisdom', idempotencyKey, workspaceId, sourceAssetId: idempotencyKey })
      await db.query("UPDATE production_jobs SET status='COMPLETE' WHERE id=$1", [job.id])
      return (await store.getJob(job.id, workspaceId))!
    }))
    const { job } = await store.createJob({ profile: 'wisdom', idempotencyKey: 'derived-original', workspaceId, sourceAssetId: 'derived', budgetUsd: 5 })
    await blobs.putJson('script', script)
    await blobs.putJson('brief', { ...brief, derivedFrom: { ...brief.derivedFrom, parentLongformJobId: parent.id } })
    await store.claimJob({ workerId: 'planner', stages: ['PLAN'] })
    const beforeParent = await store.getJob(parent.id, workspaceId)
    const { attempt } = await store.startStageRun({ jobId: job.id, workerId: 'planner' })
    await store.completeStage({ jobId: job.id, workerId: 'planner', attempt, planRef: 'plan', result: { scriptRef: 'script', briefRef: 'brief' } })

    const imageFile = join(dir, 'still.jpg'), audioFile = join(dir, 'voice.mp3')
    await runOk(['-y', '-f', 'lavfi', '-i', 'color=c=blue:s=80x120:d=0.1', '-frames:v', '1', '-threads', '1', imageFile])
    await runOk(['-y', '-f', 'lavfi', '-i', 'sine=frequency=500:duration=0.2', audioFile])
    const image = { bytes: await readFile(imageFile), contentType: 'image/jpeg', provider: 'gemini', model: 'fixture' }
    const voice = { bytes: await readFile(audioFile), contentType: 'audio/mpeg', provider: 'openai', model: 'fixture' }
    const { script: anchored } = anchorAssetScript(script)
    for (const [kind, artifact, cacheKey] of [
      ['image', image, wisdomImageCacheKey(anchored.beats[0].imagePrompt, 0, null, null)],
      ['tts', voice, sha256(ttsCacheIdentity(briefVoice(null, 'wisdom'), anchored.beats[0].narration))]
    ] as const) {
      const hash = sha256(artifact.bytes), ref = kind === 'image' ? `generative-assets/images/${hash}.jpg` : `generative-assets/audio/${hash}.mp3`
      await blobs.putBytes(ref, artifact.bytes, artifact.contentType)
      await blobs.putJson(`generative-cache/${kind}/${cacheKey}.json`, { ref, sha256: hash, contentType: artifact.contentType })
    }
    let imageCalls = 0, voiceCalls = 0, credits = false, wakes = 0
    const exec = createGenerativeAssetExecutor({ apiKey: 'offline', imageKey: 'offline',
      image: async () => {
        imageCalls++
        if (!credits && failedProvider === 'image') throw Object.assign(new Error('gemini image failed 402: Your prepayment credits are depleted.'), { status: 402 })
        return image
      },
      tts: async () => {
        voiceCalls++
        if (!credits && failedProvider === 'tts') throw Object.assign(new Error('speech generation failed 402: no credits'), { status: 402 })
        return voice
      }
    })
    const run = (workerId: string) => runOnce({ store, blobs, workerId, executors: [exec], resolveSourceAsset: async () => { throw Error('no source needed') } })
    const stopped = await run('first')
    assert.ok(stopped.ran && stopped.outcome === 'failed')
    assert.deepEqual(await run('no-auto-retry'), { ran: false })
    assert.deepEqual([imageCalls, voiceCalls], [1, failedProvider === 'tts' ? 1 : 0])
    const handler = createJobsHttp({ getStore: async () => store, blobs, notifyWorker: async () => { wakes++ } })
    async function call(method: string, input: any, workspaceKey = key) {
      let status = 0, json: any
      await handler({ method, headers: { 'x-sync-key': workspaceKey }, query: method === 'GET' ? input : {}, body: method === 'POST' ? input : {} } as any,
        { setHeader() {}, status(n: number) { status = n; return this }, json(v: any) { json = v; return this } } as any)
      return { status, json }
    }
    const quoted = await call('GET', { taskType: 'job_asset_recovery_quote', id: job.id })
    assert.equal(quoted.status, 200)
    const quote = quoted.json.quote
    assert.deepEqual([quote.jobId, quote.images, quote.audio], [job.id, failedProvider === 'tts' ? 0 : 1, 1])
    const submit = (costApproved: boolean, quoteId = quote.quoteId) => ({ taskType: 'job_resume', jobId: job.id, assetRecovery: { costApproved, quoteId, approvalId: quote.approval.approvalId, approvedUsd: quote.usd } })
    assert.equal((await call('POST', submit(false))).status, 400)
    assert.equal((await call('POST', { ...submit(true), assetRecovery: { ...submit(true).assetRecovery, approvalId: 'not-issued' } })).status, 402)
    assert.equal((await call('POST', submit(true, '0'.repeat(64)))).status, 409)
    assert.equal((await call('GET', { taskType: 'job_asset_recovery_quote', id: job.id }, 'z'.repeat(32))).status, 404)
    credits = true
    const responses = await Promise.all([call('POST', submit(true)), call('POST', submit(true))])
    assert.ok(responses.some(r => r.status === 200 && r.json.job.id === job.id))
    assert.equal(wakes, 1)
    // Lost response / reload gets the same Job without another enqueue.
    const repeated = await call('POST', submit(true))
    assert.equal(repeated.json.job.id, job.id)
    assert.equal(wakes, 1)
    assert.equal((await call('GET', { taskType: 'job_get', id: job.id })).json.job.id, job.id)
    // The Worker must stop before providers if the saved derived brief is unavailable.
    const briefBody = blobs.files.get('brief')!
    blobs.files.delete('brief')
    const missingBrief = await run('missing-brief')
    assert.ok(missingBrief.ran && missingBrief.outcome === 'failed')
    assert.deepEqual([imageCalls, voiceCalls], [1, failedProvider === 'tts' ? 1 : 0])
    blobs.files.set('brief', briefBody)
    // Fixture-only restoration lets the same test separately verify the successful recovery path.
    await db.query("UPDATE production_jobs SET status='QUEUED' WHERE id=$1", [job.id])
    const workers = await Promise.all([run('worker-a'), run('worker-b')])
    assert.equal(workers.filter(x => x.ran).length, 1)
    assert.ok(workers.some(x => x.ran && x.outcome === 'completed'))
    assert.deepEqual([imageCalls, voiceCalls], failedProvider === 'tts' ? [1, 2] : [2, 1])
    const saved = await store.getJob(job.id, workspaceId)
    assert.equal(saved?.id, job.id)
    assert.equal(saved?.stage, 'ANALYZE')
    const runs = await store.listStageRuns(job.id)
    assert.equal(runs.filter(r => r.stage === 'PLAN' && r.status === 'SUCCEEDED').length, 1)
    assert.equal((await blobs.getJson<any>('brief')).derivedFrom.parentLongformJobId, parent.id)
    assert.deepEqual(await blobs.getJson('script'), script)
    assert.deepEqual(await store.getJob(parent.id, workspaceId), beforeParent)
    for (const complete of successes) assert.deepEqual(await store.getJob(complete.id, workspaceId), complete)
    assert.equal((await store.listJobs(workspaceId, 20)).length, 4)
  } finally { await rm(dir, { recursive: true, force: true }); await db.close?.() }
})

test('unknown paid result and abandoned claim never call the provider again', async () => {
  const blobs = createMemoryBlobStore()
  const job = { workspaceId: 'workspace', id: 'job', planRev: 1 } as any
  let calls = 0
  const unknown = async () => { calls++; throw new Error('provider response lost') }
  await assert.rejects(runAssetOnce(blobs, job, '0-image', true, unknown), { code: 'ASSET_OUTCOME_UNKNOWN' })
  await assert.rejects(runAssetOnce(blobs, job, '0-image', true, unknown), { code: 'ASSET_OUTCOME_UNKNOWN' })
  assert.equal(calls, 1)
  await claimFlight(blobs, 'asset-flight/workspace/job/1/1-tts', 0)
  assert.equal((await readFlight(blobs, 'asset-flight/workspace/job/1/1-tts')).state, 'in_progress')
  await assert.rejects(runAssetOnce(blobs, job, '1-tts', true, unknown), { code: 'ASSET_OUTCOME_UNKNOWN' })
  assert.equal(calls, 1)
  const pack = async () => ({ text: 'saved' })
  assert.deepEqual(await runPackageTextOnce(blobs, job, 0, pack), await runPackageTextOnce(blobs, job, 0, async () => { throw Error('duplicate') }))
})

test('a previous unclassified failure blocks quoting a legacy 402 job', async () => {
  const job = { profile: 'wisdom', stage: 'ASSET', status: 'FAILED' } as any
  const failed = (code: string) => ({ stage: 'ASSET', status: 'FAILED', kind: 'run', error: { code } } as any)
  await assert.rejects(quoteAssetRecovery(createMemoryBlobStore(), job, [failed('STAGE_FAILED'), failed('http_402')]), { code: 'NOT_RESUMABLE' })
})

test('legacy speech 402 requires the image of the interrupted beat before quoting later beats', async () => {
  const blobs = createMemoryBlobStore()
  const job = { id: 'original', workspaceId: 'ws', planRev: 1, profile: 'wisdom', stage: 'ASSET', status: 'FAILED' } as any
  const runs = [
    { stage: 'PLAN', status: 'SUCCEEDED', result: { scriptRef: 'script', briefRef: 'brief' } },
    { stage: 'ASSET', kind: 'run', id: 2, status: 'FAILED', error: { code: 'STAGE_FAILED', message: 'speech generation failed 402: no credits' } }
  ] as any
  await blobs.putJson('script', script)
  await blobs.putJson('brief', brief)
  await assert.rejects(quoteAssetRecovery(blobs, job, runs), { code: 'ASSET_OUTCOME_UNKNOWN' })
  const bytes = Buffer.from('original image'), hash = sha256(bytes)
  const ref = 'generative-assets/images/' + hash + '.jpg'
  const prompt = anchorAssetScript(script).script.beats[0].imagePrompt
  await blobs.putBytes(ref, bytes, 'image/jpeg')
  await blobs.putJson('generative-cache/image/' + wisdomImageCacheKey(prompt, 0, null, null) + '.json', { ref, sha256: hash })
  assert.deepEqual((await quoteAssetRecovery(blobs, job, runs)).slots, ['0-tts', '1-image', '1-tts'])
})
