// 제작 전 자동 검증: 완성된 연출을 CUT 별로 살펴 고칠 곳을 알려 준다. 렌더하지 않고 계산만 한다(AI 호출 없음).
// level — fix: 고쳐야 한다, review: 사람이 한 번 봐야 한다, info: 알아 둘 것.
import { Vector3 } from 'three';
import { createEvaluator } from '../engine/stage.mjs';
import { motionGrade } from '../engine/director.mjs';
import { FACE_OK, headingTo, inFrame, isCut, project, seen, snapshot } from '../engine/shotplan.mjs';
import { backgroundOf, isStudio, solidBoxes, timeMap } from '../engine/world.mjs';
import { contactReport, LIMIT } from './contact.mjs';
import { isRobot } from '../engine/characters.mjs';
import { isFilm } from '../engine/cinematography.mjs';

export const TIMING = { cutMin: 1, cutMax: 7, total: [15, 25], hook: 2 };
/** 앞선 검수에서 보고된 결함: 이 조합을 쓰면 수치가 통과해도 눈으로 확인하라고 알린다 */
const KNOWN = [
  { when: (s, w) => s.do === 'ride' && w.robot(s.target), message: '로봇에 올라타는 순간 몸이 최대 0.24m 겹칠 수 있습니다' },
  { when: (s, w) => s.do === 'carry' && !w.human(s.target), message: '네발 캐릭터를 안을 때 귀가 얼굴에 최대 0.14m 겹칠 수 있습니다' },
  { when: (s) => ['throw', 'toss'].includes(s.do), message: '던진 직후 공이 손에 최대 0.14m 겹쳐 보일 수 있습니다' },
  { when: (s, w) => w.background('living_room') && ['pursue', 'flee', 'run', 'bump'].includes(s.do), message: '소파 옆을 달려 지날 때 몸이 최대 0.18m 겹칠 수 있습니다' },
];
// 1프레임 렌더 시간(초)과 최대 메모리(GB): 4 vCPU·GPU 없음에서 잰 값. studio 는 studio 화질
export const RENDER_COST = { studio: { seconds: 1.4, gb: 1.75 }, world: { seconds: 1.1, gb: 1.5 }, plain: { seconds: 0.65, gb: 1.2 } };
export const renderCost = (world) => RENDER_COST[isStudio(world) ? 'studio' : world ? 'world' : 'plain'];

const wrap = (a) => (((a % 360) + 540) % 360) - 180;
const r2 = (x) => Math.round(x * 100) / 100;

