// 제작 순서: 대본 확정 → 연출 확정 → 스토리보드 제작·검수 → MASTER 이미지 제작 → STORY LOCK → 오디오·영상.
// 새 제작 시스템이 아니다: 기존 Gemini MASTER 이미지 경로(cardnews_master_image_generate), 기존 3x4 스토리보드 등록·분할·참조(masterStoryboardAssetId,
// 패널 크롭, MASTER 프롬프트의 panel 참조)를 그대로 쓰고, 이 모듈은 (1) 시트 프롬프트 구성 (2) 칸 분할 (3) 순서 점검(게이트)만 한다.
// 게이트는 새로 만든 프로젝트(state.masterPipeline === 1)에만 적용한다. 그 이전에 만들어진 완료·제작 중 프로젝트는 상태가 그대로이며 막히지 않는다.
import { sceneDirectionStatus } from "./sceneScriptWorkflow.js";
import { usableDirection } from "./masterImagePrompt.js";
import { characterLook } from "./masterCharacterRefs.js";

export const STORYBOARD_PANELS = 12; // 3열 × 4행
const clean = (v) => String(v ?? "").replace(/\s+/g, " ").trim();
const cut = (v, n) => Array.from(clean(v)).slice(0, n).join("");

export const isGatedProject = (state) => state?.masterPipeline === 1;
// 3x4 시트는 12장면 MASTER(쇼츠 9:16 · 롱폼 16:9)에서만 쓴다. 가변 Beat·원본 영상 우선 프로젝트에는 적용하지 않는다.
export const storyboardApplies = (state) => !!state && !state.sourceFirst && state.storyboardMode !== "variable_beats" && Array.isArray(state.parents) && state.parents.length === STORYBOARD_PANELS;

// 스토리보드 시트를 만드는 데 쓰이는 모든 입력의 지문: 장면(이름·나레이션·현재 연출·수동 프롬프트), 공통 비주얼 메모, 인물 설정, 그림체 설정, 제목, 화면비.
// 승인은 이 지문에 묶인다: 하나라도 바뀌면 승인된 시트는 더 이상 이 대본·설정의 것이 아니다(시트 자체는 지우지 않는다).
const styleKey = (ep) => {
  const requested = ep?.creativeProfile?.requested?.visualStyleProfile, resolved = ep?.creativeProfile?.resolved?.visualStyleProfile;
  return requested && requested !== "auto" ? requested : (resolved || "auto");
};
export function storyboardInputDigest(ep) {
  const state = ep?.simpleProductionV2 || {};
  const payload = {
    scenes: (Array.isArray(state.parents) ? state.parents : []).map((p) => [clean(p?.label), clean(p?.narration), usableDirection(p), clean(p?.prompt)]),
    note: clean(state.commonVisualNote), characters: (state.autoProduction?.characters || []).map((c) => characterLook(c)),
    style: styleKey(ep), title: clean(ep?.title), format: state.contentFormat === "longform" ? "16:9" : "9:16",
  };
  const text = JSON.stringify(payload);
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, "0");
}

/**
 * Where the storyboard sheet stands. source: "none" | "upload" (user's own sheet, accepted as approved) | "generated" (Tracker made it:
 * needs the user's approval and goes stale when script/directions change) | "legacy" (a sheet saved before this flow existed: kept as is).
 */
export function storyboardState(ep) {
  const state = ep?.simpleProductionV2 || {};
  const assetId = state?.masterStoryboardAssetId || null, meta = state?.storyboard && state.storyboard.assetId === assetId ? state.storyboard : null;
  if (!assetId) return { hasSheet: false, source: "none", approved: false, stale: false, needsReview: false, ready: false };
  // 만들어진·직접 올린·기존 시트 모두 같은 기준: 실제 이미지에서 검출한 12칸 분할 정보(layout v2)와 사용자 승인이 함께 기록되어야 신규 MASTER 참조에 쓸 수 있다.
  const source = meta?.source === "generated" || meta?.source === "upload" ? meta.source : "legacy";
  const layoutOk = !!meta && isValidLayout(meta.layout), approved = !!meta?.approvedAt && layoutOk, needsReview = !!meta?.approvedAt && !layoutOk;
  // 대본·연출 등이 바뀌면 무효가 되는 것은 Tracker가 만든 시트뿐이다(직접 올린 시트는 사용자가 정한 그림).
  const stale = source === "generated" && meta.inputDigest !== storyboardInputDigest(ep);
  return { hasSheet: true, source, approved, stale, needsReview, ready: approved && !stale };
}

