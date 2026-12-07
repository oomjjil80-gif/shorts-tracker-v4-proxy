import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { readProductionRecipeCatalog } from './recipeCatalog.mjs';

export const SOURCE_FILES = Object.freeze({
  'contracts/production-recipes/v1/catalog.json': 'catalog.json',
  'js_v420a12/recipeCatalog.mjs': 'recipeCatalog.mjs',
});
export const fileSha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const manifestUrl = new URL('../tracker-core/tracker-core.manifest.json', import.meta.url);
export const sourceUrl = new URL('./frontend-source.json', import.meta.url);

export async function verifyRecipeCopies(expected, read) {
  if (Object.keys(expected?.files ?? {}).length !== Object.keys(SOURCE_FILES).length) {
    throw new Error('Production recipe file list is missing or unexpected');
  }
  const files = {};
  for (const [path, name] of Object.entries(SOURCE_FILES)) {
    const bytes = read(path, name);
    if (fileSha256(bytes) !== expected.files[path]) throw new Error(`Production recipe file drift: ${path}`);
    files[name] = bytes;
  }
  const catalog = await readProductionRecipeCatalog(files['catalog.json'].toString('utf8'));
  if (Object.keys(catalog.versions).length !== Object.keys(expected.versions ?? {}).length) {
    throw new Error('Production recipe version list drift');
  }
  assertRecipeVersions(catalog.versions, expected.versions);
  return { catalog, files };
}

export function assertRecipeVersions(current, previous) {
  for (const [key, hash] of Object.entries(previous ?? {})) {
    if (current[key] !== hash) throw new Error(`Production recipe version changed or removed: ${key}`);
  }
}

export async function readSyncedProductionRecipes() {
  const { productionRecipes } = JSON.parse(readFileSync(manifestUrl, 'utf8'));
  const { frontendCommit, files } = JSON.parse(readFileSync(sourceUrl, 'utf8'));
  if (!/^[a-f0-9]{40}$/.test(frontendCommit ?? '') ||
      Object.entries(SOURCE_FILES).some(([path]) => files?.[path] !== productionRecipes?.files?.[path])) {
    throw new Error('Production recipe frontend provenance mismatch');
  }
  const { catalog } = await verifyRecipeCopies(productionRecipes, (_, name) =>
    readFileSync(new URL(name, import.meta.url)));
  return { frontendCommit, catalog };
}
