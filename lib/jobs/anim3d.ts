// 3D 애니메이션(Three.js) CUT 영상 Job. 계산과 렌더는 모두 lib/anim3d 의 별도 프로세스가 하고, 여기서는 권한·승인·Job·저장만 맡는다.
//   승인 해시 = 장면 + MASTER·배경·소품 자산 + 엔진 코드 + 렌더 설정. 하나라도 바뀌면 다시 승인해야 렌더한다.
//   결과는 CUT 마다 내용 해시 이름으로 저장한다 → 재시도·부분 수정 때 이미 만든 CUT 은 다시 그리지 않는다.
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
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
export type Anim3dQuality = 'preview' | 'standard' | 'final'
type Plan = { schema: 'anim3d-job/1'; ws: string; projectId: string; source: { plan: unknown; ops: unknown[]; minSeconds: Record<string, number> }; summary: Anim3dSummary; quality?: Anim3dQuality; masterVersion: string; assetPack: string | null; approvedAt: string; approval: Approval }
export type Anim3dOutput = { schema: 'anim3d-result/1'; approvalHash: string; quality?: Anim3dQuality; scenePath: string; cuts: Array<Cut & { path: string; sha256: string; bytes: number; reused: boolean }>; render: { seconds: number; framesRendered: number; workers: number; peakMB: number; renderer: string; cpuSeconds?: number; usd?: number } }

const HERE = dirname(fileURLToPath(import.meta.url))
const RUN = join(HERE, '../anim3d/run.mjs'), RENDER = join(HERE, '../anim3d/three/render.mjs')
const bad = (message: string) => new JobError('BAD_REQUEST', message)
const okId = (x: unknown): x is string => typeof x === 'string' && /^[\w-]{1,100}$/.test(x)
const okHash = (x: unknown): x is string => typeof x === 'string' && /^[a-f0-9]{64}$/.test(x)

/**
 * 만들 수 있는 세계관(undefined = 등록된 것 모두). ANIM3D_UNIVERSES 에 쉼표로 적으면 그 세계관만 보이고 만들어진다.
 * 운영(on)에서 전체 권리 확인(ANIM3D_RIGHTS_CONFIRMED=yes) 전이면 적은 것만, 그중에서도 GlobloAni 는 뺀다. 적지 않으면 아무것도 만들 수 없다.
 */
export function anim3dUniverses(env: Env = process.env): string[] | undefined {
  const list = (env.ANIM3D_UNIVERSES ?? '').split(',').map((x) => x.trim().toLowerCase()).filter((x) => /^[a-z][a-z0-9_]{1,30}$/.test(x)), closed = env.ANIM3D_MODE === 'on' && env.ANIM3D_RIGHTS_CONFIRMED !== 'yes'
  return closed ? list.filter((x) => x !== 'globloani') : list.length ? list : undefined
}
/** 기능 플래그. 기본은 꺼짐. 운영(on)은 캐릭터 권리 확인을 따로 적어야 켜지고, 검증(test)은 운영 배포에서 켜지지 않는다. */
export function anim3dState(env: Env = process.env): { enabled: boolean; mode: string; message: string } {
  const mode = String(env.ANIM3D_MODE || 'off')
  if (mode === 'on' && env.ANIM3D_RIGHTS_CONFIRMED !== 'yes' && !anim3dUniverses(env)?.length) return { enabled: false, mode, message: '캐릭터 이용 권리 확인 전이라 3D 제작을 켤 수 없습니다.' }
  if (mode === 'on' && env.ANIM3D_ASSETS_PACK?.startsWith('test-')) return { enabled: false, mode, message: '시험용 캐릭터 자산은 운영에서 사용할 수 없습니다.' }
  if (mode === 'test' && (env.RAILWAY_ENVIRONMENT_NAME === 'production' || env.VERCEL_ENV === 'production')) return { enabled: false, mode, message: '3D 제작 검증 모드는 운영 배포에서 사용할 수 없습니다.' }
  if (mode !== 'on' && mode !== 'test') return { enabled: false, mode: 'off', message: '3D 애니메이션 제작 기능이 꺼져 있습니다.' }
  return { enabled: true, mode, message: '' }
}
/** 이 Worker 가 3D 렌더 Job 을 맡는가. API 플래그와 별도라서, API 만 켜져도 기존 Worker 는 이 Job 을 가져가지 않는다. */
export const anim3dWorker = (env: Env = process.env) => anim3dState(env).enabled && env.ANIM3D_WORKER === 'on'
/** 캐릭터 원본과 서버 비용을 지킨다: 동기화 키는 누구나 만들 수 있으므로, 운영(on)에서는 ANIM3D_WORKSPACES 에 적은 작업공간(코드 16자 이상, 쉼표 구분)만 3D 를 쓴다. */
export function anim3dAllowed(ws: string, env: Env = process.env) {
  const list = (env.ANIM3D_WORKSPACES ?? '').split(',').map((x) => x.trim().toLowerCase()).filter((x) => /^[0-9a-f]{16,64}$/.test(x))
  return list.length ? list.some((x) => ws.startsWith(x)) : anim3dState(env).mode !== 'on' && !env.RAILWAY_ENVIRONMENT_NAME // 인터넷에 열린 시험 서버도 목록이 있어야 한다
}
const masterVersion = (env: Env = process.env) => env.ANIM3D_MASTER_VERSION || '1.8.0-rc2'

