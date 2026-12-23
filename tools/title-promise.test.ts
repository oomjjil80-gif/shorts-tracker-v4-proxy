// 제작 6단계: 제목·썸네일 약속 잠금 → Claude 집필(승인 전 차단) → GPT 독립 검수 → 문제 구간만 수정 → 최종본 약속 확인.
// fetch는 stand-in (유료 AI 호출 없음). Run: node --import tsx --test tools/title-promise.test.ts
import { INTERNAL_AI_CALL } from '../lib/generative/internalCall.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import claudeStoryHandler from '../api/claude-story.js'
import qcHandler from '../api/gpt-script-qc.js'
import reviseHandler from '../api/claude-longform-revise.js'
import { createJobsHttp } from '../lib/jobs/http.js'
import { lockTitlePromise, issueTitlePromise, verifyPromise, finalPromiseCheck, checkDraftAgainstPromise, revisionTargets, parseLocation, mergePartial, rescopeLocations, filterIssuesToScope } from '../lib/story/titlePromise.js'

process.env.OPENAI_API_KEY ||= 'test-openai-key'
process.env.ANTHROPIC_API_KEY ||= 'test-anthropic-key'
process.env.TITLE_PROMISE_SECRET = 'test-promise-secret-0123456789'

const INPUT = { title: '월급날 통장이 비는 진짜 이유', thumbnail: { concept: '월급이 자동이체로 빠져나가는 텅 빈 통장', lines: ['월급이', '사라진 이유'] }, coreEvent: '월급이 들어오자마자 자동이체로 빠져나가는 구조를 실제 통장 내역으로 보여준다', mustShow: ['자동이체', '통장 내역'] }
const lock = () => { const r = issueTitlePromise(INPUT, new Date('2026-10-13T00:00:00Z')); assert.equal(r.ok, true); return (r as any).promise }
const seg = (text: string) => ({ speaker: '내레이션', text, visualHint: `v:${text.slice(0, 6)}`, factStatus: 'interpretation' })
const DRAFT = () => ({ title: INPUT.title, hook: '월급이 들어오면 자동이체가 먼저 가져갑니다.', targetMinutes: 5,
  chapters: [
    { chapterNo: 1, title: 'a', purpose: 'p', segments: [seg('통장 내역을 열어보면 첫 줄부터 이상합니다.'), seg('월세와 보험료가 같은 날 빠집니다.'), seg('남는 돈은 생각보다 적습니다.')] },
    { chapterNo: 2, title: 'b', purpose: 'p', segments: [seg('자동이체 목록을 정리해야 합니다.'), seg('하나씩 해지하면 달라집니다.')] }
  ], ending: { speaker: '내레이션', text: '오늘 자동이체 목록부터 열어보세요.' }, shortsSpinOff: [], warnings: [] })

function fakeFetch(respond: (url: string, body: any) => any) {
  const calls: Array<{ url: string; body: any }> = []
  const f = async (url: any, init: any) => {
    const body = JSON.parse(init.body); calls.push({ url: String(url), body })
    if (String(url).includes('anthropic') && body.output_config?.format?.schema) assertClaudeSchemaSupported(body.output_config.format.schema)
    const r = respond(String(url), body)
    if (String(url).includes('anthropic')) return new Response(JSON.stringify({ model: 'claude-test', stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(r) }] }), { status: 200 })
    return new Response(JSON.stringify({ model: 'gpt-test', output_text: JSON.stringify(r) }), { status: 200 })
  }
  return { f, calls }
}
async function call(handler: any, body: any, respond: (url: string, body: any) => any = () => ({})) {
  const { f, calls } = fakeFetch(respond), orig = globalThis.fetch; (globalThis as any).fetch = f
  try {
    let status = 0, json: any = null
    const req: any = { method: 'POST', headers: { origin: 'https://shorts-production-tracker.vercel.app', 'x-sync-key': 'k'.repeat(32) }, query: {}, body, [INTERNAL_AI_CALL]: true }
    const res: any = { setHeader() {}, status(c: number) { status = c; return this }, json(b: any) { json = b; return this }, end() { return this }, send(b: any) { json = b; return this } }
    await handler(req, res); return { status, json, calls }
  } finally { (globalThis as any).fetch = orig }
}
const QC_PASS = { status: 'pass', summary: 's', scores: {}, issues: [], verifiedFactCoverage: [], claimsToVerifyHandling: [], revisionInstructions: [], productionReadiness: { readyForCutPlanning: true, readyForTts: true, readyForVisualDirector: true, note: '' }, finalDecision: '' }
const iss = (category: string, location: string, severity = 'required') => ({ severity, category, location, claim: 'c', evidence: 'e', problem: 'p', recommendation: 'r' })

test('1 lock: validated + stable promiseId; a promise that names nothing visible, or a tampered one, is not approved', () => {
  const p = lock(); assert.match(p.promiseId, /^tp_[0-9a-f]{24}$/); assert.equal(verifyPromise(p), true)
  assert.equal(lock().promiseId, p.promiseId, 'same content -> same id')
  assert.equal(lockTitlePromise({ ...INPUT, mustShow: ['전혀다른단어'] }).ok, false, 'core event must be visible in title/thumbnail')
  assert.equal(lockTitlePromise({ ...INPUT, coreEvent: '짧음' }).ok, false)
  assert.equal(verifyPromise({ ...p, title: '다른 제목입니다 정말로' }), false); assert.equal(verifyPromise(null), false)
})

