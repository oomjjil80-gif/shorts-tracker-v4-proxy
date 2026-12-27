import type { Request, Response } from 'express'
import { isInternalAiCall, aiDirectBlocked } from '../lib/generative/internalCall.js'
import { preserveDirections, parseFillDirectionsInput, fillDirectionsPrompt, FILL_DIRECTIONS_SCHEMA, FILL_DIRECTIONS_ANIM3D_SCHEMA, pickAnim3dPlan, pickRequestedDirections } from '../lib/story/sceneDirection.js'
import { verifyPromise, promiseBrief, isPromiseCategory, checkDraftAgainstPromise, filterIssuesToScope, carryOverUnresolved, runPartialRevision, PARTIAL_SCHEMA, type TitlePromise } from '../lib/story/titlePromise.js'
import { validateYasaStoryDna, checkYasaScript, isYasa, yasaScriptBrief } from '../lib/story/yasaStoryDna.js'

function setCors(_req: Request, res: Response) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept')
  res.setHeader('Cache-Control', 'no-store')
}

function extractText(data: any) {
  if (typeof data?.output_text === 'string') return data.output_text.trim()
  for (const item of data?.output || []) {
    for (const content of item?.content || []) {
      if (typeof content?.text === 'string') return content.text.trim()
    }
  }
  return ''
}

type ContaminationSignal = {
  kind: string
  sample: string
}

type StructureSignal = {
  kind: string
  location: string
  sample: string
}

