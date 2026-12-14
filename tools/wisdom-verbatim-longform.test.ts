import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createTestDb } from './testDb.js'
import { createJobStore } from '../lib/jobs/store.js'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createMemoryBlobStore, putAddressed, sha256 } from '../lib/jobs/blobs.js'
import { nextBlockDecision } from '../lib/jobs/blockScheduler.js'
import { recipeFor } from '../lib/jobs/recipes.js'
import { WISDOM_CAPTION_DESIGN } from '../lib/jobs/profiles.js'
import { longformBackgroundArgv, makeVerbatimLongformScript, normalizeLongformBrief, longformPackageMetadata, wisdomMeasuredCaptions, WISDOM_EP01_TITLE, WISDOM_EP01_COPY, ttsChunks, cardErrors, VERBATIM_BRIEF_DIR } from '../lib/generative/longform.js'
import { titleLayouts } from '../lib/generative/titleThumbnail.js'
import { runOk, probe } from '../lib/media/ffmpeg.js'
import { briefVoice } from '../lib/generative/creativeProfile.js'
import { lockTitlePromise } from '../lib/story/titlePromise.js'
import { createLongformPlanExecutor, longformPackageExecutor, longformRenderExecutor } from '../worker/stages/longform.js'
import { createJobsHttp, scriptApprovalPreview } from '../lib/jobs/http.js'

const raw = '\n  ' + Array.from({ length: 240 }, (_, i) =>
  `나레이터: ${i + 1}번 장면에서 우리는 집 앞을 잠깐 걸었습니다. 지나간 시간을 돌아보며 서로의 속도를 존중했습니다.\r\n`).join('\r\n') + '마지막 문장입니다.  \n'
const input = { kind: 'text', text: raw, verbatimScript: true, voiceProfile: 'male-middle', voiceTone: 'calm', voiceSpeed: .9, thumbnailFirst: true }
const locked = lockTitlePromise({ title: '그날 우리는 이렇게 삽니다', thumbnail: { concept: '서로의 속도를 존중하는 저녁', lines: ['그날의 약속', '천천히 걷기'] }, coreEvent: '그날의 저녁 산책을 기억합니다', mustShow: ['그날'] })
if (!locked.ok) throw new Error('fixture title promise is invalid')
const approved = locked.promise

test('25+ minute script reuses the fixed audio and video contract without rewriting any character', async () => {
  const brief = normalizeLongformBrief(input, 'wisdom_longform', approved)
  assert.equal(brief.text, raw)
  assert.ok(brief.targetSeconds >= 1500)
  assert.equal(brief.deriveShorts, false)
  assert.equal('thumbnailFirst' in brief, false)
  const script = makeVerbatimLongformScript(brief)
  assert.equal(script.title, approved.title)
  assert.deepEqual(script.thumbnail.lines.map(line => line.text), approved.thumbnail.lines)
  const chunks = ttsChunks(script)
  assert.equal(chunks.map(chunk => chunk.text).join(''), raw)
  assert.ok(chunks.every(chunk => chunk.text.length <= 1200 && chunk.text.trim()))
  assert.ok(script.sections.every(section => section.sentences.every(s => !cardErrors(s).length)))
  assert.equal(scriptApprovalPreview(script)?.verbatimNarration, raw)
  assert.equal(longformPackageMetadata(script)?.title, approved.title)
  assert.equal(briefVoice(brief, 'wisdom_longform').speed, .9)
  const blobs = createMemoryBlobStore()
  const { path } = await putAddressed(blobs, VERBATIM_BRIEF_DIR, brief)
  const blocked = () => { throw new Error('paid planner must not run') }
  const plan = createLongformPlanExecutor({ planner: { outline: blocked, section: blocked, metadata: blocked }, research: blocked, derive: blocked })
  const job = { id: 'verbatim-test', profile: 'wisdom_longform', planRef: path, budgetUsd: 5 } as any
  assert.equal(plan.estimateUsd(job), 0)
  const result = await plan.run({ job, blobs, signal: new AbortController().signal } as any)
  assert.equal(result.costUsd, 0)
  assert.equal((result.result as any).estimate.images, 1)
  assert.ok((result.result as any).estimate.ttsUsd > 0)
  assert.equal((result.result as any).estimate.durationSeconds, brief.targetSeconds)
  const restored = await blobs.getJson<typeof script>(result.outputRef!)
  assert.deepEqual(restored, script)
  const recipe = recipeFor('longform_script_approval')!.recipe
  assert.ok(recipe.steps.findIndex(x => x.block === 'SCRIPT_APPROVAL') < recipe.steps.findIndex(x => x.block === 'ASSETS'))
  assert.deepEqual(nextBlockDecision(recipe, [{ block: 'SCRIPT', status: 'SUCCEEDED' }, { block: 'SCRIPT_APPROVAL', status: 'SUCCEEDED' }]), { state: 'WAITING_APPROVAL', block: 'SCRIPT_APPROVAL' })
})

