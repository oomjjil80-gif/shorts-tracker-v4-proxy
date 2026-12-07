// Issue #277: deterministic scene-preserving collaboration coordinator.
// Provider adapters are injected; this module never stores keys or calls paid APIs on import.
const asText = (value) => String(value ?? "").trim();

// B-1: per-scene direction (연출) is stored on the MASTER parent as `parent.direction` (text). It never replaces the approved
// visual description (`parent.prompt`) or any media; B-2 feeds it into masterImagePrompt.
const DIRECTION_MAX = 600;
// Length is counted in Unicode code points (Array.from), identical to the backend contract; never UTF-16 units.
export const directionLength = (value) => Array.from(String(value ?? "")).length;
export const cleanDirection = (value) => (typeof value === "string" ? Array.from(value.replace(/\s+/g, " ").trim()).slice(0, DIRECTION_MAX).join("") : "");
const directionOf = (scene) => cleanDirection(scene?.direction ?? scene?.sceneDirection);

/**
 * Explicit completeness of scene directions for any number of scenes (no fixed 12).
 * "complete" = every scene has one, "partial" = some, "missing" = none. Legacy parents without the field read as "missing";
 * automation must not treat anything but "complete" as a finished direction.
 */
export function sceneDirectionStatus(parents) {
  const list = Array.isArray(parents) ? parents : [];
  const missing = [];
  list.forEach((parent, i) => { if (!directionOf(parent) || parent?.directionStale === true) missing.push(i + 1); });
  const filled = list.length - missing.length;
  const status = list.length > 0 && filled === list.length ? "complete" : filled === 0 ? "missing" : "partial";
  return { status, total: list.length, filled, missing };
}

export function requireScriptPlanningBrief(ep) {
  const state = ep?.simpleProductionV2 || {};
  const hasScript = asText(state.scriptText) || state.parents?.some((scene) => asText(scene.narration));
  if (!asText(state.planningBrief) && !hasScript) {
    throw new Error("새 대본을 작성하려면 대본 협업의 기획안을 먼저 입력해 주세요.");
  }
}

export function buildSceneScriptHandoff(ep, { existing = false } = {}) {
  const state = ep.simpleProductionV2;
  const brief = asText(state.planningBrief);
  const scenes = state.parents.map((scene, i) => ({
    sceneIndex: i + 1, label: asText(scene.label) || `장면 ${i + 1}`,
    narration: asText(scene.narration), prompt: asText(scene.prompt),
  }));
  return {
    contentFormat: state.contentFormat || ep.contentFormat || "shorts",
    targetSeconds: Math.max(60, Math.min(90, Number(ep.targetSeconds) || 90)), contentFamily: ep.contentFamily || ep.creativeProfile?.family || "general",
    channelKey: ep.channelKey || "",
    ideaId: `simple:${ep.id}:story:${state.storyboardVersion}:script:${state.scriptVersion}:brief:${brief}`,
    title: ep.title || "제목 미정",
    summary: [
      brief ? `[기획안 · 우선 준수]\n${brief}` : "",
      existing ? "사용자가 확정한 기존 대본. 신규 작성·전체 재작성 금지. 장면별 내용과 인과관계, 반전 공개 시점을 검수하세요." : "",
      ep.summary || "",
      `MASTER 장면 ${scenes.length}개를 순서대로 유지. 모든 대본 segment에 sceneIndex(1부터 ${scenes.length}까지)를 넣고 각 장면에 최소 한 segment를 배정하세요. 장면 합치기·누락·순서 변경 금지.`,
      "[장면 참고]", scenes.map((scene) => `${scene.sceneIndex}. ${scene.label}: ${scene.narration}\n${scene.prompt}`).join("\n"),
      state.commonVisualNote || "", state.claudeRevisionRequest || "",
    ].filter(Boolean).join("\n\n"),
    sceneStoryboard: scenes, sources: ep.sources || [], verifiedFacts: [], claimsToVerify: [],
  };
}