test('1b approval integrity: only the server-signed approval counts; a client-rebuilt (self-consistent sha256) promise, a swapped signature or a changed approvedAt is rejected; no secret = fail closed', () => {
  const p = lock(), rebuilt = (lockTitlePromise(INPUT, new Date('2026-10-13T00:00:00Z')) as any).promise // 내용·식별자는 맞지만 서명이 없다
  assert.equal(rebuilt.signature, undefined); assert.equal(verifyPromise(rebuilt), false, 'client-side rebuild is not an approval')
  assert.equal(verifyPromise({ ...rebuilt, signature: 'a'.repeat(64) }), false, 'made-up signature')
  assert.equal(verifyPromise({ ...p, approvedAt: '2030-01-01T00:00:00.000Z' }), false, 'approvedAt is signed')
  assert.equal(verifyPromise({ ...p, signature: p.signature.slice(0, -2) + (p.signature.endsWith('00') ? '11' : '00') }), false)
  assert.equal(verifyPromise(p, 'another-server-secret-0000'), false, 'signed by a different secret')
  assert.equal(verifyPromise(p, null), false, 'no secret configured -> nothing verifies')
  assert.equal((issueTitlePromise(INPUT, new Date(), null) as any).code, 'PROMISE_SIGNING_NOT_CONFIGURED')
  assert.equal(verifyPromise(p), true)
})

test('2 Claude: promiseFlow without an approved promise never reaches Claude (409, 0 calls); with it the prompt carries the promiseId; legacy requests are untouched', async () => {
  const draft = DRAFT()
  const blocked = await call(claudeStoryHandler, { input: { promiseFlow: true, title: 't' } }, () => draft)
  assert.equal(blocked.status, 409); assert.equal(blocked.json.error.code, 'PROMISE_NOT_APPROVED'); assert.equal(blocked.calls.length, 0)
  const p = lock()
  const forged = await call(claudeStoryHandler, { input: { promiseFlow: true, approvedPromise: { ...p, coreEvent: '위조된 핵심 사건입니다 위조' } } }, () => draft)
  assert.equal(forged.status, 409); assert.equal(forged.calls.length, 0)
  const ok = await call(claudeStoryHandler, { input: { promiseFlow: true, approvedPromise: p, title: '소재', summary: 's', targetMinutes: 5, chapterCount: 3 } }, () => draft)
  assert.equal(ok.status, 200, JSON.stringify(ok.json)); assert.equal(ok.calls.length, 1)
  const sent = ok.calls[0].body.messages[0].content
  assert.ok(sent.includes(p.promiseId) && sent.includes(p.title) && sent.includes('자동이체'), 'title, core event and promiseId reach the Claude prompt')
  const legacy = await call(claudeStoryHandler, { input: { title: '소재', summary: 's', targetMinutes: 5, chapterCount: 3 } }, () => draft)
  assert.equal(legacy.status, 200); assert.ok(!legacy.calls[0].body.messages[0].content.includes('tp_'), 'no promise -> prompt unchanged')
})

test('3 GPT QC: promise reaches the QC prompt; model findings keep severity (not downgraded); deterministic checks add what the model missed; ids echoed', async () => {
  const p = lock(), draft = DRAFT(); draft.title = '바뀐 제목입니다 정말로'; draft.chapters[0].segments[0].text = '월급 이야기를 해봅니다.'; draft.hook = '월급 얘기입니다.'
  const r = await call(qcHandler, { input: { draft, approvedPromise: p, handoff: { title: 't' } } }, () => ({ ...QC_PASS, issues: [iss('thumbnail_overclaim', 'chapter 1 / segment 2'), iss('fact', 'chapter 2 / segment 1')] }))
  assert.equal(r.status, 200, JSON.stringify(r.json))
  const sent = r.calls[0].body.input; assert.ok(sent.includes(p.promiseId) && sent.includes('thumbnail_overclaim') && sent.includes('repeat_video'), 'promise + 5 checks in the QC prompt')
  const q = r.json.qc
  assert.equal(q.status, 'revision_required'); assert.equal(q.promise.promiseId, p.promiseId)
  const promiseIssues = q.issues.filter((x: any) => ['title_promise', 'thumbnail_overclaim'].includes(x.category))
  assert.ok(promiseIssues.every((x: any) => x.severity === 'required'), 'promise issues are not downgraded to warnings')
  assert.ok(promiseIssues.some((x: any) => x.location === 'title') && promiseIssues.some((x: any) => x.category === 'thumbnail_overclaim'))
  assert.equal(q.issues.find((x: any) => x.category === 'fact').severity, 'warning', 'ordinary editorial issues keep the existing advisory policy')
  // no promise -> exactly the old behaviour
  const old = await call(qcHandler, { input: { draft: DRAFT(), handoff: { title: 't' } } }, () => ({ ...QC_PASS, issues: [iss('fact', 'chapter 1 / segment 1')] }))
  assert.equal(old.json.qc.status, 'pass'); assert.equal(old.json.qc.promise, undefined); assert.ok(!old.calls[0].body.input.includes('tp_'))
})

test('4 location mapping + partial merge: only the failing segments change; title is restored to the approved one; other segments are byte-identical', () => {
  const d = DRAFT()
  assert.deepEqual(parseLocation('chapter 1 / segment 2', d)!.map((t) => t.key), ['c1s2']); assert.deepEqual(parseLocation('hook', d)!.map((t) => t.key), ['hook'])
  assert.deepEqual(parseLocation('chapter 2', d)!.map((t) => t.key), ['c2s1', 'c2s2']); assert.equal(parseLocation('chapter 9 / segment 1', d), null); assert.equal(parseLocation('전체 구조', d), null)
  const plan = revisionTargets([iss('repeat_video', 'chapter 1 / segment 2') as any, iss('immersion', 'hook') as any, iss('title_promise', 'title') as any, iss('fact', 'chapter 2 / segment 1', 'warning') as any], d)
  assert.deepEqual(plan.targets.map((t) => t.key).sort(), ['c1s2', 'hook']); assert.equal(plan.titleRestore, true); assert.equal(plan.partial, true)
  assert.equal(revisionTargets([iss('logic', '전체 구조') as any], d).partial, false, 'unmappable issue -> full revision fallback')
  const m = mergePartial(d, [{ target: 'c1s2', text: '월세와 보험료가 자동이체로 같은 날 빠집니다.', visualHint: 'new', factStatus: 'verified' }, { target: 'c2s2', text: '범위 밖 수정 시도' }, { target: 'hook', text: '월급날 통장 내역부터 보겠습니다. 자동이체가 먼저 가져갑니다.' }], plan.targets)
  assert.deepEqual(m.changed.sort(), ['c1s2', 'hook']); assert.deepEqual(m.ignored, ['c2s2'])
  assert.deepEqual(m.draft.chapters[1], d.chapters[1], 'untouched chapter identical'); assert.deepEqual(m.draft.chapters[0].segments[0], d.chapters[0].segments[0]); assert.deepEqual(m.draft.chapters[0].segments[2], d.chapters[0].segments[2])
  assert.equal(m.draft.chapters[0].segments[1].visualHint, 'new'); assert.deepEqual(d, DRAFT(), 'input not mutated')
  assert.deepEqual(rescopeLocations(['c1s2'], d).sort(), ['chapter 1 / segment 1', 'chapter 1 / segment 2', 'chapter 1 / segment 3', 'title'])
  assert.equal(filterIssuesToScope([iss('fact', 'chapter 2 / segment 1') as any, iss('immersion', 'chapter 1 / segment 3') as any], rescopeLocations(['c1s2'], d)).length, 1)
})

