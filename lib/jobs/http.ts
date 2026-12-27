import { derivedBillingStop, isDerivedWisdomBrief, quoteAssetRecovery, recoveryPath, type AssetRecoveryApproval } from './assetRecovery.js'
import { notifyProductionWorker, isDatabaseQuota } from './workerWake.js'
import { clipHttp, readClip } from './sceneClip.js'
import { anim3dDownload, anim3dHttp } from './anim3d.js'
import { styleApprovalRef, imageStyleFeatures, thumbnailTextOf, parseLongformThumbnailStyle } from '../generative/styleApproval.js'
import { summaryUsd } from '../generative/usageLedger.js'
import { wisdomUploadText } from '../generative/wisdomUploadText.js'
import type { openAiWisdomPublishKit } from '../generative/wisdomThumbnail.js'
import { isSourceShort, loadSourceRights, rightsAllowPublication, SOURCE_CHANNEL_KEY, sourceRights, sourceRightsPath, sourceUploadText, sourceRequestMatchesAsset, sourceManifestRef, verifiedSourcePublication } from './sourcePublication.js'
const uploadTextRef = (jobId: string) => `upload-text/${jobId}.json`
import { approvedThumbnailVersion, composeThumbnailVersion, currentThumbnail, readThumbnailOverride, saveThumbnailVersion } from '../generative/thumbnailOverride.js'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Request, Response } from 'express'
import { createHash } from 'node:crypto'
import { canonicalize } from '../tracker-core/renderManifest.js'
import { createPgDbFromEnv } from './db.js'
import { createJobStore, type JobStore } from './store.js'
import { createVercelJobBlobStore, putAddressed, sha256, type JobBlobStore } from './blobs.js'
import { ApprovalError, requireApproval, recordSpend, type Approval } from '../generative/paidApproval.js'
import { recoverSleepDraft } from './sleepDraftRecovery.js'
import { makeSavedOdysseyScript, offlineOdysseyFingerprint } from './sleepDraftImport.js'
import { PIPELINES } from './pipeline.js'
import { isProfileId, getProfile, profileOf, isWisdomShorts, wisdomCaptionsCurrent } from './profiles.js'
import { createBlockStore, toProgress, type BlockStore } from './blockStore.js'
import { BLOCK_IDS, BLOCKS, type BlockId } from './recipe.js'
import { nextBlockDecision } from './blockScheduler.js'
import { recipeFor, recipeSnapshot } from './recipes.js'
import { SOURCE_SET_RECIPE, validSourceSet, type SourceSetInput } from './sourceSet.js'
import { recipeRefError } from './recipeRef.js'
import { prepareTrackerJobPlan, executableTrackerPlan } from '../trackerJobPlan.js'
import type { ProductionPlan } from '../productionPlan.js'
import { JobError, type Job, type StageRun } from './types.js'
import { validateReferenceProfile, stableHash } from '../reference/contracts.js'
import { analyzeRegisteredReference } from '../reference/serverPipeline.js'
import { buildReferenceProductionBrief } from '../reference/profile.js'
import { normalizeGenerativeBrief, generativeBriefHash } from '../generative/contracts.js'
import { composeTitleThumbnail } from '../generative/titleThumbnail.js'
import { normalizeLongformBrief, longformBriefHash, longformRemasterBrief, normalizeVerbatimPresentation, wisdomDescription, isWisdomEp01, WISDOM_EP01_COPY, verbatimPresentationRef, VERBATIM_BRIEF_DIR, type VerbatimPresentation } from '../generative/longform.js'
import { derivedSourceText, type DerivedShortsDoc } from '../generative/derivedShorts.js'
import { createVoicePreview, PreviewError, VOICE_PREVIEW_TEXT, type PreviewContext, type VoicePreviewResult } from '../generative/voicePreview.js'
import { createTrackerTts, TrackerTtsError, type TrackerTtsExecution } from '../generative/trackerTts.js'
import { creativeContentFor, resolveCreativeProfile, imageStyleFor, visualStyleWrap } from '../generative/creativeProfile.js'
import { ttsUsdOf } from '../generative/seniorLongform.js'
import { openAiTts } from '../generative/providers.js'
import { issueTitlePromise, finalPromiseCheck, verifyPromise, promiseBrief } from '../story/titlePromise.js'

// HTTP adapter for Production Jobs. It is NOT a Vercel function: api/story.ts routes taskType job_* here
// (Hobby plan allows 12 functions). CORS is applied by the router. Domain logic stays in store/gate/pipeline.
// Short requests only: validate, write DB rows, return. Rendering / AI never runs inside a Vercel request.
// Workspace = sha256(X-Sync-Key), the same isolation the cloud-sync API uses.

const MAX_PLAN_BYTES = 200_000
const DEFAULT_BUDGET_USD = Number(process.env.JOB_DEFAULT_BUDGET_USD || 5)
const MAX_BUDGET_USD = 50

export type JobsDeps = {
  getStore: () => Promise<JobStore>
  notifyWorker?: () => Promise<void>
  // block engine (recipes, block progress, approvals); absent = recipe-bound jobs cannot be created and job_blocks reports legacy
  getBlocks?: () => Promise<BlockStore>
  blobs: JobBlobStore
  sourceExists?: (sourceAssetId: string) => Promise<boolean>
  sourceDetails?: (sourceAssetId: string) => Promise<{ title?: string; originalUrl?: string; sha256?: string | null } | null>
  analyzeReference?: typeof analyzeRegisteredReference
  voicePreview?: (input: any, ctx?: PreviewContext) => Promise<VoicePreviewResult>
  trackerTts?: { plan?: (input: any) => Promise<{ calls: number; quote: { task: string; usd: number; calls?: number; note?: string }; recovered?: TrackerTtsExecution['recovered']; retry?: TrackerTtsExecution['retry'] }>; clips: (input: any, opts?: TrackerTtsExecution) => Promise<any>; assemble: (input: any) => Promise<any>; audio?: (ref: string) => Promise<Buffer> }
  // job_upload_text: the publish kit (one text call) and its key (tests inject both)
  uploadKit?: typeof openAiWisdomPublishKit
  openAiKey?: () => string
}

async function cachedWisdomVoice(deps: JobsDeps, workspaceId: string, voiceId: string): Promise<VoicePreviewResult | null> {
  const store = await deps.getStore()
  for (const job of await store.listJobs(workspaceId, 24)) {
    if (job.workspaceId !== workspaceId || job.profile !== 'wisdom_longform') continue
    const run = await store.getLatestSucceeded(job.id, 'ASSET')
    const ref = (run?.result as { assetSpecRef?: string } | null)?.assetSpecRef
    if (!ref?.startsWith('generative-assets/')) continue
    const assets = await deps.blobs.getJson<{ voiceProfileId: string; chunks?: { ref: string; seconds: number; correctedFromSeconds?: number }[] }>(ref)
    if (assets?.voiceProfileId !== voiceId) continue
    const clip = assets.chunks?.filter(item => item.seconds >= 2 && !item.correctedFromSeconds && /^generative-assets\/audio\/[0-9a-f]{64}\.mp3$/u.test(item.ref))
      .sort((a, b) => a.seconds - b.seconds)[0]
    if (!clip) continue
    const signed = await deps.blobs.presign?.(clip.ref, 30 * 60_000)
    if (signed) return { playbackUrl: signed.url, validUntil: signed.validUntil, cache: 'HIT' }
  }
  return null
}

function workspaceOf(req: Request): string {
  const key = String(req.headers['x-sync-key'] || '').trim()
  if (key.length < 24) throw new JobError('UNAUTHORIZED', '유효한 X-Sync-Key가 필요합니다.')
  return createHash('sha256').update(key).digest('hex')
}

export const JOB_TASK_TYPES = ['job_create', 'job_get', 'job_preview', 'job_package', 'job_decision', 'job_cancel', 'job_derived', 'job_retry_render', 'job_remaster', 'job_remaster_yasa', 'job_list', 'job_style', 'job_style_decision', 'job_style_examples', 'job_resume', 'job_asset_recovery_quote', 'job_upload_text', 'job_sleep_draft', 'job_sleep_import', 'job_recover_asset_billing', 'job_blocks', 'job_block_approve', 'job_block_edit'] as const
export type JobTaskType = (typeof JOB_TASK_TYPES)[number]
// Longform voice preview: a short cached sample of the chosen voice (POST; no database)
// 미리듣기 승인 요청 형식(v2): 승인 기능이 없는 옛 서버는 job_ 접두의 알 수 없는 작업을 공급자 호출 전에 400으로 거절한다.
export const VOICE_PREVIEW_TASK = 'longform_voice_preview', VOICE_PREVIEW_V2_TASK = 'job_voice_preview'
// Creative Settings for browser-made content (Story Writer): the server resolves AUTO (POST; no database, no paid call)
export const CREATIVE_RESOLVE_TASK = 'creative_resolve'
// Reported by the free creative_resolve answer. A browser must see ttsApproval >= 1 before it sends ANY paid tts_clips request: an older server
// would run the request at once (no quote step), so the absence of this marker means "do not send".
export const SERVER_CAPABILITIES = Object.freeze({ ttsApproval: 1, imageFlight: 1, batchScenes: 1, voicePreviewApproval: 1 })
// Tracker TTS for browser-made content: voice clips in small batches, then one levelled narration (POST; no database)
export const TTS_CLIPS_TASK = 'tts_clips', TTS_ASSEMBLE_TASK = 'tts_assemble', TTS_AUDIO_TASK = 'tts_audio'
// 제작 6단계: 제목·썸네일 약속 잠금 / 최종본 약속 확인 (POST; no database, no paid call)
export const PROMISE_LOCK_TASK = 'promise_lock', PROMISE_FINAL_TASK = 'promise_final_check'
export const isJobTaskType = (t: unknown): boolean => typeof t === 'string' && (t.startsWith('job_') || [VOICE_PREVIEW_TASK, CREATIVE_RESOLVE_TASK, TTS_CLIPS_TASK, TTS_ASSEMBLE_TASK, TTS_AUDIO_TASK, PROMISE_LOCK_TASK, PROMISE_FINAL_TASK].includes(t))

const STATUS_BY_CODE: Record<string, number> = {
  ANIM3D_DISABLED: 403, ANIM3D_UNAVAILABLE: 503, ANIM3D_BUSY: 503, ANIM3D_TIMEOUT: 422, ANIM3D_COMPUTE_FAILED: 422, ANIM3D_CLOUD_SNAPSHOT_REQUIRED: 409, ANIM3D_APPROVAL_CHANGED: 409,
  METHOD_NOT_ALLOWED: 405, UNAUTHORIZED: 401, NOT_FOUND: 404, BAD_REQUEST: 400, IDEMPOTENCY_KEY_REUSED: 409, NOT_AWAITING_DECISION: 409, JOB_CLOSED: 409,
  JOB_BUSY: 409, STALE_APPROVAL: 409, JOB_ALREADY_STARTED: 409, NOT_AWAITING_APPROVAL: 409, NOT_EDITABLE: 409, PLAN_REV_CONFLICT: 409, UNKNOWN_MANIFEST: 422, QC_NOT_PASSED: 422, SOURCE_ASSET_NOT_FOUND: 404, JOBS_DB_NOT_CONFIGURED: 503, PROMISE_SIGNING_NOT_CONFIGURED: 503,
  VOICE_PREVIEW_UNAVAILABLE: 403, PREVIEW_IN_PROGRESS: 409, PREVIEW_STATE_UNKNOWN: 409, PROVIDER_BILLING: 503, PROVIDER_STOP: 503, PROVIDER_DOWN: 503, PREVIEW_FAILED: 502, TTS_FAILED: 502, TTS_IN_PROGRESS: 409, TTS_STATE_UNKNOWN: 409, TTS_APPROVAL_EXCEEDED: 402, NOT_RENDER_RETRYABLE: 409, NOT_AWAITING_THUMBNAIL: 409, NO_THUMBNAIL: 409, PREREQUISITE_MISSING: 409, THUMBNAIL_BUSY: 409, THUMBNAIL_LOCKED: 409, NOT_RESUMABLE: 409, ASSET_OUTCOME_UNKNOWN: 409, BUDGET_TOO_LOW: 409, NOT_UPLOAD_RECOVERABLE: 409, NOT_SLEEP_RECOVERABLE: 409, RECOVERY_ALREADY_IMPORTED: 409, NOT_ASSET_BILLING_RECOVERABLE: 409, UPLOAD_TEXT_REFUSED: 502
}

type RecoveredPresentation = VerbatimPresentation & { thumbnailRef: string; wisdomThumbnail?: true }
const isVerbatimJob = (job: Job) => job.profile === 'wisdom_longform' && job.planRef?.startsWith(VERBATIM_BRIEF_DIR + '/')

