// 3D 애니메이션(Three.js) CUT 영상 Job. 계산과 렌더는 모두 lib/anim3d 의 별도 프로세스가 하고, 여기서는 권한·승인·Job·저장만 맡는다.
//   승인 해시 = 장면 + MASTER·배경·소품 자산 + 엔진 코드 + 렌더 설정. 하나라도 바뀌면 다시 승인해야 렌더한다.
//   결과는 CUT 마다 내용 해시 이름으로 저장한다 → 재시도·부분 수정 때 이미 만든 CUT 은 다시 그리지 않는다.
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { availableParallelism, freemem, tmpdir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { requireApproval, type Approval } from '../generative/paidApproval.js'
import { runFfmpeg } from '../media/ffmpeg.js'
import { StageError, type StageExecutor } from '../../worker/types.js'
import { putAddressed, type JobBlobStore } from './blobs.js'
import { openEpisodeSnapshot } from './episodeSnapshot.js'
import type { JobStore } from './store.js'
import { JobError, type Job } from './types.js'

export const anim3dProfile = 'tracker_anim3d'
type Env = Record<string, string | undefined>
type Cut = { id: string; from: number; to: number; note: string; seconds: number; sfx: Array<{ name: string; offset: number }>; warn?: string | null; issues?: Array<{ level: 'fix' | 'review' | 'info'; code: string; message: string; at?: number; hint?: string }> }
export type Anim3dSummary = { approvalHash: string; locked: Record<string, unknown>; masters: Record<string, string>; duration: number; frames: number; fps: number; world?: boolean; studio?: boolean; bgm?: Array<{ t: number; cue: string; mood?: string }>; check?: Record<string, unknown>; cuts: Cut[] }
type Plan = { schema: 'anim3d-job/1'; ws: string; projectId: string; source: { plan: unknown; ops: unknown[]; minSeconds: Record<string, number> }; summary: Anim3dSummary; masterVersion: string; assetPack: string | null; approvedAt: string; approval: Approval }
export type Anim3dOutput = { schema: 'anim3d-result/1'; approvalHash: string; scenePath: string; cuts: Array<Cut & { path: string; sha256: string; bytes: number; reused: boolean }>; render: { seconds: number; framesRendered: number; workers: number; peakMB: number; renderer: string } }

const HERE = dirname(fileURLToPath(import.meta.url))
const RUN = join(HERE, '../anim3d/run.mjs'), RENDER = join(HERE, '../anim3d/three/render.mjs')
const bad = (message: string) => new JobError('BAD_REQUEST', message)
const okId = (x: unknown): x is string => typeof x === 'string' && /^[\w-]{1,100}$/.test(x)
const okHash = (x: unknown): x is string => typeof x === 'string' && /^[a-f0-9]{64}$/.test(x)

/** 기능 플래그. 기본은 꺼짐. 운영(on)은 캐릭터 권리 확인을 따로 적어야 켜지고, 검증(test)은 운영 배포에서 켜지지 않는다. */
export function anim3dState(env: Env = process.env): { enabled: boolean; mode: string; message: string } {
  const mode = String(env.ANIM3D_MODE || 'off')
  if (mode === 'on' && env.ANIM3D_RIGHTS_CONFIRMED !== 'yes') return { enabled: false, mode, message: '캐릭터 이용 권리 확인 전이라 3D 제작을 켤 수 없습니다.' }
  if (mode === 'test' && (env.RAILWAY_ENVIRONMENT_NAME === 'production' || env.VERCEL_ENV === 'production')) return { enabled: false, mode, message: '3D 제작 검증 모드는 운영 배포에서 사용할 수 없습니다.' }
  if (mode !== 'on' && mode !== 'test') return { enabled: false, mode: 'off', message: '3D 애니메이션 제작 기능이 꺼져 있습니다.' }
  return { enabled: true, mode, message: '' }
}
/** 이 Worker 가 3D 렌더 Job 을 맡는가. API 플래그와 별도라서, API 만 켜져도 기존 Worker 는 이 Job 을 가져가지 않는다. */
export const anim3dWorker = (env: Env = process.env) => anim3dState(env).enabled && env.ANIM3D_WORKER === 'on'
const masterVersion = (env: Env = process.env) => env.ANIM3D_MASTER_VERSION || '1.3.0-rc1'

// ── 비공개 자산 ─────────────────────────────────────────────────────
const inside = (dir: string, path: string) => { const full = resolve(dir, path); if (!full.startsWith(resolve(dir) + sep)) throw new Error('자산 경로가 올바르지 않습니다'); return full }
let pulling: Promise<string> | null = null
/** ANIM3D_ASSETS_DIR 이 있으면 그 폴더, 없으면 비공개 R2 의 anim3d/masters/<묶음>/ 을 해시를 확인하며 받는다. */
export async function anim3dAssets(blobs: JobBlobStore, env: Env = process.env): Promise<string> {
  if (env.ANIM3D_ASSETS_DIR) return env.ANIM3D_ASSETS_DIR
  const pack = env.ANIM3D_ASSETS_PACK
  if (!pack || !/^[\w.-]{1,60}$/.test(pack)) throw new JobError('ANIM3D_UNAVAILABLE', '3D 캐릭터 자산 위치가 설정되지 않았습니다.')
  pulling ??= (async () => {
    const prefix = `anim3d/masters/${pack}`
    const manifest = await blobs.getJson<{ files: Array<{ path: string; sha256: string }> }>(`${prefix}/manifest.json`)
    if (!manifest?.files?.length) throw new JobError('ANIM3D_UNAVAILABLE', '3D 캐릭터 자산 묶음을 찾을 수 없습니다.')
    const dir = join(tmpdir(), 'anim3d-assets', createHash('sha256').update(JSON.stringify(manifest)).digest('hex').slice(0, 24))
    if (existsSync(dir)) return dir
    await mkdir(dirname(dir), { recursive: true })
    const part = await mkdtemp(`${dir}.`)
    try {
      for (const f of manifest.files) {
        const bytes = await blobs.getBytes(`${prefix}/${f.path}`)
        if (!bytes || createHash('sha256').update(bytes).digest('hex') !== f.sha256) throw new JobError('ANIM3D_UNAVAILABLE', `3D 자산이 손상되었습니다: ${f.path}`)
        const out = inside(part, f.path)
        await mkdir(dirname(out), { recursive: true })
        await writeFile(out, bytes)
      }
      await rename(part, dir).catch((e) => { if (!existsSync(dir)) throw e })
    } finally { await rm(part, { recursive: true, force: true }) }
    return dir
  })().catch((e) => { pulling = null; throw e })
  return pulling
}

// ── 별도 프로세스 ───────────────────────────────────────────────────
const PASS = ['PATH', 'HOME', 'TMPDIR', 'LANG', 'NODE_ENV', 'FFMPEG_PATH', 'LD_LIBRARY_PATH', 'ANIM3D_GL', 'ANIM3D_BROWSER', 'ANIM3D_CHROMIUM_PATH']
type ChildResult = { code: number | null; stdout: string; stderr: string; stopped: 'timeout' | 'abort' | null }
/** 비밀 환경 변수는 넘기지 않는다. 시간이 넘거나 취소되면 브라우저·인코더까지 프로세스 묶음째 끝낸다. */
function child(args: string[], o: { input?: string; assets: string; env?: Env; timeoutMs: number; signal?: AbortSignal; heapMb?: number }): Promise<ChildResult> {
  return new Promise((done, fail) => {
    const env = o.env ?? process.env
    const p = spawn(process.execPath, [`--max-old-space-size=${o.heapMb ?? 768}`, ...args], {
      detached: true, stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...Object.fromEntries(PASS.filter((k) => env[k]).map((k) => [k, env[k]])), ANIM3D_ASSETS_DIR: o.assets } as NodeJS.ProcessEnv,
    })
    const out: Buffer[] = []
    let err = '', stopped: ChildResult['stopped'] = null
    const killGroup = (sig: NodeJS.Signals) => { try { process.kill(-p.pid!, sig) } catch { /* 이미 끝남 */ } }
    const stop = (why: 'timeout' | 'abort') => { if (stopped) return; stopped = why; killGroup('SIGTERM'); setTimeout(() => killGroup('SIGKILL'), 1500) }
    const timer = setTimeout(() => stop('timeout'), o.timeoutMs)
    const onAbort = () => stop('abort')
    if (o.signal?.aborted) onAbort(); else o.signal?.addEventListener('abort', onAbort, { once: true })
    p.stdout.on('data', (d: Buffer) => out.push(d))
    p.stderr.on('data', (d: Buffer) => { err = (err + d).slice(-20_000) })
    p.on('error', fail)
    p.on('close', (code) => {
      clearTimeout(timer)
      o.signal?.removeEventListener('abort', onAbort)
      killGroup('SIGKILL') // 남은 브라우저가 없게 한다
      done({ code, stdout: Buffer.concat(out).toString(), stderr: err, stopped })
    })
    p.stdin.on('error', () => {})
    p.stdin.end(o.input ?? '')
  })
}
let calculating = 0
async function compute<T = any>(input: Record<string, unknown>, assets: string, o: { signal?: AbortSignal; limit?: number } = {}): Promise<T> {
  if (calculating >= (o.limit ?? 2)) throw new JobError('ANIM3D_BUSY', '다른 3D 연출을 계산하고 있습니다. 잠시 뒤 다시 시도하세요.')
  calculating++
  try {
    const r = await child([RUN], { input: JSON.stringify(input), assets, timeoutMs: 90_000, signal: o.signal })
    if (r.stopped === 'abort') throw new Error('cancel requested')
    if (r.stopped) throw new JobError('ANIM3D_TIMEOUT', '3D 연출 계산이 90초를 넘어 중단했습니다. 장면을 줄여 주세요.')
    if (r.code !== 0) { console.error('[anim3d] compute failed:', r.stderr.slice(-800)); throw new JobError('ANIM3D_COMPUTE_FAILED', '3D 연출을 계산하지 못했습니다. 연출 계획의 값과 형식을 확인하세요.') }
    return JSON.parse(r.stdout) as T
  } finally { calculating-- }
}