test('5 revise_partial: ONE small GPT call returns only the failing pieces; title restored; scope + assets reported; unmappable issues ask for the legacy full revise', async () => {
  const p = lock(), d = DRAFT(); d.title = '바뀐 제목입니다 정말로'
  const qc = { ...QC_PASS, status: 'revision_required', issues: [iss('repeat_video', 'chapter 1 / segment 2'), iss('title_promise', 'title')] }
  const r = await call(qcHandler, { mode: 'revise_partial', input: { draft: d, qc, approvedPromise: p, handoff: {} } }, () => ({ items: [{ target: 'c1s2', text: '월세와 보험료가 자동이체로 같은 날 빠집니다.', visualHint: 'v2', factStatus: 'interpretation' }] }))
  assert.equal(r.status, 200, JSON.stringify(r.json)); assert.equal(r.calls.length, 1)
  assert.equal(r.calls[0].body.text.format.name, 'longform_partial_revision')
  assert.ok(r.calls[0].body.input.includes('c1s2') && !r.calls[0].body.input.includes('하나씩 해지하면'), 'only the target (and its neighbours) are sent, not the whole script')
  assert.equal(r.json.scope, 'partial'); assert.deepEqual(r.json.revisedTargets, ['c1s2']); assert.equal(r.json.draft.title, p.title); assert.equal(r.json.promiseId, p.promiseId)
  assert.equal(r.json.draft.chapters[0].segments[1].text, '월세와 보험료가 자동이체로 같은 날 빠집니다.'); assert.deepEqual(r.json.draft.chapters[1], d.chapters[1])
  assert.ok(r.json.qcScope.includes('chapter 1 / segment 3'))
  // title-only failure: fixed deterministically, ZERO model calls
  const t = await call(qcHandler, { mode: 'revise_partial', input: { draft: d, qc: { ...QC_PASS, status: 'revision_required', issues: [iss('title_promise', 'title')] }, approvedPromise: p } })
  assert.equal(t.calls.length, 0); assert.equal(t.json.draft.title, p.title); assert.deepEqual(t.json.revisedTargets, [])
  // unmappable -> full revise needed; no model call
  const u = await call(qcHandler, { mode: 'revise_partial', input: { draft: d, qc: { ...QC_PASS, status: 'revision_required', issues: [iss('logic', '전체 구조')] }, approvedPromise: p } })
  assert.equal(u.json.scope, 'manual_required'); assert.equal(u.calls.length, 0); assert.match(u.json.reason, /automatic whole-script rewrite is not performed/)
  // whole-draft rewrite with an approved promise needs the user's explicit confirmation (never automatic)
  const noConfirm = await call(qcHandler, { mode: 'revise', input: { draft: d, qc, approvedPromise: p, handoff: {} } }, () => d)
  assert.equal(noConfirm.status, 409); assert.equal(noConfirm.json.error.code, 'FULL_REWRITE_NOT_CONFIRMED'); assert.equal(noConfirm.calls.length, 0)
  const confirmed = await call(qcHandler, { mode: 'revise', input: { draft: d, qc, approvedPromise: p, confirmFullRewrite: true, handoff: {} } }, () => d)
  assert.equal(confirmed.status, 200); assert.equal(confirmed.calls.length, 1)
  // legacy revise path (no promise) is unchanged (whole-draft schema)
  const legacy = await call(qcHandler, { mode: 'revise', input: { draft: d, qc, handoff: {} } }, () => d)
  assert.equal(legacy.json.draft.title, d.title); assert.equal(legacy.calls[0].body.text.format.name, 'longform_script_revision')
})