test('legacy briefs and other profiles keep their existing behavior', () => {
  const legacy = normalizeLongformBrief({ kind: 'text', text: '대본이  생성됩니다.\n다음 문장입니다.', targetSeconds: 1500, thumbnailFirst: true })
  assert.equal(legacy.text, '대본이 생성됩니다. 다음 문장입니다.')
  assert.equal(legacy.verbatimScript, undefined)
  assert.throws(() => normalizeLongformBrief(input, 'senior_longform'), /지혜 롱폼/)
  const text = '가'.repeat(1300) + '\n\n마지막입니다.'
  const script = makeVerbatimLongformScript(normalizeLongformBrief({ ...input, text }))
  assert.equal(ttsChunks(script).map(c => c.text).join(''), text)
})

test('confirmed presentation is stored separately and can repair a completed job without replacing its assets', async () => {
  const title = '한 걸음씩 천천히 걸으면 오래 잊었던 풍경을 다시 만납니다 | 산책의 즐거움'
  const thumbnailLines = ['한 걸음씩', '천천히 걸으면', '잊었던 풍경이 보인다']
  const explicit = normalizeLongformBrief({ ...input, verbatimPresentation: { title, thumbnailLines } })
  assert.equal(explicit.text, raw)
  assert.equal(makeVerbatimLongformScript(explicit).title, title)
  assert.deepEqual(makeVerbatimLongformScript(explicit).thumbnail.lines.map(line => line.text), thumbnailLines)

  const blobs = createMemoryBlobStore()
  const legacy = normalizeLongformBrief(input)
  const script = makeVerbatimLongformScript(legacy)
  const { path: planRef } = await putAddressed(blobs, VERBATIM_BRIEF_DIR, legacy)
  const { path: scriptRef } = await putAddressed(blobs, 'scripts', script)
  const imageRef = 'generative-assets/images/body.jpg'
  const narrationRef = 'generative-assets/audio/narration.m4a'
  const finalRenderRef = 'renders/final.mp4'
  const thumbnailRef = 'renders/original.jpg'
  const still = (await runOk(['-f', 'lavfi', '-i', 'color=blue:s=320x180', '-frames:v', '1', '-threads', '1', '-c:v', 'mjpeg', '-f', 'image2pipe', '-'])).stdout as Buffer
  await blobs.putBytes(imageRef, still, 'image/jpeg')
  await blobs.putBytes(narrationRef, Buffer.from('audio fixture'), 'audio/mp4')
  await blobs.putBytes(finalRenderRef, Buffer.from('video fixture'), 'video/mp4')
  await blobs.putBytes(thumbnailRef, still, 'image/jpeg')
  const metadata = longformPackageMetadata(script)!
  const { path: outputRef } = await putAddressed(blobs, 'packages', { metadata, finalRenderRef, thumbnailRef, durationSec: 1726 })
  const job = { id: 'completed-fixture', profile: 'wisdom_longform', status: 'COMPLETE', planRef, stage: 'PACKAGE' }
  const runs = [
    { stage: 'PLAN', status: 'SUCCEEDED', result: { scriptRef } },
    { stage: 'RENDER', status: 'SUCCEEDED', result: { imageRef, variants: [{ renderRef: finalRenderRef, posterRef: thumbnailRef, publishable: true }] } },
    { stage: 'PACKAGE', status: 'SUCCEEDED', outputRef },
  ]
  const store = {
    getJob: async (id: string, workspace: string) => id === job.id && workspace === sha256('k'.repeat(32)) ? job : null,
    listStageRuns: async () => runs,
    listJobs: async () => [job],
  }
  const handler = createJobsHttp({
    blobs, getStore: async () => store as any,
    notifyWorker: () => { throw new Error('recovery must not queue new work') },
  })
  async function request(taskType: string, body?: object, key = 'k'.repeat(32)) {
    let status = 0, json: any
    const res = { setHeader() {}, status(code: number) { status = code; return this }, json(data: unknown) { json = data; return this } }
    await handler({ method: body ? 'POST' : 'GET', headers: { 'x-sync-key': key }, query: { taskType, id: job.id }, body: { taskType, jobId: job.id, ...body } } as any, res as any)
    return { status, json }
  }
  const edit = { action: 'thumbnail_text', title, thumbnailLines }
  assert.equal((await request('job_style_decision', edit, 'x'.repeat(32))).status, 404)
  assert.deepEqual((await request('job_package')).json.verbatimPresentation.thumbnailLines, [])
  assert.equal((await request('job_style_decision', { ...edit, thumbnailLines: [] })).status, 400)
  const original = new Map(blobs.binaries)
  const publication = { description: '첫 문단\n\n둘째 문단', tags: ['삶', '관계'], hashtags: ['#지혜'], pinnedComment: '첫 줄\n둘째 줄' }
  assert.equal((await request('job_style_decision', { ...edit, publication })).status, 200)
  assert.deepEqual((await request('job_package')).json.upload, { title: edit.title, ...publication })
  const repaired = (await request('job_package')).json
  assert.equal(repaired.upload.title, title)
  assert.deepEqual(repaired.verbatimPresentation.thumbnailLines, thumbnailLines)
  assert.equal(repaired.package.finalRenderRef, finalRenderRef)
  assert.equal(repaired.package.durationSec, 1726)
  assert.notEqual(repaired.package.thumbnailRef, thumbnailRef)
  assert.equal((await request('job_get')).json.job.confirmedTitle, title)
  assert.equal((await request('job_list')).json.jobs[0].title, title)
  assert.equal((await request('job_preview')).json.previews[0].posterUrl, 'memory://' + imageRef)
  assert.equal((await request('job_style_decision', edit)).status, 200)
  assert.equal(blobs.binaries.size, original.size + 1)
  for (const [ref, bytes] of original) assert.deepEqual(await blobs.getBytes(ref), bytes)
  assert.equal((await blobs.getJson<any>(outputRef)).thumbnailRef, thumbnailRef)
  assert.deepEqual(titleLayouts(thumbnailLines.join(' '), thumbnailLines)[0].lines, thumbnailLines)
})

