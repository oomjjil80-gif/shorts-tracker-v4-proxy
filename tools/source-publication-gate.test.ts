import assert from 'node:assert/strict'
import test from 'node:test'
import { createMemoryBlobStore } from '../lib/jobs/blobs.js'
import { sourceRequestMatchesAsset, sourceRightsPath, verifiedSourcePublication } from '../lib/jobs/sourcePublication.js'
import { packageExecutor } from '../worker/stages/finish.js'

const source = 'src_registry01', other = 'src_registry02', workspace = 'fixture-workspace'
const manifestRef = 'manifests/fixture.json', renderRef = 'renders/fixture.mp4', hash = 'approved-hash'
const valid = { status: 'license', creator: 'Fixture', scope: 'fixture editing and publishing', evidence: 'fixture document', permitsPublication: true }
const cut = (id?: string) => ({ mediaType: 'source_video', sourceVideo: { sourceAssetId: id } })

test('server intake rejects unsupported source sets and preserves single-source plans', () => {
  assert.equal(sourceRequestMatchesAsset({ sourceAssetId: source, plan: { variantPlan: { beats: [{ trimStart: 1 }] } } }, source), true)
  assert.equal(sourceRequestMatchesAsset({ sourceAssetIds: [source, other] }, source), false)
  assert.equal(sourceRequestMatchesAsset({ plan: { variantPlan: { beats: [{ sourceAssetId: other }] } } }, source), false)
  assert.equal(sourceRequestMatchesAsset({ plan: { variantPlan: { beats: [{ sourceVideo: { blobPath: 'unknown' } }] } } }, source), false)
})

test('worker checks exact approved CUT identities, workspace and current rights before package writes', async () => {
  const blobs = createMemoryBlobStore()
  const job = { id: 'fixture', profile: 'source_shorts', workspaceId: workspace, sourceAssetId: source, approvedManifestHash: hash }
  const writeManifest = (cuts: object[]) => blobs.putJson(manifestRef, { manifestHash: hash, payload: { cuts } }, { overwrite: true })
  await writeManifest([cut(source), cut(source)])
  await blobs.putJson(sourceRightsPath('other-workspace', source), valid)
  const prev = new Map([
    ['RENDER', { outputRef: renderRef, result: { variants: [{ manifestHash: hash, manifestRef, renderRef }] } }],
    ['AUTO_QC', { result: { variants: [{ manifestHash: hash, renderRef, renderHash: 'fixture', publishable: true,
      gate: { decision: 'PASS', counts: {}, checks: [] } }] } }],
    ['FINAL', { outputRef: renderRef }],
  ])
  const context = {
    job, blobs, previous: async (stage: string) => prev.get(stage) ?? null,
    resolveSourceAsset: async (id: string) => ({ sourceAssetId: id }),
  } as unknown as Parameters<typeof packageExecutor.run>[0]
  const blocked = async () => {
    await assert.rejects(packageExecutor.run(context), { code: 'SOURCE_PUBLICATION_BLOCKED' })
  }
  await blocked()
  assert.equal(blobs.files.size, 2)

  const rightsPath = sourceRightsPath(workspace, source)
  await blobs.putJson(rightsPath, valid)
  for (const cuts of [[cut(source), cut(other)], [cut(source), cut()]]) {
    await writeManifest(cuts)
    await blocked()
    assert.equal(blobs.files.size, 3)
  }
  await writeManifest([cut(source), cut(source)])
  assert.equal((await verifiedSourcePublication(blobs, job, hash, manifestRef, async () => false)), null)
  const output = await packageExecutor.run(context)
  assert.equal((output.result as { publishable: boolean }).publishable, true)
  await blobs.putJson(rightsPath, { ...valid, permitsPublication: false }, { overwrite: true })
  await blocked()
  assert.equal(blobs.files.size, 4)
})
