// 이야기 분위기(장르) → 편집 박자·음악·결말. 자동 연출(autodirect.mjs)이 새 촬영 감독(world.film)을 쓸 때만 읽는다.
// 캐릭터 이름은 쓰지 않는다: 사람인지 네발인지, 서로 어떤 사이인지(persona.mjs)만 본다.
import { bondOf } from '../engine/persona.mjs';

/** 분위기마다의 박자. twist 반전 앞 멈춤, hold 행동 뒤 여운, idle 일이 끝난 뒤 남겨 두는 시간, hurry 걷는 빠르기 배율(초) */
export const GENRES = {
  comedy: { name: '코미디', twist: 0.3, hold: 0.1, idle: 0.28, hurry: 1.2, open: 'playful', close: 'happy' },
  touching: { name: '감동', twist: 0.35, hold: 0.45, idle: 0.6, hurry: 1, open: 'sad', close: 'happy', calm: true },
  action: { name: '액션', twist: 0.18, hold: 0, idle: 0.15, hurry: 1.25, open: 'tense', close: 'happy' },
  family: { name: '가족 일상', twist: 0.28, hold: 0.25, idle: 0.38, hurry: 1.12, open: 'playful', close: 'happy', calm: true },
  scary: { name: '공포·긴장', twist: 0.5, hold: 0.25, idle: 0.45, hurry: 1, open: 'tense', close: 'playful', calm: true },
};
const LABEL = [['touching', /감동|위로|따뜻|잔잔|슬픈|눈물/], ['scary', /공포|무서|으스스|긴장/], ['action', /액션|추격|스릴|경주/], ['family', /가족/], ['comedy', /코미디|유쾌|웃긴|개그|일상|재미/]];
export const genreFromLabel = (text) => LABEL.find(([, re]) => re.test(String(text ?? '')))?.[0] ?? null;

const CARE = new Set(['pet', 'comfort', 'hug', 'moved', 'worry', 'nuzzle', 'help', 'wipe']), LOW = new Set(['afraid', 'cry', 'sad', 'shiver', 'tired', 'hungry']), RUSH = new Set(['chase', 'flee', 'tug', 'steal', 'run', 'kick', 'push']), GAG = new Set(['tease', 'fall', 'scare', 'dance', 'laugh', 'topple', 'show', 'bashful', 'stumble', 'drop', 'ignore']);
/** 적힌 분위기가 있으면 그대로, 없으면 사건의 성격으로 정한다 */
export function genreOf(story, events) {
  if (GENRES[story.meta?.genre]) return story.meta.genre;
  const n = (set) => events.filter((e) => set.has(e.act)).length, cast = [...new Set(events.flatMap((e) => [...[e.who].flat(), e.target].filter(Boolean)))];
  if (story.world?.time === 'night' && events.some((e) => e.act === 'afraid') && n(CARE) < 2) return 'scary';
  if (n(CARE) >= 2 && n(LOW) >= 1 && n(CARE) + n(LOW) > n(GAG)) return 'touching';
  if (cast.length > 1 && cast.every((a) => cast.some((b) => a !== b && bondOf(a, b) === 'family'))) return 'family';
  if (n(RUSH) >= 2 && n(RUSH) >= n(GAG)) return 'action';
  return 'comedy';
}

const JUMPY = /overjoyed|bounce|jump|hop|wild|jack/;
/** 잔잔한 분위기에서는 뛰어오르는 기쁨 대신 웃음·박수를 고른다 */
export const calmly = (list) => { const soft = list.filter((id) => !JUMPY.test(id)); return soft.length ? soft : ['m_giggle', 'm_clap_slow']; };

/**
 * 결말: 이야기의 마지막 사건을 보고 어울리는 마무리를 고른다. 점프나 춤을 기본으로 붙이지 않는다.
 * @returns {{kind, who, steps, note, bgm, sfx}}
 */