test('EP01 uses RENDER only, preserves the old assets and publication, and makes a 1.0x MP4 with a separate thumbnail', async () => {
  const db = await createTestDb()
  const folder = await mkdtemp(join(tmpdir(), 'wisdom-clean-body-'))
  try {
    const workspaceId = sha256('body-recovery-workspace')
    const store = createJobStore(db)
    const blobs = createMemoryBlobStore()
    const brief = normalizeLongformBrief({ ...input, text: '이 문장은 화면에 합성하지 않습니다.' })
    const script = makeVerbatimLongformScript(brief)
    const { path: planRef } = await putAddressed(blobs, VERBATIM_BRIEF_DIR, brief)
    const { path: scriptRef } = await putAddressed(blobs, 'generative-scripts', script)
    const imageRef = 'generative-assets/images/body-fixture.jpg'
    const image = (await runOk(['-f', 'lavfi', '-i', 'color=blue:s=320x180', '-frames:v', '1', '-threads', '1', '-c:v', 'mjpeg', '-f', 'image2pipe', '-'])).stdout as Buffer
    const audioFile = join(folder, 'narration.m4a')
    await runOk(['-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', '-c:a', 'aac', audioFile])
    const originalAudio = await readFile(audioFile)
    const narrationRef = 'generative-assets/audio/narration-fixture.m4a'
    const thumbnailRef = 'renders/saved-thumbnail.jpg'
    const oldVideoRef = 'renders/old-body.mp4'
    await blobs.putBytes(imageRef, image, 'image/jpeg')
    await blobs.putBytes(narrationRef, await readFile(audioFile), 'audio/mp4')
    const savedThumbnail = (await runOk(['-f', 'lavfi', '-i', 'color=red:s=1280x720', '-frames:v', '1', '-threads', '1', '-c:v', 'mjpeg', '-f', 'image2pipe', '-'])).stdout as Buffer
    await blobs.putBytes(thumbnailRef, savedThumbnail, 'image/jpeg')
    const oldVideo = Buffer.from('old MP4 fixture')
    await blobs.putBytes(oldVideoRef, oldVideo, 'video/mp4')
    const { path: assetSpecRef } = await putAddressed(blobs, 'generative-assets', {
      scriptRef, image: { ref: imageRef }, narration: { ref: narrationRef }, voiceProfileId: 'wisdom-male-senior-calm-0.9-v2',
    })
    const metadata = { title: WISDOM_EP01_TITLE, description: '원래 발행 설명', tags: ['기존'], hashtags: ['#기존'], pinnedComment: '이미 저장한 고정댓글' }
    const { path: packageRef } = await putAddressed(blobs, 'packages', { metadata, finalRenderRef: oldVideoRef, thumbnailRef })
    const { job } = await store.createJob({ workspaceId, profile: 'wisdom_longform', sourceAssetId: 'body-fixture',
      idempotencyKey: 'wisdom-image-only-recovery', planRef, budgetUsd: 5, requestFingerprint: 'body-fixture' })
    for (const [stage, outputRef, result] of [
      ['PLAN', scriptRef, { scriptRef }],
      ['ASSET', assetSpecRef, { assetSpecRef }],
      ['RENDER', oldVideoRef, { cards: 1, imageRef }],
      ['PACKAGE', packageRef, { thumbnailRef }],
    ] as const) {
      const claim = await store.claimJob({ workerId: 'fixture-worker', stages: [stage] })
      assert.equal(claim?.stage, stage)
      const { attempt } = await store.startStageRun({ jobId: job.id, workerId: 'fixture-worker', inputHash: 'legacy-render' })
      await store.completeStage({ jobId: job.id, workerId: 'fixture-worker', attempt, outputRef, result })
    }
    await assert.rejects(store.retryLongformRender({ jobId: job.id, workspaceId: 'different-workspace' }), /job not found/)
    const queued = await store.retryLongformRender({ jobId: job.id, workspaceId })
    assert.equal(queued.stage, 'RENDER')
    assert.equal(queued.status, 'QUEUED')
    await assert.rejects(store.retryLongformRender({ jobId: job.id, workspaceId }), /QUEUED/)
    const ctx = { job: queued, blobs, previous: (stage: any) => store.getLatestSucceeded(job.id, stage), signal: new AbortController().signal } as any
    // a RENDER cached before captions were mandatory (hash .../2) must never be reused for this job
    assert.notEqual(longformRenderExecutor.inputHash(queued as any), sha256(`longform-render|${job.id}|${queued.planRev}|wisdom-ep-render/2`))
    assert.notEqual(longformRenderExecutor.inputHash(queued as any), sha256(`longform-render|${job.id}|${queued.planRev}|wisdom-ep-render/3`))
    const rendered = await longformRenderExecutor.run(ctx)
    assert.equal((rendered.result as any).imageOnly, false)
    assert.ok((rendered.result as any).cards > 0)
    assert.equal((rendered.result as any).variants[0].posterRef, imageRef)
    assert.notEqual((rendered.result as any).thumbnailRef, thumbnailRef)
    assert.equal((rendered.result as any).audioTempo, 1 / .9)
    assert.ok(['synced', 'estimated'].includes((rendered.result as any).captionStatus))

    const newVideo = join(folder, 'recovered.mp4')
    assert.ok(await blobs.getFile!(rendered.outputRef!, newVideo))
    const expectedImage = join(folder, 'source.jpg'), expectedStill = join(folder, 'expected.png')
    await writeFile(expectedImage, image)
    await runOk(longformBackgroundArgv({ image: expectedImage, out: expectedStill, imageOnly: true }))
    const frame = async (file: string, at: string) => (await runOk(['-ss', at, '-i', file, '-vf', 'scale=160:90,format=rgb24', '-frames:v', '1', '-threads', '1', '-f', 'rawvideo', '-'])).stdout as Buffer
    const baseline = await frame(expectedStill, '0')
    for (const at of ['1.5']) {
      const actual = await frame(newVideo, at)
      assert.equal(actual.length, baseline.length)
      // right 35% (the figure column) is never touched by the caption: only the representative still
      const right = actual.filter((_, index) => (index / 3 | 0) % 160 >= 104), rightBase = baseline.filter((_, index) => (index / 3 | 0) % 160 >= 104)
      assert.ok(right.every((value, index) => Math.abs(value - rightBase[index]) <= 6), 'figure column has only the still')
      const left = actual.filter((_, index) => (index / 3 | 0) % 160 < 104)
      assert.ok(left.some((value, index) => value > 235 && Math.abs(value - baseline.filter((_, i) => (i / 3 | 0) % 160 < 104)[index]) > 60), 'the caption is drawn at ' + at)
    }
    assert.ok(Math.abs(Number((await probe(newVideo)).duration) - 1.8) < .08)
    const pcm = (await runOk(['-i', newVideo, '-vn', '-ar', '44100', '-ac', '1', '-f', 's16le', '-'])).stdout
    let crossings = 0
    for (let i = 8822; i < 52920; i += 2) if (pcm.readInt16LE(i - 2) <= 0 && pcm.readInt16LE(i) > 0) crossings++
    assert.ok(Math.abs(crossings * 2 - 440) < 5, 'atempo keeps the pitch of the stored 440Hz audio')
    assert.deepEqual(await blobs.getBytes(narrationRef), originalAudio)
    assert.deepEqual(await blobs.getBytes(thumbnailRef), savedThumbnail)

    const claim = await store.claimJob({ workerId: 'render-worker', stages: ['RENDER'] })
    assert.equal(claim?.id, job.id)
    const { attempt } = await store.startStageRun({ jobId: job.id, workerId: 'render-worker', inputHash: 'image-only' })
    await store.completeStage({ jobId: job.id, workerId: 'render-worker', attempt, outputRef: rendered.outputRef, result: rendered.result })
    const packaged = await longformPackageExecutor.run(ctx)
    const repaired = await blobs.getJson<any>(packaged.outputRef!)
    assert.deepEqual(repaired.metadata, metadata)
    assert.equal(repaired.thumbnailRef, (rendered.result as any).thumbnailRef)
    assert.deepEqual(repaired.thumbnailLines, WISDOM_EP01_COPY.map((text, i) => ({ text, color: i === 2 ? 'red' : 'white' })))
    assert.equal(repaired.finalRenderRef, rendered.outputRef)
    assert.deepEqual(await blobs.getBytes(oldVideoRef), oldVideo)
    assert.equal((await store.listStageRuns(job.id)).filter(run => ['PLAN', 'ASSET'].includes(run.stage) && run.status === 'SUCCEEDED').length, 2)
  } finally {
    await db.close?.()
    await rm(folder, { recursive: true, force: true })
  }
})

