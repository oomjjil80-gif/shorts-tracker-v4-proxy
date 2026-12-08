import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { analyzeSourceFile } from '../../lib/media/analyze.js'
import { putAddressed, sha256 } from '../../lib/jobs/blobs.js'
import { canonicalize } from '../../lib/tracker-core/renderManifest.js'
import { SOURCE_SET_PREFIX, validSourceSet, type SourceSetInput } from '../../lib/jobs/sourceSet.js'
import { loadSourceRights, rightsAllowPublication } from '../../lib/jobs/sourcePublication.js'
import { type SourceSetAnalysis } from './sourceSet.js'
import { keyframeSheet, runOk } from '../../lib/media/ffmpeg.js'
import { FONTS_DIR } from '../../lib/media/ass.js'
import { StageError, type StageContext, type StageExecutor } from '../types.js'

async function analyzeSet(ctx: StageContext) {
  const { job, blobs, resolveSourceAsset, resolveSourceFile, signal } = ctx
  const input = await blobs.getJson<SourceSetInput>(job.planRef!)
  if (job.profile !== 'source_shorts' || input?.schema !== 'source-set-input/1' ||
      input.workspaceId !== job.workspaceId || !validSourceSet(input.sourceAssetIds, job.sourceAssetId)) {
    throw new StageError('PLAN_INVALID', 'invalid registered source set')
  }
  const work = await mkdtemp(join(tmpdir(), 'tracker-source-set-'))
  try {
    const sources: SourceSetAnalysis['sources'] = []
    const sheets: string[] = []
    let clock = 0
    for (const id of input.sourceAssetIds) {
      signal.throwIfAborted()
      if (!rightsAllowPublication(await loadSourceRights(blobs, job.workspaceId, id))) {
        throw new StageError('SOURCE_RIGHTS_REQUIRED', 'every source requires publication rights')
      }
      const asset = await resolveSourceAsset(id)
      if (asset.sourceAssetId !== id || !asset.sha256 || asset.sha256 !== input.sha256BySource?.[id]) throw new StageError('SOURCE_IDENTITY_MISMATCH', 'source has no Registry identity')
      const file = await resolveSourceFile(asset)
      try {
        const report = await analyzeSourceFile(file.path, { sourceAssetId: id, sha256: asset.sha256 })
        if (!report.usable.length) throw new StageError('SOURCE_NOT_USABLE', 'one source has no usable range')
        const sheet = join(work, `source-${sheets.length}.jpg`)
        await keyframeSheet(file.path, sheet, {
          duration: report.media.duration, fontFile: join(FONTS_DIR, 'NotoSansKR_700Bold.ttf'), maxTiles: 8, offsetSeconds: clock
        })
        sources.push(report)
        sheets.push(sheet)
        clock = Math.round((clock + report.media.duration) * 1000) / 1000
      } finally { await file.cleanup() }
    }
    const output = join(work, 'keyframes.jpg')
    const inputs = sheets.flatMap(path => ['-i', path])
    const pad = sheets.map((_, i) => `[${i}:v]pad=1476:ih:0:0:color=0x202020[s${i}]`).join(';')
    const stack = sheets.map((_, i) => `[s${i}]`).join('') + `vstack=inputs=${sheets.length}`
    await runOk(['-y', ...inputs, '-filter_complex', `${pad};${stack}`, '-frames:v', '1', output], { signal })
    const bytes = await readFile(output)
    const keyframeSheetRef = (await blobs.putBytes(`analysis/keyframes/${sha256(bytes)}.jpg`, bytes, 'image/jpeg')).path
    const report: SourceSetAnalysis = { schema: 'source-set-analysis/1', sources, keyframeSheetRef, recipeRef: input.recipeRef }
    const stored = await putAddressed(blobs, 'analysis', report)
    return { outputRef: stored.path, outputHash: stored.sha256, result: { sourceAssetIds: input.sourceAssetIds, keyframeSheetRef }, provider: 'ffmpeg', model: 'ffmpeg-signals@1' }
  } finally { await rm(work, { recursive: true, force: true }) }
}

// ANALYZE: measure the registered source (scenes, per-second activity/audio, dead ranges, highlight windows).
// Output is a machine-readable source-analysis/1 blob, content-addressed; nothing is "described" in prose.
export const analyzeExecutor: StageExecutor = {
  stage: 'ANALYZE',
  estimateUsd: () => 0,
  inputHash: job => sha256(`analyze|${job.sourceAssetId}${job.planRef?.startsWith(SOURCE_SET_PREFIX) ? `|${job.planRef}` : ''}`),
  async run(ctx) {
    const { job, blobs, resolveSourceAsset, resolveSourceFile, signal } = ctx
    if (job.planRef?.startsWith(SOURCE_SET_PREFIX)) return analyzeSet(ctx)
    let asset
    try { asset = await resolveSourceAsset(job.sourceAssetId) }
    catch (e: any) { throw new StageError(e?.code === 'SOURCE_ASSET_NOT_FOUND' ? 'SOURCE_ASSET_NOT_FOUND' : 'SOURCE_LOOKUP_FAILED', String(e?.message || e), e?.code !== 'SOURCE_ASSET_NOT_FOUND') }
    const file = await resolveSourceFile(asset)
    const work = await mkdtemp(join(tmpdir(), 'tracker-analyze-'))
    try {
      if (signal.aborted) throw new Error('aborted')
      let analysis
      try { analysis = await analyzeSourceFile(file.path, { sourceAssetId: asset.sourceAssetId, sha256: asset.sha256 ?? null }) }
      catch (e: any) { throw new StageError('SOURCE_UNDECODABLE', String(e?.message || e)) }
      if (!analysis.usable.length) throw new StageError('SOURCE_NOT_USABLE', 'no usable (non-black) range in the source')
      // Timestamped keyframe sheet for the semantic story review in PLAN (a story cannot be judged from numbers alone).
      let keyframeSheetRef: string | null = null
      try {
        const kPath = join(work, 'keyframes.jpg')
        await keyframeSheet(file.path, kPath, { duration: analysis.media.duration, fontFile: join(FONTS_DIR, 'NotoSansKR_700Bold.ttf') })
        const bytes = await readFile(kPath); keyframeSheetRef = (await blobs.putBytes(`analysis/keyframes/${sha256(bytes)}.jpg`, bytes, 'image/jpeg')).path
      } catch { /* optional: PLAN then records semantic status 'failed' (no keyframes) */ }
      const stored = await putAddressed(blobs, 'analysis', analysis)
      return {
        outputRef: stored.path, outputHash: sha256(canonicalize(analysis)),
        result: { analysisRef: stored.path, contactSheetRef: null, keyframeSheetRef, summary: { duration: analysis.media.duration, scenes: analysis.scenes.length, highlights: analysis.highlights.length, usableSeconds: analysis.usable.reduce((s, r) => s + r.end - r.start, 0), hasAudio: analysis.media.hasAudio } },
        provider: 'ffmpeg', model: `${analysis.analyzer.name}@${analysis.analyzer.version}`
      }
    } finally { await rm(work, { recursive: true, force: true }); await file.cleanup() }
  }
}
