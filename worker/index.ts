// Long-running Production Worker.
// ops: verify trigger for Golden #110 Hosting is deliberately not decided here: any always-on Node process
// (container/VM) with DATABASE_URL + BLOB_READ_WRITE_TOKEN can run `npm run worker`.
import { hostname } from 'node:os'
import { createPgDbFromEnv } from '../lib/jobs/db.js'
import { createJobStore } from '../lib/jobs/store.js'
import { createVercelJobBlobStore } from '../lib/jobs/blobs.js'
import { getSourceAsset } from '../lib/sourceAssetRegistry.js'
import { runOnce } from './runJob.js'
import { anim3dWorker } from '../lib/jobs/anim3d.js'
import { createBlockStore } from '../lib/jobs/blockStore.js'
import { createBlockGate } from '../lib/jobs/blockRuntime.js'
import { runStyleExamplesOnce } from './oneoffStyleExamples.js'
import { installUsageMeter } from '../lib/generative/usageLedger.js'
import { runStartupRechecks } from './startupRechecks.js'
import { isDatabaseQuota } from '../lib/jobs/workerWake.js'
import { createWorkWait, IDLE_RECONCILE_MS, listenForWorkerWake, QUOTA_RETRY_MS } from './waitForWork.js'
import { COLLECT_EVERY_MS, collectTrending } from '../lib/trending/trending.js'
import { get as blobGet } from '../lib/objectStorage.js'
import { createBlobSourceFileResolver } from './sourceFile.js'
import { analyzeExecutor } from './stages/analyze.js'
import { createPlanExecutor } from './stages/plan.js'
import { compileExecutor } from './stages/compile.js'
import { renderExecutor } from './stages/render.js'
import { createAutoQcExecutor } from './stages/autoQc.js'
import { decisionExecutor, finalExecutor, packageExecutor } from './stages/finish.js'
import type { ReferenceProfile } from '../lib/reference/contracts.js'
import { generativePlanExecutor, createGenerativeAssetExecutor } from './stages/generative.js'
import { withWisdomThumbnail } from './stages/wisdomThumbnail.js'
import { createModuleRegistry, stageExecutorsFor } from './modules/registry.js'
import { createLongformPlanExecutor, createLongformAssetExecutor, longformRenderExecutor, longformPackageExecutor } from './stages/longform.js'

// every paid OpenAI call is metered (model, tokens, estimated USD) per job stage: see lib/generative/usageLedger.ts
installUsageMeter()
const workerId = process.env.WORKER_ID || `${hostname()}-${process.pid}`
// Back off during inactivity instead of querying Postgres every two seconds.
const pollMs = Math.max(1000, Number(process.env.WORKER_POLL_MS || 2000))
const idlePollMaxMs = Math.max(pollMs, Number(process.env.WORKER_IDLE_POLL_MAX_MS || 60000))
// Model-assisted planning is a paid external call, so it is explicit opt-in even if a provider key exists.
const openAi = process.env.WORKER_AI_PLANNER === 'on' && process.env.OPENAI_API_KEY
  ? { apiKey: process.env.OPENAI_API_KEY, model: process.env.OPENAI_PLAN_MODEL || process.env.OPENAI_MODEL || 'gpt-5-mini' }
  : null
async function jobReferenceProfile(job:any, blobs:any): Promise<ReferenceProfile|null> {
  const path=String(job.referenceProfileRef||'').trim(); if(!path) return null
  const p=await blobs.getJson(path) as ReferenceProfile | null
  if(!p||p.schema!=='reference-profile/1'||p.profileVersion!==1) throw new Error('job reference profile is invalid or missing')
  return p
}

