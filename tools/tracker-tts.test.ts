// Tracker TTS for every content (no CapCut): the ONE narration engine behind tts_clips / tts_assemble. The voice is the
// Episode's resolved Creative profile through the same function as the voice preview; clips are cached per
// voice+tone+speed+text; billing/auth errors stop at once; a transient error is retried once; the narration is levelled
// once (~-17 LUFS) and its probed length is authoritative. Stand-in TTS (real mp3 from ffmpeg); no paid calls.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createMemoryBlobStore } from '../lib/jobs/blobs.js'
import { createJobsHttp } from '../lib/jobs/http.js'
import { createTrackerTts, trackerVoice } from '../lib/generative/trackerTts.js'
import { narrationChunks, NARRATION_LOUDNORM } from '../lib/generative/narration.js'
import { previewVoice } from '../lib/generative/voicePreview.js'
import { CONTENT_FAMILIES } from '../lib/generative/creativeProfile.js'
import { openAiTts } from '../lib/generative/providers.js'
import { runOk, runFfmpeg } from '../lib/media/ffmpeg.js'

const FORMATS = ['shorts', 'longform'] as const
const AUTO = { voiceProfile: 'auto', voiceTone: 'calm', voiceSpeed: 1, visualStyleProfile: 'auto' }
// stand-in TTS: a quiet tone whose length follows the text, mp3 like the real voice; every call is recorded
function standIn(fail?: (n: number) => { status: number; body: string } | null) {
  const calls: Array<{ text: string; voice: string; speed: number; instructions: string }> = []
  const tts = async (text: string, _k: string, v: any) => {
    calls.push({ text, voice: v.id, speed: v.speed, instructions: v.instructions })
    const f = fail?.(calls.length); if (f) throw new Error(`speech generation failed ${f.status}: ${f.body}`)
    const sec = Math.max(0.4, [...text].length * 0.05)
    const r = await runOk(['-f', 'lavfi', '-i', 'anullsrc=r=24000:cl=mono:d=0.15', '-f', 'lavfi', '-i', `sine=f=300:d=${sec.toFixed(2)}`, '-filter_complex', '[0][1]concat=n=2:v=0:a=1,volume=0.05', '-c:a', 'libmp3lame', '-f', 'mp3', '-'])
    return { bytes: r.stdout, contentType: 'audio/mpeg', provider: 'standin', model: 'gpt-4o-mini-tts' }
  }
  return { tts, calls }
}
const http = (handler: any, body: any) => new Promise<{ status: number; json: any }>((resolve) => {
  let status = 0
  handler({ method: 'POST', headers: { origin: 'https://shorts-production-tracker.vercel.app', 'x-sync-key': 'k'.repeat(32) }, query: {}, body } as any,
    { setHeader() {}, status(c: number) { status = c; return this }, json(b: any) { resolve({ status, json: b }); return this }, end() { return this } } as any)
})
// the real client's two steps: ask for the estimate (no provider call), then send the same request with the issued approval
const approvedClips = async (handler: any, body: any) => {
  const q = await http(handler, body)
  if (q.status !== 402) return q
  return http(handler, { ...body, costApproved: true, approvedUsd: q.json.estimate.usd, approvalId: q.json.approval.approvalId })
}
const CLIPS = [{ id: 'c1', text: '금리가 오르면 대출 이자가 먼저 늘어납니다.' }, { id: 'c2', text: '그래서 월급은 그대로인데 쓸 돈이 줄어듭니다. 이게 체감 물가입니다.' }, { id: 'c3', text: '오늘은 그 이유를 세 가지로 정리합니다.' }]

