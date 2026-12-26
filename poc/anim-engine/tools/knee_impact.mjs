// 무릎 MASTER 가 기존 동작 50종에 주는 영향: 같은 동작을 1.1.0 과 1.2.0 으로 계산해 비교한다.
//   node tools/knee_impact.mjs [out.json] [비교할 무릎 MASTER 버전]
import { writeFileSync } from 'node:fs';
import { Euler, Quaternion, Vector3 } from 'three';
import { createEvaluator } from '../engine/stage.mjs';
import { CATALOG } from '../engine/library.mjs';
import { loadAssets } from '../engine/assets.mjs';

const VERSIONS = ['1.1.0-rc1', process.argv[3] ?? '1.2.0-rc1'];
const assets = VERSIONS.map((v) => loadAssets({ meta: { motion: 2 }, actors: [{ master: `GA-CHAR-NOOB@${v}` }] }));
const rows = [], fails = [];

function run(i, char, row) {
  const v = VERSIONS[i];
  const dur = row.dur;
  const clip = { action: row.id, t0: 0.2, t1: 0.2 + dur, ...(row.move ? { dist: row.move, dir: 40 } : {}) };
  const actors = [{ id: 'a', master: `${char}@${v}`, start: { pos: [0, 0], yaw: 40 }, clips: [clip] }];
  if (row.followNoob) {
    actors.push({ id: 'noob', master: `GA-CHAR-NOOB@${v}`, start: { pos: [1.2, 0], yaw: 90 }, clips: [{ action: 'walk', t0: 0.2, t1: 0.2 + dur, to: [2.4, 0] }] });
    Object.assign(clip, { follow: 'noob', offset: [-0.9, 0.6], lag: 0.3, maxSpeed: 1.8 });
  }
  const props = [];
  if (row.prop) {
    props.push({ id: 'p', asset: row.prop, pos: [0.4, row.prop === 'ball' ? 0 : 0.9, 0.5], track: [] });
    clip.target = { prop: 'p' };
  }
  const scene = { schema: 'globloani.scene/1', meta: { id: 'impact', motion: 2, fps: 24, duration: dur + 0.8, width: 360, height: 640 }, background: null, environment: {}, camera: { shots: [{ t0: 0, t1: dur + 0.8, preset: 'full_front', subjects: ['a'] }] }, actors, props };
  return createEvaluator(scene, assets[i].masters, assets[i].registry);
}

for (const [char, list] of Object.entries(CATALOG)) {
  const noob = char.endsWith('NOOB');
  for (const row of list) {
    const [a, b] = [run(0, char, row), run(1, char, row)];
    const diff = { upperDeg: 0, rootM: 0, footM: 0, handM: 0 };
    let kneeMin = 0, kneeMax = 0, low = 0;
    for (let f = 0; f < a.frames; f++) {
      const x = a.frame(f).actors.a, y = b.frame(f).actors.a;
      for (const [name, n] of Object.entries(x.nodes)) {
        if (/_(hip|foot)_[LR]$/.test(name) && noob) continue;
        if (/_root$/.test(name)) { diff.rootM = Math.max(diff.rootM, ...n.p.map((v, k) => Math.abs(v - y.nodes[name].p[k]))); continue; }
        const q = new Quaternion(...n.q).angleTo(new Quaternion(...y.nodes[name].q)) * 180 / Math.PI;
        diff.upperDeg = Math.max(diff.upperDeg, q);
      }
      for (const p of assets[1].masters.characters[noob ? 'noob' : 'gubby'].parts) {
        const m = /_m_(foot|hand)_([LR])$/.exec(p.name);
        const pts = () => p.points.map((v) => new Vector3(...v).applyMatrix4(y.world[p.joint]));
        if (noob && /_m_(foot|thigh|shin|ankle|pelvis)_/.test(p.name)) low = Math.min(low, ...pts().map((v) => v.y));
        if (!m) continue;
        const centre = (st) => p.points.reduce((s, v) => s.add(new Vector3(...v).applyMatrix4(st.world[p.joint])), new Vector3()).divideScalar(p.points.length);
        const d = centre(x).distanceTo(centre(y));
        diff[`${m[1]}M`] = Math.max(diff[`${m[1]}M`], d);
      }
      if (noob) {
        for (const s of ['L', 'R']) {
          const e = new Euler().setFromQuaternion(new Quaternion(...y.nodes[`NOOB_j_knee_${s}`].q), 'YXZ');
          kneeMin = Math.min(kneeMin, e.x * 180 / Math.PI);
          kneeMax = Math.max(kneeMax, e.x * 180 / Math.PI);
        }
      }
    }
    const same = diff.upperDeg < 0.01 && diff.rootM < 1e-4 && diff.footM < 1e-4 && diff.handM < 1e-4;
    const out = { char: noob ? 'noob' : 'gubby', action: row.id, same, ...Object.fromEntries(Object.entries(diff).map(([k, v]) => [k, +v.toFixed(3)])), ...(noob ? { kneeMaxDeg: +kneeMax.toFixed(0), lowestLegM: +low.toFixed(3) } : {}) };
    rows.push(out);
    if (!noob && !same) fails.push(`${row.id}: 구비가 달라짐`);
    if (noob && kneeMin < -0.5) fails.push(`${row.id}: 무릎 역방향 ${kneeMin.toFixed(1)}°`);
    if (noob && low < -0.012) fails.push(`${row.id}: 다리·발 지면 관통 ${low.toFixed(3)} m`);
  }
}
if (process.argv[2]) writeFileSync(process.argv[2], JSON.stringify({ rows, fails }, null, 1));
console.log('actions', rows.length, 'same', rows.filter((r) => r.same).length, 'changed', rows.filter((r) => !r.same).length);
for (const r of rows.filter((r) => !r.same)) console.log(JSON.stringify(r));
console.log('FAILS', fails.length, fails.join(' | '));
