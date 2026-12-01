import { sha256, type JobBlobStore } from './blobs.js'
import { JobError, type Job, type StageRun } from './types.js'
import { briefVoice, creativeGolden } from '../generative/creativeProfile.js'
import { goldenCacheTag, goldenLockTag, readGoldenLock } from '../generative/goldenStyle.js'
import { anchorNamedThinkerVisual } from '../generative/wisdom.js'
import { ttsCacheIdentity } from '../generative/voiceProfile.js'
import { estimateUsd, reserveUsdOf } from '../generative/usageLedger.js'
import { GEMINI_IMAGE_MODEL } from '../generative/geminiImage.js'
import type { GeneratedBinary } from '../generative/providers.js'
import { claimFlight, readFlight, recordFlight, retryStore } from '../generative/paidFlight.js'

export function provider402(error: unknown) {
  const e = error as { status?: number; code?: string; message?: string } | null
  return e?.status === 402 || e?.code === 'http_402' ||
    /^(?:gemini image|speech generation) failed 402\b/i.test(e?.message || '')
}

export function derivedBillingStop(job: Job, runs: StageRun[]) {
  if (job.profile !== 'wisdom' || job.stage !== 'ASSET' || job.status !== 'FAILED' || job.cancelRequested) return null
  const failed = [...runs].reverse().find(r => r.stage === 'ASSET' && r.kind === 'run' && r.status === 'FAILED')
  const hadUnverifiedFailure = runs.some(r => r.stage === 'ASSET' && r.status === 'FAILED' && !provider402(r.error))
  return failed && provider402(failed.error) && !hadUnverifiedFailure ? failed : null
}

export const recoveryPath = (job: Job) => `asset-recovery/${job.workspaceId}/${job.id}/${job.planRev}.json`
const flightPath = (job: Job, slot: string) => `asset-flight/${job.workspaceId}/${job.id}/${job.planRev}/${slot}`
export const assetSlot = (index: number, kind: 'image' | 'tts') => `${index}-${kind}`
export type AssetRecoveryApproval = { quoteId: string; approvalId?: string; failureId: number; usd: number; assetUsd: number; packagingUsd: number; images: number; audio: number; slots: string[] }

export async function loadAssetPlan(blobs: JobBlobStore, plan: StageRun | null) {
  const result = plan?.result as { scriptRef?: string; briefRef?: string } | null
  const scriptRef = result?.scriptRef
  return {
    scriptRef,
    planned: scriptRef ? await blobs.getJson<any>(scriptRef) : null,
    brief: result?.briefRef ? await blobs.getJson<any>(result.briefRef) : null
  }
}

export const isDerivedWisdomBrief = (brief: any) => !!brief?.derivedFrom?.parentLongformJobId && !!brief?.derivedFrom?.candidateId
export const anchorAssetScript = (planned: any) =>
  anchorNamedThinkerVisual(planned, [planned.title, planned.hook, ...(planned.beats || []).slice(0, 2).map((b: any) => b?.narration)].join(' '))

export function wisdomImageCacheKey(prompt: string, index: number, golden: ReturnType<typeof creativeGolden>, identity: { sha256: string } | null) {
  const tag = golden ? goldenCacheTag(golden) : ''
  const key = 'image-v1|' + prompt + tag
  return !golden || index === 0 ? sha256(key) : identity ? sha256(key + goldenLockTag(identity)) : null
}

type Stored = Omit<GeneratedBinary, 'bytes'> & { ref: string; sha256: string }
export async function readCachedAsset(blobs: JobBlobStore, kind: 'image' | 'tts', key: string | null): Promise<GeneratedBinary & Stored | null> {
  const meta = key ? await blobs.getJson<Stored>(`generative-cache/${kind}/${key}.json`) : null
  if (!meta) return null
  const bytes = meta.ref ? await blobs.getBytes(meta.ref) : null
  if (!bytes?.length || (meta.sha256 && sha256(bytes) !== meta.sha256))
    throw new JobError('ASSET_OUTCOME_UNKNOWN', '이전에 생성한 에셋의 저장 상태를 확인할 수 없어 재생성하지 않았습니다.')
  return { ...meta, bytes }
}

