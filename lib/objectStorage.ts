import { createHash, createHmac } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { Readable } from 'node:stream'
import * as vercelBlob from '@vercel/blob'
import { chunkIndexOfPath, logChunkDiag } from './chunkDiagnostics.js'

type PutOpts = {
  access?: 'private' | 'public'
  addRandomSuffix?: boolean
  allowOverwrite?: boolean
  contentType?: string
  cacheControlMaxAge?: number
}
type GetOpts = { access?: 'private' | 'public'; useCache?: boolean; identityEncoding?: boolean }
type ListOpts = { prefix?: string; limit?: number; cursor?: string }

const r2Configured = () => Boolean(
  process.env.R2_ENDPOINT &&
  process.env.R2_BUCKET &&
  process.env.R2_ACCESS_KEY_ID &&
  process.env.R2_SECRET_ACCESS_KEY
)

const awsEncode = (value: string) =>
  encodeURIComponent(value).replace(/[!'()*]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase())

const keyUri = (path: string) => '/' + [String(process.env.R2_BUCKET || ''), ...String(path).split('/')].map(awsEncode).join('/')

const endpoint = () => {
  const raw = String(process.env.R2_ENDPOINT || '').trim().replace(/\/$/, '')
  if (!raw) throw new Error('R2_ENDPOINT is not configured')
  return new URL(raw)
}

const sha256Hex = (body: string | Buffer) => createHash('sha256').update(body).digest('hex')
const hmac = (key: Buffer | string, value: string) => createHmac('sha256', key).update(value).digest()
const hmacHex = (key: Buffer | string, value: string) => createHmac('sha256', key).update(value).digest('hex')

function amzNow(now = new Date()) {
  const iso = now.toISOString().replace(/[:-]|\.\d{3}/g, '')
  return { amzDate: iso, dateStamp: iso.slice(0, 8) }
}

function signingKey(secret: string, dateStamp: string) {
  const date = hmac('AWS4' + secret, dateStamp)
  const region = hmac(date, 'auto')
  const service = hmac(region, 's3')
  return hmac(service, 'aws4_request')
}

function queryString(entries: Array<[string, string]>) {
  return entries
    .map(([k, v]) => [awsEncode(k), awsEncode(v)] as const)
    .sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]))
    .map(([k, v]) => `${k}=${v}`)
    .join('&')
}

function credentials() {
  const accessKeyId = String(process.env.R2_ACCESS_KEY_ID || '').trim()
  const secretAccessKey = String(process.env.R2_SECRET_ACCESS_KEY || '').trim()
  if (!accessKeyId || !secretAccessKey) throw new Error('R2 credentials are not configured')
  return { accessKeyId, secretAccessKey }
}

async function signedFetch(
  method: 'GET' | 'PUT' | 'HEAD',
  path: string,
  opts: { body?: string | Buffer; contentType?: string; query?: Array<[string, string]>; file?: { path: string; size: number }; ifNoneMatch?: boolean; ifMatch?: string; identityEncoding?: boolean } = {}
) {
  const base = endpoint()
  const { accessKeyId, secretAccessKey } = credentials()
  const { amzDate, dateStamp } = amzNow()
  const body = opts.body ?? ''
  // a file body is streamed from disk (never loaded into memory): its payload is sent UNSIGNED, the length is signed
  const payloadHash = opts.file ? 'UNSIGNED-PAYLOAD' : sha256Hex(body)
  const canonicalUri = keyUri(path)
  const canonicalQuery = queryString(opts.query || [])
  const host = base.host
  const headers: Record<string, string> = {
    host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate,
  }
  if (opts.contentType) headers['content-type'] = opts.contentType
  if (opts.file) headers['content-length'] = String(opts.file.size)
  if (opts.ifNoneMatch) headers['if-none-match'] = '*'
  if (opts.ifMatch) headers['if-match'] = opts.ifMatch
  const signedHeaderNames = Object.keys(headers).sort()
  const canonicalHeaders = signedHeaderNames.map((k) => `${k}:${headers[k].trim()}\n`).join('')
  const signedHeaders = signedHeaderNames.join(';')
  const canonicalRequest = [method, canonicalUri, canonicalQuery, canonicalHeaders, signedHeaders, payloadHash].join('\n')
  const scope = `${dateStamp}/auto/s3/aws4_request`
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(canonicalRequest)].join('\n')
  const signature = hmacHex(signingKey(secretAccessKey, dateStamp), stringToSign)
  const authorization = `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`
  const url = `${base.origin}${canonicalUri}${canonicalQuery ? '?' + canonicalQuery : ''}`
  const requestHeaders: Record<string, string> = { ...headers, Authorization: authorization }
  delete requestHeaders.host
  if (opts.identityEncoding) requestHeaders['accept-encoding'] = 'identity'
  if (opts.file) return fetch(url, { method, headers: requestHeaders, body: Readable.toWeb(createReadStream(opts.file.path)) as any, duplex: 'half' } as any)
  return fetch(url, {
    method,
    headers: requestHeaders,
    ...(method === 'PUT' ? { body: typeof body === 'string' ? body : new Uint8Array(body) } : {}),
  })
}