test('1-4 + 9: every family x format voices through the resolver; the narration voice IS the preview voice (voice, tone, speed)', async () => {
  for (const family of CONTENT_FAMILIES) for (const format of FORMATS) {
    for (const creative of [{ requested: AUTO }, { requested: { ...AUTO, voiceProfile: 'female-middle', voiceTone: 'neutral', voiceSpeed: 1.1 } }]) {
      const v = trackerVoice({ family, format, topic: '금리', creative }).voice
      assert.equal(v.id, previewVoice({ family, format, topic: '금리', ...creative.requested }).id, `${family}/${format}`)
    }
  }
  // the stored server-resolved profile is used as is (no second AUTO decision)
  const stored = { requested: AUTO, resolved: { voiceProfile: 'male-middle', voiceTone: 'calm', voiceSpeed: 0.9, voiceProfileId: 'x', visualStyleProfile: 'historical-dramatic' } }
  assert.equal(trackerVoice({ family: 'yasa', format: 'shorts', creative: stored }).voice.id, 'ko-lf-male-middle-calm-0.9-v2')
  // tone and speed reach the real TTS request
  const sent: any[] = []
  const f: any = async (_u: string, init: any) => { sent.push(JSON.parse(init.body)); return new Response(Buffer.from('x'), { status: 200 }) }
  await openAiTts('문장', 'k', trackerVoice({ family: 'economy', format: 'shorts', creative: { requested: { ...AUTO, voiceProfile: 'male-middle', voiceTone: 'neutral', voiceSpeed: 1.1 } } }).voice, f)
  assert.equal(sent[0].speed, 1.1); assert.match(sent[0].instructions, /자연스럽고 또렷한/); assert.equal(sent[0].model, 'gpt-4o-mini-tts')
  assert.throws(() => trackerVoice({ family: 'source', format: 'shorts' }), /unknown content/) // source Shorts keep their own audio path
})

test('5-6 + 14: clips are cached per voice+tone+speed+text (same -> 0 calls, any change -> new audio); the measured length is returned', async () => {
  const blobs: any = createMemoryBlobStore(), s = standIn()
  const t = createTrackerTts({ blobs, tts: s.tts, apiKey: () => 'k', log: () => {} })
  const body = { family: 'economy', format: 'shorts', creative: { requested: { ...AUTO, voiceProfile: 'male-middle', voiceTone: 'neutral' } }, clips: CLIPS }
  const a = await t.clips(body)
  assert.equal(a.ttsCalls, 3); assert.equal(s.calls.length, 3); assert.ok(a.clips.every((c: any) => c.seconds > 0.4 && c.chunks.every((k: any) => /^generative-assets\/audio\/[0-9a-f]{64}\.mp3$/.test(k.ref))))
  assert.ok(s.calls.every((c) => c.voice === 'ko-lf-male-middle-neutral-1.0-v2'))
  const b = await t.clips(body)
  assert.equal(b.ttsCalls, 0); assert.equal(b.cacheHits, 3); assert.equal(s.calls.length, 3); assert.deepEqual(b.clips.map((c: any) => c.seconds), a.clips.map((c: any) => c.seconds))
  await t.clips({ ...body, creative: { requested: { ...AUTO, voiceProfile: 'male-middle', voiceTone: 'calm' } } }) // another tone
  await t.clips({ ...body, creative: { requested: { ...AUTO, voiceProfile: 'male-middle', voiceTone: 'neutral', voiceSpeed: 0.9 } } }) // another speed
  await t.clips({ ...body, creative: { requested: { ...AUTO, voiceProfile: 'female-middle', voiceTone: 'neutral' } } }) // another voice
  assert.equal(s.calls.length, 12)
  // a long text is voiced in sentence chunks (never the whole script in one call)
  const long = Array.from({ length: 40 }, (_, i) => `${i + 1}번째 문장은 이렇게 이어집니다.`).join(' ')
  const chunks = narrationChunks(long, 200)
  assert.ok(chunks.length > 3 && chunks.every((c) => [...c].length <= 200) && chunks.join(' ') === long)
})

