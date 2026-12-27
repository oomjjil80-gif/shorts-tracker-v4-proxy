// 미리보기 화면. 편집 규칙은 engine/editor.mjs, 그리기는 three/player.js 가 맡고 여기는 버튼만 잇는다.
import { createPlayer } from './player.js';
import { createEditor } from '../engine/editor.mjs';
import { PRESETS } from '../engine/camera.mjs';
import { EXPRESSION_LIST } from '../engine/emotion.mjs';

const data = window.__data;
const $ = (id) => document.getElementById(id);
const canvas = $('c'), hud = $('hud'), panel = $('panel'), scrub = $('scrub'), msg = $('msg');
const bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer;
const LEVELS = [[270, 480], [360, 640], [540, 960], [720, 1280]];

const editor = createEditor(data.scene, Object.values(data.registry?.motions?.clips ?? {}), data.registry?.motions?.quality);
// 저장해 둔 편집을 먼저 적용한다(맞지 않는 항목은 건너뛰고 알린다)
const skipped = [];
for (const op of data.ops ?? []) { try { editor.apply(op); } catch (e) { skipped.push(e.message); } }
let savedOps = JSON.stringify(editor.ops());
/** Tracker 화면에 편집 상태를 알린다(저장·승인은 Tracker 가 한다) */
const tell = (type) => { if (data.embedded) parent.postMessage({ source: 'anim3d-preview', type, ops: editor.ops(), dirty: JSON.stringify(editor.ops()) !== savedOps }, '*'); };
const ui = { frame: 0, playing: false, tab: 'actor', actor: data.scene.actors[0].id, clip: null, level: 2, auto: true, shadow: 2048, wholePath: true };
const perf = { draws: [], costs: [], slowSince: 0, rebuild: 0 };
let player, queued = false, startAt = 0, startFrame = 0;

const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((c) => c !== null));
  return node;
};
const row = (label, ...children) => el('div', { className: 'row' }, el('label', { textContent: label }), ...children);
const select = (options, value, onchange) => {
  const s = el('select', { onchange: () => onchange(s.value) }, ...options.map(([v, t]) => el('option', { value: v, textContent: t })));
  s.value = value;
  return s;
};
const number = (value, step, onchange) => {
  const input = el('input', { type: 'number', step, value, onchange: () => onchange(Number(input.value)) });
  return input;
};
const button = (text, onclick, props = {}) => el('button', { textContent: text, onclick, ...props });
const slider = (min, max, step, value, onchange) => {
  const input = el('input', { type: 'range', min, max, step, value, onchange: () => onchange(Number(input.value)) });
  return input;
};

const seconds = () => ui.frame / player.fps;
const shotIndex = () => {
  const shots = editor.scene.camera.shots, t = seconds();
  const i = shots.findIndex((s) => t >= s.t0 - 1e-6 && t < s.t1 - 1e-6);
  return i < 0 ? shots.length - 1 : i;
};

function draw() {
  const a = performance.now();
  player.renderFrame(ui.frame);
  const b = performance.now();
  perf.costs.push(b - a);
  if (perf.costs.length > 30) perf.costs.shift();
  scrub.value = ui.frame;
  $('time').textContent = `${seconds().toFixed(2)}s / ${(player.frames / player.fps).toFixed(2)}s · f${ui.frame}`;
  showHud();
}
/** 바뀐 것이 있을 때만 한 번 그린다(멈춘 동안에는 아무것도 그리지 않는다) */
function invalidate() {
  if (queued || ui.playing || !player) return;
  queued = true;
  requestAnimationFrame(() => { queued = false; draw(); });
}
function showHud() {
  const mean = perf.costs.reduce((s, v) => s + v, 0) / Math.max(perf.costs.length, 1);
  const span = perf.draws.length > 1 ? (perf.draws.at(-1) - perf.draws[0]) / 1000 : 0;
  const fps = ui.playing && span > 0.5 ? ((perf.draws.length - 1) / span).toFixed(1) : '-';
  const gap = perf.draws.length > 1 ? Math.max(...perf.draws.slice(1).map((t, i) => t - perf.draws[i])) : 0;
  const avg = ui.playing && span > 0.5 ? ((span * 1000) / (perf.draws.length - 1)).toFixed(0) + 'ms' : '-';
  hud.textContent = `FPS ${fps} / ${player.fps}  CPU ${mean.toFixed(0)}ms\n프레임 간격 평균 ${avg} · 최대 ${ui.playing ? gap.toFixed(0) + 'ms' : '-'}\n${LEVELS[ui.level].join('x')} · 다시 계산 ${perf.rebuild.toFixed(0)}ms`;
}
/** 자동 해상도: 1.5초 넘게 목표의 85% 를 못 내면 한 단계 낮춘다(다시 올리지는 않아 화면이 흔들리지 않는다) */
function adapt(now) {
  const span = (now - perf.draws[0]) / 1000;
  if (!ui.auto || ui.level === 0 || span < 1.5) return;
  if ((perf.draws.length - 1) / span >= player.fps * 0.85) { perf.slowSince = 0; return; }
  if (!perf.slowSince) perf.slowSince = now;
  else if (now - perf.slowSince > 1500) { setLevel(ui.level - 1); perf.slowSince = 0; perf.draws.length = 0; }
}
function setLevel(level) {
  ui.level = level;
  player.setSize(...LEVELS[level]);
  invalidate();
  if (ui.tab === 'quality') render();
}
function tick(now) {
  if (!ui.playing) return;
  // 화면 갱신 시각은 재생을 누른 시각보다 앞설 수 있다(느린 기기): 음수 프레임으로 가지 않게 한다
  const f = (startFrame + Math.floor((Math.max(0, now - startAt) / 1000) * player.fps)) % player.frames;
  if (f !== ui.frame) {
    ui.frame = f;
    perf.draws.push(now);
    while (perf.draws[0] < now - 2000) perf.draws.shift();
    draw();
    adapt(now);
  }
  requestAnimationFrame(tick);
}
function play(on) {
  if (on === ui.playing || !player) return;
  ui.playing = on;
  $('play').textContent = on ? '❚❚' : '▶';
  perf.draws.length = 0;
  if (on) { startAt = performance.now(); startFrame = ui.frame; requestAnimationFrame(tick); } else { render(); showHud(); }
}
function seek(f) {
  play(false);
  ui.frame = ((f % player.frames) + player.frames) % player.frames;
  invalidate();
  if (ui.tab === 'camera') render();
}

