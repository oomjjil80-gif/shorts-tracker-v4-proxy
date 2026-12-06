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