test('7-8: billing/auth stop at once (1 call, nothing stored); a transient error is retried once; a second failure stops', async () => {
  for (const [status, body, code] of [[429, '{"error":{"code":"credit_balance_exhausted"}}', 'PROVIDER_BILLING'], [429, '{"error":{"code":"insufficient_quota"}}', 'PROVIDER_BILLING'], [400, '{"error":{"code":"billing_hard_limit_reached"}}', 'PROVIDER_BILLING'], [401, '{"error":{"code":"invalid_api_key"}}', 'PROVIDER_STOP'], [403, '{}', 'PROVIDER_STOP']] as const) {
    const blobs: any = createMemoryBlobStore(), s = standIn(() => ({ status, body }))
    const handler = createJobsHttp({ getStore: async () => { throw new Error('no database') }, blobs, trackerTts: createTrackerTts({ blobs, tts: s.tts, apiKey: () => 'k', log: () => {} }) })
    const r = await approvedClips(handler, { taskType: 'tts_clips', family: 'yasa', format: 'shorts', creative: { requested: AUTO }, clips: [CLIPS[0]] })
    assert.equal(r.json.error.code, code); assert.equal(r.status, 503); assert.equal(s.calls.length, 1, code)
    assert.equal([...blobs.files.keys()].filter((k: string) => k.startsWith('generative-cache/tts/')).length, 0)
  }
  // 5xx·504 등 처리 여부가 불명확한 오류는 자동으로 다시 호출하지 않는다(승인 1회 = 공급자 호출 최대 1회): 보류 코드로 알린다
  for (const status of [503, 502, 504]) {
    const unclear = standIn(() => ({ status, body: 'upstream' })), blobs: any = createMemoryBlobStore()
    const t = createTrackerTts({ blobs, tts: unclear.tts, apiKey: () => 'k', log: () => {} }), body = { family: 'general', format: 'shorts', creative: { requested: AUTO }, clips: [CLIPS[0]] }
    await assert.rejects(() => t.clips(body, { maxCalls: 1 }), (e: any) => e.code === 'TTS_STATE_UNKNOWN')
    assert.equal(unclear.calls.length, 1, `HTTP ${status}: exactly one provider call`)
    await assert.rejects(() => t.clips(body, { maxCalls: 1 }), (e: any) => e.code === 'TTS_STATE_UNKNOWN'); assert.equal(unclear.calls.length, 1, 'held: no repeat')
  }
})

test('13-14: one levelled narration (~-17 LUFS, no clipping); its probed length is authoritative and matches the clips; assembly cached', async () => {
  const blobs: any = createMemoryBlobStore(), s = standIn()
  const t = createTrackerTts({ blobs, tts: s.tts, apiKey: () => 'k', log: () => {} })
  const body = { family: 'senior', format: 'shorts', creative: { requested: AUTO }, clips: CLIPS }
  const c = await t.clips(body)
  const refs = c.clips.flatMap((x: any) => x.chunks.map((k: any) => k.ref)), sum = c.clips.reduce((s: number, x: any) => s + x.seconds, 0)
  const n = await t.assemble({ ...body, refs })
  assert.equal(n.cache, 'MISS'); assert.equal(n.loudness, NARRATION_LOUDNORM); assert.match(n.ref, /^generative-assets\/audio\/[0-9a-f]{64}\.m4a$/)
  assert.ok(n.seconds >= sum - 0.05 && n.seconds <= sum + 0.15, `${n.seconds} vs ${sum}`)
  assert.equal(n.playbackUrl, `memory://${n.ref}`)
  const d = await mkdtemp(join(tmpdir(), 'tts-')), file = join(d, 'n.m4a'); await writeFile(file, blobs.binaries.get(n.ref))
  const meter = (await runFfmpeg(['-nostats', '-i', file, '-af', 'ebur128=peak=true', '-f', 'null', '-'])).stderr, sum2 = meter.slice(meter.lastIndexOf('Summary:'))
  const lufs = Number(/I:\s+(-?[\d.]+) LUFS/.exec(sum2)![1]), peak = Number(/Peak:\s+(-?[\d.]+) dBFS/.exec(sum2)![1])
  assert.ok(lufs >= -18.5 && lufs <= -15.5 && peak <= -1, `${lufs} LUFS, peak ${peak}`)
  const again = await t.assemble({ ...body, refs })
  assert.equal(again.cache, 'HIT'); assert.equal(again.seconds, n.seconds); assert.equal(s.calls.length, 3)
  await assert.rejects(() => t.assemble({ ...body, refs: ['../etc/passwd'] }), (e: any) => e.code === 'BAD_REQUEST')
  // the browser takes the narration bytes through the API (tts_audio), never any other stored object
  const handler = createJobsHttp({ getStore: async () => { throw new Error('no database') }, blobs, trackerTts: t })
  const got = await new Promise<{ status: number; type: string; bytes: Buffer }>((resolve) => {
    const h: Record<string, string> = {}; let status = 0
    handler({ method: 'GET', headers: { origin: 'https://shorts-production-tracker.vercel.app', 'x-sync-key': 'k'.repeat(32) }, query: { taskType: 'tts_audio', ref: n.ref } } as any,
      { setHeader(k: string, v: string) { h[k] = v }, status(c: number) { status = c; return this }, json(b: any) { resolve({ status, type: 'json', bytes: Buffer.from(JSON.stringify(b)) }); return this }, end(b: Buffer) { resolve({ status, type: h['Content-Type'], bytes: b }); return this } } as any)
  })
  assert.equal(got.status, 200); assert.equal(got.type, 'audio/mp4'); assert.ok(got.bytes.equals(blobs.binaries.get(n.ref)))
  await assert.rejects(() => t.audio(refs[0]), (e: any) => e.code === 'BAD_REQUEST')
})

