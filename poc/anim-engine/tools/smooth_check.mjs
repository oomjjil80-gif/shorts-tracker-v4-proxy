// 연속성 검사: 프레임별 관절 속도·가속도·위치 변화·발 접지·급회전. 수정 전 엔진에도 같은 기준을 쓴다.
//   node tools/smooth_check.mjs <out.json> [MASTER 버전] [엔진 폴더(기본: engine)]
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Quaternion, Vector3 } from 'three';
import { segments } from './flow_scenes.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const [out, version = '1.3.0-rc1', dir = `${ROOT}engine`] = process.argv.slice(2);
const load = (f) => import(pathToFileURL(resolve(dir, f)).href);
const { createEvaluator } = await load('stage.mjs');
const { loadAssets } = await load('assets.mjs');
const assets = loadAssets({ meta: { motion: 2 }, actors: [{ master: `GA-CHAR-NOOB@${version}` }] });
const master = assets.masters.characters.noob;
const FPS = 24, R2D = 180 / Math.PI;
const JOINTS = ['torso', 'head', 'shoulder_L', 'shoulder_R', 'elbow_L', 'elbow_R', 'hip_L', 'hip_R', 'knee_L', 'knee_R'];
// 자세를 대표하는 점 (관절, 그 관절 좌표)
const POINTS = { head: ['head', [0, 0.25, 0]], handL: ['wrist_L', [0, -0.1, 0]], handR: ['wrist_R', [0, -0.1, 0]], kneeL: ['knee_L', [0, 0, 0]], kneeR: ['knee_R', [0, 0, 0]],
  footL: ['foot_L', [0, 0, 0]], footR: ['foot_R', [0, 0, 0]], pelvis: ['body', [0, 0, 0]] };
const q = (a) => new Quaternion(...a);
const pct = (list, p) => [...list].sort((a, b) => a - b)[Math.floor((list.length - 1) * p)] ?? 0;
const R = (x, n = 3) => +x.toFixed(n);

