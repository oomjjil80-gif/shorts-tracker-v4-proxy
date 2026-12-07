import test from 'node:test'
import assert from 'node:assert/strict'
import { createMemoryBlobStore, putAddressed, sha256 } from '../lib/jobs/blobs.js'
import { GENERAL_SHORTS_DEFAULT_VOICE_PROFILE } from '../lib/generative/voiceProfile.js'
import { runOk } from '../lib/media/ffmpeg.js'
import { buildFilterGraph } from '../lib/media/render.js'
import { resolveSourceShortsNarration } from '../worker/stages/sourceNarration.js'

async function mp3(seconds=1.2){
  return (await runOk(['-f','lavfi','-i',`sine=f=440:d=${seconds}`,'-c:a','libmp3lame','-f','mp3','-'])).stdout
}

function job(planRef:string){
  return {id:'j',profile:'source_shorts',planRef,planRev:1,sourceAssetId:'src_test_narration_0001'} as any
}

test('General Shorts narration is optional and makes no provider call when voiceover is absent',async()=>{
  const blobs:any=createMemoryBlobStore()
  const stored=await putAddressed(blobs,'plans',{schema:'job-plan/1',profile:'source_shorts',sourceAssetId:'src_test_narration_0001',variantPlan:{beats:[{trimStart:10,trimEnd:14}]}})
  let calls=0
  const r=await resolveSourceShortsNarration({job:job(stored.path),blobs,apiKey:'k',tts:(async()=>{calls++;throw new Error('must not call')}) as any})
  assert.equal(r,null)
  assert.equal(calls,0)
})

test('General Shorts narration generates once, caches bytes, and reuses the same audio on retry',async()=>{
  const blobs:any=createMemoryBlobStore()
  const stored=await putAddressed(blobs,'plans',{schema:'job-plan/1',profile:'source_shorts',sourceAssetId:'src_test_narration_0001',variantPlan:{
    beats:[{trimStart:10,trimEnd:14},{trimStart:20,trimEnd:24}],
    audioMode:'dub',
    voiceover:{mode:'timed',lines:[{start:10,end:14,text:'둘은 헤어진 친남매였습니다.'},{start:20,end:24,text:'다시 만난 순간 서로를 바로 알아봤습니다.'}],sourceVolume:0.2,voiceVolume:1.1}
  }})
  const audio=await mp3(1.4)
  let calls=0
  const tts=(async()=>{calls++;return {bytes:audio,contentType:'audio/mpeg',provider:'test',model:'test-tts'}}) as any
  const a=await resolveSourceShortsNarration({job:job(stored.path),blobs,apiKey:'k',tts})
  const b=await resolveSourceShortsNarration({job:job(stored.path),blobs,apiKey:'k',tts})
  assert.ok(a&&b)
  assert.equal(calls,2)
  assert.equal(a.ref,b.ref)
  assert.equal(a.sha256,b.sha256)
  assert.equal(a.generated,true)
  assert.equal(b.generated,false)
  assert.equal(a.sourceVolume,0.2)
  assert.equal(a.voiceVolume,1.1)
  assert.ok(a.durationSec>1)
})

test('General Shorts narration refuses speech longer than the selected edit before video rendering',async()=>{
  const blobs:any=createMemoryBlobStore()
  const stored=await putAddressed(blobs,'plans',{schema:'job-plan/1',profile:'source_shorts',sourceAssetId:'src_test_narration_0001',variantPlan:{
    beats:[{trimStart:10,trimEnd:11}],
    audioMode:'dub',
    voiceover:{mode:'timed',lines:[{start:10,end:11,text:'짧은 편집보다 긴 더빙'}],sourceVolume:0,voiceVolume:1}
  }})
  const audio=await mp3(2.2)
  await assert.rejects(
    ()=>resolveSourceShortsNarration({job:job(stored.path),blobs,apiKey:'k',tts:async()=>({bytes:audio,contentType:'audio/mpeg',provider:'test',model:'test-tts'}) as any}),
    (e:any)=>e?.code==='NARRATION_TOO_LONG'
  )
})

test('renderer mixes optional narration while preserving source ambience at reduced volume',()=>{
  const graph=buildFilterGraph(
    [{start:0,duration:4,trimStart:10,trimEnd:14,volume:1,mute:false}],
    {sourceHasAudio:true,assPath:'/tmp/x.ass',fontsDir:'/tmp/fonts',hasOverlays:false,voiceoverInputIndex:1,sourceMixVolume:0.24,voiceMixVolume:1}
  )
  assert.match(graph,/\[asrc\]volume=0\.24\[aduck\]/)
  assert.match(graph,/\[1:a\].*volume=1.*\[avo\]/)
  assert.match(graph,/amix=inputs=2:duration=first:dropout_transition=0:normalize=0\[aout\]/)
})

