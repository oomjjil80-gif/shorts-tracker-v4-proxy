// 3D 자산 묶음 목록(경로·sha256)을 만들고, 권리 확인 뒤에만 비공개 R2 에 올린다. 기존 묶음은 덮어쓰지 않는다.
//   tsx tools/anim3d-assets.ts <자산 폴더> <묶음 이름>             # 목록만 출력(업로드 없음)
//   ANIM3D_RIGHTS_CONFIRMED=yes tsx tools/anim3d-assets.ts <자산 폴더> <묶음 이름> --upload
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'

const [dir, pack, flag] = process.argv.slice(2)
if (!dir || !/^[\w.-]{1,60}$/.test(pack || '')) { console.error('사용법: tsx tools/anim3d-assets.ts <자산 폴더> <묶음 이름> [--upload]'); process.exit(2) }
const version = process.env.ANIM3D_MASTER_VERSION || '1.3.0-rc1'
const list = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? list(join(d, e.name)) : [join(d, e.name)]))
const files = [join(dir, 'env'), join(dir, `masters-${version}`)].flatMap(list).filter((f) => /\.(glb|json)$/.test(f)).sort()
  .map((f) => ({ path: relative(dir, f), sha256: createHash('sha256').update(readFileSync(f)).digest('hex'), bytes: readFileSync(f).length }))
console.log(JSON.stringify({ pack, masterVersion: version, files: files.length, bytes: files.reduce((n, f) => n + f.bytes, 0) }))
if (flag === '--upload') {
  if (process.env.ANIM3D_RIGHTS_CONFIRMED !== 'yes') { console.error('캐릭터 이용 권리를 확인하기 전에는 올리지 않습니다(ANIM3D_RIGHTS_CONFIRMED=yes).'); process.exit(1) }
  const { createVercelJobBlobStore } = await import('../lib/jobs/blobs.js')
  const blobs = createVercelJobBlobStore(), prefix = `anim3d/masters/${pack}`
  if (await blobs.getJson(`${prefix}/manifest.json`)) { console.error('같은 이름의 묶음이 있습니다. 새 이름을 쓰세요.'); process.exit(1) }
  for (const f of files) await blobs.putBytes(`${prefix}/${f.path}`, readFileSync(join(dir, f.path)), f.path.endsWith('.glb') ? 'model/gltf-binary' : 'application/json')
  await blobs.putJson(`${prefix}/manifest.json`, { schema: 'anim3d-pack/1', masterVersion: version, files })
  console.log(`업로드 완료: ${prefix}`)
}
