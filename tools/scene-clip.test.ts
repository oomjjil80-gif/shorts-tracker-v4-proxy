import assert from 'node:assert/strict'
import test from 'node:test'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {createMemoryBlobStore} from '../lib/jobs/blobs.js'
import {clipExecutor,clipHttp,clipTerms,currentClipTerms} from '../lib/jobs/sceneClip.js'
import {createJobStore} from '../lib/jobs/store.js'
import {runOnce} from '../worker/runJob.js'
import {createTestDb} from './testDb.js'
import {firstStage,nextStage} from '../lib/jobs/pipeline.js'

const ws='w', masterRef='cardnews/w/images/'+createHash('sha256').update('image').digest('hex')+'.png'
const input={taskType:'job_scene_clip',projectId:'ep1',sceneId:'1',runId:'run1',board:'board1',master:'asset',approvedAt:1,revision:'95637c83',cloudRevision:'saved',masterRef,direction:'카메라가 가까워진다',seconds:5,resolution:'720p',aspect:'9:16'}
const fakeMp4=execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','color=s=32x32:d=0.2','-c:v','mpeg4','-f','mp4','-movflags','frag_keyframe+empty_moov','pipe:1'])
process.env.GEMINI_API_KEY='mock'
const verified=createHash('sha256').update('gemini-omni-1.2-flash:mock').digest('hex')
process.env.GEMINI_VIDEO_VERIFIED_FINGERPRINT=verified

async function fixture(lockedAt: number | null = 1) {
  const blobs=createMemoryBlobStore()
  const slot='u'+'1'.repeat(32)
  const ep={id:'ep1',simpleProductionV2:{lockedAt,parents:[{index:1,imageAssetId:'asset',direction:input.direction}],
    masterStoryboardAssetId:'board1',storyboard:{assetId:'board1',approvedAt:1,source:'upload',layout:{v:2,cols:3,rows:4,panels:Array(12).fill([0,0,1,1])}}}}
  const header=Buffer.from(JSON.stringify({episodes:[ep],assets:[{id:'asset',episodeId:'ep1',offset:0,length:5}]}))
  const prefix=Buffer.from('SPB1    ');prefix.writeUInt32LE(header.length,4)
  const bytes=Buffer.concat([prefix,header,Buffer.from('image')])
  await blobs.putJson('tracker-sync/w/episodes/ep1.json',{episodeId:'ep1',revision:'saved',activeSlot:slot,byteLength:bytes.length})
  await blobs.putBytes('tracker-sync/w/episodes/ep1/'+slot+'/chunk-0.bin',bytes,'application/octet-stream')
  let job:any
  const store:any={getJobByIdempotencyKey:async()=>job,createJob:async(arg:any)=>({job:job={...arg,id:'job1',status:'QUEUED',stage:'ASSET'}})}
  await blobs.putBytes(masterRef,Buffer.from('image'),'image/png')
  return {blobs,store}
}

async function setup() {
  const {blobs,store}=await fixture()
  let approval:any
  await assert.rejects(clipHttp(store,blobs,ws,input),(e:any)=>{approval=e.extra;return e.code==='COST_APPROVAL_REQUIRED'})
  assert.equal(await store.getJobByIdempotencyKey(),undefined)
  await clipHttp(store,blobs,ws,{...input,costApproved:true,approvedUsd:approval.estimate.usd,approvalId:approval.approval.approvalId})
  const queued=await store.getJobByIdempotencyKey()
  assert.ok(queued)
  return {blobs,job:queued,store}
}
test('selected scene quote, workspace scope and single-stage job',()=>{
  assert.equal(clipTerms(ws,input).quote.calls,1)
  assert.throws(()=>clipTerms('other',input))
  assert.throws(()=>clipTerms(ws,{...input,seconds:16}))
  assert.equal(firstStage('tracker_scene_clip',true),'ASSET')
  assert.equal(nextStage('tracker_scene_clip','ASSET'),null)
})
test('explicit approval, one paid submission and immutable R2 recovery',async()=>{
  const {blobs,job,store}=await setup()
  let calls=0
  const exec=clipExecutor(async(_,opts)=>{
    calls++
    const body=JSON.parse(String(opts?.body))
    assert.deepEqual(body.response_format,{type:'video',resolution:'720p',duration:'5s',aspect_ratio:'9:16'})
    assert.equal(body.input[0].data,Buffer.from('image').toString('base64'))
    const prompt = body.input[1].text
    assert.match(prompt,/first frame.*same continuous shot for the full clip/)
    assert.match(prompt,/original character identity.*background and setting.*illustration style throughout/)
    assert.match(prompt,/Do not cut, transition, switch to a different scene/)
    assert.ok(prompt.endsWith(input.direction))
    return Response.json({id:'op1',steps:[{type:'model_output',content:[{type:'video',mime_type:'video/mp4',data:fakeMp4.toString('base64')}]}]})
  },'mock')
  const ctx:any={job,blobs,signal:new AbortController().signal}
  const a=await exec.run(ctx), b=await exec.run(ctx)
  assert.equal(a.outputHash,b.outputHash)
  assert.deepEqual(await blobs.getBytes(a.outputRef!),fakeMp4)
  const recovered=await clipHttp(store,blobs,ws,input)
  assert.ok('recovered' in recovered && recovered.recovered)
  assert.equal(calls,1)
})
test('lost submit response never submits again',async()=>{
  const {blobs,job}=await setup();let calls=0
  const exec=clipExecutor(async()=>{calls++;throw new Error('connection lost')},'mock')
  const ctx:any={job,blobs,signal:new AbortController().signal}
  await assert.rejects(exec.run(ctx))
  await assert.rejects(exec.run(ctx),/uncertain|unknown/)
  assert.equal(calls,1)
})