/** 장면이 바뀌면 계산만 새로 한다(모델은 다시 읽지 않는다) */
function refresh() {
  const a = performance.now();
  player.setScene(editor.scene);
  player.renderFrame(ui.frame);
  perf.rebuild = performance.now() - a;
  $('undo').disabled = !editor.depth();
  invalidate();
  render();
  tell('ops');
}
function edit(op) {
  play(false);
  try { editor.apply(op); msg.textContent = ''; } catch (e) { msg.textContent = e.message; render(); return false; }
  refresh();
  return true;
}

const TABS = {
  actor() {
    const id = ui.actor, scene = editor.scene;
    const me = scene.actors.find((a) => a.id === id), actions = editor.actionsOf(id), clips = editor.clips(id);
    const name = (action) => actions.find((a) => a.id === action)?.name ?? action;
    if (!clips.some((c) => c.index === ui.clip)) ui.clip = null;
    const clip = clips.find((c) => c.index === ui.clip);
    const exprs = me.expressions ?? [];
    const current = [...exprs].reverse().find((e) => e.t <= seconds() + 1e-6)?.name ?? 'default';
    const start = me.start ?? { pos: [0, 0], yaw: 0 };
    return [
      row('캐릭터', ...scene.actors.map((a) => button(a.id, () => { ui.actor = a.id; ui.clip = null; render(); }, { className: a.id === id ? 'on' : '' }))),
      row('동작', el('div', { className: 'row clips' }, ...clips.map((c) => button(`${c.t0.toFixed(1)}s ${name(c.action)}`, () => { ui.clip = c.index; seek(Math.round(c.t0 * player.fps)); render(); }, { className: c.index === ui.clip ? 'on' : '' })))),
      clip ? row('종류', select((clip.to || clip.follow ? actions.filter((a) => a.move || a.id === 'follow') : actions.filter((a) => !a.move)).map((a) => [a.id, a.name]), clip.action, (v) => edit({ type: 'clipAction', actor: id, index: clip.index, action: v }))) : null,
      clip ? row('시작·길이', number(clip.t0, 0.1, (v) => edit({ type: 'clipTime', actor: id, index: clip.index, t0: v })), number(Math.round((clip.t1 - clip.t0) * 1000) / 1000, 0.1, (v) => edit({ type: 'clipTime', actor: id, index: clip.index, dur: v })),
        button('삭제', () => { if (edit({ type: 'removeClip', actor: id, index: clip.index })) { ui.clip = null; render(); } })) : null,
      row('추가', select([['', '지금 시각에 동작 추가…'], ...actions.filter((a) => !a.move).map((a) => [a.id, a.name])], '', (v) => v && edit({ type: 'addClip', actor: id, action: v, t0: seconds() }))),
      row('표정', select(EXPRESSION_LIST, current, (v) => edit({ type: 'expression', actor: id, t: seconds(), name: v }))),
      row('위치 x·z', number(start.pos[0], 0.1, (v) => edit({ type: 'place', actor: id, x: v, wholePath: ui.wholePath })), number(start.pos[1], 0.1, (v) => edit({ type: 'place', actor: id, z: v, wholePath: ui.wholePath })),
        button(ui.wholePath ? '동선 함께' : '시작만', () => { ui.wholePath = !ui.wholePath; render(); })),
      row('방향', slider(-180, 180, 5, start.yaw, (v) => edit({ type: 'place', actor: id, yaw: v })), el('span', { textContent: `${Math.round(start.yaw)}°` })),
    ];
  },
  camera() {
    const i = shotIndex(), shot = editor.scene.camera.shots[i];
    const fill = [shot.fill ?? PRESETS[shot.preset].fill].flat().at(-1);
    return [
      row('컷', el('span', { textContent: `${i + 1} / ${editor.scene.camera.shots.length} (${shot.t0.toFixed(1)}~${shot.t1.toFixed(1)}s)` })),
      row('구도', select(Object.entries(PRESETS).map(([k, v]) => [k, v.name]), shot.preset, (v) => edit({ type: 'camera', shot: i, preset: v }))),
      row('가까이', slider(0.4, 1.3, 0.05, fill, (v) => edit({ type: 'camera', shot: i, fill: v })), el('span', { textContent: fill.toFixed(2) })),
      row('좌우 각도', slider(-55, 55, 5, shot.azimuth ?? 0, (v) => edit({ type: 'camera', shot: i, azimuth: v })), el('span', { textContent: `${Math.round(shot.azimuth ?? 0)}°` })),
    ];
  },
  quality() {
    return [
      row('해상도', select([['auto', `자동 (지금 ${LEVELS[ui.level].join('x')})`], ...LEVELS.map((l, i) => [String(i), l.join('x')])], ui.auto ? 'auto' : String(ui.level), (v) => { ui.auto = v === 'auto'; setLevel(ui.auto ? 2 : Number(v)); render(); })),
      row('그림자', select([['0', '끔'], ['1024', '낮음'], ['2048', '높음']], String(ui.shadow), (v) => { ui.shadow = Number(v); player.setShadow(ui.shadow); invalidate(); })),
      row('GPU', el('span', { textContent: player.gpu })),
    ];
  },
  json() {
    const text = () => JSON.stringify(editor.scene, null, 1);
    const area = el('textarea', { readOnly: true, value: text() });
    return [
      row('상태', el('span', { textContent: editor.changed() ? `수정됨 (${editor.depth()}단계)` : '원본 그대로' })),
      row('내보내기', button('파일 저장', () => {
        const a = el('a', { href: URL.createObjectURL(new Blob([text()], { type: 'application/json' })), download: `${data.name}.edited.json` });
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      }), button('복사', () => { area.select(); navigator.clipboard?.writeText(area.value).then(() => (msg.textContent = '복사했습니다'), () => (msg.textContent = '길게 눌러 복사하세요')); }),
      button('원본으로', () => { editor.reset(); refresh(); })),
      area,
    ];
  },
};
function render() { panel.replaceChildren(...TABS[ui.tab]().filter(Boolean)); }

