// MASTER 장면 이미지 1장의 공통 프롬프트(쇼츠 9:16 · 롱폼 16:9). 기존 Gemini MASTER 생성(simpleProductionV2View)이 쓴다.
// reference: "panel" = 이 장면 칸만 잘라 보낸 1장, "sheet" = 스토리보드 전체 시트 1장, "none" = 참조 없음.
import { cleanDirection } from "./sceneScriptWorkflow.js";

// B-2: the approved scene direction (parent.direction, B-1) is fed into the existing MASTER prompt. A direction flagged
// `directionStale` belongs to an older narration and is never used or counted as ready. Manual prompts stay untouched.
export const usableDirection = (parent) => (parent?.directionStale === true ? "" : cleanDirection(parent?.direction));

/**
 * Per-scene state of the AUTOMATIC production input: "direction" = approved, current direction (auto-ready), "stale" = only a
 * direction left over from an older script, "missing" = none. A manual prompt never makes a scene auto-ready; it only means
 * the scene can still be produced the manual way (`masterSceneHasManualPrompt`) and is kept verbatim.
 */
export function masterSceneInputState(parent) {
  if (usableDirection(parent)) return "direction";
  return cleanDirection(parent?.direction) && parent?.directionStale === true ? "stale" : "missing";
}
export const masterSceneHasManualPrompt = (parent) => Boolean(String(parent?.prompt ?? "").trim());
// `numbers` (optional) are the real scene numbers when only a subset of scenes is summarised.
export function masterDirectionSummary(parents, numbers = null) {
  const list = Array.isArray(parents) ? parents : [];
  const states = list.map(masterSceneInputState);
  const pick = (name) => states.flatMap((s, i) => (s === name ? [numbers?.[i] ?? i + 1] : []));
  const stale = pick("stale"), missing = pick("missing");
  const manual = list.flatMap((p, i) => (masterSceneHasManualPrompt(p) ? [numbers?.[i] ?? i + 1] : []));
  // autoReady: every scene has a current approved direction. manual only says which scenes also carry the user's own prompt.
  return { total: list.length, direction: pick("direction").length, stale, missing, manual, autoReady: list.length > 0 && !stale.length && !missing.length };
}
export function masterDirectionSummaryText(parents, numbers = null) {
  const s = masterDirectionSummary(parents, numbers);
  if (!s.total) return "";
  if (s.autoReady) return `장면 연출 ${s.direction}장 자동 반영${s.manual.length ? ` · 직접 입력 프롬프트 ${s.manual.length}장 유지` : ""}.`;
  const notes = [s.stale.length ? `연출이 예전 대본 기준(재승인 필요) ${s.stale.join(",")}번` : "", s.missing.length ? `연출 없음 ${s.missing.join(",")}번` : ""].filter(Boolean).join(" · ");
  const manual = s.manual.length ? ` 직접 입력한 프롬프트(${s.manual.join(",")}번)는 그대로 수동 제작에 쓰입니다.` : "";
  return `자동 제작 준비 미완료: ${notes}.${manual} 연출이 없는 장면은 나레이션만으로 생성됩니다.`;
}

export const MASTER_CAST_RULE = "CHARACTER COUNT: draw every character at most ONCE in this picture. Never repeat the same character (no second copy, no giant face in the sky, no reflection, statue, ghost or background double) unless the approved description explicitly asks for several of them. Different characters may appear together when this scene calls for them.";

export function masterReferenceLine(reference, aspect) {
  if (reference === "panel") return `The attached image is the storyboard panel for THIS scene only, already cut out of the storyboard. Redraw it as ONE finished ${aspect} picture: keep its setting, composition, camera and who is where. It is a single panel, not a grid: do not split it or tile it. Ignore any slivers of neighbouring panels, borders, numbers or captions at its edges.`;
  if (reference === "sheet") return "The attached image is the whole storyboard sheet. Use it only for the art style and character design; do not copy its layout, do not combine its panels, and draw only this scene.";
  return "";
}

// 캐릭터 기준 이미지 안내: 참고 이미지의 순서(스토리보드가 있으면 1번)와 인물을 하나씩 짝지어 알려 준다.
export function masterCharacterLines({ reference = "none", characterRefs = [], cast = [] }) {
  if (!cast.length) return [];
  const first = reference === "none" ? 1 : 2, lines = [];
  if (characterRefs.length) {
    if (reference !== "none") lines.push("Reference image 1 is the storyboard: use it ONLY for this scene's composition, setting, action and camera, not for character looks.");
    characterRefs.forEach((r, k) => lines.push(`Reference image ${first + k} is the approved look of ${r.name} (from MASTER scene ${String(r.scene).padStart(2, "0")}): draw ${r.name} with the same face, fur/skin and hair colour, horns or other features, body build and outfit. Copy only ${r.name}'s appearance from it, not its background, pose or composition.${r.others?.length ? ` That image also shows ${r.others.join(", ")}: take ONLY ${r.name}'s appearance from it (identify ${r.name} by the character description below) and ignore everyone else in it.` : ""}`));
    lines.push("A character reference image may show other people too: from each reference take ONLY the named character's appearance. Never mix features between different characters.");
  }
  lines.push(`Characters in this scene: ${cast.map((c) => c.look).join(" | ")}.`);
  lines.push("Keep each character's identity consistent. Only change age or outfit when this scene's approved description explicitly says so (for example a childhood scene or a change of clothes).");
  return lines;
}

export function masterImagePrompt({ aspect, index, total, parent = {}, reference = "none", spoiler = "", extra = [], characterRefs = [], cast = [] }) {
  return [
    masterReferenceLine(reference, aspect),
    `Produce exactly one cinematic illustrated ${aspect} scene, no text. Scene ${index + 1} of ${total}.`,
    `Scene: ${parent.label || "MASTER scene"}.`,
    `Narration: ${parent.narration || ""}.`,
    usableDirection(parent) ? `Scene direction (approved; use it for composition, camera, character action and background. It never changes the art style, aspect ratio or the character looks): ${usableDirection(parent)}.` : "",
    `Approved visual description: ${parent.prompt || ""}.`,
    reference === "none" ? "" : characterRefs.length ? "Keep the art style consistent with the storyboard reference; character looks come from the character references below." : "Keep the style and character design consistent with the attached storyboard reference.",
    ...masterCharacterLines({ reference, characterRefs, cast }),
    MASTER_CAST_RULE,
    spoiler,
    ...extra,
    "Do not make a contact sheet, collage, split screen or multiple panels. No photorealism.",
    reference === "panel" ? "When the panel and the narration disagree, follow the panel. For title/outro panels leave negative space; do not draw text." : "For title/outro scenes leave negative space; do not draw text.",
  ].filter(Boolean).join("\n");
}