export function validateSceneScript(candidate, reference) {
  if (!Array.isArray(reference) || reference.length === 0) throw new Error("기준 스토리보드가 없습니다.");
  if (!Array.isArray(candidate) || candidate.length !== reference.length) {
    throw new Error(`장면 수가 달라졌습니다. 기준 ${reference.length}장면을 유지해야 합니다.`);
  }
  return candidate.map((scene, index) => {
    if (!scene || Number(scene.index) !== index + 1 || !asText(scene.narration)) {
      throw new Error(`${index + 1}번 장면이 누락되거나 순서가 변경되었습니다.`);
    }
    // Labels, storyboard references and media are never taken from an AI response (direction is only text).
    const direction = directionOf(scene);
    return { index: index + 1, narration: asText(scene.narration), ...(direction ? { direction } : {}) };
  });
}

export async function coordinateSceneScript({ reference, instructions = "", draft, review, revise, verify, onStage = () => {} }) {
  if (![draft, review, revise, verify].every((fn) => typeof fn === "function")) {
    throw new Error("Claude/GPT 공급자 연결이 준비되지 않았습니다.");
  }
  const original = reference.map((scene, i) => ({ index: i + 1, narration: asText(scene.narration) }));
  onStage("CLAUDE_DRAFT");
  const first = validateSceneScript(await draft({ reference: original, instructions }), original);
  onStage("GPT_REVIEW");
  const qc = await review({ reference: original, scenes: first });
  if (!qc || !["approved", "revision_required"].includes(qc.status)) throw new Error("GPT 검수 결과가 유효하지 않습니다.");
  let result = first;
  if (qc.status === "revision_required") {
    const indices = [...new Set((qc.issues || []).map((issue) => Number(issue.sceneIndex)))];
    if (!indices.length || indices.some((i) => !Number.isInteger(i) || i < 1 || i > original.length)) {
      throw new Error("수정 대상 장면을 특정할 수 없어 자동 전체 재작성을 중단했습니다.");
    }
    onStage("CLAUDE_REVISE");
    const patches = await revise({ reference: original, scenes: first, issues: qc.issues, indices });
    if (!Array.isArray(patches) || patches.length !== indices.length) throw new Error("수정 장면 수가 일치하지 않습니다.");
    const allowed = new Set(indices);
    const seen = new Set();
    result = first.map((s) => ({ ...s }));
    for (const patch of patches) {
      const i = Number(patch?.index);
      if (!allowed.has(i) || seen.has(i) || !asText(patch?.narration)) throw new Error("허용되지 않은 장면 수정입니다.");
      seen.add(i);
      // a partial revision keeps the scene's existing direction unless the patch brings its own
      const direction = directionOf(patch) || result[i - 1].direction;
      result[i - 1] = { index: i, narration: asText(patch.narration), ...(direction ? { direction } : {}) };
    }
    if (seen.size !== allowed.size) throw new Error("일부 수정 장면이 누락되었습니다.");
    onStage("GPT_VERIFY");
    const finalQc = await verify({ reference: original, scenes: result, previousIssues: qc.issues });
    if (finalQc?.status !== "approved") throw new Error("최종 GPT 검수를 통과하지 못했습니다. 기존 대본은 보존합니다.");
  }
  return { scenes: validateSceneScript(result, original), status: "READY_FOR_USER", reviewed: true };
}

/**
 * Apply an approved, version-matched candidate to a *copy* of the workspace.
 * The caller persists only after this function succeeds. No media, labels or
 * storyboard order are replaced by model output.
 */
export function stageApprovedSceneScript(workspace, candidate, { storyboardVersion, scriptVersion } = {}) {
  if (!workspace || !Array.isArray(workspace.parents)) throw new Error("MASTER 장면이 없습니다.");
  if (workspace.lockedAt) throw new Error("STORY LOCK 상태에서는 대본을 변경할 수 없습니다.");
  if (Number(workspace.storyboardVersion) !== Number(storyboardVersion) ||
      Number(workspace.scriptVersion) !== Number(scriptVersion)) {
    throw new Error("검수 중 스토리보드 또는 대본 버전이 변경되었습니다. 다시 검수해야 합니다.");
  }
  if (candidate?.status !== "READY_FOR_USER" || candidate?.reviewed !== true) {
    throw new Error("GPT 검수를 통과한 대본만 승인할 수 있습니다.");
  }
  const scenes = validateSceneScript(candidate.scenes, workspace.parents);
  // Narration always replaced; direction replaced only when the approved scene carries one, otherwise the existing one stays.
  const next = { ...workspace, parents: workspace.parents.map((parent, i) => ({
    ...parent, narration: scenes[i].narration,
    ...(scenes[i].direction
      ? { direction: scenes[i].direction, directionSource: "script_approval", directionStale: false }
      // the new approved draft has no direction: keep the old value as data, but flag it so it cannot make the scene look complete
      : directionOf(parent) ? { directionStale: true } : {}),
  })) };
  next.scriptText = scenes.map((scene) => scene.narration).join("\n\n");
  next.scriptVersion = Number(scriptVersion) + 1;
  next.scriptProvider = "Claude 작성 · GPT 검수";
  return next;
}

