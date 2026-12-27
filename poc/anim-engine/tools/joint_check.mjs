// 관절 연동 검수: 검수 장면 전 프레임의 관절 범위·접지·미끄러짐·무게중심·관통·급변.
//   node tools/joint_check.mjs [MASTER 버전] [out.json]
import { writeFileSync } from 'node:fs';
import { Euler, Quaternion, Vector3 } from 'three';
import { createEvaluator } from '../engine/stage.mjs';
import { loadAssets } from '../engine/assets.mjs';
import { segments } from './motion_scenes.mjs';

const version = process.argv[2] ?? '1.2.0-rc1';
const assets = loadAssets({ meta: { motion: 2 }, actors: [{ master: `GA-CHAR-NOOB@${version}` }] });
const master = assets.masters.characters.noob;
const R2D = 180 / Math.PI;
const COM = { torso: 0.42, head: 0.2, thigh: 0.09, shin: 0.06, foot: 0.02, upperarm: 0.03, forearm: 0.02, hand: 0.01 };
const results = {}, fails = [];
let sideways;

for (const seg of segments(version, 90, [360, 640])) {
  const ev = createEvaluator(seg.scene, assets.masters, assets.registry);
  const range = { knee: [999, -999], hip: [999, -999], ankle: [999, -999] };
  const track = (k, v) => { range[k] = [Math.min(range[k][0], v), Math.max(range[k][1], v)]; };
  let floor = { depth: 0 }, solid = { depth: 0 }, slide = { max: 0 }, jump = { deg: 0 }, move = { m: 0 }, com = { out: 0 };
  let prev = null;
  sideways = new Set();
  const along = (v) => v.x * seg.fwd[0] + v.z * seg.fwd[1];
  const side = (v) => v.x * seg.fwd[1] - v.z * seg.fwd[0];
  const surface = (v) => seg.solids.filter((s) => s.name.startsWith('step') && along(v) >= s.along[0] && along(v) <= s.along[1]).reduce((m, s) => Math.max(m, s.y[1]), 0);
  for (let f = 0; f < ev.frames; f++) {
    const st = ev.frame(f).actors.a;
    const parts = {};
    for (const p of master.parts) {
      if (/_m_(eyes|mouth)$/.test(p.name)) continue;
      parts[p.name.replace('NOOB_m_', '')] = p.points.map((v) => new Vector3(...v).applyMatrix4(st.world[p.joint]));
    }
    for (const s of ['L', 'R']) {
      const e = (j) => new Euler().setFromQuaternion(new Quaternion(...st.nodes[`NOOB_j_${j}_${s}`].q), 'YXZ');
      const [qx, qy, qz, qw] = st.nodes[`NOOB_j_knee_${s}`].q; // 오일러 분해는 90° 넘는 굽힘을 잘못 읽는다
      track('knee', 2 * Math.atan2(qx, qw) * R2D);
      if (Math.hypot(qy, qz) > 0.005) sideways.add(f);
      // 고관절 굽힘: 허벅지 축이 골반 기준 수직 아래에서 앞으로 든 각
      const d = new Vector3(0, -1, 0).applyQuaternion(new Quaternion(...st.nodes[`NOOB_j_hip_${s}`].q));
      track('hip', Math.atan2(d.z, -d.y) * R2D);
      track('ankle', e('foot').x * R2D);
    }
    for (const [name, pts] of Object.entries(parts)) {
      for (const v of pts) {
        const under = surface(v);
        if (-v.y > floor.depth) floor = { depth: -v.y, f, part: name };
        // 계단·의자 안으로 들어간 깊이(가장 가까운 면까지)
        for (const s of seg.solids) {
          const a = along(v), w = side(v);
          const depth = Math.min(a - s.along[0], s.along[1] - a, v.y - s.y[0] + (s.y[0] === 0 ? 9 : 0), s.y[1] - v.y, s.side - Math.abs(w));
          if (depth > solid.depth) solid = { depth, f, part: name, solid: s.name };
        }
        void under;
      }
    }
    // 디딘 발의 수평 이동(같은 접점이 두 프레임 모두 지지면에 닿아 있을 때 가장 덜 움직인 점)
    const feet = { L: parts.foot_L, R: parts.foot_R };
    if (prev) {
      for (const s of ['L', 'R']) {
        let best = null;
        feet[s].forEach((v, i) => {
          const u = prev.feet[s][i];
          if (v.y - surface(v) < 0.01 && u.y - surface(u) < 0.01) {
            const d = Math.hypot(v.x - u.x, v.z - u.z);
            if (best === null || d < best) best = d;
          }
        });
        if (best !== null && best > slide.max) slide = { max: best, f, foot: s };
      }
      for (const [name, n] of Object.entries(st.nodes)) {
        if (name.endsWith('_root')) continue;
        const deg = new Quaternion(...n.q).angleTo(new Quaternion(...prev.nodes[name].q)) * R2D;
        if (deg > jump.deg) jump = { deg, f, joint: name.replace('NOOB_j_', '') };
      }
      const body = (x) => new Vector3().setFromMatrixPosition(x.world.NOOB_j_body);
      const step = body(st).distanceTo(body(prev.st));
      if (step > move.m) move = { m: step, f };
      // 무게중심: 두 발이 바닥에 있고 거의 멈춰 있을 때, 발바닥 범위를 앞뒤로 벗어난 거리
      const planted = ['L', 'R'].every((s) => Math.min(...feet[s].map((v) => v.y - surface(v))) < 0.015);
      const onSeat = seg.id.startsWith('sit') || seg.id === 'fall';
      if (planted && !onSeat && step < 0.006) {
        let z = 0, w = 0;
        for (const [name, pts] of Object.entries(parts)) {
          const k = COM[name.replace(/_[LR]$/, '')] ?? 0;
          z += k * pts.reduce((m, v) => m + along(v), 0) / pts.length;
          w += k;
        }
        const soles = [...feet.L, ...feet.R].map(along);
        const out = Math.max(Math.min(...soles) - z / w, z / w - Math.max(...soles), 0);
        if (out > com.out) com = { out, f };
      }
    }
    prev = { feet, nodes: st.nodes, world: st.world, st };
  }
  const R = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'number' ? +v.toFixed(3) : v]));
  results[seg.id] = {
    frames: ev.frames,
    kneeDeg: range.knee.map((v) => +v.toFixed(0)), hipFlexDeg: range.hip.map((v) => +v.toFixed(0)), ankleDeg: range.ankle.map((v) => +v.toFixed(0)),
    floor: R(floor), solid: R(solid), slide: R(slide), jointStep: R(jump), bodyStep: R(move), comOut: R(com),
  };
  const bad = (m) => fails.push(`${seg.id}: ${m}`);
  if (sideways.size) bad(`무릎이 옆으로 꺾임 ${sideways.size}프레임`);
  if (range.knee[0] < -0.5) bad(`무릎 역방향 ${range.knee[0].toFixed(1)}°`);
  if (range.knee[1] > 135) bad(`무릎 과굴곡 ${range.knee[1].toFixed(0)}°`);
  if (range.hip[0] < -80 || range.hip[1] > 150) bad(`고관절 범위 ${range.hip.map((v) => v.toFixed(0))}`);
  if (range.ankle[0] < -75 || range.ankle[1] > 75) bad(`발목 범위 ${range.ankle.map((v) => v.toFixed(0))}`);
  // 정강이 밑면은 발목보다 아래까지 내려와, 기울면 밑모서리가 지면 아래에 가려진다(형상 한계). 그 부위만 5 cm 까지 허용
  const hidden = (x) => (/^shin/.test(x.part ?? '') ? 0.05 : 0);
  if (floor.depth > Math.max(0.02, hidden(floor))) bad(`바닥 관통 ${floor.depth.toFixed(3)} m ${floor.part} f${floor.f}`);
  if (solid.depth > Math.max(0.03, hidden(solid))) bad(`${solid.solid} 관통 ${solid.depth.toFixed(3)} m ${solid.part} f${solid.f}`);
  if (slide.max > 0.025) bad(`발 미끄러짐 ${slide.max.toFixed(3)} m/프레임 ${slide.foot} f${slide.f}`);
  // 낙하 구간은 한 프레임 이동이 크다
  if (move.m > (seg.id === 'fall' ? 0.16 : 0.09) && !['jump', 'land', 'speed'].includes(seg.id)) bad(`골반 급변 ${move.m.toFixed(3)} m f${move.f}`);
  if (com.out > 0.04) bad(`무게중심 발 범위 밖 ${com.out.toFixed(3)} m f${com.f}`);
}
if (process.argv[3]) writeFileSync(process.argv[3], JSON.stringify({ master: version, results, fails }, null, 1));
for (const [k, v] of Object.entries(results)) console.log(k.padEnd(10), JSON.stringify(v));
console.log('FAILS', fails.length, fails.join(' | '));
