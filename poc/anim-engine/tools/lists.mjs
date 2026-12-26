// 모음판(contact.py)용 목록 생성: node tools/lists.mjs expr <noob|gubby>
import { writeFileSync } from 'node:fs';
import { EXPRESSION_LIST } from '../engine/emotion.mjs';

const [kind, key] = process.argv.slice(2);
if (kind === 'expr') {
  writeFileSync(`work/v2/list_expr_${key}.json`, JSON.stringify(EXPRESSION_LIST.map(([id, name], i) =>
    [`work/v2/stills_expr_${key}/f_${String(2 + 4 * i).padStart(4, '0')}.png`, `${i + 1}. ${name} (${id})`])));
}
if (kind === 'frames') {
  // node tools/lists.mjs frames <이름> <프레임,...>
  const frames = process.argv[4].split(',').map(Number);
  writeFileSync(`work/v2/list_${key}.json`, JSON.stringify(frames.map((f) =>
    [`work/v2/stills_${key}/f_${String(f).padStart(4, '0')}.png`, `${(f / 24).toFixed(2)}s (f${f})`])));
}
if (kind === 'catalog') {
  // node tools/lists.mjs catalog <noob|gubby> <marks 안의 위치 0..1>
  const { readFileSync } = await import('node:fs');
  const { CATALOG } = await import('../engine/library.mjs');
  const scene = JSON.parse(readFileSync(`scenes/v2/catalog_${key}.json`));
  const names = Object.fromEntries(CATALOG[`GA-CHAR-${key.toUpperCase()}`].map((r) => [r.id, r.name]));
  const at = Number(process.argv[4] ?? 0.62);
  const frames = scene.marks.map((m) => Math.round((m.t0 + at * (m.t1 - m.t0)) * scene.meta.fps));
  writeFileSync(`work/v2/list_catalog_${key}.json`, JSON.stringify(scene.marks.map((m, i) =>
    [`work/v2/stills_catalog_${key}/f_${String(frames[i]).padStart(4, '0')}.png`, `${i + 1}. ${names[m.action]} (${m.action})`])));
  console.log(frames.join(','));
}
if (kind === 'cameras') {
  // 프리셋마다 시작·끝에 가까운 두 장
  const { readFileSync } = await import('node:fs');
  const { PRESETS } = await import('../engine/camera.mjs');
  const scene = JSON.parse(readFileSync('scenes/v2/cameras.json'));
  const rows = scene.camera.shots.flatMap((s) => [0.2, 0.85].map((u) => [Math.round((s.t0 + u * (s.t1 - s.t0)) * scene.meta.fps), s.preset]));
  writeFileSync('work/v2/list_cameras.json', JSON.stringify(rows.map(([f, p]) =>
    [`work/v2/stills_cameras/f_${String(f).padStart(4, '0')}.png`, `${PRESETS[p].name} (${p})`])));
  console.log(rows.map((r) => r[0]).join(','));
}
if (kind === 'sheets') {
  const { readFileSync } = await import('node:fs');
  const reg = JSON.parse(readFileSync('assets/env/registry.json'));
  writeFileSync('work/v2/list_props.json', JSON.stringify(Object.values(reg.props).map((p, i) =>
    [`work/v2/stills_props/f_${String(i).padStart(4, '0')}.png`, `${i + 1}. ${p.name} (${p.id.replace('GA-PROP-', '')})`])));
}
