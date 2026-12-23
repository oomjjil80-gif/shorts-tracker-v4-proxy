import type { Request, Response } from 'express'
import { isInternalAiCall, aiDirectBlocked } from '../lib/generative/internalCall.js'
import { Readable } from 'node:stream'
import { runVisualDirector } from '../lib/visualDirectorCore.js'
import { get, presign as presignObject, storageBackend } from '../lib/objectStorage.js'
import { collectSource } from '../lib/sourceCollector.js'
import { getSourceAsset, listSourceAssets } from '../lib/sourceAssetRegistry.js'
import { extractSourceFrame, extractSourceFrames, extractSourceContactSheet, parseSecondsList } from '../lib/sourceFrames.js'
import { ingestReferenceBytes } from '../lib/reference/ingest.js'
import { analyzeRegisteredReference } from '../lib/reference/serverPipeline.js'
import { YASA_STORY_DNA_SCHEMA, validateYasaStoryDna, yasaPlanInstructions, yasaScriptBrief, checkYasaScript, isYasa, yasaFormatOf } from '../lib/story/yasaStoryDna.js'

export function setCors(req: Request, res: Response) {
  const origin = String(req.headers.origin || '')
  const configuredOrigin = String(process.env.TRACKER_WEB_ORIGIN || '').trim().replace(/\/$/, '')
  const allowed =
    (configuredOrigin !== '' && origin === configuredOrigin) ||
    /^http:\/\/localhost(?::\d+)?$/i.test(origin) ||
    /^http:\/\/127\.0\.0\.1(?::\d+)?$/i.test(origin) ||
    /^https:\/\/tracker\.vercel\.app$/i.test(origin) ||
    /^https:\/\/shorts-production-tracker\.vercel\.app$/i.test(origin) ||
    /^https:\/\/shorts-production-tracker-[a-z0-9-]+\.vercel\.app$/i.test(origin)
  if (allowed) {
    res.setHeader('Access-Control-Allow-Origin', origin)
    res.setHeader('Vary', 'Origin')
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept, X-Sync-Key')
}


async function makeSourcePlaybackUrl(pathname:string){
  if(!pathname.startsWith('source-collector/')) throw new Error('invalid source path')
  const signed=await presignObject(pathname,60*60*1000)
  if(!signed) throw new Error('source playback URL unavailable')
  return {playbackUrl:signed.url,validUntil:signed.validUntil}
}

const LONGFORM_CHAPTER_SCHEMA = {
  type:'object',
  additionalProperties:false,
  required:['title','hook','targetMinutes','chapters','ending','shortsSpinOff','warnings'],
  properties:{
    title:{type:'string'},
    hook:{type:'string'},
    targetMinutes:{type:'integer'},
    chapters:{
      type:'array',
      minItems:1,
      maxItems:1,
      items:{
        type:'object',
        additionalProperties:false,
        required:['chapterNo','title','purpose','segments'],
        properties:{
          chapterNo:{type:'integer'},
          title:{type:'string'},
          purpose:{type:'string'},
          segments:{
            type:'array',
            items:{
              type:'object',
              additionalProperties:false,
              required:['speaker','text','visualHint','factStatus'],
              properties:{
                speaker:{type:'string'},
                text:{type:'string'},
                visualHint:{type:'string'},
                factStatus:{type:'string',enum:['verified','interpretation','verify_before_publish']}
              }
            }
          }
        }
      }
    },
    ending:{
      type:'object',
      additionalProperties:false,
      required:['speaker','text'],
      properties:{speaker:{type:'string'},text:{type:'string'}}
    },
    shortsSpinOff:{type:'array',items:{type:'string'}},
    warnings:{type:'array',items:{type:'string'}}
  }
} as const

const STORY_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['seriesType', 'title', 'subject', 'hook', 'summary', 'cutCountSuggested', 'cuts', 'imageStyleNote', 'warnings'],
  properties: {
    seriesType: { type: 'string' },
    title: { type: 'string' },
    subject: { type: 'string' },
    hook: { type: 'string' },
    summary: { type: 'string' },
    cutCountSuggested: { type: 'integer', minimum: 1, maximum: 30 },
    imageStyleNote: { type: 'string' },
    warnings: { type: 'array', items: { type: 'string' } },
    cuts: {
      type: 'array', minItems: 1, maxItems: 30,
      items: {
        type: 'object', additionalProperties: false,
        required: ['purpose', 'situation', 'narration', 'directorNote', 'imagePrompt', 'dialogueLines'],
        properties: {
          purpose: { type: 'string' },
          situation: { type: 'string' },
          narration: { type: 'string' },
          directorNote: { type: 'string' },
          imagePrompt: { type: 'string' },
          dialogueLines: {
            type: 'array',
            items: {
              type: 'object', additionalProperties: false,
              required: ['speaker', 'text', 'voice'],
              properties: {
                speaker: { type: 'string' },
                text: { type: 'string' },
                voice: { type: 'string' }
              }
            }
          }
        }
      }
    }
  }
}

