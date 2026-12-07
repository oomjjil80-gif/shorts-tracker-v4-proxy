import { isWisdomShorts } from '../../lib/jobs/profiles.js'
import { runGate, runCheck, type CheckResult, type GateResult } from '../../lib/qc/gate.js'
import { putAddressed } from '../../lib/jobs/blobs.js'
import { sha256 } from '../../lib/jobs/blobs.js'
import { compileJobPlan } from '../../lib/tracker-core/jobCompile.js'
import { StageError, type SourceAssetLike, type StageContext, type StageExecutor } from '../types.js'

const MAX_SHORTS_SECONDS = 180

type CompiledVariant = { variantId: string; label: string; planRef: string; manifestHash: string; manifestRef: string; identity: any[]; gate: GateResult; totalDuration: number }

async function compileOne(ctx: Pick<StageContext, 'job' | 'blobs'>, sourceAsset: SourceAssetLike, planRef: string, variantId: string, label: string, registrySet: Map<string, SourceAssetLike> | null = null, resolved: (id: string) => Promise<SourceAssetLike>): Promise<CompiledVariant> {
  const { job, blobs } = ctx
  const plan: any = await blobs.getJson(planRef)
  if (!plan) throw new StageError('PLAN_MISSING', `plan blob not found: ${planRef}`)

  // Generated Wisdom media is authoritative: older ASSET runs may have a timed plan
  // based on intended segment durations that exceeds the real concatenated MP4.
  // Normalize only the compile-time copy; paid assets and immutable stored plans stay untouched.
  if (isWisdomShorts(job.profile) && Number(sourceAsset.duration) > 0 && plan?.variantPlan) {
    const mediaEnd = Number(Number(sourceAsset.duration).toFixed(2))
    const vp = plan.variantPlan
    if (Array.isArray(vp.beats) && vp.beats.length) vp.beats = vp.beats.map((b:any) => ({ ...b, trimEnd: Math.min(Number(b.trimEnd ?? mediaEnd), mediaEnd) }))
    if (Array.isArray(vp.events)) vp.events = vp.events.map((e:any) => ({ ...e, start: Math.min(Number(e.start ?? 0), mediaEnd), end: Math.min(Number(e.end ?? mediaEnd), mediaEnd) })).filter((e:any) => e.end > e.start)
  }

  // 06: a plan naming plan.sourceAssetIds is a multi-source edit. Every named source is resolved from the registry (no id the
  // registry cannot resolve), and the primary (first) id must be the job's own source.
  let sourceAssets: SourceAssetLike[] | null = null
  const planIds: string[] | null = Array.isArray(plan?.sourceAssetIds) && plan.sourceAssetIds.length > 1 ? plan.sourceAssetIds : null
  if (planIds) {
    if (planIds[0] !== job.sourceAssetId) throw new StageError('PLAN_INVALID', 'plan.sourceAssetIds[0] must be the job source')
    try { sourceAssets = await Promise.all(planIds.map((id) => id === sourceAsset.sourceAssetId ? sourceAsset : resolved(id))) }
    catch (e: any) { throw new StageError(e?.code === 'SOURCE_ASSET_NOT_FOUND' ? 'SOURCE_ASSET_NOT_FOUND' : 'SOURCE_LOOKUP_FAILED', String(e?.message || e), e?.code !== 'SOURCE_ASSET_NOT_FOUND') }
    registrySet = new Map(sourceAssets.map((a) => [a.sourceAssetId, a]))
  }

  let compiled
  try { compiled = compileJobPlan({ jobId: job.id, plan, sourceAsset, ...(sourceAssets ? { sourceAssets } : {}) }) }
  catch (e: any) { throw new StageError('PLAN_INVALID', String(e?.message || e)) }
  const { manifest, identity } = compiled

  const checks: Array<() => Promise<CheckResult>> = [
    () => runCheck('manifest.compiled', true, () => ({ status: manifest.ok ? 'PASS' : 'FAIL', evidence: manifest.issues })),
    () => runCheck('source.identity_complete', true, () => {
      const missing = identity.filter((i: any) => !i.sourceAssetId || !i.blobPath || !i.sha256)
      return { status: identity.length > 0 && missing.length === 0 ? 'PASS' : 'FAIL', evidence: { identity, missing } }
    }),
    () => runCheck('source.matches_registry', true, () => {
      // single source: the job's own registry record. multi-source (06): every identity entry matches ITS registry record and
      // every source the plan named is actually used by a cut (an unused declared source is a plan error, not a free rider).
      const reg = (i: any) => registrySet ? registrySet.get(i.sourceAssetId) : (i.sourceAssetId === sourceAsset.sourceAssetId ? sourceAsset : undefined)
      const bad = identity.filter((i: any) => { const r = reg(i); return !r || i.blobPath !== r.blobPath || (r.sha256 && i.sha256 !== r.sha256) })
      const unused = registrySet ? [...registrySet.keys()].filter((id) => !identity.some((i: any) => i.sourceAssetId === id)) : []
      return { status: identity.length > 0 && bad.length === 0 && unused.length === 0 ? 'PASS' : 'FAIL', evidence: { bad, unused } }
    }),
    () => runCheck('timeline.duration', true, () => {
      const d = manifest.payload.totalDuration
      return { status: d > 0 && d <= MAX_SHORTS_SECONDS ? 'PASS' : 'FAIL', evidence: { totalDuration: d, max: MAX_SHORTS_SECONDS } }
    }),
    () => runCheck('plan.events_all_mapped', false, () => {
      const dropped = manifest.issues.filter((i: any) => i.code === 'event-outside-segments')
      return { status: dropped.length === 0 ? 'PASS' : 'FAIL', evidence: dropped }
    })
  ]
  const gate = await runGate(checks)
  const stored = await putAddressed(blobs, 'manifests', { schema: manifest.schema, manifestHash: manifest.manifestHash, compilerVersion: manifest.compilerVersion, identity, payload: manifest.payload })
  // manifestHash (content of the manifest) is the identity; the blob path is only its storage address.
  return { variantId, label, planRef, manifestHash: manifest.manifestHash, manifestRef: stored.path, identity, gate, totalDuration: manifest.payload.totalDuration }
}

