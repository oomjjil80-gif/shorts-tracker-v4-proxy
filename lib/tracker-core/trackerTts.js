// V6 Tracker TTS — every new generated content (일반형 / 경제 / 야담 / 시니어, shorts and longform) is voiced by Tracker
// itself with the Episode's Creative Settings voice/tone/speed. No CapCut, no file to bring in.
//   1. the CUT narrations become clips (a CUT that repeats its parent's line, or has no line, shares the clip before it)
//   2. tts_clips voices them in small batches on the server (sentence chunks, cached per voice+tone+speed+text, billing
//      errors stop at once) and returns each clip's MEASURED length
//   3. tts_assemble joins them into ONE levelled narration (one loudness pass) and probes it again
//   4. the narration is stored as the Episode's master narration and every CUT starts where its clip starts, so the
//      cut / caption / image timing follows the real voice (not a text estimate)
// The render path is the existing master narration contract (ep.audioMode "master_narration" + cut.masterStart).
// Episodes without the marker (made before, or by hand) keep their own audio flow unchanged.
import { assertPipelineReady } from "./storyboardSheet.js";
import { recalcAudioModeDurations } from "./model.js";

export const TRACKER_TTS = "tracker_tts";
// Keep each HTTP request short: a 12-clip batch previously outlived the mobile connection
// (HTTP 499 after the server had already paid for and cached the clips).
// Clip caching on the server makes subsequent calls reuse completed audio.
const BATCH = 2;

export const isTrackerTtsEpisode = (ep) => ep?.narrationSource === TRACKER_TTS && !!ep?.creativeProfile?.family && ep?.formatType !== "text_card";

// mark a NEW Episode (or ProductionPlan) as voiced by Tracker
export function markTrackerTts(target) {
  if (target) target.narrationSource = TRACKER_TTS;
  return target;
}

const clean = (v) => String(v || "").replace(/\s+/g, " ").trim();

// Remove speaker metadata only when it appears at the beginning of a spoken line.
// Never speak empty/ellipsis-only stage directions. Keep actual dialogue intact.
export function spokenTtsText(value) {
  return String(value || "").split(/\n/).map(line => {
    let text = line.trim();
    text = text.replace(/(^|[.!?。！？]\s+)(?:단골|장인|손님|주인|상인|나레이터|내레이터|해설|화자|거인|폴리페모스|오디세우스)\s*[:：]\s*/gu, "$1");
    return /^(?:[.…\s-]+|\([^)]*\)|\[[^\]]*\])$/u.test(text) ? "" : text;
  }).filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
}

// CUT narrations -> clips. Each clip lists the CUTs that share its voice.
export function trackerTtsGroups(cuts = []) {
  const groups = [];
  let prevParent = null, prevText = null;
  (Array.isArray(cuts) ? cuts : []).forEach((cut, i) => {
    const text = spokenTtsText(cut?.narration);
    const parent = Number(cut?.simpleParentIndex);
    const hasParent = Number.isFinite(parent) && parent > 0;
    const repeat = !!text && hasParent && parent === prevParent && text === prevText;
    if (text && !repeat) groups.push({ text, cutIndexes: [i] });
    else if (groups.length) groups[groups.length - 1].cutIndexes.push(i);
    else groups.push({ text: "", cutIndexes: [i] }); // a silent opening CUT joins the first spoken clip below
    if (text) { prevParent = hasParent ? parent : null; prevText = text; }
  });
  if (groups.length > 1 && !groups[0].text) { groups[1].cutIndexes.unshift(...groups[0].cutIndexes); groups.shift(); }
  return groups.filter((g) => g.text);
}

export function trackerTtsFingerprint(ep) {
  const value = JSON.stringify([trackerTtsGroups(ep?.cuts).map((g) => [g.text, g.cutIndexes.length]), voiceRequest(ep).creative]);
  let h = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) { h ^= value.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return `${value.length}:${(h >>> 0).toString(16).padStart(8, "0")}`;
}

function voiceRequest(ep) {
  const cp = ep?.creativeProfile || {};
  const format = cp.format || (ep?.contentFormat === "longform" ? "longform" : "shorts");
  return { family: cp.family, format, topic: ep?.topic || ep?.title || "", creative: { requested: cp.requested || {}, resolved: cp.resolved || null } };
}

