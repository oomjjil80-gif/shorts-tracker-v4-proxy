import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { COMMON_SHORTS_SCREEN_DNA, CAPTION_WINDOW_ZONE, EFFECT_WINDOW_ZONE } from '../lib/media/screenDnaContract.ts';
import { readSyncedProductionRecipes, verifyRecipeCopies, assertRecipeVersions } from '../lib/production-recipes/readCatalog.mjs';
import { compileJobPlan } from '../lib/tracker-core/jobCompile.js';

const manifest = JSON.parse(readFileSync(new URL('../lib/tracker-core/tracker-core.manifest.json', import.meta.url)));
const copy = (name) => readFileSync(new URL(`../lib/production-recipes/${name}`, import.meta.url));
const select = { channelKey: 'senior_longform', platform: 'youtube-shorts', subtype: 'source-animal' };

test('the pinned FE copy reads the same binding and agrees with existing Screen DNA geometry', async () => {
  const { catalog, frontendCommit } = await readSyncedProductionRecipes();
  assert.match(frontendCommit, /^[a-f0-9]{40}$/);
  assert.deepEqual(catalog.versions, manifest.productionRecipes.versions);
  const { reference, layout } = catalog.select(select);
  const dna = COMMON_SHORTS_SCREEN_DNA;
  assert.deepEqual(layout.canvas, dna.canvas);
  assert.equal(layout.tolerancePx, dna.tolerancePx);
  for (const zone of ['top', 'center', 'bottom']) assert.deepEqual(layout.zones[zone], dna[zone]);
  assert.deepEqual(layout.zones.captionWindow, CAPTION_WINDOW_ZONE());
  assert.deepEqual(layout.zones.effectWindow, EFFECT_WINDOW_ZONE());
  assert.equal(catalog.resolveSaved(reference).status, 'ready');
  assert.equal(catalog.resolveSaved({ ...reference, bindingHash: 'different' }).reason, 'hash-mismatch');
});

test('byte corruption, definition drift and removal of a pinned version are rejected', async () => {
  const lock = manifest.productionRecipes;
  await assert.rejects(verifyRecipeCopies(lock, (_, name) =>
    name === 'catalog.json' ? Buffer.concat([copy(name), Buffer.from(' ')]) : copy(name)), /file drift/);
  const key = Object.keys(lock.versions)[0];
  const versions = { ...lock.versions, [key]: 'changed' };
  await assert.rejects(verifyRecipeCopies({ ...lock, versions }, (_, name) => copy(name)), /version changed/);
  assert.throws(() => assertRecipeVersions({}, lock.versions), /version changed or removed/);
});

test('the existing Job compiler keeps its separate render manifest hash', async () => {
  const { catalog } = await readSyncedProductionRecipes();
  const golden = JSON.parse(readFileSync(new URL('../lib/tracker-core/job-compile-golden.json', import.meta.url)));
  const { manifest: render } = compileJobPlan({ jobId: golden.jobId, plan: golden.plan, sourceAsset: golden.sourceAsset });
  assert.equal(render.manifestHash, golden.expected.manifestHash);
  assert.notEqual(render.manifestHash, catalog.select(select).reference.bindingHash);
});

test('the synced catalog carries 11 active recipes and retains each immutable version', async () => {
  const { catalog } = await readSyncedProductionRecipes();
  const { recipes, defaults } = JSON.parse(copy('catalog.json'));
  assert.equal(defaults.length, 11);
  assert.deepEqual(Object.keys(catalog.versions).filter((k) => k.startsWith('recipe/')).sort(), recipes.map((r) => `recipe/${r.recipeId}@${r.recipeVersion}`).sort());
  for (const r of recipes) {
    const { reference } = catalog.select(r.select);
    assert.equal(reference.recipeId, r.recipeId);
    const version = { recipeId: r.recipeId, recipeVersion: r.recipeVersion, bindingHash: catalog.versions[`recipe/${r.recipeId}@${r.recipeVersion}`] };
    assert.equal(catalog.resolveSaved(version).status, 'ready');
  }
  assert.equal(new Set(recipes.map((r) => JSON.stringify(r.select))).size, 11, 'no two recipes share a selection');
});