/** 화면: 주인공의 얼굴이 보이는가, 무엇에 가리는가, 머리 위가 비어 있지 않은가, 가장자리에 잘리지 않는가 */
function viewReport(scene, assets, ev, from, to, step) {
  const aspect = scene.meta.width / scene.meta.height, ids = scene.actors.map((a) => a.id), out = { n: 0, face: {}, hidden: {}, by: {}, top: 0, cropped: 0, edge: 0, inside: {} };
  // 배경의 건물·놓인 물건(잎이 성긴 나무는 세지 않는다): 카메라가 그 안에 들어가거나 등장인물을 모두 가리면 화면을 쓸 수 없다(직접 고른 구도에서 생긴다)
  const { registry } = assets, bg = backgroundOf(scene, registry), move = (v, dx) => [v[0] + dx, v[1], v[2]];
  const boxes = bg ? [
    ...solidBoxes(bg.placements, registry).map((b) => ({ ...b, name: registry.props[b.asset].name })),
    ...(bg.zones ?? [{ id: scene.background, dx: 0 }]).flatMap((z) => (registry.backgrounds[z.id].occluders ?? registry.backgrounds[z.id].more?.occluders ?? []).filter(([lo, hi]) => lo[1] < 0.1 && hi[0] - lo[0] > 1).map(([lo, hi]) => ({ name: '배경 건물', lo: move(lo, z.dx), hi: move(hi, z.dx) }))),
  ] : [];
  const crosses = (b, a, c) => { let t0 = 0, t1 = 1; for (let i = 0; i < 3; i++) { const d = c[i] - a[i]; if (Math.abs(d) < 1e-9) { if (a[i] < b.lo[i] || a[i] > b.hi[i]) return false; continue; } const u = (b.lo[i] - a[i]) / d, v = (b.hi[i] - a[i]) / d; t0 = Math.max(t0, Math.min(u, v)); t1 = Math.min(t1, Math.max(u, v)); if (t0 > t1) return false; } return true; };
  for (let f = from; f < to; f += step) {
    const cam = ev.frame(f).camera, snap = snapshot(ev, scene, f), pos = new Vector3(...cam.pos), cast = ids.filter((id) => !cam.subjects || cam.subjects.includes(id));
    out.n++;
    const box = boxes.find((b) => cast.length && cast.every((id) => crosses(b, cam.pos, snap.actors[id].eye.toArray())));
    if (box) out.inside[box.name] = (out.inside[box.name] ?? 0) + 1;
    let high = -1, cut = false;
    for (const id of cast) {
      const me = snap.actors[id], clear = seen(snap, pos, me.eye, id), front = Math.abs(wrap(headingTo(me.eye, pos) - me.yaw)) <= FACE_OK;
      const f0 = (out.face[id] ??= { ok: 0, n: 0, blocked: 0 });
      f0.n++; if (clear && front && inFrame(project(cam, me.eye, aspect))) f0.ok++; if (!clear) f0.blocked++;
      const pts = ev.points(id, cam.part ?? 'full', f).map((p) => project(cam, p, aspect));
      high = Math.max(high, ...pts.map(([, y]) => y));
      if (pts.filter(inFrame).length / pts.length < 0.9) cut = true;
    }
    for (const id of ids) if (!cast.includes(id) && !cam.hide?.includes(id)) { const pts = ev.points(id, 'full', f); if (isCut(pts.filter((p) => inFrame(project(cam, p, aspect))).length / (pts.length || 1))) { out.edge++; break; } }
    out.top += (1 - Math.min(1, high)) / 2;
    if (cut) out.cropped++;
  }
  return out;
}

/**
 * @param made {scene, cuts} compilePlan 의 결과
 * @returns {cuts:[{id, issues:[{level, code, message, at?, amount?, hint?}]}], total:[…], motions, ok}
 */
