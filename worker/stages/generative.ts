import { isWisdomShorts } from '../../lib/jobs/profiles.js'
import { sha256, putAddressed } from '../../lib/jobs/blobs.js'
import { WISDOM_PROFILE } from '../../lib/generative/contracts.js'
import { fixedWisdomScript, deterministicWisdomDraft, validateWisdomScript, anchorNamedThinkerVisual, wisdomCaptionEvents, thinkerDisplayName } from '../../lib/generative/wisdom.js'
import { StageError, type StageExecutor } from '../types.js'
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runOk, probe } from '../../lib/media/ffmpeg.js'
import { geminiWisdomImage, geminiShortsImageWithReference, openAiTts } from '../../lib/generative/providers.js'
import { openAiWisdomPlan, applyVisualBible, styledVisualBible } from '../../lib/generative/planner.js'
import { briefVoice, creativeGolden, creativeStyleOverride } from '../../lib/generative/creativeProfile.js'
import { goldenImage, goldenLockFor, readGoldenLock, type GoldenIdentity } from '../../lib/generative/goldenStyle.js'
import { ttsCacheIdentity } from '../../lib/generative/voiceProfile.js'
import { evaluateWisdomSemanticQc } from '../../lib/generative/semanticQc.js'
import { SHORTS_SCREEN_DNA, screenDnaSegmentArgv, screenDnaSegmentFilter, type AssetGeometryReceipt } from '../../lib/media/screenDna.js'
import { assetSlot, anchorAssetScript, isDerivedWisdomBrief, readCachedAsset, recoveryPath, runAssetOnce, wisdomImageCacheKey, type AssetRecoveryApproval } from '../../lib/jobs/assetRecovery.js'
import { cacheEntryIsCanonical } from '../../lib/generative/cache.js'
import { profileFeatures, needFeatures, type FeatureResolver } from '../modules/features.js'
import { yadamImageRequest, YADAM_STYLE_VERSION } from '../../lib/generative/yadamStyle.js'
import { geminiImage } from '../../lib/generative/geminiImage.js'


export function wisdomHeadline(title:string,topic=''){
 const thinker=thinkerDisplayName(topic)
 let source=String(title||'').trim()
 if(thinker&&!source.includes(thinker)) source=`${thinker}가 말한 ${source}`
 const t=source.replace(/\s+/g,' ')
 if(!t)return ''
 const split=Math.max(1,Math.min(t.length-1,Math.round(t.length/2)))
 let i=split
 while(i<t.length-1&&t[i]!==' ')i++
 if(i>=t.length-1){i=split;while(i>1&&t[i]!==' ')i--}
 if(i<=1)return t
 return t.slice(0,i).trim()+'\\N'+t.slice(i).trim()
}

