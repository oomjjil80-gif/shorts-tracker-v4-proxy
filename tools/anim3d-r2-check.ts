// 3D 시험 환경 점검(읽기 전용): 공통 자산 묶음, CUT 영상, 접근 차단. 저장소에 쓰거나 지우지 않고 AI·렌더도 부르지 않는다.
//   R2_* 와 ANIM3D_ASSETS_PACK 을 준 뒤: tsx tools/anim3d-r2-check.ts <API 주소> <허용된 연결 키가 든 파일>
// 키는 파일에서만 읽고 출력하지 않는다.
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { assetFilePath } from '../lib/jobs/anim3d.js'
import { createVercelJobBlobStore, sha256 } from '../lib/jobs/blobs.js'
import { head, list } from '../lib/objectStorage.js'

const [api, keyFile] = process.argv.slice(2), pack = process.env.ANIM3D_ASSETS_PACK
if (!api || !keyFile || !pack) { console.error('사용법: ANIM3D_ASSETS_PACK=<묶음> tsx tools/anim3d-r2-check.ts <API 주소> <연결 키 파일>'); process.exit(2) }
const key = readFileSync(keyFile, 'utf8').trim(), ws = sha256(key), blobs = createVercelJobBlobStore()
const r2Url = (path: string) => `${String(process.env.R2_ENDPOINT).replace(/\/$/, '')}/${process.env.R2_BUCKET}/${path}`
let failed = 0
const say = (name: string, ok: boolean, detail: string) => { if (!ok) failed++; console.log(`${ok ? 'PASS' : 'FAIL'} ${name} — ${detail}`) }
const each = async <T>(items: T[], run: (x: T) => Promise<void>, n = 8) => { const queue = [...items]; await Promise.all(Array.from({ length: n }, async () => { for (let x = queue.shift(); x !== undefined; x = queue.shift()) await run(x) })) }
const all = async (prefix: string) => { const out: any[] = []; let cursor: string | undefined; do { const page: any = await list({ prefix, limit: 1000, cursor }); out.push(...page.blobs); cursor = page.hasMore ? page.cursor : undefined } while (cursor); return out }

const manifest = await blobs.getJson<{ files: Array<{ path: string; sha256: string; bytes: number }> }>(`anim3d/masters/${pack}/manifest.json`)
if (!manifest) { console.error('자산 묶음이 없습니다.'); process.exit(1) }
const wanted = new Map(manifest.files.map((f) => [assetFilePath(f.path, f.sha256), f.bytes]))
let bad = 0
await each([...wanted], async ([path, bytes]) => { if ((await head(path, { legacyFallback: false }))?.size !== bytes) bad++ })
const stored = await all('anim3d/masters/files/')
say('MASTER 공통 자산', bad === 0, `${wanted.size}개 ${(([...wanted.values()].reduce((a, b) => a + b, 0)) / 1e6).toFixed(0)}MB, 빠지거나 크기가 다른 파일 ${bad}개`)
say('중복 업로드 없음', stored.length === new Set(stored.map((x) => /([0-9a-f]{64})/.exec(x.pathname)?.[1])).size, `저장된 파일 ${stored.length}개가 모두 서로 다른 내용`)

const cuts = (await all(`anim3d/${ws}/cuts/`)).filter((x) => x.pathname.endsWith('.mp4'))
let wrong = 0, bytes = 0
await each(cuts, async (x) => { const mp4 = await blobs.getBytes(x.pathname), meta = await blobs.getJson<{ sha256: string }>(x.pathname.replace(/\.mp4$/, '.json')); bytes += mp4?.length ?? 0; if (!mp4 || !meta || sha256(mp4) !== meta.sha256) wrong++ }, 3)
say('CUT 영상', cuts.length > 0 && wrong === 0, `${cuts.length}개 ${(bytes / 1e6).toFixed(1)}MB, 기록한 해시와 다른 파일 ${wrong}개`)

const open = await fetch(r2Url([...wanted.keys()][0])), cutOpen = cuts[0] ? await fetch(r2Url(cuts[0].pathname)) : null
say('주소로 직접 열기 차단', [400, 401, 403].includes(open.status) && (!cutOpen || [400, 401, 403].includes(cutOpen.status)), `자산 ${open.status}, CUT ${cutOpen?.status ?? '-'}`)
const ask = async (k: string | null, body: any) => { const r = await fetch(`${api.replace(/\/$/, '')}/api/story`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(k ? { 'X-Sync-Key': k } : {}) }, body: JSON.stringify(body) }); return { status: r.status, data: await r.json().catch(() => ({})) as any } }
const probe = { taskType: 'job_anim3d_check', probe: true }, none = await ask(null, probe), mine = await ask(key, probe), other = await ask(randomBytes(24).toString('hex'), probe)
say('연결 키 없는 요청 차단', none.status === 401, `HTTP ${none.status}`)
say('허용된 작업공간', mine.data.enabled === true, `enabled=${mine.data.enabled}`)
say('허용되지 않은 작업공간 차단', other.data.enabled === false, `enabled=${other.data.enabled}`)
process.exit(failed ? 1 : 0)
