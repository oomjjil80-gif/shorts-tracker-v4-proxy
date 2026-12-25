// 사용자가 미리보기를 확인한 장면을 승인한다. 장면이 바뀌면 다시 승인해야 한다.  node tools/approve.mjs <장면.json> [승인.json]
import { readFileSync, writeFileSync } from 'node:fs';
import { sha } from '../engine/assets.mjs';

const [sceneFile, out = `${sceneFile}.approval.json`] = process.argv.slice(2);
writeFileSync(out, JSON.stringify({ scene: sha(readFileSync(sceneFile)), approvedAt: new Date().toISOString() }));
console.log(out);
