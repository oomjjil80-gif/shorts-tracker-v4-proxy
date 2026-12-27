// 이야기 → 이야기 구조(globloani.story/1): 누가·무엇을·누구에게 하는지와 감정만 적은 짧은 표. 자리·동작·카메라는 autodirect.mjs 가 정한다.
// 두 길이 같은 표를 만든다: ① parseStory(무료, 규칙으로 읽기) ② 기존 AI 연출 감독(storyGuide 를 받아 이 표를 JSON 으로 답한다).
// 읽지 못한 문장이나 없는 소품은 지어내지 않고 unread / missing 으로 돌려준다.
import { genreFromLabel } from './genre.mjs';
import { CONDITIONS, conditionsOf, readConditions } from '../engine/condition.mjs';
import { CHARACTERS as REGISTERED } from '../engine/characters.mjs';
export const STORY_SCHEMA = 'globloani.story/1';

/** 행동 표. needs: 꼭 있어야 하는 대상, re: 한국어 어간. 앞에 있을수록 먼저 읽는다 */
export const ACTS = {
  fetch: { name: '물어 오기', needs: ['target', 'prop'], re: /물어 ?(?:온|오|와|다 ?(?:준|주))|물고 ?(?:온|오|와)/ },
  nuzzle: { name: '애교 부리기', needs: ['target'], re: /애교|재롱|(?:볼|얼굴|머리|몸)(?:을|를)? ?(?:비비|비빈|비벼)/ },
  handshake: { name: '악수하기', needs: ['target'], re: /악수/ },
  point: { name: '손가락으로 가리키기', needs: ['target'], re: /가리키|가리킨|가리켜|손가락질/ },
  phone: { name: '전화하기', re: /전화(?:를|로)? ?(?:한|하|받|건|거는|걸)|통화/ },
  clap: { name: '박수 치기', re: /박수|손뼉을 (?:친|치|쳐)/ },
  wipe: { name: '닦아 주기·말려 주기', needs: ['target'], re: /(?:닦아|말려|털어) ?(?:준|주|줘)|씻겨/ },
  wash: { name: '씻기·몸 닦기', re: /(?:몸|얼굴|손|옷)(?:을|를)? ?(?:씻|닦(?!아 ?[준주]))|샤워|목욕/ },
  shakeoff: { name: '몸 털기', re: /(?:몸|옷|먼지|흙|물기)(?:을|를)? ?(?:턴|털(?!어 ?[준주]))/ },
  talk: { name: '이야기하기', needs: ['target'], re: /이야기(?:를)? ?(?:한|하|나누|나눈)|얘기(?:를)? ?(?:한|하|나누|나눈)|대화|수다|말을 (?:건|걸)/ },
  play: { name: '가지고 놀기', re: /(?:가지고 |갖고 )?(?:놀(?=고|며|다가|던|자|았|이를|아 )|논다|노는)/ },
  help: { name: '도와주기·구해 주기', needs: ['target'], re: /도와(?:주|준|줘|줬)?|돕|구해(?:주| 주|낸|내)?|구한다|구하러|지켜(?:주| 주|준| 준|낸|내)?|편을 들|막아(?:서|선|준| 준|주| 주)/ },
  steal: { name: '빼앗기', needs: ['target', 'prop'], re: /빼앗|뺏|훔치|훔쳐|훔친|가로채|가로챈|낚아채|낚아챈/ },
  topple: { name: '밀어 넘어뜨리기', needs: ['target'], re: /(?:밀(?:어|쳐)서? ?)?(?:넘어뜨|넘어트|쓰러뜨|쓰러트)(?:린|리|려|렸)?/ },
  tug: { name: '서로 잡아당기기', needs: ['target', 'prop'], re: /줄다리기|(?:서로 )?(?:잡아|물고) ?당(?:기|긴|겨)/ },
  bashful: { name: '부끄러워하기', re: /부끄러|수줍|쑥스러|머쓱|민망/ },
  worry: { name: '걱정하기', re: /걱정|염려|안절부절/ },
  moved: { name: '감동하기', re: /감동|감격|뭉클|안도(?:의|하|한)/ },
  think: { name: '생각하기', re: /생각(?=하|한|에|을|해|이)|고민|궁리/ },
  ignore: { name: '외면하기', re: /외면|모른 ?(?:척|체)|고개를 (?:홱 |획 )?돌|콧방귀/ },
  drop: { name: '떨어뜨리기', needs: ['prop'], re: /떨어뜨|떨어트|놓치|놓친|놓쳐|쏟는|쏟아|쏟고/ },
  stumble: { name: '균형을 잃기', re: /(?:균형|중심)을 잃|휘청|비틀(?:거|비틀|대)/ },
  fall: { name: '넘어지기', re: /넘어지|넘어진|넘어져|자빠|쓰러|기절|미끄러|나동그라|나뒹|엉덩방아를 찧|꽈당/ },
  hug: { name: '안아 주기', needs: ['target'], re: /껴안|끌어안|안아(?:준| 준|주| 주)?|안긴|안기|포옹/ },
  pet: { name: '쓰다듬기', needs: ['target'], re: /쓰다듬/ },
  comfort: { name: '위로하기', needs: ['target'], re: /위로|달래|달랜|토닥|안심시/ },
  give: { name: '건네주기', needs: ['target', 'prop'], re: /건네(?:준|주| 준| 주)?|건넨|나눠(?:준|주| 준| 주)|돌려(?:준|주| 준| 주)|내민|내밀|선물(?:한|하)|(?<=^|\s)(?:준다|주고|주며|주려|줬다|주었다)/ },
  show: { name: '자랑하기', re: /자랑|뽐내|뽐낸|으스대|으스댄|우쭐/ },
  tease: { name: '놀리기', needs: ['target'], re: /놀린|놀리|놀려|약 ?올|메롱/ },
  scold: { name: '혼내기', needs: ['target'], re: /혼내|혼낸|야단|꾸짖|호통|소리(?:를)? ?(?:친|치|지)/ },
  argue: { name: '다투기', needs: ['target'], re: /다투|다툰|싸우|싸운|말다툼|실랑이/ },
  scare: { name: '놀래 주기', needs: ['target'], re: /놀라게 ?(?:한|하|해|만)|놀래(?:킨|키|준|주| 준| 주)|겁(?:을)? ?(?:준|주)|위협/ },
  push: { name: '밀기', needs: ['target'], re: /밀(?=어|치|친|쳐|고|다가)|민다|떠민|떠밀/ },
  bump: { name: '부딪히기', re: /부딪|충돌|들이받/ },
  kick: { name: '차기', needs: ['prop'], re: /걷어차|(?<=\s)(?:차고|차며|찬다|차서)/ },
  throw: { name: '던지기', needs: ['prop'], re: /던지|던진|던져/ },
  pick: { name: '집기·줍기', needs: ['prop'], re: /줍|주워|주운|집어|집는|집으려|집고|챙긴|챙겨/ },
  chase: { name: '쫓아가기', needs: ['target'], re: /쫓|추격|뒤따라|따라(?:가|간|잡|붙)/ },
  flee: { name: '도망가기', re: /도망|달아나|달아난|줄행랑|피해 ?(?:간|가|달)/ },
  eat: { name: '먹기', needs: ['prop'], re: /(?<!겁(?:을|도)? ?)먹(?=고|는|어|으|다|이|었|자)|한 ?입|베어 ?(?:문|물)|냠냠/ },
  drink: { name: '마시기', needs: ['prop'], re: /마시|마신|마셔|들이켜|들이킨/ },
  celebrate: { name: '기뻐하기', re: /기뻐|기쁘(?!게)|신나(?!게)|신난|환호|좋아(?:한|하)|만세|행복|즐거워/ },
  laugh: { name: '웃기', re: /웃|킥킥|깔깔|미소/ },
  cry: { name: '울기', re: /울(?=고|며|음|어|었|기|다가|먹|상)|운다|엉엉|눈물/ },
  sad: { name: '슬퍼하기', re: /슬퍼|슬프|시무룩|풀이 죽|실망|속상|우울/ },
  angry: { name: '화내기', re: /화(?:가 |를 )?(?:난|나|내|낸)(?!면|려)|성(?:을 )?(?:낸|내)|씩씩|짜증|약이 오/ },
  surprise: { name: '놀라기', re: /놀라|놀란|깜짝|당황|어리둥절|눈이 휘둥그/ },
  afraid: { name: '무서워하기', re: /무서|겁(?:에|을) ?(?:질|먹)|(?:벌벌|덜덜) ?떨|두려/ },
  shiver: { name: '추위에 떨기', re: /추워|추위|오들오들|꽁꽁/ },
  dance: { name: '춤추기', re: /춤/ },
  highfive: { name: '하이파이브', needs: ['target'], re: /하이파이브|손뼉을 (?:맞|마주)/ },
  greet: { name: '인사하기', re: /인사|손을 흔/ },
  apologize: { name: '사과하기', re: /사과(?:한|하)|미안|용서를 빈|고개를 숙/ },
  sleep: { name: '잠자기', re: /잠(?:을|이|든|들|에)|(?<=\s)(?:자고 있|잔다|자는)|졸고|존다|꾸벅/ },
  yawn: { name: '하품하기', re: /하품|기지개/ },
  wake: { name: '일어나기', re: /깨어|잠에서 깬|일어나|일어난|일어선|일어서/ },
  sit: { name: '앉기', re: /앉/ },
  clean: { name: '청소하기', re: /청소|닦|쓸고|쓴다|걸레질|비질/ },
  search: { name: '찾기·두리번거리기', re: /찾|두리번|살피|살핀|뒤지|뒤진/ },
  covet: { name: '탐내며 노려보기', needs: ['target'], re: /탐(?:을 )?(?:내|낸)|노리|노린|군침|부러(?:워|운)|노려/ },
  hide: { name: '숨기', re: /숨(?=어|는|고|으)|몸을 숙/ },
  jump: { name: '뛰어오르기', re: /점프|폴짝|껑충|뛰어오르|뛰어오른/ },
  enter: { name: '다가오기·나타나기', re: /다가(?:가|간|오|온|와|서|선)|접근|나타나|나타난|나타났|등장|찾아(?:오|온|와)|들어(?:오|온|와)|끼어들/ },
  run: { name: '달리기', re: /달려|달리|달린|뛰어(?:가|간|다|온|오)|뛰(?=고|며|논)|뛴다/ },
  walk: { name: '걷기', re: /걸어|걷|산책|지나가|지나간|(?<=\s)(?:간다|가고 있|온다)/ },
  watch: { name: '바라보기', needs: ['target'], re: /바라보|바라본|쳐다보|쳐다본|지켜보|지켜본|구경|(?<=\s)(?:보고 있|본다|보며|보고)/ },
  wait: { name: '기다리기', re: /기다리|기다린|가만히 (?:있|서)|멍하/ },
};
/** 이야기를 뒤흔드는 정도: 반전 CUT 을 고를 때 쓴다 */
export const DRAMA = { fall: 5, steal: 4, drop: 4, push: 3, bump: 4, help: 3, scare: 4, give: 2, throw: 2, flee: 2, chase: 2, eat: 2, topple: 5, tug: 3, surprise: 2, hug: 1, scold: 2, stumble: 3 };
export const FEELING = new Set(['celebrate', 'laugh', 'cry', 'sad', 'angry', 'surprise', 'afraid', 'shiver', 'bashful', 'moved']);