// ── 비용(추정) ──────────────────────────────────────────────────────
// 검증 환경 실측: 작업자 1개·lavapipe 에서 0.51(마당)~0.65(거실)초/프레임. Railway 공개 단가 vCPU $20·메모리 $10/GB·월에 4 vCPU·1.2GB 를 가정한 추정치다.
// scene.world 장면은 그림자·차폐·심도를 더 그려 1.1초/프레임·최대 1.5GB 로 잰 값을 쓴다.
const SECONDS_PER_FRAME = 0.65, WORLD_SECONDS_PER_FRAME = 1.1, STUDIO_SECONDS_PER_FRAME = 1.4, USD_PER_SECOND = (4 * 20 + 1.2 * 10) / (30 * 86400)
// 구운 조명을 쓰는 studio 장면은 1080×1920 작업자 1개에서 1.4초/프레임·최대 1.75GB
export function anim3dQuote(frames: number, world = false, studio = false) {
  const seconds = Math.ceil(frames * (studio ? STUDIO_SECONDS_PER_FRAME : world ? WORLD_SECONDS_PER_FRAME : SECONDS_PER_FRAME) + 15)
  return { task: anim3dProfile, calls: 0, usd: Math.max(0.01, Math.ceil(seconds * USD_PER_SECOND * 100) / 100), note: `Three.js 서버 렌더 · 약 ${Math.ceil(seconds / 60)}분 · AI 호출 없음 · 서버 사용량 추정치`, seconds }
}

