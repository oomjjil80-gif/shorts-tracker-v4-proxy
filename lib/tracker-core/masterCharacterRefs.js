// MASTER 캐릭터 기준 이미지 선택(쇼츠·롱폼 공통). 스토리보드 칸 = 장면 구성, 사용자가 확인한 MASTER 이미지 = 인물 외형 기준.
// 인물 목록은 기존 '인물 설정'(state.autoProduction.characters)을 그대로 쓴다. 이름 별칭은 "/"로 구분(예: 미노타우로스/아스테리온).
// 기준 이미지 = 인물의 refScene(기준 장면)이 가리키는 MASTER 이미지 중 사용자가 '확인'한 것(refAssetId가 지금 그 장면 이미지와 같을 때)만.
// 이미지가 있다는 것만으로는 기준이 되지 않는다. 확인이 없거나, 확인 뒤 이미지가 바뀌었거나, 애매하면 참조하지 않는다.
export const MASTER_MAX_REFERENCES = 4; // 서버 cardnews_master_image_generate 허용 한도(참고 이미지 0~4장)

const clean = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
export const namesOf = (c) => [...new Set(clean(c?.name).split(/[\/,]/).map(clean).filter(Boolean))];
// 장면에 '보이는' 인물은 승인 이미지 설명(prompt)과 장면 이름에서 찾는다. 설명이 없을 때만 나레이션을 쓴다(나레이션은 없는 사람도 언급함).
// B-2: with no manual description the approved (non-stale) direction is read together with the narration; a manual prompt still wins.
const sceneText = (p) => [p?.label, ...(clean(p?.prompt) ? [p.prompt] : [p?.narration, p?.directionStale === true ? "" : p?.direction])].map(clean).join(" \n ");

// 이름이 단어로 쓰였을 때만 인정: 앞은 문장 시작·공백·문장부호, 뒤는 끝·공백·문장부호·조사.
// "남자친구"·"친구들"·"친구처럼"(비유)은 '친구'로 세지 않는다.
const PARTICLE = "(?:이|가|은|는|을|를|의|와|과|도|만|에게|한테|께서|에|로|으로|랑|이랑|이었|였|이다|다|야|아|여|이여)";
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const nameRe = (n) => new RegExp(`(^|[\\s"'“”‘’(\\[《「,.!?·…—-])${esc(n)}(?=$|[\\s"'“”‘’)\\]》」,.!?·…—-]|${PARTICLE}(?=$|[\\s,.!?…]))`, "g");

// 장면에 등장하는 등록 인물(첫 언급 순서). 긴 이름부터 찾고 찾은 부분은 지운다: "어린 미노타우로스" ≠ "미노타우로스".
export function sceneCast(parent, characters = []) {
  // Explicit scene cast takes precedence over fragile name matching.
  // An empty array intentionally means no registered characters appear.
  if (Array.isArray(parent?.castCharacterIds)) {
    return parent.castCharacterIds.map((id) => characters.find((c) => c.id === id)).filter(Boolean);
  }
  let text = sceneText(parent);
  const hits = [];
  const entries = characters.flatMap((c) => namesOf(c).map((n) => ({ c, n }))).sort((a, b) => b.n.length - a.n.length);
  for (const { c, n } of entries) {
    let first = -1;
    text = text.replace(nameRe(n), (m, pre, at) => { const pos = at + pre.length; if (first < 0 || pos < first) first = pos; return pre + " ".repeat(n.length); });
    if (first < 0) continue;
    const prev = hits.find((h) => h.c === c);
    if (prev) prev.at = Math.min(prev.at, first); else hits.push({ c, at: first });
  }
  return hits.sort((a, b) => a.at - b.at).map((h) => h.c);
}

const sceneNo = (v) => { const n = Number(String(v ?? "").replace(/[^0-9]/g, "")); return Number.isInteger(n) && n > 0 ? n : null; };
// 기준 이미지 상태: none(기준 장면 미지정) · noImage(그 장면에 이미지 없음) · self(지금 만드는 장면) · unconfirmed(확인 필요) · changed(확인 뒤 이미지 교체) · confirmed
export function anchorStatus(parents, character, index = -1) {
  const n = sceneNo(character?.refScene);
  if (!n) return { status: "none" };
  const i = n - 1, img = parents[i]?.imageAssetId;
  if (!img) return { status: "noImage", scene: n };
  if (i === index) return { status: "self", scene: n };
  if (!character.refAssetId) return { status: "unconfirmed", scene: n, assetId: img };
  if (character.refAssetId !== img) return { status: "changed", scene: n, assetId: img };
  return { status: "confirmed", scene: n, assetId: img };
}

// 이 장면에 보낼 캐릭터 기준 목록. storyboardSlots = 스토리보드 참조 칸 수(칸 1장 또는 전체 시트 1장 → 1, 없음 → 0).
export function masterReferencePlan({ parents = [], index, characters = [], storyboardSlots = 0, max = MASTER_MAX_REFERENCES }) {
  const cast = sceneCast(parents[index], characters), slots = Math.max(0, max - storyboardSlots);
  const refs = [], missing = [], dropped = [];
  for (const c of cast) {
    const a = anchorStatus(parents, c, index);
    if (a.status !== "confirmed") { missing.push(c); continue; }
    if (refs.length >= slots) { dropped.push(c); continue; } // 한도 초과: 첫 언급 순서로 앞 인물만, 나머지는 글 설명만
    // 기준 이미지에 함께 나오는 다른 등록 인물: 프롬프트에서 '이 인물만 참조'하도록 알린다
    const others = sceneCast(parents[a.scene - 1], characters).filter((x) => x !== c);
    refs.push({ character: c, scene: a.scene, assetId: a.assetId, others });
  }
  return { cast, refs, missing, dropped };
}

// 인물 설정 한 줄의 외형(글). 기준 이미지가 없을 때도 같은 외형을 유지하도록 프롬프트에 넣는다.
export function characterLook(c) {
  const parts = [["age", c.age], ["face", c.face], ["hair/fur", c.hair], ["build", c.build], ["outfit", c.outfit], ["colors", c.colors]].filter(([, v]) => clean(v)).map(([k, v]) => `${k} ${clean(v)}`);
  return `${namesOf(c)[0] || clean(c.id)}${clean(c.role) ? ` (${clean(c.role)})` : ""}${parts.length ? `: ${parts.join(", ")}` : ""}`;
}