const latest = (runs: StageRun[], stage: string) => [...runs].reverse().find((r) => r.stage === stage && r.status === 'SUCCEEDED')
// Wisdom Longform -> derived Shorts: the parent's recommendation (written by its PLAN) and the children made from it
// (parent/child relation kept next to the recommendation; no new table)
const childrenRef = (parentId: string) => `derived-shorts-children/${parentId}.json`
async function derivedOf(store: JobStore, blobs: JobBlobStore, parentId: string, workspaceId: string) {
  const parent = await store.getJob(parentId, workspaceId)
  if (!parent || parent.profile !== 'wisdom_longform') throw new JobError('NOT_FOUND', 'parent Wisdom Longform job not found')
  const plan = latest(await store.listStageRuns(parent.id), 'PLAN'), d: any = (plan?.result as any)?.derived ?? null
  const doc = d?.ref ? ((await blobs.getJson(d.ref)) as DerivedShortsDoc | null) : null
  const children: Array<{ candidateId: string; jobId: string }> = ((await blobs.getJson(childrenRef(parent.id)).catch(() => null)) as any)?.children ?? []
  return { parent, status: !plan ? 'pending' : String(d?.status || 'off'), doc, children }
}
const referenceReasons = (gate: any): string[] => (gate?.checks || []).filter((c: any) => c.status !== 'PASS').map((c: any) => `${c.status}: ${c.featureId}`)

// What the phone needs: one progress line, the variants, and (later) the final file. No logs, no JSON.
function view(job: Job, runs: StageRun[], publicationAllowed = !isSourceShort(job)) {
  const compile = latest(runs, 'COMPILE')
  const qc = latest(runs, 'AUTO_QC')
  const render = latest(runs, 'RENDER')
  const plan = latest(runs, 'PLAN')
  const pkg = latest(runs, 'PACKAGE')
  const rq: any[] = (qc?.result as any)?.variants || []
  const rr: any[] = (render?.result as any)?.variants || []
  const cv: any[] = (compile?.result as any)?.variants || []
  const recommended = (qc?.result as any)?.recommendedVariantId ?? null
  const variants = (rq.length ? rq : rr.length ? rr : cv).map((v) => ({
    id: v.variantId, label: v.label, manifestHash: v.manifestHash, durationSec: v.duration ?? v.totalDuration ?? null,
    rendered: rr.some((x) => x.variantId === v.variantId), qc: rq.length ? (rq.find((x) => x.variantId === v.variantId)?.gate?.decision ?? null) : null,
    qcReasons: rq.length ? (rq.find((x) => x.variantId === v.variantId)?.gate?.reasons ?? []) : [],
    qcChecks: rq.length ? (rq.find((x) => x.variantId === v.variantId)?.gate?.checks ?? []) : [],
    contentQc: rq.length ? (rq.find((x) => x.variantId === v.variantId)?.contentGate?.decision ?? null) : null,
    contentQcReasons: rq.length ? (rq.find((x) => x.variantId === v.variantId)?.contentGate?.reasons ?? []) : [],
    referenceQc: rq.length ? (rq.find((x) => x.variantId === v.variantId)?.referenceGate?.decision ?? null) : null,
    referenceQcReasons: rq.length ? referenceReasons(rq.find((x) => x.variantId === v.variantId)?.referenceGate) : [],
    referenceQcChecks: rq.length ? (rq.find((x) => x.variantId === v.variantId)?.referenceGate?.checks ?? []) : [],
    publishable: publicationAllowed && rq.find((x) => x.variantId === v.variantId)?.publishable === true,
    recommended: v.variantId === recommended, approved: !!job.approvedManifestHash && v.manifestHash === job.approvedManifestHash
  }))
  const lastFail = [...runs].reverse().find((r) => r.status === 'FAILED')
  const stages = (PIPELINES[job.profile] || []).map((stage, i, all) => ({
    stage, state: job.status === 'COMPLETE' || all.indexOf(job.stage) > i ? 'done' : stage === job.stage ? (job.status === 'FAILED' || job.status === 'CANCELLED' ? 'stopped' : job.status === 'WAITING_USER' ? 'waiting' : 'active') : 'pending'
  }))
  return {
    id: job.id, profile: job.profile, ...(isSourceShort(job) ? { channelKey: SOURCE_CHANNEL_KEY, sourceRightsReady: publicationAllowed } : {}), sourceAssetId: job.sourceAssetId, status: job.status, stage: job.stage, waitReason: job.waitReason,
    budgetUsd: job.budgetUsd, spentUsd: job.spentUsd, planRev: job.planRev, approvedManifestHash: job.approvedManifestHash,
    ...(job.profile === 'wisdom_longform' && job.status === 'COMPLETE' && (render?.result as any)?.imageRef && !wisdomCaptionsCurrent(render?.result) && ((render?.result as any)?.imageOnly || (render?.result as any)?.cards > 0 || (render?.result as any)?.wisdomIntegrated)
      ? { imageOnlyRenderAvailable: true } : {}),
    ...(job.profile === 'wisdom_longform' && (render?.result as any)?.captionStatus ? { captionStatus: (render?.result as any).captionStatus } : {}),
    cancelRequested: job.cancelRequested, createdAt: job.createdAt, updatedAt: job.updatedAt,
    stages, variants, planner: plan ? { provider: (plan.result as any)?.provider ?? null, semantic: (plan.result as any)?.semantic?.status ?? null, fallback: (plan.result as any)?.fallback ?? null } : null,
    manifest: compile ? { hash: compile.outputHash, ref: compile.outputRef, gate: (compile.result as any)?.gate ?? null } : null,
    final: pkg ? { packageRef: (pkg.result as any)?.packageRef ?? null, renderHash: (pkg.result as any)?.renderHash ?? null, durationSec: (pkg.result as any)?.durationSec ?? null, publishable: publicationAllowed && ((pkg.result as any)?.publishable === true || (isSourceShort(job) && rq.some(v => v.manifestHash === job.approvedManifestHash && v.publishable === true))) } : null,
    error: job.status === 'FAILED' ? (lastFail?.error as any)?.message ?? 'failed' : null,
    // paid calls of this job so far (every attempt, failed ones too): estimated USD + call counts per stage / model
    cost: jobCost(runs),
    // Senior: the PLAN's estimate (pictures, image / narration USD) against the budget, shown before the pictures are made
    estimate: (latest(runs, 'PLAN')?.result as any)?.estimate ?? null,
    // a budget stop (Senior ASSET): what is still unpaid and the budget it needs to go on
    budgetStop: job.status === 'WAITING_USER' && job.waitReason === 'BUDGET' ? ((latest(runs, job.stage)?.result as any)?.budget ?? null) : null,
    runs: runs.map((r) => ({ stage: r.stage, kind: r.kind, attempt: r.attempt, status: r.status, error: r.error, finishedAt: r.finishedAt, paidCalls: usageOfRun(r)?.paidCalls ?? 0, estUsd: usageOfRun(r)?.estUsd ?? 0 }))
  }
}
const usageOfRun = (r: StageRun): any => { const u: any = r.usage; return u?.schema === 'usage/1' ? u : u?.ledger?.schema === 'usage/1' ? u.ledger : null }
// estUsd = the CONFIRMED cost (known prices). A call without a confirmed price is never counted as $0: its reserve
// (unverified price list / conservative rate) is unconfirmedUsd, and costStatus says whether the total is confirmed.
export function jobCost(runs: StageRun[]) {
  const byStage: Record<string, { paidCalls: number; estUsd: number; unconfirmedUsd: number; attempts: number }> = {}, byModel: Record<string, { calls: number; estUsd: number | null; unconfirmedUsd: number; outputTokens: number; reasoningTokens: number }> = {}
  let paidCalls = 0, estUsd = 0, unconfirmedUsd = 0
  const unpriced = new Set<string>()
  for (const r of runs) {
    const u = usageOfRun(r); if (!u) continue
    const x = summaryUsd(u)
    const s = (byStage[r.stage] ??= { paidCalls: 0, estUsd: 0, unconfirmedUsd: 0, attempts: 0 }); s.attempts++; s.paidCalls += u.paidCalls; s.estUsd = Number((s.estUsd + x.confirmed).toFixed(4)); s.unconfirmedUsd = Number((s.unconfirmedUsd + x.unconfirmed).toFixed(4))
    paidCalls += u.paidCalls; estUsd += x.confirmed; unconfirmedUsd += x.unconfirmed
    for (const [m, y] of Object.entries<any>(u.byModel ?? {})) { const t = (byModel[m] ??= { calls: 0, estUsd: 0, unconfirmedUsd: 0, outputTokens: 0, reasoningTokens: 0 }); t.calls += y.calls; t.outputTokens += y.outputTokens; t.reasoningTokens += y.reasoningTokens; t.estUsd = t.estUsd === null || y.estUsd === null ? null : Number((t.estUsd + y.estUsd).toFixed(4)); if (y.estUsd === null) t.unconfirmedUsd = Number((t.unconfirmedUsd + summaryUsd({ schema: 'usage/1', estUsd: 0, byModel: { [m]: y }, ...(typeof y.reserveUsd === 'number' ? { unconfirmedUsd: y.reserveUsd } : {}) }).unconfirmed).toFixed(4)) }
    for (const m of u.unpricedModels ?? []) unpriced.add(m)
  }
  // an unconfirmed part appears only where there is one (a job with confirmed prices only keeps its former shape)
  const strip = <T extends { unconfirmedUsd: number }>(o: Record<string, T>) => Object.fromEntries(Object.entries(o).map(([k, v]) => { if (v.unconfirmedUsd) return [k, v]; const { unconfirmedUsd: _u, ...rest } = v; return [k, rest] }))
  return { paidCalls, estUsd: Number(estUsd.toFixed(4)), unconfirmedUsd: Number(unconfirmedUsd.toFixed(4)), totalUsd: Number((estUsd + unconfirmedUsd).toFixed(4)), costStatus: unpriced.size ? 'unconfirmed' : 'confirmed', byStage: strip(byStage), byModel: strip(byModel), unpricedModels: [...unpriced] }
}

function matching(value: unknown, re: RegExp, message: string): string {
  const v = String(value ?? '')
  if (!re.test(v)) throw new JobError('BAD_REQUEST', message)
  return v
}

function need<T>(cond: T, message: string): NonNullable<T> {
  if (!cond) throw new JobError('BAD_REQUEST', message)
  return cond as NonNullable<T>
}