const numbers = (list) => list.join(", ");
const sheetReason = (sb) => (sb.needsReview ? "이 스토리보드의 12칸 분할을 새 방식(실제 행·열 검출)으로 다시 검수해야 합니다. 이미 저장된 시트로 12칸 미리보기를 확인한 뒤 '스토리보드 12칸 검수 · 승인'을 다시 눌러 주세요(시트를 다시 만들지 않아도 됩니다)."
  : !sb.hasSheet ? "스토리보드가 없습니다. '스토리보드 제작'으로 만들고 12칸을 검수·승인하거나, 직접 만든 시트를 올려 주세요."
  : sb.stale ? "대본·연출·그림체·인물 설정·공통 비주얼이 스토리보드 승인 이후 바뀌었습니다. 스토리보드를 다시 제작·승인하세요(기존 시트는 지우지 않습니다)."
  : !sb.approved ? "이 스토리보드의 12칸 분할을 검수한 뒤 '스토리보드 12칸 검수 · 승인'을 눌러야 이 시트를 MASTER 이미지 제작에 참조할 수 있습니다." : "");
/**
 * Reasons the next step must not start yet (empty = allowed). The single common check for every step and every entry point
 * (buttons, batch loops, TTS, render): call it right before the paid/long-running action, not only when the user clicks a tab.
 * steps: "storyboard" (make the sheet) → "master" (make MASTER images) → "lock" (STORY LOCK) → "audio" (TTS · video).
 *  - New 12-scene projects (masterPipeline === 1): the whole order is enforced.
 *  - Any other project (finished / in progress before this flow): only NEW MASTER generation is blocked while its sheet has no valid detected
 *    split + approval. Existing MASTER images and finished work (lock, TTS, video) are never blocked and never changed.
 */
export function pipelineBlockers(ep, step) {
  const state = ep?.simpleProductionV2;
  if (!state || state.sourceFirst || !storyboardApplies(state)) return [];
  if (!isGatedProject(state)) {
    // 기존 프로젝트: 시트가 있으면 새 MASTER 이미지가 그 시트를 참조하므로 검출·승인된 분할이 있어야 한다. 이미 만든 MASTER 이미지·완료된 제작물(LOCK·TTS·영상)은 막지 않는다.
    const sb = storyboardState(ep);
    return step === "master" && sb.hasSheet && !sb.ready ? [sheetReason(sb)] : [];
  }
  const reasons = [], parents = state.parents;
  const emptyNarration = parents.flatMap((p, i) => (clean(p?.narration) ? [] : [i + 1]));
  if (emptyNarration.length || !clean(state.scriptText)) reasons.push(`대본이 확정되지 않았습니다${emptyNarration.length ? `(나레이션이 빈 장면: ${numbers(emptyNarration)}번)` : ""}. 장면별 대본을 먼저 확정하세요.`);
  const direction = sceneDirectionStatus(parents);
  if (direction.status !== "complete") reasons.push(`장면 연출이 확정되지 않았습니다(연출 없음·예전 대본 기준: ${numbers(direction.missing)}번). '기존 12장면 GPT 독립 검수'로 연출을 보완·승인하세요.`);
  if (step === "storyboard") return reasons;
  const sb = storyboardState(ep), why = sheetReason(sb);
  if (why) reasons.push(why);
  if (step === "master") return reasons;
  const noImage = parents.flatMap((p, i) => (p?.imageAssetId || p?.videoAssetId ? [] : [i + 1]));
  if (noImage.length) reasons.push(`MASTER 이미지가 준비되지 않았습니다(${numbers(noImage)}번).`);
  if (step === "audio" && !state.lockedAt) reasons.push("STORY LOCK이 필요합니다.");
  return reasons;
}
// 실제 실행(TTS·영상 렌더·자동 제작) 직전에 부르는 공통 점검: 부족하면 과금·실행 전에 던진다.
export function assertPipelineReady(ep, step) {
  const reasons = pipelineBlockers(ep, step);
  if (reasons.length) throw Object.assign(new Error(`제작 순서가 끝나지 않았습니다: ${reasons.join(" / ")}`), { code: "PIPELINE_BLOCKED", reasons });
}

