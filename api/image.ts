import { orderRoleReferences, roleReferenceInstruction } from '../lib/cardnews/references.js'
import type { Request, Response } from 'express'
import { handleBenchmarkCloneDiagnostic } from '../lib/benchmarkCloneDiagnostic.js'
import { imageStyleFor, withVisualStyle } from '../lib/generative/creativeProfile.js'
import { YADAM_STYLE_ID, yadamImagePrompt, yadamReferenceBlocks } from '../lib/generative/yadamStyle.js'
import { GEMINI_IMAGE_MODEL, GEMINI_INTERACTIONS_URL, geminiImagePayload, type GeminiAspect } from '../lib/generative/geminiImage.js'
import { GOLDEN_IDENTITY_VERSION, goldenImageRequest, goldenSpec, identityOf } from '../lib/generative/goldenStyle.js'
import type { VisualStyleProfile } from '../lib/generative/visualStyle.js'
import { handleBenchmarkRef01Diagnostic } from '../lib/benchmarkRef01Diagnostic.js'

// 서버 내부 호출 표시(JSON 본문으로는 만들 수 없음): 카드뉴스 라우터가 1회용 승인·Ledger를 거친 뒤에만 붙인다.
export const INTERNAL_IMAGE_CALL = Symbol.for('tracker.internalImageCall')