export function inspect(made, plan, assets, { step = 3, draft = false } = {}) {
  const { scene, cuts } = made, { masters, registry } = assets, fps = scene.meta.fps, ev = createEvaluator(scene, masters, registry, { refine: !draft });
  const human = (id) => ev.chars[id] && !ev.chars[id].master.joints.some((j) => /ear_/.test(j.short)), key = (id) => String(plan.cast.find((c) => c.id === id)?.character ?? '').split('@')[0];
  const w = { human, robot: (id) => isRobot(key(id)), background: (id) => plan.background === id };
  const motions = { PASS: new Set(), WARNING: new Set(), UNVERIFIED: new Set() };
  const map = scene.time?.length ? timeMap(scene.time, scene.meta.duration) : null, shown = (t) => (map ? map.output(Math.min(t, scene.meta.duration - 1e-6)) : t);

  const result = cuts.map((cut, i) => {
    const issues = [], to = cut.to + 1, seconds = r2((to - cut.from) / fps), add = (level, code, message, extra = {}) => issues.push({ level, code, message, ...extra });
    const steps = plan.scenes[i]?.steps ?? [];
    // 동작 등급: 표에 없는 기본 동작은 검증된 것으로 치지 않는다
    for (const s of steps.filter((x) => x.do === 'action')) for (const id of [s.actor].flat()) {
      const known = registry.motions?.clips?.[s.action], grade = known ? motionGrade(registry, masters.characters[key(id)], key(id), s.action) : 'UNVERIFIED';
      if (!motions[grade]) add('fix', 'MOTION_FAIL', `${id} 의 ${s.action} 은 쓸 수 없는 동작입니다(품질 FAIL)`);
      else { motions[grade].add(`${id}:${s.action}`); if (grade === 'WARNING') add('review', 'MOTION_WARNING', `${id} 의 ${known.name}(${s.action}) 은 검수가 필요한 동작입니다(품질 WARNING)`); }
    }
    for (const k of KNOWN) if (steps.some((s) => k.when(s, w))) add('review', 'KNOWN_DEFECT', k.message, { hint: '미리보기에서 이 순간을 확인하세요' });
    // 시간
    if (seconds < TIMING.cutMin) add('fix', 'CUT_SHORT', `CUT 이 ${seconds}초로 너무 짧습니다`, { hint: '동작을 늘리거나 앞 CUT 과 합치세요' });
    if (seconds > TIMING.cutMax) add('review', 'CUT_LONG', `CUT 이 ${seconds}초로 깁니다`, { hint: '행동을 나누면 박자가 빨라집니다' });
    // 몸·소품·가구
    const c = contactReport(scene, assets, { ev, from: cut.from, to, step });
    const sec = (t) => r2(t - cut.from / fps), pairs = Object.entries(c.pairs).filter(([pair, p]) => { // 두 몸이 다 화면 밖이면(다른 인물의 얼굴 컷 등) 결과물에 보이지 않는다
      const ids = [...new Set(pair.split(' > ').map((x) => x.split('.')[0]))], aspect = scene.meta.width / scene.meta.height;
      for (let f = Math.round(p.from * fps); f <= Math.min(to - 1, Math.round(p.to * fps)); f += step) { const cam = ev.frame(f).camera; if (ids.some((id) => !cam.hide?.includes(id) && ev.points(id, 'full', f).some((q) => inFrame(project(cam, q, aspect))))) return true; }
      return false;
    }).sort((a, b) => b[1].max - a[1].max);
    if (pairs.length) { const [pair, p] = pairs[0], brief = p.to - p.from < 0.15 && p.max < 0.12; add(brief ? 'review' : 'fix', 'PENETRATION', `몸이 ${p.max.toFixed(2)}m 겹칩니다: ${pair}`, { at: sec(p.from), amount: p.max, who: pair.split(' > ').map((x) => x.split('.')[0]), hint: '서는 거리나 자리를 바꾸세요' }); }
    if (c.ballOverlap.max > LIMIT.ball) add(c.ballOverlap.max > 0.15 ? 'fix' : 'review', 'BALL', `공이 몸에 ${c.ballOverlap.max.toFixed(2)}m 겹칩니다: ${c.ballOverlap.pair}`, { at: sec(c.ballOverlap.at), amount: c.ballOverlap.max, who: [c.ballOverlap.pair.split(' in ')[1].split('.')[0]] });
    if (c.propOverlap.max > LIMIT.penetration) add('fix', 'PROP', `소품이 몸에 ${c.propOverlap.max.toFixed(2)}m 겹칩니다: ${c.propOverlap.pair}`, { at: sec(c.propOverlap.at), amount: c.propOverlap.max });
    if (c.propStep.max > LIMIT.propStep) add('fix', 'PROP_JUMP', `소품이 한 순간에 ${c.propStep.max.toFixed(2)}m 움직입니다: ${c.propStep.prop}`, { at: sec(c.propStep.at), amount: c.propStep.max });
    if (c.held.max > LIMIT.held) add('review', 'HELD', `손과 소품이 ${c.held.max.toFixed(2)}m 떨어져 있습니다: ${c.held.pair}`, { at: sec(c.held.at), amount: c.held.max });
    if (c.furniture.max > LIMIT.furniture) add('fix', 'FURNITURE', `가구에 ${c.furniture.max.toFixed(2)}m 겹칩니다: ${c.furniture.pair}`, { at: sec(c.furniture.at), amount: c.furniture.max });
    for (const x of c.contact.filter((e) => e.gap > LIMIT.contact)) add('fix', 'CONTACT', `손이 ${x.gap.toFixed(2)}m 모자라 닿지 않습니다(${x.type})`, { at: sec(x.at), amount: x.gap });
    if (draft) return { id: cut.id, seconds, issues };
    // 화면
    const v = viewReport(scene, assets, ev, cut.from, to, step), cast = Object.entries(v.face).filter(([, s]) => s.n >= v.n * 0.5);
    const lead = cast.sort((a, b) => b[1].ok / b[1].n - a[1].ok / a[1].n)[0];
    for (const [name, n] of Object.entries(v.inside)) if ((n * step) / fps >= 0.25) add('fix', 'CAMERA_BLOCKED', `${r2((n * step) / fps)}초 동안 화면이 ${name}에 가립니다`, { hint: '다른 구도를 고르거나 카메라 방향·거리를 바꾸세요' });
    if (lead && lead[1].ok / lead[1].n < 0.4) add('review', 'FACE_HIDDEN', `얼굴이 보이는 시간이 ${Math.round((lead[1].ok / lead[1].n) * 100)}% 입니다`, { hint: '미리보기에서 카메라 방향이나 캐릭터 방향을 돌리세요' });
    for (const [id, s] of cast) if (s.blocked / s.n > 0.35) add(isFilm(scene.world) && s.blocked / s.n > 0.9 ? 'fix' : 'review', 'OCCLUDED', `${id} 의 얼굴이 ${Math.round((s.blocked / s.n) * 100)}% 동안 다른 것에 가립니다`, { hint: '카메라 방향을 바꾸세요' });
    if (v.top / v.n > 0.34) add('review', 'HEADROOM', `머리 위가 화면의 ${Math.round((v.top / v.n) * 100)}% 비어 있습니다`, { hint: '카메라를 가까이 하세요' });
    if (v.cropped / v.n > 0.25) add('review', 'SAFE_AREA', '주인공이 화면 밖으로 잘립니다', { hint: '카메라를 멀리 하세요' });
    if (v.edge / v.n > 0.35) add('review', 'EDGE', '다른 캐릭터가 화면 가장자리에 어정쩡하게 잘립니다', { hint: '자리를 옮기거나 카메라 방향을 바꾸세요' });
    return { id: cut.id, seconds, issues, view: { face: Object.fromEntries(Object.entries(v.face).map(([id, s]) => [id, Math.round((s.ok / s.n) * 100)])), top: Math.round((v.top / v.n) * 100) } };
  });

  const total = [], length = r2(cuts.at(-1).to / fps + 1 / fps);
  if (length < TIMING.total[0] - 0.5 || length > TIMING.total[1] + 0.5) total.push({ level: 'review', code: 'LENGTH', message: `전체 ${length}초: 무언 코미디 기준 ${TIMING.total.join('~')}초를 벗어납니다` });
  const early = (scene.events ?? []).filter((e) => !['sfx', 'bgm'].includes(e.type)).map((e) => shown(e.t)), clips = scene.actors.flatMap((a) => a.clips.filter((c) => c.action && !['idle', 'crouch'].includes(c.action)).map((c) => shown(c.t0)));
  if (Math.min(...early, ...clips, Infinity) > TIMING.hook) total.push({ level: 'review', code: 'HOOK', message: `첫 행동이 ${TIMING.hook}초 뒤에 시작합니다` });
  if (!['reaction', 'twist'].includes(plan.scenes.at(-1).beat)) total.push({ level: 'info', code: 'ENDING', message: '마지막 CUT 이 반전이나 표정으로 끝나지 않습니다' });
  // CUT 사이: 위치·소품은 한 장면으로 이어 계산하므로 끊기지 않는다. 경계에서 튀는 것이 있는지만 확인한다
  for (const c of cuts.slice(1)) {
    const a = ev.frame(c.from - 1), b = ev.frame(c.from), root = (fr, id) => new Vector3().setFromMatrixPosition(fr.actors[id].world[ev.chars[id].master.joints[0].name]);
    for (const id of Object.keys(a.actors)) { const d = root(a, id).distanceTo(root(b, id)); if (d > 0.25 && !scene.actors.find((x) => x.id === id).warps?.length) total.push({ level: 'fix', code: 'CONTINUITY', message: `${c.id} 시작에서 ${id} 의 위치가 ${r2(d)}m 튑니다` }); }
  }
  const cost = renderCost(scene.world), frames = cuts.at(-1).to + 1;
  return {
    ok: !result.some((c) => c.issues.some((i) => i.level === 'fix')) && !total.some((i) => i.level === 'fix'),
    cuts: result, total, motions: Object.fromEntries(Object.entries(motions).map(([k, v]) => [k, [...v]])),
    estimate: { frames, seconds: Math.ceil(frames * cost.seconds + 15), memoryGb: cost.gb, cuts: Object.fromEntries(cuts.map((c) => [c.id, Math.ceil((c.to - c.from + 1) * cost.seconds)])) },
  };
}
