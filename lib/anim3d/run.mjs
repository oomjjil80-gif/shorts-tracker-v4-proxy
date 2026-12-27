// 서버·Worker 가 따로 띄우는 계산 프로세스. 표준 입력 JSON → 표준 출력 JSON. (API 프로세스가 계산에 막히거나 메모리를 나눠 쓰지 않게 한다)
//   {op:'guide'|'universes'|'check'|'preview'|'prepare', masterVersion, plan|story, ops, minSeconds, out?, renderer?}
import { writeFileSync } from 'node:fs';
import { buildProject, cutKeys, directorGuide, listUniverses } from './project.mjs';

const chunks = [];
for await (const c of process.stdin) chunks.push(c);
const input = JSON.parse(Buffer.concat(chunks).toString());
const answer = await (async () => {
  if (input.op === 'guide') return { ok: true, ...directorGuide(input.masterVersion, input.universe, input.allowed) };
  if (input.op === 'universes') return { ok: true, universes: listUniverses(input) };
  const made = buildProject({ ...input, precheck: input.op === 'check' && input.precheck === true });
  if (!made.ok) return made;
  const { summary } = made;
  const keys = () => (input.renderer ? { keys: cutKeys(made, input.renderer) } : {}); // CUT 파일 이름: 이미 그린 CUT 을 견적에서 뺀다
  if (input.op === 'preview') {
    const { buildPreviewHtml } = await import('./three/preview.mjs');
    return { ok: true, summary, ...keys(), html: await buildPreviewHtml(made.base, { ops: input.ops, embedded: true }) };
  }
  if (input.op === 'prepare') {
    writeFileSync(input.out, JSON.stringify(made.scene));
    return { ok: true, summary, keys: cutKeys(made, input.renderer) };
  }
  return { ok: true, summary, ...keys(), scene: made.scene, ...(made.report ? { plan: made.plan, story: made.story, report: made.report } : {}) };
})();
process.stdout.write(JSON.stringify(answer));
