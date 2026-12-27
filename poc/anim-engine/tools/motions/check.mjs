// 모션 캡처 동작 점검(카메라·렌더 없음): 발 미끄러짐, 발 뜸·파묻힘, 팔·몸 관통, 순간 튐, 반복 이음매.
//   ANIM3D_ASSETS_DIR=… node tools/motions/check.mjs <MASTER 버전> [캐릭터=noob] [id,id|all|basic] [out.json]   (basic = 기존 엔진 동작)
// 등록한 캐릭터는 <캐릭터>에 key@버전 을 적는다(MASTER 버전 자리는 - 로 둔다)
import { writeFileSync } from 'node:fs';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { loadAssets, loadCharacter } from '../../../../lib/anim3d/engine/assets.mjs';
import { createEvaluator, CHAR_KEY } from '../../../../lib/anim3d/engine/stage.mjs';
import { hull, inside } from '../../../../lib/anim3d/engine/mocap.mjs';
import { CATALOG } from '../../../../lib/anim3d/engine/library.mjs';
import { connect } from '../../../../lib/anim3d/engine/registry.mjs';

const [asked, name = 'noob', ids = 'all', out] = process.argv.slice(2), own = name.includes('@'), [who, version = asked] = name.split('@');
const assets = own ? loadCharacter(name) : loadAssets({ actors: [{ master: `x@${version}` }] });
connect(assets.masters);
const { clips } = assets.registry.motions;
const id = Object.keys(CHAR_KEY).find((k) => CHAR_KEY[k] === who);
const basic = Object.fromEntries(CATALOG[id].filter((r) => !r.prop && !r.followNoob).map((r) => [r.id, r]));
const list = ids === 'basic' ? Object.keys(basic) : ids === 'all' ? Object.keys(clips) : ids.split(',');
const leg = ['knee_L', 'foot_L'].reduce((n, k) => n + Math.hypot(...assets.masters.characters[who].joints.find((j) => j.short === k).t), 0), pace = Math.min(1, Math.max(0.4, leg / 0.67)); // director 와 같은 걸음 속도
const rows = [];
for (const m of list) {
  const c = clips[m] ?? basic[m], fps = 30, dur = Math.max(1.2, c.loop ? c.dur * 2 : c.dur), D = dur + 0.6;
  const scene = {
    schema: 'globloani.scene/1', meta: { id: m, motion: 2, fps, duration: D, width: 540, height: 960 }, background: null, environment: {},
    camera: { shots: [{ t0: 0, t1: D, preset: 'follow', subjects: ['a'] }] }, props: [],
    actors: [{ id: 'a', master: `${id}@${version}`, start: { pos: [0, 0], yaw: 0 }, clips: [{ action: m, t0: 0.1, t1: 0.1 + dur, ...(c.move ? { to: [0, (m === 'run' ? 2.8 : 0.9) * pace * dur] } : {}) }], expressions: [], gaze: [] }],
  };
  try {
    const ev = createEvaluator(scene, assets.masters, assets.registry), master = assets.masters.characters[who];
    const pts = (re) => master.parts.filter((p) => re.test(p.name)).flatMap((p) => p.points.map((q) => [p.joint, new Vector3(...q)]));
    const feet = { L: pts(/_m_foot_L$/), R: pts(/_m_foot_R$/) }, hands = pts(/_m_(hand|forearm)_/);
    const solids = [/_m_torso$/, /_m_head$/].map((re) => { const p = pts(re); return { joint: p[0][0], ...hull(p.map((x) => x[1].toArray())) }; });
    let slip = 0, slipSum = 0, slipN = 0, deep = 0, deepN = 0, jerk = 0, jerkAt = '', low = 0, high = 0, prev = null, prevV = null, lastFoot = null;
    const n0 = Math.ceil(0.4 * fps), n1 = Math.floor((0.1 + dur) * fps);
    for (let f = n0; f < n1; f++) {
      const st = ev.actor('a', f), W = st.world, at = ([j, p]) => p.clone().applyMatrix4(W[j]);
      const foot = {}, all = [];
      for (const s of ['L', 'R']) { const p = feet[s].map(at); foot[s] = p; all.push(Math.min(...p.map((x) => x.y))); }
      low = Math.min(low, ...all); if (st.lift < 0.01 && !c.hands) high = Math.max(high, Math.min(...all));
      if (lastFoot) for (const s of ['L', 'R']) { // 두 프레임 모두 바닥에 닿은 점의 수평 이동
        const d = foot[s].map((p, i) => (p.y < 0.012 && lastFoot[s][i].y < 0.012 ? Math.hypot(p.x - lastFoot[s][i].x, p.z - lastFoot[s][i].z) : null)).filter((x) => x !== null);
        if (d.length) { const v = Math.min(...d) * fps; slip = Math.max(slip, v); slipSum += v; slipN++; }
      }
      lastFoot = foot;
      let dip = 0;
      for (const h of hands) { const p = at(h); for (const b of solids) dip = Math.max(dip, inside(b, p.clone().applyMatrix4(W[b.joint].clone().invert()))); }
      deep = Math.max(deep, dip); if (dip > 0.08) deepN++;
      const q = Object.fromEntries(master.joints.slice(1).map((j) => [j.short, new Quaternion(...st.nodes[j.name].q)]));
      if (prev) { const v = Object.fromEntries(Object.keys(q).map((k) => [k, (prev[k].angleTo(q[k]) * 180) / Math.PI])); if (prevV) for (const k of Object.keys(v)) { const d = Math.abs(v[k] - prevV[k]); if (d > jerk) { jerk = d; jerkAt = `${k}@${(f / fps).toFixed(2)}`; } } prevV = v; }
      prev = q;
    }
    const m0 = assets.masters.characters[who], end = ev.actor('a', Math.floor((0.1 + dur) * fps) - 1);
    rows.push({ id: m, name: c.name, cat: c.category, dur: c.dur, slip: +slip.toFixed(2), slipMean: +(slipSum / Math.max(slipN, 1)).toFixed(3), sink: +(-low).toFixed(3), float: +high.toFixed(3), deep: +deep.toFixed(3), deepShare: +(deepN / (n1 - n0)).toFixed(2), jerk: +jerk.toFixed(1), jerkAt, end: end.nodes[m0.joints[0].name].p.map((x) => +x.toFixed(2)) });
  } catch (e) { rows.push({ id: m, error: e.message }); }
}
if (out) writeFileSync(out, JSON.stringify(rows));
if (list.length <= 12) console.table(rows);
else {
  const q = (k, p) => { const v = rows.filter((r) => !r.error).map((r) => r[k]).sort((a, b) => a - b); return v[Math.floor((v.length - 1) * p)]; };
  console.log(who, '동작', rows.length, '오류', rows.filter((r) => r.error).length);
  for (const k of ['slip', 'slipMean', 'sink', 'float', 'deep', 'jerk']) console.log(k, 'p50', q(k, 0.5), 'p90', q(k, 0.9), 'max', q(k, 1));
}
