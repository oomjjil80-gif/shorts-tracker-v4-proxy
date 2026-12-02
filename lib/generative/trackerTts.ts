// Tracker TTS for browser-made content (Simple Production / Story Writer: senior·yasa·general·economy, shorts and longform):
// the SAME narration engine as the Longform worker (lib/generative/narration.ts) behind two short Job API calls, so a long
// script is voiced in small resumable batches and never as one giant request.
//   tts_clips    { family, format, topic?, creative, clips: [{ id, text }] } -> per clip: its cached chunks + measured seconds
//   tts_assemble { family, format, creative, refs: [chunk refs in order] }  -> ONE levelled narration (R2, presigned URL)
// The voice is the Episode's resolved Creative profile through the same function the voice preview uses, so the preview
// and the real narration are always the same voice/tone/speed. Every clip/assembly is cached: a retry pays for nothing.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sha256, sha256File, type JobBlobStore } from '../jobs/blobs.js'
import { cachedTts, inspectSavedTts, type SavedTtsClip, TtsPendingError, TtsUnknownError, TtsBudgetError, clipToWav, assembleNarration, narrationChunks, NARRATION_LOUDNORM, type TtsFn } from './narration.js'
import { creativeContentFor, creativeVoiceFor, resolveCreativeProfile, type CreativeContent, type ResolvedCreativeProfile } from './creativeProfile.js'
import { LONGFORM_VOICE_PROFILES, LONGFORM_VOICE_TONES, LONGFORM_VOICE_SPEEDS, type VoiceProfile } from './voiceProfile.js'

export class TrackerTtsError extends Error { constructor(public code: string, message: string) { super(message); this.name = 'TrackerTtsError' } }
const MAX_CLIPS = 24, MAX_CLIP_CHARS = 6000, MAX_REFS = 4000
// quote basis (same figures as the frontend usage estimate): spoken Korean ~6.2 chars/second, gpt-4o-mini-tts ~$0.015/minute
const TTS_CHARS_PER_SECOND = 6.2, TTS_USD_PER_MINUTE = 0.015
const REF = /^generative-assets\/audio\/[0-9a-f]{64}\.mp3$/, NARRATION_REF = /^generative-assets\/audio\/[0-9a-f]{64}\.m4a$/

// the narration voice of an Episode: its stored resolved profile (from creative_resolve), else the same resolver
export function trackerVoice(input: any): { content: CreativeContent; voice: VoiceProfile } {
  let content: CreativeContent
  try { content = creativeContentFor(input?.family, input?.format) } catch (e: any) { throw new TrackerTtsError('BAD_REQUEST', String(e?.message || e)) }
  const r = input?.creative?.resolved
  const valid = r && (r.voiceProfile === 'house' || (LONGFORM_VOICE_PROFILES as any)[r.voiceProfile]) && (LONGFORM_VOICE_TONES as readonly string[]).includes(r.voiceTone) && (LONGFORM_VOICE_SPEEDS as readonly number[]).includes(Number(r.voiceSpeed))
  try {
    const resolved: ResolvedCreativeProfile = valid ? { ...r, voiceSpeed: Number(r.voiceSpeed) } : resolveCreativeProfile(content, input?.creative?.requested ?? {}, String(input?.topic || '')).resolved
    return { content, voice: creativeVoiceFor(content, resolved) }
  } catch (e: any) { throw new TrackerTtsError('BAD_REQUEST', String(e?.message || e)) }
}
const stopCode = (e: any) => (e?.stop ? (/quota|credit_balance/.test(String(e?.code)) ? 'PROVIDER_BILLING' : 'PROVIDER_STOP') : 'TTS_FAILED')

export type TrackerTtsExecution = { maxCalls?: number; flightId?: string; recovered?: ReadonlyMap<string, SavedTtsClip>; retry?: ReadonlySet<string> }

