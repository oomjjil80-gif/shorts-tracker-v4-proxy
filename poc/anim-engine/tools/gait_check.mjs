// 뉴비 보행 검사: 팔·다리 위상, 무릎 굽힘(역방향 꺾임), 디딘 발 미끄러짐, 지면 관통·뜸.
//   node tools/gait_check.mjs <MASTER 버전> [out.json]
import { writeFileSync } from 'node:fs';
import { Euler, Quaternion, Vector3 } from 'three';
import { createEvaluator } from '../engine/stage.mjs';
import { loadAssets } from '../engine/assets.mjs';

const version = process.argv[2] ?? '1.2.0-rc1';
const assets = loadAssets({ actors: [{ master: `GA-CHAR-NOOB@${version}` }], meta: { motion: 2 } });
const master = assets.masters.characters.noob;
const part = (n) => master.parts.find((p) => p.name === `NOOB_m_${n}`);
const knees = master.joints.some((j) => j.short === 'knee_L');
const R = (x, n = 3) => +x.toFixed(n);
const corr = (a, b) => {
  const m = (v) => v.reduce((s, x) => s + x, 0) / v.length;
  const ma = m(a), mb = m(b);
  let ab = 0, aa = 0, bb = 0;
  a.forEach((x, i) => { ab += (x - ma) * (b[i] - mb); aa += (x - ma) ** 2; bb += (b[i] - mb) ** 2; });
  return ab / Math.sqrt(aa * bb);
};

const CASES = [['slow', 'walk', 0.5], ['normal', 'walk', 1.2], ['fast', 'walk', 2.0], ['run', 'run', 3.2]];
const result = { master: version, knees, cases: {}, fails: [] };
for (const [name, action, speed] of CASES) {
  const seconds = 4;
  const scene = {
    schema: 'globloani.scene/1', meta: { id: `gait_${name}`, motion: 2, fps: 24, duration: seconds, width: 360, height: 640 }, background: null, environment: {},
    camera: { shots: [{ t0: 0, t1: seconds, preset: 'follow', subjects: ['a'] }] },
    actors: [{ id: 'a', master: `GA-CHAR-NOOB@${version}`, start: { pos: [0, 0], yaw: 90 }, clips: [{ action, t0: 0, t1: seconds, to: [speed * seconds, 0], ease: 'linear' }] }], props: [],
  };
  const ev = createEvaluator(scene, assets.masters, assets.registry);
  const s = { handL: [], handR: [], footL: [], footR: [] };
  const knee = { L: [], R: [] };
  let slide = 0, travel = 0, penetration = 0, float = 0, prev = null;
  for (let f = 12; f < ev.frames - 2; f++) { // 시작·끝 섞임 구간 제외
    const st = ev.frame(f).actors.a;
    const root = new Vector3(...st.nodes.NOOB_j_root.p);
    const fwd = new Vector3(1, 0, 0); // yaw 90°
    const world = (p) => p.points.map((v) => new Vector3(...v).applyMatrix4(st.world[p.joint]));
    const center = (pts) => pts.reduce((a, v) => a.add(v), new Vector3()).divideScalar(pts.length);
    const feet = {};
    for (const side of ['L', 'R']) {
      s[`hand${side}`].push(center(world(part(`hand_${side}`))).sub(root).dot(fwd));
      feet[side] = world(part(`foot_${side}`));
      s[`foot${side}`].push(center(feet[side]).sub(root).dot(fwd));
      if (knees) {
        const e = new Euler().setFromQuaternion(new Quaternion(...st.nodes[`NOOB_j_knee_${side}`].q), 'YXZ');
        knee[side].push((e.x * 180) / Math.PI);
      }
    }
    const low = Math.min(...[...feet.L, ...feet.R].map((v) => v.y));
    penetration = Math.max(penetration, -low);
    if (action === 'walk') float = Math.max(float, low);
    if (prev) {
      // 두 프레임 모두 바닥에 닿은 발 정점의 수평 이동 = 미끄러짐. 발마다 가장 덜 움직인 접촉점을 본다(구름 접촉)
      let best = null;
      for (const side of ['L', 'R']) {
        feet[side].forEach((v, i) => {
          if (v.y < 0.012 && prev[side][i].y < 0.012) {
            const d = Math.hypot(v.x - prev[side][i].x, v.z - prev[side][i].z);
            if (best === null || d < best) best = d;
          }
        });
      }
      if (best !== null) { slide += best; travel += speed / ev.fps; }
    }
    prev = feet;
  }
  const row = {
    action, speed, frames: s.handL.length,
    phase: { handL_footR: R(corr(s.handL, s.footR), 2), handR_footL: R(corr(s.handR, s.footL), 2), handL_footL: R(corr(s.handL, s.footL), 2), handR_footR: R(corr(s.handR, s.footR), 2) },
    kneeDeg: knees ? { min: R(Math.min(...knee.L, ...knee.R), 1), max: R(Math.max(...knee.L, ...knee.R), 1) } : null,
    slideRatio: travel ? R(slide / travel) : null, penetrationM: R(penetration), floatM: action === 'walk' ? R(float) : null,
  };
  result.cases[name] = row;
  const bad = (m) => result.fails.push(`${name}: ${m}`);
  if (row.phase.handL_footR < 0.8 || row.phase.handR_footL < 0.8 || row.phase.handL_footL > -0.8 || row.phase.handR_footR > -0.8) bad(`팔·다리 교차 아님 ${JSON.stringify(row.phase)}`);
  if (!knees) bad('무릎 관절 없음');
  else {
    if (row.kneeDeg.min < -0.5) bad(`무릎 역방향 ${row.kneeDeg.min}°`);
    if (row.kneeDeg.max < 45) bad(`무릎 굽힘 부족 ${row.kneeDeg.max}°`);
    if (row.kneeDeg.max > 130) bad(`무릎 과굴곡 ${row.kneeDeg.max}°`);
  }
  if (row.slideRatio === null || row.slideRatio > 0.1) bad(`발 미끄러짐 ${row.slideRatio}`);
  if (row.penetrationM > 0.008) bad(`지면 관통 ${row.penetrationM} m`);
  if (row.floatM > 0.012) bad(`디딘 발 뜸 ${row.floatM} m`);
}
if (process.argv[3]) writeFileSync(process.argv[3], JSON.stringify(result, null, 1));
for (const [k, v] of Object.entries(result.cases)) console.log(k.padEnd(7), JSON.stringify(v));
console.log('FAILS', result.fails.length, result.fails.join(' | '));