test('Wisdom captions use measured nonuniform sentence positions and decline ambiguous legacy audio', () => {
  const brief = normalizeLongformBrief({ ...input, text: '첫 문장입니다. 상세한 두 번째 문장을 조금 더 길게 말합니다.' })
  const script = makeVerbatimLongformScript(brief)
  const measured = [{ seconds: 1, sentences: [0] }, { seconds: 4, sentences: [1] }]
  const current = wisdomMeasuredCaptions(script, measured, 5, [], 1 / .9)
  assert.ok(current!.count >= 2)
  assert.match(current!.ass, /0:00:00.00,0:00:00.90/)
  assert.match(current!.ass, /0:00:00.90,/); assert.match(current!.ass, /,0:00:04.50,/)
  const legacy = { ...script, sections: [{ id: '1', sentences: [{ ...script.sections[0].sentences[0], say: brief.text }] }] }
  // ambiguous timing never drops the caption: it is placed proportionally (estimated)
  const fallback = wisdomMeasuredCaptions(legacy, [{ seconds: 5, sentences: [0] }], 5, [])
  assert.ok(fallback!.count >= 1); assert.equal(fallback?.estimated, 1)
  // one unusable measurement does not remove the other sentences' captions
  const partial = wisdomMeasuredCaptions(script, [{ seconds: 0, sentences: [0] }, { seconds: 4, sentences: [1] }], 5, [])
  assert.equal(partial?.sentences, 2)
  assert.equal(wisdomMeasuredCaptions(script, [], 5, [])?.sentences, 2)
  const synchronized = wisdomMeasuredCaptions(legacy, [{ seconds: 5, sentences: [0] }], 5, [{ start: 0, end: 1.4 }])
  assert.match(synchronized!.ass, /0:00:01.40,/); assert.match(synchronized!.ass, /,0:00:05.00,/)
})