test('6 scoped re-QC: only the revised scope is re-judged, but earlier unresolved required issues outside it are kept (never silently dropped to PASS); deterministic promise checks are never scoped away', async () => {
  const p = lock(), d = DRAFT(), scope = rescopeLocations(['c1s2'], d)
  const prior = [iss('immersion', 'chapter 2 / segment 2'), iss('repeat_video', 'chapter 1 / segment 2'), iss('logic', '전체 구조')]
  const r = await call(qcHandler, { input: { draft: d, approvedPromise: p, qcScope: scope, priorIssues: prior, handoff: {} } }, () => ({ ...QC_PASS, issues: [iss('immersion', 'chapter 2 / segment 1')] }))
  assert.equal(r.status, 200, JSON.stringify(r.json))
  const locs = r.json.qc.issues.map((x: any) => `${x.category}@${x.location}`).sort()
  assert.deepEqual(locs, ['immersion@chapter 2 / segment 2', 'logic@전체 구조'], 'outside-scope prior issues carried over; the in-scope prior one (c1s2) was re-judged and is gone; the new out-of-scope model finding is not counted')
  assert.ok(r.json.qc.issues.every((x: any) => x.carriedOver)); assert.equal(r.json.qc.status, 'revision_required'); assert.equal(r.json.qc.promise.carriedOver, 2)
  // nothing left unresolved -> pass
  const clean = await call(qcHandler, { input: { draft: d, approvedPromise: p, qcScope: scope, priorIssues: [iss('repeat_video', 'chapter 1 / segment 2')], handoff: {} } }, () => QC_PASS)
  assert.equal(clean.json.qc.status, 'pass'); assert.equal(clean.json.qc.promise.promiseId, p.promiseId); assert.equal(clean.json.qc.issues.length, 0)
  // a scoped re-check without the previous issues is refused (it cannot know what is still open)
  const noPrior = await call(qcHandler, { input: { draft: d, approvedPromise: p, qcScope: scope, handoff: {} } }, () => QC_PASS)
  assert.equal(noPrior.status, 400); assert.equal(noPrior.json.error.code, 'PRIOR_ISSUES_REQUIRED'); assert.equal(noPrior.calls.length, 0)
  // deterministic check (a must-show term vanished from the script) stays even though 'hook' is outside the scope
  const broken = DRAFT(); broken.hook = '월급 이야기'; broken.chapters[1].segments[0].text = '정리해야 합니다.'; broken.chapters[0].segments[0].text = '내역을 봅니다.'
  const det = await call(qcHandler, { input: { draft: broken, approvedPromise: p, qcScope: scope, priorIssues: [], handoff: {} } }, () => QC_PASS)
  assert.equal(det.json.qc.status, 'revision_required'); assert.ok(det.json.qc.issues.some((x: any) => x.deterministic && x.category === 'title_promise'))
  assert.equal(checkDraftAgainstPromise(d, p).length, 0)
})

test('6b partial revision must return EVERY requested segment; a half-fixed script is an error, not a success', async () => {
  const p = lock(), d = DRAFT()
  const qc = { ...QC_PASS, status: 'revision_required', issues: [iss('immersion', 'hook'), iss('repeat_video', 'chapter 1 / segment 2')] }
  const half = await call(reviseHandler, { input: { partial: true, draft: d, qc, approvedPromise: p, handoff: {} } }, () => ({ items: [{ target: 'hook', text: '새 훅 자동이체', visualHint: '', factStatus: 'interpretation' }] }))
  assert.equal(half.status, 502); assert.equal(half.json.ok, false); assert.equal(half.json.error.code, 'PARTIAL_INCOMPLETE'); assert.deepEqual(half.json.error.missing, ['c1s2']); assert.equal(half.json.draft, undefined)
  const empty = await call(qcHandler, { mode: 'revise_partial', input: { draft: d, qc, approvedPromise: p, handoff: {} } }, () => ({ items: [{ target: 'hook', text: '새 훅', visualHint: '', factStatus: 'interpretation' }, { target: 'c1s2', text: '   ', visualHint: '', factStatus: 'interpretation' }] }))
  assert.equal(empty.status, 502); assert.deepEqual(empty.json.error.missing, ['c1s2'])
})

test('7 final check: the finished video keeps the approved title, thumbnail lines and delivers the core event; missing inputs never pass', () => {
  const p = lock(), ok = finalPromiseCheck(p, { title: p.title, thumbnailLines: ['월급이', '사라진 이유'], narration: '통장 내역을 보면 자동이체가 먼저 빠집니다.' })
  assert.deepEqual([ok.ok, ok.promiseId, ok.failures, ok.method, ok.verifiesVideoContent], [true, p.promiseId, [], 'text_match', false])
  const bad = finalPromiseCheck(p, { title: '다른 제목', thumbnailLines: ['엉뚱한 문구'], narration: '월급 이야기' })
  assert.deepEqual(bad.failures.map((f) => f.code).sort(), ['PROMISE_NOT_DELIVERED', 'PROMISE_NOT_DELIVERED', 'THUMBNAIL_CHANGED', 'THUMBNAIL_CHANGED', 'TITLE_CHANGED'])
  assert.deepEqual(finalPromiseCheck(p, {}).failures.map((f) => f.code).sort(), ['MISSING_NARRATION', 'MISSING_THUMBNAIL', 'MISSING_TITLE'])
  assert.equal(finalPromiseCheck({ ...p, title: '위조된 제목입니다' }, { title: p.title, thumbnailLines: p.thumbnail.lines, narration: 'x' }).failures[0].code, 'PROMISE_INVALID')
})

test('8 job API tasks promise_lock / promise_final_check: auth, POST only, no database', async () => {
  const handler = createJobsHttp({ getStore: async () => { throw new Error('no db needed') }, blobs: {} as any, sourceExists: async () => true })
  const run = async (method: string, body: any, key = 'k'.repeat(32)) => { let status = 0, json: any; await handler({ method, headers: key ? { 'x-sync-key': key } : {}, query: method === 'GET' ? body : {}, body } as any, { setHeader() {}, status(c: number) { status = c; return this }, json(b: any) { json = b; return this }, end() { return this } } as any); return { status, json } }
  assert.equal((await run('POST', { taskType: 'promise_lock', ...INPUT }, '')).status, 401)
  assert.equal((await run('GET', { taskType: 'promise_lock' })).status, 405)
  const locked = await run('POST', { taskType: 'promise_lock', ...INPUT }); assert.equal(locked.status, 200); assert.equal(verifyPromise(locked.json.promise), true); assert.match(locked.json.promise.signature, /^[0-9a-f]{64}$/)
  const saved = { a: process.env.TITLE_PROMISE_SECRET, b: process.env.OPENAI_API_KEY, c: process.env.ANTHROPIC_API_KEY }
  delete process.env.TITLE_PROMISE_SECRET; delete process.env.OPENAI_API_KEY; delete process.env.ANTHROPIC_API_KEY
  try { assert.equal((await run('POST', { taskType: 'promise_lock', ...INPUT })).status, 503, 'no signing secret -> no approval can be issued') }
  finally { process.env.TITLE_PROMISE_SECRET = saved.a!; process.env.OPENAI_API_KEY = saved.b!; process.env.ANTHROPIC_API_KEY = saved.c! }
  assert.equal((await run('POST', { taskType: 'promise_lock', ...INPUT, coreEvent: '' })).status, 400)
  const chk = await run('POST', { taskType: 'promise_final_check', approvedPromise: locked.json.promise, title: INPUT.title, thumbnailLines: INPUT.thumbnail.lines, narration: '통장 내역과 자동이체' })
  assert.equal(chk.status, 200); assert.equal(chk.json.check.ok, true)
})

