import { timingSafeEqual } from 'node:crypto'

export const WORKER_WAKE_PATH = '/internal/worker-wake'
export const WORKER_WAKE_PORT = 3445
const WAKE_HEADER = 'x-tracker-worker-wake'
const RAILWAY_WAKE_URL = 'https://tracker-api-continuity-production.up.railway.app' + WORKER_WAKE_PATH

export function authorizedWorkerWake(expected: string | undefined, provided: unknown): boolean {
  if (!expected || typeof provided !== 'string') return false
  const actual = Buffer.from(provided)
  const secret = Buffer.from(expected)
  return actual.length === secret.length && timingSafeEqual(actual, secret)
}

export async function sendWorkerWake(url: string, token: string, method: 'GET' | 'POST' = 'POST', fetcher = fetch): Promise<boolean> {
  try {
    const result = await fetcher(url, {
      method, headers: { [WAKE_HEADER]: token }, redirect: 'error',
      cache: 'no-store', signal: AbortSignal.timeout(900)
    })
    return result.status === 204
  } catch {
    return false
  }
}

export async function notifyProductionWorker() {
  const token = process.env.WORKER_WAKE_TOKEN
  if (!token) return
  const url = process.env.VERCEL === '1' ? RAILWAY_WAKE_URL : process.env.WORKER_WAKE_PRIVATE_URL
  if (!url) return
  if (!await sendWorkerWake(url, token) && !await sendWorkerWake(url, token)) {
    console.warn('[jobs] worker wake unavailable; committed job remains queued')
  }
}

export function wakeToken(headers: Record<string, unknown>) {
  return headers[WAKE_HEADER]
}

export function isDatabaseQuota(error: unknown): boolean {
  return (error as { code?: string } | null)?.code === '53000'
}