function isNotFoundError(error: any) {
  const detail = `${String(error?.name || '')} ${String(error?.code || '')} ${String(error?.message || error || '')}`
  return /BlobNotFound|not.?found|does not exist|404/i.test(detail)
}

function xmlDecode(value: string) {
  return value
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

// 청크 객체의 R2 PUT 시작·종료 시점(진단). 경로(작업공간 해시 포함)·본문은 기록하지 않고 청크 번호·크기·상태·경과 시간만 남긴다.
async function timedChunkPut<T extends { status: number }>(path: string, bytes: number, run: () => Promise<T>): Promise<T> {
  const index = chunkIndexOfPath(path)
  if (index === null) return run()
  const started = Date.now()
  logChunkDiag('r2-put-start', { index, bytes })
  try { const res = await run(); logChunkDiag('r2-put-end', { index, bytes, status: res.status, ms: Date.now() - started }); return res }
  catch (error: any) { logChunkDiag('r2-put-failed', { index, bytes, ms: Date.now() - started, error: String(error?.name || 'Error') }); throw error }
}

async function r2Put(path: string, body: string | Buffer, opts: PutOpts = {}) {
  const res = await timedChunkPut(path, Buffer.byteLength(body), () => signedFetch('PUT', path, { body, contentType: opts.contentType }))
  if (!res.ok) throw new Error(`R2 PUT failed (${res.status}): ${await res.text()}`)
  return { url: `${endpoint().origin}${keyUri(path)}`, etag: res.headers.get('etag') || null }
}

async function r2PutFile(path: string, filePath: string, opts: PutOpts = {}) {
  const { size } = await stat(filePath)
  const res = await signedFetch('PUT', path, { contentType: opts.contentType, file: { path: filePath, size } })
  if (!res.ok) throw new Error(`R2 PUT (file) failed (${res.status}): ${await res.text()}`)
  return { url: `${endpoint().origin}${keyUri(path)}`, etag: res.headers.get('etag') || null, size }
}

async function r2Get(path: string, identityEncoding?: boolean) {
  const res = await signedFetch('GET', path, { identityEncoding })
  if (res.status === 404) return null
  if (!res.ok || !res.body) throw new Error(`R2 GET failed (${res.status}): ${await res.text()}`)
  return {
    statusCode: 200,
    stream: res.body,
    blob: {
      size: Number(res.headers.get('content-length') || 0),
      pathname: path,
      contentType: res.headers.get('content-type') || undefined,
      etag: res.headers.get('etag') || undefined,
    },
  }
}

async function r2Head(path: string) {
  const res = await signedFetch('HEAD', path)
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`R2 HEAD failed (${res.status})`)
  let sizeHeader = res.headers.get('content-length')
  let contentType = res.headers.get('content-type') || undefined
  let etag = res.headers.get('etag') || undefined

  // R2 can return 0/omit Content-Length on HEAD. LIST includes the
  // authoritative object Size, so use that without downloading the object.
  if (sizeHeader === null || Number(sizeHeader) === 0) {
    const page = await r2List({ prefix: path, limit: 1 })
    const exact = page.blobs.find((blob) => blob.pathname === path)
    if (exact) sizeHeader = String(exact.size)
  }

  return {
    pathname: path,
    size: Number(sizeHeader || 0),
    contentType,
    etag,
  }
}

