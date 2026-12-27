// 캐릭터 상태 11종(TASK 25-D). 상태마다 MASTER 를 복제하지 않고, 이미 있는 0~1 값(world.mjs STATES)을 묶어 재질·몸짓을 함께 바꾼다.
// 계획(Scene JSON)에는 cast[].condition(처음 상태)과 {do:'state', condition}(바뀌는 순간)으로 남고, 적지 않으면 clean 이다.
// 상태는 바꿀 때까지 장면을 넘어 이어진다.
const FULL = {
  clean: { name: '깨끗함', set: { dirt: 0, stain: 0, food: 0, wet: 0, mud: 0, snow: 0, sweat: 0, worn: 0, hot: 0 } },
  dirty: { name: '더러움', set: { dirt: 0.5, stain: 0.3 } },
  worn: { name: '낡은 차림', set: { worn: 0.9, dirt: 0.22 } },
  wet: { name: '젖음', set: { wet: 0.9 } },
  muddy: { name: '진흙투성이', set: { mud: 0.85, wet: 0.35 } },
  sweaty: { name: '땀 흘림', set: { sweat: 0.9, hot: 0.35 } },
  cold: { name: '추위', set: { cold: 0.75 } },
  hungry: { name: '배고픔', set: { hungry: 1 } },
  tired: { name: '지침', set: { tired: 1 } },
  tearful: { name: '눈물', set: { tears: 0.75, blush: 0.35 } },
  injured_comic: { name: '반창고(코믹)', set: { plaster: 1 } },
};
export const CONDITIONS = Object.fromEntries(Object.entries(FULL).map(([k, v]) => [k, v.name]));
/** 상태 이름(들) → 값. 뒤의 것이 앞의 것을 덮지 않고 큰 값이 남는다. clean 은 겉에 묻은 것을 모두 지운다 */
export function conditionSet(names, level = 1) {
  const out = {};
  for (const n of [names].flat()) for (const [k, v] of Object.entries(FULL[n].set)) out[k] = n === 'clean' ? 0 : Math.max(out[k] ?? 0, Math.round(v * level * 1000) / 1000);
  return out;
}
/** 상태를 풀 때 0 으로 돌릴 값 */
export const conditionOff = (names) => Object.fromEntries([names].flat().flatMap((n) => Object.keys(FULL[n].set)).map((k) => [k, 0]));

const RE = [
  // [상태, 말, 이 말이 가리키는 것이 사람이 아닐 때(장소·물건) 거르는 뒤쪽 낱말]
  ['muddy', /흙탕물|진흙|흙투성이|뻘/],
  ['wet', /(?:비|물|소나기|물벼락)(?:를|에|을)? ?(?:흠뻑 |쫄딱 |다 )?(?:맞|젖)|흠뻑|쫄딱|젖(?:은|어|었)|물에 ?빠/],
  ['dirty', /꾀죄죄|먼지투성이|먼지를 (?:뒤집어|잔뜩)|때가 (?:꼬질|묻|낀)|더러워(?:진|졌|지)|지저분해/],
  ['worn', /낡은 (?:옷|차림|신발)|해진 옷|누더기|허름한 (?:옷|차림)|가난한|가난해|돈이 (?:없|한 푼)/],
  ['sweaty', /땀(?:을|에|이)? ?(?:흘|뻘뻘|범벅|투성|젖|나)/],
  ['cold', /추위에(?: ?(?:벌벌 |덜덜 )?(?:떠는|떨며|떨고|떤))?|추워|추운 (?:표정|듯)|오들오들|꽁꽁 얼|몸이 얼|언 (?:몸|손)/],
  ['hungry', /배(?:가|도)? ?고(?:프|파|픈)|굶(?:주|은|고|어|었)|허기|꼬르륵/],
  ['tired', /지친|지쳐|지쳤|피곤|녹초|기진맥진|(?:일|야근|근무)(?:을|를)? ?(?:마치|끝내|마친|끝낸)|퇴근/],
  ['injured_comic', /다친|다쳐|다쳤|혹이 (?:나|난|생)|반창고/],
  ['tearful', /눈물(?:이|을)? ?(?:맺|글썽|고인|고여)|글썽|울먹/],
];
const OFF = [
  [['wet', 'muddy', 'dirty'], /(?:몸|옷|머리|얼굴)(?:을|를|이|가)? ?(?:닦|말리|말린|말려|씻|마르)|닦아 ?(?:준|주|줘)|말려 ?(?:준|주|줘)|씻겨|샤워|목욕|깨끗해|깨끗이 씻/],
  [['hungry'], /배(?:가|를)? ?(?:부르|부른|불러|채)|실컷 먹/],
  [['tired'], /기운(?:을|이)? ?(?:차|나|내|난)|힘(?:을|이)? ?(?:나|난|얻|차)|푹 (?:쉬|쉰|자)/],
  [['cold'], /따뜻해|몸(?:을|이)? ?녹/],
];
const NOT_HIM = /^\S*\s*(?:바닥|길|땅|방|옷장|벽|책|수건|우산|의자|벤치|물건|상자|날씨|날|계절|곳|거리|건물|집|가게)/;
const DENIED = /^(?:\S{0,6} )?(?:지|진|지는|지도) ?(?:않|못)|^\S{0,3} ?(?:안|못) |^\s*(?:척|체(?=\s)|듯이? 보이려)/;
/**
 * 한 문장에서 상태를 읽는다. 낱말 하나로 정하지 않는다: 부정("지치지 않은")·시늉("다친 척")·사람이 아닌 것("젖은 바닥")·주인을 알 수 없는 경우는 버린다.
 * @param people [{id, at, end, role}] 문장 안의 이름. 상태의 주인은 바로 뒤에서 꾸밈을 받는 이름, 없으면 앞의 주어, 그것도 없으면 fallback
 * @returns [{who, set:[상태], off:[상태], at, why}]
 */