/** 캐릭터를 부르는 말. 나중에 등록한 캐릭터도 보이도록 그때그때 읽는다 */
export const wordsOf = (key) => REGISTERED[key]?.words;
const CHARACTERS = (known) => Object.fromEntries((known ?? Object.keys(REGISTERED)).filter((k) => REGISTERED[k]).map((k) => [k, REGISTERED[k].words]));
export const PLACES = {
  park: ['공원', '놀이터', '벤치 앞'], house_yard: ['마당', '정원', '집 앞', '집앞', '앞뜰'], living_room: ['거실'], kitchen: ['주방', '부엌'], bedroom: ['침실', '안방'], kids_room: ['아이방', '아이 방', '놀이방'], bathroom: ['화장실', '욕실'],
  street: ['도로', '골목', '길거리', '거리', '길가'], school_yard: ['운동장', '학교 앞', '학교 마당'], classroom: ['교실'], shop: ['가게', '상점', '마트', '편의점', '슈퍼'], restaurant: ['식당', '레스토랑', '음식점'],
};
// 자산 이름(공·케이크…)은 목록에서 바로 읽고, 여기에는 다르게 부르는 말만 적는다
const PROP_WORDS = { ball: ['축구공', '농구공', '공놀이'], icecream: ['아이스크림콘'], hamburger: ['버거'], teddy: ['곰인형', '인형'], toy_car: ['장난감 차', '장난감차', '장난감'], gift_box: ['선물상자', '선물'], banana_peel: ['바나나'], cup: ['음료', '주스', '물컵', '물 한 컵'], puddle: ['웅덩이', '흙탕물', '진흙탕'], box: ['상자', '택배'], phone: ['핸드폰', '스마트폰', '전화기'], pizza_slice: ['피자'], ramen: ['라면 그릇'], bag: ['가방'],
  apple: ['사과'], donut: ['도너츠'], hot_dog: ['핫도그'], fries: ['감튀', '프렌치프라이'], cookie: ['쿠키', '과자'], sushi: ['스시'], cheese: ['치즈'], ketchup: ['케첩'], mustard: ['머스터드', '겨자'], kettle: ['찻주전자'], frying_pan: ['후라이팬', '프라이팬'], jar: ['양념병', '유리병'],
  armchair: ['일인용 소파', '1인용 소파'], stool: ['스툴'], laptop: ['노트북 컴퓨터'], rubber_duck: ['오리 인형', '고무오리', '러버덕'], toy_fire_truck: ['장난감소방차'], toy_tractor: ['트랙터'], book: ['책', '동화책', '그림책'], book_stack: ['책더미'], alarm_clock: ['알람시계', '알람 시계'], crate_tomatoes: ['토마토'], crate_lettuce: ['양상추'], crate_potatoes: ['감자'],
  tree_stump: ['그루터기'], mushroom: ['버섯'], cactus_pot: ['선인장'] };
