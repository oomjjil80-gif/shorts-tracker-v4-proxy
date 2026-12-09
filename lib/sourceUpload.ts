import type { Request, Response } from 'express'
import { createHash, randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { open } from 'node:fs/promises'
import { createHash as sha, } from 'node:crypto'
import { list, putFile } from './objectStorage.js'
import { registerSourceAsset } from './sourceAssetRegistry.js'
import { probeSourceFile } from './sourceMediaMetadata.js'

// The same workspace identity as episode sync and the Jobs API: sha256(X-Sync-Key). A key is accepted only when that workspace already
// holds synced data (tracker-sync/<hash>/...), exactly the proof the existing source-file import requires; a made-up key is refused.
const workspaceExists = async (key: string) => (await list({ prefix: `tracker-sync/${sha('sha256').update(key).digest('hex')}/`, limit: 1 })).blobs.length > 0
const defaults = { putFile, registerSourceAsset, probeSourceFile, workspaceExists, env: process.env }
type Dependencies = typeof defaults

// The browser sends the MP4 the user downloaded (phone storage). The official page it came from is only recorded as
// the source's identity (https, no credentials); it is never fetched. Rights are not decided here: they stay on the
// existing per-source rights record that publication verifies.
export async function sourceUpload(req: Request, res: Response, deps: Dependencies = defaults) {
  res.setHeader('Cache-Control', 'private, no-store')
  const fail = (status: number, code: string, message: string) => res.status(status).json({ ok: false, error: { code, message } })
  if (req.method !== 'POST') return fail(405, 'METHOD_NOT_ALLOWED', 'POST만 지원합니다.')
  const key = req.get('x-sync-key')?.trim() || ''
  if (key.length < 24) return fail(401, 'UNAUTHORIZED', '유효한 X-Sync-Key가 필요합니다.')
  let known = false
  try { known = await deps.workspaceExists(key) } catch { return fail(503, 'AUTH_UNAVAILABLE', '인증을 확인하지 못했어요. 잠시 후 다시 시도해 주세요.') }
  if (!known) return fail(403, 'WORKSPACE_NOT_SYNCED', '이 기기의 클라우드 동기화 작업공간을 찾지 못했어요. 클라우드 동기화를 켠 뒤 다시 등록해 주세요.')
  const limit = Number(deps.env.SOURCE_COLLECTOR_MAX_BYTES || 150 * 1024 * 1024)
  const max = Number.isFinite(limit) && limit > 0 ? limit : 150 * 1024 * 1024
  const length = Number(req.get('content-length'))
  if (req.get('content-type') !== 'application/octet-stream' || !Number.isSafeInteger(length) || length <= 0) return fail(400, 'BAD_UPLOAD', 'MP4 파일을 application/octet-stream으로 보내 주세요.')
  if (length > max) return fail(413, 'SOURCE_TOO_LARGE', `원본 파일은 ${Math.floor(max / 1048576)}MB 이하여야 합니다.`)
  const name = String(req.query.filename || '').split(/[\\/]/).pop() || ''
  if (!/\.mp4$/i.test(name)) return fail(400, 'BAD_FILENAME', 'MP4 파일(.mp4)만 등록할 수 있습니다.')
  let official: URL
  try { official = new URL(String(req.query.officialUrl || '')) } catch { return fail(400, 'OFFICIAL_URL_REQUIRED', '공식 출처 URL(https)을 입력해 주세요.') }
  if (official.protocol !== 'https:' || official.username || official.password) return fail(400, 'OFFICIAL_URL_REQUIRED', '공식 출처 URL은 https 주소여야 합니다.')
  const filename = name.replace(/[^A-Za-z0-9._-]/g, '_').slice(-120) || 'source.mp4'
  let temp: string | undefined
  try {
    temp = await mkdtemp(join(tmpdir(), 'tracker-upload-'))
    const path = join(temp, 'original.mp4')
    const hash = createHash('sha256')
    let received = 0
    const guard = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        received += chunk.length
        if (received > max) return callback(new Error('SOURCE_TOO_LARGE'))
        hash.update(chunk)
        callback(null, chunk)
      },
    })
    try { await pipeline(req, guard, createWriteStream(path)) } catch (error: any) {
      if (error?.message === 'SOURCE_TOO_LARGE') return fail(413, 'SOURCE_TOO_LARGE', '원본 파일이 제한 크기를 넘었습니다.')
      throw error
    }
    if (!received) return fail(422, 'SOURCE_MEDIA_EMPTY', '빈 파일입니다. 다시 선택해 주세요.')
    const head = Buffer.alloc(12)
    const handle = await open(path, 'r')
    try { await handle.read(head, 0, 12, 0) } finally { await handle.close() }
    if (head.toString('ascii', 4, 8) !== 'ftyp') return fail(422, 'NOT_MP4', 'MP4 영상 파일이 아닙니다.')
    const metadata = await deps.probeSourceFile(path, received)
    const id = randomUUID()
    const blobPath = `source-collector/uploads/${new Date().toISOString().slice(0, 10)}/${id}-${filename}`
    const uploaded = await deps.putFile(blobPath, path, { access: 'private', contentType: 'video/mp4' })
    const source = await deps.registerSourceAsset({
      id, platform: official.hostname, originalUrl: official.toString(), blobPath, blobUrl: (uploaded as any)?.url || null,
      filename, bytes: received, contentType: 'video/mp4', collectedAt: new Date().toISOString(),
      sha256: hash.digest('hex'), ...metadata,
    })
    return res.status(200).json({ ok: true, sourceAssetId: source.sourceAssetId, source })
  } catch (error: any) {
    return fail(error?.status || 422, error?.code || 'SOURCE_UPLOAD_FAILED', error?.message || String(error))
  } finally { if (temp) await rm(temp, { recursive: true, force: true }).catch(() => {}) }
}