// ── 시트 프롬프트: 확정 대본·장면 연출·그림체(styleWrap)·공통 비주얼·인물 설정을 한 장의 3x4 시트로 ──
export function storyboardSheetPrompt({ aspect, title = "", parents, commonVisualNote = "", styleWrap = null, characters = [] }) {
  const scenes = (parents || []).map((p, i) => {
    const direction = usableDirection(p);
    return [`${String(i + 1).padStart(2, "0")}. ${cut(p.label, 40) || `Scene ${i + 1}`}`, `   Narration: ${cut(p.narration, 240)}`,
      direction ? `   Direction: ${cut(direction, 300)}` : "", clean(p.prompt) ? `   Approved visual description: ${cut(p.prompt, 200)}` : ""].filter(Boolean).join("\n");
  });
  const looks = (characters || []).map((c) => characterLook(c)).filter(Boolean);
  return [
    `Produce exactly ONE ${aspect} image: a storyboard contact sheet of ${STORYBOARD_PANELS} panels arranged in 3 columns × 4 rows of EQUAL size, numbered 01–12 in the top-left corner of each panel, reading left to right then top to bottom.`,
    "Panels touch with thin even gutters. Do not merge, skip, crop or overlap panels. Each panel is a finished illustrated key frame of its scene: composition, camera, who is where, and the main action.",
    "Keep ONE consistent art style, colour palette and lighting across all panels, and ONE consistent look for every recurring character. No photorealism.",
    "No text inside the panels except the panel number. No captions, subtitles, logos or speech bubbles.",
    styleWrap?.head ? `[Art style]\n${clean(styleWrap.head)}${styleWrap.tail ? `\n${clean(styleWrap.tail)}` : ""}` : "",
    clean(commonVisualNote) ? `[Common visual note] ${cut(commonVisualNote, 400)}` : "",
    looks.length ? `[Characters] ${looks.join(" | ")}` : "",
    title ? `[Title] ${cut(title, 120)}` : "",
    "[Scenes] (the approved script and scene directions; draw each scene in its own numbered panel)",
    ...scenes,
  ].filter(Boolean).join("\n");
}

// ── 시트 분할: 실제 이미지의 행·열과 칸 경계를 검출한다(3열×4행 가정 금지) ──
// Gemini가 3x4를 요청받고도 2x6 시트를 만들 수 있다. 칸 사이 구분선(여백)이 모든 길이에 걸쳐 거의 한 색인 줄을 찾아 칸을 나누고,
// 칸 수가 12가 아니거나 칸 크기가 고르지 않으면 "불확실"로 판정한다. 검수 화면과 MASTER 참조는 같은 분할 정보(layout)를 쓴다.
export const LAYOUT_VERSION = 2;
export const isValidLayout = (l) => !!l && l.v === LAYOUT_VERSION && Array.isArray(l.panels) && l.panels.length === STORYBOARD_PANELS
  && l.cols * l.rows === STORYBOARD_PANELS && l.panels.every((b) => Array.isArray(b) && b.length === 4 && b.every((n) => Number.isFinite(n) && n >= 0 && n <= 1) && b[2] > b[0] && b[3] > b[1]);
