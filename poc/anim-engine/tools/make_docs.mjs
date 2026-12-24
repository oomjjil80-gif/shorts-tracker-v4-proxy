// MASTER 목록 문서(MASTERS.md) 생성: node tools/make_docs.mjs
import { readFileSync, writeFileSync } from 'node:fs';
import { CATALOG } from '../engine/library.mjs';
import { EXPRESSION_LIST } from '../engine/emotion.mjs';
import { PRESETS } from '../engine/camera.mjs';

const reg = JSON.parse(readFileSync('assets/env/registry.json'));
const table = (head, rows) => [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.join(' | ')} |`)].join('\n');
const m = (a) => a.map((x) => +x.toFixed(2)).join(' × ');
const v = (a) => (a ? `[${a.join(', ')}]` : '-');
const out = [
  '# MASTER 목록',
  '',
  '`tools/make_docs.mjs` 가 코드와 `assets/env/registry.json` 에서 생성합니다. 직접 고치지 않습니다.',
  '',
  ...Object.entries(CATALOG).flatMap(([id, rows]) => [`## 동작 — ${id} (${rows.length}종)`, '', table(['#', 'ID', '이름', '기본 시간(s)'], rows.map((r, i) => [i + 1, `\`${r.id}\``, r.name, r.dur])), '']),
  `## 표정 (${EXPRESSION_LIST.length}종, 캐릭터 공통 ID · MASTER 1.1.0-rc1)`,
  '',
  table(['#', 'ID', '이름'], EXPRESSION_LIST.map(([id, n], i) => [i + 1, `\`${id}\``, n])),
  '',
  `## 배경 (${Object.keys(reg.backgrounds).length}종)`,
  '',
  table(['ID', '버전', '이름', '상태', '이동 영역 [x0,x1,z0,z1]', '배치 소품', '삼각형'], Object.values(reg.backgrounds).map((b) => [b.id, b.version, b.name, b.status, v(b.walk), b.placements.length, b.triangles])),
  '',
  `## 소품 (${Object.keys(reg.props).length}종) — 크기 m(가로×높이×깊이), 원점은 바닥 중심`,
  '',
  table(['ID', '버전', '이름', '크기', '재질', '충돌 상자', '잡는 점', '사용점', '개폐', '이동', '삼각형'],
    Object.values(reg.props).map((p) => [p.id, p.version, p.name, m(p.size), p.materials.map((x) => `${x.color}/r${x.roughness}`).join(' '), p.collision.length, v(p.grip), v(p.use),
      p.openable ? `${p.openable.node} ${p.openable.axis} ${p.openable.openDeg}°` : '-', p.movable ? '○' : '-', p.triangles])),
  '',
  `## 카메라 프리셋 (${Object.keys(PRESETS).length}종)`,
  '',
  table(['ID', '키', '이름', '맞추는 범위', '화각', '채움'], Object.entries(PRESETS).map(([k, p]) => [p.id, `\`${k}\``, p.name, p.part, p.fov, Array.isArray(p.fill) ? p.fill.join('→') : p.fill])),
  '',
];
writeFileSync('MASTERS.md', out.join('\n'));
console.log('MASTERS.md', out.join('\n').length);