// ── 과금 안전성: tts_clips 서버 승인 (기존 paidApproval 재사용). 캐시 재사용과 tts_assemble은 무료 ──
test('tts_clips: 승인 없이는 공급자 호출 0회, 승인 의사·금액 오류·재사용·변조는 거절, 캐시 재사용과 tts_assemble은 승인 없이 무료', async () => {
  const blobs: any = createMemoryBlobStore(), s = standIn()
  const handler = createJobsHttp({ getStore: async () => { throw new Error('no database') }, blobs, trackerTts: createTrackerTts({ blobs, tts: s.tts, apiKey: () => 'k', log: () => {} }) })
  const body = { taskType: 'tts_clips', family: 'economy', format: 'shorts', creative: { requested: AUTO }, clips: [CLIPS[0], CLIPS[1]] }
  const quote = async (b: any) => { const q = await http(handler, b); assert.equal(q.status, 402); assert.equal(q.json.error.code, 'COST_APPROVAL_REQUIRED'); return q.json }
  // 1) 승인 없음 → 견적만(공급자 호출 0회), 금액은 서버가 계산
  const q = await quote(body); assert.equal(s.calls.length, 0); assert.ok(q.estimate.usd > 0 && q.estimate.calls === 2); assert.equal(q.estimate.confirmed, false)
  // 2) 승인 ID가 있어도 승인 의사 false / 금액 0·음수·부족·문자열이면 호출 0회
  for (const consent of [{ costApproved: false, approvedUsd: q.estimate.usd }, { costApproved: true }, { costApproved: true, approvedUsd: 0 }, { costApproved: true, approvedUsd: -1 }, { costApproved: true, approvedUsd: 'x' }, { costApproved: true, approvedUsd: true }, { costApproved: true, approvedUsd: null }, { costApproved: true, approvedUsd: String(q.estimate.usd) }, { costApproved: true, approvedUsd: [q.estimate.usd] }, { costApproved: true, approvedUsd: q.estimate.usd / 10 }]) {
    const r = await http(handler, { ...body, approvalId: q.approval.approvalId, ...consent }); assert.equal(r.status, 402, JSON.stringify(consent)); assert.equal(r.json.error.code, 'COST_APPROVAL_REQUIRED')
  }
  assert.equal(s.calls.length, 0)
  // 3) 승인 내용을 바꿔(다른 문구) 같은 승인을 쓰지 못한다
  const tamper = await http(handler, { ...body, clips: [CLIPS[0], { id: 'z', text: '승인과 다른 문구로 바꿔치기한 요청입니다.' }], approvalId: q.approval.approvalId, costApproved: true, approvedUsd: q.estimate.usd })
  assert.equal(tamper.json.error.code, 'APPROVAL_MISMATCH'); assert.equal(s.calls.length, 0)
  // 4) 정상 승인 → 승인된 만큼만 호출, 같은 승인은 다시 쓸 수 없음
  const good = { ...body, approvalId: q.approval.approvalId, costApproved: true, approvedUsd: q.estimate.usd }
  const ok = await http(handler, good); assert.equal(ok.status, 200); assert.equal(ok.json.ttsCalls, 2); assert.equal(s.calls.length, 2)
  const retry = await http(handler, good); assert.equal(retry.status, 200); assert.equal(retry.json.ttsCalls, 0); assert.equal(s.calls.length, 2) // 응답이 유실돼 같은 요청을 다시 보내도 결과를 복구하고 과금하지 않는다
  // 5) 이미 만든 클립은 승인 없이 무료로 재사용(공급자 호출 0회)
  const again = await http(handler, body); assert.equal(again.status, 200); assert.equal(again.json.ttsCalls, 0); assert.equal(again.json.cacheHits, 2); assert.equal(s.calls.length, 2)
  // 6) 일부만 새 문구면 새 문구만 견적·호출 (승인 범위 = 새로 만드는 구간)
  const mixed = { ...body, clips: [CLIPS[0], { id: 'n', text: '아직 만들지 않은 새 문장입니다. 이것만 과금됩니다.' }] }
  const qm = await quote(mixed); assert.equal(qm.estimate.calls, 1)
  const okm = await http(handler, { ...mixed, approvalId: qm.approval.approvalId, costApproved: true, approvedUsd: qm.estimate.usd }); assert.equal(okm.status, 200); assert.equal(okm.json.ttsCalls, 1); assert.equal(s.calls.length, 3)
  // 7) 선택 장면 재생성(forceRegenerate)은 캐시가 있어도 승인이 필요하고, 승인하면 정상 재생성
  const force = { ...body, clips: [CLIPS[0]], forceRegenerate: true }
  const qf = await quote(force); assert.equal(qf.estimate.calls, 1); assert.equal(s.calls.length, 3)
  const okf = await http(handler, { ...force, approvalId: qf.approval.approvalId, costApproved: true, approvedUsd: qf.estimate.usd }); assert.equal(okf.status, 200); assert.equal(okf.json.ttsCalls, 1); assert.equal(s.calls.length, 4)
  const reuseForce = await http(handler, { ...force, approvalId: qf.approval.approvalId, costApproved: true, approvedUsd: qf.estimate.usd }); assert.equal(reuseForce.status, 409); assert.equal(reuseForce.json.error.code, 'APPROVAL_USED'); assert.equal(s.calls.length, 4) // 같은 승인으로 재생성을 두 번 할 수 없다
  // 8) tts_assemble은 ffmpeg만 쓰므로 승인 없이 가능
  const refs = ok.json.clips.flatMap((c: any) => c.chunks.map((k: any) => k.ref))
  const asm = await http(handler, { taskType: 'tts_assemble', family: 'economy', format: 'shorts', creative: { requested: AUTO }, refs }); assert.equal(asm.status, 200); assert.ok(asm.json.seconds > 0); assert.equal(s.calls.length, 4)
  // 9) 승인 기록: 월별 비용 기록에 남는다(경고용)
  assert.ok([...blobs.files.keys()].some((k: string) => k.startsWith('ai-spend/')))
})