async function flightAsset(blobs: JobBlobStore, state: Awaited<ReturnType<typeof readFlight>>) {
  if (state.state === 'free') return null
  if (state.state === 'done') {
    const saved = state.result as Stored
    const bytes = saved?.ref ? await blobs.getBytes(saved.ref) : null
    if (bytes?.length && sha256(bytes) === saved.sha256) return { ...saved, bytes }
  }
  throw new JobError('ASSET_OUTCOME_UNKNOWN', '이전 유료 요청의 결과를 확인할 수 없어 자동으로 다시 실행하지 않았습니다.')
}

export async function runAssetOnce(blobs: JobBlobStore, job: Job, slot: string, allowed: boolean, generate: () => Promise<GeneratedBinary>) {
  const path = flightPath(job, slot)
  const state = await readFlight(blobs, path)
  if (state.state !== 'free') return (await flightAsset(blobs, state))!
  if (!allowed) throw new JobError('ASSET_QUOTE_CHANGED', '승인한 견적에 없는 이미지·음성은 재생성하지 않았습니다.')
  if (!await claimFlight(blobs, path, state.gen)) {
    const saved = await flightAsset(blobs, await readFlight(blobs, path))
    if (saved) return saved
    throw new JobError('ASSET_OUTCOME_UNKNOWN', '다른 요청에서 이미 처리하고 있습니다.')
  }
  let output: GeneratedBinary
  try { output = await generate() }
  catch (error) {
    // An explicit 402 rejected the request before rendering; transport/5xx/empty success is ambiguous.
    if (provider402(error)) {
      await recordFlight(blobs, path, state.gen, { status: 'failed_safe', reason: 'http_402' })
      throw error
    }
    await recordFlight(blobs, path, state.gen, { status: 'unknown' })
    throw new JobError('ASSET_OUTCOME_UNKNOWN', '이전 유료 요청의 결과를 확인할 수 없어 자동으로 다시 실행하지 않았습니다.')
  }
  const hash = sha256(output.bytes)
  const ref = slot.endsWith('-image') ? `generative-assets/images/${hash}.jpg` : slot.endsWith('-tts') ? `generative-assets/audio/${hash}.mp3` : `asset-flight-results/${hash}.json`
  if (!output.bytes.length || !await retryStore(() => blobs.putBytes(ref, output.bytes, output.contentType)) ||
      !await recordFlight(blobs, path, state.gen, { status: 'done', ref, sha256: hash, contentType: output.contentType, provider: output.provider, model: output.model })) {
    throw new JobError('ASSET_OUTCOME_UNKNOWN', '생성 결과의 저장을 확인할 수 없어 자동으로 다시 실행하지 않았습니다.')
  }
  return output
}

export async function runPackageTextOnce<T>(blobs: JobBlobStore, job: Job, index: number, generate: () => Promise<T>): Promise<T> {
  const result = await runAssetOnce(blobs, job, `package-text-${index}`, true, async () => ({
    bytes: Buffer.from(JSON.stringify(await generate())), contentType: 'application/json', provider: 'openai', model: 'wisdom-publish-kit'
  }))
  return JSON.parse(result.bytes.toString('utf8'))
}

