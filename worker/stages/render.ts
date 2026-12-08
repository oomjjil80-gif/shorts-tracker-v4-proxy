import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadSourceRights, rightsAllowPublication } from '../../lib/jobs/sourcePublication.js'
import { sha256 } from '../../lib/jobs/blobs.js'
import { probe } from '../../lib/media/ffmpeg.js'
import { applyCleanEdgeCrop, detectSourceFraming } from '../../lib/media/framing.js'
import { cutSourceIds, renderPayload, UnsupportedManifestError, type RenderSourceFile } from '../../lib/media/render.js'
import { StageError, type StageExecutor } from '../types.js'
import { COMMON_SHORTS_SCREEN_DNA, filterGraphSha256, renderVideoFilters, type RenderGeometryReceipt } from '../../lib/media/screenDna.js'
import { estimateSourceSetNarrationUsd, resolveSourceShortsNarration } from './sourceNarration.js'
import { profileFeatures, type FeatureResolver } from '../modules/features.js'
import type { assFromPayload } from '../../lib/media/ass.js'
import type { openAiTts } from '../../lib/generative/providers.js'

type CompiledForRender = { planRef?: string; variantId: string; label: string; manifestHash: string; manifestRef: string; gate: { decision: string }; identity: any[] }

// P0 production jobs that were already parked at RENDER before P1 was deployed have the old single-manifest
// COMPILE result shape (outputRef/outputHash + result.gate), while P1 COMPILE stores result.variants[]. Keep those
// durable jobs renderable instead of forcing a recompile or silently abandoning them.
export function compiledVariantsFromRun(compile: any): CompiledForRender[] {
  const variants = compile?.result?.variants
  if (Array.isArray(variants) && variants.length) return variants as CompiledForRender[]
  if (compile?.outputRef && compile?.outputHash && compile?.result?.gate) {
    return [{
      variantId: 'v1', label: '추천', manifestHash: String(compile.outputHash), manifestRef: String(compile.outputRef),
      gate: compile.result.gate, identity: Array.isArray(compile.result.identity) ? compile.result.identity : []
    }]
  }
  return []
}

