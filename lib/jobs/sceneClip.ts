import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runFfmpeg } from '../media/ffmpeg.js'
import { createHash } from 'node:crypto'
import { ApprovalError, requireApproval, recordSpend, type Approval } from '../generative/paidApproval.js'
import { executeApprovedScene } from '../sceneWorkerAdapter.js'
import { putAddressed, type JobBlobStore } from './blobs.js'
import type { JobStore } from './store.js'
import { JobError } from './types.js'
import { StageError, type StageExecutor } from '../../worker/types.js'

const model = 'gemini-omni-1.2-flash'
export const clipProfile = 'tracker_scene_clip'
const base = 'https://generativelanguage.googleapis.com/v1beta/interactions'
const rates = { '360p': 1931, '720p': 5792, '1080p': 8688 }
// Server-decided terms a user approval is bound to. A different model, adapter or price table is a different offer even at the same
// amount, so it needs a fresh approval; the price version follows the rate table itself, so editing a rate cannot go unnoticed.
export type ClipServerTerms = Readonly<{ modelId: string; adapterVersion: string; priceVersion: string }>
export const currentClipTerms = (): ClipServerTerms => ({ modelId: model, adapterVersion: 'gemini-interactions-image-to-video/1',
  priceVersion: 'clip-rates/' + createHash('sha256').update(JSON.stringify(rates)).digest('hex').slice(0, 12) })
const sameTerms = (a: ClipServerTerms, b: ClipServerTerms) => a.modelId === b.modelId && a.adapterVersion === b.adapterVersion && a.priceVersion === b.priceVersion
const id = (x: unknown) => typeof x === 'string' && /^[\w-]{1,100}$/.test(x)
function requireValue(ok: unknown): asserts ok {
  if (!ok) throw new JobError('BAD_REQUEST', '영상 장면 또는 승인 입력을 확인하세요.')
}
export function clipTerms(ws: string, body: any) {
  const { projectId, sceneId, runId, masterRef, direction, seconds, resolution, aspect, board, master, revision, approvedAt, cloudRevision } = body
  requireValue(id(projectId) && id(sceneId) && id(runId) && id(board))
  requireValue(typeof masterRef === 'string' && masterRef.startsWith('cardnews/'+ws+'/images/') && /^[a-f0-9]{64}\.(png|jpg|webp)$/.test(masterRef.slice(('cardnews/'+ws+'/images/').length)))
  requireValue(typeof direction === 'string' && direction.trim() && direction.length <= 2400)
  requireValue(['9:16','16:9'].includes(aspect))
  const quote = estimateClip(seconds,resolution)
  return { spec: {projectId, sceneId, runId, board, master, revision, approvedAt, cloudRevision, masterRef, direction, seconds, resolution, aspect, model}, quote }
}
function estimateClip(seconds: number, resolution: string) {
  requireValue(Number.isInteger(seconds) && seconds >= 3 && seconds <= 15 && Object.hasOwn(rates,resolution))
  const videoUsd = rates[resolution as keyof typeof rates] * seconds * 12 / 1e6
  return { task: clipProfile, calls: 1, usd: Math.ceil((videoUsd + 0.03)*100)/100, note: model+' · '+resolution+' · '+seconds+'초 · 1개 (입력 비용 여유분 포함)' }
}

function hasVideoPermission(key = process.env.GEMINI_API_KEY) {
  const fingerprint = key && createHash('sha256').update(model + ':' + key).digest('hex')
  return Boolean(fingerprint && process.env.GEMINI_VIDEO_VERIFIED_FINGERPRINT === fingerprint)
}

const permissionMessage = '운영 키의 영상 모델 생성 권한이 확인되지 않았습니다.'

function requireVideoPermission(key?: string) {
  if (!hasVideoPermission(key)) throw new JobError('BAD_REQUEST', permissionMessage)
}

