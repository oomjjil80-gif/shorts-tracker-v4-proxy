// 상호작용 검사: 캐릭터 간 관통, 소품 관통·순간이동·중복 부착, 주고받는 순간의 접촉, 가구 관통, 도착 시각.
// 제작 전 자동 검증(precheck.mjs)과 검수 도구(poc/anim-engine/tools/interaction_check.mjs)가 같은 계산을 쓴다.
import { Matrix4, Quaternion, Vector3 } from 'three';
import { createEvaluator } from '../engine/stage.mjs';
import { solidBoxes } from '../engine/world.mjs';

// ball: 공 표면이 몸에 파고든 깊이(입·손으로 살짝 누르는 4cm 까지만 의도한 접촉으로 본다)
export const LIMIT = { penetration: 0.08, ball: 0.04, propStep: 0.12, contact: 0.12, arrival: 0.15, furniture: 0.12, held: 0.06 };
const BALLS = new Set(['ball']);
const r3 = (x) => Math.round(x * 1000) / 1000;

/** 프레임 from~to(끝은 빼고)를 검사한다. CUT 하나만 볼 때는 그 구간만 준다 */
export function contactReport(scene, { masters, registry }, { ev = createEvaluator(scene, masters, registry), from = 0, to = ev.frames, step = 1 } = {}) {
  const fps = scene.meta.fps, total = ev.frames; // 슬로모션이 있으면 화면 시간
  const events = scene.events ?? [], inside = (t) => t * fps >= from && t * fps < to;
  const boxes = {}; // 캐릭터별 부위 상자(관절 좌표계)
  for (const [id, c] of Object.entries(ev.chars)) {
    boxes[id] = c.master.parts.filter((p) => !/_m_(eyes|mouth|wear)/.test(p.name)).map((p) => {
      const lo = [0, 1, 2].map((i) => Math.min(...p.points.map((q) => q[i]))), hi = [0, 1, 2].map((i) => Math.max(...p.points.map((q) => q[i])));
      return { name: p.name.replace(`${c.master.prefix}_m_`, ''), joint: p.joint, lo, hi, points: p.points.filter((_, i) => i % Math.max(1, Math.floor(p.points.length / 60)) === 0).map((q) => new Vector3(...q)), mid: new Vector3(...lo).add(new Vector3(...hi)).multiplyScalar(0.5), radius: new Vector3(...hi).distanceTo(new Vector3(...lo)) / 2 };
    });
  }
  /** 점이 상자 안으로 들어간 깊이(m) */
  const depth = (v, b) => { const d = Math.min(...[0, 1, 2].map((i) => Math.min(v.getComponent(i) - b.lo[i], b.hi[i] - v.getComponent(i)))); return d > 0 ? d : 0; };
  /** 상호작용 중인 손·팔은 닿는 것이 정상이다 */
  const touching = (t) => events.some((e) => ['pet', 'hug', 'push', 'handover', 'take', 'carry', 'setdown', 'handshake', 'nuzzle', 'helpup'].includes(e.type) && t >= e.t - 1.2 && t <= (e.until ?? e.t + 0.8) + 0.3);
  const ARM = /^(hand|forearm|upperarm)/;

  const res = { penetration: { max: 0, at: null, pair: null, frames: 0 }, pairs: {}, propOverlap: { max: 0, at: null, pair: null }, ballOverlap: { max: 0, at: null, pair: null }, propStep: { max: 0, at: null }, attachOverlap: [], contact: [], arrival: [] };
  // scene.world: 가구에 몸통·머리가 파고들지 않는가(앉거나 누운 가구와 여닫는 문은 빼고), 손에 든 물건이 손에서 떨어져 있지 않은가
  Object.assign(res, { furniture: { max: 0, at: null, pair: null }, held: { max: 0, at: null, pair: null } });
  const used = new Set(events.filter((e) => ['sit', 'lie', 'lean', 'chair'].includes(e.type)).map((e) => e.on ?? e.prop));
  const solids = scene.world ? solidBoxes((ev.background?.placements ?? []).filter((p) => !used.has(p.id) && !/door/.test(p.asset) && !(scene.props ?? []).some((q) => q.id === p.id && q.track?.length)), registry) : [];
  let prev = null;
  for (let f = from; f < to; f++) {
    const fr = ev.frame(f), t = f / fps, look = (f - from) % step === 0; // 소품이 튀는지는 모든 프레임에서, 몸끼리 겹치는지는 step 마다 본다
    const ids = Object.keys(fr.actors);
    let worst = 0;
    const at = look ? Object.fromEntries(ids.map((id) => [id, new Map(boxes[id].map((b) => [b, b.mid.clone().applyMatrix4(fr.actors[id].world[b.joint])]))])) : null;
    for (let i = 0; look && i < ids.length; i++) {
      for (let j = 0; j < ids.length; j++) {
        if (i === j) continue;
        const A = fr.actors[ids[i]], B = fr.actors[ids[j]];
        for (const pb of boxes[ids[j]]) {
          let inv = null;
          for (const pa of boxes[ids[i]]) {
            if (touching(t) && (ARM.test(pa.name) || ARM.test(pb.name))) continue;
            if (at[ids[i]].get(pa).distanceTo(at[ids[j]].get(pb)) > pa.radius + pb.radius) continue; // 멀리 있으면 볼 것도 없다
            inv ??= new Matrix4().copy(B.world[pb.joint]).invert();
            const m = inv.clone().multiply(A.world[pa.joint]);
            const v = new Vector3();
            for (const q of pa.points) {
              const d = depth(v.copy(q).applyMatrix4(m), pb);
              worst = Math.max(worst, d);
              if (d > LIMIT.penetration) {
                const key = `${ids[i]}.${pa.name} > ${ids[j]}.${pb.name}`, row = (res.pairs[key] ??= { max: 0, from: r3(t), to: r3(t) });
                row.max = Math.max(row.max, r3(d)); row.to = r3(t);
              }
              if (d > res.penetration.max) res.penetration = { ...res.penetration, max: d, at: r3(t), pair: `${ids[i]}.${pa.name} > ${ids[j]}.${pb.name}` };
            }
          }
        }
      }
    }
    if (worst > LIMIT.penetration) res.penetration.frames++;
    for (const [id, p] of Object.entries(fr.props)) {
      if (p.visible === false || !scene.props.find((x) => x.id === id)?.asset) continue; // 배경에 놓인 가구는 furniture 에서 본다
      if (prev?.props[id] && prev.props[id].visible !== false) {
        const mid = (q) => new Vector3(0, registry.props[scene.props.find((x) => x.id === id).asset].size[1] / 2, 0).applyQuaternion(new Quaternion(...q.q)).add(new Vector3(...q.p)); // 눈에 보이는 것은 중심의 이동
        const step = BALLS.has(scene.props.find((x) => x.id === id).asset) ? mid(p).distanceTo(mid(prev.props[id])) : new Vector3(...p.p).distanceTo(new Vector3(...prev.props[id].p));
        const flying = scene.props.find((x) => x.id === id).track.some((e) => (e.physics || e.move) && t >= e.t0 && t <= e.t1);
        const held = p.attach || prev.props[id].attach;
        // 날아가거나 손에 들고 움직이는 것은 빠를 수 있다. 붙고 떨어지는 순간의 튐만 본다
        if (!flying && (!held || !p.attach !== !prev.props[id].attach) && step > res.propStep.max) res.propStep = { max: step, at: r3(t), prop: id };
      }
      if (!look) continue;
      // 소품이 몸에 파묻히는지. 중심은 회전을 반영해 계산한다(구른 공은 원점이 돌아가 있다)
      const asset = scene.props.find((x) => x.id === id)?.asset;
      if (!asset || p.p[1] < -0.5 || /door$/.test(asset)) continue; // 문은 지나가는 곳이라 문틀 가운데가 몸과 겹친다
      const h = registry.props[asset].size[1], ball = BALLS.has(asset);
      if (!ball && (p.attach || p.p[1] > 0.4)) continue;
      const center = new Vector3(0, h / 2, 0).applyQuaternion(new Quaternion(...p.q)).add(new Vector3(...p.p));
      for (const actor of ids) for (const b of boxes[actor]) {
        if (p.attach?.actor === actor && /^(hand|forearm)/.test(b.name)) continue; // 손으로 든 것
        const let_go = scene.props.find((x) => x.id === id).track.some((e) => e.attach?.actor === actor && t >= e.t1 - 1e-6 && t < e.t1 + 0.15);
        if (let_go && /^(hand|forearm)/.test(b.name)) continue; // 손에서 막 떠나는 순간(들고 있을 때와 같은 접촉)
        const v = center.clone().applyMatrix4(new Matrix4().copy(fr.actors[actor].world[b.joint]).invert());
        const deep = depth(v, b);
        const near = v.clone().set(...[0, 1, 2].map((k) => Math.min(b.hi[k], Math.max(b.lo[k], v.getComponent(k)))));
        const d = ball ? (deep > 0 ? h / 2 + deep : Math.max(0, h / 2 - v.distanceTo(near))) : deep;
        if (ball && d < 0.16 && /^hand/.test(b.name) && events.some((e) => e.type === 'take' && e.fail && e.to === actor && e.prop === id && t >= e.t - 0.3 && t <= e.until + 0.1)) continue; // 뺏으려고 겉면을 움켜쥔 손
        const slot = ball ? 'ballOverlap' : 'propOverlap';
        if (d > res[slot].max) res[slot] = { max: d, at: r3(t), pair: `${id} in ${actor}.${b.name}` };
      }
    }
    if (scene.world && look) for (const actor of ids) {
      const parts = boxes[actor].filter((b) => /^(torso|head|body|pelvis)$/.test(b.name));
      for (const b of parts) for (const q of b.points) {
        const v = q.clone().applyMatrix4(fr.actors[actor].world[b.joint]);
        for (const s of solids) { const d = depth(v, s); if (d > res.furniture.max) res.furniture = { max: r3(d), at: r3(t), pair: `${actor}.${b.name} in ${s.id}` }; }
      }
      const c = ev.chars[actor];
      for (const [id, p] of Object.entries(fr.props)) {
        if (p.visible === false || p.attach?.actor !== actor || !/^hand_/.test(p.attach.at ?? 'hand_R')) continue;
        if (scene.props.find((x) => x.id === id).track.some((e) => e.attach?.actor === actor && t >= e.t0 - 1e-6 && t < e.t0 + 0.25)) continue; // 막 쥐거나 손을 바꾸는 순간은 따라붙는 중
        const info = registry.props[scene.props.find((x) => x.id === id).asset], side = (p.attach.at ?? 'hand_R').slice(-1);
        const hand = c.anchors.hand[side].clone().applyMatrix4(fr.actors[actor].world[`${c.master.prefix}_j_wrist_${side}`]);
        const v = hand.sub(new Vector3(...p.p)).applyQuaternion(new Quaternion(...p.q).invert()), n = v.clone().set(...[0, 1, 2].map((k) => Math.min(info.bounds[1][k], Math.max(info.bounds[0][k], v.getComponent(k)))));
        const gap = v.distanceTo(n);
        if (gap > res.held.max) res.held = { max: r3(gap), at: r3(t), pair: `${id} - ${actor}.${side}` };
      }
    }
    prev = fr;
  }
  for (const prop of scene.props) {
    const att = prop.track.filter((e) => e.attach).sort((a, b) => a.t0 - b.t0);
    for (let i = 1; i < att.length; i++) if (att[i].t0 < att[i - 1].t1 - 1e-3) res.attachOverlap.push({ prop: prop.id, at: att[i].t0 });
  }
  // 주고받는 순간: 소품과 받는 쪽 손·입 사이 거리
  for (const e of events.filter((x) => ['handover', 'take', 'pickup'].includes(x.type) && inside(x.t))) {
    const f = Math.min(total - 1, Math.round(e.t * fps) + 4), fr = ev.frame(f), p = fr.props[e.prop];
    const taker = e.to ?? e.actor, c = ev.chars[taker], st = fr.actors[taker];
    const size = registry.props[scene.props.find((x) => x.id === e.prop).asset].size;
    const center = new Vector3(0, size[1] / 2, 0).applyQuaternion(new Quaternion(...p.q)).add(new Vector3(...p.p));
    // 손(또는 입·머리) 표면에서 소품 표면까지
    const R = BALLS.has(scene.props.find((x) => x.id === e.prop).asset) ? size[1] / 2 : Math.max(...size) / 2;
    const touch = boxes[taker].length && c.anchors.joint('wrist_R') ? c.master.parts.filter((x) => /_m_hand_/.test(x.name)) : c.master.parts.filter((x) => /_m_(mouth|head)$/.test(x.name));
    const gap = Math.max(0, Math.min(...touch.map((part) => {
      const lo = [0, 1, 2].map((i) => Math.min(...part.points.map((q) => q[i]))), hi = [0, 1, 2].map((i) => Math.max(...part.points.map((q) => q[i])));
      const v = center.clone().applyMatrix4(new Matrix4().copy(st.world[part.joint]).invert());
      return v.distanceTo(v.clone().set(...[0, 1, 2].map((k) => Math.min(hi[k], Math.max(lo[k], v.getComponent(k))))));
    })) - R);
    res.contact.push({ type: e.type, at: e.t, gap: r3(gap) });
  }
  // 쓰다듬기·안기: 손이 상대의 몸 표면에 닿는가
  for (const e of events.filter((x) => ['pet', 'hug'].includes(x.type) && inside(x.t))) {
    let best = [Infinity, Infinity];
    for (let f = Math.round(e.t * fps); f < Math.min(total, Math.round(e.until * fps)); f++) {
      const fr = ev.frame(f), c = ev.chars[e.from], st = fr.actors[e.from];
      for (const [i, side] of ['R', 'L'].entries()) {
        const hand = c.anchors.hand[side].clone().applyMatrix4(st.world[`${c.master.prefix}_j_wrist_${side}`]);
        for (const b of boxes[e.to]) {
          const v = hand.clone().applyMatrix4(new Matrix4().copy(fr.actors[e.to].world[b.joint]).invert());
          const clampBox = v.clone().set(...[0, 1, 2].map((k) => Math.min(b.hi[k], Math.max(b.lo[k], v.getComponent(k)))));
          best[i] = Math.min(best[i], v.distanceTo(clampBox));
        }
      }
    }
    res.contact.push({ type: e.type, at: e.t, gap: r3(Math.max(0, (e.type === 'hug' ? Math.max(...best) : Math.min(...best)) - 0.1)) }); // 손 반지름 0.1
  }
  // 도착 시각: 지정한 도착 시각에 목적지까지 남은 거리
  for (const a of scene.actors) {
    const moves = a.clips.filter((x) => x.to && (x.action === 'walk' || x.action === 'run'));
    // 꺾어 가는 길은 마지막 구간만 본다(이어지는 구간의 중간점은 목적지가 아니다)
    // scene.world: 문을 지나거나 곧바로 앉을 때는 멈추지 않고 이어 걷는다
    const goesOn = (x) => scene.world && (a.clips.some((y) => y !== x && y.to && y.t0 > x.t1 - 0.6 && y.t0 < x.t1 + 0.02) || a.warps?.some((w) => w.t > x.t1 - 0.6 && w.t < x.t1 + 0.6));
    for (const c of moves.filter((x) => !moves.some((y) => y !== x && Math.abs(y.t0 - x.t1) < 0.02) && !goesOn(x) && inside(x.t1))) {
      const root = (f) => { const st = ev.frame(f).actors[a.id]; return new Vector3().setFromMatrixPosition(st.world[`${ev.chars[a.id].master.prefix}_j_root`]); };
      const due = Math.min(total - 1, Math.round(c.t1 * fps));
      let f = due;
      const far = (g) => Math.hypot(root(g).x - c.to[0], root(g).z - c.to[1]);
      if (scene.world && [...Array(Math.round(fps * 0.4))].some((_, k) => far(Math.max(0, due - k)) <= 0.08)) { res.arrival.push({ actor: a.id, due: r3(c.t1), late: 0 }); continue; } // 도착해서 곧바로 앉거나 문을 지난다
      while (f < total - 1 && far(f) > 0.08) f++;
      res.arrival.push({ actor: a.id, due: r3(c.t1), late: r3((f - due) / fps) });
    }
  }
  res.penetration.max = r3(res.penetration.max); res.propOverlap.max = r3(res.propOverlap.max); res.ballOverlap.max = r3(res.ballOverlap.max); res.propStep.max = r3(res.propStep.max);
  res.fail = [
    res.penetration.max > LIMIT.penetration && 'penetration',
    res.propOverlap.max > LIMIT.penetration && 'propOverlap',
    res.ballOverlap.max > LIMIT.ball && 'ballOverlap',
    res.propStep.max > LIMIT.propStep && 'propStep',
    res.furniture.max > LIMIT.furniture && 'furniture',
    res.held.max > LIMIT.held && 'held',
    res.attachOverlap.length && 'attachOverlap',
    res.contact.some((c) => c.gap > LIMIT.contact) && 'contact',
    res.arrival.some((c) => c.late > LIMIT.arrival) && 'arrival',
  ].filter(Boolean);
  return res;
}
