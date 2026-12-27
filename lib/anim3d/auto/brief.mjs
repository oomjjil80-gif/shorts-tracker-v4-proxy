// 기획안의 짜임 읽기: "CUT 3 (7~11초)" 같은 CUT 머리글·촬영 메모를 이야기 문장과 나누고, 읽은 행동을 실제 소품에 맞게 정리한다.
// CUT(화면 단위)과 행동(그 안에서 일어나는 일)은 따로 센다. 한 CUT 에 여러 행동이 이어지거나 겹칠 수 있다.
const N = '(\\d{1,2})', SEC = '(\\d{1,2}(?:\\.\\d+)?)\\s*초?\\s*[~\\-–—]\\s*(\\d{1,2}(?:\\.\\d+)?)\\s*초?';
const HEAD = new RegExp(`^[\\s\\[(【<#*\\-•■▶]*(?:(?:CUT|컷|씬|SCENE|장면)\\s*[#.\\-]?\\s*${N}|${N}\\s*(?:번째\\s*|번\\s*)?(?:CUT|컷|씬|장면))(?![\\d가-힣A-Za-z])\\s*[\\])】>*]*\\s*`, 'i');
// 번호만 쓴 장면은 명시적인 스토리/장면 섹션 안에서만 CUT 으로 본다.
const NUMBER = /^\s*(\d{1,2})[.)]\s+/;
const STORY_SECTION = /^\s*(?:스토리 및 주요 장면|스토리|줄거리|주요 장면|장면 구성)\s*[:：]\s*$/;
const DIRECTION_SECTION = /^\s*(?:연출 조건|제작 조건|연출 지침)\s*[:：]\s*$/;
const TIME = new RegExp(`^[\\s|(\\[:：.,·\\-–—]*${SEC}\\s*[)\\]]?`), LEAD = /^[\s|:：.,·\-–—*)\]】>]+/;
const MEMO = /^(?:카메라|촬영|구도|앵글|샷|샷 ?사이즈|화각|효과음|사운드|소리|음향|SFX|BGM|음악|배경 ?음악|자막|대사|내레이션|나레이션|조명|편집|전환|화면 ?전환|템포|의도|연출 ?의도|목적|목표|포인트|핵심|메시지|주의|금지|참고|비고|메모|톤|컨셉|콘셉트|로그라인|타깃|타겟|훅|HOOK|형식|비율|화면비|검증(?: ?항목)?|CUT ?수|컷 ?수|행동 ?수)\s*[:：]/i;
const ACTION = /^(?:행동|동작|액션|내용|화면|연출|상황|장면|스토리|표정|감정|반응|리액션|캐릭터 ?행동|주요 ?행동)\s*[:：]\s*/;

