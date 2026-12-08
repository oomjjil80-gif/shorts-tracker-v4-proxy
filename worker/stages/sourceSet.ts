import type { RecipeRef } from '../../lib/jobs/recipeRef.js'
import type { SourceAnalysis } from '../../lib/media/analyze.js'
import { PLAN_LIMITS, presentationComplete, toJobPlan, validateVariant, type VariantSpec } from '../../lib/media/plan.js'
import { canonicalize, sourceRangeToOutputRanges } from '../../lib/tracker-core/renderManifest.js'
import { sha256 } from '../../lib/jobs/blobs.js'
import { StageError } from '../types.js'

export type SourceSetAnalysis = {
  schema: 'source-set-analysis/1'
  sources: SourceAnalysis[]
  keyframeSheetRef: string
  recipeRef: RecipeRef
}

const round = (n: number) => Math.round(n * 1000) / 1000

// One editorial timeline in declared source order. Offsets never become render seek times.
export function sourceTimeline(sources: SourceAnalysis[]) {
  if (sources.length < 2 || sources.length > 4 || new Set(sources.map(s => s.sourceAssetId)).size !== sources.length ||
      sources.some(s => s.schema !== 'source-analysis/1' || !s.sha256 || !Number.isFinite(s.media.duration) || s.media.duration <= 0)) {
    throw new StageError('ANALYSIS_INVALID', 'invalid source set analysis')
  }
  let duration = 0
  const entries = sources.map(source => {
    const start = duration
    duration = round(duration + source.media.duration)
    return { source, start, end: duration }
  })
  const ranges = <T extends { start: number; end: number }>(read: (s: SourceAnalysis) => T[]) =>
    entries.flatMap(({ source, start }) => read(source).map(r => ({ ...r, start: round(start + r.start), end: round(start + r.end) })))
  const points = <T extends { t: number }>(read: (s: SourceAnalysis) => T[]) =>
    entries.flatMap(({ source, start }) => read(source).map(p => ({ ...p, t: round(start + p.t) })))
  const allSilent = sources.every(s => s.audio.intentionallySilent)
  const analysis: SourceAnalysis = {
    ...sources[0],
    sourceAssetId: 'src_set_' + sha256(canonicalize(sources)).slice(0, 32),
    sha256: sha256(canonicalize(sources.map(s => [s.sourceAssetId, s.sha256]))),
    media: { ...sources[0].media, duration, hasAudio: sources.some(s => s.media.hasAudio) },
    scenes: ranges(s => s.scenes), highlights: ranges(s => s.highlights), usable: ranges(s => s.usable),
    timeline: Array.from({ length: Math.ceil(duration) }, (_, t) => {
      const entry = entries.find(e => t >= e.start && t < e.end)!
      const sample = entry.source.timeline[Math.floor(t - entry.start)]
      return { t, visual: sample?.visual ?? 0, audioDb: sample?.audioDb ?? null }
    }), motionPeaks: points(s => s.motionPeaks ?? []),
    ranges: { black: ranges(s => s.ranges.black), freeze: ranges(s => s.ranges.freeze), silent: ranges(s => s.ranges.silent) },
    audio: { intentionallySilent: allSilent, silentRatio: null }
  }
  return { entries, analysis }
}

export function sourceSetPlan(report: SourceSetAnalysis, v: VariantSpec) {
  const { sources, recipeRef } = report
  const { entries, analysis } = sourceTimeline(sources)
  const beats = v.beats.flatMap(beat => entries.flatMap(({ source, start, end }) => {
    const from = Math.max(beat.trimStart, start), to = Math.min(beat.trimEnd, end)
    if (to <= from) return []
    return [{ ...beat, sourceAssetId: source.sourceAssetId, trimStart: round(from - start), trimEnd: round(to - start) }]
  }))
  if (v.cleanEdgeCrop || beats.length > PLAN_LIMITS.maxBeats || beats.some(b => b.trimEnd - b.trimStart < PLAN_LIMITS.minBeatSeconds - 1e-6) ||
      new Set(beats.map(b => b.sourceAssetId)).size !== sources.length ||
      validateVariant(v, analysis).length || !presentationComplete(v)) return null

  let clock = 0
  const segments = v.beats.map(beat => {
    const duration = beat.trimEnd - beat.trimStart
    const out = { ...beat, start: clock, duration }
    clock += duration
    return out
  })
  const { variantPlan, ...base } = toJobPlan(sources[0].sourceAssetId, v)
  const { cleanEdgeCrop: _crop, ...presentation } = variantPlan
  // Cues are mapped once in combined-source time. The compiler and narrator then use output time.
  const inOutput = <T extends Record<string, unknown>>(events: T[]) => events.flatMap(event =>
    sourceRangeToOutputRanges(segments, Number(event.start), Number(event.end)).map(span => ({ ...event, ...span })))
  const subtitle = inOutput(v.events ?? [])
  const voice = inOutput(v.voiceoverLines ?? []).sort((a, b) => a.start - b.start)
  if (v.audioMode === 'dub' && !voice.length) return null
  return {
    ...base, recipeRef, sourceAssetIds: sources.map(s => s.sourceAssetId),
    variantPlan: {
      ...presentation, beats, events: subtitle, plansTimeDomain: 'output' as const,
      effectCaptions: inOutput(v.effectCaptions ?? []), timeDomain: 'output' as const,
      callouts: inOutput(v.callouts ?? []),
      ...(variantPlan.voiceover ? { voiceover: { ...variantPlan.voiceover, lines: voice, timeDomain: 'output' as const } } : {})
    }
  }
}