test('tts_clips HTTP: 504 후에는 승인 1회로 공급자 호출 1회뿐이고 새 승인으로도 자동 재호출하지 않는다 (불명확한 실패 보류)', async () => {
  const blobs: any = createMemoryBlobStore(), s = standIn(() => ({ status: 504, body: 'gateway timeout' }))
  const handler = createJobsHttp({ getStore: async () => { throw new Error('no database') }, blobs, trackerTts: createTrackerTts({ blobs, tts: s.tts, apiKey: () => 'k', log: () => {} }) })
  const body = { taskType: 'tts_clips', family: 'economy', format: 'shorts', creative: { requested: AUTO }, clips: [CLIPS[0]] }
  const first = await approvedClips(handler, body)
  assert.equal(first.status, 409); assert.equal(first.json.error.code, 'TTS_STATE_UNKNOWN'); assert.equal(s.calls.length, 1, '504, 1 approval -> exactly 1 provider call')
  const again = await http(handler, body) // 불명확한 문구는 견적 전에 차단한다
  assert.equal(again.json.error.code, 'TTS_STATE_UNKNOWN'); assert.equal(s.calls.length, 1)
})

test('creative_resolve(무료·부작용 없음)가 서버의 승인 기능 표식을 알려준다 — 클라이언트는 이 표식을 확인하기 전에 유료 요청을 보내지 않는다', async () => {
  const handler = createJobsHttp({ getStore: async () => { throw new Error('no database') }, blobs: createMemoryBlobStore() as any })
  const r = await http(handler, { taskType: 'creative_resolve', family: 'economy', format: 'shorts', ...AUTO })
  assert.equal(r.status, 200); assert.equal(r.json.capabilities.ttsApproval, 1); assert.equal(r.json.capabilities.imageFlight, 1); assert.equal(r.json.capabilities.batchScenes, 1)
})