export function createJobsHttp(deps: JobsDeps) {
  const voicePreview = deps.voicePreview ?? createVoicePreview({ blobs: deps.blobs, tts: (t, k, p) => openAiTts(t, k, p) })
  const trackerTts = deps.trackerTts ?? createTrackerTts({ blobs: deps.blobs, tts: (t, k, p) => openAiTts(t, k, p) })
  return async function handler(req: Request, res: Response) {
    res.setHeader('Cache-Control', 'private, no-store')
    try {
      const workspaceId = workspaceOf(req)
      const input: any = req.method === 'GET' ? req.query || {} : req.body && typeof req.body === 'object' ? req.body : {}
      let taskType = String(input.taskType || '')
      if (taskType.startsWith('job_anim3d')) {
        if (req.method !== 'POST') throw new JobError('METHOD_NOT_ALLOWED','POST required')
        if (taskType === 'job_anim3d_download') return res.type('video/mp4').send(await anim3dDownload(await deps.getStore(),deps.blobs,workspaceId,input))
        if (!['job_anim3d','job_anim3d_check','job_anim3d_status','job_anim3d_asset'].includes(taskType)) throw new JobError('BAD_REQUEST','지원하지 않는 3D 작업입니다.')
        try { return res.status(200).json({ok:true,...await anim3dHttp(deps.getStore,deps.blobs,workspaceId,input,deps.notifyWorker)}) }
        catch (e) {
          if (e instanceof ApprovalError) return res.status(e.code === 'APPROVAL_USED' ? 409 : 402).json({ok:false,error:{code:e.code,message:e.message},...e.extra})
          throw e
        }
      }
      if (taskType === 'job_scene_clip_download') {
        if (req.method !== 'POST') throw new JobError('METHOD_NOT_ALLOWED','POST required')
        const store = await deps.getStore()
        const job = await store.getJob(String(input.jobId || ''),workspaceId)
        if (job?.profile !== 'tracker_scene_clip' || job.status !== 'COMPLETE') throw new JobError('NOT_FOUND','영상이 없습니다.')
        const run = await store.getLatestSucceeded(job.id,'ASSET')
        const data = run?.outputRef && await readClip(deps.blobs,run.outputRef)
        if (!data) throw new JobError('NOT_FOUND','영상 파일이 없습니다.')
        return res.type('video/mp4').send(data)
      }
      if (taskType === 'job_scene_clip' || taskType === 'job_scene_clip_status') {
        if (req.method !== 'POST') throw new JobError('METHOD_NOT_ALLOWED','POST required')
        try { return res.status(200).json({ok:true,...await clipHttp(await deps.getStore(),deps.blobs,workspaceId,input,deps.notifyWorker)}) }
        catch (e) {
          if (e instanceof ApprovalError) return res.status(e.code === 'APPROVAL_USED' ? 409 : 402).json({ok:false,error:{code:e.code,message:e.message},...e.extra})
          if ((e as {code?: string})?.code === '53000') return res.status(503).json({ok:false,error:{
            code:'CLIP_STORAGE_UNAVAILABLE',message:'영상 작업 DB 사용 한도가 초과되어 요청을 진행할 수 없습니다.'
          }})
          throw e
        }
      }
      if (taskType === TTS_CLIPS_TASK || taskType === TTS_ASSEMBLE_TASK) {
        if (req.method !== 'POST') throw new JobError('METHOD_NOT_ALLOWED', `${taskType} requires POST`)
        try {
          if (taskType === TTS_ASSEMBLE_TASK) return res.status(200).json({ ok: true, ...(await trackerTts.assemble(input)) }) // free: ffmpeg only
          // tts_clips: cached clips are free; any clip that must be generated needs a server-issued single-use approval whose amount
          // covers the current quote, and the call never makes more provider calls than the approval covered.
          // Request shape v2: the clips arrive as `items` (the quote request and the approved request share it). A server that predates the
          // approval step reads only `clips`, finds none and rejects with BAD_REQUEST BEFORE any provider call — so no version switch between
          // the capability check, the quote and the execution (deploy, rollback, mixed instances) can start an unapproved generation.
          // The approval stays bound to the request exactly as received (items form), so quote and execution hash identically.
          const body = Array.isArray(input.items) && input.clips === undefined ? { ...input, clips: input.items } : input
          const planned = trackerTts.plan ? await trackerTts.plan(body) : null
          const approval = planned && planned.calls > 0 ? await requireApproval(deps.blobs, { ws: workspaceId, input, quote: planned.quote }) : null
          try { return res.status(200).json({ ok: true, ...(await trackerTts.clips(body, planned ? { maxCalls: planned.calls, flightId: approval?.approvalId, recovered: planned.recovered, retry: planned.retry } : {})) }) }
          finally { if (approval) await recordSpend(deps.blobs, { ws: workspaceId, approval }) } // even a failed call may have been billed
        } catch (e: any) {
          if (e instanceof ApprovalError) return res.status(e.code === 'APPROVAL_USED' ? 409 : 402).json({ ok: false, error: { code: e.code, message: e.message }, ...e.extra })
          if (e instanceof TrackerTtsError) throw new JobError(e.code as any, e.message)
          throw e
        }
      }
      // the assembled narration's bytes through the API (same origin rules as every job call; no storage CORS needed)
      if (taskType === TTS_AUDIO_TASK) {
        if (req.method !== 'GET') throw new JobError('METHOD_NOT_ALLOWED', `${taskType} requires GET`)
        try { const bytes = await trackerTts.audio!(String(input.ref || '')); res.setHeader('Content-Type', 'audio/mp4'); res.setHeader('Content-Length', String(bytes.length)); return res.status(200).end(bytes) }
        catch (e: any) { if (e instanceof TrackerTtsError) throw new JobError(e.code as any, e.message); throw e }
      }
      if (taskType === PROMISE_LOCK_TASK || taskType === PROMISE_FINAL_TASK) {
        if (req.method !== 'POST') throw new JobError('METHOD_NOT_ALLOWED', `${taskType} requires POST`)
        if (taskType === PROMISE_LOCK_TASK) {
          const r = issueTitlePromise(input) // 서버가 서명한 승인만 유효하다
          if (!r.ok) throw new JobError((r.code === 'PROMISE_SIGNING_NOT_CONFIGURED' ? 'PROMISE_SIGNING_NOT_CONFIGURED' : 'BAD_REQUEST') as any, `제목·썸네일을 확정할 수 없습니다: ${r.errors.join('; ')}`)
          return res.status(200).json({ ok: true, promise: r.promise })
        }
        return res.status(200).json({ ok: true, check: finalPromiseCheck(input.approvedPromise, { title: input.title, thumbnailLines: input.thumbnailLines, narration: input.narration }) })
      }
      if (taskType === CREATIVE_RESOLVE_TASK) {
        if (req.method !== 'POST') throw new JobError('METHOD_NOT_ALLOWED', `${taskType} requires POST`)
        try {
          const content = creativeContentFor(input.family, input.format)
          const c = resolveCreativeProfile(content, input, String(input.topic || '').slice(0, 2000))
          // styleWrap: the style text for prompts the user copies by hand (null when nothing is added)
          return res.status(200).json({ ok: true, capabilities: SERVER_CAPABILITIES, creative: { schema: c.schema, content, family: input.family, format: input.format, requested: c.requested, resolved: c.resolved }, styleWrap: visualStyleWrap(imageStyleFor({ content, requested: c.requested, resolved: c.resolved })) })
        } catch (e: any) { throw new JobError('BAD_REQUEST', String(e?.message || e)) }
      }
      if (taskType === VOICE_PREVIEW_TASK || taskType === VOICE_PREVIEW_V2_TASK) {
        if (req.method !== 'POST') throw new JobError('METHOD_NOT_ALLOWED', `${taskType} requires POST`)
        const wisdomLongform = taskType === VOICE_PREVIEW_V2_TASK && (input.family === undefined
          ? (input.profile ?? 'wisdom_longform') === 'wisdom_longform'
          : input.family === 'wisdom' && input.format === 'longform')
        // Recheck the operator allowlist whenever new generation may be considered.
        const mayCreatePreview = () => wisdomLongform && (process.env.VOICE_PREVIEW_WORKSPACE_IDS ?? '').split(/[,\s]+/u).includes(workspaceId)
        let approval: Approval | undefined
        let attempted = false
        try {
          const r = await voicePreview(input, {
            ...(wisdomLongform ? { cachedFallback: async (voice) => {
              try { return await cachedWisdomVoice(deps, workspaceId, voice.id) }
              catch {
                // An inaccessible workspace cache is not proof of absence. For a workspace
                // without creation permission, report the restriction (never offer a quote).
                // Authorized workspaces still fail closed on storage/database uncertainty.
                if (!mayCreatePreview()) throw new PreviewError('VOICE_PREVIEW_UNAVAILABLE', '저장된 작업 음성을 확인하지 못했고 새 미리듣기 생성 권한이 등록되어 있지 않습니다.')
                throw new PreviewError('PREVIEW_FAILED', '저장된 작업 음성을 확인하지 못했습니다. 잠시 후 다시 눌러 주세요.')
              }
            } } : {}),
            beforeProvider: async (voice) => {
              // The sync key selects the workspace. Only an operator-configured workspace can spend on new previews.
              if (!mayCreatePreview()) throw new PreviewError('VOICE_PREVIEW_UNAVAILABLE', '이 설정과 일치하는 저장 음성이 없고, 이 작업공간에는 새 미리듣기 생성 권한이 등록되어 있지 않습니다.')
              approval = await requireApproval(deps.blobs, {
                ws: workspaceId, input: { ...input, resolvedVoiceId: voice.id }, quote: { task: VOICE_PREVIEW_V2_TASK,
                  calls: 1, usd: Math.max(0.001, Math.ceil(ttsUsdOf([...VOICE_PREVIEW_TEXT].length) * 10_000) / 10_000),
                  note: '선택한 목소리·말투·속도로 짧은 미리듣기 1회 생성' },
              })
            },
            onProviderAttempt: () => { attempted = true },
          })
          return res.status(200).json({ ok: true, playbackUrl: r.playbackUrl, validUntil: r.validUntil, cache: r.cache })
        } catch (e: any) {
          if (e instanceof PreviewError) throw new JobError(e.code as any, e.message)
          throw e
        } finally {
          if (approval && attempted) await recordSpend(deps.blobs, { ws: workspaceId, approval })
        }
      }
      if (taskType === 'job_source_publication') {
        if (req.method !== 'GET' && req.method !== 'POST') throw new JobError('METHOD_NOT_ALLOWED', 'GET or POST required')
        const sourceId = matching(req.method === 'GET' ? req.query?.sourceAssetId : input.sourceAssetId, /^src_[A-Za-z0-9_]{8,120}$/, 'sourceAssetId is invalid')
        const source = await deps.sourceDetails?.(sourceId)
        if (!source) throw new JobError('SOURCE_ASSET_NOT_FOUND', 'source asset not found')
        const rights = req.method === 'POST' ? sourceRights(input.rights) : await loadSourceRights(deps.blobs, workspaceId, sourceId)
        if (req.method === 'POST') {
          if (rights.status !== 'unknown') need(rightsAllowPublication(rights), '원작자, 허용 범위, 증빙 및 발행 허용 확인을 입력해 주세요.')
          await deps.blobs.putJson(sourceRightsPath(workspaceId, sourceId), rights, { overwrite: true })
        }
        return res.status(200).json({ ok: true, rights, publishable: rightsAllowPublication(rights), originalUrl: source.originalUrl ?? null })
      }

      const expectedMethod = taskType === 'job_get' || taskType === 'job_asset_recovery_quote' || taskType === 'job_sleep_draft' || taskType === 'job_list' || taskType === 'job_style' || taskType === 'job_style_examples' || taskType === 'job_preview' || taskType === 'job_package' || taskType === 'job_derived' || taskType === 'job_blocks' ? 'GET' : 'POST'
      if (!JOB_TASK_TYPES.includes(taskType as JobTaskType)) throw new JobError('BAD_REQUEST', `unknown job taskType: ${taskType || '(none)'}`)
      if (req.method !== expectedMethod) throw new JobError('METHOD_NOT_ALLOWED', `${taskType} requires ${expectedMethod}`)

      // routing/validation errors never need the database
      const store = await deps.getStore()

      const presentationFor = (job: Job) => job.profile === 'wisdom_longform' && job.status === 'COMPLETE'
        ? deps.blobs.getJson<RecoveredPresentation>(verbatimPresentationRef(job.id))
        : null

      if (taskType === 'job_preview') {
        // Short-lived playback URLs for renders that belong to THIS job (paths come from its own stage results, never from the caller).
        const id = need(String(req.query?.id || ''), 'id is required')
        const job = await store.getJob(id, workspaceId)
        if (!job) throw new JobError('NOT_FOUND', 'job not found')
        const runs = await store.listStageRuns(job.id)
        const qc = latest(runs, 'AUTO_QC'), render = latest(runs, 'RENDER'), compile = latest(runs, 'COMPILE')
        const rows: any[] = (qc?.result as any)?.variants || (render?.result as any)?.variants || []
        const recommended = (qc?.result as any)?.recommendedVariantId ?? null
        const previews = []
        for (const v of rows) {
          if (typeof v.renderRef !== 'string' || !v.renderRef.startsWith('renders/')) continue
          const signed = await deps.blobs.presign?.(v.renderRef)
          const isWisdomLongform = job.profile === 'wisdom_longform'
          const posterRef = isWisdomLongform ? (render?.result as any)?.imageRef : v.posterRef
          const posterDir = isWisdomLongform ? 'generative-assets/images/' : 'renders/'
          const sheet = typeof posterRef === 'string' && posterRef.startsWith(posterDir) ? await deps.blobs.presign?.(posterRef) : null
          if (!signed) continue
          const publicationAllowed = !isSourceShort(job) || (v.publishable === true && !!await verifiedSourcePublication(
            deps.blobs, job, v.manifestHash, sourceManifestRef(render, compile, v.manifestHash, v.renderRef), deps.sourceExists,
          ))
          previews.push({ variantId: v.variantId, label: v.label, durationSec: v.duration ?? null, qc: v.gate?.decision ?? null, qcReasons: v.gate?.reasons ?? [], contentQc: v.contentGate?.decision ?? null, contentQcReasons: v.contentGate?.reasons ?? [], referenceQc: v.referenceGate?.decision ?? null, referenceQcReasons: referenceReasons(v.referenceGate), referenceQcChecks: v.referenceGate?.checks ?? [], publishable: publicationAllowed && v.publishable === true, recommended: v.variantId === recommended, approved: !!job.approvedManifestHash && v.manifestHash === job.approvedManifestHash, url: signed.url, validUntil: signed.validUntil, posterUrl: sheet?.url ?? null })
        }
        return res.status(200).json({ ok: true, jobId: job.id, status: job.status, stage: job.stage, previews })
      }

      if (taskType === 'job_derived') {
        // the parent's derived Shorts: recommended candidates (none / not yet / off are answers too) and the children made
        const d = await derivedOf(store, deps.blobs, need(String(req.query?.id || ''), 'id is required'), workspaceId)
        const children = []
        for (const c of d.children) { const j = await store.getJob(c.jobId, workspaceId); if (j) children.push({ candidateId: c.candidateId, jobId: j.id, status: j.status, stage: j.stage, shortTitle: d.doc?.candidates.find((x) => x.id === c.candidateId)?.shortTitle ?? '' }) }
        return res.status(200).json({ ok: true, status: d.status, parent: { id: d.parent.id, title: d.doc?.parentLongformTitle ?? null, status: d.parent.status }, candidates: (d.doc?.candidates ?? []).map(({ source, score, ...c }) => c), children })
      }

      if (taskType === 'job_package') {
        const id = need(String(req.query?.id || ''), 'id is required')
        const job = await store.getJob(id, workspaceId)
        if (!job) throw new JobError('NOT_FOUND', 'job not found')
        const runs = await store.listStageRuns(job.id)
        const pkg = latest(runs, 'PACKAGE')
        const plan = latest(runs, 'PLAN')
        if (!pkg?.outputRef) throw new JobError('NOT_FOUND', 'package not found')
        let packageJson:any = await deps.blobs.getJson(pkg.outputRef)
        if (isSourceShort(job)) {
          const picked = (latest(runs, 'AUTO_QC')?.result as any)?.variants?.find((v: any) => v.manifestHash === job.approvedManifestHash)
          const hash = job.approvedManifestHash || ''
          const finalRef = packageJson?.finalRenderRef
          const manifestRef = typeof finalRef === 'string' && packageJson?.manifestHash === hash
            ? sourceManifestRef(latest(runs, 'RENDER'), latest(runs, 'COMPILE'), hash, finalRef) : null
          const rights = await verifiedSourcePublication(deps.blobs, job, hash, manifestRef, deps.sourceExists)
          const publishable = !!rights && (picked?.publishable === true || packageJson?.publishable === true)
          const upload = publishable && rights
            ? (packageJson?.metadata?.title ? packageJson.metadata : await sourceUploadText(deps.blobs, job, runs, await deps.sourceDetails?.(job.sourceAssetId) ?? null, rights.creator))
            : null
          return res.status(200).json({ ok: true, jobId: job.id, package: { ...packageJson, publishable, channelKey: SOURCE_CHANNEL_KEY, metadata: upload }, upload })
        }
        const scriptRef = (plan?.result as any)?.scriptRef
        const script:any = scriptRef ? await deps.blobs.getJson(scriptRef) : null
        if (profileOf(job.profile)?.packageView === 'longform') {
          const presentation = await presentationFor(job)
          const editable = job.profile === 'wisdom_longform' && !!script && !script.sleepClassic
          if (editable) {
            const metadata = packageJson.metadata ?? {}
            const title = presentation?.title ?? metadata.title ?? script.title
            const currentThumb = presentation?.wisdomThumbnail || !packageJson.wisdomThumbnail ? presentation : null
            const published = presentation?.publication ?? metadata
            const description = typeof published.description === 'string' ? published.description : ''
            packageJson = { ...packageJson,
              ...(currentThumb ? { thumbnailRef: currentThumb.thumbnailRef,
                thumbnailLines: currentThumb.thumbnailLines.map((text, index) => ({
                  text, color: index > 0 && index === currentThumb.thumbnailLines.length - 1 ? 'red' : 'white',
                })) } : {}),
              metadata: { ...metadata, ...published, title,
                description: presentation?.publication ? description : wisdomDescription(description, title, metadata.title, script.title) } }
          }
          const editablePresentation = editable ? { title: packageJson.metadata.title,
            thumbnailLines: isWisdomEp01(packageJson.metadata.title) && !presentation?.wisdomThumbnail && !packageJson.wisdomThumbnail
              ? WISDOM_EP01_COPY : (packageJson.thumbnailLines ?? (script.verbatimNarration !== undefined && !script.lockedThumbnailLines ? [] : script.thumbnail?.lines) ?? []).map((line: { text: string }) => line.text) } : null
          const thumb = typeof packageJson?.thumbnailRef === 'string' && packageJson.thumbnailRef.startsWith('renders/') ? await deps.blobs.presign?.(packageJson.thumbnailRef) : null
          const video = typeof packageJson?.finalRenderRef === 'string' && packageJson.finalRenderRef.startsWith('renders/') ? await deps.blobs.presign?.(packageJson.finalRenderRef) : null
          return res.status(200).json({ ok:true, jobId:job.id, package:packageJson, upload: packageJson?.metadata ?? null, thumbnailUrl: thumb?.url ?? null, videoUrl: video?.url ?? null, script: script ? { title:presentation?.title ?? script.title, hook:script.hook } : null, ...(editablePresentation ? { verbatimPresentation: editablePresentation } : {}) })
        }
        // Wisdom Shorts: server-made click thumbnail when PACKAGE produced one (older jobs have none)
        const shortsThumb = typeof packageJson?.thumbnailRef === 'string' && packageJson.thumbnailRef.startsWith('renders/') ? await deps.blobs.presign?.(packageJson.thumbnailRef) : null
        const recovered: any = packageJson?.metadata?.title ? null : await deps.blobs.getJson(uploadTextRef(job.id)).catch(() => null)
        return res.status(200).json({ ok:true, jobId:job.id, package:packageJson, upload: packageJson?.metadata?.title ? packageJson.metadata : (recovered?.metadata ?? null), ...(recovered ? { uploadRecovered: { at: recovered.at } } : {}), thumbnailUrl: shortsThumb?.url ?? null, script: script ? { title:script.title, hook:script.hook, ending:script.ending, beats:(script.beats||[]).map((b:any)=>({ narration:b.narration })) } : null })
      }

      if (taskType === 'job_recover_asset_billing') {
        // Explicit, zero-cost same-Job recovery; credits are NOT charged or checked.
        // Keep the successful offline PLAN and cached Gemini image; wait for OpenAI TTS funds.
        const jobId = need(String(input.jobId || ''), 'jobId is required')
        const job = await store.parkRecoveredOdysseyAssetBilling({jobId, workspaceId})
        return res.status(200).json({
          ok: true, job: view(job, await store.listStageRuns(job.id)),
          unchangedJob: true, zeroPaidCalls: true, status: 'WAITING_USER',
          waitReason: 'PROVIDER_DOWN', resumeRequiresOpenAiCredits: true
        })
      }

      if (taskType === 'job_sleep_import') {
        // User-authenticated, explicit offline-manuscript import. NEVER run PLAN/ASSET
        // or any provider here. Same old FAILED job, paused before new paid work.
        const jobId = need(String(input.jobId || ''), 'jobId is required')
        const job = await store.getJob(jobId, workspaceId)
        if (!job || !job.planRef || job.profile !== 'wisdom_longform') throw new JobError('NOT_FOUND', 'Odyssey job not found')
        const brief: any = await deps.blobs.getJson(job.planRef)
        let script: ReturnType<typeof makeSavedOdysseyScript>
        try { script = makeSavedOdysseyScript(input.package, jobId, brief) }
        catch (e: any) { throw new JobError('BAD_REQUEST', String(e?.message || e)) }
        const fingerprint = offlineOdysseyFingerprint(script)
        const stored = await putAddressed(deps.blobs, 'generative-scripts', script)
        if (fingerprint !== offlineOdysseyFingerprint(script)) throw new JobError('BAD_REQUEST', 'import hash changed unexpectedly')
        const restored = await store.restoreSleepPlan({jobId:job.id, workspaceId, scriptRef:stored.path, scriptHash:stored.sha256, chapterCount:script.sections.length})
        await deps.notifyWorker?.()
        return res.status(200).json({ok:true, jobId:restored.id, jobStatus:restored.status, stage:restored.stage,
          restoredChapters:script.sections.length, scriptRef:stored.path,
          externalPaidCalls:0, productionGptReview:false, pausedBeforePaidAssets:true})
      }

      if (taskType === 'job_sleep_draft') {
        // Workspace-authenticated, read-only salvage, including FAILED jobs.
        // Do NOT call PLAN, Claude, GPT, TTS, IMAGE, or restart anything.
        const id = need(String(req.query?.id || ''), 'id is required')
        const job = await store.getJob(id, workspaceId)
        if (!job || job.profile !== 'wisdom_longform' || !job.planRef) throw new JobError('NOT_FOUND', 'Odyssey job not found')
        const brief: any = await deps.blobs.getJson(job.planRef)
        if (brief?.sleepClassic !== 'odyssey-cyclops-v1') throw new JobError('NOT_FOUND', 'not an Odyssey sleep job')
        const draft = await recoverSleepDraft(deps.blobs, job.planRef)
        return res.status(200).json({ ok:true, jobId:job.id, jobStatus:job.status, ...draft })
      }

      if (taskType === 'job_asset_recovery_quote') {
        const id = need(String(req.query?.id || ''), 'id is required')
        const job = await store.getJob(id, workspaceId)
        if (!job) throw new JobError('NOT_FOUND', 'job not found')
        const runs = await store.listStageRuns(job.id)
        const { quoteId, usd, assetUsd, packagingUsd, images, audio } = await quoteAssetRecovery(deps.blobs, job, runs)
        if (Math.max(job.spentUsd, jobCost(runs).totalUsd) + usd > job.budgetUsd)
          throw new JobError('BUDGET_TOO_LOW', '기존 Job의 남은 예산을 초과합니다.')
        try { await requireApproval(deps.blobs, { ws: workspaceId, input: { jobId: id, quoteId }, quote: { task: 'job_asset_recovery', usd } }) }
        catch (e) {
          if (e instanceof ApprovalError && e.code === 'COST_APPROVAL_REQUIRED')
            return res.status(200).json({ ok: true, quote: { jobId: id, quoteId, usd, assetUsd, packagingUsd, images, audio, approval: e.extra.approval } })
          throw e
        }
      }

      if (taskType === 'job_get') {
        const id = need(String(req.query?.id || ''), 'id is required')
        const job = await store.getJob(id, workspaceId)
        if (!job) throw new JobError('NOT_FOUND', 'job not found')
        // a remaster child names its source job (the screen links back to it)
        const brief: any = job.planRef ? await deps.blobs.getJson(job.planRef).catch(() => null) : null
        if (job.status === 'QUEUED' && (!job.runAfter || job.runAfter.getTime() <= Date.now())) await deps.notifyWorker?.()
        const runs = await store.listStageRuns(job.id)
        const sourceBriefRef = (latest(runs, 'PLAN')?.result as any)?.briefRef
        const assetStop = job.profile === 'wisdom' && job.stage === 'ASSET' && job.status === 'FAILED'
        const sourceBrief = assetStop && sourceBriefRef ? await deps.blobs.getJson<any>(sourceBriefRef).catch(() => null) : null
        const presentation = await presentationFor(job)
        const derived = isDerivedWisdomBrief(sourceBrief)
        const assetRecovery = assetStop && (derived || job.idempotencyKey.startsWith('derived-'))
          ? { available: derived && !!derivedBillingStop(job, runs) } : null
        return res.status(200).json({ ok: true, job: { ...view(job, runs, !isSourceShort(job) || rightsAllowPublication(await loadSourceRights(deps.blobs, workspaceId, job.sourceAssetId))), assetRecovery, ...(presentation?.title || isVerbatimJob(job) ? { confirmedTitle: presentation?.title ?? brief?.scriptTitle } : {}), remasterOf: brief?.remaster?.sourceJobId ?? null } })
      }

      // THUMBNAIL FIRST: the thumbnail waiting for approval (or the approved one) and the representative check, for the phone
      // ONE-OFF publish of the candidate 그림체 examples the worker already drew (STYLE_EXAMPLES_RUN): short links to
      // exactly the files its run record names (no other path, no picture is made). confirm=1 marks the run published,
      // after which this answers 410 for good.
      if (taskType === 'job_style_examples') {
        const run = String(req.query?.run || '')
        need(/^[a-z0-9-]{1,32}$/.test(run), 'run is required')
        const base = `style-examples/candidates/${run}`, rec: any = await deps.blobs.getJson(`${base}/run.json`).catch(() => null)
        if (!rec || rec.status !== 'done') throw new JobError('NOT_FOUND', 'no finished example run')
        if (await deps.blobs.getJson(`${base}/published.json`).catch(() => null)) return res.status(410).json({ ok: false, error: { code: 'ALREADY_PUBLISHED', message: 'this run was already published' } })
        if (String(req.query?.confirm || '') === '1') { await deps.blobs.putJson(`${base}/published.json`, { at: new Date().toISOString() }, { overwrite: false }); return res.status(200).json({ ok: true, published: true }) }
        const files: Record<string, string> = {}
        for (const [k, ref] of Object.entries<string>(rec.files ?? {})) { if (!String(ref).startsWith(`${base}/`)) continue; const s = await deps.blobs.presign?.(ref, 30 * 60_000).catch(() => null); if (s) files[k] = s.url }
        return res.status(200).json({ ok: true, run, order: rec.order ?? [], errors: rec.errors ?? {}, report: rec.report ?? {}, files })
      }
      if (taskType === 'job_style' && req.query?.id) {
        const frameJob=await store.getJob(String(req.query.id),workspaceId)
        if(frameJob?.profile==='yasa_shorts'){
          const rec:any=await deps.blobs.getJson(`yasa-first-frame/${frameJob.id}.json`).catch(()=>null)
          const url=rec?.ref&&deps.blobs.presign?(await deps.blobs.presign(rec.ref).catch(()=>null))?.url??null:null
          const versions=await Promise.all((rec?.history||[]).map(async(h:any)=>({attempt:h.attempt,style:h.style,thumbnailUrl:deps.blobs.presign?(await deps.blobs.presign(h.ref).catch(()=>null))?.url||null:null})))
          return res.status(200).json({ok:true,style:rec?{status:rec.status,awaiting:frameJob.status==='WAITING_USER'&&frameJob.stage==='ASSET',attempt:rec.attempt,thumbnailUrl:url,firstFrameStyle:rec.style,regenerating:rec.regenerate===true,versions}:null})
        }
      }
      if (taskType === 'job_style') {
        const id = need(String(req.query?.id || ''), 'id is required')
        const job = await store.getJob(id, workspaceId)
        if (!job) throw new JobError('NOT_FOUND', 'job not found')
        const rec: any = await deps.blobs.getJson(styleApprovalRef(job.id)).catch(() => null)
        if (!rec) return res.status(200).json({ ok: true, style: null })
        const cur = rec.status === 'approved' ? rec.approved : rec.attempts?.at(-1)
        const url = async (ref?: string) => (ref && deps.blobs.presign ? (await deps.blobs.presign(ref).catch(() => null))?.url ?? null : null)
        const awaiting = job.status === 'WAITING_USER' && job.waitReason === 'DECISION' && job.stage === 'ASSET'
        // a replacement made after approval (썸네일만 다시 생성 / 문구 수정) is the thumbnail shown and delivered
        const ov = rec.status === 'approved' ? await readThumbnailOverride(deps.blobs, job.id) : null
        const shown = rec.status === 'approved' ? (ov?.current ?? approvedThumbnailVersion(rec)) : null
        return res.status(200).json({ ok: true, style: {
          status: rec.status, awaiting, attempt: cur?.n ?? 0, attempts: rec.attempts?.length ?? 0, versions: rec.status === 'pending' ? await Promise.all((rec.attempts ?? []).slice(0, -1).map(async (a: any) => ({ attempt: a.n, thumbnailUrl: await url(a.thumbnailRef) }))) : [], thumbnailUrl: await url(ov?.current.thumbnailRef ?? cur?.thumbnailRef),
          thumbnailText: shown?.text ?? null, redrawingThumbnail: !!rec.thumbnailRequest,
          replacement: ov ? { n: ov.current.n, source: ov.current.source, text: ov.current.text, imageIssues: ov.current.imageIssues, check: ov.current.check ? { ok: ov.current.check.ok, score: ov.current.check.judge?.score ?? null, differences: ov.current.check.judge?.differences ?? [] } : null, versions: ov.history.length } : null,
          copy: (rec.attempts?.at(-1)?.lines ?? []).map((l: any) => String(l?.text || '')), issues: ov ? ov.current.imageIssues : [...(rec.attempts?.at(-1)?.copyIssues ?? []), ...(rec.attempts?.at(-1)?.imageIssues ?? [])],
          regenerating: rec.regenerate === true, redrawingRepresentative: rec.redrawRepresentative === true,
          representative: rec.representative ? { status: rec.representative.status, distance: rec.representative.distance, url: await url(rec.representative.ref), ...(rec.representative.accepted ? { accepted: true } : {}) } : null
        } })
      }

      // this workspace's jobs, newest first: id, kind, state, title (the brief's topic) and the source of a remaster.
      // The phone merges it into its own list, so a finished job on the server is never lost from the screen.
      if (taskType === 'job_list') {
        const jobs = await store.listJobs(workspaceId, Number(req.query?.limit) || 50)
        const out = await Promise.all(jobs.map(async (j) => {
          const brief: any = getProfile(j.profile).input !== 'source_asset' ? (j.planRef ? await deps.blobs.getJson(j.planRef).catch(() => null) : null) : null
          const presentation = await presentationFor(j)
          const confirmedTitle = presentation?.title ?? (isVerbatimJob(j) ? brief?.scriptTitle : undefined)
          return { id: j.id, profile: j.profile, ...(isSourceShort(j) ? { channelKey: SOURCE_CHANNEL_KEY } : {}), status: j.status, stage: j.stage, sourceAssetId: j.sourceAssetId, createdAt: j.createdAt, updatedAt: j.updatedAt, title: confirmedTitle || (typeof brief?.text === 'string' ? brief.text.slice(0, 80) : null), ...(confirmedTitle ? { confirmedTitle } : {}), remasterOf: brief?.remaster?.sourceJobId ?? null }
        }))
        return res.status(200).json({ ok: true, jobs: out })
      }

      const body: any = input

      // 승인 / 다시 생성 of the thumbnail: the SAME job continues (approve -> the pictures in that style; regenerate -> one
      // new thumbnail). Only a job waiting for its thumbnail; the decision names the attempt the user saw.
      if(taskType==='job_style_decision'&&body.jobId){
        const frameJob=await store.getJob(String(body.jobId),workspaceId)
        if(frameJob?.profile==='yasa_shorts'){
          const action=String(body.action||'')
          need(['approve','regenerate','select'].includes(action),'unsupported action')
          const ref=`yasa-first-frame/${frameJob.id}.json`
          const rec:any=await deps.blobs.getJson(ref).catch(()=>null)
          if(!rec||rec.status!=='pending'||rec.regenerate)throw new JobError('NO_THUMBNAIL','no pending first frame')
          if(frameJob.status!=='WAITING_USER'||frameJob.waitReason!=='DECISION'||frameJob.stage!=='ASSET')throw new JobError('NOT_AWAITING_THUMBNAIL','job is not awaiting approval')
          if(body.attempt!==undefined&&Number(body.attempt)!==rec.attempt)throw new JobError('NO_THUMBNAIL','stale attempt')
          if(action==='approve')rec.status='approved'
          else if(action==='select'){
            const h=(rec.history||[]).find((x:any)=>Number(x.attempt)===Number(body.selectedAttempt))
            if(!h)throw new JobError('NO_THUMBNAIL','image not found')
            Object.assign(rec,{ref:h.ref,sha256:h.sha256,contentType:h.contentType,style:h.style,regenerate:false})
            await deps.blobs.putJson(ref,rec,{overwrite:true})
            return res.status(200).json({ok:true,style:{status:rec.status,attempt:rec.attempt}})
          }else {
            const style=body.firstFrameStyle===undefined?rec.style:String(body.firstFrameStyle)
            need(['miniature','animation','watercolor','ink'].includes(style),'unsupported first-frame style')
            rec.style=style;rec.regenerate=true
          }
          await deps.blobs.putJson(ref,rec,{overwrite:true})
          const next=await store.resumeStyleApproval({jobId:frameJob.id,workspaceId})
          await deps.notifyWorker?.()
          return res.status(200).json({ok:true,job:view(next,await store.listStageRuns(next.id)),style:{status:rec.status,attempt:rec.attempt}})
        }
      }
      if (taskType === 'job_style_decision') {
        const jobId = need(String(body.jobId || ''), 'jobId is required'), action = String(body.action || '')
        need(['approve', 'regenerate', 'select', 'representative', 'thumbnail_redraw', 'thumbnail_text', 'accept'].includes(action), 'action must be approve, regenerate, representative, thumbnail_redraw, thumbnail_text or accept')
        const job = await store.getJob(jobId, workspaceId)
        if (!job) throw new JobError('NOT_FOUND', 'job not found')
        // 문구만 바꾸기: the current thumbnail picture + the user's words (no AI call, no job state change). Allowed until the
        // video is rendered (RENDER reads the thumbnail when it composes the package); never while a redraw is on its way.
        if (action === 'thumbnail_text' && job.profile === 'wisdom_longform' && job.status === 'COMPLETE') {
          let presentation: VerbatimPresentation
          try { presentation = normalizeVerbatimPresentation({ title: body.title, thumbnailLines: body.thumbnailLines, publication: body.publication }) }
          catch (e: any) { throw new JobError('BAD_REQUEST', String(e?.message || e)) }
          const runs = await store.listStageRuns(job.id)
          const render = latest(runs, 'RENDER'), pkg = latest(runs, 'PACKAGE')
          const brief: any = job.planRef ? await deps.blobs.getJson(job.planRef) : null
          if (brief?.sleepClassic) throw new JobError('THUMBNAIL_LOCKED', '고전 수면 작품에는 이 편집을 적용할 수 없습니다.')
          const imageRef = (render?.result as any)?.imageRef
          if (!pkg?.outputRef || typeof imageRef !== 'string' || !imageRef.startsWith('generative-assets/images/'))
            throw new JobError('NOT_FOUND', '완료된 영상의 대표 이미지를 찾을 수 없습니다.')
          const prior = await presentationFor(job)
          if (prior?.wisdomThumbnail && prior.title === presentation.title && JSON.stringify(prior.thumbnailLines) === JSON.stringify(presentation.thumbnailLines) && JSON.stringify(prior.publication) === JSON.stringify(presentation.publication ?? prior.publication))
            return res.status(200).json({ ok: true, verbatimPresentation: presentation })
          const assetRun = latest(runs, 'ASSET')
          const assetRef = (assetRun?.result as any)?.assetSpecRef
          const assets: any = typeof assetRef === 'string' ? await deps.blobs.getJson(assetRef) : null
          const approvedRef = assets?.approvedThumbnail?.backgroundRef
          const background = (typeof approvedRef === 'string' ? await deps.blobs.getBytes(approvedRef) : null) ?? await deps.blobs.getBytes(imageRef)
          if (!background) throw new JobError('NOT_FOUND', '저장된 대표 이미지를 찾을 수 없습니다.')
          const thumbnail = await composeTitleThumbnail({ background, title: presentation.thumbnailLines.join(' '), lines: presentation.thumbnailLines, wisdom: true })
          const thumbnailRef = `renders/${sha256(thumbnail.bytes)}.jpg`
          await deps.blobs.putBytes(thumbnailRef, thumbnail.bytes, 'image/jpeg')
          await deps.blobs.putJson(verbatimPresentationRef(job.id), { ...presentation, publication: presentation.publication ?? prior?.publication, thumbnailRef, wisdomThumbnail: true }, { overwrite: true })
          return res.status(200).json({ ok: true, verbatimPresentation: presentation })
        }
        if (action === 'thumbnail_text') {
          const rec: any = await deps.blobs.getJson(styleApprovalRef(job.id)).catch(() => null)
          if (!rec || rec.status !== 'approved' || !rec.approved) throw new JobError('NO_THUMBNAIL', 'the thumbnail is not approved yet')
          const open = (job.stage === 'ASSET' && ['WAITING_USER', 'QUEUED', 'RUNNING'].includes(job.status)) || (job.stage === 'RENDER' && job.status === 'QUEUED')
          if (!open) throw new JobError('THUMBNAIL_LOCKED', `the video is past its thumbnail (${job.status}/${job.stage})`)
          if (rec.thumbnailRequest) throw new JobError('THUMBNAIL_BUSY', 'a new thumbnail picture is being drawn')
          let text: string
          try { text = thumbnailTextOf(body.text) } catch (e: any) { throw new JobError('BAD_REQUEST', String(e?.message || e)) }
          const cur = await currentThumbnail(deps.blobs, job.id, rec)
          const bg = cur ? await deps.blobs.getBytes(cur.backgroundRef) : null
          if (!cur || !bg) throw new JobError('NO_THUMBNAIL', 'the thumbnail picture is missing')
          const prev = await readThumbnailOverride(deps.blobs, job.id)
          let v
          try { v = await composeThumbnailVersion(deps.blobs, { background: bg, text, n: (prev?.current.n ?? 0) + 1, source: 'text', imageIssues: cur.imageIssues, check: cur.check ?? null }) }
          catch (e: any) { throw new JobError('BAD_REQUEST', `${e?.code || 'THUMB_TITLE_OVERFLOW'}: ${String(e?.message || e)}`) }
          const ov = await saveThumbnailVersion(deps.blobs, job.id, rec, v)
          return res.status(200).json({ ok: true, job: view(job, await store.listStageRuns(job.id)), thumbnail: { n: ov.current.n, text: ov.current.text, lines: ov.current.lines } })
        }
        // 현재 그림체 승인 · 제작 계속 (every profile with the representative check): the user keeps the approved thumbnail
        // AND the representative scene as they are — no picture is drawn, the representative counts as matched and the SAME
        // job goes on (the worker reuses the kept picture). Stored in the approval record; a repeat (double tap, network
        // retry) after it was accepted answers with the job as it is and never resumes it twice.
        if (action === 'accept') {
          const rec: any = await deps.blobs.getJson(styleApprovalRef(job.id)).catch(() => null)
          if (!rec || rec.status !== 'approved' || !rec.representative) throw new JobError('NO_THUMBNAIL', 'no representative scene is waiting')
          if (rec.representative.accepted) return res.status(200).json({ ok: true, job: view(job, await store.listStageRuns(job.id)), style: { status: rec.status, representative: 'accepted', repeated: true } })
          if (job.status !== 'WAITING_USER' || job.waitReason !== 'DECISION' || job.stage !== 'ASSET') throw new JobError('NOT_AWAITING_THUMBNAIL', `job is ${job.status}/${job.stage}/${job.waitReason}`)
          if (rec.representative.status !== 'mismatch' || rec.thumbnailRequest || rec.redrawRepresentative) throw new JobError('NO_THUMBNAIL', 'no representative mismatch is waiting')
          rec.representative = { ...rec.representative, status: 'match', accepted: { by: 'user', at: new Date().toISOString() } }
          await deps.blobs.putJson(styleApprovalRef(job.id), rec, { overwrite: true })
          const next = await store.resumeStyleApproval({ jobId: job.id, workspaceId })
          await deps.notifyWorker?.()
          return res.status(200).json({ ok: true, job: view(next, await store.listStageRuns(next.id)), style: { status: rec.status, representative: 'accepted' } })
        }
        if (job.status !== 'WAITING_USER' || job.waitReason !== 'DECISION' || job.stage !== 'ASSET') throw new JobError('NOT_AWAITING_THUMBNAIL', `job is ${job.status}/${job.stage}/${job.waitReason}`)
        // 썸네일만 다시 생성: after approval, the worker draws ONE new thumbnail picture (the approved one stays the style /
        // character lock; the representative scene and every drawn scene are kept) and checks it against the representative
        if (action === 'thumbnail_redraw') {
          const rec: any = await deps.blobs.getJson(styleApprovalRef(job.id)).catch(() => null)
          if (!rec || rec.status !== 'approved' || !rec.approved) throw new JobError('NO_THUMBNAIL', 'the thumbnail is not approved yet (use regenerate)')
          rec.thumbnailRequest = { at: new Date().toISOString() }
          await deps.blobs.putJson(styleApprovalRef(job.id), rec, { overwrite: true })
          const next = await store.resumeStyleApproval({ jobId: job.id, workspaceId })
          await deps.notifyWorker?.()
          return res.status(200).json({ ok: true, job: view(next, await store.listStageRuns(next.id)), style: { status: rec.status, thumbnail: 'redrawing' } })
        }
        const rec: any = await deps.blobs.getJson(styleApprovalRef(job.id)).catch(() => null), cur = rec?.attempts?.at(-1)
        // after approval the job waits only when the representative did not match: redraw it, or start over from a new thumbnail
        const mismatch = rec?.status === 'approved' && rec?.representative?.status === 'mismatch'
        if (mismatch && action === 'representative') rec.redrawRepresentative = true
        else if (mismatch && action === 'regenerate') { rec.status = 'pending'; delete rec.approved; delete rec.representative; rec.regenerate = true }
        else if (!rec || rec.status !== 'pending' || !cur || action === 'representative') throw new JobError('NO_THUMBNAIL', 'no thumbnail is waiting')
        if (!mismatch && body.attempt !== undefined && Number(body.attempt) !== cur.n) throw new JobError('NO_THUMBNAIL', `attempt ${body.attempt} is not the current thumbnail (${cur.n})`)
        if (!mismatch && action === 'select') {
          const chosen = (rec.attempts ?? []).find((a: any) => a.n === Number(body.selectedAttempt))
          if (!chosen || !chosen.backgroundRef || !chosen.thumbnailRef) throw new JobError('NO_THUMBNAIL', 'previous thumbnail not found')
          const bg = await deps.blobs.getBytes(chosen.backgroundRef)
          if (!bg) throw new JobError('NO_THUMBNAIL', 'previous thumbnail picture is missing')
          rec.attempts.push({ ...chosen, n: cur.n + 1 })
          rec.regenerate = false
          await deps.blobs.putJson(styleApprovalRef(job.id), rec, { overwrite: true })
          return res.status(200).json({ ok: true, style: { status: rec.status, attempt: cur.n + 1 } })
        }
        // A longform style choice must never be silently ignored: the actual drawing engine
        // is still pinned to the job's resolved creative profile. Reject before mutating
        // the approval record or resuming a paid ASSET stage until engine routing exists.
        if (action === 'regenerate' && body.firstFrameStyle !== undefined && body.firstFrameStyle !== '') {
          try { rec.pendingVisualStyle = parseLongformThumbnailStyle(body.firstFrameStyle) } catch { throw new JobError('BAD_REQUEST', '지원하지 않는 롱폼 그림체입니다.') }
        }
        if (mismatch) { /* handled above */ } else if (action === 'approve') {
          const bg = await deps.blobs.getBytes(cur.backgroundRef)
          if (!bg) throw new JobError('NO_THUMBNAIL', 'the thumbnail picture is missing')
          const dir = await mkdtemp(join(tmpdir(), 'style-approve-')), f = join(dir, 'bg.jpg')
          try { await writeFile(f, bg); rec.approved = { n: cur.n, backgroundRef: cur.backgroundRef, thumbnailRef: cur.thumbnailRef, features: await imageStyleFeatures(f), at: new Date().toISOString() } } finally { await rm(dir, { recursive: true, force: true }) }
          rec.status = 'approved'
          if (rec.pendingVisualStyle) rec.approvedVisualStyle = rec.pendingVisualStyle
        } else rec.regenerate = true
        await deps.blobs.putJson(styleApprovalRef(job.id), rec, { overwrite: true })
        const next = await store.resumeStyleApproval({ jobId: job.id, workspaceId })
        await deps.notifyWorker?.()
        return res.status(200).json({ ok: true, job: view(next, await store.listStageRuns(next.id)), style: { status: rec.status, attempt: cur.n } })
      }

      // Generic REMASTER entry point. It always makes a NEW child job on the source's own profile and keeps the
      // source immutable. The "changes" object says what changed; cache identity then reuses everything unaffected.
      // job_remaster_yasa remains only as a backwards-compatible alias and translates into the same shared contract.
      if (taskType === 'job_remaster_yasa') {
        body.taskType = 'job_remaster'
        body.changes = { refreshColdOpen: true } // 야담 has one 그림체: the alias never changes it
        taskType = 'job_remaster'
      }
      if (taskType === 'job_remaster') {
        const sourceJobId = need(String(body.sourceJobId || ''), 'sourceJobId is required')
        const src = await store.getJob(sourceJobId, workspaceId)
        if (!src) throw new JobError('NOT_FOUND', 'source job not found')
        need(getProfile(src.profile).input === 'longform_brief', 'this remaster adapter currently supports Longform profiles')
        const changes = body.changes === undefined ? {} : body.changes
        need(changes && typeof changes === 'object' && !Array.isArray(changes), 'changes must be an object')
        const changeHash = createHash('sha256').update(canonicalize(changes)).digest('hex').slice(0, 16)
        body.taskType = 'job_create'; body.profile = src.profile
        // the same request while one is queued / running / complete is the same job; a FAILED one is never handed back:
        // the next free key (…-r2, -r3, …) makes a NEW child job (the source and the failed job stay as they are)
        if (body.idempotencyKey === undefined) {
          const base = `remaster-${sourceJobId.replace(/[^A-Za-z0-9]/g, '').slice(-40)}-${changeHash}`.slice(0, 120)
          let key = base
          for (let n = 2; n < 100; n++) { const prior = await store.getJobByIdempotencyKey(workspaceId, key); if (!prior || prior.status !== 'FAILED') break; key = `${base}-r${n}` }
          body.idempotencyKey = key
        }
        body.input = { remasterOf: { sourceJobId }, changes }
        taskType = 'job_create'
      }
      if (taskType === 'job_create') {
        const profile = String(body.profile || '')
        need(isProfileId(profile), `unknown profile: ${profile}`)
        if (body.input?.sourceAssetIds !== undefined && profile === 'source_shorts') {
          need(process.env.TRACKER_SOURCE_SET_AUTO === '1', 'source_shorts supports only its single registered sourceAssetId')
          const primary = matching(body.sourceAssetId, /^src_[A-Za-z0-9_]{8,120}$/, 'sourceAssetId is invalid')
          const { sourceAssetIds, recipeRef, costApproved, approvalId, approvedUsd, ...rest } = body.input
          need(validSourceSet(sourceAssetIds, primary), 'an ordered set of 2..4 distinct registered sources is required')
          need(Object.keys(rest).length === 0 && body.plan === undefined && body.referenceAssetIds === undefined &&
            body.referenceProfile === undefined && sourceRequestMatchesAsset({ ...body, input: undefined }, primary),
          'source-set analysis and plan are server-owned')
          const refError = await recipeRefError(recipeRef, profile, SOURCE_SET_RECIPE, undefined, true)
          if (refError) throw new JobError('BAD_REQUEST', refError)
          const idempotencyKey = matching(body.idempotencyKey, /^[A-Za-z0-9_.:-]{8,128}$/, 'idempotencyKey is invalid')
          const budgetUsd = body.budgetUsd ?? DEFAULT_BUDGET_USD
          need(typeof budgetUsd === 'number' && Number.isFinite(budgetUsd) && budgetUsd > 0 && budgetUsd <= MAX_BUDGET_USD && budgetUsd === Number(budgetUsd.toFixed(4)),
            `budgetUsd must be positive, at most ${MAX_BUDGET_USD}, and have at most four decimal places`)
          const sha256BySource: Record<string, string> = {}
          for (const id of sourceAssetIds as string[]) {
            const asset = await deps.sourceDetails?.(id)
            sha256BySource[id] = need(asset?.sha256, 'every source requires a registered SHA-256')
            need(rightsAllowPublication(await loadSourceRights(deps.blobs, workspaceId, id)), 'every source requires publication rights')
          }
          need(deps.getBlocks, 'recipes are not available on this server')
          const recipe = recipeSnapshot(SOURCE_SET_RECIPE, profile)
          const brief: SourceSetInput = { schema: 'source-set-input/1', workspaceId, sourceAssetIds, sha256BySource, recipeRef }
          const requestFingerprint = canonicalize({ ...brief, budgetUsd })
          const existing = await store.getJobByIdempotencyKey(workspaceId, idempotencyKey)
          if (existing) {
            if (existing.requestHash !== sha256(requestFingerprint)) throw new JobError('IDEMPOTENCY_KEY_REUSED', 'source set or budget changed')
            return res.status(200).json({ ok: true, created: false, job: view(existing, await store.listStageRuns(existing.id)) })
          }
          await requireApproval(deps.blobs, {
            ws: workspaceId, input: { ...brief, idempotencyKey, budgetUsd, costApproved, approvalId, approvedUsd },
            quote: { task: SOURCE_SET_RECIPE, usd: budgetUsd, note: '복수 원본 영상 분석·더빙의 작업 예산 상한' }
          })
          const stored = await putAddressed(deps.blobs, 'source-set-inputs', brief)
          const { job, created } = await store.createJob({ workspaceId, profile, sourceAssetId: primary,
            idempotencyKey, budgetUsd, planRef: stored.path, requestFingerprint, recipe })
          await deps.notifyWorker?.()
          return res.status(created ? 201 : 200).json({ ok: true, created, job: view(job, await store.listStageRuns(job.id)) })
        }
        need(body.input?.recipe !== SOURCE_SET_RECIPE, 'the overseas source-set recipe requires registered source-set input')
        // Opt-in only: reject incompatible creative plans BEFORE any Job/blob writes or paid work.
        // Plans are persisted in the immutable brief and consumed by Longform PLAN/ASSET.
        if (body.input?.productionPlan !== undefined) {
          need(body.input?.recipe, 'productionPlan requires an enforced recipe')
          need(body.input.productionPlan && typeof body.input.productionPlan === 'object' && !Array.isArray(body.input.productionPlan), 'productionPlan must be an object')
          try {
            prepareTrackerJobPlan(body.input.productionPlan as ProductionPlan, profile as import('./profiles.js').ProfileId, String(body.input.recipe))
          } catch (e: any) {
            throw new JobError('BAD_REQUEST', String(e?.message || e))
          }
          need(deps.getBlocks, 'recipes are not available on this server')
        }
        // Opt-in version pin from the client's recipe selection: verified before any write or paid work; absent = legacy request
        if (body.input?.recipeRef !== undefined) {
          const refError = await recipeRefError(body.input.recipeRef, profile, body.input?.recipe)
          if (refError) throw new JobError('BAD_REQUEST', refError)
        }
        const longform = getProfile(profile).input === 'longform_brief'
        const generative = getProfile(profile).input !== 'source_asset'
        // Optional signed title/thumbnail approval. Never trust an unsigned client-side object.
        // Once approved, the promise is included in the server-owned brief BEFORE any paid PLAN call.
        const verbatim = body.input?.verbatimScript === true
        if (verbatim) {
          need(profile === 'wisdom_longform' && body.input?.recipe === 'longform_script_approval', '대본 그대로는 지혜 롱폼 대본 승인 경로가 필요합니다.')
          need(!body.input?.remasterOf && !body.input?.derivedFrom && !body.input?.productionPlan, '대본 그대로에는 새 원문을 입력해 주세요.')
        }
        const approvedPromise = body.input?.approvedPromise
        if (approvedPromise !== undefined) {
          need(generative, 'title promise is supported for generative jobs only')
          need(verifyPromise(approvedPromise), 'title/thumbnail approval is missing or invalid')
          need(!body.input?.remasterOf && !body.input?.derivedFrom, 'title promise is not supported for derived/remaster jobs')
          if (!verbatim) body.input = { ...body.input, text: [promiseBrief(approvedPromise), String(body.input.text || '')].join('\n') }
        }
        let generativeBriefRef: string | null = null
        let reuseActive = false // a new (non-remaster) brief: the same one still running is handed back, never paid twice
        let generativeHash = ''
        let sourceAssetId: string
        if (generative) {
          need(body.plan === undefined, 'wisdom plan is server-owned')
          need(body.referenceAssetIds === undefined, 'Reference-conditioned synthesis belongs to P2.5; P2 wisdom does not accept references')
          let brief
          // a derived Wisdom Short: its brief is built HERE from the parent's stored recommendation (the parent script
          // is the source of truth; the caller only names the parent and the candidate)
          const from = !longform && body.input?.derivedFrom ? body.input.derivedFrom : null
          let derivedFrom: any = null
          if (from) {
            need(profile === 'wisdom', 'derived Shorts are made with the wisdom profile')
            const d = await derivedOf(store, deps.blobs, need(String(from.parentJobId || ''), 'derivedFrom.parentJobId is required'), workspaceId)
            const c = d.doc?.candidates.find((x) => x.id === String(from.candidateId || ''))
            if (!d.doc || !c) throw new JobError('NOT_FOUND', 'derived Shorts candidate not found on the parent')
            derivedFrom = { parentLongformJobId: d.parent.id, parentLongformTitle: d.doc.parentLongformTitle, parentLongformUrl: null, candidateId: c.id, shortTitle: c.shortTitle, hook: c.hook, corePoint: c.corePoint, payoff: c.payoff, sourceClaim: c.sourceClaim, sourceRefs: c.sourceRefs }
            body.input = { ...body.input, kind: 'text', text: derivedSourceText(c, d.doc.parentLongformTitle), derivedFrom: undefined }
          }
          const remasterOf = longform && body.input?.remasterOf ? body.input.remasterOf : null
          if (remasterOf) {
            const src = await store.getJob(need(String(remasterOf.sourceJobId || ''), 'remasterOf.sourceJobId is required'), workspaceId)
            if (!src || src.profile !== profile) throw new JobError('NOT_FOUND', 'source Longform job not found on this profile')
            const plan = latest(await store.listStageRuns(src.id), 'PLAN'), scriptRef = String((plan?.result as any)?.scriptRef || '')
            if (!scriptRef) throw new JobError('PREREQUISITE_MISSING', 'the source job has no finished script (PLAN)')
            try { brief = longformRemasterBrief(src.planRef ? await deps.blobs.getJson(src.planRef) : null, { sourceJobId: src.id, sourceScriptRef: scriptRef, changes: body.input.changes }) } catch (e: any) { throw new JobError('BAD_REQUEST', String(e?.message || e)) }
          } else
          try { brief = longform ? normalizeLongformBrief(body.input, profile as any, verbatim ? approvedPromise : undefined) : normalizeGenerativeBrief(body.input, profile === 'yasa_shorts' ? 'yasa_shorts' : 'wisdom') } catch (e:any) { throw new JobError('BAD_REQUEST', String(e?.message||e)) }
          if (body.input?.productionPlan !== undefined) {
            try {
              const prepared = executableTrackerPlan(body.input.productionPlan, brief as any, String(body.input.recipe))
              // a storyboard panel must be an image this workspace stored itself (never another workspace's object)
              const panels = prepared.script.sections.flatMap((s: any) => s.scenes).map((s: any) => s.panel).filter(Boolean)
              need(panels.every((p: any) => String(p.ref).startsWith(`cardnews/${workspaceId}/images/`)), 'storyboard panel is not in this workspace')
              ;(brief as any).productionPlan = prepared.plan
              const cap = prepared.plan.constraints?.maxCostUsd
              need(cap === undefined || Number(body.budgetUsd ?? DEFAULT_BUDGET_USD) <= cap, 'Job budget exceeds productionPlan maxCostUsd')
            } catch (e: any) { throw new JobError('BAD_REQUEST', String(e?.message || e)) }
          }
          if (derivedFrom) (brief as any).derivedFrom = derivedFrom
          // a Recipe is part of what the job IS: the same brief with and without approvals are two different jobs (never handed to each other)
          if (body.input?.recipe !== undefined) (brief as any).recipe = String(body.input.recipe)
          generativeHash = longform ? longformBriefHash(brief as any) : generativeBriefHash(brief as any)
          const storedBrief = await putAddressed(deps.blobs, verbatim ? VERBATIM_BRIEF_DIR : 'generative-briefs', brief)
          generativeBriefRef = storedBrief.path
          reuseActive = !(brief as any).remaster
          sourceAssetId = `${longform ? 'src_genlf_' : 'src_gen_'}${generativeHash.slice(0,32)}`
        } else {
          sourceAssetId = matching(body.sourceAssetId, /^src_[A-Za-z0-9_]{8,120}$/, 'sourceAssetId is invalid')
          if (profile === 'source_shorts') need(sourceRequestMatchesAsset(body, sourceAssetId), 'source_shorts supports only its single registered sourceAssetId')
        }
        // a Recipe is saved in the SAME transaction that creates the job (store.createJob): no worker can see the job without its gate,
        // and if the recipe cannot be saved the job is not created at all.
        let recipeSnap: ReturnType<typeof recipeSnapshot> | undefined
        if (body.input?.recipe !== undefined) {
          const rb = recipeFor(String(body.input.recipe))
          need(rb && rb.enforced, `unknown recipe ${String(body.input.recipe)}`)
          need(deps.getBlocks, 'recipes are not available on this server')
          try { recipeSnap = recipeSnapshot(String(body.input.recipe), profile) } catch (e: any) { throw new JobError('BAD_REQUEST', String(e?.message || e)) }
        }
        const idempotencyKey = matching(body.idempotencyKey, /^[A-Za-z0-9_.:-]{8,128}$/, 'idempotencyKey must be 8-128 chars [A-Za-z0-9_.:-]')
        const budgetUsd = body.budgetUsd === undefined ? DEFAULT_BUDGET_USD : Number(body.budgetUsd)
        need(Number.isFinite(budgetUsd) && budgetUsd >= 0 && budgetUsd <= MAX_BUDGET_USD, `budgetUsd must be 0..${MAX_BUDGET_USD}`)
        if (!generative && deps.sourceExists && !(await deps.sourceExists(sourceAssetId))) throw new JobError('SOURCE_ASSET_NOT_FOUND', 'source asset not found')

        let planRef: string | null = null
        let planHash = ''
        let referenceProfileRef: string | null = null
        let referenceProfileHash = ''
        if (body.plan !== undefined) {
          const plan = body.plan
          need(plan && typeof plan === 'object' && plan.schema === 'job-plan/1', 'plan.schema must be job-plan/1')
          need(plan.profile === profile && plan.sourceAssetId === sourceAssetId, 'plan.profile/sourceAssetId must match the job')
          need(plan.variantPlan && Array.isArray(plan.variantPlan.beats) && plan.variantPlan.beats.length > 0, 'plan.variantPlan.beats is required')
          need(canonicalize(plan).length <= MAX_PLAN_BYTES, 'plan is too large')
          const stored = await putAddressed(deps.blobs, 'plans', plan)
          planRef = stored.path; planHash = stored.sha256
        }
        need(body.referenceProfile === undefined, 'referenceProfile is server-owned; send referenceAssetIds instead')
        if (body.referenceAssetIds !== undefined) {
          need(Array.isArray(body.referenceAssetIds) && body.referenceAssetIds.length > 0 && body.referenceAssetIds.length <= 4, 'referenceAssetIds must contain 1..4 references')
          const ids=[...new Set(body.referenceAssetIds.map((x:unknown)=>matching(x,/^ref_[a-f0-9]{64}$/,'referenceAssetId is invalid')))]
          need(ids.length===body.referenceAssetIds.length,'referenceAssetIds must be unique')
          const analyses=[]
          const analyzeReference=deps.analyzeReference ?? analyzeRegisteredReference
          for(const id of ids as string[]) analyses.push((await analyzeReference(id)).analysis)
          const bundle=buildReferenceProductionBrief({profile,sourceAssetId,analyses})
          const errors=validateReferenceProfile(bundle.profile)
          need(errors.length===0,`server referenceProfile is invalid: ${errors.join(',')}`)
          const stored=await putAddressed(deps.blobs,'reference-profiles',bundle.profile)
          referenceProfileRef=stored.path
          referenceProfileHash=bundle.profileHash
          await putAddressed(deps.blobs,'production-briefs',bundle.brief)
        }
        if (generativeBriefRef) planRef = generativeBriefRef
        const { job, created } = await store.createJob({ workspaceId, profile, sourceAssetId, idempotencyKey, budgetUsd, planRef, referenceProfileRef, recipe: recipeSnap, requestFingerprint: `${profile}|${sourceAssetId}|${planHash}|${referenceProfileHash}|${generativeHash}`, reuseActiveSamePlan: !!generativeBriefRef && reuseActive })
        await deps.notifyWorker?.()
        // a derived Short is recorded on its parent (one child per candidate)
        const derivedParent = body.input?.derivedFrom === undefined && generativeBriefRef ? ((await deps.blobs.getJson(generativeBriefRef)) as any)?.derivedFrom : null
        if (derivedParent?.parentLongformJobId) {
          const ref = childrenRef(derivedParent.parentLongformJobId), cur: any = (await deps.blobs.getJson(ref).catch(() => null)) ?? { children: [] }
          if (!cur.children.some((x: any) => x.candidateId === derivedParent.candidateId)) await deps.blobs.putJson(ref, { children: [...cur.children, { candidateId: derivedParent.candidateId, jobId: job.id }] }, { overwrite: true })
        }
        return res.status(created ? 201 : 200).json({ ok: true, created, job: view(job, await store.listStageRuns(job.id)) })
      }

      if (taskType === 'job_decision') {
        const jobId = need(String(body.jobId || ''), 'jobId is required')
        const manifestHash = matching(body.manifestHash, /^[0-9a-f]{64}$/, 'manifestHash must be a SHA-256 hex')
        const reason = body.override ? String(body.override.reason || '') : ''
        const job = await store.recordDecision({ jobId, workspaceId, manifestHash, ...(body.override ? { override: { reason } } : {}) })
        await deps.notifyWorker?.()
        return res.status(200).json({ ok: true, job: view(job, await store.listStageRuns(job.id)) })
      }

      if (taskType === 'job_retry_render') {
        // Retry a failed Longform render or replace a completed Wisdom video that still has burned-in cards.
        const job = await store.retryLongformRender({ jobId: need(String(body.jobId || ''), 'jobId is required'), workspaceId })
        await deps.notifyWorker?.()
        return res.status(200).json({ ok: true, job: view(job, await store.listStageRuns(job.id)) })
      }

      // a job WAITING for budget (Senior ASSET stopped before a paid call): the SAME job goes on with a bigger budget; the
      // pictures / narration already made are in the cache, so nothing is paid twice
      if (taskType === 'job_resume') {
        const jobId = need(String(body.jobId || ''), 'jobId is required'), budgetUsd = Number(body.budgetUsd)
        if (body.assetRecovery !== undefined) {
          need(body.assetRecovery?.costApproved === true, '비용 확인 후 승인해 주세요.')
          const quoteId = matching(body.assetRecovery.quoteId, /^[a-f0-9]{64}$/, '유효한 재개 견적이 필요합니다.')
          const { approvalId, approvedUsd } = body.assetRecovery
          need(typeof approvalId === 'string' && typeof approvedUsd === 'number' && Number.isFinite(approvedUsd) && approvedUsd > 0,
            '서버에서 발급한 비용 승인 번호와 금액이 필요합니다.')
          const existing = await store.getJob(jobId, workspaceId)
          if (!existing) throw new JobError('NOT_FOUND', 'job not found')
          const runs = await store.listStageRuns(existing.id)
          if (existing.status !== 'FAILED') {
            const approved = await deps.blobs.getJson<AssetRecoveryApproval>(recoveryPath(existing))
            if (approved?.quoteId !== quoteId || approved.approvalId !== approvalId) throw new JobError('NOT_RESUMABLE', '재개할 수 있는 실패 작업이 없습니다.')
            return res.status(200).json({ ok: true, job: view(existing, runs) })
          }
          const quote = await quoteAssetRecovery(deps.blobs, existing, runs)
          if (quote.quoteId !== quoteId) throw new JobError('STALE_APPROVAL', '남은 작업이 바뀌었습니다. 다시 견적을 확인해 주세요.')
          if (Math.max(existing.spentUsd, jobCost(runs).totalUsd) + quote.usd > existing.budgetUsd)
            throw new JobError('BUDGET_TOO_LOW', '기존 Job의 남은 예산을 초과합니다.')
          let job: Job
          try {
            job = await store.resumeJob({ jobId, workspaceId, recovery: {
              failureId: quote.failureId, usd: quote.usd,
              persistApproval: async (locked) => {
                const approval = await requireApproval(deps.blobs, {
                  ws: workspaceId, input: { jobId, quoteId, costApproved: true, approvalId, approvedUsd },
                  quote: { task: 'job_asset_recovery', usd: quote.usd }
                })
                await deps.blobs.putJson(recoveryPath(locked), { ...quote, approvalId: approval.approvalId }, { overwrite: true })
              }
            } })
          } catch (error) {
            if (error instanceof ApprovalError) return res.status(error.code === 'APPROVAL_USED' ? 409 : 402).json({ ok: false, error: { code: error.code, message: error.message } })
            throw error
          }
          await deps.notifyWorker?.()
          return res.status(200).json({ ok: true, job: view(job, runs) })
        }
        need(Number.isFinite(budgetUsd) && budgetUsd > 0 && budgetUsd <= MAX_BUDGET_USD, `budgetUsd must be 0..${MAX_BUDGET_USD}`)
        const job = await store.resumeJob({ jobId, workspaceId, budgetUsd })
        await deps.notifyWorker?.()
        return res.status(200).json({ ok: true, job: view(job, await store.listStageRuns(job.id)) })
      }

      // UPLOAD TEXT ONLY for a finished Wisdom Short whose package has none (its upload text was refused at PACKAGE): made
      // again from the job's OWN script by the same kit and rules — one text call (up to 3 when refused); never a picture,
      // narration or render; the job, its video and thumbnail stay as they are. Stored once (upload-text/<job>.json); a
      // repeat returns it without a call.
      if (taskType === 'job_upload_text') {
        const jobId = need(String(body.jobId || ''), 'jobId is required')
        const job = await store.getJob(jobId, workspaceId)
        if (!job) throw new JobError('NOT_FOUND', 'job not found')
        if (!isWisdomShorts(job.profile) || job.status !== 'COMPLETE') throw new JobError('NOT_UPLOAD_RECOVERABLE', `job is ${job.profile} ${job.status}`)
        const runs = await store.listStageRuns(job.id), pkg = latest(runs, 'PACKAGE'), plan = latest(runs, 'PLAN')
        const packageJson: any = pkg?.outputRef ? await deps.blobs.getJson(pkg.outputRef) : null
        if (!packageJson) throw new JobError('NOT_FOUND', 'package not found')
        if (packageJson.metadata?.title) return res.status(200).json({ ok: true, jobId: job.id, upload: packageJson.metadata, made: false })
        const kept: any = await deps.blobs.getJson(uploadTextRef(job.id)).catch(() => null)
        if (kept?.metadata) return res.status(200).json({ ok: true, jobId: job.id, upload: kept.metadata, made: false })
        const pr: any = plan?.result || {}
        const script: any = pr.scriptRef ? await deps.blobs.getJson(pr.scriptRef) : null, brief: any = pr.briefRef ? await deps.blobs.getJson(String(pr.briefRef)).catch(() => null) : null
        if (!script) throw new JobError('PREREQUISITE_MISSING', 'the job has no script')
        const apiKey = deps.openAiKey?.() ?? process.env.OPENAI_API_KEY ?? ''
        if (!apiKey) throw new JobError('PROVIDER_DOWN', 'OPENAI_API_KEY is not configured')
        const up = await wisdomUploadText({ script, brief, apiKey, kit: deps.uploadKit })
        if (!up.metadata) throw new JobError('UPLOAD_TEXT_REFUSED', `upload text refused after ${up.calls} tries: ${up.errors.upload.join(', ')}`)
        await deps.blobs.putJson(uploadTextRef(job.id), { schema: 'upload-text/1', jobId: job.id, metadata: up.metadata, calls: up.calls, source: 'job_upload_text', at: new Date().toISOString() }, { overwrite: false })
        return res.status(200).json({ ok: true, jobId: job.id, upload: up.metadata, made: true, calls: up.calls })
      }

      // ── block engine: what the job is waiting for, approve exactly what was shown, or change a block
      if (taskType === 'job_blocks') {
        const jobId = need(String(req.query?.id || ''), 'id is required')
        const job = await store.getJob(jobId, workspaceId)
        if (!job) throw new JobError('NOT_FOUND', 'job not found')
        const blocks = deps.getBlocks ? await deps.getBlocks() : null
        const b = blocks ? await blocks.bindingOf(job.id) : null
        if (!blocks || !b) return res.status(200).json({ ok: true, jobId: job.id, legacy: true, recipe: null, blocks: [] })
        const rows = await blocks.rows(job.id), progress = toProgress(b, rows)
        const decision = nextBlockDecision(b.recipe, progress)
        const out = []
        for (const step of b.recipe.steps) {
          const row = rows.find((r) => r.block === step.block), spec = BLOCKS[step.block]
          const gate = !!spec.approval && !Object.values(b.stageBlocks).includes(step.block)
          const shown = progress.find((p) => p.block === step.block)?.status ?? 'PENDING'
          out.push({ block: step.block, skipped: step.skipReason ?? null, approval: gate, paid: !!spec.paid, status: step.skipReason !== undefined ? 'SKIPPED' : shown, artifactHash: row?.artifactHash ?? null, awaitingApproval: decision.state === 'WAITING_APPROVAL' && decision.block === step.block })
        }
        // the thing to look at before approving: the script the gate holds (the nearest earlier block that stored one)
        let preview: any = null
        if (decision.state === 'WAITING_APPROVAL') {
          const idx = b.recipe.steps.findIndex((s) => s.block === decision.block)
          const src = [...rows].filter((r) => b.recipe.steps.findIndex((s) => s.block === r.block) < idx && (r.result as any)?.r?.scriptRef).pop()
          const script: any = src ? await deps.blobs.getJson(String((src.result as any).r.scriptRef)).catch(() => null) : null
          if (script) preview = scriptApprovalPreview(script)
        }
        return res.status(200).json({ ok: true, jobId: job.id, legacy: false, recipe: b.recipeId, enforced: b.enforced, status: job.status, waitReason: job.waitReason, decision, blocks: out, preview })
      }
      if (taskType === 'job_block_approve' || taskType === 'job_block_edit') {
        const jobId = need(String(body.jobId || ''), 'jobId is required')
        const block = need(BLOCK_IDS.includes(body.block) ? (body.block as BlockId) : null, 'block is invalid')
        need(deps.getBlocks, 'recipes are not available on this server')
        const blocks = await deps.getBlocks!()
        if (taskType === 'job_block_approve') {
          const hash = matching(body.artifactHash, /^[0-9a-f]{64}$/, 'artifactHash must be a SHA-256 hex')
          const r = await blocks.approve(jobId, workspaceId, block, hash)
          await deps.notifyWorker?.()
          return res.status(200).json({ ok: true, jobId, block, ...r })
        }
        const r = await blocks.edit(jobId, workspaceId, block)
        await deps.notifyWorker?.()
        return res.status(200).json({ ok: true, jobId, block, ...r })
      }
      if (taskType === 'job_cancel') {
        const jobId = need(String(body.jobId || ''), 'jobId is required')
        const job = await store.requestCancel({ jobId, workspaceId })
        await deps.notifyWorker?.()
        return res.status(200).json({ ok: true, job: view(job, await store.listStageRuns(job.id)) })
      }

    } catch (e: any) {
      if (e instanceof ApprovalError) return res.status(e.code === 'APPROVAL_USED' ? 409 : 402).json({ ok: false, error: { code: e.code, message: e.message }, ...e.extra })
      if (isDatabaseQuota(e)) {
        res.setHeader('Retry-After', '60')
        return res.status(503).json({ ok: false, error: { code: 'JOBS_DB_QUOTA', message: '작업 데이터베이스 사용 한도를 초과했습니다.' } })
      }
      const code = e instanceof JobError ? e.code : 'INTERNAL'
      const status = STATUS_BY_CODE[code] ?? (e instanceof JobError ? 400 : 500)
      if (status === 500) console.error('[jobs]', e)
      return res.status(status).json({ ok: false, error: { code, message: status === 500 ? 'internal error' : String(e?.message || e) } })
    }
  }
}