for (const b of document.querySelectorAll('nav button')) b.onclick = () => {
  ui.tab = b.dataset.tab;
  for (const x of document.querySelectorAll('nav button')) x.classList.toggle('on', x === b);
  render();
};

createPlayer({
  canvas, scene: editor.scene, masters: data.masters, registry: data.registry, width: LEVELS[ui.level][0], height: LEVELS[ui.level][1],
  loadGlb: async (k) => bytes(data.glbs[k]), loadAsset: async (path) => bytes(data.assets[path]),
}).then((p) => {
  player = p;
  scrub.max = player.frames - 1;
  scrub.oninput = () => seek(Number(scrub.value));
  $('play').onclick = () => play(!ui.playing);
  canvas.onclick = () => play(!ui.playing);
  $('prev').onclick = () => seek(ui.frame - 1);
  $('next').onclick = () => seek(ui.frame + 1);
  $('undo').onclick = () => { play(false); editor.undo(); refresh(); };
  $('undo').disabled = true;
  if (data.embedded) {
    const save = button('저장', () => { savedOps = JSON.stringify(editor.ops()); tell('save'); msg.textContent = '저장했습니다'; });
    save.id = 'save';
    $('transport').insertBefore(save, $('time'));
  }
  if (skipped.length) msg.textContent = `저장된 수정 ${skipped.length}개는 지금 장면에 맞지 않아 건너뛰었습니다`;
  draw();
  render();
  tell('ready');
  // Tracker 의 CUT 목록에서 누른 CUT 으로 간다
  if (data.embedded) addEventListener('message', (e) => { if (e.source === parent && e.data?.target === 'anim3d-preview' && Number.isInteger(e.data.frame)) { seek(e.data.frame); render(); } });
  // 화면이 가려지면 멈추고, 페이지를 떠나면 GPU 자원을 푼다
  document.addEventListener('visibilitychange', () => { if (document.hidden) play(false); });
  addEventListener('pagehide', (e) => { if (!e.persisted) player.dispose(); });
  window.__preview = { editor, ui, perf, player };
}).catch((e) => (hud.textContent = '실행 실패: ' + e.message));