function unavailableClipStatus(input: any, storageUnavailable: boolean) {
  const permissionVerified = hasVideoPermission()
  const estimate = input.seconds === undefined && input.resolution === undefined
    ? undefined : estimateClip(input.seconds,input.resolution)
  const message = [
    storageUnavailable && '영상 작업 DB 사용 한도가 초과되어 생성·조회를 진행할 수 없습니다.',
    !permissionVerified && permissionMessage,
  ].filter(Boolean).join(' ')
  return {status:'UNAVAILABLE' as const,permissionVerified,estimate,message}
}

// Mirrors storyboardInputDigest for the server-owned episode snapshot (including uploaded boards).
function storyboardRevision(ep: any) {
  const state=ep.simpleProductionV2
  const clean=(v:unknown)=>String(v ?? '').replace(/\s+/g,' ').trim()
  const scenes=state.parents.map((p:any)=>[clean(p.label),clean(p.narration),
    p.directionStale ? '' : Array.from(clean(p.direction)).slice(0,600).join(''),clean(p.prompt)])
  const characters=(state.autoProduction?.characters || []).map((c:any)=>{
    const name=clean(c.name).split(/[/,]/).map(clean).find(Boolean) || clean(c.id)
    const parts=[['age',c.age],['face',c.face],['hair/fur',c.hair],['build',c.build],['outfit',c.outfit],['colors',c.colors]]
      .filter(([,v])=>clean(v)).map(([k,v])=>k+' '+clean(v))
    return name+(clean(c.role)?' ('+clean(c.role)+')':'')+(parts.length?': '+parts.join(', '):'')
  })
  const requested=ep.creativeProfile?.requested?.visualStyleProfile
  const style=requested && requested!=='auto' ? requested : ep.creativeProfile?.resolved?.visualStyleProfile || 'auto'
  const text=JSON.stringify({scenes,note:clean(state.commonVisualNote),characters,style,title:clean(ep.title),format:state.contentFormat==='longform'?'16:9':'9:16'})
  let hash=0x811c9dc5
  for(let i=0;i<text.length;i++) hash=Math.imul(hash^text.charCodeAt(i),0x01000193)>>>0
  return hash.toString(16).padStart(8,'0')
}

