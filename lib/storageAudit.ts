// 옛 Vercel Blob 과 R2 의 목록을 비교하고, Blob 에만 남은 데이터를 R2 로 복사한다. Blob 은 읽기만 한다(삭제·쓰기 없음).
import { createHash } from 'node:crypto'
import { get as blobGet, list as blobList } from '@vercel/blob'
import { get, list, putIfAbsent } from './objectStorage.js'

type Page = { blobs: Array<{ pathname: string; size: number; uploadedAt?: Date | string }>; hasMore: boolean; cursor?: string | null }
type Lister = (o: { prefix?: string; limit?: number; cursor?: string }) => Promise<Page>
async function all(page: Lister, maxPages = 40) {
  const found: Page['blobs'] = []; let cursor: string | undefined, more = true
  for (let i = 0; more && i < maxPages; i++) { const r = await page({ limit: 1000, cursor }); found.push(...r.blobs); more = r.hasMore; cursor = r.cursor ?? undefined }
  return { found, complete: !more }
}
export async function auditLegacyBlob(o: { blob?: Lister; r2?: Lister } = {}) {
  let old: Awaited<ReturnType<typeof all>>
  try { old = await all(o.blob ?? ((x) => blobList(x) as Promise<Page>)) }
  catch (e: any) { return { readable: false, reason: String(e?.message || e).slice(0, 200) } }
  const now = await all(o.r2 ?? (list as Lister)), have = new Map(now.found.map((b) => [b.pathname, b.size]))
  const kinds: Record<string, { files: number; bytes: number; onlyInBlob: number; onlyInBlobBytes: number }> = {}
  let newest = ''
  for (const b of old.found) {
    const k = kinds[b.pathname.split('/')[0]] ??= { files: 0, bytes: 0, onlyInBlob: 0, onlyInBlobBytes: 0 }
    k.files++; k.bytes += b.size
    if (!have.has(b.pathname)) { k.onlyInBlob++; k.onlyInBlobBytes += b.size }
    const at = b.uploadedAt ? new Date(b.uploadedAt).toISOString() : ''; if (at > newest) newest = at
  }
  const sum = (f: (k: (typeof kinds)[string]) => number) => Object.values(kinds).reduce((n, k) => n + f(k), 0)
  return { readable: true, complete: old.complete && now.complete, files: old.found.length, bytes: sum((k) => k.bytes), onlyInBlob: sum((k) => k.onlyInBlob), onlyInBlobBytes: sum((k) => k.onlyInBlobBytes), newestUpload: newest || null, kinds, r2: { files: now.found.length, bytes: now.found.reduce((n, b) => n + b.size, 0) } }
}

const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex')
const bytesOf = async (r: any) => (r?.stream && r.statusCode === 200 ? Buffer.from(await new Response(r.stream).arrayBuffer()) : null)
type CopyDeps = { blob: Lister; r2: Lister; read: (path: string) => Promise<{ bytes: Buffer; contentType?: string } | null>; create: (path: string, bytes: Buffer, contentType: string) => Promise<boolean>; readBack: (path: string) => Promise<Buffer | null> }
const real: CopyDeps = {
  blob: (x) => blobList(x) as Promise<Page>, r2: list as Lister,
  read: async (path) => { const r: any = await blobGet(path, { access: 'private', useCache: false }), bytes = await bytesOf(r); return bytes && { bytes, contentType: r.blob?.contentType } },
  create: putIfAbsent, readBack: async (path) => bytesOf(await get(path, { legacyFallback: false })),
}
/**
 * R2 에 없는 옛 파일을 같은 경로로 복사하고, R2 에서 다시 읽어 sha256 이 같은지 확인한다. 이미 있는 R2 파일은 덮어쓰지 않는다.
 * 한 번에 maxMs 만큼만 하고 남은 수를 돌려주므로 0 이 될 때까지 다시 부른다. 확인한 목록은 R2 의 migrations/vercel-blob/ 에 남긴다.
 * 에피소드 저장본(tracker-sync/<작업공간>/episodes)은 처음부터 R2 에만 있고 '없음'이 뜻을 가지므로 복사하지 않고 따로 센다.
 */
export async function copyLegacyBlob(o: Partial<CopyDeps> & { maxMs?: number } = {}) {
  const d = { ...real, ...o }, old = await all(d.blob), now = await all(d.r2), have = new Set(now.found.map((b) => b.pathname))
  if (!old.complete || !now.complete) throw new Error('저장소 목록을 끝까지 읽지 못해 복사하지 않았습니다.')
  const missing = old.found.filter((b) => !have.has(b.pathname)), skipped = missing.filter((b) => /^tracker-sync\/[0-9a-f]{64}\/episodes\//.test(b.pathname))
  const queue = missing.filter((b) => !skipped.includes(b)), until = Date.now() + (o.maxMs ?? 40_000)
  const copied: Array<{ path: string; bytes: number; sha256: string }> = [], failed: Array<{ path: string; reason: string }> = []
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let b = queue.shift(); b; b = queue.shift()) {
      if (Date.now() > until) { queue.unshift(b); return }
      try {
        const from = await d.read(b.pathname)
        if (!from || from.bytes.length !== b.size) throw new Error('Blob 에서 온전히 읽지 못했습니다')
        await d.create(b.pathname, from.bytes, from.contentType || 'application/octet-stream')
        const back = await d.readBack(b.pathname), digest = sha256(from.bytes)
        if (!back || sha256(back) !== digest) throw new Error('R2 에 저장한 내용이 다릅니다')
        copied.push({ path: b.pathname, bytes: b.size, sha256: digest })
      } catch (e: any) { failed.push({ path: b.pathname, reason: String(e?.message || e).slice(0, 160) }) }
    }
  }))
  if (copied.length) await d.create(`migrations/vercel-blob/${Date.now()}.json`, Buffer.from(JSON.stringify({ copied })), 'application/json')
  return { copied: copied.length, copiedBytes: copied.reduce((n, c) => n + c.bytes, 0), remaining: queue.length, skipped: skipped.length, failed }
}
