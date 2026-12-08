import { isWisdomShorts } from '../../lib/jobs/profiles.js'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sha256 } from '../../lib/jobs/blobs.js'
import { evaluateGate } from '../../lib/qc/gate.js'
import { analyzeSourceFile, type SourceAnalysis } from '../../lib/media/analyze.js'
import { runRenderQc } from '../../lib/media/qc.js'
import { COMMON_SHORTS_SCREEN_DNA, runScreenDnaQc } from '../../lib/media/screenDna.js'
import { assFromPayload } from '../../lib/media/ass.js'
import { extractJpeg, probe, sceneScores, detectSilence } from '../../lib/media/ffmpeg.js'
import { cutSourceIds, extractRenderPlan } from '../../lib/media/render.js'
import { CONTENT_LIMITS, evaluateContentGate } from '../../lib/media/contentGate.js'
import type { SemanticResult, StoryAnalysis } from '../../lib/media/story.js'
import { sourceTimeline, type SourceSetAnalysis } from './sourceSet.js'
import { loadSourceRights, rightsAllowPublication } from '../../lib/jobs/sourcePublication.js'
import { StageError, type SourceFile, type StageExecutor } from '../types.js'
import { evaluateReferenceConformance } from '../../lib/reference/qc.js'
import type { ReferenceProfile, ReferenceAsset } from '../../lib/reference/contracts.js'
import { detectCaptionRegions } from '../../lib/reference/serverPipeline.js'
import { profileFeatures, type FeatureResolver } from '../modules/features.js'