async function verifyMaster(blobs: JobBlobStore, ws: string, spec: ReturnType<typeof clipTerms>['spec']) {
  const prefix = 'tracker-sync/'+ws+'/episodes/'+spec.projectId
  const manifest = await blobs.getJson<any>(prefix+'.json')
  const mismatch = () => new JobError('BAD_REQUEST','승인된 에피소드 클라우드 저장본과 MASTER 또는 연출이 일치하지 않습니다.')
  const snapshotRequired = () => new JobError('CLIP_CLOUD_SNAPSHOT_REQUIRED','STORY LOCK이 반영된 에피소드 클라우드 저장본이 필요합니다.')
  if (!manifest || !spec.cloudRevision || manifest.revision !== spec.cloudRevision) throw snapshotRequired()
  if (manifest.episodeId !== spec.projectId) throw mismatch()
  const chunkSize = 2 * 1024 * 1024
  const legacy = manifest.object && manifest.object.startsWith(prefix+'/legacy/') ? await blobs.getBytes(manifest.object) : null
  if (!legacy && !/^u[a-f0-9]{32}$/.test(manifest.activeSlot)) throw mismatch()
  const chunk = (index: number) => blobs.getBytes(prefix+'/'+manifest.activeSlot+'/chunk-'+index+'.bin')
  const first = legacy || await chunk(0)
  if (!first || first.length < 8 || first.toString('ascii',0,4) !== 'SPB1') throw mismatch()
  async function readRange(start: number, length: number) {
    if (!Number.isSafeInteger(start) || start < 0 || !Number.isSafeInteger(length) || length < 1 ||
        start+length > manifest.byteLength || length > 32*1024*1024) throw mismatch()
    if (legacy) return legacy.subarray(start,start+length)
    const pieces: Buffer[] = []
    for (let position=start; position<start+length;) {
      const index = Math.floor(position/chunkSize), offset = position%chunkSize
      const data = index === 0 ? first : await chunk(index)
      const count = Math.min(chunkSize-offset,start+length-position)
      if (!data || data.length < offset+count) throw mismatch()
      pieces.push(data.subarray(offset,offset+count))
      position += count
    }
    return Buffer.concat(pieces)
  }
  const headerLength = first.readUInt32LE(4)
  const header = JSON.parse((await readRange(8,headerLength)).toString())
  const ep = header.episodes?.[0], state = ep?.simpleProductionV2, board = state?.storyboard
  const parent = state?.parents?.find((p:any)=>String(p.index)===spec.sceneId)
  const direction = Array.from(String(parent?.direction ?? parent?.sceneDirection ?? '').replace(/\s+/g,' ').trim()).slice(0,600).join('')
  const layout = board?.layout
  if (ep?.id !== spec.projectId) throw mismatch()
  if (!state?.lockedAt) throw snapshotRequired()
  if (!parent || parent.directionStale || direction !== spec.direction ||
      storyboardRevision(ep) !== spec.revision || parent.imageAssetId !== spec.master || state.masterStoryboardAssetId !== spec.board || board?.assetId !== spec.board ||
      !board.approvedAt || board.approvedAt !== spec.approvedAt || layout?.v !== 2 || layout?.panels?.length !== 12 ||
      layout.cols * layout.rows !== 12 || !layout.panels.every((b:any)=>Array.isArray(b) && b.length===4 &&
        b.every((v:any)=>Number.isFinite(v) && v>=0 && v<=1) && b[2]>b[0] && b[3]>b[1]) ||
      (board.source==='generated' && board.inputDigest !== spec.revision) ||
      (state.contentFormat==='longform'?'16:9':'9:16') !== spec.aspect) throw mismatch()
  const asset = header.assets?.find((a:any)=>a.id===spec.master && a.episodeId===ep.id)
  if (!asset || !Number.isSafeInteger(asset.offset) || asset.offset < 0) throw mismatch()
  const image = await readRange(8+headerLength+asset.offset,asset.length)
  const digest = createHash('sha256').update(image).digest('hex')
  if (!spec.masterRef.startsWith('cardnews/'+ws+'/images/'+digest+'.')) throw mismatch()
  return image
}

async function validateVideo(bytes: Buffer, signal?: AbortSignal) {
  const invalid = () => new JobError('BAD_REQUEST','재생 가능한 MP4 영상이 없습니다.')
  if (bytes.length<16 || bytes.toString('ascii',4,8)!=='ftyp') throw invalid()
  const dir = await mkdtemp(join(tmpdir(),'scene-clip-'))
  try {
    const path = join(dir,'clip.mp4')
    await writeFile(path,bytes)
    const result = await runFfmpeg(['-v','error','-xerror','-protocol_whitelist','file','-f','mov','-i',path,
      '-map','0:v:0','-an','-progress','pipe:1','-f','null','-'],{signal,timeoutMs:60000})
    if (result.code !== 0 || result.stderr.trim() || !/^frame=[1-9]\d*$/m.test(result.stdout.toString())) throw invalid()
  } finally { await rm(dir,{recursive:true,force:true}) }
}

export async function readClip(blobs: JobBlobStore, path: string) {
  const bytes = await blobs.getBytes(path)
  if (!bytes) throw new JobError('NOT_FOUND','영상 파일이 없습니다.')
  const hash = createHash('sha256').update(bytes).digest('hex')
  if (await blobs.getJson(path+'.decoded') !== hash) {
    await validateVideo(bytes)
    await blobs.putJson(path+'.decoded',hash)
  }
  return bytes
}

