// 휴대폰에서 바로 열어 보고 고치는 단일 HTML 미리보기(외부 요청 없음). PoC CLI 와 Tracker 서버가 같이 쓴다.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { build } from 'esbuild';
import { loadAssets, readAsset } from '../engine/assets.mjs';
import { CHAR_KEY } from '../engine/characters.mjs';
import { isMotion } from '../engine/mocap.mjs';
import { backgroundOf, isStudio } from '../engine/world.mjs';

const HERE = fileURLToPath(new URL('.', import.meta.url));
const MODULES = fileURLToPath(new URL('../../../node_modules/', import.meta.url));
let script = null; // 화면 코드는 장면과 무관하므로 한 번만 묶는다

/** @param ops 저장해 둔 편집(engine/editor.mjs 의 op 목록). embedded=true 면 Tracker 화면(iframe)과 메시지를 주고받는다. */
export async function buildPreviewHtml(scene, { ops = [], embedded = false } = {}) {
  // 구운 빛(배경 하나에 10MB 이상)은 휴대폰 미리보기에 싣지 않는다. 동작·구도·표정은 같고 빛과 재질만 단순하다(최종 화면은 확인용 렌더로 본다).
  if (isStudio(scene.world)) { const { look, decor, ...world } = scene.world; scene = { ...scene, world }; }
  const { dir, masters, registry } = loadAssets(scene);
  const b64 = (file) => readFileSync(file).toString('base64');
  const glbs = Object.fromEntries(scene.actors.map((a) => CHAR_KEY[a.master.split('@')[0]]).map((k) => [k, b64(join(dir, masters.characters[k].glb))]));
  // 이 장면에 나오는 배경·소품만 싣는다
  const assets = {};
  if ((scene.meta.motion ?? 1) >= 2) {
    const bg = backgroundOf(scene, registry);
    const ids = [...(bg?.placements ?? []), ...(scene.props ?? [])].map((p) => p.asset).filter(Boolean);
    for (const path of [...(bg?.zones?.flatMap((z) => z.glbs) ?? [bg?.glb]), ...ids.map((k) => registry.props[k].glb)].filter(Boolean)) assets[path] ??= readAsset(path).toString('base64');
  }
  // 모션 캡처 동작을 쓰는 장면에만 동작 자료(약 5MB)를 싣는다
  const { motions, ...rest } = registry ?? {};
  const usesMotion = scene.actors.some((a) => a.clips.some((c) => isMotion(c.action))) || ops.some((o) => isMotion(o.action));
  script ??= (await build({
    entryPoints: [join(HERE, 'preview_ui.js')], bundle: true, format: 'iife', minify: true, write: false,
    nodePaths: [MODULES], legalComments: 'inline',
  })).outputFiles[0].text;
  const safe = (s) => s.replace(/<\/(script)/gi, '<\\/$1');
  const json = safe(JSON.stringify({ scene, masters, registry: registry && (usesMotion ? registry : rest), glbs, assets, name: scene.meta.id, ops, embedded }));
  const title = String(scene.meta.title ?? scene.meta.id).replace(/[<&]/g, '');
  const template = readFileSync(join(HERE, 'preview.html'), 'utf8');
  return template.replace('__TITLE__', () => title).replace('__DATA__', () => json).replace('__SCRIPT__', () => safe(script));
}
