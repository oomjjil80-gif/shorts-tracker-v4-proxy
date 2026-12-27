// 연기 연출(world.acting: "full"): 행동에 맞는 표정·시선·반응을 채우고, 가리키기·악수·애교·물어오기를 더한다. 계획에 적힌 표정과 시선은 그대로 두고 빈 곳만 채운다.
import { faceOf, TONES } from './emotion.mjs';
import { isMotion } from './mocap.mjs';
import { clapBeats, TALKS } from './acting.mjs';
import { moodOf, PERSONA, respond, tint } from './persona.mjs';
import { isRobot } from './characters.mjs';

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const len = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const STRONG = new Set(['surprise', 'scared', 'angry', 'cry']);
/** 앉은 채로 상체만 쓸 수 있는 등록 동작 */
export const SEATED_MOTION = /^m_(talk_|laugh|giggle|clap|cheer_up|nod|sob|wail|sad|upset|yawn|cough|scratch_head|argue|quarrel|wave|think|headphones|phone|shrug|listen|gasp|facepalm|comb|coffee|soup|depressed|mope)/;

/** 연출 엔진(director)의 동사 레시피에 더할 것들 */
export function actingVerbs(ctx) {
  const { clip, express, gaze, mark, shot, meet, within, face, faceTo, move, reachClip, crouchFor, r3, sideAz, reachHand, actorOf, propOf, at2, Invalid, base, actors, raise } = ctx;
  return {
    point(s, a, t) {
      const b = s.target ? actorOf(s.target, 'target') : null, p = !b && s.prop ? propOf(s.prop) : null, dur = s.duration ?? 1.6;
      if (!b && !p) throw new Invalid('BAD_PARAM', 'target', 'point 에는 target 이나 prop 이 필요합니다', '"target": "noob"');
      const pos = b ? b.pos : p.holder ? actors.get(p.holder.actor).pos : at2(p);
      if (!a.seat) { faceTo(a, pos, t, 32); t += 0.3; }
      const hand = ctx.freeHand(a, reachHand(a, { pos })), far = len(a.pos, pos);
      clip(a, 'point', t, t + dur, { hand, contact: clamp(0.34 / dur, 0.12, 0.4), hold: true, target: b ? { actor: b.id, at: b.human ? 'body' : 'head', offset: [0, b.human ? 0.2 * b.size : 0, 0] } : { prop: p.id }, ...(a.seat ? { over: true } : {}) });
      gaze(a, b ? { actor: b.id } : { prop: p.id }, t - 0.2, t + dur, 0.45);
      if (b) gaze(b, { actor: a.id }, t + 0.2, t + dur + 0.4, 0.35);
      shot(t - 0.2, far < 4 ? 'two_shot' : 'follow', [a.id, ...(b ? [b.id] : [])], { azimuth: sideAz(a.pos, pos), fill: 0.88 });
      mark('point', t + 0.32, { actor: a.id, ...(b ? { to: b.id } : { prop: p.id }) });
      return t + dur + 0.15;
    },
    handshake(s, a, t) {
      const b = actorOf(s.target, 'target'), dur = s.duration ?? 2.2;
      if (!b.hands) throw new Invalid('NO_HANDS', 'target', `${b.id} 는 손이 없어 악수할 수 없습니다`, 'pet 을 사용');
      const away = (o, w) => Math.cos((o + 38) / 57.29578) < Math.cos(o / 57.29578) - 1e-6 && Math.cos((o + 38) / 57.29578) < 0.1 ? w : 38; // 오른손을 내밀려고 돌면 등을 보이게 되는 쪽은 조금만 튼다
      t = meet(a, b, 0.96 + 0.36 * Math.min(a.size, b.size) + 0.3 * Math.abs(a.size - b.size), t, { hand: 'R', turn: 0 });
      for (const [who, o] of [[a, b], [b, a]]) { const yaw = Math.atan2(o.pos[0] - who.pos[0], o.pos[1] - who.pos[1]) * (180 / Math.PI); face(who, yaw + away(yaw, -5), t); }
      t += 0.2;
      const low = Math.min(a.size, b.size), dx = b.pos[0] - a.pos[0], dz = b.pos[1] - a.pos[1], d = Math.hypot(dx, dz) || 1, k = a.size / (a.size + b.size), y = 1.1 * low + 0.45 * Math.abs(a.size - b.size);
      for (const [who, way] of [[a, 1], [b, -1]]) { // 두 오른손의 손바닥이 같은 자리에서 마주 닿는다
        const f = [r3((way * dx) / d), 0.12, r3((way * dz) / d)];
        reachClip(who, t, dur, { point: [r3(a.pos[0] + dx * k), r3(y), r3(a.pos[1] + dz * k)], shake: 0.05, palm: { finger: f, normal: [f[2], 0, r3(-f[0])], grip: 0.22 } }, { hand: 'R', contact: 0.3, hold: true, maxBend: who.size > low + 0.1 ? 30 : 14 });
        if (who.size > low) crouchFor(who, 1.25 - (who.size - low) * 0.5, t, dur + 0.2);
      }
      gaze(a, { actor: b.id }, t - 0.2, t + dur, 0.4); gaze(b, { actor: a.id }, t - 0.2, t + dur, 0.4);
      express(a, 'smile', t); express(b, 'smile', t + 0.25);
      shot(t - 0.2, 'two_shot', [a.id, b.id], { azimuth: sideAz(a.pos, b.pos), fill: 0.9 });
      mark('handshake', t + dur * 0.3, { from: a.id, to: b.id, until: r3(t + dur) });
      return t + dur + 0.25;
    },
    // 넘어진 상대의 손을 잡고 일으킨다: 손을 내밀고 → 맞잡고 → 함께 끌어올리고 → 다 선 뒤에 놓는다
    helpup(s, a, t) {
      const b = actorOf(s.target, 'target');
      if (!b.hands) throw new Invalid('NO_HANDS', 'target', `${b.id} 는 손이 없어 손을 잡고 일으킬 수 없습니다`, 'comfort 나 nuzzle 을 사용');
      const tc = t + 0.35, up = raise(b, tc), low = Math.min(a.size, b.size), n = 11, times = Array.from({ length: n }, (_, i) => tc + ((up - tc) * i) / (n - 1));
      const seen = ctx.probes(times).map((fr) => { const w = fr.actors[b.id].world, at = (j) => { const k = Object.keys(w).find((x) => x.endsWith(`_j_${j}`)), e = w[k].elements; return [e[12], e[13], e[14]]; }; return { L: at('shoulder_L'), R: at('shoulder_R'), head: at('head'), torso: at('torso'), hands: [at('wrist_L'), at('wrist_R')] }; });
      const gap = 0.8 + 0.4 * low, others = [...actors.values()].filter((o) => o !== a && o !== b), arm = 0.52;
      /** 돕는 이가 q 에 설 때: 맞잡을 손의 자리, 두 팔을 뻗어 닿는 가장 긴 구간과 그쪽 손 */
      const plan = (q) => {
        const f = ctx.unit(ctx.sub(b.pos, q)), clear = Math.min(...seen.flatMap((s) => [s.head, s.torso]).map((p) => Math.hypot(p[0] - q[0], p[2] - q[1]))), hand = Math.min(...seen.flatMap((s) => s.hands).map((p) => Math.hypot(p[0] - q[0], p[2] - q[1])));
        const pull = clamp(Math.min(...seen.slice(-5).map((s) => Math.hypot(s.head[0] - q[0], s.head[2] - q[1]))) - 0.85 - 0.25 * low, 0, 0.2);
        const mid = (i, h) => { const s = seen[i][h], g = pull * clamp((i - n + 5) / 4, 0, 1) + 0.15, c = [q[0] + f[0] * g, 1.2 * a.size, q[1] + f[1] * g], v = [0, 1, 2].map((k) => c[k] - s[k]), l = Math.hypot(...v) || 1, go = Math.min(Math.max(0.5 * l, l - 1.05 * a.size), arm * b.size); return { l, p: [s[0] + (v[0] * go) / l, Math.max(0.42 * low, Math.min(s[1], c[1]) - 0.3 * low + 1.1 * Math.max(0, a.size - b.size)), s[2] + (v[2] * go) / l] }; };
        let best = null; for (const h of hands) for (let i = 2, from = -1; i <= n; i++) { const ok = i < n && mid(i, h).l <= 0.44 * (a.size + b.size) + 0.05 - 0.4 * Math.max(0, a.size - b.size); if (ok && from < 0) from = i; if (!ok && from >= 0) { if (!best || i - 1 - from > best.last - best.first) best = { h, first: from, last: i - 1 }; from = -1; } }
        return { q, f, pull, mid, clear, hand, span: best ?? { h: hands[0], first: n - 3, last: n - 1 }, long: best ? best.last - best.first : 0 };
      };
      const free = ['L', 'R'].filter((h) => ctx.freeHand(b, h) === h), hands = free.length ? free : ['L', 'R'];
      // 일어서며 몸이 쓸고 지나가지 않는 자리 가운데, 손을 오래 잡을 수 있고 카메라를 가리지 않는 가까운 곳
      const { q: spot, f, pull, mid, span: { h: theirs, first, last } } = Array.from({ length: 72 }, (_, i) => { const r = (i * Math.PI) / 12, far = gap + [0, 0.14, -0.14][Math.floor(i / 24)], want = [b.pos[0] + Math.sin(r) * far, b.pos[1] + Math.cos(r) * far], p = plan(ctx.clampArea(want, a)), away = Math.min(9, ...others.map((o) => len(o.pos, p.q)));
        return { ...p, cost: 6 * Math.max(0, 0.78 + 0.27 * low - p.clear) + 12 * Math.max(0, 0.32 + 0.26 * a.size - p.hand) + 5 * len(want, p.q) + 0.35 * len(p.q, a.pos) + 0.8 * Math.max(0, Math.cos(r) - 0.3) + 0.3 * Math.abs(Math.cos(r)) + 2 * Math.max(0, 0.75 - away) - 0.3 * Math.min(6, p.long) }; }).sort((x, y) => x.cost - y.cost)[0];
      const side = Math.atan2(b.pos[0] - spot[0], b.pos[1] - spot[1]) * (180 / Math.PI), step = len(spot, a.pos);
      t = tc - 0.1; if (step > 0.05) clip(a, null, t, t + 0.7, { to: spot.map(r3), ease: 'smooth' }); // 누운 몸을 밟지 않게 일어나기 시작할 때 다가선다
      a.pos = spot; face(a, side, t + 0.3); t += 0.3;
      const mine = ctx.freeHand(a, reachHand(a, b)), from = times[first], end = Math.max(from + 0.5, times[last] + (last === n - 1 ? 0.3 : 0));
      const path = times.slice(first, last + 1).map((q, i) => [q, ...mid(first + i, theirs).p].map(r3)), target = (sign) => ({ path, palm: { finger: [r3(sign * f[0]), -0.1 * sign, r3(sign * f[1])], normal: [0, sign, 0], grip: 0.3 } });
      reachClip(a, t, end - t, target(1), { hand: mine, contact: r3(0.42 / (end - t)), hold: true, maxBend: 38 });
      const mean = path.reduce((q, k) => q + k[2], 0) / path.length; crouchFor(a, mean / a.size + 0.08, t, end - 0.2 - t); // 상대가 낮은 동안 무릎을 굽혀 기다린다
      const into = ctx.add(spot, f, pull); clip(a, null, times[Math.max(first, n - 5)], up - 0.1, { to: into.map(r3), ease: 'smooth' }); a.pos = into; // 끌어올리며 한 발 다가선다
      const at = from - 0.4; reachClip(b, at, end - at, target(-1), { hand: theirs, contact: r3(0.3 / (end - at)), hold: true, maxBend: 24, over: true });
      gaze(a, { actor: b.id }, t - 0.2, end, 0.4); gaze(b, { actor: a.id }, from, end + 0.2, 0.4);
      express(a, 'smile', t + 0.1);
      shot(t - 0.2, 'two_shot', [a.id, b.id], { azimuth: sideAz(a.pos, b.pos), fill: 0.9 });
      // 두 손이 실제로 맞닿는 순간(손목 사이가 가장 가까워지는 때)에 소리와 카메라를 맞춘다
      const grid = Array.from({ length: 16 }, (_, i) => from - 0.1 + i / 15), wrists = ctx.probes(grid).map((fr) => { const at = (id, h) => Object.entries(fr.actors[id].world).find(([k]) => k.endsWith(`_j_wrist_${h}`))[1].elements, p = at(a.id, mine), q = at(b.id, theirs); return Math.hypot(p[12] - q[12], p[13] - q[13], p[14] - q[14]); });
      const least = Math.min(...wrists), met = grid[wrists.findIndex((x) => x <= least + 0.05)];
      mark('helpup', met, { from: a.id, to: b.id, until: r3(end) });
      return Math.max(end, up) + 0.1;
    },
    nuzzle(s, a, t) {
      const b = actorOf(s.target, 'target'), dur = s.duration ?? 2;
      if (a.human) throw new Invalid('NOT_FOR_CHARACTER', 'do', '애교(볼 비비기)는 네발 캐릭터 전용입니다', 'hug 또는 pet');
      t = meet(a, b, within(a, b, b.human ? 0.68 : 0.86), t, { gait: 'run', turnTarget: false });
      clip(a, 'nuzzle', t, t + dur);
      express(a, 'happy', t + 0.1); express(b, b.human ? 'smile' : 'happy', t + 0.5);
      gaze(a, { actor: b.id }, t, t + dur, 0.3); gaze(b, { actor: a.id }, t - 0.2, t + dur + 0.3, 0.5);
      shot(t - 0.3, 'two_shot', [a.id, b.id], { azimuth: sideAz(a.pos, b.pos), fill: 0.9, elevation: 11 });
      mark('nuzzle', t + 0.35, { from: a.id, to: b.id, until: r3(t + dur) });
      return t + dur + 0.2;
    },
    // 공 차기: 디딤발을 공 옆에 두고, 발이 닿는 순간 공이 튀어 나간다
    kick(s, a, t) {
      const p = propOf(s.prop); if (p.holder) throw new Invalid('PROP_HELD', 'prop', `${p.id} 는 ${p.holder.actor} 가 갖고 있습니다`, '바닥에 놓인 공');
      const { sub, add, unit, clampArea, probe, RADIUS, ROUND } = ctx, ball = at2(p), d = unit(s.to ? sub(s.to, ball) : sub(ball, a.pos)), right = [-d[1], d[0]], spot = add(add(ball, d, -0.6), right, -0.13), dur = 1.15, tc = 0.66 * dur;
      if (len(clampArea(spot), spot) > 0.05) throw new Invalid('OUT_OF_AREA', 'to', '공 뒤에 설 자리가 없습니다', '차는 방향을 바꿉니다');
      if (len(spot, a.pos) > 0.08) t = move(a, spot, t, len(spot, a.pos) > 1.6 ? 'run' : 'walk') - 0.2;
      face(a, Math.atan2(d[0], d[1]) * (180 / Math.PI), t); t += 0.25;
      clip(a, 'kick', t, t + dur); gaze(a, { prop: p.id }, t - 0.4, t + dur + 0.8, 0.3);
      const v = s.power ?? 3.2, fly = (k, friction) => ({ t0: r3(t + tc), t1: r3(t + tc + 2.8), physics: { v: [r3(d[0] * v * k), r3(1.7 * k), r3(d[1] * v * k)], radius: RADIUS[p.asset] ?? p.info.size[1] / 2, friction, ...(ROUND.has(p.asset) ? {} : { restitution: 0.3 }) } });
      let rest; for (const [k, fr] of [[1, 2.6], [0.8, 3], [0.6, 3.4], [0.45, 4]]) { if (rest) p.track.pop(); p.track.push(fly(k, fr)); rest = probe(t + tc + 2.8).props[p.id]; const c = rest.center ?? rest.p; if (len(clampArea([c[0], c[2]]), [c[0], c[2]]) < 0.05) break; }
      p.pos = rest.p.map(r3); p.center = rest.center ? [r3(rest.center[0]), r3(rest.center[2])] : null;
      express(a, 'playful', t + tc + 0.15);
      shot(t - 0.3, 'follow', [a.id, p.id], { fill: 0.84, azimuth: sideAz(a.pos, ball), elevation: 10 });
      mark('kick', t + tc, { actor: a.id, prop: p.id });
      return t + dur + 0.25;
    },
    // 물건 하나를 둘이 물고 당긴다: 한쪽이 끌려가면 다른 쪽이 버틴다. 끝에 한쪽이 홱 잡아채고 진 쪽은 뒤로 밀려난다
    tug(s, a, t) {
      const b = actorOf(s.target, 'target'), p = propOf(s.prop), { sub, add, unit, clampArea, hold, release } = ctx, dur = clamp(s.duration ?? 1.8, 1, 4);
      if (a.human || b.human) throw new Invalid('NOT_FOR_CHARACTER', 'do', '물고 당기기는 네발 캐릭터끼리 합니다', 'take');
      const has = p.holder?.actor === a.id ? a : p.holder?.actor === b.id ? b : null; if (!has) throw new Invalid('PROP_NOT_HELD', 'prop', `둘 가운데 하나가 ${p.id} 를 물고 있어야 합니다`, '먼저 chase');
      t = meet(a, b, 1.22, t, { gait: 'run' });
      const d = unit(sub(b.pos, a.pos)), beats = Math.max(3, Math.round(dur / 0.42)), at = [a.pos, b.pos];
      clip(a, 'tug', t, t + dur, { phase: 0 }); clip(b, 'tug', t, t + dur, { phase: 3.14 });
      for (let i = 0; i < beats; i++) { const k = i === beats - 1 ? 0 : (i % 2 ? 0.13 : -0.13) * (1 + 0.15 * i), t0 = t + (dur * i) / beats, t1 = t + (dur * (i + 0.85)) / beats; for (const [n, who] of [a, b].entries()) { who.pos = clampArea(add(at[n], d, k)); clip(who, null, t0, t1, { to: who.pos.map(r3), face: r3(Math.atan2(...(n ? [-d[0], -d[1]] : d)) * (180 / Math.PI)), ease: 'smooth' }); } }
      const end = t + dur, win = s.win === b.id ? b : a, lose = win === a ? b : a, away = win === a ? d : [-d[0], -d[1]];
      if (has !== win) { release(p, end); hold(p, win, 'mouth', end, 0.12); }
      const back = clampArea(add(lose.pos, away, 0.5)); clip(lose, 'recoil', end, end + 1); clip(lose, null, end, end + 0.4, { to: back.map(r3), face: r3(lose.yaw) }); lose.pos = back;
      express(a, 'angry', t); express(b, 'angry', t + 0.1); express(lose, 'surprise', end); express(win, 'happy', end + 0.25);
      gaze(a, { actor: b.id }, t, end + 0.4, 0.2); gaze(b, { actor: a.id }, t, end + 0.4, 0.2);
      shot(t - 0.3, 'two_shot', [a.id, b.id], { azimuth: sideAz(a.pos, b.pos), fill: 0.92, elevation: 10 });
      mark('tug', t + 0.1, { from: a.id, to: b.id, until: r3(end) }); mark('take', end, { from: lose.id, to: win.id, prop: p.id });
      return end + 0.9;
    },
    // 덤벼들었는데 상대가 옆으로 비켜선다: 덤빈 쪽은 멈추지 못하고 지나쳐 간다. 다음 사건(넘어짐)의 원인이 된다
    lunge(s, a, t) {
      const b = actorOf(s.target, 'target'), { sub, add, unit, clampArea } = ctx, d = unit(sub(b.pos, a.pos)), far = len(a.pos, b.pos), side = [-d[1], d[0]];
      const room = (k) => { const q = add(b.pos, side, k), c = clampArea(q); return -len(q, c) * 4 + Math.min(1.2, ...[...actors.values()].filter((o) => o !== a && o !== b).map((o) => len(o.pos, q))) - 0.3 * Math.max(0, q[1] - b.pos[1]); }, gap = 0.8 + 0.3 * (a.size + b.size), k = room(gap) >= room(-gap) ? gap : -gap, to = clampArea(add(b.pos, side, k));
      const past = clampArea(add(b.pos, d, 0.2));
      faceTo(b, a.pos, t, 20); gaze(b, { actor: a.id }, t, t + 2.8, 0.3); gaze(a, { actor: b.id }, t - 0.2, t + 1.4, 0.3); express(a, 'playful', t);
      shot(t - 0.3, 'follow', [a.id, b.id], { fill: 0.82, azimuth: sideAz(a.pos, b.pos), elevation: 9 });
      if (far < 2.6) { // 가까우면 뒷걸음질로 도움닫기 거리를 번다
        const back = clampArea(add(a.pos, d, -(2.6 - far))), way = Math.atan2(d[0], d[1]) * (180 / Math.PI);
        if (len(back, a.pos) > 0.25) { const pace = len(back, a.pos) / 1.9; clip(a, 'walk', t, t + pace, { to: back.map(r3), face: r3(way), ease: 'smooth' }); a.pos = back; a.yaw = way; t += pace + 0.1; }
      }
      if (a.human) { clip(a, 'crouch', t, t + 0.4, { depth: 0.35 }); t += 0.3; } else { clip(a, 'pounce', t, t + 0.65); t += 0.6; } // 몸을 낮춰 벼른다
      const end = move(a, past, t, 'run', undefined, b, { direct: true }) - (a.human ? 0.75 : 0.15), near = Math.max(t + 0.1, end - 0.42);
      clip(b, b.human ? 'dodge' : 'jump', near, near + 0.9, { side: k > 0 ? 'R' : 'L' }); clip(b, null, near, near + 0.42, { to: to.map(r3), face: r3(b.yaw), ease: 'smooth' }); b.pos = to;
      express(b, 'surprise', near); express(a, 'surprise', end - 0.1);
      mark('dodge', near, { actor: b.id, from: a.id });
      return end;
    },
    fetch(s, a, t) {
      const b = actorOf(s.target, 'target'), p = propOf(s.prop);
      if (a.human) throw new Invalid('NOT_FOR_CHARACTER', 'do', '물어오기는 네발 캐릭터 전용입니다', 'chase 와 give');
      if (p.holder?.actor !== a.id) t = base.chase({ prop: s.prop }, a, t);
      t = meet(a, b, b.human ? 1.05 : 1.1, t + 0.1, { gait: 'run' });
      gaze(b, { actor: a.id }, t - 1, t + 1.6, 0.4);
      t = base.drop({ prop: s.prop }, a, t + 0.15) - 1.0;
      clip(a, 'beg', t, t + 1.5); express(a, 'happy', t); express(b, 'happy', t + 0.2);
      mark('fetch', t, { from: a.id, to: b.id, prop: p.id });
      return t + 1.6;
    },
  };
}