// 승인 기록은 한 시트에서 유래한 값으로만 만든다: 시트 ID·분할 정보·승인 시각은 호출자가 붙잡은 같은 시트의 것이고,
// 이전 기록이 다른 시트의 것이면(시트 ID 불일치) 이어받지 않는다(출처·입력 지문·생성 시각을 섞지 않음).
export function sealApproval({ sheetId, current, layout, now }) {
  if (!sheetId) throw new Error("승인할 시트가 없습니다.");
  if (!isValidLayout(layout)) throw new Error("유효한 12칸 분할 정보가 없습니다.");
  const base = current && current.assetId === sheetId ? current : { assetId: sheetId, source: "legacy" };
  return { ...base, assetId: sheetId, approvedAt: now, layout };
}
const FLAT_STD = 9;          // 구분선 줄의 밝기 표준편차 상한(0~255)
const GUTTER_TOLERANCE = 16; // 구분선 색(밝기)이 서로 이 범위 안
const SPAN_MIN = 0.04;       // 칸 하나의 최소 크기(이미지 크기 대비)
const SPAN_REGULAR = 0.4;    // 칸 크기가 중앙값 ±40% 안이어야 규칙적인 격자
const INSET = 0.012;         // 칸 안쪽으로 줄이는 비율(경계선 제외)

function lineStats(luma, w, h, vertical) {
  const n = vertical ? w : h, m = vertical ? h : w, mean = new Float64Array(n), std = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let sum = 0, sq = 0;
    for (let j = 0; j < m; j++) { const v = vertical ? luma[j * w + i] : luma[i * w + j]; sum += v; sq += v * v; }
    const mu = sum / m; mean[i] = mu; std[i] = Math.sqrt(Math.max(0, sq / m - mu * mu));
  }
  return { mean, std };
}
const median = (a) => { const b = [...a].sort((x, y) => x - y); return b.length ? b[Math.floor(b.length / 2)] : 0; };
// 한 축에서 구분선 구간(연속한 평평한 줄)을 찾아 그 사이의 칸 구간을 돌려준다.
function spansOf(flat, len) {
  const maxGap = Math.max(2, Math.round(len * 0.006)), minRun = 2, runs = [];
  for (let i = 0; i < len; i++) {
    if (!flat[i]) continue;
    const last = runs[runs.length - 1];
    if (last && i - last.end - 1 <= maxGap) last.end = i; else runs.push({ start: i, end: i });
  }
  const gutters = runs.filter((r) => r.end - r.start + 1 >= minRun || r.start === 0 || r.end === len - 1);
  const spans = []; let from = 0;
  for (const g of gutters) { if (g.start > from) spans.push([from, g.start - 1]); from = g.end + 1; }
  if (from <= len - 1) spans.push([from, len - 1]);
  return { gutters: gutters.length, spans: spans.filter(([a, b]) => b - a + 1 >= len * SPAN_MIN) };
}
const regular = (spans) => { const sizes = spans.map(([a, b]) => b - a + 1), mid = median(sizes); return sizes.every((z) => z >= mid * (1 - SPAN_REGULAR) && z <= mid * (1 + SPAN_REGULAR)); };

/**
 * Pure grid analysis of an RGBA pixel buffer. Returns { ok:true, cols, rows, panels:[[x0,y0,x1,y1]...] } (fractions of the image, reading order
 * left→right, top→bottom) or { ok:false, reason }. Anything that is not exactly 12 evenly sized panels is "uncertain" (never guessed).
 */
