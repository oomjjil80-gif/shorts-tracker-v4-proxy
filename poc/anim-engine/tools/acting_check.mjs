// 연기 측정: 발 미끄러짐·공중에 뜸·바닥 관통·팔과 몸통 겹침·손 접촉 오차·표정 불일치·얼굴 멈춤을 잰다(렌더하지 않음).
//   node acting_check.mjs scene.json [...]                장면
//   node acting_check.mjs --sweep dad [--acting basic]    한 캐릭터의 모든 등록 동작
import { readFileSync } from 'node:fs';
import { Matrix4, Vector3 } from 'three';
import { loadAssets } from '../../../lib/anim3d/engine/assets.mjs';
import { createEvaluator } from '../../../lib/anim3d/engine/stage.mjs';
import { faceOf } from '../../../lib/anim3d/engine/emotion.mjs';

const r = (x, n = 1) => Math.round(x * 10 ** n) / 10 ** n;
const V = (a) => new Vector3(...a);
const EVENT = { handover: 1, pet: 1, take: 1, handshake: 1, clap: 1, pickup: 1 };

export function actingReport(scene, { masters, registry }, step = 1) {
  const ev = createEvaluator(scene, masters, registry), fps = scene.meta.fps, out = {};
  for (const a of scene.actors) {
    const c = ev.chars[a.id], m = c.master, J = (s) => `${m.prefix}_j_${s}`, human = Boolean(c.anchors.joint('torso'));
    const feet = m.parts.filter((p) => (human ? /_m_foot_[LR]$/ : /_m_leg_/).test(p.name)).map((p) => { const lo = Math.min(...p.points.map((q) => q[1])); return { joint: p.joint, sole: p.points.filter((q) => q[1] < lo + 0.02).map(V), prev: null }; });
    const bodyPart = m.parts.find((p) => /_m_(torso|body)$/.test(p.name)), axis = (i) => bodyPart.points.map((q) => q[i]);
    // 몸통 상자는 모서리가 둥글어 조금 줄여서 본다
    const lo = [0, 1, 2].map((i) => Math.min(...axis(i)) + 0.02), hi = [0, 1, 2].map((i) => Math.max(...axis(i)) - 0.02);
    const arms = human ? m.parts.filter((p) => /_m_(forearm|hand)_/.test(p.name)).map((p) => ({ joint: p.joint, name: p.name.split('_m_')[1], points: p.points.map(V) })) : [];
    const seatedAt = (t) => a.clips.some((k) => /^(sit|chair|lie|lounge|ride)/.test(k.action ?? '') && t >= k.t0 && t < k.t1 + 0.3) || (a.ride ?? []).some((k) => t >= k.t0 && t < k.t1 + 0.6);
    const o = { slide: 0, slideMax: 0, slideAt: 0, float: 0, floatAt: 0, sink: 0, sinkAt: 0, arm: 0, armAt: 0, armFrames: 0, n: 0, still: 0, clash: 0 };
    let contact = 0, frozen = 0, lastFace = '';
    for (let f = 0; f < ev.frames; f += step) {
      const t = f / fps, st = ev.actor(a.id, f), w = st.world; o.n++;
      let low = Infinity;
      const v = new Vector3();
      for (const p of m.parts) { if (/_m_(eyes|mouth|brows|teeth|tongue|tears)$/.test(p.name)) continue; for (let i = 0; i < p.points.length; i += 2) low = Math.min(low, v.set(...p.points[i]).applyMatrix4(w[p.joint]).y); }
      const free = !seatedAt(t) && (st.lift ?? 0) < 0.005;
      if (free && low > o.float) { o.float = low; o.floatAt = t; }
      if (-low > o.sink) { o.sink = -low; o.sinkAt = t; }
      for (const s of feet) { // 바닥에 닿아 있는 발바닥이 옆으로 움직인 양
        const now = s.sole.map((q) => q.clone().applyMatrix4(w[s.joint]));
        if (s.prev && !seatedAt(t)) {
          const down = now.map((q, i) => (q.y < 0.012 && s.prev[i].y < 0.012 ? Math.hypot(q.x - s.prev[i].x, q.z - s.prev[i].z) * fps / step : Infinity)), least = Math.min(...down);
          if (least < Infinity) { contact++; o.slide += least; if (least > o.slideMax) { o.slideMax = least; o.slideAt = t; } }
        }
        s.prev = now;
      }
      if (arms.length) {
        const inv = w[J('torso')].clone().invert(); let deep = 0;
        for (const p of arms) { const k = inv.clone().multiply(w[p.joint]); for (const q of p.points) { v.copy(q).applyMatrix4(k); deep = Math.max(deep, Math.min(...[0, 1, 2].map((i) => Math.min(v.getComponent(i) - lo[i], hi[i] - v.getComponent(i))))); } }
        if (deep > 0.03) o.armFrames++;
        if (deep > o.arm) { o.arm = deep; o.armAt = t; }
      }
      // 감정이 뚜렷한 동작을 하는 동안 얼굴이 반대 감정인가
      const clip = a.clips.filter((k) => k.action && t >= k.t0 + 0.35 && t < k.t1 - 0.1).at(-1), want = clip && faceOf(clip.action, registry.motions?.clips?.[clip.action]);
      const face = [...(a.expressions ?? [])].reverse().find((e) => e.t <= t)?.name ?? 'default';
      if (want && want.tone && toneOf(face) * want.tone < 0) o.clash++;
      const look = JSON.stringify([Object.values(st.morph).map((x) => r(x, 2)), st.face ? [r(st.face.blink, 2), r(st.face.x, 3)] : 0]);
      frozen = look === lastFace ? frozen + step : 0; lastFace = look; o.still = Math.max(o.still, frozen / fps);
    }
    out[a.id] = { slide_cm_s: r((o.slide / Math.max(1, contact)) * 100), slideMax_cm_s: r(o.slideMax * 100), slideAt: r(o.slideAt, 2), float_cm: r(o.float * 100), floatAt: r(o.floatAt, 2), sink_cm: r(o.sink * 100), sinkAt: r(o.sinkAt, 2), arm_cm: r(o.arm * 100), armAt: r(o.armAt, 2), arm_pct: r((o.armFrames / o.n) * 100), clash_pct: r((o.clash / o.n) * 100), still_s: r(o.still) };
  }
  // 접촉: 그 순간 손(없으면 입) 가운데와 상대 몸 표면의 거리
  const touch = [];
  for (const e of scene.events ?? []) {
    if (!EVENT[e.type] || e.fail) continue;
    const f = Math.min(ev.frames - 1, Math.round(e.t * fps)), who = e.from ?? e.actor, me = ev.chars[who];
    if (!me?.anchors.joint('wrist_R')) continue;
    const st = ev.actor(who, f), at = (e.type === 'clap' || e.type === 'pet' || e.type === 'handshake') && me.anchors.palm ? 'palm' : 'hand', hands = ['L', 'R'].map((s) => me.anchors[at][s].clone().applyMatrix4(st.world[`${me.master.prefix}_j_wrist_${s}`]));
    let d = null;
    if (e.type === 'clap') d = hands[0].distanceTo(hands[1]);
    else if (e.type === 'handshake') { const o = ev.chars[e.to], so = ev.actor(e.to, f); d = Math.min(...['L', 'R'].flatMap((s) => hands.map((h) => (o.anchors.palm ?? o.anchors.hand)[s].clone().applyMatrix4(so.world[`${o.master.prefix}_j_wrist_${s}`]).distanceTo(h)))); }
    else if (e.type === 'pet') { const o = ev.chars[e.to], so = ev.actor(e.to, f); d = Math.min(...hands.map((h) => surface(o.master, so.world, h))); }
    else if (e.prop) { const p = ev.prop(e.prop, f), i = ev.registry.props[ev.props.get(e.prop).asset], mid = V(p.center ?? [p.p[0], p.p[1] + i.size[1] / 2, p.p[2]]); d = Math.max(0, Math.min(...hands.map((h) => h.distanceTo(mid))) - Math.max(...i.size) / 2); }
    if (d !== null) touch.push({ type: e.type, t: r(e.t, 2), cm: r(d * 100) });
  }
  return { actors: out, touch };
}
const TONE = { smile: 1, happy: 1, satisfied: 1, playful: 1, angry: -1, sad: -1, cry: -1, scared: -1, disappointed: -1, sulky: -1, tired: -0.5 };
const toneOf = (name) => TONE[name] ?? 0;
function surface(master, world, p) {
  let d = Infinity; const v = new Vector3();
  for (const part of master.parts) { const lo = [0, 1, 2].map((i) => Math.min(...part.points.map((q) => q[i]))), hi = [0, 1, 2].map((i) => Math.max(...part.points.map((q) => q[i]))); v.copy(p).applyMatrix4(world[part.joint].clone().invert()); d = Math.min(d, Math.hypot(...[0, 1, 2].map((i) => Math.max(0, lo[i] - v.getComponent(i), v.getComponent(i) - hi[i])))); }
  return d;
}