// RENDER: each compile-PASS variant is rendered ONCE at final quality (1080x1920 H.264/AAC MP4, faststart) straight
// from its immutable RenderManifest + the Registry-verified source file. Choosing a variant later promotes that same file.
// Feature modules inside this stage, in order: TTS (General Shorts narration) -> CAPTION (overlay) -> SOUND (source audio +
// narration mix only) -> RENDER. SOUND is the only consumer of the narration, so without SOUND no TTS is called.
export type RenderDeps = { features?: FeatureResolver; narration?: typeof resolveSourceShortsNarration; tts?: typeof openAiTts; apiKey?: string; caption?: typeof assFromPayload }
export const createRenderExecutor = (deps: RenderDeps = {}): StageExecutor => ({
  stage: 'RENDER',
  estimateUsd: () => 0,
  inputHash: (job) => sha256(`render|v2|${job.id}|${job.planRev}`),
  async run({ job, attempt, blobs, previous, resolveSourceAsset, resolveSourceFile, signal, costSoFar }) {
    const compile = await previous('COMPILE')
    const compiled = compiledVariantsFromRun(compile)
    if (!compiled.length) throw new StageError('COMPILE_MISSING', 'RENDER requires a completed COMPILE stage')
    const todo = compiled.filter((v) => v.gate?.decision === 'PASS')
    if (!todo.length) throw new StageError('NO_RENDERABLE_VARIANT', 'no variant passed the compile gate')

    // Optional General Shorts narration is resolved here, after COMPILE has passed.
    // This preserves the durable source_shorts stage contract and caches the paid TTS bytes before ffmpeg rendering.
    const features = (deps.features ?? profileFeatures)(job)
    const needsNarration = features.has('SOUND') && features.has('TTS')
    if (needsNarration && job.profile === 'source_shorts') {
      const sourceSetVariants = todo.filter(variant => variant.identity.length > 1)
      const quotes = await Promise.all(sourceSetVariants.map(variant => estimateSourceSetNarrationUsd(blobs, variant.planRef)))
      const dubbingUsd = quotes.reduce((total, amount) => total + amount, 0)
      if (dubbingUsd > 0) {
        const costs = await costSoFar?.()
        const spentUsd = Math.max(job.spentUsd, (costs?.confirmed ?? 0) + (costs?.unconfirmed ?? 0))
        if (!(spentUsd + dubbingUsd <= job.budgetUsd))
          return { wait: 'BUDGET', result: { budget: { spentUsd, dubbingUsd, budgetUsd: job.budgetUsd } } }
      }
    }
    const narrationFor = (planRef: string | null) => needsNarration
      ? (deps.narration ?? resolveSourceShortsNarration)({ job: { ...job, planRef }, blobs, signal, ...(deps.tts ? { tts: deps.tts } : {}), ...(deps.apiKey ? { apiKey: deps.apiKey } : {}) })
      : null

    const singleNarration = todo.every(v => v.identity.length <= 1) ? await narrationFor(job.planRef) : null
    const asset = await resolveSourceAsset(job.sourceAssetId)
    const file = await resolveSourceFile(asset)
    const work = await mkdtemp(join(tmpdir(), 'tracker-render-'))
    // 06 multi-source: files of the OTHER registry sources a manifest's cuts use (resolved lazily, cleaned up in finally)
    const extra = new Map<string, { asset: any; file: { path: string; cleanup: () => Promise<void> }; render: RenderSourceFile; size: { width: number; height: number } }>()
    try {
      const info = await probe(file.path)
      if (!(Number(info.width) > 0 && Number(info.height) > 0)) throw new StageError('SOURCE_UNDECODABLE', 'source dimensions are missing')
      const sourceSize = { width: Number(info.width), height: Number(info.height) }
      // Deterministic source normalization: if a nominally vertical upload contains the real picture inside persistent
      // black title/padding bands, remove those bands and use a blurred 9:16 fill. It is derived only from verified bytes.
      const baseFraming = await detectSourceFraming(file.path)
      const out: any[] = []
      for (const v of todo) {
        if (signal.aborted) throw new Error('aborted')
        const manifest: any = await blobs.getJson(v.manifestRef)
        if (!manifest || manifest.manifestHash !== v.manifestHash) throw new StageError('MANIFEST_MISSING', `manifest blob not found or altered: ${v.manifestRef}`)
        const sourceFraming = applyCleanEdgeCrop(baseFraming, sourceSize, manifest.payload?.sourceCleanEdgeCrop)
        const cutIds = cutSourceIds(manifest.payload)
        const multi = cutIds.some((id) => id && id !== job.sourceAssetId)
        let sources: Record<string, RenderSourceFile> | undefined
        if (multi) {
          sources = { [job.sourceAssetId]: { file: file.path, hasAudio: info.hasAudio, framing: sourceFraming } }
          for (const id of new Set(cutIds)) {
            if (!id || !rightsAllowPublication(await loadSourceRights(blobs, job.workspaceId, id))) {
              throw new StageError('SOURCE_RIGHTS_REQUIRED', 'every CUT source requires publication rights')
            }
            if (sources[id]) continue
            if (!extra.has(id)) {
              let a: any
              try { a = await resolveSourceAsset(id) } catch (e: any) { throw new StageError(e?.code === 'SOURCE_ASSET_NOT_FOUND' ? 'SOURCE_ASSET_NOT_FOUND' : 'SOURCE_LOOKUP_FAILED', String(e?.message || e), e?.code !== 'SOURCE_ASSET_NOT_FOUND') }
              const f = await resolveSourceFile(a)
              const pi = await probe(f.path)
              if (!(Number(pi.width) > 0 && Number(pi.height) > 0)) { await f.cleanup(); throw new StageError('SOURCE_UNDECODABLE', `source ${id} dimensions are missing`) }
              const size = { width: Number(pi.width), height: Number(pi.height) }
              extra.set(id, { asset: a, file: f, size, render: { file: f.path, hasAudio: pi.hasAudio, framing: applyCleanEdgeCrop(await detectSourceFraming(f.path), size, manifest.payload?.sourceCleanEdgeCrop) } })
            }
            sources[id] = extra.get(id)!.render
          }
          // each identity entry must match ITS OWN registry source (job primary or a resolved extra), never another's
          const registry = new Map<string, any>([[job.sourceAssetId, asset], ...[...extra].map(([k, e]) => [k, e.asset] as [string, any])])
          for (const id of manifest.identity || []) {
            const reg = registry.get(id.sourceAssetId)
            if (!reg || (id.sha256 && reg.sha256 && id.sha256 !== reg.sha256)) throw new StageError('SOURCE_IDENTITY_MISMATCH', `manifest source ${id.sourceAssetId} differs from the registry`)
          }
        } else {
          for (const id of manifest.identity || []) if (id.sha256 && asset.sha256 && id.sha256 !== asset.sha256) throw new StageError('SOURCE_IDENTITY_MISMATCH', 'manifest source sha256 differs from the registry')
        }
        const narration = multi ? await narrationFor(v.planRef ?? null) : singleNarration
        const voiceoverRef = narration?.ref || ''
        const sourceMixVolume = narration?.sourceVolume
        const voiceMixVolume = narration?.voiceVolume
        let voiceoverFile: string | null = null
        if (voiceoverRef) {
          if (!voiceoverRef.startsWith('source-shorts-assets/audio/')) throw new StageError('VOICEOVER_REF_INVALID', 'source Shorts voiceover ref is invalid')
          const voiceBytes = await blobs.getBytes(voiceoverRef)
          if (!voiceBytes) throw new StageError('VOICEOVER_MISSING', 'source Shorts voiceover bytes are missing')
          voiceoverFile = join(work, 'voiceover.wav')
          await writeFile(voiceoverFile, voiceBytes)
        }
        const dir = join(work, v.variantId)
        const outPath = join(dir, 'final.mp4')
        let r
        try { r = await renderPayload(manifest.payload, { sourceFile: file.path, sourceHasAudio: info.hasAudio, workDir: dir, outPath, signal, sourceFraming, voiceoverFile, sourceMixVolume, voiceMixVolume, ...(sources ? { sources } : {}), ...(features.has('CAPTION') ? (deps.caption ? { caption: deps.caption } : {}) : { caption: null }) }) }
        catch (e: any) { throw e instanceof UnsupportedManifestError ? new StageError('MANIFEST_UNSUPPORTED', e.message) : e }
        const bytes = await readFile(outPath)
        const renderHash = sha256(bytes)
        const stored = await blobs.putBytes(`renders/${renderHash}.mp4`, bytes, 'video/mp4')
        const rInfo = await probe(outPath)
        // Screen DNA execution receipt: the exact graph this attempt ran, bound to its manifest, source and output bytes.
        // composer: who executed the Common Screen DNA geometry — ASSET (pre-composed source) or this RENDER (raw source).
        const geometryReceipt: RenderGeometryReceipt = { schema: 'screen-dna-receipt/1', stage: 'RENDER', jobId: job.id, attempt, contract: COMMON_SHORTS_SCREEN_DNA, composer: manifest.payload?.editorialPlan?.profile === 'wisdom-v1' ? 'asset' : 'render', manifestHash: v.manifestHash, sourceSha256: String(asset.sha256 ?? ''), sourceWidth: info.width, sourceHeight: info.height, filterGraphSha256: filterGraphSha256(r.filterGraph), videoFilters: renderVideoFilters(r.filterGraph), renderHash,
          ...(sources ? { cutSources: cutIds.map(id => ({ id: id!, sha256: String(id === job.sourceAssetId ? asset.sha256 : extra.get(id!)!.asset.sha256) })) } : {}) }
        out.push({ variantId: v.variantId, label: v.label, manifestHash: v.manifestHash, manifestRef: v.manifestRef, renderRef: stored.path, renderHash, bytes: bytes.length, duration: rInfo.duration, overlayEvents: r.overlayEvents, assSha256: r.assPath ? sha256(r.ass) : null, sourceFraming, geometryReceipt,
          ...(sources ? { sourceFramings: Object.fromEntries(Object.entries(sources).map(([id, source]) => [id, source.framing])), planRef: v.planRef } : {}),
          voiceover: voiceoverFile ? { ref: voiceoverRef, sourceVolume: Number.isFinite(sourceMixVolume) ? sourceMixVolume : 0.24, voiceVolume: Number.isFinite(voiceMixVolume) ? voiceMixVolume : 1 } : null })
      }
      return { outputRef: out[0].renderRef, outputHash: out[0].renderHash, result: { variants: out, sourceFraming: out[0]?.sourceFraming ?? baseFraming }, provider: 'ffmpeg', model: 'libx264+libass' }
    } finally { await rm(work, { recursive: true, force: true }); await file.cleanup(); for (const e of extra.values()) await e.file.cleanup().catch(() => {}) }
  }
})
export const renderExecutor: StageExecutor = createRenderExecutor()
