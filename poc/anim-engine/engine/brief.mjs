// 한국어 기획 문장 → 연출 JSON. 규칙 기반이며 AI 가 아니다: 정해진 낱말만 이해하고, 모르는 문장은 오류로 돌려준다.
// (자유로운 문장 이해는 후속 작업에서 AI 가 같은 연출 JSON 을 만들면 된다.)
import { DIRECTOR_SCHEMA } from './director.mjs';

const WHO = [['두 캐릭터', ['noob', 'gubby']], ['둘이', ['noob', 'gubby']], ['뉴비', ['noob']], ['구비', ['gubby']]];
const THINGS = [['간식', 'carrot'], ['당근', 'carrot'], ['공', 'ball'], ['컵', 'cup'], ['케이크', 'cake'], ['아이스크림', 'icecream'], ['선물', 'gift_box'], ['베개', 'pillow']];
const FEELINGS = [['행복|기뻐|즐거', 'happy'], ['놀라|놀람', 'surprise'], ['슬퍼|슬픔', 'sad'], ['화를|화남|화가', 'angry'], ['삐', 'sulky'], ['웃', 'smile']];
export const PHRASES = [
  '… 간식을 들고 … 에게 접근', '… 를 바라봄', '… 몸을 숙여 … 건넴', '… 받아먹음', '… 쓰다듬음', '… 안아줌', '… 밀침', '… 빼앗음', '… 공을 던짐',
  '공이 … 튕기고 굴러감 (던지기의 물리 설명)', '… 공을 쫓아감', '… 공을 물고 … 에게 돌아옴', '… 공을 받아 기뻐함', '… 떨어뜨림', '… 함께 걸어감/달려감', '… 따라감', '… 행복한 표정을 지음',
];

const who = (s) => WHO.filter(([w]) => s.includes(w)).map(([w, ids]) => ({ at: s.indexOf(w), w, ids })).sort((a, b) => a.at - b.at);
const thing = (s) => THINGS.find(([w]) => new RegExp(`${w}(을|를|이|가|은|는|\\s|$)`).test(s))?.[1];