const WORLD_WORDS = {
  time: { morning: /아침|이른 새벽/, sunset: /노을|해 ?질|저녁/, night: /한밤|밤(?=에|이|중|하늘|[\s,.]|$)/ },
  weather: { rain: /비(?:가|를) ?(?:오|온|내리|내린|쏟|맞)|비 ?오는|장마|날씨\s*[:：]\s*비/, snow: /날씨\s*[:：]\s*눈|눈(?:이|을) ?(?:오|온|내리|내린|펑펑|맞)|눈 ?오는|함박눈|폭설/, fog: /안개/, cloudy: /흐린|흐리|먹구름/ },
  season: { spring: /봄(?=에|날|\s|$)/, summer: /여름|무더/, autumn: /가을|단풍/, winter: /겨울/ },
};
export const FOOD = ['icecream', 'cake', 'hamburger', 'pizza', 'pizza_slice', 'carrot', 'ramen'];

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const PARTICLE = '(에게서|한테서|에게|한테|께서|이랑|랑|하고|과|와|이|가|은|는|도|을|를|의|만|쪽으로|으로|로|앞에서|앞에|앞|에서|에|옆에서|옆에|옆|곁에)?(?=\\s|,|\\.|$)';
const role = (p) => (!p ? '' : /^(이|가|은|는|도|께서|만)$/.test(p) ? 'who' : /^(을|를)$/.test(p) ? 'object' : /^(와|과|랑|이랑|하고)$/.test(p) ? 'with' : p === '의' ? 'of' : 'target');
const words = (table) => Object.entries(table).flatMap(([id, list]) => list.map((w) => [w, id])).sort((a, b) => b[0].length - a[0].length);

