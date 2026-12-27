// 점검 결과(check.mjs 의 out.json)를 캐릭터별 동작 등급으로 바꾼다.
//   node tools/motions/grade.mjs <결과 폴더> <env/motion_quality.json> [review.tsv]
//   결과 파일 이름: <캐릭터>@<MASTER 버전>[.n].json
// PASS: 연출·AI 가 자유롭게 고른다 · WARNING: 사람이 직접 고를 때만 · FAIL: 쓰지 못한다
// review.tsv: 화면으로 본 판정(id, 캐릭터 또는 *, 등급, 이유). 수치보다 우선한다.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gradeRow, LIMITS } from '../../../../lib/anim3d/grades.mjs';

const [dir, out, review] = process.argv.slice(2);
const seen = review && existsSync(review) ? readFileSync(review, 'utf8').split('\n').filter((l) => l && !l.startsWith('#')).map((l) => l.split('\t')) : [];
const grades = {};
for (const file of readdirSync(dir).filter((f) => /@.*\.json$/.test(f)).sort()) {
  const key = file.replace(/(\.\d)?\.json$/, ''), who = key.split('@')[0];
  for (const r of JSON.parse(readFileSync(join(dir, file)))) {
    const eye = seen.find(([id, c]) => id === r.id && (c === '*' || c.split(',').includes(who))), { grade, why } = eye ? { grade: eye[2], why: [eye[3]] } : gradeRow(r);
    (grades[key] ??= {})[r.id] = { grade, ...(why.length ? { why: why.join(', ') } : {}) };
  }
}
writeFileSync(out, JSON.stringify({ schema: 'globloani.motion_quality/1', limits: LIMITS, grades }));
for (const [key, list] of Object.entries(grades)) {
  const n = (g) => Object.values(list).filter((x) => x.grade === g).length;
  console.log(key.padEnd(28), 'PASS', n('PASS'), 'WARNING', n('WARNING'), 'FAIL', n('FAIL'));
}