test('unknown key, mismatched saved inputs and changed revision stop before spending',async()=>{
  const {blobs,store,job}=await setup()
  const fresh={...store,getJobByIdempotencyKey:async()=>null}
  for (const patch of [{master:'other'},{direction:'other'},{revision:'other'},{approvedAt:2},
    {masterRef:masterRef.replace(/[a-f0-9]{64}/,'b'.repeat(64))}]) {
    await assert.rejects(clipHttp(fresh,blobs,ws,{...input,...patch}),/MASTER/)
  }
  delete process.env.GEMINI_VIDEO_VERIFIED_FINGERPRINT
  const exec=clipExecutor(async()=>assert.fail('provider invoked'),'mock')
  const ctx:any={job,blobs,signal:new AbortController().signal}
  try {
    await assert.rejects(clipHttp(fresh,blobs,ws,input),/권한/)
    await assert.rejects(exec.run(ctx),/권한/)
  } finally {process.env.GEMINI_VIDEO_VERIFIED_FINGERPRINT=verified}
  assert.equal([...blobs.files.keys()].some(k=>k.startsWith('ai-spend/')),false)
})
test('invalid provider MP4 and corrupt R2 never become completed clips',async()=>{
  const {blobs,job,store}=await setup()
  const bad=Buffer.from('0000ftypisom0000')
  const ctx:any={blobs,job,signal:new AbortController().signal}
  let calls=0
  const exec=clipExecutor(async()=>{calls++;return Response.json({steps:[{type:'model_output',content:[{type:'video',mime_type:'video/mp4',data:bad.toString('base64')}]}]})},'mock')
  await assert.rejects(exec.run(ctx),/MP4/)
  const outputRef='scene-clips/w/job1.mp4'
  assert.equal(await blobs.getBytes(outputRef),null)
  await blobs.putBytes(outputRef,bad,'video/mp4')
  await assert.rejects(exec.run(ctx),/MP4/)
  job.status='COMPLETE';store.getLatestSucceeded=async()=>({outputRef})
  await assert.rejects(clipHttp(store,blobs,ws,input),/MP4/)
  assert.equal(calls,1)
})

test('free status estimates 720p/5s during DB quota exhaustion without approval or work creation', async()=>{
  const blobs=createMemoryBlobStore()
  const request={...input,taskType:'job_scene_clip_status'}
  const unavailable:any={getJobByIdempotencyKey:async()=>{throw Object.assign(new Error('quota'),{code:'53000'})},
    createJob:async()=>assert.fail('must not create a job')}
  delete process.env.GEMINI_VIDEO_VERIFIED_FINGERPRINT
  try {
    const result=await clipHttp(unavailable,blobs,ws,request)
    assert.equal(result.status,'UNAVAILABLE')
    assert.equal(result.permissionVerified,false)
    assert.equal(result.estimate?.usd,0.38)
    assert.match(result.message || '',/사용 한도.*권한/)
    const healthy={...unavailable,getJobByIdempotencyKey:async()=>null}
    const blocked=await clipHttp(healthy,blobs,ws,request)
    assert.equal(blocked.status,'UNAVAILABLE')
    assert.match(blocked.message || '',/권한/)
    await assert.rejects(clipHttp(unavailable,blobs,ws,{...input,costApproved:true}),{code:'53000'})
    assert.equal(blobs.files.size,0)
  } finally {process.env.GEMINI_VIDEO_VERIFIED_FINGERPRINT=verified}
})

