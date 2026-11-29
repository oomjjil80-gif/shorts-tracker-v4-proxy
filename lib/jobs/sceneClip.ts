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
const id = (x: unknown) => typeof x === 'string' && /^[\w-]{1,100}$/.test(x)
function requireValue(ok: unknown): asserts ok {
  if (!ok) throw new JobError('BAD_REQUEST', '영상 장면 또는 승인 입력을 확인하세요.')
}
export function clipTerms(ws: string, body: any) {
  const { projectId, sceneId, runId, masterRef, direction, seconds, resolution, aspect, board } = body
  requireValue(id(projectId) && id(sceneId) && id(runId) && id(board))
  requireValue(typeof masterRef === 'string' && masterRef.startsWith('cardnews/'+ws+'/images/') && /^[a-f0-9]{64}\.(png|jpg|webp)$/.test(masterRef.slice(('cardnews/'+ws+'/images/').length)))
  requireValue(typeof direction === 'string' && direction.trim() && direction.length <= 2400)
  requireValue(Number.isInteger(seconds) && seconds >= 3 && seconds <= 15 && Object.hasOwn(rates,resolution) && ['9:16','16:9'].includes(aspect))
  const videoUsd = rates[resolution as keyof typeof rates] * seconds * 12 / 1e6
  const quote = { task: clipProfile, calls: 1, usd: Math.ceil((videoUsd + 0.03)*100)/100, note: model+' · '+resolution+' · '+seconds+'초 · 1개 (입력 비용 여유분 포함)' }
  return { spec: {projectId, sceneId, runId, board, masterRef, direction, seconds, resolution, aspect, model}, quote }
}
type Plan = {spec: ReturnType<typeof clipTerms>['spec']; approval: Approval}
export async function clipHttp(store: JobStore, blobs: JobBlobStore, ws: string, input: any) {
  requireValue(id(input.projectId) && id(input.sceneId) && id(input.runId))
  const key = 'clip:'+input.projectId+':'+input.sceneId+':'+input.runId
  const job = await store.getJobByIdempotencyKey(ws,key)
  if (job) {
    requireValue(job.profile === clipProfile)
    let url: string | undefined
    if (job.status === 'COMPLETE') {
      const run = await store.getLatestSucceeded(job.id,'ASSET')
      if (run?.outputRef) url = (await blobs.presign?.(run.outputRef))?.url
      if (!url) throw new JobError('NOT_FOUND','영상 결과를 열 수 없습니다.')
    }
    return { recovered: true, status: job.status, jobId: job.id, url }
  }
  if (input.taskType === 'job_scene_clip_status') return {status:'NOT_STARTED'}
  const {spec,quote} = clipTerms(ws,input)
  const approval = await requireApproval(blobs,{ws,input,quote})
  const plan = await putAddressed(blobs,'scene-clips/'+ws+'/plans',{spec,approval})
  const queued = await store.createJob({workspaceId:ws,profile:clipProfile,sourceAssetId:spec.masterRef,idempotencyKey:key,planRef:plan.path,budgetUsd:quote.usd,requestFingerprint:JSON.stringify(spec)})
  return {status:queued.job.status,jobId:queued.job.id}
}
export { ApprovalError }

export function clipExecutor(request: typeof fetch = fetch, key = process.env.GEMINI_API_KEY): StageExecutor {
  return {stage:'ASSET', estimateUsd:job=>job.budgetUsd,inputHash:job=>job.requestHash,
    async run({job,blobs,signal}) {
      const plan = job.planRef && await blobs.getJson<Plan>(job.planRef)
      if (!plan || !key || plan.approval.ws !== job.workspaceId || plan.approval.task !== clipProfile) throw new StageError('CLIP_UNAVAILABLE','영상 생성 설정 또는 승인을 확인하세요.')
      const {spec,approval} = plan
      const {quote} = clipTerms(job.workspaceId,spec)
      if (quote.usd > approval.usd || spec.model !== model) throw new StageError('CLIP_BUDGET','승인된 영상 조건이 변경되었습니다.')
      const prefix = 'scene-clips/'+job.workspaceId+'/'+job.id
      const headers = {'x-goog-api-key':key,'Content-Type':'application/json'}
      const save = async (response: any) => {
        const video = response.steps?.filter((s:any)=>s.type==='model_output').flatMap((s:any)=>s.content??[]).find((c:any)=>c.type==='video' && c.mime_type==='video/mp4')
        if (!video?.data) throw new StageError('CLIP_PENDING','확정된 MP4가 없습니다.',true)
        const bytes = Buffer.from(video.data,'base64')
        if (bytes.length<16 || bytes.toString('ascii',4,8)!=='ftyp') throw new StageError('CLIP_INVALID','MP4 응답이 불완전합니다.')
        const stored = await blobs.putBytes(prefix+'.mp4',bytes,'video/mp4')
        return {outputRef:stored.path,outputHash:stored.sha256}
      }
      const recover = async () => {
        const bytes = await blobs.getBytes(prefix+'.mp4')
        if (bytes) return {outputRef:prefix+'.mp4',outputHash:createHash('sha256').update(bytes).digest('hex')}
        const op = await blobs.getJson<string>(prefix+'.operation')
        if (!op) return null
        const res = await request(base+'/'+encodeURIComponent(op),{headers,signal})
        if (!res.ok) throw new StageError('CLIP_LOOKUP','기존 영상 작업을 조회하지 못했습니다.',true)
        return save(await res.json())
      }
      const result = await executeApprovedScene(blobs,{workspaceId:job.workspaceId,planId:spec.projectId,sceneId:spec.sceneId,sceneInput:spec,approved:true},async()=>{
        const image = await blobs.getBytes(spec.masterRef)
        if (!image) throw new StageError('CLIP_MASTER','승인된 MASTER 이미지를 읽지 못했습니다.')
        signal.throwIfAborted()
        const mime = spec.masterRef.endsWith('.jpg')?'image/jpeg':spec.masterRef.endsWith('.png')?'image/png':'image/webp'
        await recordSpend(blobs,{ws:job.workspaceId,approval})
        const res = await request(base,{method:'POST',headers,signal,body:JSON.stringify({model,input:[
          {type:'image',mime_type:mime,data:image.toString('base64')},{type:'text',text:'Keep character identity, costume and illustration style of the supplied MASTER. '+spec.direction}
        ],generation_config:{video_config:{task:'image_to_video'}},response_format:{type:'video',resolution:spec.resolution,duration:spec.seconds+'s',aspect_ratio:spec.aspect}})})
        if (!res.ok) throw new StageError('CLIP_PROVIDER','영상 생성 요청 실패 (HTTP '+res.status+').')
        const data = await res.json()
        if (typeof data.id==='string' && data.id) await blobs.putJson(prefix+'.operation',data.id)
        return save(data)
      },recover)
      if (result.kind==='WAIT_APPROVAL') throw new StageError('CLIP_APPROVAL','승인이 필요합니다.')
      return {outputRef:result.artifact.outputRef,outputHash:result.artifact.outputHash,costUsd:quote.usd,provider:'google',model}
    }}
}