// COMPILE: every plan variant -> immutable RenderManifest (Blob, content-addressed) + compile QC gate.
// A P0-style job (client-supplied plan) has one variant; a P1 job compiles every variant PLAN produced.
export const compileExecutor: StageExecutor = {
  stage: 'COMPILE',
  estimateUsd: () => 0,
  inputHash: (job) => sha256(`${job.planRef}|${job.planRev}|${job.sourceAssetId}`),

  async run(ctx) {
    const { job, resolveSourceAsset, previous } = ctx
    if (!job.planRef) throw new StageError('PLAN_MISSING', 'job has no plan revision to compile')

    let sourceAsset
    try { sourceAsset = await resolveSourceAsset(job.sourceAssetId) }
    catch (e: any) {
      if (e?.code === 'SOURCE_ASSET_NOT_FOUND') throw new StageError('SOURCE_ASSET_NOT_FOUND', String(e.message))
      throw new StageError('SOURCE_LOOKUP_FAILED', String(e?.message || e), true)
    }

    // Variants come from PLAN only while that PLAN output is still the job's current plan (a revision resets this).
    const planRun = await previous('PLAN')
    const assetRun = isWisdomShorts(job.profile) ? await previous('ASSET') : null
    const timedPlanRef = (assetRun?.result as any)?.timedPlanRef as string | undefined
    const planned = (planRun?.result as any)?.variants as Array<{ variantId: string; label: string; planRef: string }> | undefined
    const useVariants = !!planned?.length && planRun?.outputRef === job.planRef
    const list = timedPlanRef ? [{ variantId: 'v1', label: '추천', planRef: timedPlanRef }] : useVariants ? planned! : [{ variantId: 'v1', label: '추천', planRef: job.planRef }]

    const variants: CompiledVariant[] = []
    for (const v of list) variants.push(await compileOne(ctx, sourceAsset, v.planRef, v.variantId, v.label, null, resolveSourceAsset))

    const passing = variants.filter((v) => v.gate.decision === 'PASS')
    if (!passing.length) {
      for (const v of variants) {
        const failed = (v.gate as any)?.checks?.filter((c:any)=>c.status !== 'PASS') ?? []
        console.info(`[COMPILE_QC] job=${job.id} variant=${v.variantId} decision=${v.gate.decision} failed=${JSON.stringify(failed)}`)
      }
    }
    const lead = passing[0] ?? variants[0]
    return {
      outputRef: lead.manifestRef,
      outputHash: lead.manifestHash,
      result: { manifestHash: lead.manifestHash, identity: lead.identity, gate: lead.gate, totalDuration: lead.totalDuration, variants },
      // blocked only if NO variant can proceed
      wait: passing.length ? undefined : 'QC_BLOCKED'
    }
  }
}