test('scene clip commits before waking, returns before the Worker runs, and deduplicates a lost response', async()=>{
  const {blobs}=await fixture()
  const db=await createTestDb()
  const store=createJobStore(db)
  const status={...input,taskType:'job_scene_clip_status'}
  const originalFetch=globalThis.fetch
  let wakes=0, calls=0
  let releaseWake!:()=>void
  const wakePending=new Promise<void>(resolve=>{releaseWake=resolve})
  const notifyWorker=async()=>{wakes++;await wakePending}
  globalThis.fetch=async(_url,opts)=>{
    assert.equal(opts?.method,'POST')
    calls++
    return Response.json({id:'op-new',steps:[{type:'model_output',content:[{type:'video',mime_type:'video/mp4',data:fakeMp4.toString('base64')}]}]})
  }
  try {
    let terms:any
    await assert.rejects(clipHttp(store,blobs,ws,input,notifyWorker),(e:any)=>{terms=e.extra;return e.code==='COST_APPROVAL_REQUIRED'})
    assert.equal((await clipHttp(store,blobs,ws,status,notifyWorker)).status,'NOT_STARTED')
    assert.equal(wakes,0)

    const approve={...input,costApproved:true,approvedUsd:terms.estimate.usd,approvalId:terms.approval.approvalId}
    const queued=await clipHttp(store,blobs,ws,approve,notifyWorker)
    assert.equal(queued.status,'QUEUED')
    assert.ok('jobId' in queued)
    assert.equal(wakes,1)
    assert.equal(calls,0)
    assert.equal((await clipHttp(store,blobs,ws,status,notifyWorker) as any).jobId,queued.jobId)
    assert.equal((await clipHttp(store,blobs,ws,approve,notifyWorker) as any).jobId,queued.jobId)
    assert.equal(wakes,1)

    const placeholder=clipExecutor(async()=>assert.fail('wrong executor'),'mock')
    const work={store,blobs,executors:[placeholder],
      resolveSourceAsset:async()=>assert.fail('scene clip should read the approved MASTER')}
    const attempts=await Promise.all(['a','b'].map(workerId=>runOnce({...work,workerId})))
    assert.equal(attempts.filter(out=>out.ran && out.outcome==='completed').length,1)
    assert.equal(calls,1)
    blobs.presign=async()=>({url:'https://example.invalid/clip.mp4',validUntil:Date.now()+1000})
    const done=await clipHttp(store,blobs,ws,status,notifyWorker)
    assert.equal(done.status,'COMPLETE')
    assert.equal((done as any).url,'https://example.invalid/clip.mp4')
    assert.equal(wakes,1)
  } finally {
    releaseWake()
    globalThis.fetch=originalFetch
    await db.close?.()
  }
})

test('an earlier approved job can recover R2 but never submit a new Gemini request',async()=>{
  const {blobs,job}=await setup()
  const plan=await blobs.getJson<any>(job.planRef)
  delete plan.submissionVersion
  await blobs.putJson(job.planRef,plan,{overwrite:true})
  const exec=clipExecutor(async()=>assert.fail('legacy approval must not call Gemini'),'mock')
  const ctx:any={job,blobs,signal:new AbortController().signal}
  await assert.rejects(exec.run(ctx),{code:'CLIP_LEGACY_APPROVAL'})
  const key='scene-clips/w/job1.mp4'
  await blobs.putBytes(key,fakeMp4,'video/mp4')
  assert.equal((await exec.run(ctx)).outputRef,key)
})

test('the quote waits for a confirmed locked cloud snapshot without relaxing MASTER or direction checks', async()=>{
  const old=await fixture(null)
  for(const request of [input,{...input,cloudRevision:null},{...input,cloudRevision:'old'}]) {
    await assert.rejects(clipHttp(old.store,old.blobs,ws,request),{code:'CLIP_CLOUD_SNAPSHOT_REQUIRED'})
  }
  assert.equal(await old.store.getJobByIdempotencyKey(),undefined)
  assert.equal([...old.blobs.files.keys()].some(key=>key.startsWith('paid-approvals/')),false)

  const {blobs,store}=await fixture()
  await assert.rejects(clipHttp(store,blobs,ws,input),{code:'COST_APPROVAL_REQUIRED'})
  for(const request of [{...input,master:'other'},{...input,direction:'other'}]) {
    await assert.rejects(clipHttp(store,blobs,ws,request),{code:'BAD_REQUEST'})
  }
  assert.equal(await store.getJobByIdempotencyKey(),undefined)
})