// ── 혼합 버전: 요청 구조 v2(items)는 승인 단계를 모르는 서버가 해석할 수 없어, 어떤 서버 전환에서도 미승인 생성이 시작되지 않는다 ──
test('tts_clips v2(items): 견적 단계 공급자 호출 0회 → 승인 후 정상 실행 → 같은 요청은 무료 복구, 승인 해시는 견적·실행이 동일', async () => {
  const blobs: any = createMemoryBlobStore(), s = standIn()
  const handler = createJobsHttp({ getStore: async () => { throw new Error('no database') }, blobs, trackerTts: createTrackerTts({ blobs, tts: s.tts, apiKey: () => 'k', log: () => {} }) })
  const v2 = { taskType: 'tts_clips', family: 'economy', format: 'shorts', creative: { requested: AUTO }, items: [CLIPS[0], CLIPS[1]] }
  const q = await http(handler, v2); assert.equal(q.status, 402); assert.equal(q.json.error.code, 'COST_APPROVAL_REQUIRED'); assert.equal(s.calls.length, 0, 'quote step: provider calls 0')
  assert.equal(q.json.estimate.calls, 2)
  const bad = await http(handler, { ...v2, approvalId: q.json.approval.approvalId, costApproved: true, approvedUsd: 0 }); assert.equal(bad.status, 402); assert.equal(s.calls.length, 0)
  const ok = await http(handler, { ...v2, approvalId: q.json.approval.approvalId, costApproved: true, approvedUsd: q.json.estimate.usd })
  assert.equal(ok.status, 200); assert.equal(ok.json.ttsCalls, 2); assert.equal(s.calls.length, 2); assert.equal(ok.json.clips.length, 2)
  const again = await http(handler, v2); assert.equal(again.status, 200); assert.equal(again.json.ttsCalls, 0); assert.equal(s.calls.length, 2) // 무료 캐시 복구
  const other = await http(handler, { ...v2, items: [CLIPS[0], { id: 'z', text: '승인과 다른 문구로 바꾼 v2 요청입니다.' }] }); assert.equal(other.status, 402); assert.equal(s.calls.length, 2)
})

test('v2 요청을 승인 단계 이전의 파싱(clips만 읽음)으로 받으면 공급자 호출 전에 BAD_REQUEST — 구 서버 도달 시 생성 0회', async () => {
  const s = standIn(), t = createTrackerTts({ blobs: createMemoryBlobStore() as any, tts: s.tts, apiKey: () => 'k', log: () => {} })
  // what a server without the approval step does with a v2 body: it reads input.clips only
  await assert.rejects(() => t.clips({ family: 'economy', format: 'shorts', creative: { requested: AUTO }, items: [CLIPS[0]] }), (e: any) => e.code === 'BAD_REQUEST' && /clips must be/.test(e.message))
  assert.equal(s.calls.length, 0)
})

