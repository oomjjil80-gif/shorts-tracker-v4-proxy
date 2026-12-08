const compactText = text => String(text || "").replace(/\s+/g, " ").trim();

// 10분 이상 영상은 어떤 버튼에서 시작해도(주요·호환용·표준 MP4) 메모리 누적형 실시간 렌더(MediaRecorder)를 쓰지 않고, 저메모리 표준 MP4 경로(오디오 분할 + 장면별 H.264/AAC)만 쓴다.
export const LONGFORM_SAFE_SECONDS = 600;
export function renderRoute({ totalSec, wantStandard = false } = {}) {
  const longformSafe = Number(totalSec) >= LONGFORM_SAFE_SECONDS;
  return { longformSafe, standardMp4: !!wantStandard || longformSafe };
}

export function simpleRenderSettings(ep) {
  const state = ep.simpleProductionV2;
  const aspect = state?.sourceFirst ? null : state?.renderAspectOverride;
  const wide = aspect === "16:9" || (aspect !== "9:16" && ep.contentFormat === "longform");
  return { width: wide ? 1920 : 1080, height: wide ? 1080 : 1920, fps: 30 };
}

function subtitleSeconds(value) {
  const match = /^(\d{2,}):([0-5]\d):([0-5]\d)[,.](\d{3})$/.exec(value);
  if (!match) return NaN;
  return Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]) + Number(match[4]) / 1000;
}

export function narrationTrackMatches(events, script, duration) {
  if (!Array.isArray(events) || !events.length || !compactText(script) || !(duration > 0)) return false;
  let end = 0;
  for (const event of events) {
    if (!Number.isFinite(event?.start) || !Number.isFinite(event.end) ||
        event.start < end || event.end <= event.start || event.end > duration + 0.002 ||
        !compactText(event.text)) return false;
    end = event.end;
  }
  return compactText(events.map(event => event.text).join(" ")) === compactText(script);
}

export function parseSimpleSrt(raw, script, duration) {
  const blocks = String(raw).replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trim().split(/\n[ \t]*\n/);
  const events = blocks.map(block => {
    const lines = block.split("\n");
    if (/^\d+$/.test(lines[0]?.trim())) lines.shift();
    const [start, end] = (lines.shift() || "").trim().split(/\s+-->\s+/);
    return { type: "narration", start: subtitleSeconds(start), end: subtitleSeconds(end), text: lines.join("\n").trim() };
  });
  if (!narrationTrackMatches(events, script, duration)) {
    throw new Error("SRT 문구가 확정 대본과 같고, 자막 시간이 전체 영상 길이 안에 있어야 합니다.");
  }
  return events.map(event => ({ ...event, end: Math.min(event.end, duration) }));
}