/**
 * E-1: the exact inputs an AI direction request was built from (scene identity, label, narration, manual prompt). An AI answer belongs to
 * this snapshot; it is only applied while the real current inputs are still identical to it.
 */
export const sceneInputSnapshot = (parents) => (Array.isArray(parents) ? parents : []).map((p, i) => ({
  id: String(p?.id ?? ""), index: i + 1, label: asText(p?.label), narration: asText(p?.narration), prompt: asText(p?.prompt),
  direction: p?.directionStale === true ? "" : directionOf(p),
}));
/** null when the current parents still match the snapshot, otherwise a human-readable description of what changed. */
export function sceneInputChanges(snapshot, parents) {
  if (!Array.isArray(snapshot) || !snapshot.length) return "요청 당시의 입력 정보가 없어 반영할 수 없습니다.";
  const now = sceneInputSnapshot(parents);
  if (now.length !== snapshot.length) return `요청 이후 장면 수가 ${snapshot.length}개에서 ${now.length}개로 바뀌어`;
  const names = { id: "장면 식별", label: "장면 이름", narration: "나레이션", prompt: "수동 프롬프트" };
  const changed = [];
  snapshot.forEach((was, i) => {
    const fields = Object.keys(names).filter((k) => was[k] !== now[i][k]).map((k) => names[k]);
    if (fields.length) changed.push(`${i + 1}번 장면의 ${fields.join("·")}`);
  });
  return changed.length ? `요청 이후 ${changed.join(", ")}이(가) 바뀌어` : null;
}

/**
 * E-1: apply AI-proposed directions for scenes that had none. Same staging pattern as the script approval: version-matched,
 * applied to a copy, the caller persists. Narration, manual prompt, labels, media and every scene that already has a current
 * direction stay exactly as they were; only the requested scene numbers (missing/stale) can receive a direction.
 */
export function stageApprovedSceneDirections(workspace, proposals, { storyboardVersion, scriptVersion, inputSnapshot } = {}) {
  if (!workspace || !Array.isArray(workspace.parents)) throw new Error("MASTER 장면이 없습니다.");
  if (workspace.lockedAt) throw new Error("STORY LOCK 상태에서는 연출을 변경할 수 없습니다.");
  // 버전 번호만으로 판단하지 않는다: 요청 당시의 실제 입력(나레이션·수동 프롬프트·장면 식별)과 지금의 실제 입력을 비교한다.
  const changes = sceneInputChanges(inputSnapshot, workspace.parents);
  if (changes) throw new Error(`${changes} 이전 연출을 반영하지 않았습니다. 대본·프롬프트 편집은 그대로이고, 다시 보완해야 합니다.`);
  if (Number(workspace.storyboardVersion) !== Number(storyboardVersion) || Number(workspace.scriptVersion) !== Number(scriptVersion)) {
    throw new Error("연출 제안 중 스토리보드 또는 대본 버전이 변경되었습니다. 다시 보완해야 합니다.");
  }
  const allowed = new Set(sceneDirectionStatus(workspace.parents).missing);
  const byScene = new Map();
  for (const p of Array.isArray(proposals) ? proposals : []) {
    const index = Number(p?.sceneIndex), direction = cleanDirection(p?.direction);
    if (!Number.isInteger(index) || !allowed.has(index)) continue; // 이미 현재 연출이 있는 장면은 건드리지 않는다
    if (!direction) throw new Error(`${index}번 장면의 연출이 비어 있어 저장하지 않았습니다.`);
    byScene.set(index, direction);
  }
  if (!byScene.size) throw new Error("저장할 연출이 없습니다.");
  return { ...workspace, parents: workspace.parents.map((parent, i) => byScene.has(i + 1)
    ? { ...parent, direction: byScene.get(i + 1), directionSource: "ai_fill", directionStale: false } : parent) };
}