test('tts_clips recovery verifies prior audio and quotes only the missing clip', async () => {
  for (const status of ['done','paid_unsaved']) {
    const blobs = createMemoryBlobStore(), s = standIn()
    const trackerTts = createTrackerTts({ blobs, tts: s.tts, apiKey: () => 'k', log: () => {} })
    const handler = createJobsHttp({ getStore: async () => { throw new Error('no database') }, blobs, trackerTts })
    const body = { taskType: 'tts_clips', family: 'economy', format: 'shorts', creative: { requested: AUTO }, items: [CLIPS[0]] }
    const initial = await approvedClips(handler, body)
    assert.equal(initial.status,200)
    const resultPath = [...blobs.files.keys()].find(key => key.startsWith('tts-flight/') && key.endsWith('.result.json'))
    assert.ok(resultPath)
    const record = await blobs.getJson<{ref:string;sha256:string}>(resultPath)
    assert.ok(record)
    if (status === 'paid_unsaved') await blobs.putJson(resultPath,{ status, sha256:record.sha256 },{overwrite:true})
    for (const key of blobs.files.keys()) if (key.startsWith('generative-cache/tts/')) blobs.files.delete(key)

    const recovered = await http(handler, body)
    assert.equal(recovered.status,200)
    assert.equal(recovered.json.clips[0].chunks[0].ref,record.ref)
    assert.equal(recovered.json.ttsCalls,0)
    assert.equal(s.calls.length,1)

    const mixed = {...body, items:[CLIPS[0],CLIPS[1]]}
    const quote = await http(handler,mixed)
    assert.equal(quote.status,402)
    assert.equal(quote.json.estimate.calls,1)
    const resumed = await http(handler,{...mixed,costApproved:true,approvedUsd:quote.json.estimate.usd,approvalId:quote.json.approval.approvalId})
    assert.equal(resumed.status,200)
    assert.deepEqual([resumed.json.cacheHits,resumed.json.ttsCalls,s.calls.length],[1,1,2])

    blobs.binaries.delete(record.ref)
    const blocked = await http(handler,body)
    assert.equal(blocked.status,409)
    assert.equal(blocked.json.error.code,'TTS_STATE_UNKNOWN')
    assert.equal(s.calls.length,2)
  }
})

test('tts_clips explicitly approved recovery reuses saved audio and never repeats an uncertain recovery', async () => {
  for (const recoverySucceeds of [true, false]) {
    const blobs = createMemoryBlobStore()
    const s = standIn(n => n === 2 || (n === 3 && !recoverySucceeds) ? { status: 504, body: 'response lost' } : null)
    const trackerTts = createTrackerTts({ blobs, tts: s.tts, apiKey: () => 'k', log: () => {} })
    const handler = createJobsHttp({ getStore: async () => { throw new Error('no database') }, blobs, trackerTts })
    const base = { taskType: 'tts_clips', family: 'economy', format: 'shorts', creative: { requested: AUTO } }
    const initial = await approvedClips(handler, { ...base, items: [CLIPS[0]] })
    assert.equal(initial.status, 200)
    const original = { ...base, items: [CLIPS[1]] }
    assert.equal((await approvedClips(handler, original)).status, 409)
    const unknownPath = [...blobs.files.keys()].find(path => path.endsWith('.result.json') && JSON.parse(blobs.files.get(path) ?? '{}').status === 'unknown')
    assert.ok(unknownPath)
    const unknown = await blobs.getJson(unknownPath)
    assert.equal((await http(handler, original)).status, 409)

    const request = { ...base, items: [CLIPS[0], CLIPS[1]], recoverUnknown: true }
    const [quote, duplicateQuote] = await Promise.all([http(handler, request), http(handler, request)])
    for (const response of [quote, duplicateQuote]) {
      assert.equal(response.status, 402)
      assert.equal(response.json.estimate.calls, 1)
      assert.equal(response.json.estimate.task, 'tts_clips_recovery')
      assert.match(response.json.estimate.note, /별도로 청구/)
    }
    const approval = (q: typeof quote) => ({ approvedUsd: q.json.estimate.usd, approvalId: q.json.approval.approvalId })
    assert.equal((await http(handler, { ...request, ...approval(quote) })).status, 402)
    assert.equal(s.calls.length, 2)
    const retries = await Promise.all([quote, duplicateQuote].map(q => http(handler, { ...request, ...approval(q), costApproved: true })))
    if (recoverySucceeds) {
      const recovered = retries.find(r => r.status === 200)
      assert.equal(recovered?.json.clips[0].chunks[0].ref, initial.json.clips[0].chunks[0].ref)
      assert.equal((await http(handler, original)).status, 200)
    } else {
      assert.ok(retries.every(r => r.status === 409))
      assert.equal((await http(handler, request)).status, 409)
    }
    assert.deepEqual(s.calls.map(c => c.text), [CLIPS[0].text, CLIPS[1].text, CLIPS[1].text])
    assert.deepEqual(await blobs.getJson(unknownPath), unknown)
  }
})
