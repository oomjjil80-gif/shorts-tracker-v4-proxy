// 동작 점검 수치(poc/anim-engine/tools/motions/check.mjs) → 등급. 기존 캐릭터의 등급표와 새 캐릭터 등록이 같은 기준을 쓴다
export const LIMITS = { // [WARNING, FAIL]
  slipMean: [0.5, 1.6, '발 미끄러짐'], jerk: [60, 90, '관절 튐'], deep: [0.12, 0.25, '손·팔이 몸에 겹침'], deepShare: [0.25, 0.9, '손·팔이 몸에 오래 겹침'],
  float: [0.1, 0.35, '발 뜸'], sink: [0.03, 0.1, '바닥 파묻힘'],
};
export function gradeRow(r) {
  const over = (i) => (r.error ? [r.error] : Object.entries(LIMITS).filter(([k, v]) => r[k] > v[i]).map(([, v]) => v[2])), fail = over(1), warn = over(0);
  return fail.length ? { grade: 'FAIL', why: fail } : warn.length ? { grade: 'WARNING', why: warn } : { grade: 'PASS', why: [] };
}
