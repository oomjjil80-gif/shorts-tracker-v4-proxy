// 그린 CUT 조각을 렌더가 끝난 뒤에도 남겨 두는 보관함(render.mjs --store). 조각 이름은 내용(프레임·엔진·MASTER·설정·조명)의 해시라
// 카메라나 동작을 고친 CUT 만 이름이 달라져 다시 그리고, 엔진이나 MASTER 가 바뀌면 옛 조각은 쓰이지 않는다.
// 무제한으로 쌓이지 않게 한도(기본 1.5GB)를 넘으면 오래 안 쓴 것부터 지운다. 보관함이 만든 part_*.mp4 만 지우며 완성 영상과 에셋은 건드리지 않는다.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const PART = /^part_[0-9a-f]{16}\.mp4$/;
export function openStore(dir, { limitMb = 1500, days = 30, now = Date.now() } = {}) {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, 'store.json');
  let meta = {}; try { meta = JSON.parse(readFileSync(file, 'utf8')).parts ?? {}; } catch { /* 처음 */ }
  const save = () => { writeFileSync(`${file}.tmp`, JSON.stringify({ schema: 'anim3d-store/1', limitMb, parts: meta }, null, 1)); renameSync(`${file}.tmp`, file); };
  return {
    path: (hash) => join(dir, `part_${hash}.mp4`),
    /** 이번 렌더가 쓴 조각을 적는다: [{file, cut, frames, base}] */
    record(list) { for (const { file: f, ...info } of list) { const name = f.split(/[/\\]/).pop(); if (existsSync(f)) meta[name] = { ...meta[name], ...info, bytes: statSync(f).size, made: meta[name]?.made ?? new Date(now).toISOString(), used: now }; } save(); },
    /** 한도 정리. base(엔진·MASTER·설정)가 다른 조각을 먼저, 그다음 오래 안 쓴 순서로 지운다. keep 은 이번에 쓴 것 */
    prune({ base, keep = [] } = {}) {
      const kept = new Set(keep.map((f) => f.split(/[/\\]/).pop())), rows = readdirSync(dir).filter((n) => PART.test(n)).map((n) => ({ n, bytes: statSync(join(dir, n)).size, used: meta[n]?.used ?? statSync(join(dir, n)).mtimeMs, old: Boolean(meta[n]) && meta[n].base !== base }));
      let total = rows.reduce((s, r) => s + r.bytes, 0), removed = 0;
      for (const r of rows.sort((a, b) => Number(b.old) - Number(a.old) || a.used - b.used)) {
        if (kept.has(r.n) || (total <= limitMb * 1e6 && now - r.used < days * 864e5)) continue;
        rmSync(join(dir, r.n), { force: true }); delete meta[r.n]; total -= r.bytes; removed++;
      }
      for (const n of Object.keys(meta)) if (!existsSync(join(dir, n))) delete meta[n];
      save(); return { removed, bytes: total, parts: Object.keys(meta).length };
    },
  };
}
/** 프레임 구간을 CUT 경계에서 끊고, 긴 CUT 은 size 프레임씩 나눈다 */
export function splitAtCuts({ a, b }, cuts, size) {
  const out = [], inner = (cuts ?? []).filter((c) => c.to >= a && c.from <= b).map((c) => ({ id: c.id, from: Math.max(a, c.from), to: Math.min(b, c.to) }));
  let at = a; const push = (from, to, id) => { for (let s = from; s <= to; s += size) out.push({ s, e: Math.min(to, s + size - 1), cut: id }); };
  for (const c of inner) { if (c.from > at) push(at, c.from - 1, null); push(c.from, c.to, c.id); at = c.to + 1; }
  if (at <= b) push(at, b, null);
  return out;
}
