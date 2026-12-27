// 옛 Vercel Blob 과 R2 의 목록을 비교한다(읽기 전용: 복사·삭제·쓰기 없음). Blob 에만 남은 데이터를 종류별로 센다.
import { list as blobList } from '@vercel/blob'
import { list } from './objectStorage.js'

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
