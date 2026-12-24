// 동작 파라미터 검사: 50개 동작을 시간·강도·반복을 바꿔 실행해
// (1) 값이 유한한지 (2) 관절 위치 이동이 어느 관절에서 얼마나 생기는지(메시는 강체라 크기는 변하지 않음) (3) 요청한 거리·속도대로 움직이는지 본다.
//   node tools/param_check.mjs [out.json] [MASTER 버전]
import { writeFileSync } from 'node:fs';
import { createEvaluator } from '../engine/stage.mjs';
import { CATALOG } from '../engine/library.mjs';
import { loadAssets } from '../engine/assets.mjs';

const VERSION = process.argv[3] ?? '1.1.0-rc1';
const assets = loadAssets({ meta: { motion: 2 }, actors: [{ master: `GA-CHAR-NOOB@${VERSION}` }] });
const VARIANTS = [
  ['default', 1, {}], ['fast', 0.6, {}], ['slow', 1.6, {}], ['weak', 1, { intensity: 0.5 }], ['strong', 1, { intensity: 1.3 }], ['repeat3', 1, { repeat: 3 }],
];
const fails = [];
const shift = {}; // 동작이 일부러 옮기는 관절과 그 최대 이동량(m)
let runs = 0;
for (const [char, rows] of Object.entries(CATALOG)) {
  const id = char.endsWith('NOOB') ? 'noob' : 'gubby';
  const master = assets.masters.characters[id];
  for (const row of rows) {
    for (const [name, k, extra] of VARIANTS) {
      runs++;
      const dur = row.dur * k;
      const clip = { action: row.id, t0: 0.2, t1: 0.2 + dur, ...extra, ...(row.move ? { dist: row.move, dir: 40 } : {}) };
      const actors = [{ id: 'a', master: `${char}@${VERSION}`, start: { pos: [0, 0], yaw: 40 }, clips: [clip] }];
      if (row.followNoob) {
        actors.push({ id: 'noob', master: `GA-CHAR-NOOB@${VERSION}`, start: { pos: [1.2, 0], yaw: 90 }, clips: [{ action: 'walk', t0: 0.2, t1: 0.2 + dur, to: [2.4, 0] }] });
        Object.assign(clip, { follow: 'noob', offset: [-0.9, 0.6], lag: 0.3, maxSpeed: 1.8 });
      }
      const props = [];
      if (row.prop) {
        props.push({ id: 'p', asset: row.prop, pos: [0.4, row.prop === 'ball' ? 0 : 0.9, 0.5], track: [] });
        clip.target = { prop: 'p' };
      }
      const scene = { schema: 'globloani.scene/1', meta: { id: 'param', motion: 2, fps: 24, duration: dur + 0.8, width: 360, height: 640 }, background: null, environment: {}, camera: { shots: [{ t0: 0, t1: dur + 0.8, preset: 'full_front', subjects: ['a'] }] }, actors, props };
      const tag = `${id}.${row.id}[${name}]`;
      try {
        const ev = createEvaluator(scene, assets.masters, assets.registry);
        let bind = null, last;
        for (let f = 0; f < ev.frames; f++) {
          const st = ev.frame(f).actors.a;
          // body·root 는 동작이 옮기는 마디, 나머지 관절의 부모 기준 위치는 고정이어야 한다
          const moving = master.joints.filter((j) => !/_j_(root|body)$/.test(j.name));
          const names = moving.map((j) => j.name);
          const rigid = moving.map((j) => st.nodes[j.name].p);
          bind ??= rigid;
          rigid.forEach((p, i) => {
            const d = Math.hypot(...p.map((v, a) => v - bind[i][a]));
            if (d > 1e-9) { const j = names[i]; shift[j] = Math.max(shift[j] ?? 0, +d.toFixed(3)); }
          });
          if (Object.values(st.nodes).some((n) => [...n.p, ...n.q].some((v) => !Number.isFinite(v)))) throw new Error(`non finite at f${f}`);
          last = st.nodes[`${master.prefix}_j_root`].p;
        }
        if (row.move) {
          const moved = Math.hypot(last[0], last[2]);
          if (Math.abs(moved - row.move) > 0.02) throw new Error(`moved ${moved.toFixed(3)} m, asked ${row.move}`);
        }
      } catch (e) {
        fails.push(`${tag}: ${e.message}`);
      }
    }
  }
}
// speed 지정: 거리/속도로 종료 시각이 정해지는지
{
  const scene = { schema: 'globloani.scene/1', meta: { id: 'speed', motion: 2, fps: 24, duration: 4, width: 360, height: 640 }, background: null, environment: {}, camera: { shots: [{ t0: 0, t1: 4, preset: 'full_front', subjects: ['a'] }] },
    actors: [{ id: 'a', master: `GA-CHAR-NOOB@${VERSION}`, start: { pos: [0, 0], yaw: 90 }, clips: [{ action: 'walk', t0: 0, t1: 9, dist: 2, dir: 90, speed: 1 }] }], props: [] };
  const ev = createEvaluator(scene, assets.masters, assets.registry);
  const x = (s) => ev.frame(Math.round(s * 24)).actors.a.nodes.NOOB_j_root.p[0];
  runs++;
  if (!(x(1) > 0.6 && x(1) < 1.4 && Math.abs(x(2.4) - 2) < 0.02)) fails.push(`speed: x(1s)=${x(1).toFixed(2)} x(2.4s)=${x(2.4).toFixed(2)}`);
}
for (const [j, d] of Object.entries(shift)) if (d > 0.2) fails.push(`${j}: joint shift ${d} m > 0.2`);
// startPose / endPose: 지정한 자세에서 출발하고, 지정한 자세로 끝나 유지되는지
{
  const make = (clips) => createEvaluator({ schema: 'globloani.scene/1', meta: { id: 'pose', motion: 2, fps: 24, duration: 4, width: 360, height: 640 }, background: null, environment: {},
    camera: { shots: [{ t0: 0, t1: 4, preset: 'full_front', subjects: ['a'] }] }, actors: [{ id: 'a', master: `GA-CHAR-NOOB@${VERSION}`, start: { pos: [0, 0], yaw: 0 }, clips }], props: [] }, assets.masters, assets.registry);
  const q = (ev, s) => ev.frame(Math.round(s * 24)).actors.a.nodes.NOOB_j_hip_L.q;
  const diff = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));
  const sitting = q(make([{ action: 'sit', t0: 0, t1: 4 }]), 2);
  const ends = make([{ action: 'wave', t0: 0.5, t1: 1.5, endPose: 'sit' }]);
  const starts = make([{ action: 'wave', t0: 0.5, t1: 2.5, startPose: 'sit' }]);
  runs += 2;
  if (diff(q(ends, 3.5), sitting) > 0.02) fails.push(`endPose: hip differs ${diff(q(ends, 3.5), sitting).toFixed(3)}`);
  if (diff(q(starts, 0.5), sitting) > 0.02 || diff(q(starts, 2), sitting) < 0.1) fails.push('startPose: did not start seated or did not leave it');
}
const result = { jointShiftM: shift, actions: Object.values(CATALOG).reduce((a, r) => a + r.length, 0), runs, failed: fails.length, fails };
if (process.argv[2]) writeFileSync(process.argv[2], JSON.stringify(result, null, 1));
console.log(JSON.stringify({ ...result, fails: fails.slice(0, 12) }));
