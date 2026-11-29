import assert from 'node:assert/strict'
import test from 'node:test'
import {createMemoryBlobStore} from '../lib/jobs/blobs.js'
import {clipExecutor,clipHttp,clipTerms} from '../lib/jobs/sceneClip.js'
import {firstStage,nextStage} from '../lib/jobs/pipeline.js'

const ws='w', masterRef='cardnews/w/images/'+'a'.repeat(64)+'.png'
const input={taskType:'job_scene_clip',projectId:'ep1',sceneId:'1',runId:'run1',board:'board1',masterRef,direction:'카메라가 가까워진다',seconds:5,resolution:'720p',aspect:'9:16'}
const fakeMp4=Buffer.from('0000ftypisom00000000')
async function setup() {
  const blobs=createMemoryBlobStore()
  let job:any
  const store:any={getJobByIdempotencyKey:async()=>job,createJob:async(arg:any)=>({job:job={...arg,id:'job1',status:'QUEUED',stage:'ASSET'}})}
  await blobs.putBytes(masterRef,Buffer.from('image'),'image/png')
  let approval:any
  await assert.rejects(clipHttp(store,blobs,ws,input),(e:any)=>{approval=e.extra;return e.code==='COST_APPROVAL_REQUIRED'})
  assert.equal(job,undefined)
  await clipHttp(store,blobs,ws,{...input,costApproved:true,approvedUsd:approval.estimate.usd,approvalId:approval.approval.approvalId})
  return {blobs,job,store}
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
    return Response.json({id:'op1',steps:[{type:'model_output',content:[{type:'video',mime_type:'video/mp4',data:fakeMp4.toString('base64')}]}]})
  },'mock')
  const ctx:any={job,blobs,signal:new AbortController().signal}
  const a=await exec.run(ctx), b=await exec.run(ctx)
  assert.equal(a.outputHash,b.outputHash)
  assert.deepEqual(await blobs.getBytes(a.outputRef!),fakeMp4)
  assert.equal((await clipHttp(store,blobs,ws,input)).recovered,true)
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
