// 캐릭터·세계관 등록 명령(TASK 26). 결과는 비공개 자산 폴더(ANIM3D_ASSETS_DIR)에만 쓴다. 이미 있는 버전은 덮어쓰지 않는다.
//   node tools/anim3d-character.mjs add <신청서.json> [--motions used|all|none] [--jobs 3]   원본 GLB + 신청서 → MASTER 등록 + 동작 등급
//   node tools/anim3d-character.mjs inspect <원본.glb> [--body human|quad|robot] [--map '{…}']   원본의 관절·조각 보기(신청서의 rig.map·face.pick 에 적을 값)
//   node tools/anim3d-character.mjs sheet <key[@버전]>                                       등록 내용 보기(기존 9종도 같은 모양)
//   node tools/anim3d-character.mjs universe <세계관.json>                                    세계관 등록(등장인물·배경·소품이 실제로 있는지 확인)
//   node tools/anim3d-character.mjs list
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ASSETS, loadAssets, loadUniverse, readCharacter, registered, universes } from '../lib/anim3d/engine/assets.mjs';
import { characterSheet, checkUniverse, connect, isBuiltIn, lightsOf } from '../lib/anim3d/engine/registry.mjs';
import { CHARACTERS } from '../lib/anim3d/engine/characters.mjs';
import { SFX, BGM_MOODS } from '../lib/anim3d/engine/plan.mjs';
import { motionsUsed } from '../lib/anim3d/auto/autodirect.mjs';
import { readGlb } from '../lib/anim3d/glb.mjs';
import { buildCharacter } from '../lib/anim3d/register.mjs';
import { gradeRow } from '../lib/anim3d/grades.mjs';

const [cmd, file, ...rest] = process.argv.slice(2), opt = Object.fromEntries(rest.reduce((a, v, i) => (v.startsWith('--') ? [...a, [v.slice(2), rest[i + 1]]] : a), []));
const CHECK = fileURLToPath(new URL('../poc/anim-engine/tools/motions/check.mjs', import.meta.url)), json = (f) => JSON.parse(readFileSync(f, 'utf8')), stop = (m) => { console.error(m); process.exit(1); };
const run = (args) => new Promise((ok, no) => execFile(process.execPath, args, { env: { ...process.env, ANIM3D_ASSETS_DIR: ASSETS }, maxBuffer: 64e6 }, (e, out, err) => (e ? no(new Error(err || e.message)) : ok(out))));

