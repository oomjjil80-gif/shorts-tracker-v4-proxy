import mediaInfoFactory from 'mediainfo.js'
import { createRequire } from 'node:module'
import { open } from 'node:fs/promises'

const require = createRequire(import.meta.url)

// Read the collected bytes, never a platform page or client-supplied duration.
// A separate instance per request keeps concurrent Function calls independent.
export function probeSourceMedia(bytes: Buffer) {
  return probeMedia(bytes.length, (size, offset) => bytes.subarray(offset, offset + size))
}

export async function probeSourceFile(path: string, bytes: number) {
  const file = await open(path, 'r')
  try {
    return await probeMedia(bytes, async (size, offset) => {
      const buffer = Buffer.alloc(Math.min(size, bytes - offset))
      const { bytesRead } = await file.read(buffer, 0, buffer.length, offset)
      return buffer.subarray(0, bytesRead)
    })
  } finally { await file.close() }
}

async function probeMedia(bytes: number, read: (size: number, offset: number) => Uint8Array | Promise<Uint8Array>) {
  const info = await mediaInfoFactory({
    format: 'object',
    locateFile: () => require.resolve('mediainfo.js/MediaInfoModule.wasm')
  })
  try {
    const result = await info.analyzeData(bytes, read)
    const tracks = result.media?.track || []
    const video = tracks.find(t => t['@type'] === 'Video')
    const general = tracks.find(t => t['@type'] === 'General')
    const audio = tracks.find(t => t['@type'] === 'Audio')
    const duration = Number(general?.Duration || video?.Duration)
    const width = Number(video?.Width), height = Number(video?.Height)
    if (!video || !Number.isFinite(duration) || duration <= 0 || !width || !height) {
      throw new Error('Collected file has no readable video duration or dimensions')
    }
    return { duration, width, height, videoCodec: String(video.Format || ''), audioCodec: audio ? String(audio.Format || '') : null }
  } finally { info.close() }
}
