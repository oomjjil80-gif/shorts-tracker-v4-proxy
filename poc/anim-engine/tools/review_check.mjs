// 영상 검수에서 지적된 4종의 국소 검사(회귀 방지).
//   node tools/review_check.mjs <out.json> [MASTER 버전] [엔진 폴더(기본: engine)]
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Quaternion, Vector3 } from 'three';
import { BACK, SEAT, segments } from './review_scenes.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const [out, version = '1.3.0-rc1', dir = `${ROOT}engine`] = process.argv.slice(2);
const load = (f) => import(pathToFileURL(resolve(dir, f)).href);
const { createEvaluator } = await load('stage.mjs');
const { loadAssets } = await load('assets.mjs');
const assets = loadAssets({ meta: { motion: 2 }, actors: [{ master: `GA-CHAR-NOOB@${version}` }] });
const master = assets.masters.characters.noob;
const FPS = 24, R2D = 180 / Math.PI;
const mean = (l) => l.reduce((a, b) => a + b, 0) / (l.length || 1);
const R = (x, n = 3) => +x.toFixed(n);

function sample(seg) {
  const ev = createEvaluator(seg.scene, assets.masters, assets.registry);
  return Array.from({ length: ev.frames }, (_, f) => {
    const st = ev.frame(f).actors.a;
    const at = (j, p = [0, 0, 0]) => new Vector3(...p).applyMatrix4(st.world[`NOOB_j_${j}`]);
    const up = at('torso', [0, 0.5, 0]).sub(at('torso'));
    const feet = {};
    let low = Infinity;
    for (const p of master.parts) {
      const leg = /_m_(foot|thigh|shin|ankle|pelvis)_([LR])$/.exec(p.name);
      if (!leg) continue;
      const pts = p.points.map((v) => new Vector3(...v).applyMatrix4(st.world[p.joint]));
      low = Math.min(low, ...pts.map((v) => v.y));
      if (leg[1] === 'foot') feet[leg[2]] = { low: Math.min(...pts.map((v) => v.y)), x: mean(pts.map((v) => v.x)), pts };
    }
    const knee = ['L', 'R'].map((s) => { const q = new Quaternion(...st.nodes[`NOOB_j_knee_${s}`].q); return 2 * Math.atan2(q.x, q.w) * R2D; });
    return { t: f / FPS, pelvis: at('body'), hand: { L: at('wrist_L').x - at('body').x, R: at('wrist_R').x - at('body').x }, feet, low, knee, lean: Math.atan2(up.x, up.y) * R2D, root: st.nodes.NOOB_j_root.p };
  });
}

const common = (fr) => {
  let slide = 0;
  for (let f = 1; f < fr.length; f++) {
    for (const s of ['L', 'R']) {
      let d = Infinity;
      fr[f - 1].feet[s].pts.forEach((p, i) => { const q = fr[f].feet[s].pts[i]; if (p.y < 0.012 && q.y < 0.012) d = Math.min(d, Math.hypot(q.x - p.x, q.z - p.z)); });
      if (d !== Infinity) slide = Math.max(slide, d);
    }
  }
  return { slideM: R(slide), penetrationM: R(Math.max(0, -Math.min(...fr.map((x) => x.low)))), kneeMinDeg: R(Math.min(...fr.flatMap((x) => x.knee)), 1) };
};
// 착지 횟수/초: 발이 떠 있다가(2 cm) 닿는 순간
const cadence = (fr, a, b) => {
  const hits = [];
  for (const s of ['L', 'R']) {
    let air = false;
    for (const x of fr) {
      if (x.feet[s].low > 0.02) air = true;
      else if (air && x.feet[s].low < 0.012) { air = false; if (x.t >= a && x.t <= b) hits.push(x.t); }
    }
  }
  hits.sort((x, y) => x - y);
  return hits.length > 1 ? (hits.length - 1) / (hits[hits.length - 1] - hits[0]) : 0;
};
const flight = (fr, a, b) => { const w = fr.filter((x) => x.t >= a && x.t <= b); return w.filter((x) => x.feet.L.low > 0.02 && x.feet.R.low > 0.02).length / w.length; };
const window = (fr, a, b) => fr.filter((x) => x.t >= a && x.t <= b);
// 지지발보다 골반이 앞선 거리(m): 무게중심 위치
const ahead = (fr, a, b) => mean(window(fr, a, b).flatMap((x) => ['L', 'R'].filter((s) => x.feet[s].low < 0.012).map((s) => x.pelvis.x - x.feet[s].x)));
const corr = (a, b) => { const ma = mean(a), mb = mean(b); const c = a.reduce((m, v, i) => m + (v - ma) * (b[i] - mb), 0); return c / Math.sqrt(a.reduce((m, v) => m + (v - ma) ** 2, 0) * b.reduce((m, v) => m + (v - mb) ** 2, 0)); };
const cross = (fr, a, b) => { const w = window(fr, a, b); return R(Math.min(corr(w.map((x) => x.hand.L), w.map((x) => x.feet.R.x - x.pelvis.x)), corr(w.map((x) => x.hand.R), w.map((x) => x.feet.L.x - x.pelvis.x))), 2); };
const first = (fr, test) => fr.find(test)?.t ?? Infinity;