// AUTO_QC: measures every rendered file (not the plan): format, full decode, duration, black/freeze, first/last frame,
// audio, segment order/trim (frame matching against the source), overlay count/visibility/safe-area and frame utilization.
// The job advances to DECISION only if at least one variant passes EVERY required check; otherwise QC_BLOCKED.
// CAPTION feature: the overlay evidence is rebuilt from the manifest only when the profile selects CAPTION; without it
// the render has no overlay, so QC checks exactly that (empty overlay evidence) and never regenerates captions.
export function createAutoQcExecutor(referenceProfile: ReferenceProfile | null = null, resolveReferenceProfile?: (job:any, blobs:any)=>Promise<ReferenceProfile|null>, deps: { features?: FeatureResolver; captions?: typeof assFromPayload } = {}): StageExecutor { return {
  stage: 'AUTO_QC',
  estimateUsd: () => 0,
  inputHash: (job) => sha256(`auto-qc|v2|${job.id}|${job.planRev}|${job.referenceProfileRef ?? 'no-reference'}`),
  async run({ job, blobs, previous, resolveSourceAsset, resolveSourceFile, signal }) {
    const captionEnabled = (deps.features ?? profileFeatures)(job).has('CAPTION')
    const render = await previous('RENDER')
    const rendered = ((render?.result as any)?.variants || []) as any[]
    if (!rendered.length) throw new StageError('RENDER_MISSING', 'AUTO_QC requires a completed RENDER stage')
    const analysisRun = await previous('ANALYZE')
    const report = analysisRun?.outputRef ? await blobs.getJson<SourceAnalysis | SourceSetAnalysis>(analysisRun.outputRef) : null
    if (!report) throw new StageError('ANALYSIS_MISSING', 'AUTO_QC needs the source analysis (expected freeze/silence ranges)')

    const sourceSet = report.schema === 'source-set-analysis/1' ? sourceTimeline(report.sources) : null
    const analysis = sourceSet?.analysis ?? report as SourceAnalysis
    // Semantic story from PLAN (if any). Its status is carried verbatim: only 'ok' can yield content PASS.
    const planRun = await previous('PLAN')
    const sem = (planRun?.result as any)?.semantic
    const story = sem?.storyRef ? await blobs.getJson<StoryAnalysis>(sem.storyRef) : null
    const semantic: SemanticResult = sem
      ? { status: sem.status, reason: sem.reason ?? null, story: sem.status === 'ok' ? story : null }
      : { status: 'unavailable', reason: planRun ? 'PLAN recorded no semantic analysis' : 'job has no PLAN stage (client-supplied plan)', story: null }
    if (semantic.status === 'ok' && !semantic.story) { semantic.status = 'failed'; semantic.reason = 'story blob missing' }

    const asset = await resolveSourceAsset(job.sourceAssetId)
    const file = await resolveSourceFile(asset)
    const work = await mkdtemp(join(tmpdir(), 'tracker-qc-'))
    const sourceFiles = new Map<string, SourceFile>([[job.sourceAssetId, file]])
    try {
      const results: any[] = []
      for (const v of rendered) {
        if (signal.aborted) throw new Error('aborted')
        const manifest: any = await blobs.getJson(v.manifestRef)
        const bytes = await blobs.getBytes(v.renderRef)
        // a missing/altered artifact is a FAIL of the whole variant, never a skipped check
        const dir = join(work, v.variantId)
        let gate, contentGate: any = null, posterRef: string | null = null, outputInfo: any = null
        const ids = cutSourceIds(manifest?.payload)
        const multi = sourceSet !== null || ids.some(id => id && id !== job.sourceAssetId)
        const sourceSetReady = !multi || (sourceSet && sourceSet.entries[0].source.sourceAssetId === job.sourceAssetId &&
          ids.every(id => sourceSet.entries.some(x => x.source.sourceAssetId === id)) && new Set(ids).size === sourceSet.entries.length &&
          semantic.story?.sourceAssetId === analysis.sourceAssetId)
        if (!sourceSetReady) {
          gate = evaluateGate([{ id: 'source.multi_source_qc', required: true, status: 'UNKNOWN', evidence: { reason: 'verified analysis and story required for every CUT source' } }])
        } else if (!manifest || !bytes) {
          gate = { decision: 'BLOCK', reasons: ['UNKNOWN: artifact.available'], counts: { pass: 0, fail: 0, unknown: 1, requiredPass: 0, requiredTotal: 1 }, checks: [{ id: 'artifact.available', required: true, status: 'UNKNOWN', evidence: { manifest: !!manifest, render: !!bytes } }] }
        } else {
          const renderPath = join(work, `${v.variantId}.mp4`)
          await writeFile(renderPath, bytes)
          outputInfo = await probe(renderPath)
          const sheetPath = join(work, `${v.variantId}.jpg`)
          // Overlay evidence decided ONCE: CAPTION selected -> the existing caption builder (undefined if the manifest is not
          // renderable, so each check reports that as before); not selected -> null (no caption is ever rebuilt by QC).
          const overlays = !captionEnabled ? null : (() => { try { return (deps.captions ?? assFromPayload)({ ...manifest.payload, totalDuration: extractRenderPlan(manifest.payload).total }) } catch { return undefined } })()
          const sources = sourceSet ? new Map<string, { file: string; analysis: SourceAnalysis; framing: any }>() : null
          const cutSources: Array<{ id: string; file: string; sha256: string }> = []
          const binding = []
          if (sources && sourceSet) {
            for (const { source } of sourceSet.entries) {
              const id = source.sourceAssetId
              const registered = id === job.sourceAssetId ? asset : await resolveSourceAsset(id)
              const identity = (manifest.identity ?? []).find((record: any) => record.sourceAssetId === id)
              if (!identity || identity.sha256 !== source.sha256 || identity.sha256 !== registered.sha256 ||
                  identity.blobPath !== registered.blobPath || !rightsAllowPublication(await loadSourceRights(blobs, job.workspaceId, id))) binding.push(id)
              if (!sourceFiles.has(id)) sourceFiles.set(id, await resolveSourceFile(registered))
              sources.set(id, { file: sourceFiles.get(id)!.path, analysis: source, framing: v.sourceFramings?.[id] ?? null })
            }
            for (const id of ids) cutSources.push({ id: id!, file: sources.get(id!)!.file, sha256: sources.get(id!)!.analysis.sha256! })
          }
          const dubPlan: any = multi && v.planRef ? await blobs.getJson(v.planRef) : null
          const dubLines = dubPlan?.variantPlan?.voiceover?.lines
          const dubMissing = multi && (!dubPlan || (dubPlan.variantPlan?.audioStrategy === 'DUB_REPLACE' && (!v.voiceover?.ref || !dubLines?.length)))
          const qc = await runRenderQc({ renderPath, expectedRenderHash: v.renderHash, payload: manifest.payload, sourceFile: file.path, analysis, render: { overlayEvents: v.overlayEvents || [], assSha256: v.assSha256 ?? null }, sourceFraming: v.sourceFraming ?? null, workDir: dir, contactSheetOut: sheetPath, overlays, ...(sources ? { sources } : {}), ...(dubLines ? { dubLines } : {}) })

          // Every 9:16 Short uses the Common Shorts Screen DNA (lib/media/screenDnaContract.ts). The geometry is proven from
          // the executor's receipt AND the actual pixels; picture brightness is never used to locate the bands. The composer
          // only selects which execution evidence must exist: ASSET (pre-composed source) or RENDER (raw source in the window).
          const checks = [...qc.gate.checks]
          if (multi) checks.push({
            id: 'source.multi_source_qc', required: true,
            status: !binding.length && !dubMissing && manifest.manifestHash === v.manifestHash ? 'PASS' : 'FAIL',
            evidence: { identityOrRightsMismatch: binding, dubMissing }
          })
          try {
            const composer = manifest?.payload?.editorialPlan?.profile === 'wisdom-v1' ? 'asset' as const : 'render' as const
            const assetRun = composer === 'asset' ? await previous('ASSET') : null
            const assetManifest: any = (assetRun?.result as any)?.assetSpecRef ? await blobs.getJson((assetRun!.result as any).assetSpecRef) : null
            const plan = extractRenderPlan(manifest.payload)
            checks.push(...await runScreenDnaQc({
              job, composer, sourceFile: file.path, sourceSha256: asset.sha256 ?? null,
              ...(multi ? { cutSources } : {}),
              renderPath, renderBytesSha256: sha256(bytes), output: { width: outputInfo?.width ?? null, height: outputInfo?.height ?? null },
              variant: { manifestHash: v.manifestHash, renderHash: v.renderHash, geometryReceipt: v.geometryReceipt ?? null },
              manifest, renderRun: render ? { attempt: render.attempt } : null, assetRun: assetRun ? { attempt: assetRun.attempt, result: assetRun.result } : null,
              assetManifest, getBytes: (ref) => blobs.getBytes(ref), overlays: overlays === undefined ? (deps.captions ?? assFromPayload)({ ...manifest.payload, totalDuration: plan.total }) : overlays, signal
            }, plan.cuts))
          } catch (e: any) {
            if (!checks.some((c) => c.id === 'wisdom.screen_dna_layout')) checks.push({ id: 'wisdom.screen_dna_layout', required: true, status: 'UNKNOWN', evidence: { error: String(e?.message || e) } })
          }
          gate = evaluateGate(checks)

          // Content (editorial) gate — separate from the technical gate above; recorded, never merged into it.
          try {
            if(isWisdomShorts(job.profile)){
              const scriptRef=(planRun?.result as any)?.scriptRef
              const script:any=scriptRef?await blobs.getJson(scriptRef):null
              const assetRun=await previous('ASSET'), assets:any=assetRun?.outputRef?await blobs.getJson(assetRun.outputRef):null
              const beats=Array.isArray(script?.beats)?script.beats:[], items=Array.isArray(assets?.items)?assets.items:[]
              const ready=items.length===beats.length&&items.every((x:any)=>x.image?.status==='ready'&&x.tts?.status==='ready')
              const measuredTotal=items.reduce((sum:number,x:any)=>sum+Number(x.durationSec||0),0)
              // COMPILE is authoritative for the final timeline. ASSET item durations are pre-compile measurements
              // and may legitimately exceed the bounded source timeline (for example when generated TTS has tail audio).
              // Compare the rendered output with the immutable compiled manifest, while retaining script/asset totals as evidence.
              const manifestTotal=Number(extractRenderPlan(manifest.payload).total)
              const actual=Number(outputInfo?.duration||v.duration||0)
              contentGate=evaluateGate([
                {id:'wisdom.script_structure',required:true,status:script?.schema==='wisdom-script/1'&&beats.length>=4?'PASS':'FAIL',evidence:{beats:beats.length}},
                {id:'wisdom.assets_complete',required:true,status:ready?'PASS':'FAIL',evidence:{beats:beats.length,items:items.length}},
                {id:'wisdom.narration_present',required:true,status:outputInfo?.hasAudio?'PASS':'FAIL',evidence:{hasAudio:outputInfo?.hasAudio??false}},
                {id:'wisdom.duration_matches_script',required:true,status:manifestTotal>0&&actual>0&&Math.abs(manifestTotal-actual)<=Math.max(1,manifestTotal*.05)?'PASS':'FAIL',evidence:{authoritativeManifestTotal:manifestTotal,scriptPlannedTotal:Number(script?.totalSeconds||0),assetMeasuredTotal:measuredTotal,actual}},
                {id:'wisdom.topic_faithfulness',required:true,status:(planRun?.result as any)?.semanticQc?.topicFaithfulness?'PASS':'FAIL',evidence:(planRun?.result as any)?.semanticQc},
                {id:'wisdom.hook',required:true,status:(planRun?.result as any)?.semanticQc?.hook?'PASS':'FAIL',evidence:(planRun?.result as any)?.semanticQc},
                {id:'wisdom.progression',required:true,status:(planRun?.result as any)?.semanticQc?.progression?'PASS':'FAIL',evidence:(planRun?.result as any)?.semanticQc},
                {id:'wisdom.turn',required:true,status:(planRun?.result as any)?.semanticQc?.turn?'PASS':'FAIL',evidence:(planRun?.result as any)?.semanticQc},
                {id:'wisdom.ending',required:true,status:(planRun?.result as any)?.semanticQc?.ending?'PASS':'FAIL',evidence:(planRun?.result as any)?.semanticQc},
                {id:'wisdom.non_repetitive',required:true,status:(planRun?.result as any)?.semanticQc?.nonRepetitive?'PASS':'FAIL',evidence:(planRun?.result as any)?.semanticQc}
              ])
            } else if (sourceSet && sources) {
              const combinedPayload = { ...manifest.payload, cuts: manifest.payload.cuts.map((cut: any) => {
                const source = sourceSet.entries.find(x => x.source.sourceAssetId === cut.sourceVideo.sourceAssetId)!
                const { trimStart, trimEnd } = cut.sourceVideo
                if (trimStart < 0 || trimEnd > source.source.media.duration + 0.01) throw new Error('CUT outside analyzed source')
                return { ...cut, sourceVideo: { ...cut.sourceVideo, trimStart: trimStart + source.start, trimEnd: trimEnd + source.start } }
              }) }
              const editorial = evaluateContentGate({ payload: combinedPayload, analysis, semantic, framing: v.sourceFraming ?? null, overlays })
              contentGate = evaluateGate(editorial.checks.flatMap(check => check.id !== 'content.mobile_foreground' ? [check] :
                [...sources.entries()].map(([id, s]) => {
                  const crop = s.framing?.mode === 'embedded' ? s.framing.crop : null
                  const { width, height } = crop ?? s.analysis.media
                  const limit = CONTENT_LIMITS.maxWindowUpscale
                  const upscale = Math.max(COMMON_SHORTS_SCREEN_DNA.center.w / width, COMMON_SHORTS_SCREEN_DNA.center.h / height)
                  return { ...check, id: `content.mobile_foreground.${id}`, status: s.framing && Number.isFinite(upscale) && upscale <= limit ? 'PASS' as const : 'FAIL' as const, evidence: { width, height, upscale, limit } }
                })))
            } else contentGate = evaluateContentGate({ payload: manifest.payload, analysis, semantic, framing: v.sourceFraming ?? null, overlays })
          }
          catch (e: any) { contentGate = evaluateGate([{ id: 'content.evaluated', required: true, status: 'UNKNOWN', evidence: { error: String(e?.message || e) } }]) }

          try {
            const posterPath = join(work, `${v.variantId}-poster.jpg`)
            await extractJpeg(renderPath, Math.min(1, (v.duration ?? 2) / 2), posterPath, 'scale=540:-2')
            const poster = await readFile(posterPath); posterRef = (await blobs.putBytes(`renders/${sha256(poster)}.jpg`, poster, 'image/jpeg')).path
          } catch { /* optional */ }
        }
        if (!contentGate) contentGate = evaluateGate([{ id: 'content.evaluated', required: true, status: 'UNKNOWN', evidence: { reason: 'render artifact unavailable' } }])
        // "Upload as-is" requires BOTH gates. Technical PASS alone is not publishable.
        const jobReferenceProfile = resolveReferenceProfile ? await resolveReferenceProfile(job, blobs) : referenceProfile
        const measurements: Record<string, unknown> = {}
        if (jobReferenceProfile && outputInfo?.width && outputInfo?.height && bytes && manifest) {
          const renderPath=join(work,`${v.variantId}.mp4`)
          const actual = outputInfo.width === outputInfo.height ? 'square' : outputInfo.height > outputInfo.width ? 'portrait' : 'landscape'
          for (const x of jobReferenceProfile.constraints.filter((x:any)=>x.id.endsWith(':composition.frame') || x.id==='composition.frame')) {
            const target=(x.value as any)?.orientation
            if (typeof target === 'string') measurements[x.id]={
              measured:true, pass:target===actual, target, actual,
              method:'ffmpeg-probe-output-orientation',
              provenance:{source:'server-render-bytes',renderHash:v.renderHash,bytesHash:sha256(bytes),width:outputInfo.width,height:outputInfo.height}
            }
          }
          for(const x of jobReferenceProfile.constraints.filter((x:any)=>x.id.endsWith(':visual.style')||x.id==='visual.style')){
            const target=x.value as any
            if(typeof target?.aspectRatio==='number'&&typeof target?.orientation==='string'){
              const actualRatio=Number((outputInfo.width/outputInfo.height).toFixed(4)),targetRatio=Number(target.aspectRatio),delta=Math.abs(actualRatio-targetRatio),tolerance=0.03
              const actualOrientation=outputInfo.width===outputInfo.height?'square':outputInfo.height>outputInfo.width?'portrait':'landscape'
              measurements[x.id]={measured:true,pass:actualOrientation===target.orientation&&delta<=tolerance,target:{orientation:target.orientation,aspectRatio:targetRatio},actual:{orientation:actualOrientation,aspectRatio:actualRatio},tolerance:{aspectRatio:tolerance},method:'ffmpeg-probe-output-geometric-style',provenance:{source:'server-render-bytes',renderHash:v.renderHash,bytesHash:sha256(bytes),width:outputInfo.width,height:outputInfo.height}}
            }
          }
          for(const x of jobReferenceProfile.constraints.filter((x:any)=>x.id.endsWith(':caption.layout')||x.id==='caption.layout')){
            const target=(x.value as any)?.coverage
            if(target&&Number(outputInfo.duration)>0){
              try{
                const renderAsset:any={schema:'reference-asset/1',referenceAssetId:'ref_'+sha256(bytes),kind:'video',sha256:sha256(bytes),bytes:bytes.length,contentType:'video/mp4',blobPath:'render-only',width:outputInfo.width,height:outputInfo.height,duration:Number(outputInfo.duration),createdAt:new Date(0).toISOString()}
                const actualRegions=await detectCaptionRegions(renderPath,renderAsset)
                if(actualRegions?.length){
                  const avg=(k:'x'|'y'|'width'|'height')=>actualRegions.reduce((n,r)=>n+Number(r[k]),0)/actualRegions.length
                  const actualCoverage={x:avg('x'),y:avg('y'),width:avg('width'),height:avg('height')}
                  const targetCenterY=Number(target.y)+Number(target.height)/2,actualCenterY=actualCoverage.y+actualCoverage.height/2,tolerance=0.18
                  measurements[x.id]={measured:true,pass:Math.abs(targetCenterY-actualCenterY)<=tolerance,target:{centerY:Number(targetCenterY.toFixed(3))},actual:{centerY:Number(actualCenterY.toFixed(3)),coverage:actualCoverage},tolerance:{normalizedY:tolerance},method:'reference-caption-vision-output-frame-regions',provenance:{source:'server-render-bytes',renderHash:v.renderHash,bytesHash:sha256(bytes),regions:actualRegions.length}}
                }
              }catch{/* output caption vision failure remains UNKNOWN */}
            }
          }
          try{
            const scores=await sceneScores(renderPath),duration=Number(outputInfo.duration||v.duration||0),cuts:number[]=[]
            for(const s of scores)if(s.score>0.3&&s.t>0.2&&s.t<duration-0.2&&(!cuts.length||s.t-cuts[cuts.length-1]>=0.5))cuts.push(s.t)
            const meanSceneSeconds=duration>0?duration/(cuts.length+1):null
            try{
              const measured=await analyzeSourceFile(renderPath,{sourceAssetId:`render:${v.renderHash}`,sha256:sha256(bytes)})
              for(const x of jobReferenceProfile.constraints.filter((x:any)=>x.id.endsWith(':retention.peak')||x.id==='retention.peak')){
                const target=x.value as any,targetPeak=target?.firstPeak
                const aggregateNorm=Number(target?.firstPeakNormalized)
                if(((targetPeak&&Number.isFinite(Number(target?.duration))&&Number(target.duration)>0&&Number.isFinite(Number(targetPeak.start))&&Number.isFinite(Number(targetPeak.end)))||Number.isFinite(aggregateNorm))&&measured.highlights.length){
                  const targetCenter=targetPeak?(Number(targetPeak.start)+Number(targetPeak.end))/2:0,actualPeak=measured.highlights[0],actualCenter=(actualPeak.start+actualPeak.end)/2
                  const targetDuration=Number(target?.duration),targetNorm=Number.isFinite(aggregateNorm)?aggregateNorm:targetCenter/Math.max(0.001,targetDuration),actualNorm=actualCenter/Math.max(0.001,duration),tolerance=0.2
                  measurements[x.id]={measured:true,pass:Math.abs(targetNorm-actualNorm)<=tolerance,target:{firstPeakNormalized:Number(targetNorm.toFixed(3))},actual:{firstPeakNormalized:Number(actualNorm.toFixed(3)),firstPeak:actualPeak},tolerance:{normalizedTimeline:tolerance},method:'ffmpeg-signals-output-retention-peak',provenance:{source:'server-render-bytes',renderHash:v.renderHash,bytesHash:sha256(bytes),duration}}
                }
              }
            }catch{/* absence remains UNKNOWN */}
            const firstSceneBoundary=cuts.length?cuts[0]:null
            for(const x of jobReferenceProfile.constraints.filter((x:any)=>x.id.endsWith(':story.opening')||x.id==='story.opening')){
              const target=Number((x.value as any)?.openingSeconds)
              if(target>0&&firstSceneBoundary!==null){
                const tolerance=Math.max(0.5,target*0.35),delta=Math.abs(firstSceneBoundary-target)
                measurements[x.id]={measured:true,pass:delta<=tolerance,target:{openingSeconds:target},actual:{firstSceneBoundary:Number(firstSceneBoundary.toFixed(3))},tolerance:{seconds:Number(tolerance.toFixed(3))},method:'ffmpeg-scene-score-output-opening-boundary',provenance:{source:'server-render-bytes',renderHash:v.renderHash,bytesHash:sha256(bytes),duration,sceneCuts:cuts.map(x=>Number(x.toFixed(3)))}}
              }
            }
            for(const x of jobReferenceProfile.constraints.filter((x:any)=>x.id.endsWith(':editing.cadence')||x.id==='editing.cadence')){
              const target=Number((x.value as any)?.meanSceneSeconds)
              if(target>0&&meanSceneSeconds){
                const tolerance=Math.max(0.75,target*0.5),delta=Math.abs(meanSceneSeconds-target)
                measurements[x.id]={measured:true,pass:delta<=tolerance,target:{meanSceneSeconds:target},actual:{meanSceneSeconds:Number(meanSceneSeconds.toFixed(3)),sceneCuts:cuts.length},tolerance:{seconds:tolerance},method:'ffmpeg-scene-score-output-cadence',provenance:{source:'server-render-bytes',renderHash:v.renderHash,bytesHash:sha256(bytes),duration,sceneCuts:cuts.map(x=>Number(x.toFixed(3)))}}
              }
            }
          }catch{/* measurement absence remains UNKNOWN, never PASS */}
          for(const x of jobReferenceProfile.constraints.filter((x:any)=>x.id.endsWith(':narration.structure')||x.id==='narration.structure')){
            const target=x.value as any,ranges=Array.isArray(target?.measuredRanges)?target.measuredRanges:[]
            if(Number(target?.duration)>0){
              try{
                const duration=Math.max(.001,Number(outputInfo.duration||1)),silent=outputInfo.hasAudio?await detectSilence(renderPath):[],silentTotal=silent.reduce((n,z)=>n+Math.max(0,z.end-z.start),0),actualRatio=outputInfo.hasAudio?Math.max(0,1-silentTotal/duration):0
                const targetDuration=Math.max(.001,Number(target?.duration||0)),targetRatio=Number.isFinite(Number(target?.audioActivityRatio))?Number(target.audioActivityRatio):Math.min(1,ranges.reduce((n:number,z:any)=>n+Math.max(0,Number(z.end)-Number(z.start)),0)/targetDuration),tolerance=.25
                measurements[x.id]={measured:true,pass:Math.abs(targetRatio-actualRatio)<=tolerance,target:{audioActivityRatio:Number(targetRatio.toFixed(3))},actual:{audioActivityRatio:Number(actualRatio.toFixed(3))},tolerance:{ratio:tolerance},method:'ffmpeg-silencedetect-output-non-silent-audio-activity-proxy',provenance:{source:'server-render-bytes',renderHash:v.renderHash,bytesHash:sha256(bytes),duration,silentRanges:silent}}
              }catch{/* remains UNKNOWN */}
            }
          }
          for(const x of jobReferenceProfile.constraints.filter((x:any)=>x.id.endsWith(':sound.structure')||x.id==='sound.structure')){
            const target=x.value as any
            if(typeof target?.hasAudio==='boolean'){
              const actualHasAudio=!!outputInfo.hasAudio
              let silentRanges:Array<{start:number;end:number}>=[]
              try{if(actualHasAudio)silentRanges=await detectSilence(renderPath)}catch{/* stays empty; audio presence remains independently probed */}
              const targetSilent=Array.isArray(target.silentRanges)?target.silentRanges:[]
              const targetSilentRatio=targetSilent.reduce((n:number,z:any)=>n+Math.max(0,Number(z.end)-Number(z.start)),0)/Math.max(0.001,Number((x.evidence?.[0] as any)?.end||outputInfo.duration||1))
              const actualSilentRatio=silentRanges.reduce((n,z)=>n+Math.max(0,z.end-z.start),0)/Math.max(0.001,Number(outputInfo.duration||1))
              const audioMatch=target.hasAudio===actualHasAudio
              const silenceMatch=!target.hasAudio||Math.abs(targetSilentRatio-actualSilentRatio)<=0.25
              measurements[x.id]={measured:true,pass:audioMatch&&silenceMatch,target:{hasAudio:target.hasAudio,silentRatio:Number(targetSilentRatio.toFixed(3))},actual:{hasAudio:actualHasAudio,silentRatio:Number(actualSilentRatio.toFixed(3))},tolerance:{silentRatio:0.25},method:'ffmpeg-probe+silencedetect-output-sound',provenance:{source:'server-render-bytes',renderHash:v.renderHash,bytesHash:sha256(bytes),duration:outputInfo.duration,silentRanges}}
            }
          }
        }
        const referenceGate = jobReferenceProfile ? evaluateReferenceConformance(jobReferenceProfile, { planReference: (planRun?.result as any)?.reference ?? null, measurements }) : null
        const publishable = gate.decision === 'PASS' && contentGate.decision === 'PASS' && (!referenceGate || referenceGate.decision === 'PASS')
        results.push({ variantId: v.variantId, label: v.label, manifestHash: v.manifestHash, renderRef: v.renderRef, renderHash: v.renderHash, duration: v.duration, contactSheetRef: null, posterRef, gate, contentGate, referenceGate, publishable, ...(multi ? { multiSource: true } : {}) })
      }
      for (const r of results) {
        if (r.gate.decision !== 'PASS') console.log(`[AUTO_QC] job=${job.id} variant=${r.variantId} technical=${JSON.stringify(r.gate.reasons)} failed=${JSON.stringify((r.gate as any).checks?.filter((x:any)=>x.status !== 'PASS') ?? [])}`)
        if (r.contentGate?.decision !== 'PASS') console.log(`[AUTO_QC] job=${job.id} variant=${r.variantId} content=${JSON.stringify(r.contentGate?.reasons || [])}`)
      }
      const passing = results.filter((r) => r.gate.decision === 'PASS')
      const publishable = results.filter((r) => r.publishable)
      const lead = publishable[0] ?? passing[0]
      return {
        outputRef: (lead ?? results[0]).renderRef, outputHash: (lead ?? results[0]).renderHash,
        result: { variants: results, recommendedVariantId: lead?.variantId ?? null, passing: passing.length, publishable: publishable.length, semantic: { status: semantic.status, reason: semantic.reason } },
        wait: publishable.length ? undefined : 'QC_BLOCKED'
      }
    } finally { await rm(work, { recursive: true, force: true }); await Promise.allSettled([...sourceFiles.values()].map(source => source.cleanup())) }
  }
}}

export const autoQcExecutor: StageExecutor = createAutoQcExecutor(null)