// the voice is ready when it was made for exactly these lines and these settings
export const trackerTtsReady = (ep) => !!ep?.masterNarration?.assetId && ep?.trackerTts?.status === "ready" && ep.trackerTts.fingerprint === trackerTtsFingerprint(ep);

// CUT starts from the measured clip lengths: a clip's CUTs split its time evenly; CUT1 starts at 0
export function applyTrackerTiming(ep, groups, clipSeconds) {
  const cuts = ep.cuts || [];
  let t = 0;
  groups.forEach((g, gi) => {
    const secs = Number(clipSeconds[gi]) || 0, step = secs / g.cutIndexes.length;
    g.cutIndexes.forEach((ci, k) => { if (cuts[ci]) cuts[ci].masterStart = Number((t + step * k).toFixed(3)); });
    t += secs;
  });
  if (cuts[0]) cuts[0].masterStart = 0;
  ep.audioMode = "master_narration";
  recalcAudioModeDurations(ep);
  return t;
}

const friendly = (err, stage = "unknown") => {
  const m = String(err?.message || err || "");
  const phase = { voice: "음성 생성", assemble: "음성 합치기", download: "음성 다운로드", save: "휴대폰 저장", timing: "음성 시간 정렬" }[stage] || "음성 처리";
  if (/billing|quota|credit|payment/i.test(m)) return `${phase} 실패: 음성 서비스의 잔액 또는 사용 한도를 확인해 주세요. 비용이 발생할 수 있으니 반복 실행하지 마세요.`;
  if (/401|403|unauthoriz|forbidden|auth/i.test(m)) return `${phase} 실패: 음성 서비스 인증 또는 접근 권한을 확인해 주세요.`;
  if (/429|rate.limit/i.test(m)) return `${phase} 실패: 요청 제한이 발생했습니다. 즉시 재시도하지 마세요.`;
  if (/413|quotaexceeded|storage|indexeddb/i.test(m)) return `${phase} 실패: 저장 용량 또는 파일 크기 제한을 확인해 주세요.`;
  if (/timeout|timed.out|network|fetch failed/i.test(m)) return `${phase} 실패: 연결 또는 응답 시간 초과입니다. 반복 결제 가능성을 확인한 뒤 재시도하세요.`;
  const code = String(err?.code || err?.cause?.code || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 60);
  const safeDetail = m.replace(/https?:\/\/\S+/g, "[URL]").replace(/(?:sk-|Bearer\s+)[A-Za-z0-9_-]{12,}/gi, "[비공개]").replace(/(?:api[_-]?key|token|secret|password)\s*[:=]\s*\S+/gi, "[비공개]").slice(0, 180);
  return `${phase} 실패${code ? ` [${code}]` : ""}: ${safeDetail || "상세 오류가 없습니다."} 자동 재시도하지 마세요.`;
};

