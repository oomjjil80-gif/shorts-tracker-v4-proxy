import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import test from 'node:test'
import { MockAgent, getGlobalDispatcher, setGlobalDispatcher } from 'undici'
import { localSourceImport } from '../lib/localSourceImport.js'

test('local source import verifies existing project, upload grant and original bytes before issuing one registry ID', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'local-source-test-'))
  const oldFetch = globalThis.fetch, oldDispatcher = getGlobalDispatcher(), oldEnv = { ...process.env }
  const agent = new MockAgent()
  agent.disableNetConnect()
  for (const host of ['https://vercel.com', 'https://teststore.private.blob.vercel-storage.com']) {
    agent.get(host).intercept({ path: () => true, method: () => true }).reply(404, { error: { code: 'not_found', message: 'not found' } }).persist()
  }
  setGlobalDispatcher(agent)
  try {
    const filename = 'original.MP4', original = join(dir, filename)
    const made = spawnSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=s=32x32:r=5', '-t', '0.6', '-c:v', 'mpeg4', original])
    assert.equal(made.status, 0, made.stderr?.toString())
    const bytes = await readFile(original)
    const sha = (data: string | Buffer) => createHash('sha256').update(data).digest('hex')
    const key = 'test-authorized-workspace-key', token = 'test-upload-grant', episodeId = 'ep_existing0001'
    const sourceAssetId = 'src_8123456789012_0123456789abcdef0123456789abcdef'
    const file = { filename, bytes: bytes.length, sha256: sha(bytes), sourceAssetId, originalUrl: 'https://example.test/original.MP4' }
    Object.assign(process.env, {
      R2_ENDPOINT: 'https://test.r2.cloudflarestorage.com', R2_BUCKET: 'tracker', R2_ACCESS_KEY_ID: 'test', R2_SECRET_ACCESS_KEY: 'test',
      BLOB_READ_WRITE_TOKEN: 'vercel_blob_rw_teststore_test',
      TRACKER_LOCAL_SOURCE_GRANT: JSON.stringify({ episodeId, tokenHash: sha(token), expiresAt: Date.now() + 60000, files: [file] }),
    })
    const objects = new Map([[ `tracker-sync/${sha(key)}/episodes/${episodeId}.json`, Buffer.from('{}') ]])
    globalThis.fetch = async (input, options) => {
      const path = new URL(String(input)).pathname.slice('/tracker/'.length)
      const existing = objects.get(path)
      if (options?.method === 'PUT') {
        if (existing && new Headers(options.headers).get('if-none-match') === '*') return new Response(null, { status: 412 })
        objects.set(path, Buffer.from(await new Response(options.body).arrayBuffer()))
        return new Response(null, { status: 200 })
      }
      if (!existing) return new Response(null, { status: 404 })
      return new Response(options?.method === 'HEAD' ? null : new Uint8Array(existing), { headers: { 'content-length': String(existing.length) } })
    }
    async function request(method: string, syncKey: string, approval?: string, body = bytes) {
      const req = Object.assign(Readable.from([body]), {
        method, params: { episodeId }, query: { filename },
        get: (header: string) => ({ 'x-sync-key': syncKey, 'x-source-import-token': approval, 'content-length': String(body.length), 'content-type': 'application/octet-stream' })[header],
      })
      let status = 200, data: any
      const res = { setHeader() {}, status(code: number) { status = code; return this }, sendStatus(code: number) { status = code }, json(value: unknown) { data = value } }
      await localSourceImport(req as any, res as any)
      return { status, data }
    }
    assert.equal((await request('GET', 'test-other-workspace-key-000')).status, 404)
    assert.equal((await request('POST', key, 'invalid')).status, 403)
    const changed = Buffer.from(bytes); changed[0] ^= 1
    assert.equal((await request('POST', key, token, changed)).status, 422)
    assert.equal(objects.size, 1)
    const saved = await request('POST', key, token)
    assert.equal(saved.status, 200)
    assert.equal(saved.data.source.sourceAssetId, sourceAssetId)
    assert.equal(saved.data.source.width, 32)
    assert.deepEqual(objects.get(saved.data.source.blobPath), bytes)
    assert.equal((await request('GET', key)).data.files[0].source.sourceAssetId, sourceAssetId)
    assert.equal((await request('POST', key, token)).data.source.sourceAssetId, sourceAssetId)
    assert.equal(objects.size, 3)
  } finally {
    globalThis.fetch = oldFetch
    setGlobalDispatcher(oldDispatcher)
    process.env = oldEnv
    await agent.close()
    await rm(dir, { recursive: true, force: true })
  }
})