// ── API ─────────────────────────────────────────────────────────────
function sourceOf(x: any): Plan['source'] {
  if (!x || typeof x.plan !== 'object' || !x.plan) throw bad('연출 계획(plan)이 필요합니다.')
  if (x.plan.schema === 'globloani.story/1') throw bad('이야기는 먼저 연출 계획으로 바꿔 저장해야 합니다.')
  const minSeconds: Record<string, number> = {}
  for (const [k, v] of Object.entries(x.minSeconds ?? {})) {
    if (!okId(k) || typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 60) throw bad('음성 길이가 올바르지 않습니다.')
    minSeconds[k] = v
  }
  return { plan: x.plan, ops: Array.isArray(x.ops) ? x.ops : [], minSeconds }
}
const resultOf = async (store: JobStore, blobs: JobBlobStore, job: Job) => {
  const run = job.status === 'COMPLETE' ? await store.getLatestSucceeded(job.id, 'RENDER') : null
  return run?.outputRef ? blobs.getJson<Anim3dOutput>(run.outputRef) : null
}
const progressPath = (ws: string, jobId: string) => `anim3d/${ws}/progress/${jobId}.json`

async function stateOf(store: JobStore, blobs: JobBlobStore, ws: string, job: Job) {
  const [result, progress, runs] = await Promise.all([resultOf(store, blobs, job), job.status === 'COMPLETE' ? null : blobs.getJson<{ done: number; total: number }>(progressPath(ws, job.id)), store.listStageRuns(job.id)])
  const error: any = [...runs].reverse().find((r) => r.status === 'FAILED')?.error
  return {
    status: job.status, waitReason: job.waitReason ?? null, jobId: job.id, progress: progress ?? null,
    error: job.status === 'FAILED' && error ? { code: error.code, message: error.message } : null,
    ...(result ? { approvalHash: result.approvalHash, cuts: result.cuts.map(({ path: _p, ...c }) => c), render: result.render } : {}),
  }
}

