import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createMemoryBlobStore, putAddressed } from '../lib/jobs/blobs.js'
import { nextBlockDecision } from '../lib/jobs/blockScheduler.js'
import { recipeFor } from '../lib/jobs/recipes.js'
import { makeVerbatimLongformScript, normalizeLongformBrief, longformPackageMetadata, ttsChunks, cardErrors, VERBATIM_BRIEF_DIR } from '../lib/generative/longform.js'
import { briefVoice } from '../lib/generative/creativeProfile.js'
import { lockTitlePromise } from '../lib/story/titlePromise.js'
import { createLongformPlanExecutor } from '../worker/stages/longform.js'
import { scriptApprovalPreview } from '../lib/jobs/http.js'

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