let cachedStore: Promise<JobStore> | null = null
let cachedBlocks: Promise<BlockStore> | null = null
export const defaultJobsHttp = createJobsHttp({
  notifyWorker: notifyProductionWorker,
  getBlocks: () => {
    if (!process.env.DATABASE_URL) return Promise.reject(new JobError('JOBS_DB_NOT_CONFIGURED', 'Production Job database (DATABASE_URL) is not configured'))
    cachedBlocks ??= createPgDbFromEnv().then((db) => createBlockStore(db)); cachedBlocks.catch(() => { cachedBlocks = null }); return cachedBlocks
  },
  getStore: () => {
    if (!process.env.DATABASE_URL) return Promise.reject(new JobError('JOBS_DB_NOT_CONFIGURED', 'Production Job database (DATABASE_URL) is not configured'))
    cachedStore ??= createPgDbFromEnv().then((db) => createJobStore(db))
    cachedStore.catch(() => { cachedStore = null })
    return cachedStore
  },
  blobs: createVercelJobBlobStore(),
  sourceDetails: async (id) => {
    const { getSourceAsset } = await import('../sourceAssetRegistry.js')
    try { return await getSourceAsset(id) } catch (e: any) { if (e?.code === 'SOURCE_ASSET_NOT_FOUND') return null; throw e }
  },
  sourceExists: async (id) => {
    const { getSourceAsset } = await import('../sourceAssetRegistry.js')
    try { await getSourceAsset(id); return true } catch (e: any) { if (e?.code === 'SOURCE_ASSET_NOT_FOUND') return false; throw e }
  }
})

// Both Shorts (beats) and Longform (coldOpen/sections/sentences) must show the actual
// narration before approval. Never show an empty script with an enabled approve button.
export function scriptApprovalPreview(script: any): { title: string; beats: Array<{ id: string; narration: string }>; verbatimNarration?: string } | null {
  if (!script || typeof script !== 'object') return null
  const sentences = Array.isArray(script.beats) ? script.beats
    : [...(Array.isArray(script.coldOpen?.sentences) ? script.coldOpen.sentences : []),
       ...(Array.isArray(script.sections) ? script.sections.flatMap((section: any) => Array.isArray(section?.sentences) ? section.sentences : []) : [])]
  const beats = sentences.map((s: any, i: number) => ({
    id: String(s?.id ?? i + 1),
    narration: String(s?.narration ?? s?.say ?? '').trim()
  })).filter((s: { narration: string }) => s.narration.length > 0)
  const raw = script.verbatimNarration
  if (raw !== undefined && (typeof raw !== 'string' || sentences.map((part: any) => part.say).join('') !== raw)) return null
  return beats.length ? { title: String(script.title ?? ''), beats, ...(raw !== undefined ? { verbatimNarration: raw } : {}) } : null
}