export async function anim3dHttp(store: () => Promise<JobStore>, blobs: JobBlobStore, ws: string, input: any, notifyWorker?: () => Promise<void>, env: Env = process.env) {
  const state = anim3dState(env)
  if (input.taskType === 'job_anim3d_check' && input.probe === true) return { enabled: state.enabled, mode: state.mode, message: state.message }
  if (!state.enabled) throw new JobError('ANIM3D_DISABLED', state.message)
  const version = masterVersion(env)

  if (input.taskType === 'job_anim3d_check') { // 무료: 저장·Job·AI 호출 없음
    const assets = await anim3dAssets(blobs, env)
    if (input.guide === true) return compute({ op: 'guide', masterVersion: version }, assets)
    // 이야기(기획안 문장 또는 이야기 구조)를 주면 서버가 연출 계획으로 바꿔 돌려준다. 화면은 그 계획을 저장한다
    const story = input.story ?? (input.plan?.schema === 'globloani.story/1' ? input.plan : undefined)
    if (story !== undefined && typeof story !== 'string' && (typeof story !== 'object' || !story)) throw bad('이야기(story)가 올바르지 않습니다.')
    const r = await compute({ op: input.preview === true && story === undefined ? 'preview' : 'check', precheck: true, masterVersion: version, ...(story !== undefined ? { story } : sourceOf(input)) }, assets)
    if (!r.ok) return { valid: false, errors: r.errors, ...(r.story ? { story: r.story } : {}) }
    return { valid: true, errors: [], summary: r.summary, estimate: anim3dQuote(r.summary.frames, r.summary.world, r.summary.studio), ...(r.html ? { html: r.html } : {}), ...(r.plan ? { plan: r.plan, story: r.story, report: r.report } : {}) }
  }

  if (!okId(input.projectId) || !okHash(input.approvalHash)) throw bad('프로젝트와 승인 정보를 확인하세요.')
  // 실행 번호: 같은 승인 내용의 다음 번호는 앞 실행이 실패·취소로 끝났을 때만 만들 수 있다(중복 렌더 방지)
  const run = input.run === undefined ? 1 : input.run
  if (!Number.isInteger(run) || run < 1 || run > 50) throw bad('실행 번호를 확인하세요.')
  const keyOf = (n: number) => `anim3d:${input.projectId}:${input.approvalHash}:${n}`
  const key = keyOf(run)
  const jobs = await store()
  const existing = await jobs.getJobByIdempotencyKey(ws, key)
  if (existing) return { recovered: true, ...await stateOf(jobs, blobs, ws, existing) }
  if (input.taskType === 'job_anim3d_status') return { status: 'NOT_STARTED' as const }

  if (run > 1) {
    const before = await jobs.getJobByIdempotencyKey(ws, keyOf(run - 1))
    if (!before || !['FAILED', 'CANCELLED'].includes(before.status)) throw new JobError('JOB_BUSY', '같은 연출의 렌더가 이미 있습니다. 그 결과를 사용하세요.')
  }
  // 승인한 내용은 요청 본문이 아니라 이 워크스페이스가 저장한 프로젝트에서 읽는다(소유 확인을 겸한다)
  const { header } = await openEpisodeSnapshot(blobs, ws, input.projectId, input.cloudRevision, {
    mismatch: () => new JobError('BAD_REQUEST', '저장된 프로젝트를 확인할 수 없습니다.'),
    snapshotRequired: () => new JobError('ANIM3D_CLOUD_SNAPSHOT_REQUIRED', '승인한 연출이 반영된 클라우드 저장본이 필요합니다.'),
  })
  const ep = header.episodes?.[0]
  if (ep?.id !== input.projectId) throw bad('저장된 프로젝트가 요청과 다릅니다.')
  if (ep.productionMasterBrief?.episodeExtensions?.globloAni?.productionType !== 'globloani-silent-comedy') throw bad('GlobloAni 프로젝트에서만 3D 제작을 할 수 있습니다.')
  if (ep.anim3d?.approval?.hash !== input.approvalHash) throw new JobError('ANIM3D_CLOUD_SNAPSHOT_REQUIRED', '저장된 프로젝트에 이 연출의 승인이 없습니다. 다시 승인하고 저장하세요.')
  const source = sourceOf(ep.anim3d)
  const made = await compute<{ ok: boolean; errors: any[]; summary: Anim3dSummary }>({ op: 'check', masterVersion: version, ...source }, await anim3dAssets(blobs, env))
  if (!made.ok || made.summary.approvalHash !== input.approvalHash) throw new JobError('ANIM3D_APPROVAL_CHANGED', '승인한 뒤 연출·MASTER·엔진·렌더 설정이 바뀌었습니다. 미리보기를 다시 확인하고 승인해 주세요.')
  const quote = anim3dQuote(made.summary.frames, made.summary.world, made.summary.studio)
  const approval = await requireApproval(blobs, { ws, input, quote })
  const plan = await putAddressed(blobs, `anim3d/${ws}/plans`, {
    schema: 'anim3d-job/1', ws, projectId: input.projectId, source, summary: made.summary, masterVersion: version, assetPack: env.ANIM3D_ASSETS_PACK ?? null,
    approvedAt: String(ep.anim3d.approval.at ?? ''), approval,
  } satisfies Plan)
  const queued = await jobs.createJob({ workspaceId: ws, profile: anim3dProfile, sourceAssetId: `anim3d-${input.projectId}`, idempotencyKey: key, planRef: plan.path, budgetUsd: quote.usd, requestFingerprint: key })
  if (queued.created && notifyWorker) void Promise.resolve().then(notifyWorker).catch(() => console.warn('[jobs] anim3d wake failed; job remains queued'))
  return { status: queued.job.status, jobId: queued.job.id }
}

