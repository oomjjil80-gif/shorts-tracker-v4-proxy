// Node 쪽 자산 위치 규칙. 1.0.0-rc1 은 assets/, 그 뒤 버전은 assets/masters-<버전>/ (기존 MASTER 를 덮어쓰지 않는다)
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

export const ASSETS = fileURLToPath(new URL('../assets/', import.meta.url));
export const sha = (x) => createHash('sha256').update(x).digest('hex').slice(0, 16);

export function mastersDir(scene) {
  const versions = [...new Set(scene.actors.map((a) => a.master.split('@')[1]))];
  if (versions.length > 1) throw new Error(`한 씬에는 MASTER 버전 하나만: ${versions}`);
  return versions[0] === '1.0.0-rc1' || !versions[0] ? ASSETS : join(ASSETS, `masters-${versions[0]}`);
}

export function loadAssets(scene) {
  const dir = mastersDir(scene);
  const masters = JSON.parse(readFileSync(join(dir, 'masters.json')));
  const regFile = join(ASSETS, 'env/registry.json');
  const registry = existsSync(regFile) ? JSON.parse(readFileSync(regFile)) : null;
  return { dir, masters, registry };
}

/** 프레임 밖의 렌더 입력(환경·소품 형상·GLB)이 바뀌면 전체 프레임이 무효가 되는 키 */
export function staticKey(scene, { dir, masters, registry }) {
  const files = ['noob', 'gubby'].map((k) => join(dir, masters.characters[k].glb));
  const extra = [];
  if ((scene.meta.motion ?? 1) >= 2) {
    const bg = scene.background ? registry.backgrounds[scene.background] : null;
    const ids = [...(bg?.placements ?? []), ...(scene.props ?? [])].map((p) => p.asset).filter(Boolean);
    for (const k of [...new Set(ids)].sort()) files.push(join(ASSETS, registry.props[k].glb));
    if (bg) files.push(join(ASSETS, bg.glb));
    extra.push(scene.background ?? null, bg && [bg.sky, bg.ambient, bg.sun, bg.walls]);
  }
  return sha(JSON.stringify([scene.environment, (scene.props ?? []).map((p) => p.parts), files.map((f) => sha(readFileSync(f))), ...extra]));
}