async function main() {
  // Profile -> module wiring (lib/jobs/profiles.ts + worker/modules/registry.ts) is checked before anything runs.
  const apiKey = process.env.OPENAI_API_KEY
  const executors = stageExecutorsFor(createModuleRegistry({
    analyze: analyzeExecutor, sourcePlan: createPlanExecutor({ openAi, resolveReferenceProfile: jobReferenceProfile }),
    wisdomPlan: generativePlanExecutor, wisdomAsset: createGenerativeAssetExecutor({ apiKey }),
    compile: compileExecutor, render: renderExecutor, autoQc: createAutoQcExecutor(null, jobReferenceProfile),
    decision: decisionExecutor, final: finalExecutor, shortsPackage: withWisdomThumbnail(packageExecutor, { apiKey }),
    longformPlan: createLongformPlanExecutor({ apiKey }), longformAsset: createLongformAssetExecutor({ apiKey }),
    longformRender: longformRenderExecutor, longformPackage: longformPackageExecutor
  }))
  const db = await createPgDbFromEnv()
  const store = createJobStore(db)
  // block engine: jobs bound to a Recipe are gated on their approvals; every other job runs exactly as before
  const blocks = createBlockGate(createBlockStore(db), async (jobId, stage) => { const r: any = await store.getLatestSucceeded(jobId, stage); return r ? { inputHash: r.inputHash ?? null, outputRef: r.outputRef ?? null, outputHash: r.outputHash ?? null, result: r.result ?? null } : null })
  const startupOperations = process.env.WORKER_RUN_STARTUP_OPERATIONS !== 'off'
  const assetRerunJobIds = startupOperations ? await runStartupRechecks(store, process.env, (line) => console.log(`[worker ${workerId}] ${line}`)) : new Set<string>()
  const decisionJobId = startupOperations ? String(process.env.DECISION_RECOMMENDED_JOB_ID || '').trim() : ''
  if (decisionJobId && assetRerunJobIds.has(decisionJobId)) console.log(`[worker ${workerId}] DECISION_RECOMMENDED_JOB_ID skipped: SUPERSEDED_BY_PLAN_OR_ASSET_RECHECK job=${decisionJobId}`)
  else if (decisionJobId) {
    try {
      const job = await store.approveRecommended({ jobId: decisionJobId })
      console.log(`[worker ${workerId}] DECISION_RECOMMENDED_JOB_ID job=${job.id} -> queued ${job.stage}`)
    } catch (e: any) {
      console.log(`[worker ${workerId}] DECISION_RECOMMENDED_JOB_ID skipped: ${String(e?.code || e?.message || e)}`)
    }
  }

  const blobs = createVercelJobBlobStore()
  // ONE-OFF (operator, STYLE_EXAMPLES_RUN): the candidate 그림체 example pictures, in the background; never touches jobs
  if (startupOperations) void runStyleExamplesOnce({ env: process.env, blobs, workerId, log: (line) => console.log(`[worker ${workerId}] ${line}`) }).catch((e) => console.log(`[worker ${workerId}] [style-examples] stopped: ${String(e?.message || e).replace(/sk-[A-Za-z0-9_-]+/g, '[key]')}`))
  const verifyFinalJobId = startupOperations ? String(process.env.FINAL_VERIFY_JOB_ID || '').trim() : ''
  if (verifyFinalJobId) {
    try {
      const runs = await store.listStageRuns(verifyFinalJobId)
      const fin = [...runs].reverse().find((r: any) => r.stage === 'FINAL' && r.status === 'SUCCEEDED')
      const ref = String(fin?.outputRef || '')
      if (!ref.startsWith('renders/')) throw new Error('FINAL_RENDER_MISSING')
      const signed = await blobs.presign?.(ref)
      if (!signed?.url) throw new Error('FINAL_RENDER_NOT_SIGNABLE')
      console.log(`[worker ${workerId}] FINAL_VERIFY_JOB_ID job=${verifyFinalJobId} url=${signed.url} validUntil=${signed.validUntil}`)
    } catch (e: any) {
      console.log(`[worker ${workerId}] FINAL_VERIFY_JOB_ID skipped: ${String(e?.code || e?.message || e)}`)
    }
  }
  const anim3d = anim3dWorker()
  const work = createWorkWait()
  const token = process.env.WORKER_WAKE_TOKEN
  const listener = token ? await listenForWorkerWake(token, work.wake) : null
  let stopping = false
  for (const sig of ['SIGTERM', 'SIGINT'] as const) process.on(sig, () => { stopping = true; work.stop() })
  console.log(`[worker ${workerId}] started wake=${listener ? 'enabled' : 'polling'}`)
  const trendKey = process.env.TRENDING_COLLECT !== 'off' ? process.env.YOUTUBE_API_KEY : undefined
  let nextTrendAt = trendKey ? 0 : Infinity
  let trendRun: Promise<void> | undefined
  let idlePollMs = pollMs
  while (!stopping) {
    work.consume()
    try {
      const resolveSourceAsset = async (id:string) => {
        if (id.startsWith('src_gen_')) {
          const generated:any=await blobs.getJson(`generative-sources/${id}.json`)
          if(!generated) throw Object.assign(new Error('generated source asset not ready'),{code:'SOURCE_ASSET_NOT_FOUND'})
          return generated
        }
        return getSourceAsset(id) as any
      }
      const out = await runOnce({ store, blobs, workerId, executors, resolveSourceAsset, resolveSourceFile: createBlobSourceFileResolver(blobGet as any), leaseMs: 120_000, blocks, anim3d })
      const now = Date.now()
      if (!stopping && trendKey && now >= nextTrendAt && !trendRun) {
        nextTrendAt = now + COLLECT_EVERY_MS
        trendRun = collectTrending(db, { apiKey: trendKey, now: new Date(now) }).then((r) => {
          if (r.ran) console.log(`[worker ${workerId}] [trending] KR=${r.inserted.KR} GLOBAL=${r.inserted.GLOBAL}${r.errors.length ? ` errors=${JSON.stringify(r.errors)}` : ''}`)
          if (r.nextAt && r.nextAt < nextTrendAt) {
            nextTrendAt = r.nextAt
            work.wake()
          }
        }).catch((e: any) => {
          console.error(`[worker ${workerId}] [trending] failed: ${String(e?.message || e).replace(/key=[^&\s]+/g, 'key=[hidden]')}`)
        }).finally(() => { trendRun = undefined })
      }
      if (out.ran) {
        idlePollMs = pollMs
        let detail = ''
        if (out.outcome === 'failed' || out.outcome === 'retry') {
          try {
            const runs = await store.listStageRuns(out.jobId)
            const last = [...runs].reverse().find((r) => r.stage === out.stage && r.status === 'FAILED')
            if (last?.error) detail = ` error=${JSON.stringify(last.error)}`
          } catch (e: any) {
            detail = ` error_lookup_failed=${JSON.stringify(String(e?.message || e))}`
          }
        }
        console.log(`[worker ${workerId}] job=${out.jobId} stage=${out.stage} -> ${out.outcome}${detail}`)
      } else if (!stopping) {
        const nextClaimAt = listener ? await store.nextClaimAt(executors.map(({ stage }) => stage), anim3d) : null
        const interval = listener ? IDLE_RECONCILE_MS : idlePollMs
        const scanAt = Math.min(now + interval, nextClaimAt ?? Infinity, nextTrendAt)
        if (!stopping) await work.wait(Math.max(pollMs, scanAt - Date.now()))
        idlePollMs = Math.min(idlePollMaxMs, idlePollMs * 2)
      }
    } catch (e: any) {
      if (isDatabaseQuota(e)) {
        console.warn(`[worker ${workerId}] database quota (53000); next scheduled check in 30 minutes`)
        nextTrendAt = Math.max(nextTrendAt, Date.now() + QUOTA_RETRY_MS)
        // Drop a stale signal from before the failed claim. A fresh, authenticated post-commit signal can resume sooner.
        work.consume()
        if (!stopping) await work.wait(QUOTA_RETRY_MS)
      } else {
        console.error(`[worker ${workerId}] error`, e?.message || e)
        if (!stopping) await work.wait(idlePollMs)
        idlePollMs = Math.min(idlePollMaxMs, idlePollMs * 2)
      }
    }
  }
  listener?.close()
  await trendRun
  await db.close?.()
  console.log(`[worker ${workerId}] stopped`)
}

main().catch((e) => { console.error(e); process.exit(1) })