export async function anim3dDownload(store: JobStore, blobs: JobBlobStore, ws: string, input: any): Promise<Buffer> {
  const job = await store.getJob(String(input.jobId || ''), ws)
  if (job?.profile !== anim3dProfile || job.status !== 'COMPLETE') throw new JobError('NOT_FOUND', '완성된 3D 영상이 없습니다.')
  const cut = (await resultOf(store, blobs, job))?.cuts.find((c) => c.id === input.cutId)
  const bytes = cut && await blobs.getBytes(cut.path)
  if (!cut || !bytes || createHash('sha256').update(bytes).digest('hex') !== cut.sha256) throw new JobError('NOT_FOUND', '3D 영상 파일이 없습니다.')
  return bytes
}

// ── Worker ──────────────────────────────────────────────────────────
/** 컨테이너의 CPU·메모리 한도 안에서만 작업자를 늘린다. 기본 1. */
export function renderWorkers(env: Env = process.env, machine: { cpus?: number; availableMb?: number } = {}) {
  let cpus = machine.cpus ?? availableParallelism()
  if (machine.cpus === undefined) try { const [q, p] = readFileSync('/sys/fs/cgroup/cpu.max', 'utf8').trim().split(' '); if (q !== 'max') cpus = Math.min(cpus, Math.max(1, Math.floor(Number(q) / Number(p)))) } catch { /* cgroup v2 가 아님 */ }
  const availableMb = machine.availableMb ?? ((process as any).availableMemory?.() ?? freemem()) / 1048576
  const wanted = Math.max(1, Math.min(4, Math.floor(Number(env.ANIM3D_RENDER_WORKERS) || 1)))
  const workers = Math.min(wanted, Math.max(1, Math.floor(cpus / 2)), Math.max(1, Math.floor((availableMb - 700) / 800)))
  return { workers, enough: availableMb >= 1500, availableMb: Math.round(availableMb), cpus, maxMb: Number(env.ANIM3D_MAX_MB) || 900 + workers * 800 }
}