export function finale({ genre, last, cast, info, down, act, together, face, len, victim = null, prize = null }) {
  const [a] = last.who, b = last.target && cast.includes(last.target) ? last.target : cast.find((x) => x !== a) ?? null, up = (x) => x && !down.has(x), warm = genre === 'touching' || genre === 'family' || CARE.has(last.act);
  const watch = (x, on) => together({ actor: x, do: 'look', target: on, duration: 1.8 }), done = (kind, who, steps, note, mood = 'happy', sound = null) => ({ kind, who, steps, note, bgm: { cue: 'change', mood }, ...(sound ? { sfx: [sound] } : {}) });
  if (prize) return done('win', [a], [act(a, 'proud', 2), face(a, 'happy', 0.1)], '이긴 물건을 자랑하며', 'happy', { name: 'ding', offset: 0.2 });
  if (['fall', 'drop', 'stumble'].includes(last.act)) { // 실패: 남은 이의 반응이 결말이 된다
    const seen = cast.filter((x) => x !== a && up(x)).slice(0, 2);
    if (seen.length && warm) return done('care', [seen[0], a], [{ actor: seen[0], do: 'approach', target: a, distance: 1.15, gait: 'run' }, act(seen[0], 'comfort', 1.6), face(a, 'flustered', 0.4)], '걱정하며 다가가', 'happy');
    if (seen.length) return done('gag', [...seen, a], [act(seen[0], 'laugh', 1.9), ...seen.slice(1).map((x) => together(act(x, 'laugh', 1.9), 0.15)), face(a, 'flustered', 0.3)], '지켜보던 이의 웃음', 'playful', { name: 'giggle', offset: 0.2 });
    return done('fail', [a], [act(a, 'sad', 1.8)], '실망한 표정', 'sad', { name: 'sad_trombone', offset: 0.2 });
  }
  if (warm && b && up(a) && up(b)) { // 감동·가족: 안아 주기 → 눈맞춤과 미소. 방금 한 몸짓은 되풀이하지 않는다
    const person = info[a].human ? a : info[b].human ? b : null, other = person === a ? b : a, touched = ['hug', 'pet', 'nuzzle'].includes(last.act);
    if (person && !info[other].human) return last.act === 'hug' ? done('gaze', [person, other], [{ actor: person, do: 'pet', target: other, duration: len(1.8) }, face(person, 'smile', 0.2), face(other, 'happy', 0.6)], '눈을 맞추며 쓰다듬기') : done('hug', [person, other], [{ actor: person, do: 'hug', target: other, duration: len(2.2) }, face(person, 'smile', 0.2), face(other, 'happy', 0.7)], '꼭 안아 주기', 'happy', { name: 'ding', offset: 0.8 });
    if (person && bondOf(a, b) === 'family' && !touched) return done('hug', [a, b], [{ actor: a, do: 'hug', target: b, duration: len(2) }, face(a, 'smile', 0.2), face(b, 'happy', 0.6)], '화해의 포옹', 'happy', { name: 'ding', offset: 0.8 });
    return done('gaze', [a, b], [{ actor: a, do: 'look', target: b, duration: 2 }, watch(b, a), face(a, 'smile', 0.2), face(b, 'smile', 0.5), ...(info[a].human ? [together({ actor: a, do: 'action', action: 'moved', duration: len(1.8) }, 0.4)] : [])], '눈을 맞추며 웃기');
  }
  const loser = victim ?? (last.target && last.target !== a ? last.target : null);
  if (loser && up(loser) && genre !== 'action') return done('blank', [loser, a], [{ actor: loser, do: 'action', action: info[loser].human ? 'facepalm' : 'snub', duration: len(1.7), expression: 'flustered' }, together(act(a, 'laugh', 1.7), 0.25)], '어이없는 표정', 'playful', { name: 'giggle', offset: 0.5 }); // 코미디: 황당한 쪽을 앞에 세운다
  return done('win', [a], [act(a, 'proud', 1.9), face(a, 'happy', 0.2)], '뿌듯한 마무리', 'happy', { name: 'ding', offset: 0.2 });
}