/** 글 → {lines:[{text, cut?, memo?}], cuts:[{n, seconds?, title?}]}. CUT 머리글이 없으면 줄을 그대로 돌려준다 */
export function readCuts(text) {
  const raw = String(text ?? '').split(/\r?\n/), lines = [], cuts = [];
  const numbered = raw.some((l) => STORY_SECTION.test(l)) && raw.some((l) => NUMBER.test(l));
  if (!numbered && !raw.some((l) => HEAD.test(l.replace(/^[\s|]+/, '')))) return { lines: raw.map((t) => ({ text: t })), cuts };
  let cut = null, inStory = false, inDirection = false;
  for (const whole of raw) {
    const section = whole.replace(/^[\s#*]+/, '').replace(/\*\*/g, '');
    if (STORY_SECTION.test(section)) { inStory = true; inDirection = false; cut = null; continue; }
    if (DIRECTION_SECTION.test(section)) { inStory = false; inDirection = true; cut = null; continue; }
    if (inDirection) { if (whole.trim()) lines.push({ text: whole, memo: true }); continue; }
    const table = /^\s*\|/.test(whole), line = table ? whole.replace(/^\s*\|/, '').replace(/\|\s*$/, '').replace(/\*\*/g, '') : whole.replace(/\*\*/g, ''), head = HEAD.exec(line.trimStart()) ?? (inStory && numbered ? NUMBER.exec(line.trimStart()) : null);
    if (table && /^[\s|:\-]*$/.test(line)) continue;
    if (!head) {
      if (/^\s*(?:제목|장소|배경|등장 ?인물|캐릭터|세계관|길이)\s*[:：]/.test(line) && !cut) { lines.push({ text: line }); continue; }
      if (!cut) { lines.push({ text: line, ...(MEMO.test(line.replace(/^[\s\-*•■]+/, '')) ? { memo: true } : {}) }); continue; }
      const body = line.replace(/^[\s\-*•■▶#]+/, ''), at = TIME.exec(body.replace(/^(?:시간|길이|구간)\s*[:：]?/, ''));
      if (/^(?:시간|길이|구간)\s*[:：]/.test(body)) { if (at) cut.seconds ??= [+at[1], +at[2]]; continue; }
      for (const part of table ? body.split('|') : [body]) if (part.trim()) lines.push({ text: part.trim().replace(ACTION, ''), cut: cut.n, ...(MEMO.test(part.trim()) ? { memo: true } : {}) });
      continue;
    }
    cut = { n: Number(head[1] ?? head[2]) }; if (cuts.some((c) => c.n === cut.n)) cut.n = Math.max(...cuts.map((c) => c.n)) + 1;
    cuts.push(cut);
    let rest = line.trimStart().slice(head[0].length); const at = TIME.exec(rest);
    if (at) { cut.seconds = [+at[1], +at[2]]; rest = rest.slice(at[0].length); }
    rest = rest.replace(LEAD, '').trim();
    const late = new RegExp(`[(\\[]\\s*${SEC}\\s*[)\\]]\\s*$`).exec(rest); if (late) { cut.seconds ??= [+late[1], +late[2]]; rest = rest.slice(0, late.index).trim(); }
    for (const part of table ? rest.split('|') : [rest]) { const t = part.trim(), span = TIME.exec(t); if (!t) continue; if (span && span[0].length === t.length) { cut.seconds ??= [+span[1], +span[2]]; continue; } lines.push({ text: t.replace(ACTION, ''), cut: cut.n, ...(MEMO.test(t) ? { memo: true } : { head: true }) }); }
  }
  // 머리글 옆의 짧은 제목("CUT 2 안대 착용")은 아래에 본문이 따로 있을 때만 제목으로 본다
  for (const c of cuts) { const mine = lines.filter((l) => l.cut === c.n && !l.memo), t = mine[0]; if (t?.head && mine.length > 1 && !/(?:다|요|음|함|임)[.!?…"'”’\s]*$/.test(t.text)) { c.title = t.text; t.memo = true; } }
  return { lines, cuts };
}

// ── 문장에서 놓친 부분 ─────────────────────────────────────────────────────
const JOIN = /^(?:그리고|하고|라고|이라고|들고|쥐고|잡고|가지고|갖고|안고|두고|놓고|있고|있으며|없고|되고|향해|최고|계속하고|참고|이고|이며|입고|쓰고 있고)$/;
const GESTURE = /^(?:입|손|두 ?손|양손|눈|고개|몸|혀|팔|어깨|표정|숨|얼굴|발|허리|엄지|주먹)(?:을|를|이|가|은|는)?$/;
const HELPER = /^(?:있|없|한|하|된|되|준|주|버린|버리|만|놓|않|못|싶|시작|척|든|들|본|보|간|가|온|오|나온|나오|빠진|빠지|짓|지|보인|보이|말|낸|내|느낀|느끼|취한|취하|친|치(?=고|며|면)|춘|추(?=고|며|면)|떤|떨|터뜨|터트|부린|부리|잇|이어|계속|모습|상태|이다|것이|같|듯|듬뿍|또)/;
const NOUN = /^(?:표정|얼굴|모습|반응|자세|소리|척|채|상태|기분|눈빛|시늉|것|듯|웃음|눈물|미소|대로)/;
/** 읽은 동사(acts)에 걸리지 않은 서술 부분. minor: 손짓·표정처럼 읽은 행동을 꾸미는 작은 몸짓 */
export function leftovers(sentence, acts) {
  const words = [...sentence.matchAll(/\S+/g)].map((m) => ({ w: m[0].replace(/[,·]/g, ''), at: m.index, end: m.index + m[0].length })), out = [];
  const read = (x) => acts.some((v) => x.at < v.end && x.end > v.at); let from = 0;
  for (const [i, x] of words.entries()) {
    if (read(x)) { from = i + 1; continue; }
    const last = i === words.length - 1;
    if (last ? !/다$|(?:음|함|기)$/.test(x.w) : !/[가-힣](?:고|며|면서|다가|더니|은 뒤|은 후)$/.test(x.w)) continue;
    if (!last && (JOIN.test(x.w) || x.w.length < 2)) continue;
    const between = words.slice(from, i); // 앞의 읽은 동사 다음부터 이 낱말 전까지
    if (from > 0 && HELPER.test(x.w) && between.every((b) => NOUN.test(b.w))) { from = i + 1; continue; }
    const part = words.slice(from, i + 1).map((b) => b.w).join(' '); from = i + 1;
    if (part) out.push({ part, at: x.at, minor: between.some((b) => GESTURE.test(b.w)) && acts.length > 0 });
  }
  return out;
}

// ── 음식·음료·안대 정리 ──────────────────────────────────────────────────────
export const VESSEL = new Set(['bottle_drink', 'cup_clear', 'cup']);
const DRINKS = [['cola', /콜라|커피/, '#4a2413'], ['milk', /우유/, '#fbf6ea'], ['water', /생수|물병|물컵|물(?=을|이|\s*한)/, '#bfe4fa']];
/** 이야기 전체를 보고 정한다: 컵은 양이 보이는 컵으로, "음식"은 이야기에 나온 음식으로, 여럿이 각자 먹고 마시면 하나씩, 이미 쓴 안대를 또 쓰지 않는다 */
export function settle(beats, { registry, edible, props: mentioned = [], text = '' }) {
  const assume = [], bad = [], items = {}, kind = (p) => items[p] ?? p;
  // 음식 위치 교환
  const foods = [...new Set([...beats.flatMap((b) => [b.prop, b.other]), ...mentioned].filter((p) => p && edible(p)))];
  const need = (n) => { for (const f of ['hamburger', 'carrot', 'cake']) if (foods.length < n && registry.props[f] && !foods.includes(f)) { foods.push(f); assume.push(`음식 종류가 적혀 있지 않아 ${registry.props[f].name}(으)로 정했습니다. 다른 음식이면 이름을 적어 주세요`); } };
  let out = [];
  const wearing = new Set(beats.worn ?? []), eaten = new Set(), own = {}; let k = 0;
  for (const b of beats) {
    if (b.act === 'swap') {
      const mine = (b.things ?? []).filter((p) => !['blindfold', 'plate', 'dining_table', 'round_table', 'living_table'].includes(p)); delete b.things;
      if (mine.length < 2) need(2);
      const pair = [...new Set([...mine, ...foods.filter((f) => !eaten.has(f))])].slice(0, 2);
      if (pair.length < 2) { bad.push({ note: b.note, why: '자리를 바꿀 물건 두 개를 찾지 못했습니다', fix: '예: 햄버거와 당근의 위치를 바꾼다' }); continue; }
      [b.prop, b.other] = pair;
    }
    if (b.act === 'eat' && !(b.prop && edible(b.prop)) && b.loose) { need(1); b.prop = foods.find((f) => !eaten.has(f)) ?? foods[0]; }
    delete b.loose;
    if (b.act === 'peek' && !b.who.every((w) => wearing.has(w))) { bad.push({note:b.note,why:'안대를 쓰고 있지 않아 올릴 수 없습니다',fix:'앞에서 안대를 착용합니다'}); continue; }
    if (b.act === 'wear' || b.act === 'doff') {
      const on = b.act === 'wear', whose = b.target ? [b.target] : b.who, left = whose.filter((w) => (on ? !wearing.has(w) : wearing.has(w)));
      if (!left.length) { if (!on) bad.push({ note: b.note, why: `안대를 쓰고 있지 않은데 벗는 행동입니다`, fix: '앞에 안대를 쓰는 행동을 적어 주세요' }); continue; } // 이미 쓰고 있으면 되풀이하지 않는다
      for (const w of left) if (on) wearing.add(w); else wearing.delete(w);
      if (!b.target) b.who = left;
    }
    // 각자 하는 일은 사람마다 나눈다(한 사람 몫만 하고 나머지를 빠뜨리지 않는다)
    const each = ['eat', 'drink', 'wear', 'doff'].includes(b.act) && b.who.length > 1 ? b.who.map((w, i) => ({ ...b, who: [w], ...(i ? { sync: true } : {}) })) : [b];
    for (const e of each) {
      if (['eat', 'drink', 'wear'].includes(e.act) && e.prop) { // 같은 물건을 다른 사람이 따로 쓰면 하나 더 놓는다
        const base = kind(e.prop), who = e.target ?? e.who[0]; own[base] ??= {};
        if (each.length > 1 || (e.act === 'eat' && eaten.has(e.prop)) || (e.act === 'wear' && Object.keys(own[base]).length)) {
          if (!own[base][who] || eaten.has(own[base][who])) { const taken = Object.values(own[base]); own[base][who] = !taken.includes(base) && !eaten.has(base) ? base : `${base}_${++k + 1}`; if (own[base][who] !== base) items[own[base][who]] = base; }
          e.prop = own[base][who];
        } else own[base][who] ??= e.prop;
        if (e.act === 'eat' && !e.try && !e.taste) eaten.add(e.prop);
      }
      if (e.act === 'doff' || e.act === 'peek') e.prop = own.blindfold?.[e.target ?? e.who[0]] ?? e.prop ?? 'blindfold';
      out.push(e);
    }
  }
  // 따르거나 비어 있는 모습이 나오면, 양이 보이는 컵을 쓴다
  const shows = out.some((b) => b.act === 'pour' || b.empty?.length);
  if (shows && registry.props.cup_clear) {
    const swapCup = (p) => (kind(p) === 'cup' ? (p === 'cup' ? 'cup_clear' : p.replace(/^cup/, 'cup_clear')) : p);
    for (const [id, a] of Object.entries(items)) if (a === 'cup') { delete items[id]; items[swapCup(id)] = 'cup_clear'; if (!items[id]) for (const b of out) if (b.prop === id) b.prop = swapCup(id); }
    for (const b of out) { if (b.prop === 'cup') b.prop = 'cup_clear'; if (b.into) b.into = b.into.map(swapCup); if (b.also) b.also = b.also.map(swapCup); if (b.empty) b.empty = b.empty.map(swapCup); }
    const cups = [...new Set(out.filter((b) => b.act === 'drink' && kind(b.prop) === 'cup_clear').map((b) => b.prop))], poured = new Set(out.filter((b) => b.act === 'pour').flatMap((b) => b.into)), first = out.find((b) => b.act === 'pour');
    if (first) for (const c of cups) if (!poured.has(c)) first.into.push(c); // 각자 마시면 컵마다 따른다
  }
  // 빈 컵을 준비한 뒤 빈 병과 채워진 컵이 함께 등장하면, 두 상태의 원인을 보여 준다.
  // 이미 따르는 행동이 있거나 실제 변화의 근거가 없으면 임의로 만들지 않는다.
  if (!out.some((b) => b.act === 'pour')) {
    const failed = out.findIndex((b) => b.act === 'drink' && b.try && kind(b.prop) === 'bottle_drink' && out.some((x) => x.cut === b.cut && (x.empty ?? []).includes(b.prop)));
    const bottle = out[failed]?.prop, full = failed >= 0 ? out.slice(failed + 1).find((b) => b.act === 'pick' && kind(b.prop) === 'cup_clear' && /(?:음료|물|주스|콜라)(?:가|이)? ?담긴/.test(b.note ?? '') && b.who[0] !== out[failed].who[0]) : null;
    const prep = full && out.slice(0, failed).find((b) => b.act === 'put' && (b.empty ?? []).includes(full.prop) && [b.prop, ...(b.also ?? [])].includes(bottle));
    if (prep && out[failed].cut !== undefined) {
      const attempt = out[failed], at = out.findIndex((b) => b.cut === attempt.cut);
      out.splice(at, 0, { act: 'pour', who: [...full.who], prop: bottle, into: [full.prop], cut: attempt.cut, note: '빈 컵이 채워지고 병이 비는 원인을 보여 주기 위해 음료를 컵에 따른다' });
      assume.push('빈 병과 채워진 컵의 인과관계를 보여 주기 위해 마시기 시도 전에 컵에 따르는 행동을 넣었습니다.');
    }
  }
  const drink = DRINKS.find(([, re]) => re.test(text)); 
  return { beats: out, items, assume, bad, ...(drink && out.some((b) => VESSEL.has(kind(b.prop))) ? { drink: drink[2] } : {}), ...(beats.worn?.length ? { worn: beats.worn } : {}) };
}