function systemPrompt(seriesType: string, targetSeconds: number, targetCutCount: number, imageStyleNote: string) {
  const rules: Record<string, string> = {
    general_issue: '한국어 쇼츠용 시사/일반 이슈. 첫 1~2초 훅을 강하게 만들되 사실과 추측을 섞지 말고 과장된 단정을 피한다.',
    horror: '한국어 괴담 쇼츠. 초반 불안감, 정보 지연, 후반 반전 또는 여운을 만든다.',
    two_year_intern: '두살인턴 IP. 2살 외형과 달관한 직장인 사고방식의 부조화가 핵심이며 과장된 아기말은 사용하지 않는다.',
    freeform: '한국어 자유형 쇼츠. 입력 소재에 가장 적합한 구조를 선택한다.'
  }
  return [
    '당신은 Shorts Production Tracker의 Story Writer다.',
    rules[seriesType] || rules.freeform,
    `목표 길이 ${targetSeconds}초, 목표 CUT ${targetCutCount}개.`,
    '각 CUT의 narration은 실제 TTS에 바로 사용할 수 있는 자연스러운 한국어로 작성한다.',
    'imagePrompt는 이미지 생성 모델이 이해할 수 있는 구체적인 장면 지시로 작성하고 이미지 안 텍스트는 금지한다.',
    `전체 이미지 스타일 참고: ${imageStyleNote || '일관된 9:16 쇼츠 비주얼'}.`,
    '반드시 지정된 JSON schema만 출력한다.'
  ].join('\n')
}

// one OpenAI Responses call with a strict JSON schema (the same call the story tasks already make)
async function openAiJson(o: { model: string; instructions?: string; input: string; name: string; schema: any; reasoning?: string }) {
  const payload: any = { model: o.model, input: o.input, text: { format: { type: 'json_schema', name: o.name, strict: true, schema: o.schema } } }
  if (o.instructions) payload.instructions = o.instructions
  if (o.reasoning) payload.reasoning = { effort: o.reasoning }
  const response = await fetch('https://api.openai.com/v1/responses', { method: 'POST', headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify(payload) })
  const raw = await response.text()
  let data: any = {}
  try { data = raw ? JSON.parse(raw) : {} } catch {}
  if (!response.ok) return { ok: false as const, status: response.status, error: data?.error?.message || raw || 'OpenAI API request failed' }
  const out = extractText(data)
  if (!out) return { ok: false as const, status: 502, error: 'OpenAI response had no text output' }
  try { return { ok: true as const, json: JSON.parse(out), data } } catch { return { ok: false as const, status: 502, error: 'OpenAI returned invalid JSON' } }
}

function extractText(data: any) {
  if (typeof data?.output_text === 'string') return data.output_text
  for (const item of data?.output || []) {
    for (const content of item?.content || []) {
      if (typeof content?.text === 'string') return content.text
    }
  }
  return ''
}