// ── 비공개 자산 ─────────────────────────────────────────────────────
const inside = (dir: string, path: string) => { const full = resolve(dir, path); if (!full.startsWith(resolve(dir) + sep)) throw new Error('자산 경로가 올바르지 않습니다'); return full }
let pulling: Promise<string> | null = null
/** 공통 자산 파일은 내용 해시 이름으로 한 번만 저장한다. 묶음(버전)이 늘어도 같은 파일은 다시 올리지 않고, 프로젝트는 묶음 이름만 참조한다. */
export const assetFilePath = (path: string, sha256: string) => `anim3d/masters/files/${sha256}${/\.[a-z0-9]+$/.exec(path)?.[0] ?? ''}`
const again = async <T>(task: () => Promise<T>, times = 3): Promise<T> => { for (let i = 1; ; i++) try { return await task() } catch (e) { if (i >= times) throw e; await new Promise((ok) => setTimeout(ok, 500 * i)) } }
/** ANIM3D_ASSETS_DIR 이 있으면 그 폴더, 없으면 비공개 R2 의 묶음 목록(anim3d/masters/<묶음>/manifest.json)대로 해시를 확인하며 받는다. */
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
      const queue = [...manifest.files]
      await Promise.all(Array.from({ length: 6 }, async () => {
        for (let f = queue.shift(); f; f = queue.shift()) {
          const { path, sha256 } = f
          if (!okHash(sha256)) throw new JobError('ANIM3D_UNAVAILABLE', `3D 자산 목록이 손상되었습니다: ${path}`)
          const bytes = await again(() => blobs.getBytes(assetFilePath(path, sha256)))
          if (!bytes || createHash('sha256').update(bytes).digest('hex') !== sha256) throw new JobError('ANIM3D_UNAVAILABLE', `3D 자산이 없거나 손상되었습니다: ${path}`)
          const out = inside(part, path)
          await mkdir(dirname(out), { recursive: true })
          await writeFile(out, bytes)
        }
      }).map((x) => x.catch((e) => { queue.length = 0; throw e })))
      await rename(part, dir).catch((e) => { if (!existsSync(dir)) throw e })
    } finally { await rm(part, { recursive: true, force: true }) }
    return dir
  })().catch((e) => { pulling = null; throw e })
  return pulling
}

/**
 * 자산 묶음 등록(1회). R2 열쇠를 밖으로 내보내지 않고, 서버 설정 ANIM3D_ASSETS_SHA256(목록의 sha256)이 가리키는 바로 그 묶음의 파일만 받는다.
 * 허용된 작업공간만 부를 수 있고, 이미 있는 파일은 다시 쓰지 않는다. 설정을 지우면 닫힌다.
 */