/** 문장 안의 이름들을 자리와 조사까지 읽는다. 긴 이름부터 찾아 '공원' 을 '공' 으로 읽지 않는다 */
function names(text, tables) {
  const found = [], taken = new Array(text.length).fill(false);
  for (const [kind, table] of tables) for (const [word, id] of table) {
    const re = new RegExp(`(?<![가-힣A-Za-z])${esc(word)}${PARTICLE}`, 'gi');
    for (const m of text.matchAll(re)) {
      if (taken[m.index]) continue;
      for (let i = m.index; i < m.index + m[0].length; i++) taken[i] = true;
      found.push({ kind, id, at: m.index, end: m.index + m[0].length, role: role(m[1]), particle: m[1] ?? '' });
    }
  }
  return found.sort((a, b) => a.at - b.at);
}
function verbs(text) {
  const all = Object.entries(ACTS).flatMap(([act, { re }], order) => [...text.matchAll(new RegExp(re.source, 'g'))].map((m) => ({ act, order, at: m.index, end: m.index + m[0].length })));
  const out = [];
  for (const v of all.sort((a, b) => a.order - b.order)) if (!out.some((o) => v.at < o.end && v.end > o.at)) out.push(v);
  return out.sort((a, b) => a.at - b.at);
}

const seconds = (text) => {
  const m = /(\d{1,2})\s*(?:~|-|–|에서)\s*(\d{1,2})\s*초/.exec(text), one = /(\d{1,2})\s*초/.exec(text);
  return m ? [+m[1], +m[2]] : one ? [Math.max(5, +one[1] - 2), +one[1] + 2] : null;
};
const slug = (s, fallback) => String(s ?? '').normalize('NFKD').replace(/[^\w]+/g, '_').replace(/^_+|_+$/g, '').toLowerCase().slice(0, 40) || fallback;