/** 모션 캡처 동작을 이 캐릭터의 비율로 돌려 보고 등급을 매긴다(카메라·렌더 없음). 나눠서 동시에 돈다 */
async function gradeMotions(ref, which, jobs) {
  const all = Object.keys(json(join(ASSETS, 'env/motions.json')).clips), ids = which === 'all' ? all : motionsUsed().filter((id) => all.includes(id)), dir = mkdtempSync(join(tmpdir(), 'anim3d-grade-'));
  try {
    const parts = Array.from({ length: jobs }, (_, k) => ids.filter((_, i) => i % jobs === k)).filter((x) => x.length);
    await Promise.all(parts.map((p, k) => run([CHECK, '-', ref, p.join(','), join(dir, `${k}.json`)])));
    return Object.fromEntries(parts.flatMap((_, k) => json(join(dir, `${k}.json`))).map((r) => { const g = gradeRow(r); return [r.id, { grade: g.grade, ...(g.why.length ? { why: g.why.join(', ') } : {}) }]; }));
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

/** 원본과 같은 폴더(또는 그 아래)의 그림만 읽는다 */
const beside = (source) => (uri) => { const root = dirname(source), f = resolve(root, uri); if (!f.startsWith(root + sep)) throw new Error(`원본 폴더 밖의 그림입니다: ${uri}`); return readFileSync(f); };

if (cmd === 'inspect') { // 신청서를 쓰기 전에 원본을 들여다본다: 관절 이름과 서로 떨어진 조각의 자리
  const data = readFileSync(resolve(file)), g = readGlb(data), body = opt.body ?? 'human';
  let pieces; try { pieces = buildCharacter(data, { key: 'look', inspect: true, rig: { body, ...(opt.map ? { map: JSON.parse(opt.map) } : {}) } }, beside(resolve(file))).pieces; } catch (e) { pieces = e.message; }
  console.log(JSON.stringify({ joints: g.nodes.filter((n) => n.skin === undefined).map((n) => n.name), meshes: g.nodes.filter((n) => n.mesh !== undefined).map((n) => n.name) }));
  console.log(Array.isArray(pieces) ? pieces.map((p) => JSON.stringify(p)).join('\n') : pieces);
} else if (cmd === 'add') {
  const t0 = Date.now(), form = json(file), source = resolve(dirname(file), form.source), data = readFileSync(source);
  const dir = join(ASSETS, 'characters', form.key, form.version); if (existsSync(join(dir, 'character.json'))) stop(`이미 등록된 버전입니다: ${form.key}@${form.version} — 고치려면 version 을 올리세요(기존 MASTER 는 덮어쓰지 않습니다)`);
  if (isBuiltIn(form.key)) stop(`기존 캐릭터의 이름입니다: ${form.key}`);
  const clash = registered().map((r) => readCharacter(r).pack).find((p) => p.id === form.id && p.key !== form.key); if (clash) stop(`다른 캐릭터가 쓰는 번호입니다: ${form.id}(${clash.key})`);
  const { pack, master, glb, report } = buildCharacter(data, form, beside(source)), built = Date.now();
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'master.glb'), glb);
  const record = { pack, master, source: { file: form.source, sha256: createHash('sha256').update(data).digest('hex') }, report }, save = () => { writeFileSync(join(dir, 'character.json.tmp'), JSON.stringify(record)); renameSync(join(dir, 'character.json.tmp'), join(dir, 'character.json')); };
  save();
  try { // 등록이 끝까지 되지 않으면 반쪽 자료를 남기지 않는다(이번에 만든 두 파일만 지운다)
    if (pack.rig.body !== 'quad' && opt.motions !== 'none') { record.grades = await gradeMotions(`${form.key}@${form.version}`, opt.motions ?? 'used', Number(opt.jobs ?? 3)); save(); }
    if (pack.motion?.avoid?.length) { record.grades = { ...record.grades, ...Object.fromEntries(pack.motion.avoid.map((id) => [id, { ...record.grades?.[id], grade: 'FAIL', why: '등록 자료에서 뺀 동작' }])) }; save(); } // 자동 연출이 고르지 않게 한다
  } catch (e) { rmSync(join(dir, 'character.json'), { force: true }); rmSync(join(dir, 'master.glb'), { force: true }); throw e; }
  const n = (g) => Object.values(record.grades ?? {}).filter((x) => x.grade === g).length;
  console.log(JSON.stringify({ ok: true, character: `${form.key}@${form.version}`, id: form.id, joints: report.joints, made: report.made, ghost: report.ghost, turned: report.yaw, meshes: report.meshes, expressions: report.expressions, notes: report.notes, glbKB: Math.round(glb.length / 1024), motions: { PASS: n('PASS'), WARNING: n('WARNING'), FAIL: n('FAIL') }, seconds: { build: (built - t0) / 1000, total: (Date.now() - t0) / 1000 } }, null, 1));
} else if (cmd === 'universe') {
  const u = checkUniverse(json(file)), out = join(ASSETS, 'universes', u.id, `${u.version}.json`); if (existsSync(out)) stop(`이미 등록된 버전입니다: ${u.id}@${u.version} — version 을 올리세요`);
  for (const [k, v] of Object.entries(u.sound?.sfx ?? {})) if (!SFX.includes(k) || (v !== null && !SFX.includes(v))) stop(`sound.sfx.${k}: 없는 효과음 ${v} (${SFX.join(', ')})`);
  for (const [k, v] of Object.entries(u.sound?.bgm ?? {})) if (!BGM_MOODS.includes(k) || !BGM_MOODS.includes(v)) stop(`sound.bgm.${k}: 없는 분위기 ${v} (${BGM_MOODS.join(', ')})`);
  mkdirSync(dirname(out), { recursive: true }); writeFileSync(out, JSON.stringify(u, null, 1));
  let a; try { a = loadUniverse(`${u.id}@${u.version}`); connect(a.masters); } catch (e) { rmSync(out); stop(`세계관 자료가 맞지 않습니다: ${e.message}`); }
  const names = new Map(); for (const k of Object.keys(a.masters.characters)) for (const w of CHARACTERS[k].words) { if (names.has(w)) { rmSync(out); stop(`같은 이름을 두 캐릭터가 씁니다: ${w}(${names.get(w)}, ${k})`); } names.set(w, k); }
  const index = join(ASSETS, 'universes/index.json'), now = existsSync(index) ? json(index) : { universes: {} }; now.universes[u.id] = u.version; writeFileSync(`${index}.tmp`, JSON.stringify(now, null, 1)); renameSync(`${index}.tmp`, index);
  console.log(JSON.stringify({ ok: true, universe: `${u.id}@${u.version}`, characters: Object.keys(a.masters.characters), backgrounds: Object.keys(a.registry.backgrounds), props: Object.keys(a.registry.props).length, lights: lightsOf(a.masters.packs.universe) }, null, 1));
} else if (cmd === 'sheet') {
  const [key, version] = file.split('@');
  if (isBuiltIn(key)) console.log(JSON.stringify(characterSheet(key, loadAssets({ actors: [{ master: `x@${version ?? '1.8.0-rc2'}` }] }).masters.characters[key]), null, 1));
  else { const ref = version ? file : registered().filter((r) => r.startsWith(`${key}@`)).at(-1) ?? stop(`등록되지 않은 캐릭터: ${key}`), c = readCharacter(ref); connect({ packs: { characters: [c.pack] } }); console.log(JSON.stringify(characterSheet(key, c.master), null, 1)); }
} else if (cmd === 'list') console.log(JSON.stringify({ universes: universes(), characters: [...Object.keys(CHARACTERS), ...registered()] }, null, 1));
else stop('inspect · add · universe · sheet · list 가운데 하나');
