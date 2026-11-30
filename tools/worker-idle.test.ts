import assert from 'node:assert/strict'
import test from 'node:test'
import { createWorkWait, IDLE_RECONCILE_MS, listenForWorkerWake, QUOTA_RETRY_MS } from '../worker/waitForWork.js'
import { isDatabaseQuota, sendWorkerWake, WORKER_WAKE_PATH } from '../lib/jobs/workerWake.js'
import { createJobStore } from '../lib/jobs/store.js'
import { createTestDb } from './testDb.js'

test('authenticated POST wakes the worker, probe and rejected callers do not', async () => {
  const work = createWorkWait()
  let signals = 0
  const server = await listenForWorkerWake('test-token', () => { signals++; work.wake() }, 0)
  try {
    const address = server.address()
    assert.ok(address && typeof address !== 'string')
    const url = 'http://127.0.0.1:' + address.port + WORKER_WAKE_PATH
    assert.equal(await sendWorkerWake(url, 'wrong'), false)
    assert.equal(await sendWorkerWake(url, 'test-token', 'GET'), true)
    assert.equal(signals, 0)
    const waiting = work.wait(IDLE_RECONCILE_MS)
    try {
      assert.equal(await sendWorkerWake(url, 'test-token'), true)
      await waiting
      assert.equal(signals, 1)
    } finally {
      work.stop()
    }
    await work.wait(IDLE_RECONCILE_MS) // signal arriving before the next wait is preserved
    work.consume()
    const stopped = work.wait(QUOTA_RETRY_MS)
    let done = false
    void stopped.then(() => { done = true })
    await new Promise<void>((resolve) => setImmediate(resolve))
    assert.equal(done, false)
    work.stop()
    await stopped
    assert.equal(isDatabaseQuota({ code: '53000' }), true)
    assert.equal(isDatabaseQuota({ code: '53300' }), false)
  } finally {
    server.close()
  }
})

test('the queue schedules delayed retries and expired leases while preserving atomic claims', async () => {
  const db = await createTestDb()
  const now = new Date()
  const store = createJobStore(db, { clock: () => now })
  try {
    assert.equal(await store.nextClaimAt(['ANALYZE']), null)
    const { job } = await store.createJob({
      workspaceId: 'idle-test', profile: 'source_shorts', sourceAssetId: 'fixture', idempotencyKey: 'idle-test'
    })
    const retryAt = new Date(now.getTime() + 15_000)
    await db.query('UPDATE production_jobs SET run_after=$2 WHERE id=$1', [job.id, retryAt])
    assert.equal(await store.nextClaimAt([job.stage]), retryAt.getTime())
    assert.equal(await store.claimJob({ workerId: 'a', stages: [job.stage] }), null)
    await db.query('UPDATE production_jobs SET run_after=NULL WHERE id=$1', [job.id])
    const attempts = await Promise.all(['a', 'b'].map(workerId => store.claimJob({ workerId, stages: [job.stage], leaseMs: 60_000 })))
    assert.equal(attempts.filter(Boolean).length, 1)
    assert.equal(await store.nextClaimAt([job.stage]), now.getTime() + 60_001)
  } finally {
    await db.close?.()
  }
})
