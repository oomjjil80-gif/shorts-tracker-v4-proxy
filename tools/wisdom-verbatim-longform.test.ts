import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createMemoryBlobStore, putAddressed, sha256 } from '../lib/jobs/blobs.js'
import { nextBlockDecision } from '../lib/jobs/blockScheduler.js'
import { recipeFor } from '../lib/jobs/recipes.js'
import { makeVerbatimLongformScript, normalizeLongformBrief, longformPackageMetadata, ttsChunks, cardErrors, VERBATIM_BRIEF_DIR } from '../lib/generative/longform.js'
import { titleLayouts } from '../lib/generative/titleThumbnail.js'
import { runOk } from '../lib/media/ffmpeg.js'
import { briefVoice } from '../lib/generative/creativeProfile.js'
import { lockTitlePromise } from '../lib/story/titlePromise.js'
import { createLongformPlanExecutor } from '../worker/stages/longform.js'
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
  assert.equal((await request('job_style_decision', edit)).status, 200)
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
