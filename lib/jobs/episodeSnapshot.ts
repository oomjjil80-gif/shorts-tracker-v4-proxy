// 워크스페이스가 클라우드에 저장한 에피소드(SPB1)를 읽는다. 프로젝트 소유와 저장 내용을 서버가 직접 확인할 때 쓴다.
import type { JobBlobStore } from './blobs.js'

export async function openEpisodeSnapshot(blobs: JobBlobStore, ws: string, projectId: string, cloudRevision: string | undefined, errors: { mismatch: () => Error; snapshotRequired: () => Error }) {
  const prefix = 'tracker-sync/'+ws+'/episodes/'+projectId
  const manifest = await blobs.getJson<any>(prefix+'.json')
  if (!manifest || !cloudRevision || manifest.revision !== cloudRevision) throw errors.snapshotRequired()
  if (manifest.episodeId !== projectId) throw errors.mismatch()
  const chunkSize = 2 * 1024 * 1024
  const legacy = manifest.object && manifest.object.startsWith(prefix+'/legacy/') ? await blobs.getBytes(manifest.object) : null
  if (!legacy && !/^u[a-f0-9]{32}$/.test(manifest.activeSlot)) throw errors.mismatch()
  const chunk = (index: number) => blobs.getBytes(prefix+'/'+manifest.activeSlot+'/chunk-'+index+'.bin')
  const first = legacy || await chunk(0)
  if (!first || first.length < 8 || first.toString('ascii',0,4) !== 'SPB1') throw errors.mismatch()
  async function readRange(start: number, length: number) {
    if (!Number.isSafeInteger(start) || start < 0 || !Number.isSafeInteger(length) || length < 1 ||
        start+length > manifest.byteLength || length > 32*1024*1024) throw errors.mismatch()
    if (legacy) return legacy.subarray(start,start+length)
    const pieces: Buffer[] = []
    for (let position=start; position<start+length;) {
      const index = Math.floor(position/chunkSize), offset = position%chunkSize
      const data = index === 0 ? first : await chunk(index)
      const count = Math.min(chunkSize-offset,start+length-position)
      if (!data || data.length < offset+count) throw errors.mismatch()
      pieces.push(data.subarray(offset,offset+count))
      position += count
    }
    return Buffer.concat(pieces)
  }
  const headerLength = first.readUInt32LE(4)
  const header = JSON.parse((await readRange(8,headerLength)).toString())
  return { header, headerLength, readRange }
}