async function r2List(opts: ListOpts = {}) {
  const query: Array<[string, string]> = [
    ['list-type', '2'],
    ['prefix', String(opts.prefix || '')],
    ['max-keys', String(Math.max(1, Math.min(1000, Number(opts.limit || 100))))],
  ]
  if (opts.cursor) query.push(['continuation-token', String(opts.cursor)])
  const res = await signedFetch('GET', '', { query })
  if (!res.ok) throw new Error(`R2 LIST failed (${res.status}): ${await res.text()}`)
  const xml = await res.text()
  const blobs = [...xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)]
    .map((m) => {
      const block = m[1]
      const key = block.match(/<Key>([\s\S]*?)<\/Key>/)?.[1]
      if (!key) return null
      const rawSize = block.match(/<Size>(\d+)<\/Size>/)?.[1]
      return { pathname: xmlDecode(key), size: Number(rawSize || 0) }
    })
    .filter((blob): blob is { pathname: string; size: number } => blob !== null)
  const hasMore = /<IsTruncated>true<\/IsTruncated>/.test(xml)
  const cursorMatch = xml.match(/<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/)
  return { blobs, hasMore, cursor: cursorMatch ? xmlDecode(cursorMatch[1]) : null }
}

async function r2Presign(path: string, validForMs = 60 * 60 * 1000) {
  const base = endpoint()
  const { accessKeyId, secretAccessKey } = credentials()
  const { amzDate, dateStamp } = amzNow()
  const scope = `${dateStamp}/auto/s3/aws4_request`
  const expires = Math.max(1, Math.min(604800, Math.floor(validForMs / 1000)))
  const canonicalUri = keyUri(path)
  const query: Array<[string, string]> = [
    ['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'],
    ['X-Amz-Credential', `${accessKeyId}/${scope}`],
    ['X-Amz-Date', amzDate],
    ['X-Amz-Expires', String(expires)],
    ['X-Amz-SignedHeaders', 'host'],
  ]
  const canonicalQuery = queryString(query)
  const canonicalHeaders = `host:${base.host}\n`
  const canonicalRequest = ['GET', canonicalUri, canonicalQuery, canonicalHeaders, 'host', 'UNSIGNED-PAYLOAD'].join('\n')
  const stringToSign = ['AWS4-HMAC-SHA256', amzDate, scope, sha256Hex(canonicalRequest)].join('\n')
  const signature = hmacHex(signingKey(secretAccessKey, dateStamp), stringToSign)
  const url = `${base.origin}${canonicalUri}?${canonicalQuery}&X-Amz-Signature=${signature}`
  return { url, validUntil: Date.now() + expires * 1000 }
}

// New writes go to R2 when configured. Reads fall back to the old private
// Vercel Blob store so existing source assets/jobs keep working during cutover.
export async function put(path: string, body: string | Buffer, opts: PutOpts = {}) {
  if (r2Configured()) return r2Put(path, body, opts)
  return (vercelBlob as any).put(path, body, opts)
}

// Atomic create-once: true = this call created the object, false = it already existed (another request won).
// R2: conditional PUT (If-None-Match: *, 412 when present). Vercel Blob: allowOverwrite:false rejects an existing path.
export async function putIfAbsent(path: string, body: string, contentType = 'application/json'): Promise<boolean> {
  if (r2Configured()) {
    const res = await timedChunkPut(path, Buffer.byteLength(body), () => signedFetch('PUT', path, { body, contentType, ifNoneMatch: true }))
    if (res.status === 412 || res.status === 409) return false
    if (!res.ok) throw new Error(`R2 conditional PUT failed (${res.status}): ${await res.text()}`)
    return true
  }
  try { await (vercelBlob as any).put(path, body, { access: 'private', addRandomSuffix: false, allowOverwrite: false, contentType }); return true }
  catch (e: any) { if (/already exists|exists/i.test(String(e?.message || e))) return false; throw e }
}

