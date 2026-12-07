// Copies the RenderManifest compiler (and the files it needs) verbatim from the Tracker frontend into
// lib/tracker-core, and pins them to the frontend's tools/tracker-core.manifest.json.
//   node tools/sync-tracker-core.mjs [--from ../shorts-production-tracker-web]   copy + verify
//   node tools/sync-tracker-core.mjs --check [--from <FE Git checkout>]         verify copies and optional source commit
//   node tools/sync-tracker-core.mjs --recipes-only --from <FE Git checkout> [--frontend-commit <ref>]
// The frontend and the Worker must never compile differently: tools/tracker-core.test.ts enforces it.
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { readSyncedProductionRecipes, verifyRecipeCopies, assertRecipeVersions, sourceUrl } from '../lib/production-recipes/readCatalog.mjs'

const here = new URL('../', import.meta.url)
const dest = new URL('lib/tracker-core/', here)
const sha = (b) => createHash('sha256').update(b).digest('hex')
const args = process.argv.slice(2)
const check = args.includes('--check')
const recipesOnly = args.includes('--recipes-only')
const fromIdx = args.indexOf('--from')
const commitIdx = args.indexOf('--frontend-commit')
const previousIdx = args.indexOf('--previous')
const frontend = resolve(fromIdx >= 0 ? args[fromIdx + 1] : process.env.TRACKER_FRONTEND_DIR || '../shorts-production-tracker-web')

const target = new URL('tracker-core.manifest.json', dest)
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'))
const manifest = readJson(target)
if (!check) {
  const coreManifest = readJson(`${frontend}/tools/tracker-core.manifest.json`)
  let frontendCommit
  let recipes
  let recipeFiles
  if (coreManifest.productionRecipes || recipesOnly || manifest.productionRecipes) {
    frontendCommit = execFileSync('git', ['rev-parse', '--verify', '--end-of-options',
      `${commitIdx === -1 ? 'HEAD' : args[commitIdx + 1]}^{commit}`], { cwd: frontend, encoding: 'utf8' }).trim()
    const gitRead = (path) => execFileSync('git', ['show', `${frontendCommit}:${path}`], { cwd: frontend })
    const committed = JSON.parse(gitRead('tools/tracker-core.manifest.json').toString('utf8'))
    recipes = committed.productionRecipes
    if (!recipes) throw new Error('Frontend commit has no production recipe catalog')
    if (!recipesOnly && JSON.stringify(coreManifest.productionRecipes) !== JSON.stringify(recipes)) {
      throw new Error('Commit production recipe changes before syncing tracker-core')
    }
    const { catalog, files } = await verifyRecipeCopies(recipes, gitRead)
    assertRecipeVersions(catalog.versions, manifest.productionRecipes?.versions)
    recipeFiles = files
  }
  if (!recipesOnly) {
    const coreFiles = Object.entries(coreManifest.files).map(([f, hash]) => {
      const bytes = readFileSync(`${frontend}/js_v420a12/${f}`)
      if (sha(bytes) !== hash) throw new Error(`Frontend tracker-core file drift: ${f}`)
      return [f, bytes]
    })
    const golden = readFileSync(`${frontend}/tools/fixtures/job-compile-golden.json`)
    if (sha(golden) !== coreManifest.goldenFixtureSha256) throw new Error('Frontend golden compile fixture drift')
    mkdirSync(dest, { recursive: true })
    for (const [f, bytes] of coreFiles) writeFileSync(new URL(f, dest), bytes)
    writeFileSync(new URL('job-compile-golden.json', dest), golden)
    Object.assign(manifest, coreManifest)
  }
  if (recipeFiles) {
    for (const [name, bytes] of Object.entries(recipeFiles)) writeFileSync(new URL(name, sourceUrl), bytes)
    writeFileSync(sourceUrl, JSON.stringify({ frontendCommit, files: recipes.files }, null, 2) + '\n')
    manifest.productionRecipes = recipes
  }
  writeFileSync(target, JSON.stringify(manifest, null, 2) + '\n')
}

if (manifest.productionRecipes || recipesOnly) {
  const { frontendCommit } = await readSyncedProductionRecipes()
  if (check && fromIdx !== -1) {
    const gitRead = (path) => execFileSync('git', ['show', `${frontendCommit}:${path}`], { cwd: frontend })
    const upstream = JSON.parse(gitRead('tools/tracker-core.manifest.json').toString('utf8')).productionRecipes
    if (JSON.stringify(upstream) !== JSON.stringify(manifest.productionRecipes)) {
      throw new Error('Frontend commit does not match the copied production recipe lock')
    }
    await verifyRecipeCopies(upstream, gitRead)
  }
}
if (previousIdx !== -1) {
  const previous = args[previousIdx + 1]
  if (!/^[a-f0-9]{40}$/.test(previous ?? '')) throw new Error('Expected a previous backend commit SHA')
  const old = execFileSync('git', ['show', `${previous}:lib/tracker-core/tracker-core.manifest.json`],
    { cwd: here, encoding: 'utf8' })
  assertRecipeVersions(manifest.productionRecipes?.versions ?? {}, JSON.parse(old).productionRecipes?.versions)
}

const bad = []
for (const [f, h] of Object.entries(manifest.files)) {
  if (!existsSync(new URL(f, dest)) || sha(readFileSync(new URL(f, dest))) !== h) bad.push(f)
}
if (sha(readFileSync(new URL('job-compile-golden.json', dest))) !== manifest.goldenFixtureSha256) bad.push('job-compile-golden.json')
if (bad.length) { console.error('DRIFT:', bad.join(', ')); process.exit(1) }
console.log('tracker-core in sync')