// ---- Vercel -> Railway forwarding for the paid-call approval chain -------------------------------------------------------
// Single-use approvals, approval-bound flights (TTS / MASTER image) and the result recovery all live in the shared object store.
// Only the Railway API process is connected to R2 (same address as the /api/sync rewrite and /api/sync-health); the Vercel function
// falls back to the suspended Blob store and fails with 500. So when this handler runs on Vercel, requests of that chain are
// forwarded UNCHANGED (same method, query/body, X-Sync-Key) to the existing Railway /api/story and the answer is relayed verbatim.
// Never executed locally on Vercel; never retried (an unclear outcome must not be repeated); a loop guard header stops re-forwarding.
export const RAILWAY_API_BASE = 'https://tracker-api-continuity-production.up.railway.app'
export const FORWARDED_HEADER = 'x-tracker-forwarded'
const FORWARD_TIMEOUT_MS = 170_000 // just under the function's maxDuration (180 s)
const RAILWAY_TASKS = new Set(['tts_clips', 'tts_assemble', 'tts_audio', 'source_playback', 'job_voice_preview', 'longform_voice_preview'])
export const isRailwayTask = (taskType: unknown): boolean => typeof taskType === 'string' && (RAILWAY_TASKS.has(taskType) || taskType.startsWith('cardnews_'))
// On Vercel EVERY request of this chain is forwarded, whatever headers the caller sends: an external client can set x-tracker-forwarded
// itself, so that header must never decide whether the local (storage-less) handler runs. Loops cannot happen: only the Vercel function
// forwards (VERCEL === '1'); the Railway process and local runs never do. The header is only informational for the Railway side.
// Legacy mobile clients still use the Vercel URL. Route its production
// storage users to the SAME R2-backed handler, not a second Blob-backed copy.
// Keep preview source registry isolation (VERCEL_ENV=preview) unchanged.
const R2_STORY_TASKS = new Set(['reference_ingest', 'creative_resolve', 'promise_lock', 'promise_final_check', 'source_collect', 'source_asset', 'source_latest', 'source_download', 'source_frame', 'source_frames', 'source_contact_sheet'])
export function shouldForwardToRailway(_req: Request, taskType: unknown): boolean {
  if (process.env.VERCEL !== '1') return false
  return isRailwayTask(taskType) || (process.env.VERCEL_ENV !== 'preview' && typeof taskType === 'string' && (R2_STORY_TASKS.has(taskType) || taskType.startsWith('job_')))
}
export async function forwardToRailway(req: Request, res: Response, o: { timeoutMs?: number } = {}) {
  res.setHeader('Cache-Control', 'private, no-store')
  const key = String(req.headers['x-sync-key'] || '')
  const headers: Record<string, string> = { Accept: String(req.headers.accept || 'application/json'), [FORWARDED_HEADER]: 'vercel', ...(key ? { 'X-Sync-Key': key } : {}) }
  const origin = String(req.headers.origin || '')
  if (origin) headers.Origin = origin
  let url = `${RAILWAY_API_BASE}/api/story`, body: string | undefined
  if (req.method === 'GET') {
    const q = new URLSearchParams()
    for (const [k, v] of Object.entries((req.query || {}) as Record<string, unknown>)) for (const x of Array.isArray(v) ? v : [v]) if (x !== undefined) q.append(k, String(x))
    url += `?${q.toString()}`
  } else { headers['Content-Type'] = 'application/json'; body = JSON.stringify(req.body ?? {}) }
  // The request AND the reading of its answer share one guard: an answer whose body cannot be read (connection cut, timeout mid-body) is
  // as unclear as no answer at all. One forwarding only; never retried, never executed on Vercel instead.
  let upstream: globalThis.Response, payload: Buffer
  try {
    upstream = await fetch(url, { method: req.method, headers, body, cache: 'no-store', signal: AbortSignal.timeout(o.timeoutMs ?? FORWARD_TIMEOUT_MS) })
    const taskType = (req.method === 'GET' ? req.query : req.body)?.taskType
    if (taskType === 'source_download' && upstream.ok && upstream.body) {
      for (const name of ['content-type', 'content-disposition', 'content-length']) {
        const header = upstream.headers.get(name)
        if (header) res.setHeader(name, header)
      }
      res.status(upstream.status)
      // Stream the existing private download. Never buffer a long MP4 in Vercel.
      const stream = Readable.fromWeb(upstream.body as any)
      stream.on('error', () => res.destroy())
      res.on('close', () => stream.destroy())
      return stream.pipe(res)
    }
    payload = Buffer.from(await upstream.arrayBuffer())
  } catch (e: any) {
    // Whether Railway already started (and billed) the request is unknown. Do not run it here, do not retry; the same request recovers its
    // stored result / is held as unclear on the Railway side.
    const timedOut = e?.name === 'TimeoutError' || e?.name === 'AbortError'
    return res.status(timedOut ? 504 : 502).json({ ok: false, error: { code: timedOut ? 'UPSTREAM_TIMEOUT' : 'UPSTREAM_UNAVAILABLE', outcomeUnknown: true, message: '승인·생성 서버(Railway)의 응답을 끝까지 확인하지 못했습니다. 처리 여부가 불명확할 수 있어 자동으로 다시 호출하지 않았습니다.' } })
  }
  const type = upstream.headers.get('content-type'), disposition = upstream.headers.get('content-disposition')
  if (type) res.setHeader('Content-Type', type)
  if (disposition) res.setHeader('Content-Disposition', disposition)
  for (const name of ['x-contact-sheet-tiles', 'x-contact-sheet-grid', 'x-contact-sheet-interval']) {
    const header = upstream.headers.get(name)
    if (header) res.setHeader(name, header)
  }
  return res.status(upstream.status).send(payload)
}