type Plan = {spec: ReturnType<typeof clipTerms>['spec']; approval: Approval; submissionVersion?: 1; terms?: ClipServerTerms}
export async function clipHttp(store: JobStore, blobs: JobBlobStore, ws: string, input: any, notifyWorker?: () => Promise<void>, terms: ClipServerTerms = currentClipTerms()) {
  requireValue(id(input.projectId) && id(input.sceneId) && id(input.runId))
  const key = 'clip:'+input.projectId+':'+input.sceneId+':'+input.runId
  const statusOnly = input.taskType === 'job_scene_clip_status'
  const job = await store.getJobByIdempotencyKey(ws,key).catch((error: unknown) => {
    if (statusOnly && (error as {code?: string})?.code === '53000') return 'storage-quota' as const
    throw error
  })
  if (job === 'storage-quota') return unavailableClipStatus(input,true)
  if (job) {
    requireValue(job.profile === clipProfile)
    let url: string | undefined
    if (job.status === 'COMPLETE') {
      const run = await store.getLatestSucceeded(job.id,'ASSET')
      if (run?.outputRef) {
        await readClip(blobs,run.outputRef)
        url = (await blobs.presign?.(run.outputRef))?.url
      }
      if (!url) throw new JobError('NOT_FOUND','영상 결과를 열 수 없습니다.')
    }
    return { recovered: true, status: job.status, jobId: job.id, url }
  }
  if (statusOnly) return hasVideoPermission() ? {status:'NOT_STARTED' as const} : unavailableClipStatus(input,false)
  const {spec,quote} = clipTerms(ws,input)
  requireVideoPermission()
  await verifyMaster(blobs,ws,spec)
  // the approval is bound to the request AND the server's model/adapter/price version; the quote shows them to the user
  const approval = await requireApproval(blobs,{ws,input:{...input,serverTerms:{...terms,usd:quote.usd}},quote:{...quote,terms} as typeof quote})
  const plan = await putAddressed(blobs,'scene-clips/'+ws+'/plans',{spec,approval,submissionVersion:1,terms} satisfies Plan)
  const queued = await store.createJob({workspaceId:ws,profile:clipProfile,sourceAssetId:spec.masterRef,idempotencyKey:key,planRef:plan.path,budgetUsd:quote.usd,requestFingerprint:JSON.stringify(spec)})
  if (queued.created && notifyWorker) {
    void Promise.resolve().then(notifyWorker).catch(() => console.warn('[jobs] scene clip wake failed; job remains queued'))
  }
  return {status:queued.job.status,jobId:queued.job.id}
}
export { ApprovalError }