let importing: { key: string; text: string; files: Map<string, string>; stored: Set<string> } | null = null
async function importAssets(blobs: JobBlobStore, input: any, env: Env) {
  const key = env.ANIM3D_ASSETS_SHA256 ?? '', pack = env.ANIM3D_ASSETS_PACK ?? ''
  if (!okHash(key) || !/^[\w.-]{1,60}$/.test(pack)) throw new JobError('ANIM3D_DISABLED', '자산 등록이 닫혀 있습니다.')
  if (typeof input.manifest === 'string') {
    if (createHash('sha256').update(input.manifest).digest('hex') !== key) throw bad('서버에 적힌 묶음과 다른 목록입니다.')
    if (importing?.key !== key) importing = { key, text: input.manifest, files: new Map((JSON.parse(input.manifest).files as Array<{ path: string; sha256: string }>).map((f) => [assetFilePath(f.path, f.sha256), f.sha256])), stored: new Set() }
    const missing = [...importing.files.keys()].filter((f) => !importing!.stored.has(f)).length
    if (!missing) await blobs.putJson(`anim3d/masters/${pack}/manifest.json`, JSON.parse(importing.text))
    return { missing, registered: !missing }
  }
  if (importing?.key !== key) throw bad('목록을 먼저 보내세요.')
  const bytes = Buffer.from(String(input.data ?? ''), 'base64'), path = assetFilePath(String(input.path ?? ''), createHash('sha256').update(bytes).digest('hex'))
  if (!importing.files.has(path)) throw bad('이 묶음에 없는 파일입니다.')
  await blobs.putBytes(path, bytes, 'application/octet-stream')
  importing.stored.add(path)
  return { stored: true }
}

// ── 별도 프로세스 ───────────────────────────────────────────────────
const PASS = ['PATH', 'HOME', 'TMPDIR', 'LANG', 'NODE_ENV', 'FFMPEG_PATH', 'LD_LIBRARY_PATH', 'ANIM3D_GL', 'ANIM3D_LOOK', 'ANIM3D_BROWSER', 'ANIM3D_CHROMIUM_PATH']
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
// 실측(작업자 1개·lavapipe·4 vCPU 기계): 프레임당 초와 함께 쓴 CPU 코어 수·최대 메모리. studio 는 구운 조명을 쓰는 장면.
// 단가는 Railway 공개 사용량 요금(vCPU $20·메모리 1GB $10/월, 전송 $0.05/GB)과 R2 보관료($0.015/GB·월)다. 월 기본요금과 무료 크레딧은 넣지 않았다.
type Measured = { perFrame: number; startup: number; cores: number; gb: number; mb20s: number }
const FINAL: Record<'plain' | 'world' | 'studio', Measured> = {
  plain: { perFrame: 0.65, startup: 15, cores: 4, gb: 1.2, mb20s: 12 }, world: { perFrame: 1.1, startup: 15, cores: 4, gb: 1.5, mb20s: 15 }, studio: { perFrame: 1.6, startup: 20, cores: 3.4, gb: 1.9, mb20s: 49 },
}
const QUALITY: Record<Anim3dQuality, { size: string; use: string; time: number; cpu: number; memory: number; bytes: number }> = { // 최종 품질에 대한 비율(studio 60프레임 실측: 0.27·0.87초, 2.2·3.1코어, 1.37·1.57GB)
  preview: { size: '360×640', use: '움직임 확인용', time: 0.2, cpu: 0.7, memory: 0.8, bytes: 0.12 },
  standard: { size: '720×1280', use: '검수용', time: 0.62, cpu: 0.95, memory: 0.9, bytes: 0.4 },
  final: { size: '1080×1920', use: '발행용', time: 1, cpu: 1, memory: 1, bytes: 1 },
}
const SOFTWARE_SLOWER = 2.5 // lavapipe 가 없어 SwiftShader 로 그릴 때(studio 1080p 실측 3.5초/프레임)
const VCPU_SECOND = 20 / (30 * 86400), GB_SECOND = 10 / (30 * 86400), TRANSFER_GB = 0.05, STORE_GB_MONTH = 0.015
const usage = (cpuSeconds: number, gbSeconds: number) => cpuSeconds * VCPU_SECOND + gbSeconds * GB_SECOND
const round = (n: number, digits = 4) => Math.round(n * 10 ** digits) / 10 ** digits
export const isQuality = (x: unknown): x is Anim3dQuality => typeof x === 'string' && Object.hasOwn(QUALITY, x)

