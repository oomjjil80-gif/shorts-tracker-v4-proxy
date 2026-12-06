import type { Request, Response } from 'express'
import { createHash, timingSafeEqual } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { head, putFile } from './objectStorage.js'
import { getSourceAsset, registerSourceAsset, type SourceAsset } from './sourceAssetRegistry.js'
import { probeSourceFile } from './sourceMediaMetadata.js'

type FileGrant = { filename: string; sha256: string; bytes: number; originalUrl: string; sourceAssetId: string }
type ImportGrant = { episodeId: string; tokenHash: string; expiresAt: number; files: FileGrant[] }
const activeUploads = new Set<string>()
const hex = /^[a-f0-9]{64}$/
const digest = (value: string) => createHash('sha256').update(value).digest('hex')

function readGrant(): ImportGrant | null {
  try {
    const value = JSON.parse(process.env.TRACKER_LOCAL_SOURCE_GRANT || 'null') as ImportGrant | null
    if (!value || !hex.test(value.tokenHash) || !/^ep_[a-z0-9]{8,40}$/.test(value.episodeId)
      || !Number.isSafeInteger(value.expiresAt) || Date.now() >= value.expiresAt
      || !Array.isArray(value.files) || !value.files.length || value.files.length > 4) return null
    if (!value.files.every(file => /^[A-Za-z0-9_-]{1,120}\.mp4$/i.test(file.filename)
      && Number.isSafeInteger(file.bytes) && file.bytes > 0 && file.bytes <= 1_000_000_000
      && hex.test(file.sha256) && /^src_\d{13}_[a-f0-9]{32}$/.test(file.sourceAssetId)
      && new URL(file.originalUrl).protocol === 'https:')) return null
    if (new Set(value.files.map(file => file.filename)).size !== value.files.length
      || new Set(value.files.map(file => file.sourceAssetId)).size !== value.files.length) return null
    return value
  } catch { return null }
}

async function registered(file: FileGrant): Promise<SourceAsset | null> {
  try {
    const asset = await getSourceAsset(file.sourceAssetId)
    if (asset.sha256 !== file.sha256 || asset.bytes !== file.bytes) throw new Error('Source reservation does not match')
    return asset
  } catch (error) {
    if ((error as { code?: string })?.code === 'SOURCE_ASSET_NOT_FOUND') return null
    throw error
  }
}

export async function localSourceImport(req: Request, res: Response) {
  res.setHeader('Cache-Control', 'private, no-store')
  const grant = readGrant()
  const key = req.get('x-sync-key')?.trim() || ''
  if (!grant || req.params.episodeId !== grant.episodeId || key.length < 24
    || !await head(`tracker-sync/${digest(key)}/episodes/${grant.episodeId}.json`)) return res.sendStatus(404)
  if (req.method === 'GET') {
    const files = await Promise.all(grant.files.map(async file => ({
      filename: file.filename, bytes: file.bytes, source: await registered(file),
    })))
    return res.json({ ok: true, files })
  }
  const token = req.get('x-source-import-token')?.trim() || ''
  if (!token || !timingSafeEqual(Buffer.from(digest(token), 'hex'), Buffer.from(grant.tokenHash, 'hex'))) return res.sendStatus(403)
  const file = grant.files.find(item => item.filename === req.query.filename)
  if (!file || req.get('content-type') !== 'application/octet-stream' || Number(req.get('content-length')) !== file.bytes) return res.sendStatus(400)
  if (activeUploads.has(file.sourceAssetId)) return res.sendStatus(409)
  activeUploads.add(file.sourceAssetId)
  let temp: string | undefined
  try {
    const existing = await registered(file)
    if (existing) return res.json({ ok: true, source: existing })
    temp = await mkdtemp(join(tmpdir(), 'tracker-source-'))
    const path = join(temp, 'original.mp4')
    const hash = createHash('sha256')
    let received = 0
    const verifySize = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        received += chunk.length
        if (received > file.bytes) return callback(new Error('Source exceeds approved size'))
        hash.update(chunk)
        callback(null, chunk)
      },
    })
    await pipeline(req, verifySize, createWriteStream(path))
    if (received !== file.bytes || hash.digest('hex') !== file.sha256) return res.status(422).json({ error: '원본 파일 해시가 일치하지 않습니다.' })
    const metadata = await probeSourceFile(path, received)
    const blobPath = `source-collector/imports/${file.sourceAssetId}/${file.filename}`
    const uploaded = await putFile(blobPath, path, { access: 'private', contentType: 'video/mp4' })
    const source = await registerSourceAsset({
      id: file.sourceAssetId, platform: new URL(file.originalUrl).hostname, originalUrl: file.originalUrl,
      blobPath, blobUrl: uploaded.url, filename: file.filename, bytes: received, contentType: 'video/mp4',
      collectedAt: new Date().toISOString(), sha256: file.sha256, ...metadata,
    }, undefined, file.sourceAssetId)
    return res.json({ ok: true, source })
  } finally {
    activeUploads.delete(file.sourceAssetId)
    if (temp) await rm(temp, { recursive: true, force: true }).catch(() => {})
  }
}