// make (or reuse) the Episode's narration. deps: { client (jobsClient), putAsset, deleteAsset?, onProgress? }
// confirmCost({ usd, calls, batches }): asked ONCE, only when the server must generate clips (cached clips are free). Without it nothing paid starts.
export async function makeTrackerNarration(ep, { client, putAsset, deleteAsset, onProgress = () => {}, repairCutIndex = null, confirmCost, recoverUnknown = false }) {
  assertPipelineReady(ep, "audio"); // 새 프로젝트: 제작 순서가 끝나지 않았으면 견적·비용 승인 전에 멈춘다(탭 이동과 무관)
  const groups = trackerTtsGroups(ep.cuts);
  if (!groups.length) throw new Error("대본에 읽을 문장이 없습니다. 대본을 먼저 확인해 주세요.");
  const base = voiceRequest(ep), fingerprint = trackerTtsFingerprint(ep);
  const previous = ep.trackerTts;
  const reusable = Array.isArray(previous?.groupClips) && previous.fingerprint === fingerprint
    && previous.groupClips.length === groups.length && previous.groupClips.every((c, i) =>
      c.text === groups[i].text && Array.isArray(c.refs) && c.refs.length && Number(c.seconds) > 0);
  if (repairCutIndex !== null && (!reusable || !Number.isInteger(repairCutIndex) || repairCutIndex < 0 || repairCutIndex >= (ep.cuts || []).length))
    throw new Error("장면별 음성 정보가 없습니다. 기존 음성을 유지합니다.");
  const repairGroup = repairCutIndex === null ? -1 : groups.findIndex(g => g.cutIndexes.includes(repairCutIndex));
  if (repairCutIndex !== null && repairGroup < 0) throw new Error("선택한 장면에 대사가 없습니다.");
  const clipSeconds = [], refs = [], groupClips = [];
  let voiceProfileId = repairCutIndex === null ? "" : previous.voiceProfileId, ttsCalls = 0, cacheHits = 0;
  let failureStage = "voice";
  try {
    onProgress({ stage: "voice", done: 0, total: groups.length });
    // every request first: the server answers free (cached) ones at once and quotes the rest, ONE confirmation covers them all
    const requests = [];
    for (let i = 0; i < groups.length; i += BATCH) {
      const pending = groups.slice(i, i + BATCH).map((g, k) => ({ g, index: i + k }))
        .filter(({ index }) => repairCutIndex === null || index === repairGroup);
      requests.push(pending.length ? { ...base, forceRegenerate: repairCutIndex !== null, clips: pending.map(({ g, index }) => ({ id: String(index), text: g.text })) } : null);
    }
    const completed = new Set();
    const approved = typeof client.ttsClipsApproved === "function"
      ? await client.ttsClipsApproved(requests, { confirm: confirmCost, recoverUnknown, onResult: (r) => {
        completed.add(r);
        const done = [...completed].reduce((n, i) => n + (requests[i]?.clips.length || 0), 0);
        onProgress({ stage: "voice", done, total: groups.length });
      } })
      : null;
    for (let i = 0; i < groups.length; i += BATCH) {
      const request = requests[i / BATCH];
      const response = approved ? approved[i / BATCH] : (request ? await client.ttsClips(request) : null);
      if (response) {
        voiceProfileId = response.voiceProfileId || voiceProfileId;
        ttsCalls += Number(response.ttsCalls) || 0;
        cacheHits += Number(response.cacheHits) || 0;
      }
      const generated = new Map((response?.clips || []).map(c => [Number(c.id), c]));
      for (let j = i; j < Math.min(i + BATCH, groups.length); j++) {
        const g = groups[j];
        const c = repairCutIndex !== null && j !== repairGroup ? previous.groupClips[j] : generated.get(j);
        if (!c || !Number.isFinite(Number(c.seconds)) || Number(c.seconds) <= 0)
          throw new Error("음성 클립 응답이 누락됐습니다. 기존 음성은 유지됩니다.");
        const clipRefs = c.refs || c.chunks?.map(chunk => chunk.ref);
        if (!Array.isArray(clipRefs) || !clipRefs.length || clipRefs.some(ref => !ref))
          throw new Error("음성 클립 참조가 누락됐습니다. 기존 음성은 유지됩니다.");
        clipSeconds.push(Number(c.seconds));
        refs.push(...clipRefs);
        groupClips.push({ text: g.text, seconds: Number(c.seconds), refs: [...clipRefs] });
      }
      onProgress({ stage: "voice", done: Math.min(groups.length, i + BATCH), total: groups.length });
    }
    failureStage = "assemble";
    onProgress({ stage: "assemble" });
    const n = await client.ttsAssemble({ ...base, refs });
    failureStage = "download";
    const blob = await client.ttsAudio(n.ref);
    const old = ep.masterNarration?.assetId;
    failureStage = "save";
    const asset = await putAsset({ episodeId: ep.id, kind: "audio", role: "master_narration", blob, originalFileName: "tracker_tts_narration.m4a" });
    const seconds = Number(n.seconds);
    // the assembled narration is authoritative: if it is a frame longer than the clips, the last CUT takes it
    failureStage = "timing";
    const oldStarts = (ep.cuts || []).map(c => c.masterStart);
    const oldAudioMode = ep.audioMode;
    const oldMaster = ep.masterNarration;
    const oldAutoTiming = ep.autoTiming;
    const oldTrackerTts = ep.trackerTts;
    try {
      applyTrackerTiming(ep, groups, clipSeconds);
    ep.masterNarration = { assetId: asset.id, duration: seconds, source: TRACKER_TTS, voiceProfileId };
    recalcAudioModeDurations(ep);
    ep.autoTiming = { mode: "tracker_tts_exact_v1", exact: true, appliedAt: Date.now(), clips: groups.length, totalBoundaries: Math.max(0, (ep.cuts || []).length - 1) };
    ep.trackerTts = { status: "ready", fingerprint, voiceProfileId, ref: n.ref, seconds, clipSeconds, groupClips, loudness: n.loudness || "", madeAt: Date.now() };
    // Do not delete the previous narration here: the caller must persist the new episode first.
    // The old asset remains available for rollback if saving episode metadata fails.
    } catch (timingError) {
      (ep.cuts || []).forEach((c, i) => { c.masterStart = oldStarts[i]; });
      ep.audioMode = oldAudioMode;
      ep.masterNarration = oldMaster;
      ep.autoTiming = oldAutoTiming;
      ep.trackerTts = oldTrackerTts;
      throw timingError;
    }
    onProgress({ stage: "done", seconds });
    return { seconds, ttsCalls, cacheHits, clips: groups.length };
  } catch (err) {
    // not approved is a user decision, not a failure of the service: no automatic retry (the retry button asks again)
    const message = err?.code === "NOT_APPROVED" ? "음성 제작 비용을 승인하지 않아 음성을 만들지 않았습니다. 다시 만들기를 눌러 비용을 확인·승인해 주세요."
      : err?.code === "APPROVAL_UNSUPPORTED" ? `${err.message} 서버 업데이트 뒤 다시 만들기를 눌러 주세요.` : friendly(err, failureStage);
    if (repairCutIndex === null || !trackerTtsReady(ep)) ep.trackerTts = { ...(ep.trackerTts || {}), status: "failed", failedFingerprint: fingerprint, error: message, failedStage: failureStage, failedAt: Date.now() };
    const e = new Error(message); e.cause = err; e.code = err?.code; throw e;
  }
}

