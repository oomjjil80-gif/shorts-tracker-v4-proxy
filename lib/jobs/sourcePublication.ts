import type { JobBlobStore } from './blobs.js'
import type { Job, StageRun } from './types.js'

export const SOURCE_CHANNEL_KEY = 'senior_longform'
export const isSourceShort = (job: Pick<Job, 'profile'>) => job.profile === 'source_shorts'
const trim = (value: unknown, max: number) => typeof value === 'string' ? value.trim().slice(0, max) : ''

export function sourceRights(input: any) {
  const status = ['permission', 'license'].includes(input?.status) ? String(input.status) : 'unknown'
  return {
    status,
    creator: trim(input?.creator, 200),
    scope: trim(input?.scope, 1000),
    evidence: trim(input?.evidence, 2000),
    permitsPublication: input?.permitsPublication === true,
  }
}

export function rightsAllowPublication(input: unknown) {
  const rights = sourceRights(input)
  return rights.status !== 'unknown' && rights.permitsPublication && !!(rights.creator && rights.scope && rights.evidence)
}

export const sourceRightsPath = (workspace: string, sourceId: string) => `source-publication/v1/${workspace}/${sourceId}.json`

export async function loadSourceRights(blobs: JobBlobStore, workspace: string, sourceId: string) {
  return sourceRights(await blobs.getJson(sourceRightsPath(workspace, sourceId)))
}

// Source jobs have a single render input. Reject declarations the compiler would otherwise ignore.
export function sourceRequestMatchesAsset(value: unknown, sourceId: string): boolean {
  if (!value || typeof value !== 'object') return true
  if (Array.isArray(value)) return value.every(item => sourceRequestMatchesAsset(item, sourceId))
  for (const [name, item] of Object.entries(value)) {
    if (name === 'sourceAssetId' && item !== sourceId) return false
    if (name === 'sourceVideo' && (!item || item.sourceAssetId !== sourceId)) return false
    if (['sourceAssetIds', 'originalSourceFiles', 'sources'].includes(name)) {
      if (!Array.isArray(item) || !item.every(source =>
        (typeof source === 'string' ? source : source?.sourceAssetId) === sourceId)) return false
    }
    if (!sourceRequestMatchesAsset(item, sourceId)) return false
  }
  return true
}

export async function verifiedSourcePublication(
  blobs: JobBlobStore, job: Pick<Job, 'workspaceId' | 'sourceAssetId'>, manifestHash: string,
  manifestRef: string | null, registered?: (sourceId: string) => Promise<boolean>,
) {
  if (!manifestRef?.startsWith('manifests/')) return null
  const manifest: any = await blobs.getJson(manifestRef)
  if (manifest?.manifestHash !== manifestHash || !Array.isArray(manifest.payload?.cuts)) return null
  const cuts = manifest.payload.cuts.filter((cut: any) => cut?.mediaType === 'source_video')
  // Every CUT names the registry source it was taken from. A single-source job's cuts all name the job source; a multi-source
  // edit (06) may also name other registered sources, and EVERY distinct source must be registered and permit publication.
  if (!cuts.length || cuts.some((cut: any) => typeof cut.sourceVideo?.sourceAssetId !== 'string')) return null
  const ids: string[] = [...new Set<string>(cuts.map((cut: any) => cut.sourceVideo.sourceAssetId))]
  if (!ids.includes(job.sourceAssetId)) return null
  const all = [job.sourceAssetId, ...ids.filter((id) => id !== job.sourceAssetId)]
  const rights = []
  for (const id of all) {
    if (registered && !await registered(id)) return null
    const r = await loadSourceRights(blobs, job.workspaceId, id)
    if (!rightsAllowPublication(r)) return null
    rights.push(r)
  }
  if (rights.length === 1) return rights[0]
  // the credit names every creator once (the upload text must not credit only the primary source)
  const creators = [...new Set(rights.map((r) => r.creator).filter(Boolean))]
  return { ...rights[0], creator: creators.join(', ') }
}

export function sourceManifestRef(render: StageRun | null | undefined, compile: StageRun | null | undefined,
  hash: string, renderRef: string): string | null {
  const rendered = (render?.result as any)?.variants?.find((variant: any) =>
    variant.manifestHash === hash && variant.renderRef === renderRef)
  if (typeof rendered?.manifestRef === 'string') return rendered.manifestRef
  // Older source jobs recorded a single manifest as the COMPILE output.
  if (!rendered && render?.outputRef !== renderRef) return null
  return compile?.outputHash === hash ? compile.outputRef : null
}

export async function sourceUploadText(
  blobs: JobBlobStore,
  job: Job,
  runs: StageRun[],
  source: { title?: string; originalUrl?: string } | null,
  creator: string
) {
  const result = (stage: StageRun['stage']) => runs.filter(run => run.stage === stage && run.status === 'SUCCEEDED').at(-1)?.result as any
  const selected = result('AUTO_QC')?.variants?.find((v: any) => v.manifestHash === job.approvedManifestHash)
  const planRef = result('PLAN')?.variants?.find((v: any) => v.variantId === selected?.variantId)?.planRef
  const plan = typeof planRef === 'string' && planRef.startsWith('plans/') ? await blobs.getJson<any>(planRef) : null
  const variant = plan?.variantPlan
  const title = trim(variant?.headline, 100) || trim(source?.title, 100)
  if (!title) return null
  const phrases = (Array.isArray(variant?.voiceover?.lines) ? variant.voiceover.lines : Array.isArray(variant?.events) ? variant.events : [])
    .map((line: any) => trim(line?.text, 200)).filter(Boolean) as string[]
  const excerpt = [...new Set(phrases)].slice(0, 3).join(' ')
  const description = [excerpt || title, creator ? `원작자: ${creator}` : '', source?.originalUrl ? `원본: ${source.originalUrl}` : ''].filter(Boolean).join('\n\n')
  return { title, description, tags: ['지구촌 별별일', '해외 영상', '한국어 해설'], hashtags: ['#지구촌별별일', '#Shorts'], pinnedComment: '이 장면에서 가장 눈에 띈 순간은 어디였나요?' }
}