test('a Wisdom job FAILED at PACKAGE is retried as the SAME job from RENDER (no new job)', async () => {
  const db = await createTestDb()
  try {
    const store = createJobStore(db), workspaceId = sha256('package-retry-workspace')
    const { job } = await store.createJob({ workspaceId, profile: 'wisdom_longform', sourceAssetId: 'pkg-fixture', idempotencyKey: 'wisdom-package-retry', planRef: 'plan/x', budgetUsd: 5, requestFingerprint: 'pkg-fixture' })
    for (const stage of ['PLAN', 'ASSET', 'RENDER', 'PACKAGE'] as const) {
      const claim = await store.claimJob({ workerId: 'w', stages: [stage] })
      assert.equal(claim?.stage, stage)
      const { attempt } = await store.startStageRun({ jobId: job.id, workerId: 'w', inputHash: 'h' })
      if (stage === 'PACKAGE') await store.failStage({ jobId: job.id, workerId: 'w', attempt, error: { code: 'CAPTION_MISSING', message: 'x' }, retryable: false })
      else await store.completeStage({ jobId: job.id, workerId: 'w', attempt, outputRef: 'o/' + stage, result: {} })
    }
    const queued = await store.retryLongformRender({ jobId: job.id, workspaceId })
    assert.equal(queued.id, job.id); assert.equal(queued.stage, 'RENDER'); assert.equal(queued.status, 'QUEUED')
  } finally { await db.close?.() }
})