// CAPTION feature: the plan's caption events are made only when the profile selects CAPTION (otherwise events=[]).
export function createGenerativePlanExecutor(deps:{apiKey?:string;plan?:typeof openAiWisdomPlan;features?:FeatureResolver;captions?:typeof wisdomCaptionEvents}={}):StageExecutor {
 const apiKey=deps.apiKey??process.env.OPENAI_API_KEY??'', aiPlan=deps.plan??openAiWisdomPlan, captions=deps.captions??wisdomCaptionEvents
 return {
 stage:'PLAN', estimateUsd:()=>0.05,
 inputHash:(job)=>sha256(`gen-plan|${job.profile}|${job.planRef}|wisdom/1`),
 async run({job,blobs,previous}){
  if(!isWisdomShorts(job.profile)) throw new StageError('PROFILE_UNSUPPORTED','generative PLAN only handles wisdom/yasa shorts')
  if(!job.planRef) throw new StageError('BRIEF_MISSING','wisdom requires a generative brief')
  let briefRef=job.planRef
  let brief:any=await blobs.getJson(briefRef)
  if(!brief||brief.schema!=='generative-brief/1'||brief.profile!==job.profile){
   const priorPlan=await previous('PLAN')
   const preserved=String((priorPlan?.result as any)?.briefRef||'')
   if(preserved){
    const recovered:any=await blobs.getJson(preserved)
    if(recovered?.schema==='generative-brief/1'&&recovered?.profile===job.profile){briefRef=preserved;brief=recovered}
   }
  }
  if(!brief||brief.schema!=='generative-brief/1'||brief.profile!==job.profile)throw new StageError('BRIEF_INVALID','invalid wisdom brief')
  // the picture style resolved at job_create: AUTO keeps the planner's own Wisdom style (the prompts as before)
  const styleOverride=creativeStyleOverride(brief.creative)
  let script:any, visualBible:any=null, provider='deterministic', fallbackReason:string|undefined
  // a user-confirmed script (brief.fixedScript) is used verbatim: no AI plan, no rewrite, no repair rewrite
  const fixed=!!brief.fixedScript
  if(fixed){script=fixedWisdomScript(brief.fixedScript);provider='fixed'}
  else if(apiKey){try{
   const made=await aiPlan(brief,apiKey)
   const candidate=anchorNamedThinkerVisual(applyVisualBible(made.script,styledVisualBible(made.visualBible,styleOverride)),String(brief.text||'')).script
   const candidateErrors=validateWisdomScript(candidate,brief)
   if(candidateErrors.length)throw new Error('AI script validation: '+candidateErrors.join(','))
   script=candidate;visualBible=made.visualBible;provider='openai'
  }catch(e){fallbackReason=e instanceof Error?e.message:String(e)}}
  if(!script)script=deterministicWisdomDraft(brief)
  const errors=validateWisdomScript(script,brief)
  if(errors.length)throw new StageError('SCRIPT_INVALID',errors.join(','))
  let semanticQc=evaluateWisdomSemanticQc(String(brief.text||''),script)
  // One free PLAN repair is allowed before any paid image/TTS assets. Never lower semantic QC.
  // Feed the exact failed dimensions back into the planner so the second draft must repair them explicitly.
  if(semanticQc.reasons.length && apiKey && !fixed){
   try{
    const repairBrief={...brief,text:`${brief.text}\n\n[MANDATORY REPAIR] Previous draft failed semantic QC: ${semanticQc.reasons.join(', ')}. Rewrite the whole script once. Preserve the topic, but make every failed dimension explicit. If "turn" failed, include a clear mid-script reversal such as "하지만 핵심은 단순히 사람 수를 줄이는 것이 아니다" followed by the deeper insight and payoff. Do not mention this repair instruction in narration.`}
    const repaired=await aiPlan(repairBrief,apiKey)
    const repairedCandidate=anchorNamedThinkerVisual(applyVisualBible(repaired.script,styledVisualBible(repaired.visualBible,styleOverride)),String(brief.text||'')).script
    const repairedErrors=validateWisdomScript(repairedCandidate,brief)
    if(!repairedErrors.length){
     const repairedQc=evaluateWisdomSemanticQc(String(brief.text||''),repairedCandidate)
     if(!repairedQc.reasons.length){
      script=repairedCandidate;visualBible=repaired.visualBible;provider='openai-repair';semanticQc=repairedQc
     } else fallbackReason=`semantic repair failed: ${repairedQc.reasons.join(',')}`
    } else fallbackReason='semantic repair script validation: '+repairedErrors.join(',')
   }catch(e){fallbackReason='semantic repair error: '+(e instanceof Error?e.message:String(e))}
  }
  const semanticQcStored=await putAddressed(blobs,'generative-semantic-qc',semanticQc)
  if(semanticQc.reasons.length)throw new StageError('SEMANTIC_QC_FAILED',`wisdom semantic QC failed before paid assets: ${semanticQc.reasons.join(',')}`)
  const stored=await putAddressed(blobs,'generative-scripts',script)
  const bibleStored=visualBible?await putAddressed(blobs,'visual-bibles',visualBible):null
  let clock=0
  const captionEvents:any[]=[], withCaption=(deps.features??profileFeatures)(job).has('CAPTION')
  for(const b of script.beats){
   const start=Number(clock.toFixed(2));clock+=Number(b.durationSec);const end=Number(clock.toFixed(2))
   if(withCaption)captionEvents.push(...captions(b.narration,start,end))
  }
  const headline=wisdomHeadline(script.title,String(brief.text||''))
  const plan={schema:'job-plan/1',profile:'source_shorts',sourceAssetId:job.sourceAssetId,variantPlan:{profile:'wisdom-v1',beats:[{label:'generated-wisdom',trimStart:0,trimEnd:script.totalSeconds}],headline,events:captionEvents,plansTimeDomain:'output',useNarration:false,audioPolicy:{bgm:'off',sfx:'off',reason:'wisdom-v1 keeps generated narration intelligible; music/effects require an explicit later policy'}}}
  const planStored=await putAddressed(blobs,'plans',plan)
  return {outputRef:planStored.path,outputHash:planStored.sha256,planRef:planStored.path,result:{provider,fallbackReason,profile:WISDOM_PROFILE,briefRef,creative:brief.creative??null,scriptRef:stored.path,visualBibleRef:bibleStored?.path??null,audioPolicy:{bgm:'off',sfx:'off'},semanticQcRef:semanticQcStored.path,semanticQc,beats:script.beats.length,totalSeconds:script.totalSeconds,targetSeconds:brief.targetSeconds}}
 }
}}
export const generativePlanExecutor=createGenerativePlanExecutor()