test('9 Claude is the default fixer: partial request sends ONLY the failing pieces to Anthropic, keeps the approved title, and the legacy whole-draft path is unchanged', async () => {
  const p = lock(), d = DRAFT(); d.title = '바뀐 제목입니다 정말로'
  const qc = { ...QC_PASS, status: 'revision_required', issues: [iss('immersion', 'hook'), iss('title_promise', 'title')] }
  const r = await call(reviseHandler, { input: { partial: true, draft: d, qc, approvedPromise: p, handoff: {} } }, () => ({ items: [{ target: 'hook', text: '월급날 통장 내역을 열면 자동이체가 먼저 가져갑니다.', visualHint: '', factStatus: 'interpretation' }] }))
  assert.equal(r.status, 200, JSON.stringify(r.json)); assert.equal(r.calls.length, 1); assert.ok(r.calls[0].url.includes('anthropic'))
  assert.ok(r.calls[0].body.messages[0].content.includes(p.promiseId) && !r.calls[0].body.messages[0].content.includes('하나씩 해지하면'), 'promise in the prompt; whole script not sent')
  assert.equal(r.json.provider, 'Anthropic'); assert.equal(r.json.scope, 'partial'); assert.deepEqual(r.json.revisedTargets, ['hook']); assert.equal(r.json.draft.title, p.title)
  assert.deepEqual(r.json.draft.chapters, d.chapters, 'every chapter/segment (and its visualHint asset text) preserved'); assert.deepEqual(r.json.qcScope.sort(), ['hook', 'title'])
  const full = await call(reviseHandler, { input: { partial: true, draft: d, qc: { ...QC_PASS, status: 'revision_required', issues: [iss('logic', '전체 구조')] }, approvedPromise: p } })
  assert.equal(full.json.scope, 'manual_required'); assert.equal(full.calls.length, 0)
  const noConfirm = await call(reviseHandler, { input: { draft: d, qc, approvedPromise: p, handoff: {} } }, () => d)
  assert.equal(noConfirm.status, 409); assert.equal(noConfirm.json.error.code, 'FULL_REWRITE_NOT_CONFIRMED'); assert.equal(noConfirm.calls.length, 0, 'no paid call without explicit confirmation')
  assert.equal((await call(reviseHandler, { input: { draft: d, qc, approvedPromise: p, confirmFullRewrite: true, handoff: {} } }, () => d)).status, 200)
  const legacy = await call(reviseHandler, { input: { draft: d, qc, handoff: {} } }, () => d)
  assert.equal(legacy.status, 200); assert.equal(legacy.json.revisionCount, 1); assert.equal(legacy.json.scope, undefined, 'no partial flag -> old whole-draft behaviour')
})


// Claude raw Structured Outputs supports minItems only at 0 or 1 and no maxItems.
// Walk the actual outbound schema, including nested items and referenced definitions.
function assertClaudeSchemaSupported(value: any): void {
  if (!value || typeof value !== 'object') return
  for (const [key, child] of Object.entries(value)) {
    assert(!['maxItems', 'minimum', 'maximum', 'multipleOf', 'minLength', 'maxLength'].includes(key), `unsupported Claude schema property: ${key}`)
    if (key === 'minItems') assert(child === 0 || child === 1, 'unsupported Claude minItems')
    assertClaudeSchemaSupported(child)
  }
}

const SHORT_BRIEF = '아이돌을 꿈꾸는 세이렌. 반전은 마지막 장면. 밝은 동화풍.'
const SHORT_INPUT = () => ({ contentFormat: 'shorts', title: '세이렌', summary: SHORT_BRIEF, targetSeconds: 80, sceneStoryboard: Array.from({ length: 12 }, (_, i) => ({ sceneIndex: i + 1, label: `scene ${i + 1}` })) })
const SHORT_DRAFT = () => ({ title: '세이렌', hook: '', targetMinutes: 1, chapters: [{ chapterNo: 1, title: '세이렌', purpose: '쇼츠', segments: Array.from({ length: 12 }, (_, i) => ({ ...seg(`장면 ${i + 1}`), sceneIndex: i + 1 })) }], ending: { speaker: '내레이션', text: '' }, shortsSpinOff: [], warnings: [] })

test('Shorts Claude uses one existing request, 12 scene schema and the saved brief', async () => {
  const r = await call(claudeStoryHandler, { input: SHORT_INPUT() }, () => SHORT_DRAFT())
  assert.equal(r.status, 200, JSON.stringify(r.json)); assert.equal(r.calls.length, 1)
  const sent = r.calls[0].body
  assert(sent.system.includes('쇼츠')); assert(!sent.system.includes('전문 롱폼'))
  assert(sent.messages[0].content.includes(SHORT_BRIEF)); assert(sent.messages[0].content.includes('80초'))
  assertClaudeSchemaSupported(sent.output_config.format.schema)
  assert.deepEqual(r.json.draft.chapters[0].segments.map((s: any) => s.sceneIndex), Array.from({ length: 12 }, (_, i) => i + 1))
})