export function parseBrief(text, { id = 'brief', title, background = 'house_yard', masterVersion = '1.3.0-rc1' } = {}) {
  const lines = text.split('\n').map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim()).filter((l) => l && !l.startsWith('#'));
  const errors = [], timeline = [], used = new Map(), held = new Map();
  let lastThing = null;
  const fail = (i, line, message) => errors.push({ code: 'UNPARSED', path: `line ${i + 1}`, message: `${message}: "${line}"`, fix: `지원하는 표현: ${PHRASES.join(' / ')}` });

  lines.forEach((line, i) => {
    const people = who(line);
    const item = thing(line) ?? null;
    if (item) { used.set(item, item); lastThing = item; }
    const subject = people[0]?.ids;
    // "○○에게/를" 로 가리킨 상대
    const named = people.slice(1).flatMap((p) => p.ids)[0];
    const other = named;
    const partner = named ?? (subject?.[0] === 'noob' ? 'gubby' : 'noob'); // 상대를 말하지 않으면 다른 한 명
    const push = (...steps) => timeline.push(...steps);
    const holds = () => item ?? lastThing;

    if (/^공이|^물건이/.test(line) && /(튕|구르|굴러|떨어)/.test(line)) return; // 던지기의 물리 설명: throw 가 이미 튕김·구름을 계산한다
    if (!subject) return fail(i, line, '누가 하는지(뉴비·구비·두 캐릭터) 알 수 없습니다');
    const a = subject[0];
    if (/던(짐|진|져|지)/.test(line)) {
      if (!holds()) return fail(i, line, '던질 물건을 알 수 없습니다');
      if (!held.has(holds())) held.set(holds(), a);
      return push({ actor: a, do: 'throw', prop: holds(), to: [0.55, 0.3] });
    }
    if (/쫓/.test(line)) return holds() ? push({ actor: a, do: 'chase', prop: holds() }) : fail(i, line, '무엇을 쫓는지 알 수 없습니다');
    if (/(돌아|가져)/.test(line)) return holds() ? push({ actor: a, do: 'give', target: partner, prop: holds() }) : fail(i, line, '무엇을 가져오는지 알 수 없습니다');
    if (/받아\s*먹|먹(음|는|어)/.test(line)) return holds() ? push({ actor: a, do: 'eat', prop: holds() }) : fail(i, line, '무엇을 먹는지 알 수 없습니다');
    if (/(건넴|건네|건넨|줌$|줘|주기)/.test(line)) {
      if (!holds()) return fail(i, line, '건넬 물건을 알 수 없습니다');
      if (!held.has(holds())) held.set(holds(), a);
      return push({ actor: a, do: 'give', target: partner, prop: holds() });
    }
    if (/받/.test(line)) return push({ actor: a, do: 'rejoice' }); // 받는 동작은 건네기에 포함되므로 반응만 더한다
    if (/(빼앗|뺏)/.test(line)) return holds() && other ? push({ actor: a, do: 'take', from: other, prop: holds() }) : fail(i, line, '누구의 무엇인지 알 수 없습니다');
    if (/떨어뜨/.test(line)) { if (!holds()) return fail(i, line, '떨어뜨릴 물건을 알 수 없습니다'); if (!held.has(holds())) held.set(holds(), a); return push({ actor: a, do: 'drop', prop: holds() }); }
    if (/(접근|다가)/.test(line)) {
      if (/(들고|물고|안고)/.test(line) && item && !held.has(item)) held.set(item, a);
      return other ? push({ actor: a, do: 'approach', target: other }) : fail(i, line, '누구에게 가는지 알 수 없습니다');
    }
    if (/(쓰다듬)/.test(line)) return push({ actor: a, do: 'pet', target: partner });
    if (/(안아|안음|안는|껴안)/.test(line)) return push({ actor: a, do: 'hug', target: partner });
    if (/(밀침|밀어|밀기|민다)/.test(line)) return push({ actor: a, do: 'push', target: partner });
    if (/(바라|쳐다)/.test(line)) return other || item ? push({ actor: a, do: 'look', ...(other ? { target: other } : { prop: item }) }) : fail(i, line, '무엇을 보는지 알 수 없습니다');
    if (/(따라)/.test(line)) return other ? push({ actor: a, do: 'follow', target: other }) : fail(i, line, '누구를 따라가는지 알 수 없습니다');
    if (/함께|같이/.test(line) && /(걷|걸어|달|뛰)/.test(line)) return push({ actor: 'noob', do: 'together', with: 'gubby', gait: /(달|뛰)/.test(line) ? 'run' : 'walk', to: [1.2, 0.5] });
    const feeling = FEELINGS.find(([re]) => new RegExp(re).test(line));
    if (feeling) {
      if (/(표정|웃)/.test(line)) return push(...subject.map((x, n) => ({ actor: x, do: 'expression', name: feeling[1], parallel: n > 0 })), ...subject.map((x, n) => (feeling[1] === 'happy' ? { actor: x, do: 'rejoice', parallel: n > 0 } : null)).filter(Boolean));
      return push(...subject.map((x, n) => ({ actor: x, do: feeling[1] === 'happy' ? 'rejoice' : 'expression', name: feeling[1], parallel: n > 0 })));
    }
    return fail(i, line, '지원하지 않는 표현입니다');
  });

  if (errors.length) return { ok: false, errors, spec: null };
  // 기본 배치: 뉴비 왼쪽, 구비 오른쪽(마당 가운데). 손에 든 물건은 처음부터 들고 시작한다
  const cast = new Set(timeline.flatMap((s) => [s.actor, s.target, s.with, s.from]).filter(Boolean));
  const throwing = timeline.some((s) => s.do === 'throw');
  const place = throwing ? { noob: { pos: [-1.5, 0.25], yaw: 60 }, gubby: { pos: [-0.55, 0.95], yaw: 20 } } : { noob: { pos: [-1.6, 0.35], yaw: 90 }, gubby: { pos: [0.75, 0.45], yaw: -25 } };
  const master = { noob: 'GA-CHAR-NOOB', gubby: 'GA-CHAR-GUBBY' };
  return {
    ok: true, errors: [],
    spec: {
      schema: DIRECTOR_SCHEMA,
      meta: { id, ...(title ? { title } : {}), fps: 24, width: 720, height: 1280 },
      background,
      actors: ['noob', 'gubby'].filter((x) => cast.has(x)).map((x) => ({ id: x, master: `${master[x]}@${masterVersion}`, start: place[x] })),
      props: [...used.keys()].map((asset) => ({ id: asset, asset, ...(held.has(asset) ? { heldBy: { actor: held.get(asset) } } : { pos: [0.2, 0, 0.6] }) })),
      timeline,
    },
  };
}
