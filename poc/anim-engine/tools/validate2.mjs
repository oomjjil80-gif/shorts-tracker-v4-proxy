// motion 2 전 프레임 검사: node tools/validate2.mjs <scene.json...> [--json out.json]
//  발 미끄러짐 · 관절 급회전 · 순간이동 · 가구 관통 · 벽 통과 · 손 접촉 오차 · 화면 이탈 · 이동 영역
import { readFileSync, writeFileSync } from 'node:fs';
import { Matrix4, PerspectiveCamera, Quaternion, Vector3 } from 'three';
import { createEvaluator, propPoint } from '../engine/stage.mjs';
import { loadAssets } from '../engine/assets.mjs';

const args = process.argv.slice(2);
const jsonAt = args.indexOf('--json');
const outFile = jsonAt >= 0 ? args.splice(jsonAt, 2)[1] : null;
const R = (x, n = 3) => +x.toFixed(n);
const deg = (a, b) => (2 * Math.acos(Math.min(1, Math.abs(a.reduce((s, x, i) => s + x * b[i], 0)))) * 180) / Math.PI;
const spans = (xs) => xs.reduce((o, x) => { const l = o.at(-1); if (l && x === l[1] + 1) l[1] = x; else o.push([x, x]); return o; }, []);

function check(file) {
  const scene = JSON.parse(readFileSync(file));
  const assets = loadAssets(scene);
  const ev = createEvaluator(scene, assets.masters, assets.registry);
  const { registry, chars, background: bg } = ev;
  const cam = new PerspectiveCamera(30, scene.meta.width / scene.meta.height, 0.1, 200);
  const rep = {};
  for (const a of scene.actors) rep[a.id] = { maxJointDegPerFrame: 0, maxBodyStepM: 0, footSlideM: [], turnSlideM: [], maxFurnitureDepthM: 0, furnitureFrames: {}, wallFrames: [], outOfWalk: 0, minOnScreen: 1, offScreen: [] };
  const propStep = {};
  const camJumps = [];
  let prev = null;
  for (let f = 0; f < ev.frames; f++) {
    const fr = ev.frame(f);
    cam.fov = fr.camera.fov;
    cam.position.set(...fr.camera.pos);
    cam.lookAt(...fr.camera.target);
    cam.updateMatrixWorld();
    cam.updateProjectionMatrix();
    for (const [id, st] of Object.entries(fr.actors)) {
      const r = rep[id], master = chars[id].master, prefix = master.prefix;
      const pts = [];
      for (const part of master.parts) for (const p of part.points) pts.push({ part: part.name, v: new Vector3(...p).applyMatrix4(st.world[part.joint]) });
      const root = st.nodes[`${prefix}_j_root`].p;
      if (bg) {
        const [x0, x1, z0, z1] = bg.walk;
        if (root[0] < x0 - 0.05 || root[0] > x1 + 0.05 || root[2] < z0 - 0.05 || root[2] > z1 + 0.05) r.outOfWalk++;
        for (const w of bg.walls) {
          if (pts.some(({ v }) => v.clone().sub(new Vector3(...w.point)).dot(new Vector3(...w.normal)) < -0.02)) { r.wallFrames.push(f); break; }
        }
      }
      // 가구·소품 충돌 상자 안으로 들어간 정점 (들고 있거나 겨냥 중인 소품 제외)
      const actor = scene.actors.find((a) => a.id === id);
      const T = f / ev.fps;
      const busy = new Set(actor.clips.filter((c) => (c.target?.prop || c.target?.of) && T >= c.t0 - 0.1 && T < c.t1 + 0.35).map((c) => c.target.prop ?? c.target.of));
      for (const [pid, s] of Object.entries(fr.props)) {
        if (!s.visible || busy.has(pid)) continue;
        const prop = ev.props.get(pid), info = registry.props[prop.asset];
        if (prop.track.some((e) => e.attach?.actor === id && T >= e.t0 - 0.15 && T < e.t1 + 0.4)) continue;
        const inv = new Matrix4().compose(new Vector3(...s.p), new Quaternion(...s.q), new Vector3(1, 1, 1)).invert();
        const boxes = info.collision.map((b) => b);
        let depth = 0;
        for (const { v } of pts) {
          const q = v.clone().applyMatrix4(inv);
          for (const [lo, hi] of boxes) {
            const d = Math.min(q.x - lo[0], hi[0] - q.x, q.y - lo[1], hi[1] - q.y, q.z - lo[2], hi[2] - q.z);
            depth = Math.max(depth, d);
          }
        }
        if (depth > r.maxFurnitureDepthM) r.maxFurnitureDepthM = depth;
        if (depth > 0.04) { (r.furnitureFrames[pid] ??= []).push(f); (r.furnitureDepth ??= {})[pid] = Math.max(r.furnitureDepth?.[pid] ?? 0, R(depth)); }
      }
      // 화면 안 비율 (이 컷의 대상인 경우, 컷의 범위만)
      if (fr.camera.subjects?.includes(id)) {
        const re = fr.camera.part === 'head' ? /_m_(head|eyes|mouth)/ : fr.camera.part === 'upper' ? /_m_(head|eyes|mouth|torso|body)/ : /./;
        const sel = pts.filter((p) => re.test(p.part));
        const on = sel.filter(({ v }) => { const n = v.clone().project(cam); return Math.abs(n.x) <= 1 && Math.abs(n.y) <= 1 && n.z < 1; }).length;
        const ratio = on / sel.length;
        r.minOnScreen = Math.min(r.minOnScreen, ratio);
        if (ratio < 0.95) r.offScreen.push(f);
      }
      if (prev) {
        const was = prev.actors[id];
        for (const j of master.joints.slice(1)) { const d = deg(st.nodes[j.name].q, was.nodes[j.name].q); if (d > r.maxJointDegPerFrame) { r.maxJointDegPerFrame = d; r.maxJointAt = `${j.short}@${R(T, 2)}s`; } }
        const body = st.world[`${prefix}_j_body`], wb = was.world[`${prefix}_j_body`];
        r.maxBodyStepM = Math.max(r.maxBodyStepM, new Vector3().setFromMatrixPosition(body).distanceTo(new Vector3().setFromMatrixPosition(wb)));
        // 발 미끄러짐: 걷는 동안 바닥에 가장 가까운 발바닥의 수평 이동량
        const walking = actor.clips.some((c) => c.action === 'walk' && T >= c.t0 + 0.2 && T < c.t1 - 0.15);
        if (walking && st.speed > 0.25) {
          const feet = prefix === 'NOOB' ? ['foot_L', 'foot_R'] : ['leg_FL', 'leg_FR', 'leg_BL', 'leg_BR'];
          let best = null;
          for (const s of feet) {
            const part = master.parts.find((p) => p.joint === `${prefix}_j_${s}`);
            const low = [...part.points].sort((a, b) => a[1] - b[1]).slice(0, 12);
            const c = low.reduce((a, p) => a.add(new Vector3(...p)), new Vector3()).divideScalar(low.length);
            const now = c.clone().applyMatrix4(st.world[part.joint]), before = c.clone().applyMatrix4(was.world[part.joint]);
            const h = Math.max(now.y, before.y), slide = Math.hypot(now.x - before.x, now.z - before.z);
            if (!best || h < best.h - 0.004 || (Math.abs(h - best.h) <= 0.004 && slide < best.slide)) best = { h, slide };
          }
          // 방향을 도는 프레임은 발이 돌 수밖에 없어 따로 집계한다
          (Math.abs(((st.yaw - was.yaw + 540) % 360) - 180) < 3 ? r.footSlideM : r.turnSlideM).push([best.slide, st.speed / ev.fps]);
        }
      }
    }
    if (prev) {
      for (const [pid, s] of Object.entries(fr.props)) {
        const was = prev.props[pid];
        if (s.visible && was.visible) {
          const d = Math.hypot(...s.p.map((v, i) => v - was.p[i]));
          if (d > (propStep[pid]?.[0] ?? 0)) propStep[pid] = [d, f];
        }
      }
      const cut = scene.camera.shots.some((s) => s.t0 > (f - 1) / ev.fps + 1e-6 && s.t0 <= f / ev.fps + 1e-6);
      if (!cut && fr.camera.preset !== 'snap_zoom' && prev.camera.preset === fr.camera.preset && String(prev.camera.subjects) === String(fr.camera.subjects)) {
        const d = Math.hypot(...fr.camera.pos.map((v, i) => v - prev.camera.pos[i]));
        if (d > 0.45) camJumps.push([f, R(d)]);
      }
    }
    prev = fr;
  }
  // 손 접촉 오차: 잡기 순간의 손 중심과 목표 지점 거리
  const contacts = [];
  for (const actor of scene.actors) {
    for (const c of actor.clips) {
      if (!c.target?.prop) continue; // 지점 목표(내려놓기)는 놓은 위치가 곧 목표
      const f = Math.round((c.t0 + (c.contact ?? 0.5) * (c.t1 - c.t0)) * ev.fps);
      const fr = ev.frame(f), st = fr.actors[actor.id], master = chars[actor.id].master, an = chars[actor.id].anchors;
      const s = fr.props[c.target.prop], prop = ev.props.get(c.target.prop), info = registry.props[prop.asset];
      const sides = c.hand === 'both' ? ['L', 'R'] : [c.hand ?? 'R'];
      for (const side of sides) {
        const hp = an.hand[side].clone().applyMatrix4(st.world[`${master.prefix}_j_wrist_${side}`]);
        let goal;
        if (c.hand === 'both') {
          const yaw = (st.yaw * Math.PI) / 180;
          goal = new Vector3(...s.p).add(new Vector3(Math.cos(yaw), 0, -Math.sin(yaw)).multiplyScalar((side === 'L' ? 1 : -1) * (info.size[0] / 2 + 0.01))).add(new Vector3(0, 0.06, 0));
        } else goal = propPoint(info, s, info.grip ?? [0, info.size[1] / 2, 0], true);
        contacts.push({ actor: actor.id, action: c.action, prop: c.target.prop, hand: side, t: R(f / ev.fps, 2), errorM: R(hp.distanceTo(goal)) });
      }
    }
  }
  const actors = Object.fromEntries(Object.entries(rep).map(([id, r]) => {
    const slide = r.footSlideM;
    const move = slide.reduce((a, x) => a + x[1], 0);
    return [id, {
      maxJointDegPerFrame: R(r.maxJointDegPerFrame, 1), maxJointAt: r.maxJointAt, maxBodyStepM: R(r.maxBodyStepM),
      footSlideRatio: slide.length ? R(slide.reduce((a, x) => a + x[0], 0) / move, 2) : null, walkFrames: slide.length, turningWalkFrames: r.turnSlideM.length,
      maxFurnitureDepthM: R(r.maxFurnitureDepthM), furnitureDepthM: r.furnitureDepth ?? {}, furnitureFrames: Object.fromEntries(Object.entries(r.furnitureFrames).map(([k, v]) => [k, spans(v)])),
      wallFrames: spans(r.wallFrames), framesOutsideWalk: r.outOfWalk, minOnScreen: R(r.minOnScreen, 2), offScreen: spans(r.offScreen),
    }];
  }));
  return {
    scene: scene.meta.id, frames: ev.frames, actors, contacts,
    maxPropStepM: Object.fromEntries(Object.entries(propStep).filter(([, v]) => v[0] > 0.12).map(([k, v]) => [k, { m: R(v[0]), frame: v[1] }])),
    cameraJumps: camJumps.slice(0, 8),
  };
}

const results = args.map(check);
if (outFile) writeFileSync(outFile, JSON.stringify(results, null, 1));
for (const r of results) console.log(JSON.stringify(r));