test('a completed Wisdom render with captions of an OLDER design is recomposable; the current design is not', async () => {
  const db = await createTestDb()
  try {
    const store = createJobStore(db), workspaceId = sha256('design-retry-workspace')
    const make = async (key: string, captionDesign?: string) => {
      const { job } = await store.createJob({ workspaceId, profile: 'wisdom_longform', sourceAssetId: key, idempotencyKey: key, planRef: 'plan/x', budgetUsd: 5, requestFingerprint: key })
      for (const stage of ['PLAN', 'ASSET', 'RENDER', 'PACKAGE'] as const) {
        assert.equal((await store.claimJob({ workerId: 'w', stages: [stage] }))?.stage, stage)
        const { attempt } = await store.startStageRun({ jobId: job.id, workerId: 'w', inputHash: 'h' })
        const result = stage === 'RENDER' ? { imageRef: 'i', cards: 5, wisdomIntegrated: true, captionStatus: 'synced', ...(captionDesign ? { captionDesign } : {}) } : {}
        await store.completeStage({ jobId: job.id, workerId: 'w', attempt, outputRef: 'o/' + stage, result })
      }
      return job
    }
    const current = await make('current-design', WISDOM_CAPTION_DESIGN)
    const old = await make('old-design')
    const queued = await store.retryLongformRender({ jobId: old.id, workspaceId })
    assert.equal(queued.id, old.id); assert.equal(queued.stage, 'RENDER'); assert.equal(queued.status, 'QUEUED')
    await assert.rejects(store.retryLongformRender({ jobId: current.id, workspaceId }), /NOT_RENDER_RETRYABLE|다시 합성/)
  } finally { await db.close?.() }
})