test('06: a dub track is reused only for the same lines, voice profile and final edit length',async()=>{
  const blobs:any=createMemoryBlobStore()
  const lines=[{start:10,end:14,text:'둘은 헤어진 친남매였습니다.'},{start:20,end:24,text:'다시 만난 순간 서로를 바로 알아봤습니다.'}]
  const plan=async(lastEnd:number,text=lines)=>putAddressed(blobs,'plans',{schema:'job-plan/1',profile:'source_shorts',sourceAssetId:'src_test_narration_0001',variantPlan:{
    beats:[{trimStart:10,trimEnd:14},{trimStart:20,trimEnd:lastEnd}],audioMode:'dub',voiceover:{mode:'timed',lines:text,sourceVolume:0.2,voiceVolume:1.1}}})
  const audio=await mp3(1.4)
  let calls=0
  const tts=(async()=>{calls++;return {bytes:audio,contentType:'audio/mpeg',provider:'test',model:'test-tts'}}) as any
  const base=await resolveSourceShortsNarration({job:job((await plan(24)).path),blobs,apiKey:'k',tts})
  assert.equal(calls,2)
  // same lines, only the last CUT is longer -> a different final length -> must not reuse the shorter track
  const longer=await resolveSourceShortsNarration({job:job((await plan(26)).path),blobs,apiKey:'k',tts})
  assert.equal(calls,4)
  assert.equal(longer?.generated,true)
  assert.notEqual(longer?.sha256,base?.sha256)
  assert.ok(Math.abs((longer?.durationSec||0)-(base?.durationSec||0)-2)<0.1)
  // identical variant again -> reuse, no provider call
  const again=await resolveSourceShortsNarration({job:job((await plan(26)).path),blobs,apiKey:'k',tts})
  assert.equal(calls,4)
  assert.equal(again?.generated,false)
  assert.equal(again?.sha256,longer?.sha256)
  // changed wording -> new track
  await resolveSourceShortsNarration({job:job((await plan(24,[lines[0],{...lines[1],text:'다른 문장입니다.'}])).path),blobs,apiKey:'k',tts})
  assert.equal(calls,6)
})

test('06: a track stored under the earlier cache key is reused when its length still matches',async()=>{
  const lines=[{start:10,end:14,text:'둘은 헤어진 친남매였습니다.'},{start:20,end:24,text:'다시 만난 순간 서로를 바로 알아봤습니다.'}]
  const seed:any=createMemoryBlobStore()
  const mk=async(store:any)=>putAddressed(store,'plans',{schema:'job-plan/1',profile:'source_shorts',sourceAssetId:'src_test_narration_0001',variantPlan:{
    beats:[{trimStart:10,trimEnd:14},{trimStart:20,trimEnd:24}],audioMode:'dub',voiceover:{mode:'timed',lines,sourceVolume:0.2,voiceVolume:1.1}}})
  const audio=await mp3(1.4)
  const made=await resolveSourceShortsNarration({job:job((await mk(seed)).path),blobs:seed,apiKey:'k',tts:(async()=>({bytes:audio,contentType:'audio/mpeg',provider:'test',model:'t'})) as any})
  assert.ok(made)
  const bytes=await seed.getBytes(made.ref)
  // fresh store that only holds the earlier-format entry
  const old:any=createMemoryBlobStore()
  const stored=await mk(old)
  const linesKey=JSON.stringify([[0,lines[0].text],[4,lines[1].text]])
  const legacy=sha256(`source-shorts-tts-timed-v1|${GENERAL_SHORTS_DEFAULT_VOICE_PROFILE.id}|${linesKey}`)
  await old.putBytes(made.ref,bytes,'audio/wav')
  await old.putJson(`source-shorts-cache/tts-timed/${legacy}.json`,{ref:made.ref,sha256:made.sha256,contentType:'audio/wav',voiceProfileId:made.voiceProfileId,lines:[]})
  let calls=0
  const r=await resolveSourceShortsNarration({job:job(stored.path),blobs:old,apiKey:'k',tts:(async()=>{calls++;throw new Error('must reuse')}) as any})
  assert.equal(calls,0)
  assert.equal(r?.generated,false)
  assert.equal(r?.sha256,made.sha256)
})