export function analyzeSheetGrid({ data, width: w, height: h }, expected = STORYBOARD_PANELS) {
  if (!data || !(w >= 32) || !(h >= 32)) return { ok: false, reason: "이미지가 너무 작아 칸을 검출할 수 없습니다." };
  const luma = new Float32Array(w * h);
  for (let i = 0, p = 0; i < luma.length; i++, p += 4) luma[i] = 0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2];
  const cols = lineStats(luma, w, h, true), rows = lineStats(luma, w, h, false);
  const flatCols = Array.from(cols.std, (v) => v < FLAT_STD), flatRows = Array.from(rows.std, (v) => v < FLAT_STD);
  const means = [];
  flatCols.forEach((f, i) => { if (f) means.push(cols.mean[i]); }); flatRows.forEach((f, i) => { if (f) means.push(rows.mean[i]); });
  if (!means.length) return { ok: false, reason: "칸 사이의 구분선(여백)을 찾지 못했습니다." };
  const gutterLuma = median(means); // 구분선 색: 평평한 줄들의 대표 밝기
  const gx = flatCols.map((f, i) => f && Math.abs(cols.mean[i] - gutterLuma) <= GUTTER_TOLERANCE), gy = flatRows.map((f, i) => f && Math.abs(rows.mean[i] - gutterLuma) <= GUTTER_TOLERANCE);
  const X = spansOf(gx, w), Y = spansOf(gy, h);
  if (!X.gutters && !Y.gutters) return { ok: false, reason: "칸 사이의 구분선(여백)을 찾지 못했습니다." };
  const nc = X.spans.length, nr = Y.spans.length, count = nc * nr;
  if (count !== expected) return { ok: false, reason: `검출된 칸이 ${nc}열 × ${nr}행 = ${count}칸입니다(12칸이어야 합니다).`, cols: nc, rows: nr };
  if (!regular(X.spans) || !regular(Y.spans)) return { ok: false, reason: `${nc}열 × ${nr}행으로 보이지만 칸 크기가 고르지 않아 확실하지 않습니다.`, cols: nc, rows: nr };
  const panels = [];
  for (const [y0, y1] of Y.spans) for (const [x0, x1] of X.spans) {
    const ix = (x1 - x0 + 1) * INSET, iy = (y1 - y0 + 1) * INSET;
    panels.push([(x0 + ix) / w, (y0 + iy) / h, (x1 + 1 - ix) / w, (y1 + 1 - iy) / h].map((n) => Math.round(n * 10000) / 10000));
  }
  return { ok: true, cols: nc, rows: nr, panels };
}
const layoutCache = new WeakMap();
const MAX_ANALYSIS_SIDE = 1536;
// 실제 이미지에서 12칸 분할을 검출한다(생성·직접 업로드·기존 시트 모두 같은 기준). 실패하면 불확실로 돌려준다.
export function resolveSheetLayout(blob) {
  const cached = layoutCache.get(blob); if (cached) return cached;
  const task = (async () => {
    const bitmap = await createImageBitmap(blob);
    try {
      const scale = Math.min(1, MAX_ANALYSIS_SIDE / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas"); canvas.width = Math.max(1, Math.round(bitmap.width * scale)); canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const g = canvas.getContext("2d", { willReadFrequently: true }); g.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const found = analyzeSheetGrid(g.getImageData(0, 0, canvas.width, canvas.height));
      // 검출에 실패하면 3x4 균등 분할 같은 대체 분할을 쓰지 않는다: 불확실 → 승인·참조 차단.
      return found.ok ? { ok: true, layout: { v: LAYOUT_VERSION, method: "detected", cols: found.cols, rows: found.rows, panels: found.panels } } : { ok: false, reason: found.reason };
    } finally { bitmap.close(); }
  })();
  layoutCache.set(blob, task);
  return task;
}
// 분할 정보(layout)로 한 칸을 자른다. dataUrl:true면 data URL(미리보기), 아니면 base64(참조 이미지). maxSide로 미리보기를 줄일 수 있다.
export async function cropStoryboardPanel(blob, index, { dataUrl = false, maxSide = 0, layout = null } = {}) {
  const use = layout && isValidLayout(layout) ? layout : null;
  if (!use) throw new Error("12칸 분할 정보가 없어 칸을 자를 수 없습니다.");
  const box = use.panels[index]; if (!box) throw new Error(`${index + 1}번 칸의 분할 정보가 없습니다.`);
  const bitmap = await createImageBitmap(blob);
  try {
    const x0 = Math.round(box[0] * bitmap.width), x1 = Math.round(box[2] * bitmap.width), y0 = Math.round(box[1] * bitmap.height), y1 = Math.round(box[3] * bitmap.height);
    const w = x1 - x0, h = y1 - y0;
    if (w < 8 || h < 8) throw new Error("스토리보드 이미지가 너무 작아 12칸으로 나눌 수 없습니다.");
    const scale = maxSide > 0 ? Math.min(1, maxSide / Math.max(w, h)) : 1;
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(w * scale)); canvas.height = Math.max(1, Math.round(h * scale));
    canvas.getContext("2d").drawImage(bitmap, x0, y0, w, h, 0, 0, canvas.width, canvas.height);
    const url = canvas.toDataURL("image/png");
    return dataUrl ? url : url.replace(/^data:[^;]+;base64,/, "");
  } finally { bitmap.close(); }
}
