// 3D 자산 묶음 목록(경로·sha256)을 만들고, 권리 확인 뒤에만 비공개 R2 에 올린다. 기존 묶음은 덮어쓰지 않는다.
// 파일은 내용 해시 이름(anim3d/masters/files/)으로 한 번만 올라간다: 새 묶음은 바뀐 파일만 더하고 목록을 새로 쓴다.
//   tsx tools/anim3d-assets.ts <자산 폴더> <묶음 이름>             # 목록만 출력(업로드 없음)
//   ANIM3D_RIGHTS_CONFIRMED=yes tsx tools/anim3d-assets.ts <자산 폴더> <묶음 이름> --upload
//   ANIM3D_UNIVERSES=starwood … --upload                          # 권리를 확인한 세계관만: 그 세계관의 캐릭터·배경·소품만 담는다
//   … <묶음 이름> --manifest <파일>                                 # 목록을 파일로 쓴다. 그 sha256 을 ANIM3D_ASSETS_SHA256 에 넣으면 R2 열쇠 없이 API(job_anim3d_asset)로 올릴 수 있다
//   ANIM3D_TEST_UPLOAD=yes … test-<이름> --upload                 # 권리 확인 전 비공개 시험용. 이 이름의 묶음은 운영(on)에서 쓸 수 없다
// 중간에 끊기면 같은 명령을 다시 실행한다: 이미 올라간 파일은 건너뛰고, 목록은 모두 올라간 뒤에만 쓴다.
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { extname, join, relative } from 'node:path'
import { anim3dUniverses, assetFilePath } from '../lib/jobs/anim3d.js'

const [dir, pack, flag] = process.argv.slice(2)
if (!dir || !/^[\w.-]{1,60}$/.test(pack || '')) { console.error('사용법: tsx tools/anim3d-assets.ts <자산 폴더> <묶음 이름> [--upload]'); process.exit(2) }
const version = process.env.ANIM3D_MASTER_VERSION || '1.8.0-rc2'
const TYPES: Record<string, string> = { '.glb': 'model/gltf-binary', '.json': 'application/json', '.png': 'image/png', '.e5': 'application/octet-stream', '.f16': 'application/octet-stream' } // e5·f16: 구운 조명
const list = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? list(join(d, e.name)) : [join(d, e.name)]))
// 렌더에 쓰는 것만: 등록 목록이 가리키는 배경·소품·구운 조명 폴더, 바탕 결, 동작, 이 버전의 MASTER, 그리고 등록한 캐릭터·세계관. 옛 조명·옛 목록은 올리지 않는다
const rights = process.env.ANIM3D_RIGHTS_CONFIRMED === 'yes', testing = process.env.ANIM3D_TEST_UPLOAD === 'yes' && pack.startsWith('test-')
const only = anim3dUniverses({ ...process.env, ANIM3D_MODE: process.env.ANIM3D_UNIVERSES && !testing ? 'on' : '' }), universeFiles = existsSync(join(dir, 'universes')) ? list(join(dir, 'universes')).filter((f) => f.endsWith('.json') && (!only || relative(join(dir, 'universes'), f) === 'index.json' || only.includes(relative(join(dir, 'universes'), f).split(/[\\/]/)[0]))) : []
const cast = [...new Set(universeFiles.flatMap((f) => (JSON.parse(readFileSync(f, 'utf8')).characters ?? []) as string[]).map((r) => r.split('@')))] // 세계관이 부르는 캐릭터(이름@버전)
if (only?.some((id) => id !== 'globloani' && !universeFiles.some((f) => relative(join(dir, 'universes'), f).startsWith(`${id}/`)))) { console.error(`등록되지 않은 세계관이 있습니다: ${only.join(', ')}`); process.exit(2) }
const characters = only ? cast.map(([k, v]) => `characters/${k}/${v}`).filter((p) => existsSync(join(dir, p))) : ['characters'].filter((p) => existsSync(join(dir, p)))
const builtIn = !only || only.includes('globloani') || cast.some(([k, v]) => !existsSync(join(dir, `characters/${k}/${v}`))) // 기존 GlobloAni 캐릭터를 쓰는 세계관만 그 MASTER 를 담는다
if (flag === '--upload' && only && !only.includes('globloani') && builtIn) { console.error('GlobloAni 캐릭터를 쓰는 세계관입니다. 전체 권리를 확인한 뒤 올리세요.'); process.exit(1) }
const worlds = universeFiles.map((f) => readFileSync(f, 'utf8')) // 세계관이 가져온 배경·소품도 함께 담는다
const registry = [readFileSync(join(dir, 'env/registry.json'), 'utf8'), ...worlds].join('\n')
const refs = [...new Set([...registry.matchAll(/"(env\/[^"]+)"/g)].map((m) => m[1]))]
const paths = [...new Set(['env/registry.json', 'env/motions.json', 'env/motion_quality.json', 'env/tex', ...refs, ...(builtIn ? [`masters-${version}`] : []), ...characters, ...universeFiles.map((f) => relative(dir, f))]
  .flatMap((p) => { const full = join(dir, p); return statSync(full).isDirectory() ? list(full) : [full] }))]
  .filter((f) => TYPES[extname(f)]).sort()
const files = paths.map((f) => { const bytes = readFileSync(f); return { path: relative(dir, f), sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length } })
console.log(JSON.stringify({ pack, masterVersion: version, files: files.length, unique: new Set(files.map((f) => f.sha256)).size, bytes: files.reduce((n, f) => n + f.bytes, 0) }))
if (flag === '--manifest') { const text = JSON.stringify({ schema: 'anim3d-pack/1', masterVersion: version, files }); writeFileSync(process.argv[5], text); console.log(`ANIM3D_ASSETS_SHA256=${createHash('sha256').update(text).digest('hex')}`) }
if (flag === '--upload') {
  if (!rights && !testing && !only?.length) { console.error('캐릭터 이용 권리를 확인하기 전에는 올리지 않습니다(ANIM3D_RIGHTS_CONFIRMED=yes).'); process.exit(1) }
  const { createVercelJobBlobStore } = await import('../lib/jobs/blobs.js')
  const blobs = createVercelJobBlobStore(), manifest = `anim3d/masters/${pack}/manifest.json`
  if (await blobs.getJson(manifest)) { console.error('같은 이름의 묶음이 있습니다. 새 이름을 쓰세요.'); process.exit(1) }
  let sent = 0, kept = 0
  const queue = [...new Map(files.map((f) => [f.sha256 + extname(f.path), f])).values()], { head } = await import('../lib/objectStorage.js')
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let f = queue.shift(); f; f = queue.shift()) {
      const path = assetFilePath(f.path, f.sha256)
      if ((await head(path, { legacyFallback: false }))?.size === f.bytes) { kept += f.bytes; continue }
      await blobs.putBytes(path, readFileSync(join(dir, f.path)), TYPES[extname(f.path)]); sent += f.bytes
    }
  }))
  console.log(JSON.stringify({ sentBytes: sent, alreadyStoredBytes: kept }))
  await blobs.putJson(manifest, { schema: 'anim3d-pack/1', masterVersion: version, files })
  console.log(`업로드 완료: ${manifest}`)
}