/**
 * Reuse Tracker's deployed Claude/GPT provider functions. This is a Longform
 * manuscript workflow, not a fixed-scene adapter: chapter/segment to storyboard
 * alignment must be approved separately before any scene data is changed.
 * Dependency injection keeps tests free of paid provider calls.
 */
export async function coordinateExistingLongformProviders({
  handoff, targetMinutes, chapterCount, providers, onStage = () => {}, projectId = "",
}) {
  if (!handoff || !["shorts", "longform"].includes(handoff.contentFormat)) throw new Error("쇼츠 또는 롱폼 handoff가 필요합니다.");
  const { generateClaudeLongformDraft, reviewClaudeLongformDraft, reviseClaudeLongformDraft } = providers || {};
  if (![generateClaudeLongformDraft, reviewClaudeLongformDraft, reviseClaudeLongformDraft].every((fn) => typeof fn === "function")) {
    throw new Error("기존 Claude/GPT API 연결이 없습니다.");
  }
  if (handoff.contentFormat === "shorts" && handoff.sceneStoryboard?.length !== 12) throw new Error("쇼츠 MASTER 12장면을 먼저 준비하세요.");
  onStage("CLAUDE_DRAFT");
  const generated = await generateClaudeLongformDraft({ projectId, handoff, targetMinutes, chapterCount, onProgress: (progress) => onStage("CLAUDE_DRAFT", progress) });
  if (!generated?.draft) throw new Error("Claude 초안이 비어 있습니다.");
  if (handoff.contentFormat === "shorts") previewLongformSceneMapping(generated.draft, handoff.sceneStoryboard, { strictScenes: true });
  onStage("GPT_REVIEW");
  const reviewed = await reviewClaudeLongformDraft({ projectId, handoff, draft: generated.draft });
  if (reviewed?.qc?.status === "pass") reviewed.qc.status = "approved";
  if (reviewed?.qc?.status === "blocked") throw new Error("GPT 검수 차단: 기존 대본을 보존합니다.");
  if (!reviewed?.qc || !["approved", "revision_required"].includes(reviewed.qc.status)) {
    throw new Error("GPT 검수 실패: 기존 대본을 보존합니다.");
  }
  let draft = generated.draft, qc = reviewed.qc;
  if (qc.status === "revision_required") {
    onStage("CLAUDE_REVISE");
    const revision = await reviseClaudeLongformDraft({
      projectId, handoff, draft, qc, rewriteMode: false, confirmFullRewrite: false, allowGptFallback: false,
    });
    if (!revision?.draft || revision.scope === "full") {
      throw new Error("국소 수정이 보장되지 않아 전체 재작성을 중단했습니다.");
    }
    carryDirections(draft, revision.draft);
    draft = revision.draft;
    if (handoff.contentFormat === "shorts") previewLongformSceneMapping(draft, handoff.sceneStoryboard, { strictScenes: true });
    onStage("GPT_VERIFY");
    const verified = await reviewClaudeLongformDraft({
      projectId, handoff, draft,
      ...(Array.isArray(revision.qcScope) && Array.isArray(qc.issues) ? { qcScope: revision.qcScope, priorIssues: qc.issues } : {}),
    });
    if (verified?.qc?.status === "pass") verified.qc.status = "approved";
    if (verified?.qc?.status !== "approved") throw new Error("GPT 재검수 미통과: 기존 대본을 보존합니다.");
    qc = verified.qc;
  }
  // No automatic storyboard overwrite: longform chapters are not scene IDs.
  return { status: "READY_FOR_SCENE_MAPPING", draft, qc, reviewed: true };
}

// Every draft piece that can carry a scene number (hook, chapter segments, ending).
const draftPieces = (draft) => [draft?.hook, ...((draft?.chapters || []).flatMap((chapter) => chapter?.segments || [])), draft?.ending]
  .filter((piece) => piece && typeof piece === "object");