export function readConditions(sentence, people, fallback = []) {
  const out = [];
  const owner = (at, end) => {
    const word = /^\s?\S*/.exec(sentence.slice(end))[0], next = people.find((p) => p.at >= end);
    if (next && /^\S*\s*$/.test(sentence.slice(end, next.at)) && (/[은는던한]$/.test(word) || /[은는던한친운픈]$/.test(sentence.slice(at, end)))) return [next.id]; // "지친 뉴비가"
    const near = people.filter((p) => p.end <= at + 1), who = near.filter((p) => p.role === 'who');
    if (who.length) { const last = who.at(-1), pair = near.filter((p) => p.role === 'with' && p.at > last.at - 12 && p.at < last.at); return [...pair.map((p) => p.id), last.id]; }
    return next?.role === 'who' ? [next.id] : fallback;
  };
  const scan = (re, make) => { for (const m of sentence.matchAll(new RegExp(re.source, 'g'))) {
    const end = m.index + m[0].length, tail = sentence.slice(end);
    if (NOT_HIM.test(tail) || DENIED.test(tail) || /(?:^|\s)(?:안|못) $/.test(sentence.slice(0, m.index))) continue;
    const who = owner(m.index, end); if (who.length) out.push({ ...make, who, at: m.index, why: m[0].trim() });
  } };
  for (const [name, re] of RE) scan(re, { set: [name], off: [] });
  for (const [names, re] of OFF) for (const m of sentence.matchAll(new RegExp(re.source, 'g'))) { // 닦아 주는 이가 아니라 받는 이의 상태가 바뀐다
    const given = /(?:준|주|줘|겨)$/.test(m[0]) || /^\S* ?(?:준|주|줘)/.test(sentence.slice(m.index + m[0].length)), other = people.filter((p) => p.role !== 'who' && p.end <= m.index + 1).at(-1);
    const who = given ? (other ? [other.id] : fallback) : owner(m.index, m.index + m[0].length);
    if (who.length) out.push({ set: [], off: names, who, at: m.index, why: m[0].trim() });
  }
  return out.sort((a, b) => a.at - b.at);
}

/** 상태에 따른 몸짓 [관절 더하기, 손 자리]. 지침: 고개·어깨가 처진다. 배고픔: 배를 감싼다. 젖음은 몸을 살짝 움츠린다 */
export function conditionPose(look, T, human) {
  const { tired = 0, hungry = 0, wet = 0, cold = 0, tears = 0, mud = 0 } = look ?? {};
  if (tired + hungry + wet + cold + tears + mud < 0.05) return null;
  const sigh = Math.sin(T * Math.PI * 2 * 0.22), growl = Math.max(0, Math.sin(T * Math.PI * 2 * 0.31)) ** 6;
  if (!human) return { add: { head: [9 * tired + 5 * hungry + 2 * wet + 1.5 * sigh * tired, 0, 0], ear_L: [-16 * tired - 10 * hungry - 8 * wet, 0, 0], ear_R: [-16 * tired - 10 * hungry - 8 * wet, 0, 0] } };
  return {
    add: {
      torso: [6 * tired + 7 * hungry + 2.5 * wet + 1.6 * sigh * tired + 3 * growl * hungry, 0, 0],
      head: [9 * tired + 4 * hungry + 3 * wet - 1.2 * sigh * tired, 0, 0],
      shoulder_L: [2 * tired, 0, -2.5 * tired], shoulder_R: [2 * tired, 0, 2.5 * tired],
    },
    ...(hungry > 0.3 ? { belly: Math.min(1, (hungry - 0.3) / 0.4) } : {}),
    faces: Object.entries({ tired: 0.7 * Math.max(tired, 0.8 * cold), sad: 0.75 * Math.max(tears, 0.7 * hungry), flustered: 0.55 * Math.max(mud, 0.5 * wet) }).sort((a, b) => b[1] - a[1])[0], // 가장 강한 하나
  };
}

const NOUN = { clean: /깨끗|평소|기본/, dirty: /더러|먼지|꾀죄죄/, worn: /낡|해진|허름|가난/, wet: /젖|물벼락/, muddy: /진흙|흙/, sweaty: /땀/, cold: /추위|추움|추운|얼어/, hungry: /배고|굶|허기/, tired: /지침|지친|지쳐|피곤|피로/, tearful: /눈물|울먹|글썽/, injured_comic: /다침|다친|부상|반창고/ };
/** 기획안의 "캐릭터 상태: 아빠 지침, 아들 배고픔" 처럼 이름표로 적은 상태(명사형도 읽는다) → 상태 이름들 */
export const conditionsOf = (words) => Object.keys(FULL).filter((k) => new RegExp(`\\b${k}\\b`, 'i').test(words) || NOUN[k].test(words));