const results = {}, fails = [];
const need = (id, name, ok, value) => { if (!ok) fails.push(`${id}: ${name} (${value})`); };
for (const seg of segments(version)) {
  const fr = sample(seg), id = seg.id, m = common(fr);
  if (id === 'walk') {
    Object.assign(m, { normalStepsPerS: R(cadence(fr, 1.2, 4.4), 2), fastStepsPerS: R(cadence(fr, 5.0, 7.4), 2), flight: R(flight(fr, 0.5, 7.5)), crossCorr: cross(fr, 1.2, 4.4), lean: R(mean(window(fr, 2, 4).map((x) => x.lean)), 1) });
    need(id, '보통 걷기 1.6~2.2 걸음/초', m.normalStepsPerS >= 1.6 && m.normalStepsPerS <= 2.2, m.normalStepsPerS);
    need(id, '빠른 걷기가 더 잦음', m.fastStepsPerS > m.normalStepsPerS + 0.3, m.fastStepsPerS);
    need(id, '걷기는 뜨는 구간 없음', m.flight === 0, m.flight);
    need(id, '팔·다리 교차', m.crossCorr >= 0.8, m.crossCorr);
  }
  if (id === 'run') {
    Object.assign(m, { stepsPerS: R(cadence(fr, 1.5, 3.7), 2), flight: R(flight(fr, 1.4, 3.6)), crossCorr: cross(fr, 1.5, 3.6),
      leanStart: R(Math.max(...window(fr, 0.75, 1.3).map((x) => x.lean)), 1), leanSteady: R(mean(window(fr, 2.2, 3.5).map((x) => x.lean)), 1), leanStop: R(Math.min(...window(fr, 3.75, 4.6).map((x) => x.lean)), 1),
      aheadStartM: R(ahead(fr, 0.8, 1.35)), aheadSteadyM: R(ahead(fr, 2.0, 3.6)), aheadStopM: R(ahead(fr, 3.8, 4.25)) });
    need(id, '공중 구간 20% 이상', m.flight >= 0.2, m.flight);
    need(id, '출발 때 전방 기울기가 더 큼', m.leanStart > m.leanSteady + 3 && m.leanSteady >= 7, `${m.leanStart}/${m.leanSteady}`);
    need(id, '멈출 때 뒤로 복귀', m.leanStop < m.leanSteady - 8, m.leanStop);
    need(id, '출발 때 골반이 지지발 앞', m.aheadStartM >= 0.08, m.aheadStartM);
    need(id, '감속 때 지지발이 골반 앞', m.aheadStopM <= 0, m.aheadStopM);
    need(id, '팔·다리 교차', m.crossCorr >= 0.8, m.crossCorr);
  }
  if (id === 'sit' || id === 'stand') {
    const lows = fr.map((x) => x.pelvis.y), top = Math.max(...lows), bottom = Math.min(...lows);
    const xs = fr.map((x) => x.pelvis.x);
    const feetMove = Math.max(...['L', 'R'].map((s) => Math.max(...fr.map((x) => Math.abs(x.feet[s].x - fr[0].feet[s].x)))));
    Object.assign(m, { pelvisBackM: R(Math.max(...xs) - Math.min(...xs)), pelvisDropM: R(top - bottom), feetMoveM: R(feetMove), maxLeanDeg: R(Math.max(...fr.map((x) => x.lean)), 1) });
    need(id, '골반이 뒤로 25 cm 이상', m.pelvisBackM >= 0.25, m.pelvisBackM);
    need(id, '골반 높이 변화 25 cm 이상', m.pelvisDropM >= 0.25, m.pelvisDropM);
    need(id, '발은 제자리', m.feetMoveM <= 0.02, m.feetMoveM);
    need(id, '상체 숙임 25° 이상', m.maxLeanDeg >= 25, m.maxLeanDeg);
    if (id === 'sit') {
      const lean = first(fr, (x) => x.t >= 0.6 && x.lean > 10), half = first(fr, (x) => x.t >= 0.6 && x.pelvis.y < (top + bottom) / 2);
      Object.assign(m, { leanBeforeHalfDropS: R(half - lean, 2), endHipY: R(fr[fr.length - 1].pelvis.y) });
      need(id, '숙임이 하강보다 먼저', m.leanBeforeHalfDropS >= 0.2, m.leanBeforeHalfDropS);
    } else {
      const lean = first(fr, (x) => x.t >= 1.0 && x.lean > 20), lift = first(fr, (x) => x.t >= 1.0 && x.pelvis.y > bottom + 0.04);
      Object.assign(m, { leanBeforeLiftS: R(lift - lean, 2) });
      need(id, '상체를 먼저 숙인 뒤 엉덩이를 듦', m.leanBeforeLiftS >= 0.2, m.leanBeforeLiftS);
    }
  }
  need(id, '발 미끄러짐 3 cm/프레임 이하', m.slideM <= 0.03, m.slideM);
  need(id, '다리 지면 관통 12 mm 이하', m.penetrationM <= 0.012, m.penetrationM);
  need(id, '무릎 역방향 없음', m.kneeMinDeg >= -0.5, m.kneeMinDeg);
  results[id] = m;
}
writeFileSync(out, JSON.stringify({ master: version, seatM: SEAT, backM: BACK, results, fails }, null, 1));
for (const [k, v] of Object.entries(results)) console.log(k.padEnd(6), JSON.stringify(v));
console.log('FAILS', fails.length); for (const x of fails) console.log(' ', x);