if (process.argv[1]?.endsWith('acting_check.mjs')) {
  const args = process.argv.slice(2), opt = (n, d) => { const i = args.indexOf(`--${n}`); return i < 0 ? d : args.splice(i, 2)[1]; };
  const key = opt('sweep'), acting = opt('acting', 'full'), version = opt('master', '1.8.0-rc2');
  if (key) {
    const { CHAR_KEY } = await import('../../../lib/anim3d/engine/stage.mjs'), id = Object.keys(CHAR_KEY).find((k) => CHAR_KEY[k] === key), master = `${id}@${version}`;
    const base = (clips, dur) => ({ schema: 'globloani.scene/1', meta: { id: 's', motion: 2, fps: 30, duration: dur, width: 540, height: 960 }, background: 'park', world: { look: 'cinema', acting }, environment: {}, camera: { shots: [{ t0: 0, t1: dur, preset: 'follow', subjects: ['a'] }] }, actors: [{ id: 'a', master, start: { pos: [0, 0], yaw: 0 }, clips }], props: [] });
    const assets = await loadAssets(base([{ action: 'm_wave_hello', t0: 0, t1: 1 }], 1)), rows = [];
    for (const c of Object.values(assets.registry.motions.clips)) {
      const dur = c.loop ? Math.max(c.dur, 2) : c.dur;
      try { rows.push({ id: c.id, ...actingReport(base([{ action: c.id, t0: 0.3, t1: 0.3 + dur }], 0.3 + dur), assets, 3).actors.a }); } catch (e) { rows.push({ id: c.id, error: e.message }); }
    }
    const ok = rows.filter((x) => !x.error), avg = (k) => r(ok.reduce((n, x) => n + x[k], 0) / ok.length, 2), top = (k) => ok.sort((a, b) => b[k] - a[k]).slice(0, 6).map((x) => `${x.id}:${x[k]}`).join(' ');
    console.log(JSON.stringify({ key, acting, clips: rows.length, errors: rows.length - ok.length, arm_over3cm: ok.filter((x) => x.arm_cm > 3).length, arm_over8cm: ok.filter((x) => x.arm_cm > 8).length, arm_pct: avg('arm_pct'), slide: avg('slide_cm_s'), float_over4: ok.filter((x) => x.float_cm > 4).length, sink_over2: ok.filter((x) => x.sink_cm > 2).length }));
    console.log(' arm', top('arm_cm')); console.log(' float', top('float_cm')); console.log(' sink', top('sink_cm')); console.log(' slide', top('slide_cm_s'));
  } else for (const file of args) {
    const scene = JSON.parse(readFileSync(file)), rep = actingReport(scene, await loadAssets(scene));
    console.log(file.split('/').at(-1)); console.table(rep.actors); if (rep.touch.length) console.log(rep.touch.map((x) => `${x.type}@${x.t}s ${x.cm}cm`).join('  '));
  }
}