/** A partial Claude revision must not drop directions: copy them from the previous draft onto pieces that lack one. */
function carryDirections(previous, next) {
  // several pieces may share one sceneIndex: keep their directions by order (n-th piece of a scene takes the n-th earlier direction)
  const bySceneIndex = new Map();
  for (const piece of draftPieces(previous)) {
    const index = Number(piece.sceneIndex);
    if (!Number.isInteger(index)) continue;
    if (!bySceneIndex.has(index)) bySceneIndex.set(index, []);
    bySceneIndex.get(index).push(directionOf(piece));
  }
  const seen = new Map();
  for (const piece of draftPieces(next)) {
    const index = Number(piece.sceneIndex);
    if (!Number.isInteger(index)) continue;
    const n = seen.get(index) || 0;
    seen.set(index, n + 1);
    const kept = bySceneIndex.get(index)?.[n];
    if (!directionOf(piece) && kept) piece.direction = kept;
  }
}

/** Production adapters: uses the already-configured proxy endpoints in aiProvider.js. */
const scriptRequests = new Map();
export function coordinateConfiguredLongform(handoff, options = {}) {
  const key = JSON.stringify([handoff, options.targetMinutes, options.chapterCount, options.projectId || ""]); // 다른 프로젝트의 같은 요청과 합치지 않는다
  if (scriptRequests.has(key)) return scriptRequests.get(key);
  const request = (async () => {
    const providers = await import("./aiProvider.js");
    return coordinateExistingLongformProviders({ handoff, ...options, providers });
  })().finally(() => scriptRequests.delete(key));
  scriptRequests.set(key, request);
  return request;
}

/**
 * Scene alignment is only safe with explicit, unique scene numbers from the
 * existing provider output. Never divide unrelated chapters by arithmetic.
 * Unaligned scripts remain reviewable but cannot be silently applied.
 */
export function previewLongformSceneMapping(draft, reference, { strictScenes = false } = {}) {
  if (!Array.isArray(reference) || !reference.length) throw new Error("MASTER 장면이 없습니다.");
  const segments = [
    ...(asText(draft?.hook?.text) ? [{ text: draft.hook.text, sceneIndex: draft.hook.sceneIndex, direction: directionOf(draft.hook) }] : []),
    ...((draft?.chapters || []).flatMap((chapter) => chapter?.segments || [])),
    ...(asText(draft?.ending?.text) ? [{ text: draft.ending.text, sceneIndex: draft.ending.sceneIndex ?? reference.length, direction: directionOf(draft.ending) }] : []),
  ];
  if (strictScenes && (asText(draft?.hook) || asText(draft?.ending?.text) || segments.length !== reference.length ||
      segments.some((segment, i) => segment.sceneIndex !== i + 1))) {
    throw new Error("쇼츠 대본은 12장면의 순서와 번호를 유지하고 모든 내레이션을 장면 안에 포함해야 합니다.");
  }
  const groups = new Map(), directions = new Map();
  for (const segment of segments) {
    const text = asText(segment?.text);
    if (!text) continue;
    const raw = segment?.sceneIndex ?? segment?.sceneNumber ?? segment?.masterSceneIndex;
    const match = asText(segment?.sceneId || segment?.label || "").match(/^(?:scene|master|장면)\s*[-#:]?\s*(\d+)$/i);
    const index = raw === undefined ? Number(match?.[1]) : Number(raw);
    if (!Number.isInteger(index) || index < 1 || index > reference.length) {
      throw new Error("장면 번호가 없는 챕터형 대본입니다. MASTER 장면에 임의 배분하지 않습니다.");
    }
    if (!groups.has(index)) groups.set(index, []);
    groups.get(index).push(text);
    const direction = directionOf(segment);
    if (direction) { if (!directions.has(index)) directions.set(index, []); directions.get(index).push(direction); }
  }
  return reference.map((scene, i) => {
    const narration = (groups.get(i + 1) || []).join("\n");
    if (!narration) throw new Error(`${i + 1}번 장면에 대응하는 대본이 없습니다. 자동 저장을 중단합니다.`);
    const direction = (directions.get(i + 1) || []).join(" ");
    if (directionLength(direction) > DIRECTION_MAX) {
      throw new Error(`${i + 1}번 장면의 연출이 ${DIRECTION_MAX}자를 초과해(${directionLength(direction)}자) 손실 없이 저장할 수 없습니다. 연출을 줄이거나 장면을 나눈 뒤 다시 검수하세요. 승인을 중단합니다.`);
    }
    return { index: i + 1, storyboardLabel: asText(scene.label), narration, ...(direction ? { direction } : {}) };
  });
}