function setCors(req: Request, res: Response) {
  const origin = String(req.headers.origin || '')
  const allowed =
    /^http:\/\/localhost(?::\d+)?$/i.test(origin) ||
    /^http:\/\/127\.0\.0\.1(?::\d+)?$/i.test(origin) ||
    /^https:\/\/shorts-production-tracker\.vercel\.app$/i.test(origin) ||
    /^https:\/\/(?:www\.)?trackervercel\.app$/i.test(origin) ||
    /^https:\/\/shorts-production-tracker-[a-z0-9-]+\.vercel\.app$/i.test(origin)
  if (allowed) {
    res.setHeader('Access-Control-Allow-Origin', origin)
    res.setHeader('Vary', 'Origin')
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept')
}

function findGeneratedImage(data: any) {
  if (data?.output_image?.data) {
    return {
      base64: data.output_image.data,
      mimeType: data.output_image.mime_type || data.output_image.mimeType || 'image/png'
    }
  }
  for (const step of data?.steps || []) {
    if (step?.type !== 'model_output') continue
    for (const block of step?.content || []) {
      if (block?.type === 'image' && block?.data) {
        return {
          base64: block.data,
          mimeType: block.mime_type || block.mimeType || 'image/png'
        }
      }
    }
  }
  return null
}

function extractSemanticTarget(prompt: string) {
  const text = String(prompt || '')
  const patternIndex = text.lastIndexOf('[PATTERN CONTRACT]')
  if (patternIndex >= 0) return text.slice(patternIndex).slice(0, 2200)

  const cutMatches = [...text.matchAll(/\[CUT\s+\d+\s+SCENE\]/gi)]
  const lastCut = cutMatches[cutMatches.length - 1]
  if (lastCut?.index != null) return text.slice(lastCut.index).slice(0, 2200)

  const directorIndex = text.lastIndexOf('[ECONOMY SCENE DIRECTOR')
  if (directorIndex >= 0) return text.slice(directorIndex).slice(0, 2200)

  return text.slice(-2200)
}

function economyLongformServerGuard() {
  return [
    '[SERVER STYLE LOCK — ECONOMY LONGFORM V0.1 / V7 QUALITY]',
    'This request is stateless. Reconstruct this visual identity on every request and ignore any conflicting legacy stick-figure, Gru/SD or 9:16 instruction.',
    'SEMANTIC PRIORITY: the CUT-specific meaning is more important than the finance style. The final scene must physically explain the exact relationship in the CUT. Never replace a specific relationship with a generic finance control room, trading desk, dashboard wall, data-stream room or random chart environment unless the CUT explicitly requires that setting.',
    'OUTPUT: exactly ONE 16:9 horizontal long-form image. No portrait frame, candidate sheet, collage, triptych, contact sheet or poster page.',
    'STYLE: premium Korean finance explainer; high-end editorial illustration + cinematic finance documentary atmosphere + refined semi-realistic 2.5D depth. Use deep navy, warm amber/orange key light and controlled red accents. Rich but organized environmental detail.',
    'MASCOT MANDATORY: exactly ONE clearly visible professional finance mascot in every generated still — round pale face, clean dark outline, simple readable eyes/mouth, navy suit, white shirt. About 8–10% of frame, secondary to the economic relationship. Keep the mascot spatially separated from crowds/subject groups so it is instantly identifiable. Never omit the mascot.',
    'NO SUBSTITUTE CHARACTER: no stick figure, no Gru/visitor SD character, no Pixar-like child character, no photoreal human protagonist. If population/crowd context is necessary, the compared population must be represented as anonymous simplified faceless silhouettes/tokens or distant grouped figures, while the finance mascot remains the only distinct foreground character.',
    'POPULATION/GENERATION COMPARISON RULE: when the CUT compares generations, population size, cohort size or group scale, show both groups simultaneously in the same frame using clearly different group width/height/count/occupied area. The size difference itself must be the dominant visual fact before any overlay text. Do not turn the groups into a detailed crowd of individually featured people.',
    'SCENE DESIGN: use one dominant economic relationship + one scene-specific visual metaphor. Translate meaning through space, scale, weight, direction, distance or transformation. For comparisons, the difference itself must be visible before any text. For cause/effect, the physical chain must be visible. Do not default to gauges, pipes, scales, machines, arrows or charts unless this CUT specifically needs them.',
    'NEW SCENE RESET: preserve only quality, lighting, palette, mascot design language and premium channel atmosphere. Never reuse previous-scene composition, props, objects, metaphor or background layout.',
    'INTEGRATED DEPTH: the scene must feel like one premium economic environment, not floating icons, a toy diorama, a classroom graphic or a card-news layout.',
    'ZERO GENERATED TEXT: render NO readable Korean, English, numbers, percentages, labels, logos, watermarks, subtitles, UI, signage, document text or monitor text in the base artwork. Tracker adds exact Korean text/numbers later with a deterministic overlay compositor. Any text request in the upstream prompt is semantic guidance only and must NOT be painted into the generated source image.',
    'If a monitor, document, sign or dashboard is visually necessary, use abstract non-readable shapes only.',
    'QUALITY FLOOR: reject cheap vector, flat infographic, PowerPoint, generic stock illustration, toy-like glossy 3D, children educational graphics and sparse poster composition.',
    'Before rendering, verify all seven: horizontal 16:9; exactly one separately identifiable finance mascot; premium V7 editorial depth; exact CUT meaning is visually dominant; population/group scenes keep ordinary people anonymous/subordinate; no previous-scene leakage; absolutely no readable text or numbers.'
  ].join('\n')
}

export default async function handler(req: Request, res: Response) {
  setCors(req, res)
  if (req.method === 'OPTIONS') return res.status(204).end()

  const diagnostic = String((req.query as any)?.diagnostic || '')
  // Historical benchmark diagnostics own Blob-only assets. They are not part
  // of current production. Do not probe the suspended store (nor allow a paid
  // generation on a GET). An operator may later re-enable READS only after the
  // legacy quota is restored; the saved data and diagnostic handlers stay intact.
  if (req.method === 'GET' && (diagnostic === 'benchmark-clone' || diagnostic === 'benchmark-ref01') && process.env.VERCEL === '1') {
    const action = String((req.query as any)?.action || 'meta')
    if (action === 'generate') return res.status(403).json({ error: { code: 'LEGACY_DIAGNOSTIC_GENERATION_DISABLED', message: '이전 진단 이미지 생성은 운영에서 중단되었습니다.' } })
    if (process.env.TRACKER_LEGACY_BENCHMARK_READS !== '1') return res.status(503).json({ error: { code: 'LEGACY_BLOB_DIAGNOSTIC_PAUSED', message: '이전 Blob 진단 자료 접근이 일시 중단되었습니다. 저장된 자료는 삭제하지 않았습니다.' } })
  }
  if (req.method === 'GET' && diagnostic === 'benchmark-clone') {
    return handleBenchmarkCloneDiagnostic(req, res)
  }
  if (req.method === 'GET' && diagnostic === 'benchmark-ref01') {
    return handleBenchmarkRef01Diagnostic(req, res)
  }

  if (req.method !== 'POST') return res.status(405).json({ error: { message: 'Method not allowed' } })
  // 카드뉴스 이미지는 /api/story 카드뉴스 작업(서버 1회용 승인 + Ledger)으로만 만든다. 직접 호출은 Gemini 전에 거부한다.
  if (['cardnews', 'master-longform', 'master-shorts', 'thumbnail-longform', 'thumbnail-shorts'].includes(String(req.body?.input?.profile || '').trim()) && (req as any)[INTERNAL_IMAGE_CALL] !== true)
    return res.status(403).json({ error: { code: 'CARDNEWS_APPROVAL_REQUIRED', message: '카드뉴스 이미지는 서버 비용 승인 경로로만 생성할 수 있습니다.' } })
  // 이전 버전 앱의 썸네일: 일반 이미지 프로필로 직접 호출하지만 cutIndex가 -1인 것은 썸네일뿐이다(컷 이미지는 0 이상).
  // 승인 없는 유료 호출이므로 Gemini 전에 거부한다. 새 앱은 서버 승인 경로(thumbnail-* 프로필)를 쓴다.
  if (Number(req.body?.input?.cutIndex) === -1 && (req as any)[INTERNAL_IMAGE_CALL] !== true)
    return res.status(403).json({ error: { code: 'THUMBNAIL_APPROVAL_REQUIRED', message: '썸네일은 서버 비용 승인 경로로만 생성할 수 있습니다. 앱을 새로고침한 뒤 다시 시도해 주세요.' } })

  // 그 밖의 일반 프로필도 서버 승인 경로(cardnews_ai_call)를 거친 호출만 공급자에 닿는다.
  if ((req as any)[INTERNAL_IMAGE_CALL] !== true) return res.status(403).json({ error: { code: 'AI_APPROVAL_REQUIRED', message: 'AI 호출은 서버 비용 승인 경로로만 실행할 수 있습니다. 앱을 새로고침한 뒤 다시 시도해 주세요.' } })

  const apiKey = process.env.GEMINI_API_KEY
  if (!apiKey) return res.status(503).json({ error: { message: 'GEMINI_API_KEY is not configured' } })

  const input = req.body?.input || {}
  const basePrompt = String(input.prompt || '').trim()
  if (!basePrompt) return res.status(400).json({ error: { message: 'prompt is required' } })
  // Creative Settings of the Episode (keys only): its picture style is added here, the one place the style text lives.
  // An Episode without creative settings (legacy) is drawn exactly as before.
  let style: VisualStyleProfile | null = null
  try { style = imageStyleFor(input.creative) } catch (e: any) { return res.status(400).json({ error: { message: String(e?.message || e) } }) }
  // 야담: the ONE style contract — its text wraps the CUT prompt and its 3 reference frames go in FIRST as images
  const yadam = style?.id === YADAM_STYLE_ID
  // Golden Style 1~5: the locked text around the CUT prompt + the ONE locked reference picture, nothing else (goldenStyle.ts)
  const golden = style?.golden ? goldenSpec(style.golden) : null
  const prompt = yadam ? yadamImagePrompt(basePrompt) : golden ? basePrompt : withVisualStyle(basePrompt, style)

  const profile = String(input.profile || '').trim()
  const economyLongform = profile === 'economy-longform-v01' && !golden
  const requestedRatio = String(input.aspectRatio || '9:16')
  const ratio = economyLongform || profile === 'economy-longform-v01' ? '16:9' : requestedRatio
  const size = String(input.imageSize || '1K')
  const ratios = new Set(['1:1','2:3','3:2','3:4','4:3','4:5','5:4','9:16','16:9','21:9','1:4','4:1','1:8','8:1'])
  const sizes = new Set(['0.5K','1K','2K','4K'])

  // 카드뉴스: 역할(storyboard/character/style)이 붙은 참조는 순서를 고정하고 이미지마다 역할을 글로 알려 준다
  const cardnewsRoles = !golden && !yadam && String(input.profile || '').trim() === 'cardnews' && Array.isArray(input.references)
    ? orderRoleReferences(input.references.filter((r: any) => String(r?.data || '').replace(/^data:[^;]+;base64,/, '').length > 0)) : null
  const rawReferences = golden ? [] : cardnewsRoles ?? (Array.isArray(input.references) ? input.references.slice(0, yadam ? 3 : 4) : [])
  const referenceBlocks = rawReferences
    .map((ref: any) => ({
      type: 'image',
      data: String(ref?.data || '').replace(/^data:[^;]+;base64,/, ''),
      mime_type: String(ref?.mimeType || ref?.mime_type || 'image/png')
    }))
    .filter((ref: any) => ref.data.length > 0)
  if (yadam) {
    try { referenceBlocks.unshift(...(await yadamReferenceBlocks())) }
    catch (e: any) { return res.status(503).json({ error: { code: 'YADAM_REFERENCE_MISSING', message: String(e?.message || e) } }) }
  }

  const semanticTarget = economyLongform ? extractSemanticTarget(prompt) : ''
  const guardedPrompt = economyLongform
    ? [
        '[CUT MEANING — HIGHEST PRIORITY]',
        semanticTarget,
        '',
        economyLongformServerGuard(),
        '',
        '[FULL CUT BRIEF — REFERENCE ONLY]',
        prompt,
        '',
        '[FINAL SERVER REMINDER]',
        'Show the exact CUT relationship, not generic finance scenery. Keep exactly one separately identifiable finance mascot. For population/group comparisons keep ordinary figures anonymous and subordinate. Output one premium 16:9 horizontal source image with zero readable text.'
      ].join('\n')
    : prompt

  const referenceInstruction = cardnewsRoles
    ? roleReferenceInstruction(cardnewsRoles.map((r: any) => r.role))
    : yadam
    ? 'The FIRST THREE images are the style reference (the one 야담 art style); any further images only fix the identity of this episode\'s characters.'
    : economyLongform
    ? 'Use provided reference images only as style/identity anchors when they do not conflict with the ECONOMY LONGFORM V0.1 server style lock. The server style lock always wins.'
    : 'Use the provided reference images as identity/style anchors. Preserve face, hair, beard, age, clothing, body proportions, and core character design unless the prompt explicitly requests a scene-type transformation such as the established SD version.'

  const effectiveRatioEarly = ratios.has(ratio) ? ratio : (economyLongform ? '16:9' : '9:16')
  let goldenInput: any[] | null = null, goldenLock: { sha256: string } | null = null
  if (golden) {
    // FIRST-IMAGE CHARACTER LOCK: the browser sends the episode's first CUT picture as input.identityLock for every later
    // CUT (role: the people); the first CUT goes without it (the Golden reference alone = the approved 1-image request)
    const lockData = String(input.identityLock?.data || '').replace(/^data:[^;]+;base64,/, '')
    const identity = lockData ? identityOf(Buffer.from(lockData, 'base64'), String(input.identityLock?.mimeType || input.identityLock?.mime_type || 'image/png')) : null
    if (identity && input.identityLock?.sha256 && input.identityLock.sha256 !== identity.sha256) return res.status(400).json({ error: { code: 'GOLDEN_LOCK_CHANGED', message: 'identityLock bytes do not match its sha256' } })
    goldenLock = identity ? { sha256: identity.sha256 } : null
    try { const g = await goldenImageRequest(golden, basePrompt, effectiveRatioEarly as GeminiAspect, identity); goldenInput = geminiImagePayload(g, { oneImageLine: false }).input }
    catch (e: any) { return res.status(503).json({ error: { code: e?.code || 'GOLDEN_REFERENCE_MISSING', message: String(e?.message || e) } }) }
  }
  const interactionInput = goldenInput ? goldenInput : referenceBlocks.length
    ? [
        {
          type: 'text',
          text: [
            referenceInstruction,
            'Generate exactly ONE final image for this CUT. Do not return a candidate sheet, variations, collage, triptych, or contact sheet.',
            guardedPrompt
          ].join('\n\n')
        },
        ...referenceBlocks
      ]
    : [
        {
          type: 'text',
          text: 'Generate exactly ONE final image for this CUT. Do not return a candidate sheet, variations, collage, triptych, or contact sheet.\n\n' + guardedPrompt
        }
      ]

  const effectiveRatio = ratios.has(ratio) ? ratio : (economyLongform ? '16:9' : '9:16')
  const payload = {
    model: GEMINI_IMAGE_MODEL,
    input: interactionInput,
    response_format: [
      {
        type: 'image',
        aspect_ratio: effectiveRatio,
        image_size: sizes.has(size) ? size : '1K'
      }
    ]
  }

  try {
    const response = await fetch(GEMINI_INTERACTIONS_URL, {
      method: 'POST',
      headers: {
        'x-goog-api-key': apiKey,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload)
    })

    const raw = await response.text()
    let data: any = {}
    try { data = raw ? JSON.parse(raw) : {} } catch {}

    if (!response.ok) {
      // Gemini answered with an error: providerStatus tells the paid-call guard whether nothing was generated (4xx) or it is unclear (5xx/408)
      return res.status(response.status).json({
        error: { code: 'PROVIDER_HTTP_ERROR', providerStatus: response.status, message: data?.error?.message || raw || 'Gemini API request failed' }
      })
    }

    const image = findGeneratedImage(data)
    // HTTP 200 but no readable image: Gemini processed (and may have billed) the request, so this is NOT a safe-to-repeat failure
    if (!image) return res.status(502).json({ error: { code: 'PROVIDER_RESPONSE_UNREADABLE', message: 'Gemini response had no image output' } })

    return res.status(200).json({
      image,
      meta: {
        providerId: 'gemini',
        modelId: GEMINI_IMAGE_MODEL,
        requestId: data?.id || null,
        profile: economyLongform ? 'economy-longform-v01' : '',
        effectiveAspectRatio: effectiveRatio,
        visualStyleProfile: style?.id ?? null,
        ...(golden ? { golden, identityLock: goldenLock, identityVersion: goldenLock ? GOLDEN_IDENTITY_VERSION : null } : {}),
        referenceCount: referenceBlocks.length
      }
    })
  } catch (error: any) {
    // the request may have reached Gemini: the caller must not assume nothing was generated or billed
    return res.status(500).json({ error: { code: 'PROVIDER_NO_RESPONSE', message: error?.message || String(error) } })
  }
}