const results = {};
for (const seg of segments(version)) {
  const ev = createEvaluator(seg.scene, assets.masters, assets.registry);
  const frames = Array.from({ length: ev.frames }, (_, f) => {
    const st = ev.frame(f).actors.a;
    const root = st.nodes.NOOB_j_root.p;
    const pts = Object.fromEntries(Object.entries(POINTS).map(([k, [j, at]]) => [k, new Vector3(...at).applyMatrix4(st.world[`NOOB_j_${j}`])]));
    const rot = Object.fromEntries(JOINTS.map((j) => [j, q(st.nodes[`NOOB_j_${j}`].q)]));
    // 몸 전체의 기울기까지 포함한 관절 회전
    rot.pelvis = q(st.nodes.NOOB_j_root.q).multiply(q(st.nodes.NOOB_j_body.q));
    const feet = {};
    let low = Infinity, lowPart = '';
    for (const p of master.parts) {
      const leg = /_m_(foot|thigh|shin|ankle|pelvis)_([LR])$/.exec(p.name);
      if (!leg) continue;
      const world = p.points.map((v) => new Vector3(...v).applyMatrix4(st.world[p.joint]));
      const min = Math.min(...world.map((v) => v.y));
      if (min < low) { low = min; lowPart = p.name.slice(7); }
      if (leg[1] === 'foot') feet[leg[2]] = { min, pts: world };
    }
    return { root: new Vector3(root[0], 0, root[2]), pts, rot, feet, low, lowPart };
  });

  const n = frames.length;
  const energy = [0], rootV = [0], acc = [0, 0], spin = [0], spinAcc = [0, 0];
  let slide = { max: 0 }, knee = 0, step = { deg: 0 };
  const vel = [];
  for (let f = 1; f < n; f++) {
    const a = frames[f - 1], b = frames[f];
    // 뿌리 이동을 뺀 몸동작의 양(m/s): 걷는 속도에 가려지지 않게
    energy.push(Object.keys(POINTS).reduce((s, k) => s + b.pts[k].clone().sub(b.root).sub(a.pts[k].clone().sub(a.root)).length() * FPS, 0));
    rootV.push(b.root.distanceTo(a.root) * FPS);
    vel.push(Object.fromEntries(Object.keys(POINTS).map((k) => [k, b.pts[k].clone().sub(a.pts[k]).multiplyScalar(FPS)])));
    const deg = Object.fromEntries(Object.keys(b.rot).map((j) => [j, b.rot[j].angleTo(a.rot[j]) * R2D]));
    spin.push(Math.max(...Object.values(deg)) * FPS);
    for (const [j, d] of Object.entries(deg)) if (d > step.deg) step = { deg: d, f, joint: j };
    if (f > 1) {
      acc.push(Math.max(...Object.keys(POINTS).map((k) => vel[f - 1][k].distanceTo(vel[f - 2][k]) * FPS)));
      spinAcc.push(Math.max(...Object.keys(b.rot).map((j) => Math.abs(deg[j] - a.rot[j].angleTo(frames[f - 2].rot[j]) * R2D) * FPS * FPS)));
    }
    // 미끄러짐: 두 프레임 모두 바닥에 닿은 점들 중 가장 덜 움직인 점(뒤꿈치를 드는 구름은 접점이 고정된다)
    for (const s of ['L', 'R']) {
      let d = Infinity;
      a.feet[s].pts.forEach((p, i) => {
        const r = b.feet[s].pts[i];
        if (p.y < 0.012 && r.y < 0.012) d = Math.min(d, Math.hypot(r.x - p.x, r.z - p.z));
      });
      if (d !== Infinity && d > slide.max) slide = { max: d, f, foot: s };
    }
  }
  for (let f = 0; f < n; f++) for (const s of ['L', 'R']) knee = Math.min(knee, 2 * Math.atan2(frames[f].rot[`knee_${s}`].x, frames[f].rot[`knee_${s}`].w) * R2D);

  // 순간 정지: 앞뒤 0.33초 안에는 크게 움직이는데 한 순간(0.25초 이하)만 거의 멈춘 곳
  const W = 8, dips = [];
  let run = null;
  for (let f = 2; f < n; f++) {
    const before = Math.max(...energy.slice(Math.max(1, f - W), f)), after = Math.max(...energy.slice(f + 1, f + 1 + W), 0);
    const peak = Math.min(before, after);
    const low = peak > 1.2 && energy[f] < 0.22 * peak;
    if (low) run = run ?? { f, len: 0 };
    if (low) run.len++;
    else if (run) { if (run.len <= 6) dips.push(run.f); run = null; }
  }
  const floor = frames.reduce((m, x, f) => (x.low < m.y ? { y: x.low, f, part: x.lowPart } : m), { y: 0 });
  results[seg.id] = {
    frames: n,
    stops: { count: dips.length, frames: dips },
    rootSpeedStep: R(Math.max(...rootV.slice(1).map((v, i) => Math.abs(v - rootV[i])))),
    pointAcc: { p95: R(pct(acc.slice(2), 0.95), 1), max: R(Math.max(...acc), 1), f: acc.indexOf(Math.max(...acc)) },
    jointSpeed: { max: R(Math.max(...spin), 0) },
    jointAcc: { p95: R(pct(spinAcc.slice(2), 0.95), 0), max: R(Math.max(...spinAcc), 0) },
    jointStep: { deg: R(step.deg, 1), f: step.f, joint: step.joint },
    slide: { max: R(slide.max), f: slide.f, foot: slide.foot },
    penetration: { m: R(-floor.y), f: floor.f, part: floor.part },
    kneeReverseDeg: R(knee, 1),
  };
}
writeFileSync(out, JSON.stringify({ master: version, engine: dir.replace(ROOT, ''), results }, null, 1));
for (const [k, v] of Object.entries(results)) console.log(k.padEnd(10), JSON.stringify(v));