test('Shorts malformed input is blocked before billing and invalid model scene order is rejected', async () => {
  const bad = { ...SHORT_INPUT(), sceneStoryboard: [] }
  const missing = await call(claudeStoryHandler, { input: bad })
  assert.equal(missing.status, 422); assert.equal(missing.calls.length, 0)
  const draft = SHORT_DRAFT(); draft.chapters[0].segments[1].sceneIndex = 1
  const r = await call(claudeStoryHandler, { input: SHORT_INPUT() }, () => draft)
  assert.equal(r.status, 502); assert.equal(r.calls.length, 1)
})

test('Shorts independent GPT review carries brief and asks for existing partial-revision location format', async () => {
  const r = await call(qcHandler, { input: { handoff: SHORT_INPUT(), draft: SHORT_DRAFT() } }, () => QC_PASS)
  assert.equal(r.status, 200, JSON.stringify(r.json)); assert.equal(r.calls.length, 1)
  assert(r.calls[0].body.instructions.includes('60~90초 쇼츠'))
  assert(r.calls[0].body.instructions.includes('chapter 1 / segment n'))
  assert(r.calls[0].body.input.includes(SHORT_BRIEF))
})

test('Shorts partial revision without title promise changes only the requested scene and preserves all scene identities', async () => {
  const draft = SHORT_DRAFT(), before = structuredClone(draft)
  const qc = { ...QC_PASS, status: 'revision_required', issues: [iss('logic', 'chapter 1 / segment 4')] }
  const r = await call(reviseHandler, { input: { partial: true, draft, qc, handoff: SHORT_INPUT() } }, () => ({ items: [{ target: 'c1s4', text: '수정된 네 번째 장면', visualHint: 'scene 4', factStatus: 'interpretation' }] }))
  assert.equal(r.status, 200, JSON.stringify(r.json)); assert.equal(r.json.scope, 'partial'); assert.equal(r.calls.length, 1)
  assert.equal(r.json.draft.chapters[0].segments[3].text, '수정된 네 번째 장면')
  assert.deepEqual(r.json.draft.chapters[0].segments.map((s: any) => s.sceneIndex), before.chapters[0].segments.map(s => s.sceneIndex))
  for (let i = 0; i < 12; i++) if (i !== 3) assert.deepEqual(r.json.draft.chapters[0].segments[i], before.chapters[0].segments[i])
  assert.deepEqual(draft, before)
})


test('Shorts application validation retains one chapter and exactly 12 complete scenes', async () => {
  for (const length of [0, 11, 13]) {
    const draft = SHORT_DRAFT()
    draft.chapters[0].segments = Array.from({ length }, (_, i) => ({ ...seg('scene'), sceneIndex: i + 1 }))
    const r = await call(claudeStoryHandler, { input: SHORT_INPUT() }, () => draft)
    assert.equal(r.status, 502, `scene count ${length}`)
  }
  const split = SHORT_DRAFT()
  const second = { ...split.chapters[0], chapterNo: 2, segments: split.chapters[0].segments.splice(6) }
  split.chapters.push(second)
  assert.equal((await call(claudeStoryHandler, { input: SHORT_INPUT() }, () => split)).status, 502)
  const empty = SHORT_DRAFT(); empty.chapters[0].segments[2].text = ''
  assert.equal((await call(claudeStoryHandler, { input: SHORT_INPUT() }, () => empty)).status, 502)
})

// ── Vercel → Railway 전달: 승인 발급·실행·결과 복구 요청은 기존 Railway API로 그대로 넘기고 Vercel에서는 실행하지 않는다 (무료 mock) ──
import storyRouter, { shouldForwardToRailway, forwardToRailway, FORWARDED_HEADER, RAILWAY_API_BASE } from '../api/story.js'
async function viaVercel(body: any, upstream: (url: string, init: any) => Promise<Response> | Response, o: { method?: string; headers?: Record<string, string>; timeoutMs?: number; env?: string | null } = {}) {
  const oldFetch = globalThis.fetch, oldVercel = process.env.VERCEL, upstreamCalls: Array<{ url: string; init: any }> = [], otherCalls: string[] = []
  if (o.env === null) delete process.env.VERCEL; else process.env.VERCEL = o.env ?? '1'
  ;(globalThis as any).fetch = async (url: any, init: any) => { if (String(url).startsWith(RAILWAY_API_BASE)) { upstreamCalls.push({ url: String(url), init }); return upstream(String(url), init) } otherCalls.push(String(url)); throw new Error(`unexpected network call: ${url}`) }
  try {
    const headers: any = { origin: 'https://shorts-production-tracker.vercel.app', 'x-sync-key': 'k'.repeat(32), ...(o.headers || {}) }
    const method = o.method ?? 'POST'
    const req: any = { method, headers, ...(method === 'GET' ? { query: body } : { body }) }
    let status = 0, payload: any, sent: any; const out: Record<string, string> = {}
    const res: any = { setHeader(k: string, v: string) { out[k.toLowerCase()] = v }, status(c: number) { status = c; return this }, json(b: any) { payload = b; return this }, send(b: any) { sent = b; return this }, end() { return this } }
    await storyRouter(req, res)
    return { status, payload, sent, out, upstreamCalls, otherCalls }
  } finally { globalThis.fetch = oldFetch; if (oldVercel === undefined) delete process.env.VERCEL; else process.env.VERCEL = oldVercel }
}
const j = (status: number, body: any) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const TTS_BODY = { taskType: 'tts_clips', family: 'economy', format: 'shorts', items: [{ id: 'a', text: '전달 문장입니다.' }] }