/** 시간표가 끝난 뒤 한 번: 어긋난 표정 고치기 → 지켜보는 이의 반응 → 급정지 → 시선 → 박수 소리 자리. look(t) 는 그 시각의 자세를 준다 */
export function polish({ actors, events, duration, r3, look, hits = [] }) {
  const list = [...actors.values()], log = { faces: 0, fixed: 0, reactions: 0, gazes: 0 };
  const sort = (a) => a.expressions.sort((x, y) => x.t - y.t);
  const at = (a, t) => a.expressions.filter((e) => e.t <= t + 1e-6).at(-1) ?? null;
  const add = (a, name, t) => { a.expressions.push({ t: r3(t), name }); sort(a); };
  for (const a of list) {
    sort(a);
    // 1) 감정이 뚜렷한 동작에는 그 감정의 표정: 비어 있으면 넣고, 반대 감정이면 바꾼다. 계획이 동작과 함께 적은 표정(keep)은 그대로 둔다
    for (const c of a.clips.filter((k) => k.action && k.t1 - k.t0 > 0.5)) {
      const want = faceOf(c.action);
      if (!want || c.action === 'point' || c.action === 'putdown') continue;
      const inside = a.expressions.filter((e) => e.t >= c.t0 - 0.35 && e.t < c.t1 - 0.3), clash = (e) => want.tone && (TONES[e?.name] ?? 0) * want.tone < 0;
      if (inside.some((e) => e.keep)) continue;
      const own = tint(a.char, want.face, null, c.action);
      for (const e of inside) if (clash(e)) { e.name = own; log.fixed++; }
      const now = at(a, c.t0 + 0.05);
      if (!inside.some((e) => e.t <= c.t0 + 0.6) && (!now || now.name === 'default' || clash(now) || (now.name !== own && c.t0 - now.t > 1.2))) { add(a, own, c.t0 + 0.02); log.faces++; }
    }
    // 마시는 동안에는 앞에서 크게 벌린 입을 다문다
    for (const c of a.clips.filter((k) => k.action === 'sip')) if (['happy', 'angry', 'cry', 'surprise'].includes(at(a, c.t0 + 0.05)?.name)) { add(a, 'satisfied', c.t0 + 0.05); log.fixed++; }
  }
  // 물건을 주고받을 때 적힌 표정이 없으면, 성향과 사이에 맞는 얼굴을 넣는다(친하면 반기고, 맞수면 의심하거나 우쭐한다)
  for (const e of events.filter((x) => x.type === 'handover')) for (const [id, other, face, when] of [[e.from, e.to, 'smile', e.t - 0.7], [e.to, e.from, 'happy', e.t + 0.15]]) {
    const a = actors.get(id), now = a && at(a, when);
    if (!a || (TONES[now?.name] ?? 0) < 0 || a.expressions.some((x) => x.t > e.t - 1 && x.t < e.t + 1.2)) continue;
    add(a, (id === e.to && respond(a.char, 'gift', actors.get(other)?.char, { mood: moodOf(id, other, events, e.t, (x) => actors.get(x)?.char) })?.face) || tint(a.char, face, actors.get(other)?.char), when); log.faces++;
  }
  // 2) 지켜보던 이의 반응: 부딪히고 넘어지고 떨어뜨리는 순간, 하던 일이 없으면 조금씩 늦게 놀란다
  const idle = (a, t0, t1) => !a.clips.some((k) => (k.action || k.to) && k.t0 < t1 && k.t1 > t0 && !['sit', 'lounge'].includes(k.action));
  const placeAt = (a, t) => a.clips.reduce((q, k) => (k.to && k.t0 <= t ? k.to : q), a.start?.pos ?? [0, 0]);
  const shocks = events.filter((e) => ['bump', 'slip', 'drop', 'knock', 'push', 'take'].includes(e.type) && !(e.type === 'take' && e.fail) && !(e.type === 'bump' && !e.to));
  const charOf = (id) => actors.get(id)?.char, kindOf = { bump: 'harm', slip: 'harm', push: 'harm', take: 'loss', drop: 'mess', knock: 'mess' };
  const holding = (a, t) => events.reduce((n, e) => (e.t > t || !e.prop ? n : (e.type === 'handover' && e.to === a.id) || (['take', 'catch'].includes(e.type) && e.to === a.id && !e.fail) || (e.type === 'pickup' && e.actor === a.id) ? 1 : e.from === a.id || e.actor === a.id ? 0 : n), a.holds ? 1 : 0);
  const spread = new Set(['gasp', 'bounce', 'scratch']); // 팔을 벌리는 몸짓은 바로 옆에 누가 있으면 하지 않는다
  const crowded = (a, t) => list.some((o) => o !== a && Math.hypot(...placeAt(o, t + 0.6).map((v, k) => v - placeAt(a, t)[k])) < 1.25);
  const gesture = (a, act, t) => { // 하던 일이 없고 손이 비었을 때만 몸짓을 넣는다
    const dur = { gasp: 1.15, cower: 1.6, proud: 1.9, fret: 1.7, joy: 1.5 }[act] ?? 1.5;
    if (!act || t + 0.8 > duration || !idle(a, t - 0.1, t + dur + 0.15)) return false;
    if (a.human && (holding(a, t) || (spread.has(act) && crowded(a, t)))) return false; // 표정으로만 드러낸다
    const seated = a.clips.some((k) => ['sit', 'lounge'].includes(k.action) && k.t0 < t && k.t1 > t + 1);
    if (seated && ['bounce', 'gasp'].includes(act)) return false;
    a.clips.push({ action: act, t0: r3(t), t1: r3(Math.min(duration, t + dur)), ...(seated ? { over: true } : {}) });
    a.clips.sort((x, y) => x.t0 - y.t0); return true;
  };
  /** 정말 다치거나 슬퍼하는가: 당한 이가 곧 울거나 슬퍼하거나 겁먹은 얼굴이 된다(웃음거리가 아니다) */
  const pained = (id, t) => Boolean(actors.get(id)?.expressions.some((x) => ['cry', 'sad', 'scared'].includes(x.name) && x.t > t - 0.2 && x.t < t + 3));
  for (const e of shocks) {
    const own = new Set([e.actor, e.from, e.to]), near = list.filter((a) => !own.has(a.id) && !a.onto && PERSONA[a.char]);
    const hurt = e.to && e.type !== 'take' ? e.to : e.type === 'take' ? e.from : e.actor, by = e.type === 'take' ? e.to : e.type === 'push' ? e.from : e.type === 'bump' ? e.actor : null;
    // 당한 쪽: 놀란 다음 표정을 성격과 상대, 앞서 있었던 일에 맞춘다
    const self = actors.get(hurt);
    if (self && by && by !== hurt && PERSONA[self.char] && !self.onto) {
      const then = respond(self.char, e.type === 'take' ? 'robbed' : 'shoved', charOf(by), { mood: moodOf(hurt, by, events, e.t, charOf) }), late = self.expressions.find((x) => x.auto && x.t > e.t + 0.6 && x.t < e.t + 1.3);
      if (then) { if (late) late.name = then.face; if (late || !self.expressions.some((x) => x.t > e.t + 0.3 && x.t < e.t + 2.2)) { if (!late) add(self, then.face, e.t + 1); gesture(self, then.act, e.t + 1.24); } }
    }
    // 본 쪽: 알아차리는 빠르기가 다르고, 누가 벌인 일인지와 당한 이와의 사이에 따라 다르게 군다
    for (const [i, a] of near.entries()) {
      const t = e.t + PERSONA[a.char].reflex + 0.06 * i, now = at(a, t), victim = charOf(hurt);
      const then = respond(a.char, kindOf[e.type], victim, { hurt: kindOf[e.type] === 'harm' && pained(hurt, e.t), mood: moodOf(a.id, hurt, events, e.t, charOf) }); if (!then) continue;
      if (now && STRONG.has(now.name) && t - now.t < 1.5) continue;
      if (a.expressions.some((x) => x.t > e.t - 0.1 && x.t < t + 0.9)) continue;
      const glad = (TONES[then.face] ?? 0) > 0, turn = glad ? 0.5 : 0.75;
      add(a, 'surprise', t); log.reactions++;
      if (!a.expressions.some((x) => x.t > t + 0.05 && x.t < t + 1.6)) add(a, then.face, t + turn);
      gesture(a, then.act, ['gasp', 'cower', 'earsUp'].includes(then.act) ? t : t + turn - 0.1);
    }
    // 스스로 벌인 일을 본 쪽도 반응한다(밀거나 부딪힌 쪽)
    const doer = by && by !== hurt && ['push', 'bump'].includes(e.type) ? actors.get(by) : null;
    if (doer && PERSONA[doer.char] && !doer.onto) {
      const then = respond(doer.char, 'harm', charOf(hurt), { mine: true, hurt: pained(hurt, e.t), mood: moodOf(by, hurt, events, e.t, charOf) }), t = e.t + 0.9;
      if (then && !doer.expressions.some((x) => x.t > e.t + 0.3 && x.t < t + 1)) { add(doer, then.face, t); gesture(doer, then.act, t + 0.05); }
    }
  }
  // 위로와 도움을 받은 쪽: 안기거나 쓰다듬어 준 뒤 마음이 풀린다. 겁먹거나 슬펐으면 조금 더 머뭇거린다
  for (const e of events.filter((x) => ['pet', 'hug'].includes(x.type) && x.to)) {
    const a = actors.get(e.to), then = a && respond(a.char, 'kind', charOf(e.from)), low = (TONES[at(a ?? { expressions: [] }, e.t)?.name] ?? 0) < 0, t = (e.until ?? e.t + 1.6) - (low ? 0.2 : 0.7);
    if (!then || a.onto || a.expressions.some((x) => !x.auto && x.t > e.t - 0.1 && x.t < t + 1)) continue;
    a.expressions = a.expressions.filter((x) => !(x.auto && x.t >= e.t && x.t < t + 0.6)); add(a, low ? 'surprise' : then.face, low ? e.t + 0.15 : t); if (low) add(a, then.face, t); gesture(a, then.act, t + 0.3); log.reactions++;
  }
  // 날아온 공에 맞으면 움찔한다
  for (const h of hits.filter((x) => x.speed > 1.6)) { const a = actors.get(h.id); if (!a || a.onto || !idle(a, h.t, h.t + 0.8)) continue; if (!a.expressions.some((x) => x.t > h.t - 0.3 && x.t < h.t + 0.8)) add(a, 'surprise', h.t + 0.03); if (!holding(a, h.t)) { a.clips.push({ action: 'recoil', t0: r3(h.t), t1: r3(h.t + 0.9) }); a.clips.sort((x, y) => x.t0 - y.t0); } events.push({ type: 'bonk', t: r3(h.t), actor: a.id, prop: h.prop }); }
  // 선물을 받은 쪽의 몸짓: 손에 받은 것이 있으므로 네발 캐릭터만 몸으로 드러낸다
  for (const e of events.filter((x) => x.type === 'handover')) { const a = actors.get(e.to), then = a && respond(a.char, 'gift', charOf(e.from), { mood: moodOf(e.to, e.from, events, e.t, charOf) }); if (then && !a.human) gesture(a, then.act, e.t + 0.6); }
  for (const a of list) {
    // 3) 놀란 얼굴은 오래 굳어 있지 않는다
    for (const [i, e] of a.expressions.entries()) if (e.name === 'surprise') {
      const next = a.expressions[i + 1], before = a.expressions[i - 1];
      if ((next?.t ?? duration) - e.t > 2.1) { add(a, TONES[before?.name] > 0 ? 'smile' : 'flustered', e.t + 1.5); break; }
    }
    // 4) 네발 캐릭터의 달리기 끝은 급정지: 버티고 출렁인다
    if (!a.human && a.kind === 'quad') for (const c of a.clips.filter((k) => k.action === 'run' && k.to && k.t1 - k.t0 > 0.7)) {
      if (a.clips.some((k) => k !== c && k.t0 >= c.t1 - 0.1 && k.t0 < c.t1 + 0.3 && k.action)) continue;
      a.clips.push({ action: 'skid', t0: r3(c.t1 - 0.14), t1: r3(c.t1 + 0.9) });
    }
    // 사람은 달리다 설 때 몸이 뒤로 버텼다가 앞으로 한 번 쏠린다. 곧바로 다른 일을 하면 짧게
    if (a.human && a.kind !== 'robot') for (const c of a.clips.filter((k) => k.action === 'run' && k.to && k.t1 - k.t0 > 0.7)) {
      const next = Math.min(duration, ...a.clips.filter((k) => k !== c && (k.action || k.to) && k.t0 >= c.t1 - 0.12).map((k) => k.t0)) - c.t1, t0 = c.t1 - 0.16;
      if (next > 0.35 && a.clips.every((k) => k === c || !k.action || k.t1 <= t0 || k.t0 > c.t1)) a.clips.push({ action: 'brake', over: true, t0: r3(t0), t1: r3(c.t1 + Math.min(0.62, next - 0.05)), power: next > 0.6 ? 1 : 0.7 });
    }
    // 움직이기 전에 갈 곳을 먼저 본다(시선 → 몸)
    if (!a.onto && !isRobot(a.char)) for (const c of a.clips.filter((k) => /^(walk|run)$/.test(k.action ?? '') && k.to && k.t0 > 0.5)) {
      const p = placeAt(a, c.t0 - 0.01); if (len(p, c.to) < 0.9 || a.gaze.some((g) => c.t0 - 0.4 < g.t1 && c.t0 + 0.3 > g.t0) || a.clips.some((k) => k !== c && (k.action || k.to) && k.t1 > c.t0 - 0.35 && k.t0 < c.t0)) continue;
      a.gaze.push({ t0: r3(c.t0 - 0.35), t1: r3(c.t0 + 0.25), at: { point: [c.to[0], a.human ? 1.1 : 0.5, c.to[1]] }, turn: 0.22 });
    }
    a.clips.sort((x, y) => x.t0 - y.t0);
  }
  // 5) 시선: 쉬고 있거나 상대에게 말하는 동안, 움직이거나 연기하는 상대를 본다
  if (look && list.length > 1) { // 후보를 비교하는 빠른 계산에서는 시선을 건너뛴다
    const step = 0.25, busy = (o, t) => o.clips.some((k) => (k.action || k.to) && t >= k.t0 && t < k.t1 && k.action !== 'sit');
    const runs = new Map(list.map((a) => [a.id, []]));
    for (let t = step; t < duration - 0.2; t += step) {
      const now = look(t);
      for (const a of list) {
        if (a.onto || isRobot(a.char)) continue;
        const me = now[a.id], clip = a.clips.filter((k) => k.action && t >= k.t0 && t < k.t1).at(-1);
        if (a.gaze.some((g) => t > g.t0 - 0.25 && t < g.t1 + 0.1) || me.speed > 0.5 || me.lift > 0.02) continue;
        const talk = clip && (TALKS.test(clip.action) || clip.action === 'point');
        if (clip && !talk && !['sit', 'lounge', 'crouch', 'gasp', 'wag', 'tilt', 'earsUp', 'clap', 'laugh', 'guffaw', 'wave', 'nod'].includes(clip.action) && (isMotion(clip.action) || !faceOf(clip.action))) continue;
        const best = list.filter((o) => o !== a && o.zone === a.zone).map((o) => ({ o, d: len(me.pos, now[o.id].pos), turn: Math.abs((((Math.atan2(now[o.id].pos[0] - me.pos[0], now[o.id].pos[1] - me.pos[1]) * 180) / Math.PI - me.yaw + 540) % 360) - 180), busy: busy(o, t) }))
          .filter((x) => x.d < 4.5 && x.turn < 80).sort((x, y) => (y.busy - x.busy) * 3 + (x.d - y.d))[0];
        if (!best) continue;
        const l = runs.get(a.id), last = l.at(-1);
        if (last && last.id === best.o.id && t - last.t1 < step * 1.5) last.t1 = t; else if (!last || t - last.t1 > 0.45 || t - last.t0 > 0.9) l.push({ id: best.o.id, t0: t, t1: t });
      }
    }
    for (const a of list) for (const g of runs.get(a.id)) if (g.t1 - g.t0 >= 0.5) { a.gaze.push({ t0: r3(g.t0), t1: r3(g.t1 + 0.1), at: { actor: g.id }, turn: 0.36 }); log.gazes++; }
    for (const a of list) a.gaze.sort((x, y) => x.t0 - y.t0);
  }
  // 6) 손뼉이 닿는 시각
  for (const a of list) for (const c of a.clips) if (c.action === 'clap') for (const b of clapBeats(c.t1 - c.t0)) events.push({ type: 'clap', t: r3(c.t0 + b), actor: a.id });
  for (const a of list) for (const e of a.expressions) { delete e.keep; delete e.auto; }
  return log;
}
