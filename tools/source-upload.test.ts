import test from 'node:test'
import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { sourceUpload } from '../lib/sourceUpload.js'
import { createSourceAssetId, type SourceAssetInput } from '../lib/sourceAssetRegistry.js'

const mp4 = Buffer.concat([Buffer.from('00000018', 'hex'), Buffer.from('ftypisom', 'ascii'), Buffer.alloc(40)])
const key = 'k'.repeat(32)
const official = 'https://oceanexplorer.noaa.gov/wp-content/uploads/2025/04/ex1402-dumbo-640x360-2.mp4'
function call(body: Buffer, { headers = {}, query = { filename: 'dumbo.mp4', officialUrl: official }, method = 'POST', env = {} as any, deps = {} as any } = {}) {
  const req: any = Object.assign(Readable.from([body]), { method, query,
    headers: { 'content-type': 'application/octet-stream', 'content-length': String(body.length), 'x-sync-key': key, ...headers } })
  req.get = (n: string) => req.headers[n.toLowerCase()]
  const out: any = { code: 200, body: null, headers: {} }
  const res: any = { setHeader: (k: string, v: string) => { out.headers[k] = v }, status(c: number) { out.code = c; return res }, json(b: any) { out.body = b; return res } }
  const saved: any[] = []
  const d = { env, workspaceExists: async () => true, probeSourceFile: async () => ({ duration: 30, width: 640, height: 360, videoCodec: 'AVC', audioCodec: null }),
    putFile: async (path: string) => { saved.push(path); return { url: 'https://example.invalid/b' } },
    registerSourceAsset: async (s: SourceAssetInput) => ({ ...s, sourceAssetId: createSourceAssetId(), createdAt: new Date().toISOString(), schemaVersion: 1 as const }), ...deps }
  return sourceUpload(req, res, d as any).then(() => ({ ...out, saved }))
}

test('a phone MP4 registers through the existing registry with its official URL and a private R2 path', async () => {
  const r = await call(mp4)
  assert.equal(r.code, 200); assert.equal(r.body.ok, true); assert.match(r.body.sourceAssetId, /^src_/)
  assert.equal(r.body.source.originalUrl, official); assert.equal(r.body.source.platform, 'oceanexplorer.noaa.gov')
  assert.equal(r.body.source.bytes, mp4.length); assert.equal(r.body.source.sha256.length, 64)
  assert.match(r.saved[0], /^source-collector\/uploads\//); assert.equal(r.headers['Cache-Control'], 'private, no-store')
})

test('refuses without a key, a non-MP4, a missing or non-https official URL, an oversize or empty file — nothing is stored', async () => {
  const never = { putFile: async () => assert.fail('stored'), registerSourceAsset: async () => assert.fail('registered') }
  assert.equal((await call(mp4, { headers: { 'x-sync-key': 'short' }, deps: never })).code, 401)
  assert.equal((await call(Buffer.concat([Buffer.alloc(4), Buffer.from('notmp4data!!!!')]), { deps: never })).body.error.code, 'NOT_MP4')
  assert.equal((await call(mp4, { query: { filename: 'a.mov', officialUrl: official }, deps: never })).body.error.code, 'BAD_FILENAME')
  assert.equal((await call(mp4, { query: { filename: 'a.mp4', officialUrl: '' } as any, deps: never })).body.error.code, 'OFFICIAL_URL_REQUIRED')
  assert.equal((await call(mp4, { query: { filename: 'a.mp4', officialUrl: 'http://x.example/a.mp4' }, deps: never })).body.error.code, 'OFFICIAL_URL_REQUIRED')
  assert.equal((await call(mp4, { env: { SOURCE_COLLECTOR_MAX_BYTES: '10' }, deps: never })).code, 413)
  assert.equal((await call(mp4, { method: 'GET', deps: never })).code, 405)
  assert.equal((await call(mp4, { headers: { 'content-type': 'video/mp4' }, deps: never })).code, 400)
})

test('a registry failure is reported, never a success', async () => {
  const r = await call(mp4, { deps: { registerSourceAsset: async () => { throw Object.assign(new Error('Source Asset Registry could not be saved'), { code: 'SOURCE_REGISTRY_WRITE_FAILED', status: 503 }) } } })
  assert.equal(r.code, 503); assert.equal(r.body.ok, false)
})

test('an unknown workspace key is refused before anything is read or stored; a failing auth lookup is not a pass', async () => {
  let consumed = false
  const never = { putFile: async () => assert.fail('stored'), registerSourceAsset: async () => assert.fail('registered'), probeSourceFile: async () => assert.fail('probed') }
  const unknown = await call(mp4, { deps: { ...never, workspaceExists: async () => { consumed = true; return false } } })
  assert.equal(unknown.code, 403); assert.equal(unknown.body.error.code, 'WORKSPACE_NOT_SYNCED'); assert.ok(consumed)
  const down = await call(mp4, { deps: { ...never, workspaceExists: async () => { throw new Error('r2 down') } } })
  assert.equal(down.code, 503)
})