test('12: the approval is bound to the server model, adapter and price version, not just the amount',async()=>{
  const terms=currentClipTerms()
  assert.match(terms.priceVersion,/^clip-rates\/[0-9a-f]{12}$/)
  const {blobs,store}=await fixture()
  let approval:any
  await assert.rejects(clipHttp(store,blobs,ws,input,undefined,terms),(e:any)=>{approval=e.extra;return e.code==='COST_APPROVAL_REQUIRED'})
  assert.deepEqual(approval.estimate.terms,terms,'the quote shows the version the user is approving')
  const approved={...input,costApproved:true,approvedUsd:approval.estimate.usd,approvalId:approval.approval.approvalId}
  // same amount, different model / adapter / price table => a different offer: re-approval, no Job
  for(const other of [{...terms,modelId:'other-model'},{...terms,adapterVersion:'adapter/2'},{...terms,priceVersion:'clip-rates/000000000000'}])
    await assert.rejects(clipHttp(store,blobs,ws,approved,undefined,other),{code:'APPROVAL_MISMATCH'})
  assert.equal(await store.getJobByIdempotencyKey(),undefined,'no Job without a matching approval')
  await clipHttp(store,blobs,ws,approved,undefined,terms)
  const job=await store.getJobByIdempotencyKey()
  assert.deepEqual((await blobs.getJson<any>(job.planRef)).terms,terms,'the plan keeps the approved version')
})
test('12: the worker never submits under a version other than the approved one, but still recovers stored output',async()=>{
  const {blobs,job}=await setup()
  const ctx:any={job,blobs,signal:new AbortController().signal}
  const swapped=clipExecutor(async()=>assert.fail('a changed model/price version must not call the provider'),'mock',()=>({...currentClipTerms(),priceVersion:'clip-rates/changed00000'}))
  await assert.rejects(swapped.run(ctx),{code:'CLIP_TERMS'})
  const key='scene-clips/w/job1.mp4'
  await blobs.putBytes(key,fakeMp4,'video/mp4')
  assert.equal((await swapped.run(ctx)).outputRef,key,'a stored result is still readable')
})
test('12: an older approval whose model is no longer current is look-up only: stored output and operation stay readable, no new submission',async()=>{
  const {blobs,job}=await setup()
  const plan=await blobs.getJson<any>(job.planRef)
  await blobs.putJson(job.planRef,{...plan,terms:undefined,spec:{...plan.spec,model:'retired-video-model'}},{overwrite:true})
  const ctx:any={job,blobs,signal:new AbortController().signal}
  const none=clipExecutor(async()=>assert.fail('no provider call for a retired-model approval'),'mock')
  await assert.rejects(none.run(ctx),{code:'CLIP_BUDGET'})
})
test('12: an older approval whose model is no longer current can still look up an existing operation and stored result',async()=>{
  const {blobs,job}=await setup()
  const plan=await blobs.getJson<any>(job.planRef)
  await blobs.putJson(job.planRef,{...plan,terms:undefined,spec:{...plan.spec,model:'retired-video-model'}},{overwrite:true})
  const ctx:any={job,blobs,signal:new AbortController().signal}
  // an operation that was already submitted can still be looked up (GET only, never a new POST)
  await blobs.putJson('scene-clips/w/job1.operation','op-old')
  const seen:string[]=[]
  const lookup=clipExecutor(async(url,opts)=>{seen.push((opts?.method||'GET')+' '+String(url));return Response.json({steps:[{type:'model_output',content:[{type:'video',mime_type:'video/mp4',data:fakeMp4.toString('base64')}]}]})},'mock')
  const done=await lookup.run(ctx)
  assert.deepEqual(seen,['GET https://generativelanguage.googleapis.com/v1beta/interactions/op-old'])
  assert.ok(done.outputRef)
  // a stored result is returned with zero calls
  const stored=clipExecutor(async()=>assert.fail('stored output needs no call'),'mock')
  assert.equal((await stored.run(ctx)).outputRef,done.outputRef)
})