export function anim3dExecutor(env: Env = process.env): StageExecutor {
  return {
    stage: 'RENDER', estimateUsd: (job) => job.budgetUsd, inputHash: (job) => job.requestHash,
    async run({ job, blobs, signal }) {
      const plan = job.planRef && await blobs.getJson<Plan>(job.planRef)
      if (!anim3dWorker(env)) throw new StageError('ANIM3D_DISABLED', '이 Worker 는 3D 렌더가 꺼져 있습니다.')
      if (!plan || plan.schema !== 'anim3d-job/1' || plan.ws !== job.workspaceId || plan.approval?.task !== anim3dProfile) throw new StageError('ANIM3D_APPROVAL', '승인된 3D 연출을 확인할 수 없습니다.')
      const machine = renderWorkers(env)
      // studio 장면은 구운 조명과 고운 재질 때문에 작업자마다 메모리를 더 쓴다(실측 1.75GB)
      const extraMb = plan.summary.studio ? 400 : 0
      if (!machine.enough || machine.availableMb < 1500 + extraMb) throw new StageError('ANIM3D_MEMORY', `남은 메모리가 부족해 렌더를 시작하지 않았습니다(${machine.availableMb}MB).`, true)
      const maxMb = machine.maxMb + (Number(env.ANIM3D_MAX_MB) ? 0 : extraMb * machine.workers)
      const started = Date.now(), limitMs = Number(env.ANIM3D_TIMEOUT_MS) || Math.max(20 * 60_000, plan.summary.world ? anim3dQuote(plan.summary.frames, true, plan.summary.studio).seconds * 1500 : 0)
      const assets = await anim3dAssets(blobs, env)
      const dir = await mkdtemp(join(tmpdir(), 'anim3d-render-'))
      try {
        const scene = join(dir, 'scene.json')
        const { glMode } = await import('../anim3d/three/browser.mjs' as string)
        const renderer = glMode().mode as string
        const made = await compute<{ ok: boolean; summary: Anim3dSummary; keys: Record<string, string> }>({ op: 'prepare', masterVersion: plan.masterVersion, ...plan.source, out: scene, renderer }, assets, { signal, limit: 9 })
        // 승인 당시와 MASTER·엔진·설정이 하나라도 다르면 렌더하지 않는다
        if (!made.ok || made.summary.approvalHash !== plan.summary.approvalHash) throw new StageError('ANIM3D_APPROVAL_CHANGED', '승인 이후 MASTER·엔진·렌더 설정이 바뀌어 렌더하지 않았습니다. 다시 승인해 주세요.')
        // 승인한 연출로 컴파일한 장면을 결과와 함께 남긴다(복구·확인용)
        const scenePath = `anim3d/${job.workspaceId}/scenes/${plan.summary.approvalHash}.json`
        await blobs.putJson(scenePath, JSON.parse(await readFile(scene, 'utf8')), { overwrite: true })
        const total = made.summary.cuts.length, out = join(dir, 'cuts'), statsFile = join(dir, 'stats.json')
        const done = new Map<string, Anim3dOutput['cuts'][number]>()
        const stats = { framesRendered: 0, peakMB: 0 }
        const report = () => blobs.putJson(progressPath(job.workspaceId, job.id), { done: done.size, total }, { overwrite: true }).catch(() => null)
        const pathOf = (cut: Cut) => `anim3d/${job.workspaceId}/cuts/${made.keys[cut.id]}.mp4`
        const nameOf = (cut: Cut) => `cut${made.summary.cuts.indexOf(cut)}` // 파일 이름에는 사용자가 정한 id 를 쓰지 않는다
        const keep = (cut: Cut, bytes: Buffer, reused: boolean) => done.set(cut.id, { ...cut, path: pathOf(cut), sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length, reused })
        for (const cut of made.summary.cuts) { const bytes = await blobs.getBytes(pathOf(cut)); if (bytes) keep(cut, bytes, true) }
        await report()
        const todo = made.summary.cuts.filter((cut) => !done.has(cut.id))
        // 다 그린 CUT 부터 검사해 저장한다: 중간에 멈춰도 다음 실행이 나머지만 그린다
        const collect = async () => {
          for (const cut of todo) {
            const file = join(out, `${nameOf(cut)}.mp4`)
            if (done.has(cut.id) || !existsSync(file)) continue
            const probe = await runFfmpeg(['-v', 'error', '-i', file, '-map', '0:v:0', '-progress', 'pipe:1', '-f', 'null', '-'], { timeoutMs: 60_000 })
            const frames = Number([...probe.stdout.toString().matchAll(/^frame=(\d+)$/gm)].at(-1)?.[1])
            if (probe.code !== 0 || frames !== cut.to - cut.from + 1) throw new StageError('ANIM3D_RENDER', `만든 영상의 프레임 수가 다릅니다(${cut.id}: ${frames}).`, true)
            const bytes = await readFile(file)
            await blobs.putBytes(pathOf(cut), bytes, 'video/mp4')
            keep(cut, bytes, false)
            await report()
          }
        }
        if (todo.length) {
          const stop = new AbortController(), either = AbortSignal.any([signal, stop.signal])
          const timeoutText = `렌더가 제한 시간 ${Math.round(limitMs / 60_000)}분을 넘었습니다. 끝난 CUT 은 보존됩니다.`
          const left = limitMs - (Date.now() - started)
          if (left < 1000) throw new StageError('ANIM3D_TIMEOUT', timeoutText)
          let running = true
          const rendering = child([RENDER, 'frames', scene, out, '--ranges', todo.map((c) => `${nameOf(c)}:${c.from}-${c.to}`).join(','), '--workers', String(machine.workers), '--max-mb', String(maxMb), '--stats', statsFile], { assets, env, timeoutMs: left, signal: either }).finally(() => { running = false })
          const watching = (async () => { while (running) { await collect(); await new Promise((ok) => setTimeout(ok, 2000)) } })().catch((e) => { stop.abort(); return e })
          const r = await rendering, broken = await watching
          if (broken) throw broken
          signal.throwIfAborted()
          await collect()
          if (r.stopped) throw new StageError('ANIM3D_TIMEOUT', timeoutText)
          if (r.code === 4) throw new StageError('ANIM3D_MEMORY', `렌더 메모리가 한도(${maxMb}MB)를 넘어 중단했습니다.`)
          if (r.code !== 0) throw new StageError('ANIM3D_RENDER', `3D 렌더 실패: ${r.stderr.split('\n').filter(Boolean).slice(-2).join(' ').slice(0, 300)}`, true)
          const s = JSON.parse(await readFile(statsFile, 'utf8'))
          if (s.errors?.length) throw new StageError('ANIM3D_RENDER', `3D 렌더 오류: ${String(s.errors[0]).slice(0, 200)}`, true)
          Object.assign(stats, { framesRendered: s.framesRendered + s.framesRepeated, peakMB: s.peakPssMB })
          if (done.size !== total) throw new StageError('ANIM3D_RENDER', '만들어지지 않은 CUT 이 있습니다.', true)
        }
        const cuts = made.summary.cuts.map((c) => done.get(c.id)!)
        const seconds = Math.round((Date.now() - started) / 100) / 10
        const output: Anim3dOutput = { schema: 'anim3d-result/1', approvalHash: plan.summary.approvalHash, scenePath, cuts, render: { seconds, framesRendered: stats.framesRendered, workers: machine.workers, peakMB: stats.peakMB, renderer } }
        const saved = await blobs.putJson(`anim3d/${job.workspaceId}/results/${job.id}.json`, output, { overwrite: true })
        return { outputRef: saved.path, outputHash: saved.sha256, result: { cuts: cuts.map((c) => ({ id: c.id, reused: c.reused })), render: output.render }, costUsd: Math.min(job.budgetUsd, Math.round(seconds * USD_PER_SECOND * 1e4) / 1e4), provider: 'tracker', model: `three.js/${renderer}` }
      } finally { await rm(dir, { recursive: true, force: true }) }
    },
  }
}