/**
 * 자유롭게 쓴 이야기를 읽는다. "제목:·길이:·장소:·등장인물:" 줄은 있으면 쓰고 없어도 된다.
 * @param registry 배경·소품 이름을 실제 목록에서 읽는다
 * @param match (문장, 캐릭터) → 동작 검색 결과. 표에 없는 행동은 동작 이름으로 찾아본다
 */
export const HOME_CAST = Object.keys(REGISTERED); // 이 줄은 처음 읽을 때 한 번 돈다: 나중에 등록한 캐릭터는 들어오지 않는다
/** characters: 이 세계관에 있는 캐릭터 이름(주지 않으면 GlobloAni 9종) */
export function parseStory(text, { registry, match = () => null, id, characters = HOME_CAST } = {}) {
  const own = registry.words ?? {}; // 세계관이 정한 소품·장소의 다른 이름
  const props = [...Object.entries(registry.props).map(([k, p]) => [p.name, k]), ...words({ ...PROP_WORDS, ...own.props }).filter(([, k]) => registry.props[k])].sort((a, b) => b[0].length - a[0].length), people = words(CHARACTERS(characters)), places = [...Object.entries(registry.backgrounds).map(([k, b]) => [b.name, k]), ...words({ ...PLACES, ...own.places }).filter(([, k]) => registry.backgrounds[k])].sort((a, b) => b[0].length - a[0].length);
  const read = (s) => names(s, [['place', places], ['character', people], ['prop', props]]);
  const meta = {}, body = [], unread = [], missing = [], world = {};
  let background = null;
  const declared = [], labelled = []; // labelled: 이름표로 적은 캐릭터 상태
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const line = raw.replace(/^[\s\-*•■#\d.)]+(?=\S)/, '').trim();
    if (!line) continue;
    const label = /^(제목|길이|시간|장소|배경|등장인물|등장 인물|(?:캐릭터|등장인물) ?상태|상태|캐릭터|소품|날씨|계절|시간대|분위기|장르|스토리|줄거리|내용|이야기|기획안)\s*[:：]\s*(.*)$/.exec(line);
    if (!label) { body.push(line); continue; }
    const [, name, value] = label;
    if (name === '제목') meta.title = value;
    else if (/길이|^시간$/.test(name) && seconds(value)) meta.seconds = seconds(value);
    else if (/장소|배경/.test(name)) { background = read(value).find((n) => n.kind === 'place')?.id ?? background; if (!background && value) missing.push({ kind: 'background', word: value }); }
    else if (/상태$/.test(name)) { // 이름표로 적은 처음 상태: "아빠 지침, 아들 배고픔". 이름 없이 이어 적은 것은 앞의 캐릭터 것이다
      let who = null;
      for (const w of value.replace(/\.$/, '').split(/[,·、/]/).map((x) => x.trim()).filter(Boolean)) {
        const names = read(w).filter((x) => x.kind === 'character').map((x) => x.id), set = conditionsOf(w); if (names.length) who = [...new Set(names)];
        if (who && set.length) labelled.push({ who, set, off: [], why: w }); else unread.push(`${name}: ${w}`);
      }
    }
    else if (/등장|캐릭터/.test(name)) { for (const w of value.replace(/\.$/, '').split(/[,·、/]|\s및\s/)) { if (!w.trim()) continue; const n = read(w.trim()).find((x) => x.kind === 'character'); if (n) declared.push(n.id); else missing.push({ kind: 'character', word: w.trim() }); } }
    else if (name === '소품') { for (const w of value.replace(/\.$/, '').split(/[,·、/]/)) if (w.trim() && !read(w.trim()).some((x) => x.kind === 'prop')) missing.push({ kind: 'prop', word: w.trim() }); }
    else if (/분위기|장르/.test(name)) { const g = genreFromLabel(value); if (g) meta.genre = g; }
    else if (value && !/^(날씨|계절|시간대)$/.test(name)) body.push(value); // 날씨·계절은 아래에서 전체 글로 읽는다
  }
  const story = body.join('\n');
  const added = characters.filter((k) => !HOME_CAST.includes(k)).flatMap((k) => wordsOf(k)), plain = added.sort((a, b) => b.length - a.length).reduce((s, w) => s.replaceAll(w, '○'), String(text)); // 새 캐릭터의 이름(예: 밤이)을 시간·날씨로 읽지 않는다
  for (const [key, table] of Object.entries(WORLD_WORDS)) for (const [value, re] of Object.entries(table)) if (!world[key] && re.test(plain)) world[key] = value;
  background ??= read(story).find((n) => n.kind === 'place')?.id ?? null;

  // "갈색 구비"처럼 없는 색의 캐릭터를 있는 캐릭터로 바꿔 읽지 않는다
  for (const m of story.matchAll(/(갈색|노란|노랑|빨간|빨강|파란|파랑|초록|분홍|회색|보라)색? ?(구비|토끼|뉴비|로봇)/g)) if (!missing.some((x) => x.word === m[0]) && !people.some(([w]) => w === m[0])) missing.push({ kind: 'character', word: m[0] });
  const beats = [], cast = [...new Set([...declared, ...labelled.flatMap((x) => x.who)])], used = [], states = [...labelled]; // states: [{who, set, off, beat(몇 번째 행동에서, 없으면 처음부터), why}]
  const meet = (c) => { if (!cast.includes(c)) cast.push(c); };
  let subject = [], lastProp = null, lastTarget = null;
  for (const sentence of story.split(/(?<=[.!?。…])\s+|\n+/).map((s) => s.trim().replace(/[.!?。…"'“”‘’]+/g, '')).filter(Boolean)) {
    const found = read(sentence), acts = verbs(sentence);
    let from = 0, kept = 0;
    const count = beats.length, moods = readConditions(sentence, found.filter((n) => n.kind === 'character'), subject.length ? subject : cast.slice(0, 1));
    for (const m of moods) m.who.forEach(meet);
    for (const [i, v] of acts.entries()) {
      const near = found.filter((n) => n.at >= from && n.at < v.at + 1 && n.kind !== 'place'), before = sentence.slice(from, v.at);
      from = v.end;
      // "A와 B는": 마지막 이름의 조사를 함께 쓴다
      const people2 = near.filter((n) => n.kind === 'character');
      for (let k = people2.length - 2; k >= 0; k--) if ((people2[k].role === 'with' || (!people2[k].role && /^[,·\s]*$/.test(sentence.slice(people2[k].end, people2[k + 1].at)))) && people2[k + 1].role) people2[k].role = people2[k + 1].role;
      let who = people2.filter((n) => n.role === 'who').map((n) => n.id);
      let target = people2.filter((n) => ['object', 'target', 'with', 'of', ''].includes(n.role)).map((n) => n.id).filter((c) => !who.includes(c)).at(-1) ?? null;
      const tail = sentence.slice(v.end), word = sentence.slice(v.at).split(/\s/).slice(0, 1)[0];
      // "넘어진 블랙을 본 뉴비가": 꾸미는 말이면 뒤의 이름이 주인공이고, 이미 나온 행동이면 되풀이하지 않는다
      const next = found.find((n) => n.kind === 'character' && n.at >= v.end);
      const modifies = next && /[은는던]$|[가-힣]$/.test(word) && !/[다고며서]$/.test(word) && (word.at(-1).normalize('NFD').at(-1) === 'ᆫ' || /[은는던]$/.test(word)) && /^\S*\s*$/.test(sentence.slice(v.end, next.at));
      if (modifies) {
        if (beats.some((b) => b.act === v.act && b.who.includes(next.id)) || !who.length) { kept++; if (!beats.some((b) => b.act === v.act && b.who.includes(next.id)) && v.act !== 'watch') beats.push({ act: v.act, who: [next.id], note: sentence }); continue; }
      }
      if (/모두|다 ?같이|다들/.test(before) && who.length < 2) who = [...cast];
      else if (/둘|함께|서로/.test(before) && who.length < 2) who = [...new Set([...who, ...(cast.length <= 2 ? cast : [...subject, lastTarget].filter(Boolean))])];
      if (!who.length) who = subject.length ? subject : cast.slice(0, 1);
      if (!who.length) continue;
      if (who.includes(target)) target = null;
      const thing = near.filter((n) => n.kind === 'prop').at(-1)?.id ?? null;
      who.forEach(meet); if (target) meet(target);
      const needs = ACTS[v.act].needs ?? [];
      if (needs.includes('target') && !target) {
        const others = [...used].reverse().filter((c) => !who.includes(c));
        target = (v.act === 'steal' && beats.findLast((b) => b.prop && b.prop === (thing ?? lastProp) && !who.includes(b.who[0]))?.who[0]) || (lastTarget && !who.includes(lastTarget) ? lastTarget : others[0]) || cast.find((c) => !who.includes(c)) || null;
      }
      const beat = { act: v.act, who: [...who], note: sentence };
      if (target) beat.target = target;
      if (thing || needs.includes('prop') || (v.act === 'play' && lastProp && !thing)) beat.prop = thing ?? lastProp;
      if (beat.prop === 'banana_peel' && v.act === 'eat' && registry.props.banana) beat.prop = 'banana'; // "바나나" 는 밟으면 껍질, 먹으면 바나나
      if (beat.prop == null) delete beat.prop;
      if (/^\S*?(?:으려|려고|려 |려다|려는|려던)/.test(tail) || /^\S*?지 (?:못|않)/.test(tail) || /(?:^|\s)못 $/.test(sentence.slice(0, v.at))) beat.try = true;
      if (/몰래|살금|슬금|살며시/.test(before)) beat.manner = 'sneak';
      if (/급히|재빨리|잽싸게|황급히|서둘러|냉큼|허겁지겁/.test(before)) beat.manner = 'fast';
      // "엉엉 울고", "폴짝 뛴다", "깔깔 웃는다"처럼 한 행동을 두 낱말로 적은 것은 하나로 읽는다
      const last = beats.at(-1), same = last && String(last.who) === String(who);
      if (same && (last.act === v.act || (last.act === 'jump' && v.act === 'run'))) Object.assign(last, { ...beat, act: last.act, ...(last.prop ? { prop: last.prop } : {}) }); else beats.push(beat);
      kept++;
      subject = who; lastTarget = target ?? lastTarget; lastProp = beat.prop ?? lastProp;
      for (const c of [...who, target]) if (c) { used.splice(used.indexOf(c) >= 0 ? used.indexOf(c) : used.length, 1); used.push(c); }
    }
    // 이름표에 없는 목적어: 없는 소품일 수 있으니 알린다
    for (const m of sentence.matchAll(/(?<![가-힣A-Za-z])([가-힣A-Za-z]{1,8})(을|를)(?=\s)/g)) if (!found.some((n) => m.index >= n.at - 1 && m.index < n.end) && !acts.some((v) => m.index < v.end && m.index + m[0].length > v.at) && !ABSTRACT.has(m[1])) missing.push({ kind: 'prop', word: m[1], sentence });
    for (const m of moods) { // 행동으로 생긴 상태(넘어져서, 맞아서)는 그 행동에서, 꾸미는 말은 그 문장의 첫 행동에서 나타난다
      const near = acts.findIndex((v) => v.at >= m.at - 1), fell = !m.set.some((n) => ['muddy', 'dirty', 'wet', 'injured_comic'].includes(n)) ? -1 : beats.slice(count).findIndex((b) => ['fall', 'slip', 'stumble', 'drop'].includes(b.act) && b.who.some((x) => m.who.includes(x)));
      const by = m.off.length || fell >= 0 ? count + Math.max(0, fell >= 0 && m.set.length ? fell : Math.min(Math.max(near, 0), beats.length - count - 1)) : count;
      states.push({ who: m.who, ...(m.set.length ? { set: m.set } : { set: [], off: m.off }), beat: by, why: m.why, ...(fell >= 0 && m.set.length ? { fell: true } : {}) });
    }
    if (!kept) {
      const who = found.filter((n) => n.kind === 'character' && n.role !== 'object').map((n) => n.id), actor = who.length ? who : subject.length ? subject : cast.slice(0, 1);
      const hit = actor.length && match(sentence, actor[0]);
      if (moods.length) { /* 상태만 말하는 문장("뉴비는 며칠째 굶었다"): 다음 행동부터 그 모습이다 */ }
      else if (hit) { actor.forEach(meet); beats.push({ act: 'motion', motion: hit, who: actor, note: sentence }); subject = actor; const at = missing.findIndex((m) => m.sentence === sentence); if (at >= 0) missing.splice(at, 1); }
      else if (!(found.length && found.every((n) => n.kind === 'place'))) {
        unread.push(sentence);
        for (const k of HOME_CAST.filter((x) => !characters.includes(x))) { const w = wordsOf(k).find((x) => sentence.includes(x) && !added.some((y) => y.includes(x))); if (w) missing.push({ kind: 'character', word: w, sentence }); } // 다른 세계관의 캐릭터는 섞지 않고 알려 준다
      }
    }
  }
  for (const m of states) { const mine = beats.findIndex((b) => b.who.includes(m.who[0]) || b.target === m.who[0]); if (m.set.length && !m.fell && m.beat <= Math.max(0, mine)) delete m.beat; delete m.fell; } // 처음 나올 때부터 그 상태면 첫 화면부터 보인다
  const assets = [...new Set(beats.map((b) => b.prop).filter(Boolean))];
  return {
    schema: STORY_SCHEMA, meta: { id: id ?? slug(meta.title, 'story'), title: meta.title ?? body[0]?.slice(0, 30) ?? '이야기', seconds: meta.seconds ?? [15, 25], ...(meta.genre ? { genre: meta.genre } : {}) },
    background, world, cast: cast.filter((c) => beats.some((b) => b.who.includes(c) || b.target === c) || declared.includes(c)), props: assets, beats, ...(states.length ? { states } : {}),
    ...(unread.length ? { unread } : {}), ...(missing.length ? { missing } : {}),
  };
}
const ABSTRACT = new Set(['비', '땀', '침', '일', '물', '물기', '옷', '바닥', '먼지', '흙', '고개', '눈', '손', '발', '몸', '마음', '기분', '균형', '중심', '소리', '표정', '춤', '잠', '화', '겁', '용기', '모습', '힘', '길', '뒤', '앞', '옆', '이것', '그것', '무엇', '장난', '인사', '사과', '웃음', '눈물', '어깨', '팔', '다리', '얼굴', '놀이', '장난감놀이', '서로', '상대', '친구']);

/** 기존 AI 연출 감독에게 주는 지시문. 이 표만 채우게 하므로 짧고, 자리·동작·카메라·시간은 서버가 실제 자산으로 정한다 */
export function storyGuide({ registry, characters }) {
  return [
    '기획안을 읽고 무언 코미디의 이야기 구조를 JSON 하나로 작성한다. 자리·동작·카메라·시간은 서버가 정하므로 쓰지 않는다. 목록에 없는 캐릭터·배경·소품·행동은 만들지 않는다. 목록으로 표현할 수 없으면 {"unsupported":["이유"]} 만 돌려준다.',
    `형식: {"schema":"${STORY_SCHEMA}","meta":{"id":"영문_id","title":"제목","seconds":[15,25]},"background":"배경","world":{"time":"morning|day|sunset|night","weather":"clear|cloudy|rain|snow|fog","season":"spring|summer|autumn|winter"},"cast":["캐릭터"],"props":["소품"],"beats":[{"act":"행동","who":["캐릭터"],"target":"상대","prop":"소품","try":true,"manner":"sneak|fast","motion":"찾을 동작 설명","note":"한 줄 설명"}]}`,
    '- beats 는 일어나는 순서대로 4~7개. beat 하나가 CUT 하나다. 첫 beat 는 1~2초 안에 상황이 보이는 행동, 뒤쪽에 반전, 마지막은 감정(celebrate·laugh·cry·sad·angry·surprise)으로 끝낸다. 대사는 없다.',
    `- 하려다 못 한 행동은 "try":true. target·prop 은 필요한 행동에만 쓴다. 이야기에 젖음·지침·배고픔 같은 상태가 분명히 적혀 있을 때만 "states":[{"who":["캐릭터"],"set":["상태"],"off":["없어지는 상태"],"beat":바뀌는 beats 순번(0부터, 처음부터 그 모습이면 생략)}] 를 쓴다(${Object.entries(CONDITIONS).map(([k, n]) => `${k} ${n}`).join(', ')}). world 는 이야기에 나올 때만 쓴다.`,
    '- 장면 목록이 이미 정해져 있으면 "cuts":"exact" 를 넣고 beats 를 그 장면과 같은 순서·개수로 쓴다.',
    '- 표에 없는 몸짓은 act:"motion" 과 motion 에 한국어 설명(예: "바이올린 켜기")을 쓴다. 서버가 가진 동작에서 찾고, 없으면 오류로 알려 준다.',
    `- 행동 act: ${Object.entries(ACTS).map(([k, a]) => `${k}(${a.name}${a.needs ? `; ${a.needs.join('·')} 필요` : ''})`).join(', ')}, motion(동작 검색)`,
    `- 캐릭터: ${characters.map((c) => `${c.id}(${wordsOf(c.id)?.find((w) => /[가-힣]/.test(w)) ?? c.id}${c.human ? '' : ', 네발 동물이라 손이 없음'})`).join(', ')}`,
    `- 배경: ${Object.entries(registry.backgrounds).map(([k, b]) => `${k}(${b.name})`).join(', ')}`,
    `- 소품: ${Object.entries(registry.props).filter(([, p]) => p.movable || p.id === 'puddle').map(([k, p]) => `${k}(${p.name})`).join(', ')}`,
  ].join('\n');
}