test('Vercel 전달: 승인 발급(402)·승인 후 실행(200)·결과 복구가 같은 요청 그대로 Railway로 가고 응답이 그대로 돌아온다 — Vercel에서는 실행하지 않는다', async () => {
  const quote = await viaVercel(TTS_BODY, () => j(402, { ok: false, error: { code: 'COST_APPROVAL_REQUIRED' }, estimate: { usd: 0.01, calls: 1 }, approval: { approvalId: 'a-1' } }))
  assert.equal(quote.upstreamCalls.length, 1); assert.equal(quote.upstreamCalls[0].url, `${RAILWAY_API_BASE}/api/story`)
  assert.equal(quote.upstreamCalls[0].init.method, 'POST'); assert.deepEqual(JSON.parse(quote.upstreamCalls[0].init.body), TTS_BODY) // 본문 그대로
  assert.equal(quote.upstreamCalls[0].init.headers['X-Sync-Key'], 'k'.repeat(32)); assert.equal(quote.upstreamCalls[0].init.headers[FORWARDED_HEADER], 'vercel') // 인증 그대로 + 순환 방지 표식
  assert.equal(quote.status, 402); assert.equal(quote.payload, undefined); assert.equal(JSON.parse(quote.sent.toString()).approval.approvalId, 'a-1'); assert.equal(quote.out['content-type'], 'application/json')
  assert.deepEqual(quote.otherCalls, [], 'no provider / storage call on the Vercel side')
  const approved = { ...TTS_BODY, approvalId: 'a-1', costApproved: true, approvedUsd: 0.01 }
  const run = await viaVercel(approved, () => j(200, { ok: true, ttsCalls: 1, clips: [] })); assert.equal(run.status, 200); assert.deepEqual(JSON.parse(run.upstreamCalls[0].init.body), approved)
  // 카드뉴스(승인·MASTER 이미지·복구 200 recovered:true)도 같은 경로
  const img = { taskType: 'cardnews_master_image_generate', sceneId: 'scene-01', imageInput: { profile: 'master-shorts', aspectRatio: '9:16', prompt: 'p'.repeat(30), references: [] } }
  const rec = await viaVercel(img, () => j(200, { image: { base64: 'AAAA', mimeType: 'image/png' }, recovered: true })); assert.equal(rec.status, 200); assert.equal(JSON.parse(rec.sent.toString()).recovered, true); assert.equal(rec.upstreamCalls.length, 1)
})

test('Vercel 전달: GET(쿼리)과 바이너리 응답, 헤더 보존, 대상이 아닌 요청·Railway 직접 경로·순환 요청은 전달하지 않는다', async () => {
  const get = await viaVercel({ taskType: 'tts_audio', ref: 'generative-assets/audio/x.m4a' }, () => new Response(Buffer.from([1, 2, 3]), { status: 200, headers: { 'content-type': 'audio/mp4' } }), { method: 'GET' })
  assert.equal(get.upstreamCalls[0].init.method, 'GET'); assert.match(get.upstreamCalls[0].url, /\?taskType=tts_audio&ref=generative-assets%2Faudio%2Fx\.m4a$/)
  assert.equal(get.status, 200); assert.deepEqual([...get.sent], [1, 2, 3]); assert.equal(get.out['content-type'], 'audio/mp4')
  const list = await viaVercel({ taskType: 'cardnews_list' }, () => j(200, { ok: true, projects: [] }), { method: 'GET' }); assert.equal(list.upstreamCalls.length, 1)
  assert.equal(shouldForwardToRailway({ headers: {} } as any, 'tts_assemble'), false, 'not on Vercel (no VERCEL env): the Railway/local process executes')
  const oldVercelEnv = process.env.VERCEL_ENV
  process.env.VERCEL = '1'
  process.env.VERCEL_ENV = 'production'
  try {
    for (const t of ['tts_clips', 'tts_assemble', 'tts_audio', 'cardnews_get', 'cardnews_master_image_generate', 'cardnews_image_generate', 'job_voice_preview', 'longform_voice_preview']) assert.equal(shouldForwardToRailway({ headers: {} } as any, t), true, t)
    // Existing storage-dependent mobile requests must reach production Railway/R2, not Vercel Blob.
    for (const t of ['creative_resolve', 'job_create', 'source_latest']) assert.equal(shouldForwardToRailway({ headers: {} } as any, t), true, t)
    for (const t of ['trending_get', undefined]) assert.equal(shouldForwardToRailway({ headers: {} } as any, t as any), false, String(t))
    assert.equal(shouldForwardToRailway({ headers: { [FORWARDED_HEADER]: 'vercel' } } as any, 'tts_clips'), true, 'a client-set header never decides: on Vercel the request is always forwarded')
    process.env.VERCEL_ENV = 'preview'
    for (const t of ['creative_resolve', 'job_create', 'source_latest']) assert.equal(shouldForwardToRailway({ headers: {} } as any, t), false, t)
    for (const t of ['job_voice_preview', 'longform_voice_preview']) assert.equal(shouldForwardToRailway({ headers: {} } as any, t), true, t)
  } finally {
    delete process.env.VERCEL
    if (oldVercelEnv === undefined) delete process.env.VERCEL_ENV; else process.env.VERCEL_ENV = oldVercelEnv
  }
  // Railway 직접 호출 경로(VERCEL 아님)는 전달하지 않고 기존처럼 로컬 핸들러가 처리한다 (전달 fetch 0회)
  const direct = await viaVercel({ taskType: 'cardnews_list' }, () => { throw new Error('must not forward') }, { method: 'GET', env: null })
  assert.equal(direct.upstreamCalls.length, 0)
})