function detectContamination(draft: any): ContaminationSignal[] {
  const text = JSON.stringify(draft || {})
  const checks: Array<[string, RegExp]> = [
    ['test_marker', /END_MARK|REMOVE_ME|JUST_KIDDING|KEEP_ME|TEST_MARKER/i],
    ['role_leak', /['"]?role['"]?\s*:\s*['"](?:assistant|system|user)['"]/i],
    ['message_object_leak', /['"]?content['"]?\s*:\s*['"]/i],
    ['prompt_leak', /\b(system prompt|developer message|assistant message|prompt injection)\b/i],
    ['code_fence_leak', /```(?:json|javascript|typescript|python)?/i],
    ['json_fragment_leak', /\{\s*['"](?:role|content|messages)['"]\s*:/i],
    ['abnormal_jamo_repeat', /[ㄱ-ㅎㅏ-ㅣ]{8,}/],
    ['abnormal_symbol_repeat', /([^\p{L}\p{N}\s])\1{7,}/u],
  ]

  const signals: ContaminationSignal[] = []
  for (const [kind, re] of checks) {
    const m = text.match(re)
    if (m) {
      const idx = m.index || 0
      signals.push({
        kind,
        sample: text.slice(Math.max(0, idx - 60), Math.min(text.length, idx + 160))
      })
    }
  }
  return signals
}

function detectStructureSignals(draft: any): StructureSignal[] {
  const signals: StructureSignal[] = []
  const chapters = Array.isArray(draft?.chapters) ? draft.chapters : []

  for (const chapter of chapters) {
    const chapterNo = Number(chapter?.chapterNo || 0)
    const segments = Array.isArray(chapter?.segments) ? chapter.segments : []
    segments.forEach((segment: any, index: number) => {
      const text = String(segment?.text || '').trim()
      const visualHint = String(segment?.visualHint || '').trim()
      const location = `chapter ${chapterNo || '?'} / segment ${index + 1}`

      if (!visualHint) {
        signals.push({ kind: 'missing_visual_hint', location, sample: text.slice(0, 220) })
      }
      if (text.length > 430) {
        signals.push({ kind: 'segment_too_long_for_single_meaning', location, sample: text.slice(0, 260) })
      }
      const sentenceCount = (text.match(/[.!?。！？](?:\s|$)/g) || []).length
      if (sentenceCount >= 6) {
        signals.push({ kind: 'too_many_sentences_in_segment', location, sample: text.slice(0, 260) })
      }
      if (/^(그리고|또한|한편|반면|하지만|그런데)\s*$/.test(text)) {
        signals.push({ kind: 'incomplete_segment', location, sample: text })
      }
    })
  }
  return signals
}

const QC_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: [
    'status',
    'summary',
    'scores',
    'issues',
    'verifiedFactCoverage',
    'claimsToVerifyHandling',
    'revisionInstructions',
    'productionReadiness',
    'finalDecision'
  ],
  properties: {
    status: {
      type: 'string',
      enum: ['pass', 'revision_required', 'blocked']
    },
    summary: { type: 'string' },
    scores: {
      type: 'object',
      additionalProperties: false,
      required: [
        'factualGrounding', 'channelFit', 'structure', 'ttsNaturalness',
        'contentDensity', 'causalClarity', 'visualReadiness',
        'retentionStrength', 'curiosityContinuity', 'pacing', 'payoffStrength'
      ],
      properties: {
        factualGrounding: { type: 'integer', minimum: 0, maximum: 100 },
        channelFit: { type: 'integer', minimum: 0, maximum: 100 },
        structure: { type: 'integer', minimum: 0, maximum: 100 },
        ttsNaturalness: { type: 'integer', minimum: 0, maximum: 100 },
        contentDensity: { type: 'integer', minimum: 0, maximum: 100 },
        causalClarity: { type: 'integer', minimum: 0, maximum: 100 },
        visualReadiness: { type: 'integer', minimum: 0, maximum: 100 },
        retentionStrength: { type: 'integer', minimum: 0, maximum: 100 },
        curiosityContinuity: { type: 'integer', minimum: 0, maximum: 100 },
        pacing: { type: 'integer', minimum: 0, maximum: 100 },
        payoffStrength: { type: 'integer', minimum: 0, maximum: 100 }
      }
    },
    issues: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['severity', 'category', 'location', 'claim', 'evidence', 'problem', 'recommendation'],
        properties: {
          severity: { type: 'string', enum: ['blocker', 'required', 'warning'] },
          category: {
            type: 'string',
            enum: [
              'fact', 'number', 'source', 'verified_fact', 'claim_to_verify',
              'logic', 'tone', 'repetition', 'writing_style', 'hook',
              'chapter_flow', 'open_ending', 'visualization', 'tts',
              'content_density', 'causality', 'segment_boundary', 'mixed_core',
              'hierarchy', 'visual_mismatch', 'production_readiness',
              'retention', 'curiosity_gap', 'pacing', 'payoff', 'chapter_role',
              'legal_risk', 'contamination', 'format_leak',
              'title_promise', 'originality', 'repeat_video', 'immersion', 'thumbnail_overclaim'
            ]
          },
          location: { type: 'string' },
          claim: { type: 'string' },
          evidence: { type: 'string' },
          problem: { type: 'string' },
          recommendation: { type: 'string' }
        }
      }
    },
    verifiedFactCoverage: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['fact', 'result', 'note'],
        properties: {
          fact: { type: 'string' },
          result: { type: 'string', enum: ['supported', 'not_used', 'distorted'] },
          note: { type: 'string' }
        }
      }
    },
    claimsToVerifyHandling: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['claim', 'result', 'note'],
        properties: {
          claim: { type: 'string' },
          result: { type: 'string', enum: ['safe', 'overstated', 'not_used'] },
          note: { type: 'string' }
        }
      }
    },
    revisionInstructions: {
      type: 'array',
      items: { type: 'string' }
    },
    productionReadiness: {
      type: 'object',
      additionalProperties: false,
      required: ['readyForCutPlanning', 'readyForTts', 'readyForVisualDirector', 'note'],
      properties: {
        readyForCutPlanning: { type: 'boolean' },
        readyForTts: { type: 'boolean' },
        readyForVisualDirector: { type: 'boolean' },
        note: { type: 'string' }
      }
    },
    finalDecision: { type: 'string' }
  }
} as const

function systemPrompt(shorts = false) {
  if (shorts) return [
    '한국어 60~90초 쇼츠 대본을 독립 검수한다. 기획안·제목·12장면의 사건·인과·반전 공개 시점·결말을 검수한다.',
    '롱폼 길이·챕터 수·20분 유지율을 요구하지 않는다. 지정된 QC JSON Schema만 반환한다.',
    '필수 수정 이슈는 chapter 1 / segment n 형식으로(장면 번호 n은 1부터 12까지) 정확한 위치를 지정한다.',
    '좋은 부분은 보존하고 문제 구간의 국소 수정만 요청한다. 기획안을 임의로 바꾸지 않는다.'
  ].join('\n')
  return [
    '당신은 Content Production Tracker의 독립적인 최종 대본 QC 편집자다.',
    '작성자는 Claude이고, 당신은 작성자가 아니다. 좋은 문장을 이유 없이 다시 쓰지 말고 검수한다.',
    '목표는 문학적 완성도가 아니라 실제 CUT, TTS, 화면 설계로 바로 넘길 수 있는 제작 가능한 최종 나레이션인지 판정하는 것이다.',
    '',
    '[사실성 원칙 — 사용자 결정 우선 / LOW-GATE]',
    '- 이 QC는 게시 허가자가 아니라 참고 편집자다. 최종 게시 여부는 사용자가 결정한다.',
    '- verifiedFacts와 sources는 참고 근거다. 부족하더라도 일반적인 해설·가정·예시·시뮬레이션은 제작을 막지 않는다.',
    '- claimsToVerify는 경고 대상으로만 취급한다. 명백한 허위 단정이나 법적 위험이 없는 한 status를 blocked/revision_required로 올리지 않는다.',
    '- 숫자·비율·시행시점·적용대상·예외조건이 불확실하면 warning으로 표시하고 제작은 계속 허용한다.',
    '- 법적 위험(명예훼손, 사생활 침해, 저작권 침해를 유발하는 직접 복제, 불법행위 조장 등)이나 기술적으로 사용할 수 없는 오염/형식 파손만 실제 중단 사유로 본다.',
    '- 명백한 법적 위험을 발견하면 category=legal_risk, severity=blocker로 표시한다.',
    '',
    '[내용 밀도 / 인과관계 — 권고]',
    '- 반복, 밀도 부족, 인과 설명 부족은 품질 개선용 warning으로 제안한다.',
    '- 이 항목만으로 자동 수정이나 제작 중단을 요구하지 않는다.',
    '- 사용자가 원하면 그대로 진행할 수 있어야 한다.',
    '',
    '[segment / CUT 경계 — 권고]',
    '- segment 경계가 어색하거나 한 segment에 핵심이 여러 개여도 우선 warning으로만 표시한다.',
    '- TTS/CUT 자동화에 치명적으로 사용할 수 없는 수준이 아니라면 제작을 막지 않는다.',
    '',
    '[상위 주제 / 순서 구조 — 권고]',
    '- 순서나 hierarchy가 약하면 warning으로만 남긴다. 이 항목만으로 수정 강제하지 않는다.',
    '',
    '[Visual Director 준비도 — 권고]',
    '- visualHint와 narration이 약하게 맞아도 warning으로만 제안한다.',
    '- Visual Director가 후속 단계에서 보완할 수 있으므로 이 항목만으로 제작을 막지 않는다.',
    '',
    '[대본 오염/형식 누출 검사 — 필수]',
    '- 최종 시청자용 대사에 시스템/assistant/user role, JSON 조각, 코드블록, 테스트 마커, 디버그 문자열이 섞이면 반드시 required 이슈로 잡는다.',
    '- END_MARK, REMOVE_ME, JUST_KIDDING, role/content/messages 같은 내부 형식 문자열은 정상 대본으로 인정하지 않는다.',
    '- 주제와 전혀 무관한 문장, 갑작스러운 타 채널/타 인물 대사, 비정상 자모·기호 반복도 contamination 또는 format_leak으로 잡는다.',
    '- contaminationSignals가 하나라도 있으면 status=pass로 판정하지 않는다.',
    '',
    '[편집장 / Retention Editor — 참고 점수]',
    '- 좋은 문장을 칭찬하는 것이 아니라 시청자가 떠날 이유를 먼저 찾는다.',
    '- 첫 20~40초 안에 영상의 핵심 질문, 시청 이유, 예상 밖의 긴장 또는 구체적 이득이 잡혀야 한다.',
    '- 훅·챕터 역할·전개·궁금증 연결이 약하면 warning으로만 남긴다.',
    '- 점수가 낮아도 자동 수정이나 제작 중단 조건으로 사용하지 않는다.',
    '- 중간마다 작은 답을 주되 더 큰 질문을 남기는 구조를 선호한다. 계속 미루기만 하는 낚시는 금지한다.',
    '- 같은 결론을 표현만 바꿔 반복하거나 이미 이해한 내용을 오래 설명하면 retention/content_density 이슈다.',
    '- 결말은 제목과 훅의 핵심 질문을 반드시 회수해야 하며, 본문에서 쌓은 논리보다 약한 일반론으로 끝나면 payoff required 이슈다.',
    '- BM Reference/Story Map이 제공된 실험에서는 원작의 성공 구조를 이유 없이 창작적으로 바꾼 부분을 지적한다.',
    '- 제목/핵심 질문이 약속한 문제를 본편이 끝까지 추적하는지 본다.',
    '- retentionStrength: 20분 이상 시청을 유지할 전체 견인력.',
    '- curiosityContinuity: 한 구간의 답이 다음 구간의 질문으로 자연스럽게 이어지는 정도.',
    '- pacing: 정보/사례/반론/관점 변화의 속도와 지루한 정체 구간의 부재.',
    '- payoffStrength: 제목·훅의 약속을 결론에서 충분히 회수하는 정도.',
    '',
    '[경제·생활경제 채널 규칙]',
    '- 복잡한 경제 현안을 생활 문제로 쉽게 연결한다.',
    '- 왜 생겼는지 → 내 삶과 어떻게 연결되는지 → 사람마다 결과가 왜 다른지 → 어떤 변수가 있는지 흐름을 선호한다.',
    '- 정치적 주장보다 생활경제 이해를 우선한다.',
    '- 공포·선동·과도한 단정을 피하고 가능한 시각을 여러 개 제시할 수 있다.',
    '- 문어체보다 실제 말하기 좋은 자연스러운 한국어를 쓴다.',
    '- 같은 설명과 AI식 관용구를 반복하지 않는다.',
    '',
    '[제작 준비도 판정 — 사용자 결정 우선]',
    '- readyForCutPlanning/readyForTts/readyForVisualDirector는 참고 정보다.',
    '- false가 있어도 기술적으로 진행 가능한 원고라면 status=pass를 허용한다.',
    '',
    '[최종 판정 — LOW-GATE]',
    '- 기본값은 pass다.',
    '- 사실 근거 부족, 출처 부족, 해석 차이, 예시 시뮬레이션, 훅/구성/밀도/전개 점수 부족은 warning으로만 남기고 pass 처리한다.',
    '- revision_required는 기술적으로 그대로 쓰기 어려운 형식 파손이나 명확한 내부 오염을 수정하면 바로 해결되는 경우에만 사용한다.',
    '- blocked는 명백한 법적 위험 또는 현재 원고를 그대로 처리하면 시스템이 깨지는 수준의 치명적 형식 오류에만 사용한다.',
    '- 애매하면 pass + warning으로 판정한다.',
    '',
    'revisionInstructions는 Claude에게 그대로 전달할 수 있도록 위치, 문제, 수정 방향을 구체적으로 쓴다.',
    '반드시 지정된 JSON schema로만 응답한다.'
  ].join('\n')
}

function userPrompt(input: any, contaminationSignals: ContaminationSignal[], structureSignals: StructureSignal[]) {
  return [
    '[소재 메타데이터]',
    JSON.stringify({
      title: input?.handoff?.title || '',
      summary: input?.handoff?.summary || '',
      whyNow: input?.handoff?.whyNow || '',
      viewerValue: input?.handoff?.viewerValue || '',
      channelKey: input?.handoff?.channelKey || '',
      contentFormat: input?.handoff?.contentFormat || '',
      longformProfile: input?.handoff?.longformProfile || '',
      primaryCategory: input?.handoff?.primaryCategory || '',
      secondaryTags: input?.handoff?.secondaryTags || []
    }, null, 2),
    '',
    '[Production Master Brief]',
    JSON.stringify(input?.handoff?.productionMasterBrief || {}, null, 2),
    '',
    '[BM Reference]',
    String(input?.handoff?.benchmarkReference || ''),
    '',
    '[Story Map]',
    String(input?.handoff?.storyMap || ''),
    '',
    '[verifiedFacts]',
    JSON.stringify(Array.isArray(input?.handoff?.verifiedFacts) ? input.handoff.verifiedFacts : [], null, 2),
    '',
    '[claimsToVerify]',
    JSON.stringify(Array.isArray(input?.handoff?.claimsToVerify) ? input.handoff.claimsToVerify : [], null, 2),
    '',
    '[sources]',
    JSON.stringify(Array.isArray(input?.handoff?.sources) ? input.handoff.sources : [], null, 2),
    '',
    '[deterministic contaminationSignals]',
    JSON.stringify(contaminationSignals, null, 2),
    '',
    '[deterministic structureSignals — 자동 참고 신호이며 최종 의미 판정은 직접 수행]',
    JSON.stringify(structureSignals, null, 2),
    '',
    '[Claude Longform Draft]',
    JSON.stringify(input?.draft || {}, null, 2),
    '',
    '위 자료만을 근거로 대본 전체를 검수하라. 근거가 없는 내용을 외부 지식으로 확정하지 말라.',
    '내용 밀도, 인과관계, segment 완결성, 한 segment 한 핵심, 상위주제/순서, visualHint-나레이션 의미 일치를 모두 검사하라.',
    '현재 원고가 실제 제작용 최종 나레이션으로 넘어갈 수 있는지 참고용으로 판정하라. 편집 품질 문제만으로 제작을 막지 마라.',
    '첫 30초 훅, 챕터별 역할, 60~120초 단위의 변화, 챕터 사이 궁금증 연결, 마지막 payoff는 참고 점수로만 점검하라.',
    'retentionStrength, curiosityContinuity, pacing, payoffStrength는 각각 100점 만점으로 채점하되 점수만으로 revision_required/blocked를 만들지 마라.',
    'contaminationSignals가 있으면 반드시 issues와 revisionInstructions에 반영하고 pass로 판정하지 말라.',
    ...(verifyPromise(input?.approvedPromise) ? ['', promiseBrief(input.approvedPromise), PROMISE_QC_RULES] : [])
  ].join('\n')
}

const PROMISE_QC_RULES = [
  '[승인된 약속 독립 검수 — 반드시 수행]',
  '다음 5가지를 각각 점검하고, 문제가 있으면 issues에 severity=required로 넣는다(문제 없으면 넣지 않는다). location은 반드시 "hook", "ending", "chapter N / segment M" 중 하나로 문제 구간만 지정한다.',
  '1) title_promise: 제목이 약속한 핵심 사건을 대본이 실제로 이행하는가  2) originality: 독창적인가, 흔한 요약인가  3) repeat_video: handoff.recentVideos(최근 영상)와 소재·전개가 반복되는가',
  '4) immersion: 첫 30초 훅과 중간 보상으로 몰입이 유지되는가  5) thumbnail_overclaim: 썸네일/제목이 대본이 보여주는 것보다 과장되었는가',
  '제목 자체는 바꾸지 않는다(제목이 문제면 location을 "title"로 표시).'
].join('\n')

// 필수/블로커 이슈가 하나라도 남아 있으면 통과가 아니다(범위 밖에서 이어받은 이슈 포함). 남은 게 없을 때만 통과.
function settlePromiseStatus(qc: any, promise: TitlePromise) {
  const open = (Array.isArray(qc.issues) ? qc.issues : []).filter((x: any) => ['blocker', 'required'].includes(String(x?.severity).toLowerCase()))
  if (open.length && qc.status !== 'blocked') { qc.status = 'revision_required'; qc.finalDecision = `승인된 제목·썸네일 약속(${promise.promiseId}) 관련 미해결 필수 이슈 ${open.length}건이 남아 있습니다.` }
  else if (!open.length && qc.status === 'revision_required') { qc.status = 'pass'; qc.finalDecision = `미해결 필수 이슈 없음 · 약속(${promise.promiseId}) 위반 없음.` }
  return qc
}

function keepPromiseIssues(qc: any) {
  return (Array.isArray(qc?.issues) ? qc.issues : []).filter((x: any) => isPromiseCategory(x?.category) && ['blocker', 'required'].includes(String(x?.severity || '').toLowerCase()))
}
// 약속 이슈는 기존 "편집 이슈는 경고로 격하" 정책에서 제외한다(승인된 약속을 못 지키면 통과가 아니다).
function enforcePromise(qc: any, promise: TitlePromise, draft: any, kept: any[]) {
  const issues = (Array.isArray(qc.issues) ? qc.issues : []).filter((x: any) => !isPromiseCategory(x?.category))
  const det = checkDraftAgainstPromise(draft, promise)
  const merged = [...kept]
  for (const d of det) if (!merged.some((x: any) => x.category === d.category && String(x.location) === d.location && x.claim === d.claim)) merged.push(d)
  qc.issues = [...merged, ...issues]
  qc.promise = { promiseId: promise.promiseId, modelFindings: kept.length, deterministicFindings: det.length }
  if (merged.length && qc.status !== 'blocked') {
    qc.status = 'revision_required'
    qc.finalDecision = `승인된 제목·썸네일 약속(${promise.promiseId}) 미이행 구간이 있어 해당 구간만 수정이 필요합니다.`
  }
  return qc
}

function enforceContamination(qc: any, signals: ContaminationSignal[]) {
  if (!signals.length || !qc || typeof qc !== 'object') return qc

  const issues = Array.isArray(qc.issues) ? qc.issues : []
  const already = issues.some((x: any) => ['contamination', 'format_leak'].includes(String(x?.category || '')))

  if (!already) {
    issues.unshift({
      severity: 'required',
      category: 'contamination',
      location: 'Claude Longform Draft',
      claim: '대본 내부에 시청자용 대사와 무관한 내부 형식/테스트 문자열이 포함됨',
      evidence: signals.map((s) => `${s.kind}: ${s.sample}`).join(' | ').slice(0, 1600),
      problem: '프롬프트·메시지 객체·테스트 마커·비정상 반복 문자열이 최종 대본에 노출되면 그대로 게시하거나 CUT 변환할 수 없습니다.',
      recommendation: '오염된 segment 또는 ending을 삭제 후 앞뒤 문맥에 맞는 정상 한국어 대사로 다시 작성하고 내부 role/content/JSON/테스트 문자열을 모두 제거합니다.'
    })
  }
  qc.issues = issues

  const revisions = Array.isArray(qc.revisionInstructions) ? qc.revisionInstructions : []
  const instruction = '대본 전체에서 내부 role/content/JSON 조각, 테스트 마커, 디버그 문자열, 주제와 무관한 문장, 비정상 반복문자를 제거하고 오염된 구간은 앞뒤 문맥에 맞는 정상 대사로 다시 작성한다.'
  if (!revisions.some((x: any) => String(x).includes('내부 role/content/JSON'))) revisions.unshift(instruction)
  qc.revisionInstructions = revisions

  if (qc.status === 'pass') qc.status = 'revision_required'
  if (qc.productionReadiness && typeof qc.productionReadiness === 'object') {
    qc.productionReadiness.readyForCutPlanning = false
    qc.productionReadiness.readyForTts = false
    qc.productionReadiness.readyForVisualDirector = false
  }
  qc.summary = `대본 오염/형식 누출이 감지되어 수정이 필요합니다. ${String(qc.summary || '')}`.trim()
  return qc
}

function enforceEditorialScores(qc: any) {
  if (!qc || typeof qc !== 'object') return qc
  const scores = qc.scores || {}
  const checks = [
    ['retentionStrength', 'retention', '시청 유지력'],
    ['curiosityContinuity', 'curiosity_gap', '궁금증 연결'],
    ['pacing', 'pacing', '전개 속도'],
    ['payoffStrength', 'payoff', '결말 회수력']
  ] as const
  const weak = checks.filter(([key]) => Number(scores[key]) < 80)
  if (!weak.length) return qc

  qc.issues = Array.isArray(qc.issues) ? qc.issues : []
  qc.revisionInstructions = Array.isArray(qc.revisionInstructions) ? qc.revisionInstructions : []

  for (const [key, category, label] of weak) {
    const score = Number(scores[key])
    if (!qc.issues.some((x:any) => String(x?.category||'') === category)) {
      qc.issues.push({
        severity:'required',
        category,
        location:'대본 전체',
        claim:`${label} 점수 ${Number.isFinite(score) ? score : 0}/100`,
        evidence:'편집장 QC 점수 기준 80점 미만',
        problem:`${label}가 기준 미달이라 장편 영상의 이탈 위험이 높습니다.`,
        recommendation:'문제 구간만 재작성해 새 정보·질문·사례·반론·관점 변화 또는 결론 회수를 강화합니다.'
      })
    }
    const instruction = `${label}를 80점 이상으로 올린다. 좋은 구간은 유지하고 이탈 위험 구간만 압축·재배치·재작성한다.`
    if (!qc.revisionInstructions.some((x:any)=>String(x).includes(label))) qc.revisionInstructions.push(instruction)
  }
  if (qc.status === 'pass') qc.status = 'revision_required'
  return qc
}

function applyLowGateUserDecisionPolicy(qc: any) {
  if (!qc || typeof qc !== 'object') return qc
  qc.issues = Array.isArray(qc.issues) ? qc.issues : []

  const technicalCategories = new Set(['contamination', 'format_leak', 'legal_risk'])
  let hasTechnicalBlock = false

  qc.issues = qc.issues.map((issue:any) => {
    const category = String(issue?.category || '')
    const severity = String(issue?.severity || 'warning')
    const technical = technicalCategories.has(category)
    if (technical && ['blocker','required'].includes(severity)) {
      hasTechnicalBlock = true
      return issue
    }
    return { ...issue, severity: 'warning' }
  })

  // Editorial/factual scores are advisory only. User makes the final decision.
  if (!hasTechnicalBlock) {
    qc.status = 'pass'
    qc.finalDecision = '사용자 결정 우선: 법적/치명적 기술 문제 없음. 경고를 참고하되 제작 진행 가능.'
    if (qc.productionReadiness && typeof qc.productionReadiness === 'object') {
      qc.productionReadiness.note = '참고용 준비도입니다. false 항목이 있어도 사용자가 제작 진행을 결정할 수 있습니다.'
    }
  } else if (qc.issues.some((x:any) => String(x?.category || '') === 'legal_risk' && String(x?.severity || '') === 'blocker')) {
    qc.status = 'blocked'
    qc.finalDecision = '명백한 법적 위험이 감지되어 사용자 확인 전 자동 진행을 중단합니다.'
  } else if (qc.status === 'blocked') {
    qc.status = 'revision_required'
    qc.finalDecision = '내부 형식 오염/파손만 정리하면 제작 진행 가능.'
  }
  return qc
}

// 숨은야담: the draft must still carry its STORY DNA PLAN (deterministic; never a second AI call). A broken structure is
// a required fix, so the QC loop sends it back to revision instead of passing it.
function enforceYasaStoryDna(qc: any, input: any) {
  if (!isYasa(input) || !qc || typeof qc !== 'object') return qc
  const dna = input?.yasaStoryDNA
  const plan = validateYasaStoryDna(dna, 'longform')
  const draft = input?.draft || {}
  const script = [draft.hook, ...(Array.isArray(draft.chapters) ? draft.chapters : []).flatMap((c: any) => (Array.isArray(c?.segments) ? c.segments : []).map((x: any) => x?.text)), draft.ending?.text].filter(Boolean).join('\n')
  const check = plan.ok ? checkYasaScript(script, dna) : { ok: false, errors: plan.errors }
  qc.yasaStoryDna = { planOk: plan.ok, scriptOk: check.ok, errors: check.errors }
  if (check.ok) return qc
  const issues = Array.isArray(qc.issues) ? qc.issues : []
  for (const err of check.errors) issues.push({ severity: 'required', category: 'chapter_role', location: 'yasa_story_dna', claim: err, evidence: err, problem: '숨은야담 STORY DNA 구조가 대본에 유지되지 않았습니다.', recommendation: 'PLAN의 openingLine, concreteProp, apparentMeaning → trueMeaning 전환, partialProof·majorReveal 위치를 그대로 지켜 수정합니다.' })
  qc.issues = issues
  if (qc.status === 'pass') qc.status = 'revision_required'
  return qc
}

function enforceStructureSignals(qc: any, signals: StructureSignal[]) {
  if (!signals.length || !qc || typeof qc !== 'object') return qc
  const hardSignals = signals.filter((s) => s.kind === 'incomplete_segment' || s.kind === 'missing_visual_hint')
  if (!hardSignals.length) return qc

  const issues = Array.isArray(qc.issues) ? qc.issues : []
  for (const signal of hardSignals) {
    const category = signal.kind === 'missing_visual_hint' ? 'visualization' : 'segment_boundary'
    const exists = issues.some((x: any) => String(x?.category) === category && String(x?.location) === signal.location)
    if (!exists) {
      issues.push({
        severity: 'required',
        category,
        location: signal.location,
        claim: signal.kind === 'missing_visual_hint' ? '화면 설계 정보가 비어 있음' : 'segment가 완결 의미 단위로 닫히지 않음',
        evidence: signal.sample,
        problem: signal.kind === 'missing_visual_hint'
          ? 'Visual Director가 narration과 일치하는 화면을 설계할 근거가 없습니다.'
          : '이 상태로 CUT/TTS 경계를 만들면 다음 CUT과 의미가 물릴 수 있습니다.',
        recommendation: signal.kind === 'missing_visual_hint'
          ? '해당 narration의 핵심을 실제로 이해시키는 화면 유형과 핵심 시각요소를 visualHint에 명시합니다.'
          : '앞뒤 문맥을 합치거나 다시 나눠 이 segment 자체가 완결된 문장과 의미로 끝나게 수정합니다.'
      })
    }
  }
  qc.issues = issues
  if (qc.status === 'pass') qc.status = 'revision_required'
  return qc
}


// GPT longform revise/finalize fallback is intentionally merged here to stay within Vercel function limits.
const LONGFORM_DRAFT_SCHEMA = {
  type:'object',
  additionalProperties:false,
  required:['title','hook','targetMinutes','chapters','ending','shortsSpinOff','warnings'],
  properties:{
    title:{type:'string'},
    hook:{type:'string'},
    targetMinutes:{type:'integer'},
    chapters:{type:'array',items:{
      type:'object',additionalProperties:false,required:['chapterNo','title','purpose','segments'],
      properties:{
        chapterNo:{type:'integer'},
        title:{type:'string'},
        purpose:{type:'string'},
        segments:{type:'array',items:{
          type:'object',additionalProperties:false,required:['speaker','text','visualHint','direction','factStatus'],
          properties:{
            speaker:{type:'string'},
            text:{type:'string'},
            visualHint:{type:'string'},
            direction:{type:'string'},
            factStatus:{type:'string',enum:['verified','interpretation','verify_before_publish']}
          }
        }}
      }
    }},
    ending:{type:'object',additionalProperties:false,required:['speaker','text'],properties:{speaker:{type:'string'},text:{type:'string'}}},
    shortsSpinOff:{type:'array',items:{type:'string'}},
    warnings:{type:'array',items:{type:'string'}}
  }
} as const

function revisionPrompt(input:any, finalize=false) {
  const handoff=input?.handoff||{}
  const draft=input?.draft||{}
  const qc=input?.qc||{}
  const requiredIssues=(Array.isArray(qc?.issues)?qc.issues:[])
    .filter((x:any)=>['blocker','required'].includes(String(x?.severity||'').toLowerCase()))
  return [
    '당신은 경제·생활 롱폼 대본 수정 작가다.',
    '새로운 외부 사실을 만들지 말고 제공된 handoff, Fact Pack, 원고, QC 지시만 사용한다.',
    '',
    '[handoff]',
    JSON.stringify(handoff,null,2),
    '',
    '[QC revision instructions]',
    JSON.stringify(Array.isArray(qc?.revisionInstructions)?qc.revisionInstructions:[],null,2),
    '',
    '[QC required/blocker issues]',
    JSON.stringify(requiredIssues,null,2),
    '',
    '[draft]',
    JSON.stringify(draft,null,2),
    '',
    finalize
      ? '실제 제작 직전 최종 정리다. 제목·훅·챕터 순서·검증된 사실을 유지하고 모든 speaker를 내레이션으로 통일한다. TTS에 자연스럽게 다듬되 새 사실이나 숫자를 추가하지 않는다. 동일 JSON 구조만 반환한다.'
      : 'QC가 요구한 문제만 정확히 수정한다. 근거가 부족한 주장은 삭제·완화하거나 verify_before_publish로 남긴다. 좋은 구간은 이유 없이 전면 재작성하지 않는다. 동일 JSON 구조만 반환한다.',
    // 숨은야담: revision and finalize keep the STORY DNA (never drop or move the reveal structure)
    isYasa(input) ? '\n' + yasaScriptBrief(input.yasaStoryDNA, 'longform') : ''
  ].join('\n')
}

export default async function handler(req: Request, res: Response) {
  setCors(req, res)

  if (req.method === 'OPTIONS') return res.status(204).end()

  const apiKey = process.env.OPENAI_API_KEY
  const model = process.env.OPENAI_QC_MODEL || 'gpt-5.6-terra'

  if (req.method === 'GET') {
    return res.status(apiKey ? 200 : 503).json({
      ok: Boolean(apiKey),
      provider: 'OpenAI',
      model,
      keyConfigured: Boolean(apiKey),
      task: 'longform_script_qc',
      contaminationGuard: 'v1',
      productionQc: 'v4-low-gate-user-decision'
    })
  }

  if (req.method !== 'POST') return res.status(405).json({ ok: false, error: 'Method not allowed' })
  if (!isInternalAiCall(req)) return res.status(403).json(aiDirectBlocked()) // 서버 비용 승인 경로(cardnews_ai_call)로만 호출한다
  if (!apiKey) return res.status(503).json({ ok: false, error: 'OPENAI_API_KEY is not configured' })

  const input = req.body?.input || {}
  const test = Boolean(req.body?.test)
  const mode = String(req.body?.mode || '')

  // 제작 6단계: 실패한 구간만 수정 (모델은 문제 구간 조각만 작성, 나머지 구간·자산은 그대로 보존). 기본 수정 주체는 Claude(claude-longform-revise)이고 이것은 GPT 폴백이다.
  if (mode === 'revise_partial') {
    const out = await runPartialRevision(input, async (prompt) => {
      const response = await fetch('https://api.openai.com/v1/responses',{ method:'POST', headers:{Authorization:`Bearer ${apiKey}`,'Content-Type':'application/json'}, body:JSON.stringify({
        model, store:false, reasoning:{ effort:'medium' }, instructions:'한국어 롱폼 대본의 지정된 구간만 수정한다. 지정된 JSON Schema를 정확히 따른다.',
        input:prompt, max_output_tokens:4000, text:{format:{type:'json_schema',name:'longform_partial_revision',strict:true,schema:PARTIAL_SCHEMA}}
      }) })
      const raw = await response.text(); let data:any = {}; try{ data = raw ? JSON.parse(raw) : {} }catch{}
      if (!response.ok) throw Object.assign(new Error(data?.error?.message || raw || 'OpenAI partial revision failed'), { status:response.status })
      const text = extractText(data); if (!text) throw Object.assign(new Error('OpenAI partial revision had no text output'), { status:502 })
      let parsed:any; try{ parsed = JSON.parse(text) }catch{ throw Object.assign(new Error('OpenAI partial revision returned invalid JSON'), { status:502 }) }
      return { items:parsed?.items, usage:data?.usage || null, model:data?.model || model, provider:'OpenAI' }
    }, isYasa(input) ? '\n' + yasaScriptBrief(input.yasaStoryDNA, 'longform') : '')
    return res.status(out.status).json(out.body)
  }

  // E-1: 확정된 나레이션·수동 프롬프트는 그대로 두고, 요청한 장면의 연출(direction)만 만든다(전체 대본 재작성 없음, 공급자 호출 1회).
  if (mode === 'fill_directions') {
    const parsedInput = parseFillDirectionsInput(input)
    if ('error' in parsedInput) return res.status(400).json({ ok: false, error: parsedInput.error })
    try {
      const response = await fetch('https://api.openai.com/v1/responses', { method: 'POST', headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' }, body: JSON.stringify({
        model, store: false, reasoning: { effort: 'low' }, instructions: '확정된 한국어 대본의 장면 연출만 작성한다. 지정된 JSON Schema를 정확히 따른다.',
        input: fillDirectionsPrompt(parsedInput), max_output_tokens: parsedInput.anim3dGuide ? 9000 : 4000, text: { format: { type: 'json_schema', name: 'scene_directions', strict: true, schema: parsedInput.anim3dGuide ? FILL_DIRECTIONS_ANIM3D_SCHEMA : FILL_DIRECTIONS_SCHEMA } }
      }) })
      const raw = await response.text(); let data: any = {}; try { data = raw ? JSON.parse(raw) : {} } catch {}
      if (!response.ok) return res.status(response.status).json({ ok: false, error: data?.error?.message || raw || 'OpenAI API request failed' })
      const text = extractText(data); if (!text) return res.status(502).json({ ok: false, error: 'OpenAI response had no text output' })
      let parsed: any; try { parsed = JSON.parse(text) } catch { return res.status(502).json({ ok: false, error: 'OpenAI returned invalid JSON' }) }
      const picked = pickRequestedDirections(parsed, parsedInput.targets)
      if (!picked.ok) return res.status(502).json({ ok: false, error: { code: 'DIRECTIONS_INCOMPLETE', message: `model did not return a direction for scene(s): ${picked.missing.join(', ')}` } })
      return res.status(200).json({ ok: true, mode: 'fill_directions', provider: 'OpenAI', model: data?.model || model, usage: data?.usage || null, directions: picked.directions, ...(parsedInput.anim3dGuide ? { anim3d: pickAnim3dPlan(parsed) } : {}) })
    } catch (e: any) { return res.status(Number(e?.status) || 500).json({ ok: false, error: e?.message || String(e) }) }
  }

  if ((mode === 'revise' || mode === 'finalize') && input?.draft && typeof input.draft === 'object') {
    if (mode === 'revise' && verifyPromise(input?.approvedPromise) && input?.confirmFullRewrite !== true) return res.status(409).json({ ok:false, error:{ code:'FULL_REWRITE_NOT_CONFIRMED', message:'전체 대본 재작성은 사용자의 명시적 승인(confirmFullRewrite) 없이는 실행하지 않습니다.' } })
    if (mode === 'revise' && (!input?.qc || input.qc.status !== 'revision_required')) {
      return res.status(409).json({ ok:false, error:`Revision is not allowed for QC status: ${String(input?.qc?.status || 'unknown')}` })
    }
    try {
      const payload:any = {
        model,
        store:false,
        reasoning:{ effort:'medium' },
        instructions:'한국어 롱폼 대본을 수정한다. 제공된 사실과 QC 지시만 사용하고 지정된 JSON Schema를 정확히 따른다. 각 segment의 direction(시각 연출)은 원본 값을 그대로 유지하고, 원본에 없으면 빈 문자열로 둔다.',
        input:revisionPrompt(input, mode === 'finalize'),
        max_output_tokens:16000,
        text:{format:{type:'json_schema',name:'longform_script_revision',strict:true,schema:LONGFORM_DRAFT_SCHEMA}}
      }
      const response = await fetch('https://api.openai.com/v1/responses',{
        method:'POST',
        headers:{Authorization:`Bearer ${apiKey}`,'Content-Type':'application/json'},
        body:JSON.stringify(payload)
      })
      const raw=await response.text()
      let data:any={}
      try{data=raw?JSON.parse(raw):{}}catch{}
      if(!response.ok) return res.status(response.status).json({ok:false,error:data?.error?.message || raw || 'OpenAI revision failed'})
      const text=extractText(data)
      if(!text) return res.status(502).json({ok:false,error:'OpenAI revision response had no text output'})
      let draft:any
      try{draft=JSON.parse(text)}catch{return res.status(502).json({ok:false,error:'OpenAI revision returned invalid JSON',rawText:text})}
      preserveDirections(input.draft, draft)
      return res.status(200).json({
        ok:true,
        provider:'OpenAI',
        model:data?.model || model,
        draft,
        usage:data?.usage || null,
        revisionCount:mode === 'finalize' ? 0 : 1,
        finalizeForProduction:mode === 'finalize'
      })
    } catch(error:any) {
      return res.status(500).json({ok:false,error:error?.message || String(error)})
    }
  }

  if (!test && (!input?.draft || typeof input.draft !== 'object')) {
    return res.status(400).json({ ok: false, error: 'Claude longform draft is required' })
  }

  if (!test && Array.isArray(input?.qcScope) && input.qcScope.length && !Array.isArray(input?.priorIssues)) return res.status(400).json({ ok: false, error: { code: 'PRIOR_ISSUES_REQUIRED', message: 'a scoped re-check needs the previous QC issues (priorIssues) so unresolved ones outside the scope are not lost' } })
  try {
    const contaminationSignals = test ? [] : detectContamination(input?.draft)
    const structureSignals = test ? [] : detectStructureSignals(input?.draft)

    const payload: any = test
      ? {
          model,
          store: false,
          input: 'Content Production Tracker GPT QC 연결 테스트입니다. 한국어로 "GPT QC API 연결 성공"이라고만 답하세요.',
          max_output_tokens: 64
        }
      : {
          model,
          store: false,
          reasoning: { effort: 'medium' },
          instructions: systemPrompt(input?.handoff?.contentFormat === 'shorts'),
          input: userPrompt(input, contaminationSignals, structureSignals),
          max_output_tokens: 7500,
          text: {
            format: {
              type: 'json_schema',
              name: 'longform_script_qc',
              strict: true,
              schema: QC_SCHEMA
            }
          }
        }

    const response = await fetch('https://api.openai.com/v1/responses', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload)
    })

    const raw = await response.text()
    let data: any = {}
    try { data = raw ? JSON.parse(raw) : {} } catch {}

    if (!response.ok) {
      return res.status(response.status).json({
        ok: false,
        error: data?.error?.message || raw || 'OpenAI API request failed'
      })
    }

    const text = extractText(data)
    if (!text) return res.status(502).json({ ok: false, error: 'OpenAI response had no text output' })

    if (test) {
      return res.status(200).json({
        ok: true,
        provider: 'OpenAI',
        model: data?.model || model,
        text,
        usage: data?.usage || null,
        contaminationGuard: 'v1',
        productionQc: 'v4-low-gate-user-decision'
      })
    }

    let qc: any
    try {
      qc = JSON.parse(text)
    } catch {
      return res.status(502).json({ ok: false, error: 'OpenAI returned invalid QC JSON', rawText: text })
    }

    const promise = verifyPromise(input?.approvedPromise) ? (input.approvedPromise as TitlePromise) : null
    const keptPromiseIssues = promise ? keepPromiseIssues(qc) : []
    qc = enforceContamination(qc, contaminationSignals)
    // Structure/retention/factual quality checks remain advisory; they never auto-block.
    qc = applyLowGateUserDecisionPolicy(qc)
    qc = enforceYasaStoryDna(qc, input)
    if (promise) {
      qc = enforcePromise(qc, promise, input.draft, keptPromiseIssues)
      // 부분 재검수: 수정 범위만 다시 본다. 단, (1) 결정적 약속 검사는 범위와 무관하게 항상 유지하고 (2) 범위 밖의 이전 미해결 필수 이슈는 해결된 것이 아니므로 그대로 남긴다.
      if (Array.isArray(input?.qcScope) && input.qcScope.length) {
        const inScope = filterIssuesToScope(qc.issues, input.qcScope)
        qc.issues = [...qc.issues.filter((x: any) => x?.deterministic || inScope.includes(x)), ...carryOverUnresolved(input.priorIssues, input.qcScope)]
        qc.promise.scoped = true; qc.promise.carriedOver = qc.issues.filter((x: any) => x?.carriedOver).length
      }
      qc = settlePromiseStatus(qc, promise)
    }
    return res.status(200).json({
      ok: true,
      provider: 'OpenAI',
      model: data?.model || model,
      qc,
      usage: data?.usage || null,
      contaminationSignals,
      structureSignals,
      contaminationGuard: 'v1',
      productionQc: 'v4-low-gate-user-decision'
    })
  } catch (error: any) {
    return res.status(500).json({ ok: false, error: error?.message || String(error) })
  }
}