export default async function handler(req: Request, res: Response) {
  setCors(req, res)
  if (req.method === 'OPTIONS') return res.status(204).end()
  const sourceRequest = req.method === 'GET' ? req.query : req.body
  if (shouldForwardToRailway(req, sourceRequest?.taskType)) return forwardToRailway(req, res)
  // Production Jobs: routing only. The HTTP adapter and all domain logic live in lib/jobs/*
  // (kept out of api/ so it does not count as a separate Vercel Serverless Function).
  if (req.method === 'POST' && sourceRequest?.taskType === 'reference_ingest') {
    res.setHeader('Cache-Control','private, no-store')
    try {
      const kind=String(sourceRequest.kind||'')
      if(!['video','image','screenshot'].includes(kind)) return res.status(400).json({ok:false,error:{code:'INVALID_REFERENCE_KIND',message:'kind must be video, image, or screenshot'}})
      const b64=String(sourceRequest.dataBase64||'')
      if(!b64||b64.length>28_000_000) return res.status(413).json({ok:false,error:{code:'REFERENCE_TOO_LARGE',message:'reference upload is limited to 20MB on this endpoint'}})
      const bytes=Buffer.from(b64,'base64')
      if(!bytes.length) return res.status(400).json({ok:false,error:{code:'EMPTY_REFERENCE',message:'reference bytes are required'}})
      const asset=await ingestReferenceBytes({bytes,contentType:String(sourceRequest.contentType||'application/octet-stream'),kind:kind as any,originalUrl:null})
      const measured=await analyzeRegisteredReference(asset.referenceAssetId)
      return res.status(201).json({ok:true,referenceAsset:asset,analysisHash:measured.analysisHash,cached:measured.cached})
    } catch(e:any) { return res.status(422).json({ok:false,error:{code:'REFERENCE_INGEST_FAILED',message:e?.message||String(e)}}) }
  }
  if (['GET', 'POST'].includes(req.method || '') && typeof sourceRequest?.taskType === 'string' && (sourceRequest.taskType.startsWith('job_') || ['longform_voice_preview', 'creative_resolve', 'tts_clips', 'tts_assemble', 'tts_audio', 'promise_lock', 'promise_final_check'].includes(sourceRequest.taskType))) {
    const { defaultJobsHttp } = await import('../lib/jobs/http.js')
    return defaultJobsHttp(req, res)
  }
  if (typeof sourceRequest?.taskType === 'string' && sourceRequest.taskType.startsWith('cardnews_')) {
    const { defaultCardnewsHttp } = await import('../lib/cardnews/http.js')
    return defaultCardnewsHttp(req, res)
  }
  if (sourceRequest?.taskType === 'trending_get') {
    const { defaultTrendingHttp } = await import('../lib/trending/http.js')
    return defaultTrendingHttp(req, res)
  }
  if (['GET', 'POST'].includes(req.method || '') && ['source_asset', 'source_latest', 'source_playback', 'source_download', 'source_frame', 'source_frames', 'source_contact_sheet'].includes(sourceRequest?.taskType)) {
    res.setHeader('Cache-Control', 'private, no-store')
    try {
      if (sourceRequest.taskType === 'source_latest') return res.status(200).json({ ok: true, ...await listSourceAssets(sourceRequest) })
      if (sourceRequest.taskType === 'source_asset') return res.status(200).json({ ok: true, source: await getSourceAsset(String(sourceRequest.sourceAssetId || '')) })
      // Real server-side frame extraction (ffmpeg, bundled binary). The private
      // Blob and its signed playback URL never leave this Function - no
      // third-party image/video host ever sees them. sourceAssetId only; no
      // caller-supplied blobPath or URL is accepted for any of these three.
      if (sourceRequest.taskType === 'source_frame') {
        const source = await getSourceAsset(String(sourceRequest.sourceAssetId || ''))
        const jpeg = await extractSourceFrame(source, Number(sourceRequest.second || 0))
        res.setHeader('Content-Type', 'image/jpeg')
        res.setHeader('Content-Length', String(jpeg.length))
        return res.status(200).end(jpeg)
      }
      if (sourceRequest.taskType === 'source_frames') {
        const source = await getSourceAsset(String(sourceRequest.sourceAssetId || ''))
        const seconds = parseSecondsList(sourceRequest.seconds, Number(source.duration || 0))
        if (!seconds.length) return res.status(400).json({ ok: false, error: { code: 'INVALID_SECONDS', message: 'seconds is required, e.g. "0,2,4,6"' } })
        const frames = await extractSourceFrames(source, seconds)
        return res.status(200).json({
          ok: true, sourceAssetId: source.sourceAssetId,
          frames: frames.map(f => ({ second: f.second, dataUrl: 'data:image/jpeg;base64,' + f.jpeg.toString('base64') })),
        })
      }
      if (sourceRequest.taskType === 'source_contact_sheet') {
        const source = await getSourceAsset(String(sourceRequest.sourceAssetId || ''))
        const sheet = await extractSourceContactSheet(source, Number(sourceRequest.interval || 2))
        res.setHeader('Content-Type', 'image/jpeg')
        res.setHeader('Content-Length', String(sheet.jpeg.length))
        res.setHeader('X-Contact-Sheet-Tiles', String(sheet.tileCount))
        res.setHeader('X-Contact-Sheet-Grid', `${sheet.cols}x${sheet.rows}`)
        res.setHeader('X-Contact-Sheet-Interval', String(sheet.interval))
        return res.status(200).end(sheet.jpeg)
      }
      if (sourceRequest.taskType === 'source_download') {
        const source = await getSourceAsset(String(sourceRequest.sourceAssetId || ''))
        const result = await get(source.blobPath, { access: 'private' })
        if (!result) return res.status(404).json({ ok:false, error:{ code:'SOURCE_NOT_FOUND', message:'source blob not found' } })
        res.setHeader('Content-Type', source.contentType || 'video/mp4')
        res.setHeader('Content-Length', String(source.bytes || result.blob.size || ''))
        res.setHeader('Content-Disposition', `inline; filename="${source.filename || 'source.mp4'}"`)
        return Readable.fromWeb(result.stream as any).pipe(res)
      }
      const source = sourceRequest.sourceAssetId ? await getSourceAsset(String(sourceRequest.sourceAssetId)) : null
      return res.status(200).json({ ok: true, ...(source ? { sourceAssetId: source.sourceAssetId } : {}), ...await makeSourcePlaybackUrl(source?.blobPath || String(sourceRequest.blobPath || '')) })
    } catch (e: any) {
      return res.status(e?.status || 400).json({ ok: false, error: { code: e?.code || 'SOURCE_ASSET_FAILED', message: e?.message || String(e) } })
    }
  }
  if (req.method === 'GET') {
    return res.status(200).json({
      ok: true,
      capabilities: {
        shortformStory: true,
        visualDirector: true,
        longformChapterFallback: true,
        sourceCollector: true,
        sourceAssetRegistry: storageBackend() + '-v1',
        sourceCollectorConfigured: Boolean(process.env.COBALT_API_URL),
        sourceCollectorResolvers: { douyin: 'browser-v1', otherPlatforms: 'cobalt' },
        sourceFrameExtraction: 'ffmpeg-server-v1'
      }
    })
  }
  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed' })
  if (req.body?.taskType === 'source_collect') {
    res.setHeader('Cache-Control', 'private, no-store')
    try { return res.status(200).json(await collectSource(req.body)) } catch(e:any) { return res.status(e?.status || (e?.code==='COLLECTOR_NOT_CONFIGURED'?503:400)).json({ok:false,error:{code:e?.code||'SOURCE_COLLECT_FAILED',message:e?.message||String(e)}}) }
  }
  // 이 아래는 모두 OpenAI를 호출하는 구형 스토리 작업이다: 서버 비용 승인 경로(cardnews_ai_call) 밖의 직접 호출은 공급자 전에 거부한다.
  if (!isInternalAiCall(req)) return res.status(403).json(aiDirectBlocked()) // 서버 비용 승인 경로(cardnews_ai_call)로만 호출한다
  if (!process.env.OPENAI_API_KEY) return res.status(503).json({ error: { message: 'OPENAI_API_KEY is not configured' } })

  const body = req.body || {}
  const input = body.input || {}

  // 숨은야담 PLAN: the YASA STORY DNA comes first; without a valid one no yasa script is written
  if (body.taskType === 'yasa_story_plan') {
    const topic = String(input.topic || input.title || '').trim()
    if (!topic) return res.status(400).json({ ok: false, error: { code: 'BAD_REQUEST', message: 'topic is required' } })
    const format = yasaFormatOf(input)
    const targetSeconds = format === 'longform' ? Math.max(60, Number(input.targetMinutes || 15) * 60) : Math.max(10, Math.min(180, Number(input.targetSeconds) || 45))
    const model = String(body.modelId || process.env.OPENAI_MODEL || 'gpt-5-mini')
    const material = ['[소재]', topic, input.summary ? `[요약]\n${String(input.summary)}` : '', Array.isArray(input.sources) && input.sources.length ? `[출처]\n${JSON.stringify(input.sources).slice(0, 4000)}` : ''].filter(Boolean).join('\n\n')
    let repair: string[] = []
    for (let attempt = 0; attempt < 2; attempt++) {
      const r = await openAiJson({ model, reasoning: 'low', instructions: yasaPlanInstructions(format, targetSeconds), input: material + (repair.length ? `\n\n[수정 필요 — 이전 PLAN이 구조 검사에서 실패]\n- ${repair.join('\n- ')}` : ''), name: 'yasa_story_dna', schema: YASA_STORY_DNA_SCHEMA })
      if (!r.ok) return res.status(r.status).json({ ok: false, error: { code: 'PLAN_FAILED', message: r.error } })
      const v = validateYasaStoryDna(r.json, format, { layers: true })
      if (v.ok) return res.status(200).json({ ok: true, dna: r.json, format, validation: v, scriptBrief: yasaScriptBrief(r.json, format), meta: { provider: 'openai', model, attempts: attempt + 1, usage: r.data?.usage || null } })
      repair = v.errors
    }
    return res.status(422).json({ ok: false, error: { code: 'YASA_DNA_INVALID', message: '숨은야담 STORY DNA가 구조 검사를 통과하지 못했습니다.', errors: repair } })
  }

  // a yasa script is only written from a valid PLAN
  const yasaDnaError = (format: 'shorts' | 'longform') => {
    if (!isYasa(input)) return null
    const v = validateYasaStoryDna(input.yasaStoryDNA, format)
    return v.ok ? null : { ok: false, error: { code: input.yasaStoryDNA ? 'YASA_DNA_INVALID' : 'YASA_DNA_REQUIRED', message: '숨은야담 대본은 STORY DNA PLAN이 먼저 필요합니다.', errors: v.errors } }
  }

  if (body.taskType === 'longform_chapter') {
    const yasaError = yasaDnaError('longform')
    if (yasaError) return res.status(422).json(yasaError)
    const chapterNo = Math.max(1, Number(body.chapterNo || 1))
    const totalChapters = Math.max(chapterNo, Number(body.totalChapters || input?.chapterCount || 6))
    const targetMinutes = Math.max(1, Math.round(Number(input?.targetMinutes || 15) / totalChapters))
    const previous = body.previousChapter || null
    const longformModel = String(process.env.OPENAI_LONGFORM_MODEL || process.env.OPENAI_QC_MODEL || process.env.OPENAI_MODEL || 'gpt-5-mini')
    const prompt = [
      `전체 ${totalChapters}개 중 ${chapterNo}번 챕터 하나만 작성하라. 실제 유튜브 제작용 자연스러운 한국어 대본이다.`,
      '사실/해석을 구분하되 검수 경고 때문에 집필을 중단하지 않는다.',
      `이번 챕터 targetMinutes는 ${targetMinutes}, chapters 배열은 정확히 1개, chapterNo는 ${chapterNo}.`,
      chapterNo === 1 ? '첫 챕터는 강한 hook을 작성한다.' : 'hook은 빈 문자열.',
      chapterNo === totalChapters ? '마지막 챕터 ending을 작성한다.' : 'ending.text는 빈 문자열.',
      'segment는 완결된 의미 단위이며 speaker는 기본적으로 내레이션. visualHint는 실제 화면 설계.',
      '[Production Master Brief]\n' + JSON.stringify(input.productionMasterBrief || {}),
      '[Provider Brief]\n' + JSON.stringify(input.providerBrief || {}),
      '[소재]\n' + JSON.stringify({title:input.title,summary:input.summary,whyNow:input.whyNow,viewerValue:input.viewerValue,longformProfile:input.longformProfile,benchmarkReference:input.benchmarkReference,storyMap:input.storyMap}),
      '[검증 사실]\n' + JSON.stringify(input.verifiedFacts || []),
      '[확인 필요]\n' + JSON.stringify(input.claimsToVerify || []),
      '[출처]\n' + JSON.stringify(input.sources || []),
      '[이전 챕터]\n' + JSON.stringify(previous || {}),
      isYasa(input) ? yasaScriptBrief(input.yasaStoryDNA, 'longform') + `\n\n[이번 챕터 위치] 전체 ${totalChapters}개 중 ${chapterNo}번 — 전체 진행률 약 ${Math.round(((chapterNo - 1) / totalChapters) * 100)}~${Math.round((chapterNo / totalChapters) * 100)}% 구간의 구조를 따른다.` : ''
    ].filter(Boolean).join('\n\n')
    const payload:any = {
      model: longformModel,
      input: prompt,
      text: { format: { type:'json_schema', name:'longform_chapter', strict:true, schema:LONGFORM_CHAPTER_SCHEMA } }
    }
    try {
      const response = await fetch('https://api.openai.com/v1/responses', {
        method:'POST',
        headers:{ Authorization:`Bearer ${process.env.OPENAI_API_KEY}`, 'Content-Type':'application/json' },
        body:JSON.stringify(payload)
      })
      const raw = await response.text()
      let data:any = {}
      try { data = raw ? JSON.parse(raw) : {} } catch {}
      if (!response.ok) return res.status(response.status).json({ ok:false, error:data?.error?.message || raw || 'OpenAI longform request failed' })
      const text = extractText(data)
      if (!text) return res.status(502).json({ ok:false, error:'GPT longform fallback returned no text' })
      let draft:any
      try { draft = JSON.parse(text) } catch { return res.status(502).json({ ok:false, error:'GPT longform fallback returned invalid JSON' }) }
      if (!Array.isArray(draft?.chapters) || draft.chapters.length !== 1) {
        return res.status(502).json({ ok:false, error:'GPT longform fallback returned invalid chapter count' })
      }
      draft.chapters[0].chapterNo = chapterNo
      return res.status(200).json({ ok:true, provider:'OpenAI', model:data?.model || longformModel, draft, usage:data?.usage || null, generationMode:'gpt_fallback_chapter', chapterNo, totalChapters })
    } catch (error:any) {
      return res.status(500).json({ ok:false, error:error?.message || String(error) })
    }
  }

  if (body.taskType === 'visual_director') {
    try {
      const model = String(process.env.OPENAI_VISUAL_DIRECTOR_MODEL || process.env.OPENAI_QC_MODEL || 'gpt-5.6-terra')
      const result = await runVisualDirector(String(process.env.OPENAI_API_KEY), model, input)
      return res.status(result.status).json(result.body)
    } catch (error: any) {
      return res.status(500).json({ ok: false, error: error?.message || String(error) })
    }
  }

  const topic = String(input.topic || '').trim()
  if (!topic) return res.status(400).json({ error: { message: 'topic is required' } })

  const model = String(body.modelId || process.env.OPENAI_MODEL || 'gpt-5-mini')
  const targetSeconds = Math.max(10, Math.min(180, Number(input.targetSeconds) || 45))
  const targetCutCount = Math.max(1, Math.min(30, Number(input.targetCutCount) || 8))
  const reasoningEffort = ['minimal', 'low', 'medium', 'high'].includes(body.reasoningEffort) ? body.reasoningEffort : 'low'
  const yasaError = yasaDnaError('shorts')
  if (yasaError) return res.status(422).json({ error: yasaError.error })
  const payload = {
    model,
    reasoning: { effort: reasoningEffort },
    instructions: systemPrompt(String(input.seriesType || 'freeform'), targetSeconds, targetCutCount, String(input.imageStyleNote || '')) + (isYasa(input) ? '\n\n' + yasaScriptBrief(input.yasaStoryDNA, 'shorts') : ''),
    input: topic,
    text: { format: { type: 'json_schema', name: 'story_draft', strict: true, schema: STORY_SCHEMA } }
  }

  try {
    const response = await fetch('https://api.openai.com/v1/responses', {
      method: 'POST',
      headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    })
    const raw = await response.text()
    let data: any = {}
    try { data = raw ? JSON.parse(raw) : {} } catch {}
    if (!response.ok) return res.status(response.status).json({ error: { message: data?.error?.message || raw || 'OpenAI API request failed' } })
    const text = extractText(data)
    if (!text) return res.status(502).json({ error: { message: 'OpenAI response had no text output' } })
    const draft = JSON.parse(text)
    if (isYasa(input)) {
      // the written script must still carry the PLAN (deterministic; no second AI call)
      const check = checkYasaScript((Array.isArray(draft?.cuts) ? draft.cuts : []).map((c: any) => c?.narration || '').join('\n'), input.yasaStoryDNA)
      if (!check.ok) return res.status(422).json({ error: { code: 'YASA_SCRIPT_INVALID', message: '대본이 숨은야담 STORY DNA를 따르지 않았습니다. 다시 생성해 주세요.', errors: check.errors } })
      draft.yasaStoryDNA = input.yasaStoryDNA
    }
    return res.status(200).json({ draft, meta: { provider: 'openai', model, responseId: data?.id || null, usage: data?.usage || null } })
  } catch (error: any) {
    return res.status(500).json({ error: { message: error?.message || String(error) } })
  }
}