test('Vercel 전달 실패·응답 유실: Vercel에서 대신 실행하지 않고, 자동 재호출 없이(전달 1회) 불명확 오류를 돌려준다', async () => {
  const down = await viaVercel(TTS_BODY, () => { throw new TypeError('fetch failed') })
  assert.equal(down.status, 502); assert.equal(down.payload.error.code, 'UPSTREAM_UNAVAILABLE'); assert.equal(down.upstreamCalls.length, 1, 'no retry'); assert.deepEqual(down.otherCalls, [], 'not executed on Vercel')
  assert.match(down.payload.error.message, /자동으로 다시 호출하지 않았습니다/); assert.ok(!JSON.stringify(down.payload).includes('k'.repeat(32)), 'no key in the error')
  // 응답이 오지 않는 경우(시간 초과): 504, 전달 1회뿐, 다시 보내지 않는다
  const oldFetch = globalThis.fetch, keepAlive = setTimeout(() => {}, 1000); let calls = 0, status = 0, payload: any // AbortSignal.timeout does not keep the event loop alive (a running server does)
  ;(globalThis as any).fetch = (_u: any, init: any) => { calls++; return new Promise((_r, rej) => init.signal.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'TimeoutError' })))) }
  try {
    const res: any = { setHeader() {}, status(c: number) { status = c; return this }, json(b: any) { payload = b; return this }, send() { return this } }
    await forwardToRailway({ method: 'POST', headers: { 'x-sync-key': 'k'.repeat(32) }, body: TTS_BODY } as any, res, { timeoutMs: 30 })
  } finally { globalThis.fetch = oldFetch; clearTimeout(keepAlive) }
  assert.equal(status, 504); assert.equal(payload.error.code, 'UPSTREAM_TIMEOUT'); assert.equal(calls, 1)
})

test('Vercel 전달: 외부에서 x-tracker-forwarded를 넣어도 항상 Railway로 전달 — 로컬(저장소 없는) 핸들러 실행 0회', async () => {
  for (const value of ['vercel', '1', 'true', 'railway', ' ']) {
    for (const body of [TTS_BODY, { taskType: 'cardnews_master_image_generate', sceneId: 'scene-01', imageInput: {} }, { taskType: 'tts_assemble', refs: [] }]) {
      const r = await viaVercel(body, () => j(402, { ok: false, error: { code: 'COST_APPROVAL_REQUIRED' }, approval: { approvalId: 'a-1' } }), { headers: { [FORWARDED_HEADER]: value } })
      assert.equal(r.upstreamCalls.length, 1, `${value}/${body.taskType}: forwarded exactly once`)
      assert.equal(r.status, 402); assert.equal(JSON.parse(r.sent.toString()).approval.approvalId, 'a-1', 'the answer is Railway\'s, not a local one')
      assert.deepEqual(r.otherCalls, [], 'local handler / provider / storage never ran on Vercel')
      assert.equal(r.upstreamCalls[0].init.headers[FORWARDED_HEADER], 'vercel') // outbound marker is ours, not the caller's
    }
  }
  // GET도 동일
  const get = await viaVercel({ taskType: 'tts_audio', ref: 'generative-assets/audio/x.m4a' }, () => new Response(Buffer.from([9]), { status: 200, headers: { 'content-type': 'audio/mp4' } }), { method: 'GET', headers: { [FORWARDED_HEADER]: 'vercel' } })
  assert.equal(get.upstreamCalls.length, 1); assert.deepEqual([...get.sent], [9])
})

test('Vercel 전달: Railway 응답 본문을 읽다 실패해도 구조화된 502/504(처리 여부 불명), 전달 1회, 대신 실행·재호출 없음', async () => {
  const unreadable = { status: 200, headers: new Headers({ 'content-type': 'application/json' }), arrayBuffer: async () => { throw new TypeError('terminated') } } as any
  const cut = await viaVercel(TTS_BODY, () => unreadable)
  assert.equal(cut.status, 502); assert.equal(cut.payload.error.code, 'UPSTREAM_UNAVAILABLE'); assert.equal(cut.payload.error.outcomeUnknown, true)
  assert.match(cut.payload.error.message, /처리 여부가 불명확/); assert.match(cut.payload.error.message, /자동으로 다시 호출하지 않았습니다/)
  assert.equal(cut.upstreamCalls.length, 1, 'forwarded once, not retried'); assert.deepEqual(cut.otherCalls, [], 'not executed on Vercel instead'); assert.equal(cut.sent, undefined, 'no partial body was relayed')
  assert.ok(!JSON.stringify(cut.payload).includes('k'.repeat(32)), 'no key in the error')
  // 헤더는 왔지만 본문 도중 시간 초과(abort): 504
  const stalled = { status: 200, headers: new Headers(), arrayBuffer: async () => { throw Object.assign(new Error('aborted'), { name: 'TimeoutError' }) } } as any
  const slow = await viaVercel(TTS_BODY, () => stalled)
  assert.equal(slow.status, 504); assert.equal(slow.payload.error.code, 'UPSTREAM_TIMEOUT'); assert.equal(slow.payload.error.outcomeUnknown, true); assert.equal(slow.upstreamCalls.length, 1)
  // 요청 자체가 실패한 경우도 같은 표식
  const down = await viaVercel(TTS_BODY, () => { throw new TypeError('fetch failed') })
  assert.equal(down.status, 502); assert.equal(down.payload.error.outcomeUnknown, true); assert.equal(down.upstreamCalls.length, 1)
  // 정상 응답은 그대로 중계(본문 읽기 성공)
  const ok = await viaVercel(TTS_BODY, () => j(200, { ok: true, ttsCalls: 0 })); assert.equal(ok.status, 200); assert.equal(JSON.parse(ok.sent.toString()).ok, true)
})

test('Vercel source playback refresh uses the Railway source registry and preserves errors', async () => {
  const body = { taskType: 'source_playback', sourceAssetId: 'src_recovery_fixture' }
  const signed = { ok: true, sourceAssetId: body.sourceAssetId, playbackUrl: 'https://r2.example.invalid/signed', validUntil: 123 }
  const result = await viaVercel(body, () => j(200, signed))
  assert.equal(result.upstreamCalls.length, 1)
  assert.equal(result.upstreamCalls[0].init.headers['X-Sync-Key'], 'k'.repeat(32))
  assert.deepEqual(JSON.parse(result.upstreamCalls[0].init.body), body)
  assert.deepEqual(JSON.parse(result.sent.toString()), signed)
  assert.deepEqual(result.otherCalls, [])
  const denied = await viaVercel(body, () => j(403, { ok: false }))
  assert.equal(denied.status, 403)
  assert.equal(denied.upstreamCalls.length, 1)
  assert.deepEqual(denied.otherCalls, [])
})