// Compare-and-swap write. expectedEtag === null: create only if absent (If-None-Match: *). Otherwise: replace only if the stored
// object still has that ETag (If-Match). { ok:false } when the precondition fails — the caller must re-read; there is NO unconditional fallback.
// R2: conditional PUT (412 on mismatch). Vercel Blob: allowOverwrite:false / ifMatch (BlobPreconditionFailedError).
export async function putIfMatch(path: string, body: string | Buffer, expectedEtag: string | null, opts: PutOpts = {}): Promise<{ ok: true; etag: string | null } | { ok: false; status?: number; code?: string }> {
  const contentType = opts.contentType || 'application/json'
  if (r2Configured()) {
    const res = await signedFetch('PUT', path, expectedEtag === null ? { body, contentType, ifNoneMatch: true } : { body, contentType, ifMatch: expectedEtag })
    if (res.status === 412 || res.status === 409) {
      // 거절한 저장소의 상태와 오류 코드를 돌려준다(진단용: 조건 불일치(412)인지 동시 쓰기 충돌(409)인지 구분). 본문 전체는 싣지 않는다.
      const code = (await res.text().catch(() => '')).match(/<Code>([^<]{1,60})<\/Code>/)?.[1]
      return { ok: false, status: res.status, ...(code ? { code } : {}) }
    }
    if (!res.ok) throw new Error(`R2 conditional PUT failed (${res.status}): ${await res.text()}`)
    return { ok: true, etag: res.headers.get('etag') || null }
  }
  try {
    const blob: any = await (vercelBlob as any).put(path, body, {
      access: 'private', addRandomSuffix: false, contentType, cacheControlMaxAge: opts.cacheControlMaxAge,
      ...(expectedEtag === null ? { allowOverwrite: false } : { allowOverwrite: true, ifMatch: expectedEtag })
    })
    return { ok: true, etag: blob?.etag || null }
  } catch (e: any) {
    if (e?.name === 'BlobPreconditionFailedError' || /precondition|already exists|exists/i.test(String(e?.message || e))) return { ok: false }
    throw e
  }
}

// Large files (a 60-120+ minute MP4 / narration): streamed from disk to the store, never read whole into memory.
export async function putFile(path: string, filePath: string, opts: PutOpts = {}) {
  if (r2Configured()) return r2PutFile(path, filePath, opts)
  return (vercelBlob as any).put(path, createReadStream(filePath), opts)
}

export async function get(path: string, opts: GetOpts = {}) {
  if (r2Configured()) {
    const value = await r2Get(path, opts.identityEncoding)
    if (value) return value
  }
  try {
    return await (vercelBlob as any).get(path, opts)
  } catch (error: any) {
    if (isNotFoundError(error)) return null
    // R2를 쓰는 서버에서 옛 저장소 읽기가 막혀도(정지·403) 목록 조회(head)는 동작한다:
    // 옛 저장소에도 정말 없는 경로만 '없음'으로 돌려준다. 있는데 못 읽는 데이터는 그대로 오류(없는 것으로 취급하지 않음).
    if (r2Configured() && await legacyMissing(path)) return null
    throw error
  }
}
async function legacyMissing(path: string) {
  try { return !(await (vercelBlob as any).head(path)) } catch (e: any) { return isNotFoundError(e) }
}

export async function head(path: string) {
  if (r2Configured()) {
    const value = await r2Head(path)
    if (value) return value
  }
  try {
    return await (vercelBlob as any).head(path)
  } catch (error: any) {
    if (isNotFoundError(error)) return null
    throw error
  }
}

export async function list(opts: ListOpts = {}) {
  if (r2Configured()) return r2List(opts)
  return (vercelBlob as any).list(opts)
}

export async function presign(path: string, validForMs = 60 * 60 * 1000) {
  if (r2Configured()) {
    const exists = await r2Head(path)
    if (exists) return r2Presign(path, validForMs)
  }
  const mod: any = vercelBlob
  if (!mod.issueSignedToken || !mod.presignUrl) return null
  const token = await mod.issueSignedToken({ pathname: path, operations: ['get'] })
  const validUntil = Date.now() + validForMs
  const signed = await mod.presignUrl(token, { pathname: path, operation: 'get', validUntil, access: 'private' })
  return { url: signed.presignedUrl, validUntil }
}

export function storageBackend() {
  return r2Configured() ? 'r2' : 'vercel-blob'
}