export function clipExecutor(request: typeof fetch = fetch, key = process.env.GEMINI_API_KEY, current: () => ClipServerTerms = currentClipTerms): StageExecutor {
  return {stage:'ASSET', estimateUsd:job=>job.budgetUsd,inputHash:job=>job.requestHash,
    async run({job,blobs,signal}) {
      const plan = job.planRef && await blobs.getJson<Plan>(job.planRef)
      if (!plan || !key || plan.approval.ws !== job.workspaceId || plan.approval.task !== clipProfile) throw new StageError('CLIP_UNAVAILABLE','영상 생성 설정 또는 승인을 확인하세요.')
      const {spec,approval} = plan
      const {quote} = clipTerms(job.workspaceId,spec)
      // A changed model or price only closes a NEW submission; an already stored result and an existing operation stay readable
      // (an earlier approval whose model can no longer be identified is "look up only").
      const submitBlocked = quote.usd > approval.usd || spec.model !== model
      const prefix = 'scene-clips/'+job.workspaceId+'/'+job.id
      const headers = {'x-goog-api-key':key,'Content-Type':'application/json'}
      const save = async (response: any) => {
        const video = response.steps?.filter((s:any)=>s.type==='model_output').flatMap((s:any)=>s.content??[]).find((c:any)=>c.type==='video' && c.mime_type==='video/mp4')
        if (!video?.data) throw new StageError('CLIP_PENDING','확정된 MP4가 없습니다.',true)
        const bytes = Buffer.from(video.data,'base64')
        await validateVideo(bytes,signal)
        const stored = await blobs.putBytes(prefix+'.mp4',bytes,'video/mp4')
        return {outputRef:stored.path,outputHash:stored.sha256}
      }
      const recover = async () => {
        const bytes = await blobs.getBytes(prefix+'.mp4')
        if (bytes) {
          await validateVideo(bytes,signal)
          return {outputRef:prefix+'.mp4',outputHash:createHash('sha256').update(bytes).digest('hex')}
        }
        const op = await blobs.getJson<string>(prefix+'.operation')
        if (!op) return null
        const res = await request(base+'/'+encodeURIComponent(op),{headers,signal})
        if (!res.ok) throw new StageError('CLIP_LOOKUP','기존 영상 작업을 조회하지 못했습니다.',true)
        return save(await res.json())
      }
      const result = await executeApprovedScene(blobs,{workspaceId:job.workspaceId,planId:spec.projectId,sceneId:spec.sceneId,sceneInput:spec,approved:true},async()=>{
        // Legacy approvals with an unknown outcome may recover stored output, but cannot submit again.
        if (submitBlocked) throw new StageError('CLIP_BUDGET','승인된 영상 조건이 변경되어 새 호출 없이 중단했습니다. 이미 만든 결과는 그대로 조회할 수 있습니다.')
        if (plan.submissionVersion !== 1) throw new StageError('CLIP_LEGACY_APPROVAL','이전 승인 건은 생성 결과를 확인할 수 없어 새 호출 없이 중단했습니다.')
        // Recovery above stays open; a NEW submission needs the exact model/adapter/price version that was approved (older plans carry none and keep the model check only).
        if (plan.terms && !sameTerms(plan.terms,current())) throw new StageError('CLIP_TERMS','승인 이후 영상 모델·가격 버전이 바뀌어 새 호출 없이 중단했습니다. 다시 승인해 주세요.')
        requireVideoPermission(key)
        const image = await verifyMaster(blobs,job.workspaceId,spec)
        if (!image) throw new StageError('CLIP_MASTER','승인된 MASTER 이미지를 읽지 못했습니다.')
        signal.throwIfAborted()
        const mime = spec.masterRef.endsWith('.jpg')?'image/jpeg':spec.masterRef.endsWith('.png')?'image/png':'image/webp'
        const prompt = [
          'Use the supplied MASTER image as the first frame and keep it as the same continuous shot for the full clip.',
          'Keep the original character identity, appearance and costume, background and setting, colors, and illustration style throughout.',
          'Do not cut, transition, switch to a different scene, replace the background, or add new characters. Use only subject, camera, or environmental motion within the original scene.',
          'Follow this approved scene direction only where it is compatible with those continuity constraints: '+spec.direction,
        ].join(' ')
        const res = await request(base,{method:'POST',headers,signal,body:JSON.stringify({model,input:[
          {type:'image',mime_type:mime,data:image.toString('base64')},{type:'text',text:prompt}
        ],generation_config:{video_config:{task:'image_to_video'}},response_format:{type:'video',resolution:spec.resolution,duration:spec.seconds+'s',aspect_ratio:spec.aspect}})})
        if (!res.ok) throw new StageError('CLIP_PROVIDER','영상 생성 요청 실패 (HTTP '+res.status+').')
        await recordSpend(blobs,{ws:job.workspaceId,approval})
        const data = await res.json()
        if (typeof data.id==='string' && data.id) await blobs.putJson(prefix+'.operation',data.id)
        return save(data)
      },recover)
      if (result.kind==='WAIT_APPROVAL') throw new StageError('CLIP_APPROVAL','승인이 필요합니다.')
      await readClip(blobs,result.artifact.outputRef)
      return {outputRef:result.artifact.outputRef,outputHash:result.artifact.outputHash,costUsd:quote.usd,provider:'google',model}
    }}
}
