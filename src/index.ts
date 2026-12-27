import express from 'express'
import { put, get } from '../lib/objectStorage.js'
import { createHash, randomUUID } from 'node:crypto'

const app = express()
app.use(express.json({ limit: '24mb' }))

const STORY_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: [
    'seriesType',
    'title',
    'subject',
    'hook',
    'summary',
    'cutCountSuggested',
    'cuts',
    'imageStyleNote',
    'warnings'
  ],
  properties: {
    seriesType: { type: 'string' },
    title: { type: 'string' },
    subject: { type: 'string' },
    hook: { type: 'string' },
    summary: { type: 'string' },
    imageStyleNote: { type: 'string' },

    cutCountSuggested: {
      type: 'integer',
      minimum: 1,
      maximum: 30
    },

    warnings: {
      type: 'array',
      items: { type: 'string' }
    },

    cuts: {
      type: 'array',
      minItems: 1,
      maxItems: 30,

      items: {
        type: 'object',
        additionalProperties: false,

        required: [
          'purpose',
          'situation',
          'narration',
          'directorNote',
          'imagePrompt',
          'dialogueLines'
        ],

        properties: {
          purpose: { type: 'string' },
          situation: { type: 'string' },
          narration: { type: 'string' },
          directorNote: { type: 'string' },
          imagePrompt: { type: 'string' },

          dialogueLines: {
            type: 'array',

            items: {
              type: 'object',
              additionalProperties: false,

              required: [
                'speaker',
                'text',
                'voice'
              ],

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

const VISUAL_DIRECTOR_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['version','cuts'],
  properties: {
    version: { type: 'string' },
    cuts: {
      type: 'array',
      minItems: 1,
      maxItems: 120,
      items: {
        type: 'object',
        additionalProperties: false,
        required: [
          'id','narration','screenGoal','viewerMustUnderstand',
          'visualType','visualFocus','layoutBrief','patternIds',
          'productionPrompt','exactOverlay'
        ],
        properties: {
          id: { type:'string' },
          chapterNo: { type:['integer','null'] },
          parentTopic: { type:'string' },
          sequenceLabel: { type:'string' },
          pageTitle: { type:'string' },
          narration: { type:'string' },
          screenGoal: { type:'string' },
          viewerMustUnderstand: { type:'string' },
          visualType: { type:'string' },
          visualFocus: { type:'string' },
          layoutBrief: { type:'string' },
          patternIds: { type:'array', minItems:1, maxItems:6, items:{ type:'string' } },
          productionPrompt: { type:'string' },
          exactOverlay: { type:'array', items:{ type:'string' } },
          dataPoints: { type:'array', items:{ type:'string' } }
        }
      }
    }
  }
}

function allowCors(
  req: express.Request,
  res: express.Response
) {
  const origin = String(
    req.headers.origin || ''
  )

  const allowed =
    /^http:\/\/localhost(?::\d+)?$/i.test(origin) ||
    /^http:\/\/127\.0\.0\.1(?::\d+)?$/i.test(origin) ||
    /^https:\/\/shorts-production-tracker\.vercel\.app$/i.test(origin) ||
    /^https:\/\/shorts-production-tracker-[a-z0-9-]+\.vercel\.app$/i.test(origin)

  if (allowed) {
    res.setHeader(
      'Access-Control-Allow-Origin',
      origin
    )

    res.setHeader(
      'Vary',
      'Origin'
    )
  }

  res.setHeader(
    'Access-Control-Allow-Methods',
    'GET,POST,OPTIONS'
  )

  res.setHeader(
    'Access-Control-Allow-Headers',
    'Content-Type, Accept, X-Sync-Key'
  )
}

app.use((req, res, next) => {
  allowCors(req, res)

  if (req.method === 'OPTIONS') {
    return res.status(204).end()
  }

  next()
})

function systemPrompt(
  seriesType: string,
  targetSeconds: number,
  targetCutCount: number,
  imageStyleNote: string
) {
  const rules: Record<string, string> = {
    general_issue:
      '한국어 쇼츠용 시사/일반 이슈. 첫 1~2초 훅을 강하게 만들되 사실과 추측을 섞지 말고 과장된 단정을 피한다.',

    horror:
      '한국어 괴담 쇼츠. 초반 불안감, 정보 지연, 후반 반전 또는 여운을 만든다.',

    two_year_intern:
      '두살인턴 IP. 2살 외형과 달관한 직장인 사고방식의 부조화가 핵심이며 과장된 아기말은 사용하지 않는다.',

    freeform:
      '한국어 자유형 쇼츠. 입력 소재에 가장 적합한 구조를 선택한다.'
  }

  return [
    '당신은 Shorts Production Tracker의 Story Writer다.',

    rules[seriesType] ||
      rules.freeform,

    `목표 길이 ${targetSeconds}초, 목표 CUT ${targetCutCount}개.`,

    '각 CUT의 narration은 실제 TTS에 바로 사용할 수 있는 자연스러운 한국어로 작성한다.',

    'imagePrompt는 이미지 생성 모델이 이해할 수 있는 구체적인 장면 지시로 작성하고 이미지 안 텍스트는 금지한다.',

    `전체 이미지 스타일 참고: ${
      imageStyleNote ||
      '일관된 9:16 쇼츠 비주얼'
    }.`,

    '반드시 지정된 JSON schema만 출력한다.'
  ].join('\n')
}

function extractText(data: any) {
  if (
    typeof data?.output_text === 'string'
  ) {
    return data.output_text
  }

  for (
    const item of data?.output || []
  ) {
    for (
      const content of item?.content || []
    ) {
      if (
        typeof content?.text === 'string'
      ) {
        return content.text
      }
    }
  }

  return ''
}

function findGeneratedImage(data: any) {
  if (
    data?.output_image?.data
  ) {
    return {
      base64:
        data.output_image.data,

      mimeType:
        data.output_image.mime_type ||
        data.output_image.mimeType ||
        'image/png'
    }
  }

  for (
    const step of data?.steps || []
  ) {
    if (
      step?.type !== 'model_output'
    ) {
      continue
    }

    for (
      const block of step?.content || []
    ) {
      if (
        block?.type === 'image' &&
        block?.data
      ) {
        return {
          base64:
            block.data,

          mimeType:
            block.mime_type ||
            block.mimeType ||
            'image/png'
        }
      }
    }
  }

  return null
}

/* =====================================
   CLOUD SYNC HELPERS
===================================== */

function getSyncKey(
  req: express.Request
) {
  const key = String(
    req.headers['x-sync-key'] || ''
  ).trim()

  if (
    key.length < 24
  ) {
    throw new Error(
      '유효한 X-Sync-Key가 필요합니다.'
    )
  }

  return key
}

function workspaceId(
  key: string
) {
  return createHash('sha256')
    .update(key)
    .digest('hex')
}

function syncBase(
  key: string
) {
  return (
    `tracker-sync/` +
    workspaceId(key)
  )
}

function manifestPath(
  key: string
) {
  return (
    `${syncBase(key)}/manifest.json`
  )
}

function chunkPath(
  key: string,
  slot: string,
  index: number
) {
  return (
    `${syncBase(key)}/` +
    `${slot}/chunk-${index}.bin`
  )
}

function validSlot(
  value: unknown
) {
  const slot =
    String(value || '')

  if (
    slot !== 'a' &&
    slot !== 'b'
  ) {
    throw new Error(
      '잘못된 동기화 슬롯입니다.'
    )
  }

  return slot
}

function validIndex(
  value: unknown
) {
  const index =
    Number(value)

  if (
    !Number.isInteger(index) ||
    index < 0 ||
    index > 10000
  ) {
    throw new Error(
      '잘못된 청크 번호입니다.'
    )
  }

  return index
}

async function readPrivate(
  path: string
) {
  const result: any =
    await get(
      path,
      {
        access: 'private',
        useCache: false
      }
    )

  if (
    !result ||
    result.statusCode !== 200 ||
    !result.stream
  ) {
    return null
  }

  return result
}

async function readJson(
  path: string
) {
  const result =
    await readPrivate(path)

  if (!result) {
    return null
  }

  const text =
    await new Response(
      result.stream
    ).text()

  return JSON.parse(text)
}

/* =====================================
   HEALTH
===================================== */

app.get(
  '/',
  (_req, res) => {
    res.status(200).json({
      service:
        'Shorts Tracker V4 Proxy',

      status:
        'ok'
    })
  }
)

app.get(
  '/healthz',
  (_req, res) => {
    res.status(200).json({
      status:
        'ok',

      timestamp:
        new Date().toISOString()
    })
  }
)

app.get(
  '/api/health',
  (_req, res) => {
    const configured =
      Boolean(
        process.env.OPENAI_API_KEY
      )

    res
      .status(
        configured
          ? 200
          : 503
      )
      .json({
        ok:
          configured,

        provider:
          'OpenAI',

        model:
          process.env.OPENAI_MODEL ||
          'gpt-5-mini',

        keyConfigured:
          configured
      })
  }
)

app.get(
  '/api/image-health',
  (_req, res) => {
    const configured =
      Boolean(
        process.env.GEMINI_API_KEY
      )

    res
      .status(
        configured
          ? 200
          : 503
      )
      .json({
        ok:
          configured,

        providerId:
          'gemini',

        modelId:
          'gemini-3.1-flash-image',

        keyConfigured:
          configured
      })
  }
)

app.get(
  '/api/sync-health',
  (_req, res) => {
    const configured =
      Boolean(
        process.env.BLOB_READ_WRITE_TOKEN ||
        process.env.BLOB_STORE_ID
      )

    res
      .status(
        configured
          ? 200
          : 503
      )
      .json({
        ok:
          configured,

        provider:
          'Vercel Blob',

        access:
          'private',

        configured
      })
  }
)

/* =====================================
   GEMINI IMAGE
===================================== */

app.post(
  '/api/image',
  async (req, res) => {
    const apiKey =
      process.env.GEMINI_API_KEY

    if (!apiKey) {
      return res
        .status(503)
        .json({
          error: {
            message:
              'GEMINI_API_KEY is not configured'
          }
        })
    }

    const input =
      req.body?.input || {}

    const prompt =
      String(
        input.prompt || ''
      ).trim()

    if (!prompt) {
      return res
        .status(400)
        .json({
          error: {
            message:
              'prompt is required'
          }
        })
    }

    const ratio =
      String(
        input.aspectRatio ||
        '9:16'
      )

    const size =
      String(
        input.imageSize ||
        '1K'
      )

    const ratios =
      new Set([
        '1:1',
        '2:3',
        '3:2',
        '3:4',
        '4:3',
        '4:5',
        '5:4',
        '9:16',
        '16:9',
        '21:9',
        '1:4',
        '4:1',
        '1:8',
        '8:1'
      ])

    const sizes =
      new Set([
        '0.5K',
        '1K',
        '2K',
        '4K'
      ])

    const rawReferences = Array.isArray(input.references) ? input.references.slice(0, 4) : []
    const referenceBlocks = rawReferences
      .map((ref: any) => ({
        type: 'image',
        data: String(ref?.data || '').replace(/^data:[^;]+;base64,/, ''),
        mime_type: String(ref?.mimeType || ref?.mime_type || 'image/png')
      }))
      .filter((ref: any) => ref.data.length > 0)

    const interactionInput = referenceBlocks.length
      ? [
          {
            type: 'text',
            text: [
              'Use the provided reference images as identity/style anchors. Preserve face, hair, beard, age, clothing, body proportions, and core character design unless the prompt explicitly requests a scene-type transformation such as the established SD version.',
              'Generate exactly ONE final image for this CUT. Do not return a candidate sheet, variations, collage, triptych, or contact sheet.',
              prompt
            ].join('\n\n')
          },
          ...referenceBlocks
        ]
      : [
          {
            type: 'text',
            text: 'Generate exactly ONE final image for this CUT. Do not return a candidate sheet, variations, collage, triptych, or contact sheet.\n\n' + prompt
          }
        ]

    const payload = {
      model:
        'gemini-3.1-flash-image',

      input:
        interactionInput,

      response_format: [
        {
          type:
            'image',

          aspect_ratio:
            ratios.has(ratio)
              ? ratio
              : '9:16',

          image_size:
            sizes.has(size)
              ? size
              : '1K'
        }
      ]
    }

    try {
      const response =
        await fetch(
          'https://generativelanguage.googleapis.com/v1beta/interactions',
          {
            method:
              'POST',

            headers: {
              'x-goog-api-key':
                apiKey,

              'Content-Type':
                'application/json'
            },

            body:
              JSON.stringify(
                payload
              )
          }
        )

      const raw =
        await response.text()

      let data: any = {}

      try {
        data =
          raw
            ? JSON.parse(raw)
            : {}
      } catch {}

      if (
        !response.ok
      ) {
        return res
          .status(response.status)
          .json({
            error: {
              message:
                data?.error?.message ||
                raw ||
                'Gemini API request failed'
            }
          })
      }

      const image =
        findGeneratedImage(data)

      if (!image) {
        return res
          .status(502)
          .json({
            error: {
              message:
                'Gemini response had no image output'
            }
          })
      }

      return res
        .status(200)
        .json({
          image,

          meta: {
            providerId:
              'gemini',

            modelId:
              'gemini-3.1-flash-image',

            requestId:
              data?.id || null
          }
        })
    } catch (error: any) {
      return res
        .status(500)
        .json({
          error: {
            message:
              error?.message ||
              String(error)
          }
        })
    }
  }
)

/* =====================================
   OPENAI STORY
===================================== */

app.post(
  '/api/story',
  async (req, res) => {
    if (
      !process.env.OPENAI_API_KEY
    ) {
      return res
        .status(503)
        .json({
          error: {
            message:
              'OPENAI_API_KEY is not configured'
          }
        })
    }

    const body =
      req.body || {}

    const input =
      body.input || {}

    if (String(body.taskType || '') === 'visual_director') {
      const draft = input.draft || {}
      const handoff = input.handoff || {}
      const patternLibrary = handoff.productionPatternLibrary || null
      const model = String(body.modelId || process.env.OPENAI_MODEL || 'gpt-5-mini')
      const visualInstructions = [
        '당신은 경제 롱폼 영상의 GPT Visual Director다.',
        'Economics Explained 계열의 정보형 경제 롱폼 리듬을 참고하되 고유 화면·자산·배치는 복제하지 않는다.',
        '대본을 의미 단위 CUT으로 나누고 각 CUT마다 화면이 무엇을 설명해야 하는지 명확히 설계한다.',
        '경제 롱폼의 기본 편집 밀도는 분당 약 5~6 CUT을 중심값으로 한다. 일반 허용 범위는 분당 약 4~7.5 CUT이다.',
        '한 CUT의 목표 유지시간은 대체로 10~12초이며, 일반 범위는 약 8~15초다. 단순 문장 종료만으로 새 CUT을 만들지 않는다.',
        '같은 장소·같은 핵심 대상·같은 설명 흐름·같은 비교축이 이어지면 반드시 하나의 CUT으로 병합한다.',
        '새 CUT은 의미 전환, 상황/장소 전환, 핵심 시각 대상 전환, 비교축 전환처럼 시청자가 새로운 화면 설명을 실제로 필요로 할 때만 만든다.',
        '숫자 하나, 키워드 하나, 문장 하나가 바뀌었다는 이유만으로 새 CUT을 만들지 않는다.',
        'CUT 수와 신규 이미지 수는 절대 동일하게 취급하지 않는다. 같은 자산의 줌·크롭·팬·오버레이·DATA·MOTION 변주를 적극 사용한다.',
        '한 챕터를 설계한 뒤 인접 CUT 중 visualFocus와 screenGoal이 유사한 항목은 최종 출력 전에 한 번 더 병합한다.',
        '과분할보다 약간 긴 화면 유지가 낫다. 8초 미만 CUT은 강한 훅, 명확한 장면 전환, 데이터 전환처럼 필요한 경우에만 허용한다.',
        '각 CUT에는 patternIds를 반드시 1~6개 선택한다.',
        'patternIds는 제공된 Economy Production Pattern Library 원칙에 맞춰 선택하고, 장식 목적의 패턴 선택은 금지한다.',
        '한 화면에는 핵심 메시지 하나만 둔다.',
        '숫자/비교/흐름/시간축 관계가 핵심이면 화면 구조에서 그 관계가 즉시 읽혀야 한다.',
        '정확한 한글/숫자/퍼센트는 이미지 생성에 맡기지 말고 exactOverlay로 분리한다.',
        '벤치마크 채널의 캐릭터, 고유 화풍, 썸네일 배치, 장면 배열은 복제하지 않는다.',
        '반드시 지정된 JSON schema만 출력한다.'
      ].join('\n')
      const payload = {
        model,
        reasoning: { effort: 'medium' },
        instructions: visualInstructions,
        input: JSON.stringify({ draft, handoff, patternLibrary }),
        text: {
          format: {
            type: 'json_schema',
            name: 'visual_director_plan',
            strict: true,
            schema: VISUAL_DIRECTOR_SCHEMA
          }
        }
      }
      try {
        const response = await fetch('https://api.openai.com/v1/responses', {
          method:'POST',
          headers:{
            Authorization:`Bearer ${process.env.OPENAI_API_KEY}`,
            'Content-Type':'application/json'
          },
          body:JSON.stringify(payload)
        })
        const data:any = await response.json()
        if (!response.ok) {
          return res.status(response.status).json({ error:{ message:data?.error?.message || 'OpenAI visual director request failed' } })
        }
        const text = extractText(data)
        if (!text) return res.status(502).json({ error:{ message:'Visual Director response had no text output' } })
        return res.status(200).json({
          plan: JSON.parse(text),
          provider:'openai',
          model,
          usage:data?.usage || null
        })
      } catch (error:any) {
        return res.status(500).json({ error:{ message:error?.message || String(error) } })
      }
    }

    const topic =
      String(
        input.topic || ''
      ).trim()

    if (!topic) {
      return res
        .status(400)
        .json({
          error: {
            message:
              'topic is required'
          }
        })
    }

    const model =
      String(
        body.modelId ||
        process.env.OPENAI_MODEL ||
        'gpt-5-mini'
      )

    const targetSeconds =
      Math.max(
        10,
        Math.min(
          180,
          Number(
            input.targetSeconds
          ) || 45
        )
      )

    const targetCutCount =
      Math.max(
        1,
        Math.min(
          30,
          Number(
            input.targetCutCount
          ) || 8
        )
      )

    const reasoningEffort =
      [
        'minimal',
        'low',
        'medium',
        'high'
      ].includes(
        body.reasoningEffort
      )
        ? body.reasoningEffort
        : 'low'

    const payload = {
      model,

      reasoning: {
        effort:
          reasoningEffort
      },

      instructions:
        systemPrompt(
          String(
            input.seriesType ||
            'freeform'
          ),

          targetSeconds,

          targetCutCount,

          String(
            input.imageStyleNote ||
            ''
          )
        ),

      input:
        topic,

      text: {
        format: {
          type:
            'json_schema',

          name:
            'story_draft',

          strict:
            true,

          schema:
            STORY_SCHEMA
        }
      }
    }

    try {
      const response =
        await fetch(
          'https://api.openai.com/v1/responses',
          {
            method:
              'POST',

            headers: {
              Authorization:
                `Bearer ${process.env.OPENAI_API_KEY}`,

              'Content-Type':
                'application/json'
            },

            body:
              JSON.stringify(
                payload
              )
          }
        )

      const data: any =
        await response.json()

      if (
        !response.ok
      ) {
        return res
          .status(response.status)
          .json({
            error: {
              message:
                data?.error?.message ||
                'OpenAI API request failed'
            }
          })
      }

      const text =
        extractText(data)

      if (!text) {
        return res
          .status(502)
          .json({
            error: {
              message:
                'OpenAI response had no text output'
            }
          })
      }

      return res
        .status(200)
        .json({
          draft:
            JSON.parse(text),

          meta: {
            provider:
              'openai',

            model,

            responseId:
              data?.id || null,

            usage:
              data?.usage || null
          }
        })
    } catch (error: any) {
      return res
        .status(500)
        .json({
          error: {
            message:
              error?.message ||
              String(error)
          }
        })
    }
  }
)

/* =====================================
   CLOUD SYNC
===================================== */

app.get(
  '/api/sync/manifest',
  async (req, res) => {
    try {
      const key =
        getSyncKey(req)

      const manifest =
        await readJson(
          manifestPath(key)
        )

      return res
        .status(200)
        .json({
          ok:
            true,

          manifest:
            manifest || null
        })
    } catch (error: any) {
      return res
        .status(400)
        .json({
          error: {
            message:
              error?.message ||
              String(error)
          }
        })
    }
  }
)

app.post(
  '/api/sync/start',
  async (req, res) => {
    try {
      const key =
        getSyncKey(req)

      const current =
        await readJson(
          manifestPath(key)
        )

      const slot =
        current?.activeSlot === 'a'
          ? 'b'
          : 'a'

      return res
        .status(200)
        .json({
          ok:
            true,

          slot,

          chunkBytes:
            2 * 1024 * 1024,

          previousRevision:
            current?.revision ||
            null
        })
    } catch (error: any) {
      return res
        .status(400)
        .json({
          error: {
            message:
              error?.message ||
              String(error)
          }
        })
    }
  }
)

app.post(
  '/api/sync/chunk/:slot/:index',

  express.raw({
    type:
      'application/octet-stream',

    limit:
      '3mb'
  }),

  async (req, res) => {
    try {
      const key =
        getSyncKey(req)

      const slot =
        validSlot(
          req.params.slot
        )

      const index =
        validIndex(
          req.params.index
        )

      const body =
        Buffer.isBuffer(req.body)
          ? req.body
          : Buffer.from(
              req.body || []
            )

      if (
        !body.length
      ) {
        throw new Error(
          '업로드 청크가 비어 있습니다.'
        )
      }

      const blob: any =
        await put(
          chunkPath(
            key,
            slot,
            index
          ),

          body,

          {
            access:
              'private',

            allowOverwrite:
              true,

            addRandomSuffix:
              false,

            contentType:
              'application/octet-stream'
          }
        )

      return res
        .status(200)
        .json({
          ok:
            true,

          slot,

          index,

          size:
            body.length,

          etag:
            blob.etag || null
        })
    } catch (error: any) {
      return res
        .status(400)
        .json({
          error: {
            message:
              error?.message ||
              String(error)
          }
        })
    }
  }
)

app.get(
  '/api/sync/chunk/:slot/:index',
  async (req, res) => {
    try {
      const key =
        getSyncKey(req)

      const slot =
        validSlot(
          req.params.slot
        )

      const index =
        validIndex(
          req.params.index
        )

      const result: any =
        await readPrivate(
          chunkPath(
            key,
            slot,
            index
          )
        )

      if (!result) {
        return res
          .status(404)
          .json({
            error: {
              message:
                '클라우드 청크를 찾을 수 없습니다.'
            }
          })
      }

      const buffer =
        Buffer.from(
          await new Response(
            result.stream
          ).arrayBuffer()
        )

      res.setHeader(
        'Content-Type',
        'application/octet-stream'
      )

      res.setHeader(
        'Content-Length',
        String(
          buffer.length
        )
      )

      return res
        .status(200)
        .send(buffer)
    } catch (error: any) {
      return res
        .status(400)
        .json({
          error: {
            message:
              error?.message ||
              String(error)
          }
        })
    }
  }
)

app.post(
  '/api/sync/commit',
  async (req, res) => {
    try {
      const key =
        getSyncKey(req)

      const slot =
        validSlot(
          req.body?.slot
        )

      const chunkCount =
        Number(
          req.body?.chunkCount
        )

      const byteLength =
        Number(
          req.body?.byteLength
        )

      if (
        !Number.isInteger(
          chunkCount
        ) ||
        chunkCount < 1 ||
        chunkCount > 10000
      ) {
        throw new Error(
          '잘못된 청크 개수입니다.'
        )
      }

      if (
        !Number.isFinite(
          byteLength
        ) ||
        byteLength < 1
      ) {
        throw new Error(
          '잘못된 백업 크기입니다.'
        )
      }

      const current =
        await readJson(
          manifestPath(key)
        )

      const previousRevision =
        req.body
          ?.previousRevision ??
        null

      if (
        (
          current?.revision ||
          null
        ) !==
        previousRevision
      ) {
        return res
          .status(409)
          .json({
            error: {
              message:
                '다른 기기에서 클라우드 작업이 먼저 변경되었습니다. 연결 확인 후 다시 업로드해주세요.'
            }
          })
      }

      const manifest = {
        format:
          'SPB1-CLOUD',

        version:
          1,

        activeSlot:
          slot,

        chunkCount,

        byteLength,

        revision:
          randomUUID(),

        updatedAt:
          new Date()
            .toISOString()
      }

      await put(
        manifestPath(key),

        JSON.stringify(
          manifest
        ),

        {
          access:
            'private',

          allowOverwrite:
            true,

          addRandomSuffix:
            false,

          contentType:
            'application/json',

          cacheControlMaxAge:
            60
        }
      )

      return res
        .status(200)
        .json({
          ok:
            true,

          manifest
        })
    } catch (error: any) {
      return res
        .status(400)
        .json({
          error: {
            message:
              error?.message ||
              String(error)
          }
        })
    }
  }
)

export default app