export function createTrackerTts(deps: { blobs: JobBlobStore; tts: TtsFn; apiKey?: () => string; log?: (line: string) => void }) {
  const log = deps.log ?? ((l: string) => console.log(l))
  const key = () => deps.apiKey?.() ?? process.env.OPENAI_API_KEY ?? ''
  // shared by plan() and clips(): the same validation and the same chunks, so the quote always matches what will be voiced
  function parse(input: any) {
    const { voice } = trackerVoice(input)
    if (input?.forceRegenerate !== undefined && typeof input.forceRegenerate !== 'boolean') throw new TrackerTtsError('BAD_REQUEST', 'forceRegenerate must be boolean')
    if (input?.recoverUnknown !== undefined && typeof input.recoverUnknown !== 'boolean') throw new TrackerTtsError('BAD_REQUEST', 'recoverUnknown must be boolean')
    if (input?.forceRegenerate && input?.recoverUnknown) throw new TrackerTtsError('BAD_REQUEST', 'forced regeneration and recovery cannot be combined')
    const list = Array.isArray(input?.clips) ? input.clips : []
    if (!list.length || list.length > MAX_CLIPS) throw new TrackerTtsError('BAD_REQUEST', `clips must be 1..${MAX_CLIPS}`)
    const units = list.map((c: any, i: number) => {
      const text = String(c?.text || '').trim()
      if (!text || [...text].length > MAX_CLIP_CHARS) throw new TrackerTtsError('BAD_REQUEST', `clip ${i + 1}: text must be 1..${MAX_CLIP_CHARS} characters`)
      return { id: String(c?.id ?? i), chunks: narrationChunks(text) }
    })
    return { voice, units, force: input?.forceRegenerate === true }
  }
  // What a request would cost, WITHOUT calling the provider: only chunks that are not cached are paid (a forced regeneration pays
  // all of them). Identical chunks count once. calls = 0 means the request is free (cache reuse) and needs no approval.
  async function plan(input: any) {
    const { voice, units, force } = parse(input)
    const texts = [...new Set<string>(units.flatMap((u: any) => u.chunks as string[]))]
    const misses: string[] = []
    const recovered = new Map<string, SavedTtsClip>()
    const retry = new Set<string>()
    for (const text of texts) {
      if (force) { misses.push(text); continue }
      const existing = await inspectSavedTts(deps.blobs, voice, text)
      if (existing.state === 'ready') recovered.set(text, existing.clip)
      else if (existing.state === 'missing') misses.push(text)
      else if (input.recoverUnknown === true && existing.state === 'unknown' && 'canRecover' in existing) {
        retry.add(text)
        misses.push(text)
      } else {
        const pending = existing.state === 'pending'
        const code = pending ? 'TTS_IN_PROGRESS' : 'TTS_STATE_UNKNOWN'
        const reason = pending ? 'active_claim' : existing.reason
        log(`[tracker-tts] ${JSON.stringify({ step: 'lookup', voice: voice.id, code, reason })}`)
        throw new TrackerTtsError(code, pending ? '기존 음성 요청이 아직 진행 중입니다.' : '기존 요청의 저장 음성을 확인할 수 없어 이 구간의 새 호출을 보류했습니다.')
      }
    }
    const chars = misses.reduce((n, t) => n + [...t].length, 0)
    const usd = misses.length ? Math.max(0.001, Math.ceil((chars / TTS_CHARS_PER_SECOND / 60) * TTS_USD_PER_MINUTE * 1.5 * 10_000) / 10_000) : 0
    const note = retry.size
      ? '이전 음성 요청의 실제 과금 여부를 확인할 수 없습니다. 새로 만들면 같은 구간이 별도로 청구될 수 있습니다.'
      : `음성 ${misses.length}구간 새로 만들기 예상 비용(확정 단가 아님)`
    return { force, calls: misses.length, chars, usd, recovered, retry, quote: { task: input.recoverUnknown === true ? 'tts_clips_recovery' : 'tts_clips', usd, calls: misses.length, note } }
  }
  // opts.maxCalls = the paid calls the approval covers: never more provider calls than that. opts.flightId = the approval ID of a forced regeneration.
  async function clips(input: any, opts: TrackerTtsExecution = {}) {
    const { voice, units, force } = parse(input)
    const budget = opts.maxCalls === undefined ? undefined : { remaining: opts.maxCalls }
    const work = await mkdtemp(join(tmpdir(), 'tracker-tts-'))
    let calls = 0, hits = 0
    try {
      const jobs = units.flatMap((u: any, ui: number) => u.chunks.map((text: string, ci: number) => ({ ui, ci, text })))
      const done: any[] = new Array(jobs.length)
      let next = 0, failed = false
      const worker = async () => {
        try {
          while (!failed && next < jobs.length) {
            const i = next++
            const j = jobs[i]
            const saved = !force && opts.recovered?.get(j.text)
            const c = saved ? { ...saved, cache: 'HIT' as const } : await cachedTts({ blobs: deps.blobs, voice, text: j.text, tts: deps.tts, apiKey: key(), forceRegenerate: force, recoverUnknown: opts.retry?.has(j.text), budget, flightId: opts.flightId })
            if (c.cache === 'HIT') hits++; else calls++
            const { seconds } = await clipToWav(c.bytes, work, `c${i}`)
            if (!(seconds > 0)) throw new TrackerTtsError('TTS_FAILED', `clip ${j.ui + 1} has no audio`)
            done[i] = { ref: c.ref, seconds, cache: c.cache }
          }
        } catch (error) {
          failed = true
          throw error
        }
      }
      try {
        // Let current writes finish before removing the shared temporary directory.
        const outcomes = await Promise.allSettled(Array.from({ length: Math.min(4, jobs.length) }, worker))
        const rejected = outcomes.find(o => o.status === 'rejected')
        if (rejected) throw rejected.reason
      }
      catch (e: any) { if (e instanceof TrackerTtsError) throw e; if (e instanceof TtsPendingError || e instanceof TtsUnknownError || e instanceof TtsBudgetError) { log(`[tracker-tts] ${JSON.stringify({ step: 'clips', voice: voice.id, code: e.code })}`); throw new TrackerTtsError(e.code, e.message) } log(`[tracker-tts] ${JSON.stringify({ step: 'clips', voice: voice.id, ttsCalls: calls + 1, code: e?.code ?? 'TTS_FAILED' })}`); throw new TrackerTtsError(stopCode(e), e?.stop ? '음성 서비스를 지금 사용할 수 없습니다.' : '음성을 만들지 못했습니다. 다시 시도해 주세요.') }
      const out = units.map((u: any, ui: number) => {
        const chunks = jobs.map((j: any, i: number) => (j.ui === ui ? done[i] : null)).filter(Boolean)
        return { id: u.id, chunks, seconds: Number(chunks.reduce((s: number, c: any) => s + c.seconds, 0).toFixed(3)) }
      })
      log(`[tracker-tts] ${JSON.stringify({ step: 'clips', voice: voice.id, clips: units.length, chunks: jobs.length, ttsCalls: calls, cacheHits: hits })}`)
      return { voiceProfileId: voice.id, clips: out, ttsCalls: calls, cacheHits: hits }
    } finally { await rm(work, { recursive: true, force: true }) }
  }
  async function assemble(input: any) {
    const { voice } = trackerVoice(input)
    const refs: string[] = Array.isArray(input?.refs) ? input.refs.map(String) : []
    if (!refs.length || refs.length > MAX_REFS || refs.some((r) => !REF.test(r))) throw new TrackerTtsError('BAD_REQUEST', 'refs must be the chunk refs returned by tts_clips')
    const cacheKey = sha256(`narration-v1|${NARRATION_LOUDNORM}|${voice.id}|${refs.join('|')}`), cachePath = `generative-cache/narration/${cacheKey}.json`
    const sign = async (ref: string) => { const s = await deps.blobs.presign?.(ref, 60 * 60_000); if (!s) throw new TrackerTtsError('TTS_FAILED', 'playback URL unavailable'); return s }
    const hit: any = await deps.blobs.getJson(cachePath).catch(() => null)
    if (hit?.ref) { const s = await sign(hit.ref); log(`[tracker-tts] ${JSON.stringify({ step: 'assemble', cache: 'HIT', voice: voice.id })}`); return { ref: hit.ref, seconds: hit.seconds, clipsSeconds: hit.clipsSeconds, loudness: NARRATION_LOUDNORM, playbackUrl: s.url, validUntil: s.validUntil, cache: 'HIT' } }
    const work = await mkdtemp(join(tmpdir(), 'tracker-narration-'))
    try {
      const wavs: string[] = []; let total = 0
      for (const [i, ref] of refs.entries()) {
        const bytes = await deps.blobs.getBytes(ref)
        if (!bytes) throw new TrackerTtsError('BAD_REQUEST', `chunk ${i + 1} is missing; make the clips again`)
        const w = await clipToWav(bytes, work, `n${i}`); wavs.push(w.wav); total += w.seconds
      }
      const clipsSeconds = Number(total.toFixed(3)), out = join(work, 'narration.m4a')
      let seconds: number
      try { seconds = await assembleNarration({ wavs, dir: work, out, totalSeconds: clipsSeconds }) } catch (e: any) { throw new TrackerTtsError('TTS_FAILED', String(e?.message || e).slice(0, 200)) }
      const ref = `generative-assets/audio/${await sha256File(out)}.m4a`
      await deps.blobs.putFile(ref, out, 'audio/mp4')
      await deps.blobs.putJson(cachePath, { ref, seconds, clipsSeconds, voiceProfileId: voice.id, chunks: refs.length }, { overwrite: true })
      const s = await sign(ref)
      log(`[tracker-tts] ${JSON.stringify({ step: 'assemble', cache: 'MISS', voice: voice.id, chunks: refs.length, seconds })}`)
      return { ref, seconds, clipsSeconds, loudness: NARRATION_LOUDNORM, playbackUrl: s.url, validUntil: s.validUntil, cache: 'MISS' }
    } finally { await rm(work, { recursive: true, force: true }) }
  }
  // the assembled narration (only the .m4a refs tts_assemble makes)
  async function audio(ref: string) {
    if (!NARRATION_REF.test(ref)) throw new TrackerTtsError('BAD_REQUEST', 'ref must be a narration returned by tts_assemble')
    const bytes = await deps.blobs.getBytes(ref)
    if (!bytes) throw new TrackerTtsError('NOT_FOUND', 'narration not found; make it again')
    return bytes
  }
  return { plan, clips, assemble, audio }
}
