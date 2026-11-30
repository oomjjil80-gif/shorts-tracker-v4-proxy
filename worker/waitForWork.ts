import { createServer } from 'node:http'
import { authorizedWorkerWake, wakeToken, WORKER_WAKE_PATH, WORKER_WAKE_PORT } from '../lib/jobs/workerWake.js'

export const IDLE_RECONCILE_MS = 30 * 60_000
export const QUOTA_RETRY_MS = 30 * 60_000

export function createWorkWait() {
  let pending = false
  let resolve: (() => void) | undefined
  return {
    wake() {
      pending = true
      resolve?.()
    },
    consume() { pending = false },
    stop() { resolve?.() },
    async wait(ms: number) {
      if (pending) return
      await new Promise<void>((done) => {
        const finish = () => {
          clearTimeout(timer)
          resolve = undefined
          done()
        }
        const timer = setTimeout(finish, ms)
        resolve = finish
      })
    }
  }
}

export async function listenForWorkerWake(token: string, wake: () => void, port = WORKER_WAKE_PORT) {
  const server = createServer((req, res) => {
    if (req.url !== WORKER_WAKE_PATH || (req.method !== 'GET' && req.method !== 'POST')) {
      res.writeHead(404).end()
    } else if (!authorizedWorkerWake(token, wakeToken(req.headers))) {
      res.writeHead(401).end()
    } else {
      if (req.method === 'POST') wake()
      res.writeHead(204, { 'Cache-Control': 'no-store' }).end()
    }
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '::', () => {
      server.off('error', reject)
      resolve()
    })
  })
  return server
}