// the simple progress line every Tracker-voiced Episode shows (no technical words)
export function trackerProgressSteps(ep, { voice = null } = {}) {
  const cuts = ep?.cuts || [];
  const script = cuts.length > 0 && trackerTtsGroups(cuts).length > 0;
  const images = cuts.length > 0 && cuts.every((c) => !!c?.image?.assetId);
  const voiced = voice ?? (trackerTtsReady(ep) ? "done" : "todo");
  const video = !!(ep?.renderResult || ep?.export?.lastRenderAt || ep?.finalVideo?.assetId);
  const qc = !!(ep?.qc?.passed || ep?.qcVerdict?.passed);
  return [
    { key: "script", label: "대본 준비", state: script ? "done" : "todo" },
    { key: "images", label: "이미지 제작", state: images ? "done" : "todo" },
    { key: "voice", label: "음성 제작", state: voiced },
    { key: "video", label: "영상 제작", state: video ? "done" : "todo" },
    { key: "qc", label: "품질 검사", state: qc ? "done" : "todo" },
  ];
}
export function trackerProgressHtml(ep, opts) {
  const mark = { done: "✓", doing: "…", failed: "!", todo: "" };
  return `<ol class="tracker-progress" id="tracker-progress" style="display:flex;flex-wrap:wrap;gap:6px;list-style:none;padding:0;margin:10px 0;">${trackerProgressSteps(ep, opts)
    .map((s) => `<li data-step="${s.key}" data-state="${s.state}" style="flex:1 1 88px;min-width:0;padding:7px 8px;border-radius:9px;font-size:13px;text-align:center;background:${s.state === "done" ? "rgba(80,200,140,.18)" : s.state === "doing" ? "rgba(110,140,255,.22)" : s.state === "failed" ? "rgba(255,110,110,.2)" : "rgba(255,255,255,.05)"};">${mark[s.state] ? `${mark[s.state]} ` : ""}${s.label}</li>`)
    .join("")}</ol>`;
}