/** frames: 실제로 그릴 프레임(이미 만든 CUT 은 뺀다). allFrames: 영상 전체(저장·전송량 계산). */
export function anim3dQuote(frames: number, world = false, studio = false, o: { quality?: Anim3dQuality; allFrames?: number; software?: boolean } = {}) {
  const quality = o.quality ?? 'final', q = QUALITY[quality], m = FINAL[studio ? 'studio' : world ? 'world' : 'plain'], all = o.allFrames ?? frames
  const seconds = frames ? Math.ceil(m.startup + frames * m.perFrame * q.time * (o.software ? SOFTWARE_SLOWER : 1)) : 5
  const cores = round(m.cores * q.cpu, 1), memoryGb = round(m.gb * q.memory, 2), cutsMb = Math.ceil((m.mb20s * q.bytes * all) / 600), project = quality === 'preview' ? 0 : cutsMb + Math.ceil(all / 30) // 적용한 프로젝트(CUT 영상+최종 MP4)
  const storageMb = cutsMb + project * 2, transferMb = Math.ceil((cutsMb * 2 * frames) / Math.max(1, all)) + project * 3 // 저장소로 보내고 휴대폰으로 받고, 기존 클라우드 저장이 프로젝트 전체를 세 번쯤 올린다(실측 한 번 54MB, 최근 두 벌 보관)
  const serverUsd = usage(seconds * cores, seconds * memoryGb), transferUsd = (transferMb / 1024) * TRANSFER_GB, storageUsdPerMonth = (storageMb / 1024) * STORE_GB_MONTH
  const usd = Math.max(0.01, Math.ceil((serverUsd + transferUsd) * 100) / 100)
  return {
    task: anim3dProfile, calls: 0, usd, note: `Three.js 서버 렌더 · ${q.size} · 약 ${Math.ceil(seconds / 60)}분 · AI 호출 없음 · 서버 사용량 추정치`, seconds,
    quality, size: q.size, use: q.use, frames, allFrames: all, cores, memoryGb, serverUsd: round(serverUsd), storageMb, storageUsdPerMonth: round(storageUsdPerMonth, 6), transferMb, transferUsd: round(transferUsd), aiUsd: 0,
  }
}
/** 최종 품질로 한 편씩 만들 때의 월 사용량 추정. 편당 다시 만드는 몫(retake)을 더하고, 그달에 만든 파일의 보관료를 포함한다. */
export function anim3dMonthly(frames: number, world = false, studio = false, retake = 0.3) {
  const one = anim3dQuote(frames, world, studio), each = (one.serverUsd + one.transferUsd) * (1 + retake) + one.storageUsdPerMonth
  return { retake, perVideoUsd: round(each), months: [50, 100, 150].map((videos) => ({ videos, usd: round(videos * each, 2), renderHours: round((videos * one.seconds * (1 + retake)) / 3600, 1), storageGb: round((videos * one.storageMb) / 1024, 1) })), aiUsd: 0 }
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
/** CUT 파일 이름: 내용 해시(+최종이 아니면 품질). 옆의 .json 은 저장이 끝났다는 표시라, 영상을 내려받지 않고 재사용할지 안다. */
const cutPath = (ws: string, key: string, quality: Anim3dQuality) => `anim3d/${ws}/cuts/${key}${quality === 'final' ? '' : `-${quality}`}.mp4`
type Stored = { sha256: string; bytes: number }
const storedCut = (blobs: JobBlobStore, path: string) => blobs.getJson<Stored>(path.replace(/mp4$/, 'json'))
async function rendererMode(): Promise<string> { const { glMode } = await import('../anim3d/three/browser.mjs' as string); return glMode().mode }
/** 견적과 '이미 그린 CUT' 은 실제로 그리는 Worker 의 렌더러 기준이다. API 서버에는 GPU 라이브러리가 없으므로 제 것을 보지 않는다. */
const quoteRenderer = async (env: Env) => env.ANIM3D_GL || (env.ANIM3D_MODE === 'on' && env.ANIM3D_WORKER !== 'on' ? 'lavapipe' : await rendererMode())
/** 품질마다 아직 그리지 않은 CUT 만 계산한 견적 */
async function estimates(blobs: JobBlobStore, ws: string, summary: Anim3dSummary, keys: Record<string, string> | undefined, renderer: string) {
  const one = async (quality: Anim3dQuality) => {
    const done = keys ? await Promise.all(summary.cuts.map((c) => storedCut(blobs, cutPath(ws, keys[c.id], quality)).catch(() => null))) : []
    const todo = summary.cuts.filter((_, i) => !done[i])
    return { ...anim3dQuote(todo.reduce((n, c) => n + c.to - c.from + 1, 0), summary.world, summary.studio, { quality, allFrames: summary.frames, software: renderer === 'swiftshader' }), cuts: todo.map((c) => c.id) }
  }
  const [preview, standard, final] = await Promise.all((['preview', 'standard', 'final'] as const).map(one))
  return { preview, standard, final }
}

async function stateOf(store: JobStore, blobs: JobBlobStore, ws: string, job: Job) {
  const [result, progress, runs] = await Promise.all([resultOf(store, blobs, job), job.status === 'COMPLETE' ? null : blobs.getJson<{ done: number; total: number; frames?: number; totalFrames?: number }>(progressPath(ws, job.id)), store.listStageRuns(job.id)])
  const error: any = [...runs].reverse().find((r) => r.status === 'FAILED')?.error
  return {
    status: job.status, waitReason: job.waitReason ?? null, jobId: job.id, progress: progress ?? null,
    error: job.status === 'FAILED' && error ? { code: error.code, message: error.message } : null,
    ...(result ? { approvalHash: result.approvalHash, quality: result.quality ?? 'final', cuts: result.cuts.map(({ path: _p, ...c }) => c), render: result.render } : {}),
  }
}

export async function anim3dHttp(store: () => Promise<JobStore>, blobs: JobBlobStore, ws: string, input: any, notifyWorker?: () => Promise<void>, env: Env = process.env) {
  const state = anim3dState(env)
  if (state.enabled && !anim3dAllowed(ws, env)) Object.assign(state, { enabled: false, message: `이 작업공간은 3D 제작이 허용되지 않았습니다. 작업공간 코드: ${ws.slice(0, 16)}` })
  if (input.taskType === 'job_anim3d_check' && input.probe === true) return { enabled: state.enabled, mode: state.mode, message: state.message }
  if (!state.enabled) throw new JobError('ANIM3D_DISABLED', state.message)
  if (input.taskType === 'job_anim3d_asset') { // legacyBlob: 옛 Blob 에만 남은 데이터를 세고(copy 면 R2 로 복사·대조), Blob 은 읽기만 한다
    if (input.legacyBlob !== true) return importAssets(blobs, input, env)
    const audit = await import('../storageAudit.js')
    return input.copy === true ? audit.copyLegacyBlob() : audit.auditLegacyBlob()
  }
  const version = masterVersion(env), allowed = anim3dUniverses(env)

  if (input.taskType === 'job_anim3d_check') { // 무료: 저장·Job·AI 호출 없음
    const assets = await anim3dAssets(blobs, env)
    if (input.universes === true) return compute({ op: 'universes', masterVersion: version, allowed }, assets) // 화면의 세계관 선택 목록
    if (input.guide === true) {
      if (input.universe !== undefined && !/^[a-z][a-z0-9_]{1,30}(@[\w.-]{1,20})?$/.test(String(input.universe))) throw bad('세계관을 확인하세요.')
      const guide = await compute({ op: 'guide', masterVersion: version, allowed, ...(input.universe ? { universe: String(input.universe) } : {}) }, assets)
      if (!guide.ok) throw bad(guide.errors[0].message)
      return guide
    }
    // 이야기(기획안 문장 또는 이야기 구조)를 주면 서버가 연출 계획으로 바꿔 돌려준다. 화면은 그 계획을 저장한다
    const story = input.story ?? (input.plan?.schema === 'globloani.story/1' ? input.plan : undefined)
    if (story !== undefined && typeof story !== 'string' && (typeof story !== 'object' || !story)) throw bad('이야기(story)가 올바르지 않습니다.')
    const renderer = await quoteRenderer(env)
    const r = await compute({ op: input.preview === true && story === undefined ? 'preview' : 'check', precheck: true, renderer, masterVersion: version, allowed, ...(story !== undefined ? { story, ...(input.allowSkip === true ? { allowSkip: true } : {}) } : sourceOf(input)) }, assets)
    if (!r.ok) return { valid: false, errors: r.errors, ...(r.story ? { story: r.story } : {}) }
    const costs = await estimates(blobs, ws, r.summary, r.keys, renderer)
    return { valid: true, errors: [], summary: r.summary, estimate: costs.final, estimates: costs, monthly: anim3dMonthly(r.summary.frames, r.summary.world, r.summary.studio), ...(r.html ? { html: r.html } : {}), ...(r.plan ? { plan: r.plan, story: r.story, report: r.report } : {}) }
  }

  if (!okId(input.projectId) || !okHash(input.approvalHash)) throw bad('프로젝트와 승인 정보를 확인하세요.')
  // 실행 번호: 같은 승인 내용의 다음 번호는 앞 실행이 실패·취소로 끝났을 때만 만들 수 있다(중복 렌더 방지)
  const run = input.run === undefined ? 1 : input.run
  if (!Number.isInteger(run) || run < 1 || run > 50) throw bad('실행 번호를 확인하세요.')
  const quality = input.quality === undefined ? 'final' : input.quality
  if (!isQuality(quality)) throw bad('렌더 품질을 확인하세요.')
  const keyOf = (n: number) => `anim3d:${input.projectId}:${input.approvalHash}:${quality === 'final' ? '' : `${quality}:`}${n}`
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
  const renderer = await quoteRenderer(env)
  const made = await compute<{ ok: boolean; errors: any[]; summary: Anim3dSummary; keys?: Record<string, string> }>({ op: 'check', renderer, masterVersion: version, ...source, allowed }, await anim3dAssets(blobs, env))
  if (!made.ok || made.summary.approvalHash !== input.approvalHash) throw new JobError('ANIM3D_APPROVAL_CHANGED', '승인한 뒤 연출·MASTER·엔진·렌더 설정이 바뀌었습니다. 미리보기를 다시 확인하고 승인해 주세요.')
  const quote = (await estimates(blobs, ws, made.summary, made.keys, renderer))[quality]
  const approval = await requireApproval(blobs, { ws, input, quote })
  const plan = await putAddressed(blobs, `anim3d/${ws}/plans`, {
    schema: 'anim3d-job/1', ws, projectId: input.projectId, source, summary: made.summary, quality, masterVersion: version, assetPack: env.ANIM3D_ASSETS_PACK ?? null,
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
/** 동시에 그릴 작업자 수를 CPU·남은 메모리로 제한한다. studio 실측(4 vCPU, 1080p): 작업자 하나가 3코어·2.2GB(공원)~3.6GB(별빛 숲)를 쓴다. 한도는 남은 메모리도 넘지 않아 Worker 자체가 꺼지지 않는다. */
export function renderWorkers(env: Env = process.env, machine: { cpus?: number; availableMb?: number } = {}, studio = false) {
  const cores = studio ? 3 : 2, each = studio ? 3400 : 800
  let cpus = machine.cpus ?? availableParallelism()
  if (machine.cpus === undefined) try { const [q, p] = readFileSync('/sys/fs/cgroup/cpu.max', 'utf8').trim().split(' '); if (q !== 'max') cpus = Math.min(cpus, Math.max(1, Math.floor(Number(q) / Number(p)))) } catch { /* cgroup v2 가 아님 */ }
  const availableMb = machine.availableMb ?? ((process as any).availableMemory?.() ?? freemem()) / 1048576
  const wanted = Math.max(1, Math.min(4, Math.floor(Number(env.ANIM3D_RENDER_WORKERS) || 1)))
  const workers = Math.min(wanted, Math.max(1, Math.floor(cpus / cores)), Math.max(1, Math.floor((availableMb - 700) / each)))
  return { workers, enough: availableMb >= (studio ? 2800 : 1500), availableMb: Math.round(availableMb), cpus, maxMb: Number(env.ANIM3D_MAX_MB) || Math.round(Math.min(900 + workers * each, Math.max(1300, availableMb - 300))) }
}

/** 끝난 자식 프로세스(브라우저·인코더 포함)가 쓴 CPU 시간. /proc 이 없으면 0 */
function childCpuSeconds() {
  try { const f = readFileSync('/proc/self/stat', 'utf8').split(') ')[1].split(' '); return (Number(f[13]) + Number(f[14])) / 100 } catch { return 0 }
}

export function anim3dExecutor(env: Env = process.env): StageExecutor {
  return {
    stage: 'RENDER', estimateUsd: (job) => job.budgetUsd, inputHash: (job) => job.requestHash,
    async run({ job, blobs, signal }) {
      const plan = job.planRef && await blobs.getJson<Plan>(job.planRef)
      if (!anim3dWorker(env)) throw new StageError('ANIM3D_DISABLED', '이 Worker 는 3D 렌더가 꺼져 있습니다.')
      if (!plan || plan.schema !== 'anim3d-job/1' || plan.ws !== job.workspaceId || plan.approval?.task !== anim3dProfile) throw new StageError('ANIM3D_APPROVAL', '승인된 3D 연출을 확인할 수 없습니다.')
      const machine = renderWorkers(env, {}, plan.summary.studio), maxMb = machine.maxMb
      if (!machine.enough) throw new StageError('ANIM3D_MEMORY', `남은 메모리가 부족해 렌더를 시작하지 않았습니다(${machine.availableMb}MB).`, true)
      const quality = plan.quality ?? 'final', renderer = await rendererMode(), cpuBefore = childCpuSeconds()
      const started = Date.now(), limitMs = Number(env.ANIM3D_TIMEOUT_MS) || Math.max(20 * 60_000, plan.summary.world ? anim3dQuote(plan.summary.frames, true, plan.summary.studio, { quality, software: renderer === 'swiftshader' }).seconds * 1500 : 0)
      const assets = await anim3dAssets(blobs, env)
      const dir = await mkdtemp(join(tmpdir(), 'anim3d-render-'))
      try {
        const scene = join(dir, 'scene.json')
        const made = await compute<{ ok: boolean; summary: Anim3dSummary; keys: Record<string, string> }>({ op: 'prepare', masterVersion: plan.masterVersion, ...plan.source, out: scene, renderer, allowed: anim3dUniverses(env) }, assets, { signal, limit: 9 })
        // 승인 당시와 MASTER·엔진·설정이 하나라도 다르면 렌더하지 않는다
        if (!made.ok || made.summary.approvalHash !== plan.summary.approvalHash) throw new StageError('ANIM3D_APPROVAL_CHANGED', '승인 이후 MASTER·엔진·렌더 설정이 바뀌어 렌더하지 않았습니다. 다시 승인해 주세요.')
        // 승인한 연출로 컴파일한 장면을 결과와 함께 남긴다(복구·확인용)
        const scenePath = `anim3d/${job.workspaceId}/scenes/${plan.summary.approvalHash}.json`
        await blobs.putJson(scenePath, JSON.parse(await readFile(scene, 'utf8')), { overwrite: true })
        const total = made.summary.cuts.length, out = join(dir, 'cuts'), statsFile = join(dir, 'stats.json')
        const done = new Map<string, Anim3dOutput['cuts'][number]>()
        const stats = { framesRendered: 0, peakMB: 0 }
        const length = (cut: Cut) => cut.to - cut.from + 1
        // 진행률은 그린 프레임으로 센다: 저장한 CUT + 렌더러가 끝낸 구간 파일(seg_<시작 프레임>, 30프레임마다 끊는다)
        const drawn = () => {
          let n = [...done.values()].reduce((sum, c) => sum + length(c), 0)
          try {
            for (const f of readdirSync(`${out}.parts`)) {
              const from = Number(/^seg_(\d+)_[^.]+\.mp4$/.exec(f)?.[1] ?? NaN), cut = made.summary.cuts.find((c) => from >= c.from && from <= c.to)
              if (cut && !done.has(cut.id)) n += Math.min(cut.to, Math.floor(from / 30) * 30 + 29) - from + 1
            }
          } catch { /* 아직 그리기 전 */ }
          return n
        }
        let told = ''
        const report = async () => {
          const progress = { done: done.size, total, frames: drawn(), totalFrames: made.summary.frames }, text = JSON.stringify(progress)
          if (text !== told) { told = text; await blobs.putJson(progressPath(job.workspaceId, job.id), progress, { overwrite: true }).catch(() => null) }
        }
        const pathOf = (cut: Cut) => cutPath(job.workspaceId, made.keys[cut.id], quality)
        const nameOf = (cut: Cut) => `cut${made.summary.cuts.indexOf(cut)}` // 파일 이름에는 사용자가 정한 id 를 쓰지 않는다
        const keep = (cut: Cut, file: Stored, reused: boolean) => done.set(cut.id, { ...cut, path: pathOf(cut), sha256: file.sha256, bytes: file.bytes, reused })
        for (const cut of made.summary.cuts) { const file = await storedCut(blobs, pathOf(cut)); if (file) keep(cut, file, true) }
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
            await again(() => blobs.putBytes(pathOf(cut), bytes, 'video/mp4'))
            // 앞 실행이 저장 도중 끊겨 같은 이름의 파일이 이미 있으면 그 파일이 남는다: 남은 파일을 기준으로 적는다
            const kept = await again(() => blobs.getBytes(pathOf(cut)))
            if (!kept) throw new StageError('ANIM3D_STORAGE', `만든 영상을 저장소에서 확인하지 못했습니다(${cut.id}).`, true)
            const stored = { sha256: createHash('sha256').update(kept).digest('hex'), bytes: kept.length }
            await again(() => blobs.putJson(pathOf(cut).replace(/mp4$/, 'json'), stored, { overwrite: true }))
            keep(cut, stored, false)
          }
        }
        if (todo.length) {
          const stop = new AbortController(), either = AbortSignal.any([signal, stop.signal])
          const timeoutText = `렌더가 제한 시간 ${Math.round(limitMs / 60_000)}분을 넘었습니다. 끝난 CUT 은 보존됩니다.`
          const left = limitMs - (Date.now() - started)
          if (left < 1000) throw new StageError('ANIM3D_TIMEOUT', timeoutText)
          let running = true
          const rendering = child([RENDER, 'frames', scene, out, '--preset', quality, '--ranges', todo.map((c) => `${nameOf(c)}:${c.from}-${c.to}`).join(','), '--workers', String(machine.workers), '--max-mb', String(maxMb), '--stats', statsFile], { assets, env, timeoutMs: left, signal: either }).finally(() => { running = false })
          const watching = (async () => { while (running) { await collect(); await report(); await new Promise((ok) => setTimeout(ok, 2000)) } })().catch((e) => { stop.abort(); return e })
          const r = await rendering, broken = await watching
          if (broken) throw broken
          signal.throwIfAborted()
          await collect()
          await report()
          if (r.stopped) throw new StageError('ANIM3D_TIMEOUT', timeoutText)
          if (r.code === 4) throw new StageError('ANIM3D_MEMORY', `렌더 메모리가 한도(${maxMb}MB)를 넘어 중단했습니다.`)
          if (r.code !== 0) throw new StageError('ANIM3D_RENDER', `3D 렌더 실패: ${(r.stderr.split('\n').find((x) => /Error/.test(x)) ?? r.stderr.split('\n').filter(Boolean).slice(-2).join(' ')).slice(0, 300)}`, true)
          const s = JSON.parse(await readFile(statsFile, 'utf8'))
          if (s.errors?.length) throw new StageError('ANIM3D_RENDER', `3D 렌더 오류: ${String(s.errors[0]).slice(0, 200)}`, true)
          Object.assign(stats, { framesRendered: s.framesRendered + s.framesRepeated, peakMB: s.peakPssMB })
          if (done.size !== total) throw new StageError('ANIM3D_RENDER', '만들어지지 않은 CUT 이 있습니다.', true)
        }
        const cuts = made.summary.cuts.map((c) => done.get(c.id)!)
        const seconds = Math.round((Date.now() - started) / 100) / 10
        const cpuSeconds = round(childCpuSeconds() - cpuBefore, 1), usd = round(usage(cpuSeconds, (seconds * stats.peakMB) / 1024)) // 실제로 쓴 CPU 시간과 최대 메모리로 계산한 값(청구서는 아니다)
        const output: Anim3dOutput = { schema: 'anim3d-result/1', approvalHash: plan.summary.approvalHash, quality, scenePath, cuts, render: { seconds, framesRendered: stats.framesRendered, workers: machine.workers, peakMB: stats.peakMB, renderer, cpuSeconds, usd } }
        const saved = await blobs.putJson(`anim3d/${job.workspaceId}/results/${job.id}.json`, output, { overwrite: true })
        return { outputRef: saved.path, outputHash: saved.sha256, result: { cuts: cuts.map((c) => ({ id: c.id, reused: c.reused })), render: output.render }, costUsd: Math.min(job.budgetUsd, usd), provider: 'tracker', model: `three.js/${renderer}` }
      } finally { await rm(dir, { recursive: true, force: true }) }
    },
  }
}