const round = (usd: number) => Math.ceil(usd * 1000) / 1000
export async function quoteAssetRecovery(blobs: JobBlobStore, job: Job, runs: StageRun[]): Promise<AssetRecoveryApproval> {
  const failed = derivedBillingStop(job, runs)
  const plan = [...runs].reverse().find(r => r.stage === 'PLAN' && r.status === 'SUCCEEDED') ?? null
  if (!failed || !plan) throw new JobError('NOT_RESUMABLE', '이미지·음성 단계에서 크레딧 부족으로 중단된 작업만 재개할 수 있습니다.')
  const { planned, brief, scriptRef } = await loadAssetPlan(blobs, plan)
  if (!isDerivedWisdomBrief(brief) || planned?.schema !== 'wisdom-script/1' || !planned.beats?.length)
    throw new JobError('NOT_RESUMABLE', '원본 롱폼 연결과 저장된 대본을 확인할 수 없습니다.')
  const { script } = anchorAssetScript(planned)
  const golden = creativeGolden(brief.creative)
  const identity = golden ? await readGoldenLock(blobs, job.id, golden) : null
  const voice = briefVoice(brief, 'wisdom')
  const slots: string[] = []
  // Legacy workers only persisted a beat after both providers returned. On a speech
  // refusal the current picture may have been paid for without leaving a receipt.
  // No run can have advanced beyond the first narration still absent from storage.
  const legacySpeechPossible = runs.some(r => r.stage === 'ASSET' && r.status === 'FAILED' &&
    !/^(?:제공업체 결제 거절 \(HTTP 402\): )?gemini image failed 402\b/i.test(String((r.error as { message?: string } | null)?.message || '')))
  let firstMissingVoice = Infinity
  const unconfirmedImages: number[] = []
  let images = 0, audio = 0, assetUsd = 0
  const imagePrice = (size: string, inputTokens: number) => {
    const call = { api: 'gemini', model: GEMINI_IMAGE_MODEL, imageSize: size, inputTokens, cachedTokens: 0, outputTokens: 0, reasoningTokens: 0, images: 1, ttsChars: 0 }
    return estimateUsd(call) ?? reserveUsdOf(call)
  }
  for (const [index, beat] of script.beats.entries()) {
    for (const kind of ['image', 'tts'] as const) {
      const slot = assetSlot(index, kind)
      const key = kind === 'image' ? wisdomImageCacheKey(beat.imagePrompt, index, golden, identity) : sha256(ttsCacheIdentity(voice, beat.narration))
      if (kind === 'image' && index === 0 && identity) continue
      if (await readCachedAsset(blobs, kind, key)) continue
      const flight = await readFlight(blobs, flightPath(job, slot))
      const existing = await flightAsset(blobs, flight)
      if (existing) continue
      if (kind === 'tts') firstMissingVoice = Math.min(firstMissingVoice, index)
      if (kind === 'image' && flight.state === 'free' && flight.gen === 0) unconfirmedImages.push(index)
      slots.push(slot)
      if (kind === 'image') { images++; assetUsd += imagePrice('1K', golden ? 3500 : 1000) }
      else {
        audio++
        const call = { api: 'speech', model: voice.model, inputTokens: 0, cachedTokens: 0, outputTokens: 0, reasoningTokens: 0, images: 0, ttsChars: [...beat.narration].length }
        assetUsd += estimateUsd(call) ?? reserveUsdOf(call)
      }
    }
  }
  if (legacySpeechPossible && unconfirmedImages.some(i => i <= firstMissingVoice))
    throw new JobError('ASSET_OUTCOME_UNKNOWN', '음성 중단 직전 이미지의 생성 결과를 확인할 수 없어 재결제를 막았습니다.')
  // Remaining publishing kit: one thumbnail + up to three text attempts. This is an estimate, not a provider price lock.
  const textCall = { api: 'responses', model: process.env.OPENAI_PLAN_MODEL || 'gpt-6-luna', inputTokens: 2500, cachedTokens: 0, outputTokens: 2000, reasoningTokens: 0, images: 0, ttsChars: 0 }
  const packagingUsd = round(imagePrice('2K', 3500) + 3 * (estimateUsd(textCall) ?? reserveUsdOf(textCall)))
  const quote = { failureId: failed.id, assetUsd: round(assetUsd), packagingUsd, usd: round(assetUsd + packagingUsd), images, audio, slots }
  return { ...quote, quoteId: sha256(JSON.stringify([job.id, job.planRev, scriptRef, quote])) }
}
