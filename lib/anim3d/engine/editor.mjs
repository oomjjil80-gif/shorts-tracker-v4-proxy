// Scene JSON 편집 규칙(화면 없음). 원본은 그대로 두고 작업본만 바꾼다. 미리보기와 향후 Tracker UI 가 같이 쓴다.
import { CATALOG } from './library.mjs';
import { CHAR_KEY } from './stage.mjs';
import { isQuad } from './characters.mjs';
import { EXPRESSION_LIST } from './emotion.mjs';
import { PRESETS } from './camera.mjs';

const clone = (x) => JSON.parse(JSON.stringify(x));
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const r3 = (x) => Math.round(x * 1000) / 1000;
const MOVES = new Set(['walk', 'run']);
const REACH = ['target', 'hand', 'contact', 'hold', 'maxBend'];

/** @param motions 인간형 캐릭터가 함께 쓰는 동작 목록({id, name, dur}). 없으면 기존 동작만 고른다 */
export function createEditor(source, motions = [], quality = null) {
  const original = clone(source);
  let scene = clone(source);
  let log = []; // 적용된 편집(op) 목록: 서버는 계획 + 이 목록으로 같은 장면을 다시 만든다
  const history = [];
  const duration = scene.meta.duration;

  const actor = (id) => {
    const a = scene.actors.find((x) => x.id === id);
    if (!a) throw new Error(`없는 캐릭터: ${id}`);
    return a;
  };
  // 사람이 고르는 화면이므로 WARNING 은 표시하고 고를 수 있게, FAIL 은 뺀다
  const gradeOf = (id, motion) => { const [master, version] = actor(id).master.split('@'); return quality ? quality[`${CHAR_KEY[master]}@${version}`]?.[motion]?.grade ?? 'WARNING' : 'PASS'; };
  const actionsOf = (id) => CATALOG[actor(id).master.split('@')[0]].filter((r) => !r.prop && !r.followNoob).map((r) => ({ id: r.id, name: r.name, dur: r.dur, move: !!r.move })).concat(isQuad(actor(id).master) ? [] : motions.map((m) => ({ m, grade: gradeOf(id, m.id) })).filter((x) => x.grade !== 'FAIL').map(({ m, grade }) => ({ id: m.id, name: grade === 'WARNING' ? `${m.name} (주의)` : m.name, dur: m.dur, move: false })));
  /** 편집 화면에 보이는 동작(방향 전환 같은 내부 조각은 빼고), 시작 시각 순 */
  const clips = (id) => actor(id).clips.map((c, index) => ({ ...c, index })).filter((c) => c.action).sort((a, b) => a.t0 - b.t0);
  const clipAt = (id, index) => {
    const c = actor(id).clips[index];
    if (!c?.action) throw new Error('없는 동작');
    return c;
  };
  const span = (t0, dur) => {
    if (!Number.isFinite(t0) || !Number.isFinite(dur)) throw new Error('시각은 숫자여야 합니다');
    const d = clamp(dur, 0.2, duration);
    const a = clamp(t0, 0, duration - d);
    return { t0: r3(a), t1: r3(a + d) };
  };

  const OPS = {
    clipAction({ actor: id, index, action }) {
      const c = clipAt(id, index), row = actionsOf(id).find((r) => r.id === action);
      if (!row) throw new Error(`${id} 에 없는 동작: ${action}`);
      if ((c.to || c.follow) && !row.move && action !== 'follow') throw new Error('이동 중인 동작은 걷기·달리기로만 바꿀 수 있습니다');
      if (row.move && !c.to && !c.follow) throw new Error('걷기·달리기는 목적지가 있는 동작에서만 씁니다');
      c.action = action;
      if (action !== 'putdown') for (const k of REACH) delete c[k];
    },
    clipTime({ actor: id, index, t0, dur }) {
      const c = clipAt(id, index);
      Object.assign(c, span(t0 ?? c.t0, dur ?? c.t1 - c.t0));
    },
    addClip({ actor: id, action, t0, dur }) {
      const row = actionsOf(id).find((r) => r.id === action);
      if (!row || row.move) throw new Error(`추가할 수 없는 동작: ${action}`);
      actor(id).clips.push({ action, ...span(t0, dur ?? row.dur) });
    },
    removeClip({ actor: id, index }) {
      const c = clipAt(id, index);
      if (c.to || c.follow) throw new Error('이동 동작은 지울 수 없습니다');
      actor(id).clips.splice(index, 1);
    },
    expression({ actor: id, t, name }) {
      if (!EXPRESSION_LIST.some(([x]) => x === name)) throw new Error(`없는 표정: ${name}`);
      const list = (actor(id).expressions ??= []);
      const at = r3(clamp(t, 0, duration));
      const same = list.find((e) => Math.abs(e.t - at) < 0.15);
      if (same) same.name = name; else list.push({ t: at, name });
      list.sort((a, b) => a.t - b.t);
    },
    /** 위치·방향. wholePath 면 이동 목적지까지 같은 만큼 옮긴다. */
    place({ actor: id, x, z, yaw, wholePath = true }) {
      const a = actor(id), start = (a.start ??= { pos: [0, 0], yaw: 0 });
      const dx = (x ?? start.pos[0]) - start.pos[0], dz = (z ?? start.pos[1]) - start.pos[1];
      if (!Number.isFinite(dx) || !Number.isFinite(dz)) throw new Error('위치는 숫자여야 합니다');
      start.pos = [r3(start.pos[0] + dx), r3(start.pos[1] + dz)];
      if (yaw !== undefined) start.yaw = r3(((yaw % 360) + 540) % 360 - 180);
      if (wholePath) for (const c of a.clips) if (c.to) c.to = [r3(c.to[0] + dx), r3(c.to[1] + dz)];
    },
    camera({ shot, preset, fill, azimuth }) {
      const s = scene.camera.shots[shot];
      if (!s) throw new Error('없는 컷');
      if (preset !== undefined) {
        if (!PRESETS[preset]) throw new Error(`없는 카메라: ${preset}`);
        s.preset = preset;
        delete s.part;
        delete s.fill;
      }
      if (fill !== undefined) { s.fill = r3(clamp(fill, 0.4, 1.3)); delete s.safe; } // 직접 정한 크기는 그대로 따른다
      if (azimuth !== undefined) s.azimuth = r3(clamp(azimuth, -75, 75));
    },
  };

  return {
    get scene() { return scene; },
    original,
    actionsOf,
    clips,
    /** 실패하면 예외를 던지고 아무것도 바꾸지 않는다 */
    apply(op) {
      if (!OPS[op.type]) throw new Error(`없는 편집: ${op.type}`);
      const before = clone(scene);
      try { OPS[op.type](op); } catch (e) { scene = before; throw e; }
      if (JSON.stringify(before) !== JSON.stringify(scene)) { history.push({ scene: before, log }); log = [...log, clone(op)]; }
      return scene;
    },
    undo() { if (history.length) ({ scene, log } = history.pop()); return scene; },
    reset() { if (this.changed()) { history.push({ scene, log }); scene = clone(original); log = []; } return scene; },
    ops: () => clone(log),
    changed: () => JSON.stringify(scene) !== JSON.stringify(original),
    depth: () => history.length,
  };
}
