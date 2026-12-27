// 휴대폰에서 바로 열어 보고 고치는 단일 HTML 미리보기(외부 요청 없음). 생성 코드는 lib/anim3d/three/preview.mjs.
//   node three/preview.mjs <scene.json> <out.html>
import { readFileSync, writeFileSync } from 'node:fs';
import { buildPreviewHtml } from '../../../lib/anim3d/three/preview.mjs';

const [sceneFile, outFile] = process.argv.slice(2);
writeFileSync(outFile, await buildPreviewHtml(JSON.parse(readFileSync(sceneFile))));
console.log(outFile, Math.round(readFileSync(outFile).length / 1024) + ' KB');