// Feature modules inside this stage: IMAGE (deps.image) and TTS (deps.tts), both needed to compose the beats, and
// CAPTION (the timed caption events). A feature the profile does not select is never called.
const scriptFirstBeat=(script:any)=>{const first=script?.beats?.[0];if(!first?.imagePrompt)throw new StageError('SCRIPT_INVALID','missing first image prompt');return first}

export function createGenerativeAssetExecutor(deps:{apiKey?:string; imageKey?:string; imageFetch?:typeof fetch; image?:typeof geminiWisdomImage; tts?:typeof openAiTts; features?:FeatureResolver}={}):StageExecutor {
 const image=deps.image??geminiWisdomImage, tts=deps.tts??openAiTts, apiKey=deps.apiKey??process.env.OPENAI_API_KEY??''
 // pictures: Gemini with its own key; narration stays on OpenAI
 const imageKey=deps.imageKey??process.env.GEMINI_API_KEY??''
 return {
 stage:'ASSET', estimateUsd:()=>0.75,
 inputHash:(job)=>sha256(`gen-asset|${job.id}|${job.planRev}|wisdom/2`),
 async run({job,attempt,blobs,previous,signal}){
  if(!isWisdomShorts(job.profile))throw new StageError('PROFILE_UNSUPPORTED','generative ASSET only handles wisdom/yasa shorts')
  const features=(deps.features??profileFeatures)(job); needFeatures(features,['IMAGE','TTS'],'Wisdom ASSET')
  if(!apiKey)throw new StageError('PROVIDER_DOWN','OPENAI_API_KEY is not configured',true)
  if(!imageKey)throw new StageError('PROVIDER_DOWN','GEMINI_API_KEY is not configured (every picture is drawn by Gemini)',true)
  const p=await previous('PLAN'); const scriptRef=(p?.result as any)?.scriptRef; if(!scriptRef)throw new StageError('SCRIPT_MISSING','ASSET requires PLAN script')
  const planned:any=await blobs.getJson(scriptRef); if(!planned||planned.schema!=='wisdom-script/1')throw new StageError('SCRIPT_INVALID','wisdom script missing')
  const prior=await previous('ASSET')
  // the narration voice resolved at job_create (AUTO = the Wisdom Shorts house voice, request and cache key as before)
  const planBriefRef=String((p?.result as any)?.briefRef||'')
  const approval = job.profile==='wisdom' ? await blobs.getJson<AssetRecoveryApproval>(recoveryPath(job)) : null
  const requiresDerivedBrief = job.profile==='wisdom' && (!!approval || job.idempotencyKey?.startsWith('derived-'))
  const planBrief:any=planBriefRef?await blobs.getJson(planBriefRef).catch(error => {
   if (requiresDerivedBrief) throw error
   return null
  }):null
  if (requiresDerivedBrief && !isDerivedWisdomBrief(planBrief))
   throw new StageError('ASSET_QUOTE_CHANGED','저장된 원본 롱폼 연결을 확인할 수 없어 제작을 중단했습니다.')
  const voice=briefVoice(planBrief,'wisdom')

  const frameEnabled=job.profile==='yasa_shorts'&&planBrief?.thumbnailFirst===true
  const framePath=`yasa-first-frame/${job.id}.json`
  let frame:any=frameEnabled?await blobs.getJson(framePath).catch(()=>null):null
  if(frameEnabled&&frame?.status!=='approved'){
   if(frame?.status==='pending'&&!frame.regenerate)return {wait:'DECISION',result:{firstFramePending:true}}
   const style=String(frame?.style||planBrief.firstFrameStyle||'miniature')
   const styles:Record<string,string>={miniature:'조선시대 3D 미니어처 디오라마, 비실사',animation:'한국 전통 2D 손그림 사극 애니메이션, 평면 셀 애니메이션, 명확한 외곽선, 단순한 색면, 일러스트 배경, 3D 렌더링 금지, 디오라마 금지, 미니어처 금지, 실사 질감 금지',watercolor:'조선시대 수채화, 비실사',ink:'조선시대 수묵담채, 비실사'}
   if(!styles[style])throw new StageError('BAD_FIRST_FRAME_STYLE','invalid style')
   const beat=planned.beats?.[0]
   if(!beat?.imagePrompt)throw new StageError('SCRIPT_INVALID','first image prompt missing')
   const scene=`${styles[style]}. 세로 9:16, 글자 없음. ${beat.imagePrompt}`
   const im=style==='miniature'
    ?await image(scene,imageKey)
    :await geminiImage({...await yadamImageRequest({scene}),aspectRatio:'9:16'},imageKey,deps.imageFetch??fetch)
   const hash=sha256(im.bytes),ref=`generative-assets/images/${hash}.jpg`
   await blobs.putBytes(ref,im.bytes,im.contentType)
   frame={status:'pending',attempt:Number(frame?.attempt||0)+1,style,ref,sha256:hash,contentType:im.contentType,regenerate:false,history:[...(Array.isArray(frame?.history)?frame.history:(frame?.ref?[{attempt:frame.attempt,style:frame.style,ref:frame.ref,sha256:frame.sha256,contentType:frame.contentType}]:[])),{attempt:Number(frame?.attempt||0)+1,style,ref,sha256:hash,contentType:im.contentType}]}
   await blobs.putJson(framePath,frame,{overwrite:true})
   return {wait:'DECISION',result:{firstFramePending:true,attempt:frame.attempt}}
  }
  const approvedBytes:Buffer|null=frameEnabled?await blobs.getBytes(frame.ref):null
  if(frameEnabled&&(!approvedBytes||sha256(approvedBytes)!==frame.sha256))throw new StageError('FIRST_FRAME_MISSING','approved frame missing')

  // Golden Style (stored at job_create with its locked version): every beat picture = the locked reference + text;
  // otherwise exactly as before (the Wisdom Shorts LOCK: same prompt, same model call, same cache key)
  const golden=frameEnabled?null:creativeGolden(planBrief?.creative)
  // FIRST-IMAGE CHARACTER LOCK: beat 1 is drawn with the Golden reference alone and becomes the job's lock (stored before
  // any later beat); every later beat = the Golden reference (style) + beat 1 (the people). A resume reads the same lock.
  let identity:GoldenIdentity|null=golden?await readGoldenLock(blobs as any,job.id,golden):null
  const guarded = job.profile==='wisdom' && isDerivedWisdomBrief(planBrief)
  const drawBeat=async(p:string,k:string,i:number)=>frameEnabled&&i>0?(frame.style==='miniature'?geminiShortsImageWithReference('첫 이미지와 같은 3D 미니어처 디오라마 스타일과 인물을 유지하세요. 글자 없음. '+p,approvedBytes!,imageKey,deps.imageFetch??fetch):geminiImage({...await yadamImageRequest({scene:'첫 이미지와 같은 인물과 그림체를 유지하세요. '+p,approved:approvedBytes!}),aspectRatio:'9:16'},imageKey,deps.imageFetch??fetch)):golden?goldenImage(golden,p,'2:3',k,deps.imageFetch??fetch,i===0?null:identity):guarded&&!deps.image?geminiImage({prompt:p,aspectRatio:'2:3',imageSize:'1K'},k,deps.imageFetch??fetch):image(p,k)
  // beat 1's key: the Golden version; every later beat's key also carries the lock (no lock yet = nothing cached for it)
  const imageKeyOf=(b:any,i:number)=>frameEnabled?sha256('yasa-approved-v3|'+(frame.style==='miniature'?'miniature':YADAM_STYLE_VERSION)+'|'+frame.sha256+'|'+i+'|'+b.imagePrompt):wisdomImageCacheKey(b.imagePrompt,i,golden,identity)
  // New PLANs already contain identity locks. For legacy already-paid ASSET reruns, preserve the
  // old paid prompts except the one deterministic named-thinker anchor so an upgrade never silently re-buys media.
  const anchored=anchorAssetScript(planned)
  let script:any=anchored.script, anchoredBeatId=anchored.anchoredBeatId
  const legacyPaidRerun=!!(prior?.result as any)?.assetSpecRef && !(planned.beats||[]).some((b:any)=>/Identity LOCK:|Recurring protagonist LOCK:/.test(String(b?.imagePrompt||'')))
  if(legacyPaidRerun){
   script={...planned,beats:(planned.beats||[]).map((b:any,i:number)=>i===0&&anchoredBeatId?{...b,imagePrompt:anchored.script.beats[0].imagePrompt}:b)}
  }
  const generate = (index:number, kind:'image'|'tts', call:()=>Promise<import('../../lib/generative/providers.js').GeneratedBinary>) => {
   if (!guarded) return call()
   const slot = assetSlot(index,kind)
   return runAssetOnce(blobs,job,slot,!approval || approval.slots.includes(slot),call)
  }
  const items:any[]=[]; let bytes=0, generated=0, reused=0
  const cached:Array<{im:any,au:any}>=[]
  for(const b of script.beats){
   const ik=imageKeyOf(b,cached.length), ak=sha256(ttsCacheIdentity(voice,b.narration))
   let im:any=null, au:any=null
   if(guarded) im=golden&&cached.length===0&&identity
    ? { bytes:identity.bytes,contentType:identity.mime,provider:'gemini',model:'gemini-3.1-flash-image' }
    : await readCachedAsset(blobs,'image',ik)
   else if(ik)try{const m:any=await blobs.getJson('generative-cache/image/'+ik+'.json');const z=m?.ref?await blobs.getBytes(m.ref):null;if(z)im={...m,bytes:z}}catch{}
   if(guarded) au=await readCachedAsset(blobs,'tts',ak)
   else try{const m:any=await blobs.getJson('generative-cache/tts/'+ak+'.json');const z=m?.ref?await blobs.getBytes(m.ref):null;if(z)au={...m,bytes:z}}catch{}
   cached.push({im,au})
  }
  // Rerun of an already-paid ASSET (ASSET_RECHECK_JOB_ID): the only paid call allowed is the named-thinker anchor image.
  // Any other cache miss would silently re-buy images/TTS and could change timing, so refuse before spending anything.
  const priorAssetSpecRef=(prior?.result as any)?.assetSpecRef
  let samePlannedScript=!!priorAssetSpecRef
  if(priorAssetSpecRef){
   const priorSpec:any=await blobs.getJson(priorAssetSpecRef).catch(()=>null)
   if(priorSpec?.scriptRef) samePlannedScript=String(priorSpec.scriptRef)===String(scriptRef||'')
  }
  if(priorAssetSpecRef&&samePlannedScript){
   const misses=script.beats.flatMap((b:any,i:number)=>[...(!cached[i].im&&b.id!==anchoredBeatId?[`${b.id}.image`]:[]),...(!cached[i].au?[`${b.id}.tts`]:[])])
   if(misses.length)throw new StageError('ASSET_RECHECK_WOULD_REGENERATE',`same-plan ASSET rerun refuses paid regeneration beyond the named-thinker anchor: ${misses.join(',')}`)
  }
  for(const [i,b] of script.beats.entries()){
   if(signal.aborted)throw new Error('aborted')
   let {im,au}=cached[i]
   if(golden&&i>0&&!identity)throw new StageError('GOLDEN_LOCK_MISSING','the first picture (character lock) must exist before any later picture',false)
   const ik=imageKeyOf(b,i)!, ak=sha256(ttsCacheIdentity(voice,b.narration))
   if(guarded&&!im&&!cached[i].im) im=await readCachedAsset(blobs,'image',ik)
   const imageCacheHit=!!im, ttsCacheHit=!!au
   if(frameEnabled&&i===0){im={bytes:approvedBytes!,contentType:frame.contentType||'image/jpeg',provider:'gemini',model:'approved-first-frame'};reused++}
   else if(im)reused++;else{im=await generate(i,'image',()=>drawBeat(b.imagePrompt,imageKey,i));generated++}
   // beat 1 decided: it is the character lock of this job from now on (create-once; a resume reads it back)
   if(golden&&i===0&&!identity)identity=(await goldenLockFor(blobs as any,job.id,golden,async()=>im,'first-beat')).identity
   const ih=sha256(im.bytes)
   const ip=`generative-assets/images/${ih}.jpg`
   // Cache hits already point at durable Blob bytes. Do not issue another PUT/HEAD cycle for the same asset or cache JSON.
   // If old metadata is inconsistent with the bytes we just read, repair it once into the canonical content-addressed path.
   const imageCacheValid=imageCacheHit&&cacheEntryIsCanonical(im,ip,ih)
   if(!imageCacheValid){
    await blobs.putBytes(ip,im.bytes,im.contentType)
    await blobs.putJson('generative-cache/image/'+ik+'.json',{ref:ip,sha256:ih,contentType:im.contentType,provider:im.provider,model:im.model})
   }
   if(au)reused++;else{au=await generate(i,'tts',()=>tts(b.narration,apiKey,voice));generated++}
   const ah=sha256(au.bytes), ap=`generative-assets/audio/${ah}.mp3`
   const ttsCacheValid=ttsCacheHit&&cacheEntryIsCanonical(au,ap,ah)
   if(!ttsCacheValid){
    await blobs.putBytes(ap,au.bytes,au.contentType)
    await blobs.putJson('generative-cache/tts/'+ak+'.json',{ref:ap,sha256:ah,contentType:au.contentType,provider:au.provider,model:au.model})
   }
   bytes+=im.bytes.length+au.bytes.length
   items.push({beatId:b.id,durationSec:b.durationSec,narration:b.narration,image:{status:'ready',ref:ip,sha256:ih,contentType:im.contentType,provider:im.provider,model:im.model},tts:{status:'ready',ref:ap,sha256:ah,contentType:au.contentType,provider:au.provider,model:au.model}})
  }
  const manifest={schema:'generative-assets/1',profile:job.profile,scriptRef,items,...(anchoredBeatId?{namedThinkerAnchor:{beatId:anchoredBeatId,imagePrompt:script.beats[0].imagePrompt}}:{})}
  const stored=await putAddressed(blobs,'generative-assets',manifest)
  const work=await mkdtemp(join(tmpdir(),'wisdom-asset-'))
  try{
   const segments:string[]=[]; let segmentArgv:string[]=[]
   for(let i=0;i<items.length;i++){
    const x=items[i], im=await blobs.getBytes(x.image.ref), au=await blobs.getBytes(x.tts.ref)
    if(!im||!au)throw new StageError('ASSET_BYTES_MISSING',`generated bytes missing for ${x.beatId}`)
    const ip=join(work,`i${i}.jpg`),ap=join(work,`a${i}.mp3`),op=join(work,`s${i}.mp4`)
    await writeFile(ip,im);await writeFile(ap,au)
    const audioInfo=await probe(ap)
    const narrationSec=Number(audioInfo.duration||0)
    const d=Number(Math.max(Number(x.durationSec),narrationSec+0.35).toFixed(2))
    x.plannedDurationSec=Number(x.durationSec);x.narrationDurationSec=Number(narrationSec.toFixed(2));x.durationSec=d
    const argv=screenDnaSegmentArgv(ip,ap,d,op); if(i===0)segmentArgv=argv
    await runOk(argv,{signal,timeoutMs:120000})
    segments.push(op)
   }
   const list=join(work,'concat.txt');await writeFile(list,segments.map(p=>`file '${p.replaceAll("'","'\\''")}'`).join('\n'))
   const out=join(work,'source.mp4');await runOk(['-y','-f','concat','-safe','0','-i',list,'-c','copy','-movflags','+faststart',out],{signal,timeoutMs:120000})
   const video=await readFile(out), vh=sha256(video), info=await probe(out), blobPath=`source-collector/generated/${vh}.mp4`
   const actualTotal=Number(Number(info.duration||0).toFixed(2))
   if(!(actualTotal>0)) throw new StageError('GENERATED_DURATION_INVALID','generated concat duration is invalid')
   const plannedTotal=items.reduce((sum:number,x:any)=>sum+Number(x.durationSec||0),0)
   let timedClock=0
   const timedEvents:any[]=[]
   for(const [i,x] of items.entries()){
    const start=Number(timedClock.toFixed(2))
    const rawEnd=i===items.length-1?actualTotal:(plannedTotal>0?actualTotal*((timedClock+Number(x.durationSec||0))/plannedTotal):actualTotal)
    const end=Number(Math.min(actualTotal,Math.max(start,rawEnd)).toFixed(2));timedClock=end
    if(features.has('CAPTION'))timedEvents.push(...wisdomCaptionEvents(x.narration,start,end))
   }
   const timedTotal=actualTotal
   const timedManifest={...manifest,items,actualDurationSec:actualTotal}
   const timedStored=await putAddressed(blobs,'generative-assets',timedManifest)
   const priorPlanRun:any=await previous('PLAN')
   const priorBrief:any=priorPlanRun?.result?.briefRef?await blobs.getJson(String(priorPlanRun.result.briefRef)):null
   const timedPlan={schema:'job-plan/1',profile:'source_shorts',sourceAssetId:job.sourceAssetId,variantPlan:{profile:'wisdom-v1',beats:[{label:'generated-wisdom',trimStart:0,trimEnd:timedTotal}],headline:wisdomHeadline(script.title,String(priorBrief?.text||'')),events:timedEvents,plansTimeDomain:'output',useNarration:false,audioPolicy:{bgm:'off',sfx:'off',reason:'wisdom-v1 keeps generated narration intelligible; music/effects require an explicit later policy'}}}
   const timedPlanStored=await putAddressed(blobs,'plans',timedPlan)
   await blobs.putBytes(blobPath,video,'video/mp4')
   // Execution receipt: the exact geometry command this attempt ran and the bytes it produced (verified by AUTO_QC).
   const geometryReceipt:AssetGeometryReceipt={schema:'screen-dna-receipt/1',stage:'ASSET',jobId:job.id,attempt,contract:SHORTS_SCREEN_DNA,segmentFilter:screenDnaSegmentFilter(),segmentArgv,segments:items.map((x:any)=>({beatId:x.beatId,imageSha256:x.image.sha256,durationSec:x.durationSec})),outputSha256:vh,outputRef:blobPath}
   const source={sourceAssetId:job.sourceAssetId,blobPath,sha256:vh,duration:info.duration,width:info.width,height:info.height,videoCodec:info.videoCodec,audioCodec:info.audioCodec,generative:true,assetSpecRef:timedStored.path}
   // generative-sources/<id>.json is the job's mutable source POINTER (ANALYZE/COMPILE/RENDER resolve the source through it).
   // It must be overwritten on an ASSET rerun, and read back: a stale pointer silently re-renders the previous video.
   const pointer=`generative-sources/${job.sourceAssetId}.json`
   await blobs.putJson(pointer,source,{overwrite:true})
   const current:any=await blobs.getJson(pointer)
   if(current?.sha256!==vh||current?.blobPath!==blobPath)throw new StageError('SOURCE_POINTER_STALE',`${pointer} still points at ${String(current?.sha256||'nothing').slice(0,12)}, not the new source ${vh.slice(0,12)}`,true)
   return {outputRef:timedStored.path,outputHash:timedStored.sha256,result:{assetSpecRef:timedStored.path,timedPlanRef:timedPlanStored.path,namedThinkerAnchorBeatId:anchoredBeatId,geometryReceipt,timedTotalSeconds:timedTotal,items:items.length,ready:true,bytes,generated,reused,source},provider:'gemini+openai',model:'gemini-3.1-flash-image+gpt-4o-mini-tts'}
  }finally{await rm(work,{recursive:true,force:true})}
 }}
}
export const generativeAssetExecutor=createGenerativeAssetExecutor()
