// GLB(glTF 2.0) 읽기·쓰기 최소 도구. 캐릭터 등록(register.mjs)이 원본을 엔진 규격으로 옮길 때 쓴다. 외부 파일 참조와 압축(Draco·meshopt)은 받지 않는다.
import { inflateSync } from 'node:zlib';
import { Matrix4, Quaternion, Vector3 } from 'three';

const SIZE = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }, TYPE = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array }, UNIT = { 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 };

export function readGlb(data) {
  if (data.toString('latin1', 0, 4) !== 'glTF' || data.readUInt32LE(4) !== 2) throw new Error('GLB(glTF 2.0) 파일이 아닙니다');
  const n = data.readUInt32LE(12), json = JSON.parse(data.toString('utf8', 20, 20 + n)), bin = data.subarray(28 + n);
  const need = (json.extensionsRequired ?? []).filter((x) => !['KHR_materials_unlit', 'KHR_texture_transform', 'KHR_mesh_quantization'].includes(x));
  if (need.length) throw new Error(`지원하지 않는 GLB 확장: ${need.join(', ')} — 압축을 풀어 다시 내보내세요`);
  if ((json.buffers ?? []).some((b) => b.uri)) throw new Error('바깥 파일을 참조하는 GLB 입니다. 하나로 묶어(embedded) 내보내세요');
  /** 접근자 → 숫자 배열(한 점마다 size 개). 정규화한 정수는 실수로 푼다 */
  const read = (i) => {
    const a = json.accessors[i], size = SIZE[a.type], T = TYPE[a.componentType], out = new Float64Array(a.count * size), k = a.normalized ? 1 / UNIT[a.componentType] : 1;
    const fill = (view, offset, stride, count, put) => { const v = json.bufferViews[view], step = stride ?? v.byteStride ?? size * T.BYTES_PER_ELEMENT, dv = new DataView(bin.buffer, bin.byteOffset + (v.byteOffset ?? 0) + offset); const get = { 5120: 'getInt8', 5121: 'getUint8', 5122: 'getInt16', 5123: 'getUint16', 5125: 'getUint32', 5126: 'getFloat32' }[a.componentType]; for (let e = 0; e < count; e++) for (let c = 0; c < size; c++) out[put(e) * size + c] = dv[get](e * step + c * T.BYTES_PER_ELEMENT, true) * k; };
    if (a.bufferView !== undefined) fill(a.bufferView, a.byteOffset ?? 0, null, a.count, (e) => e);
    if (a.sparse) { const { indices: x, values: y, count } = a.sparse, V = TYPE[x.componentType], v = json.bufferViews[x.bufferView], at = new V(bin.buffer.slice(bin.byteOffset + (v.byteOffset ?? 0) + (x.byteOffset ?? 0), bin.byteOffset + (v.byteOffset ?? 0) + (x.byteOffset ?? 0) + count * V.BYTES_PER_ELEMENT)); fill(y.bufferView, y.byteOffset ?? 0, size * T.BYTES_PER_ELEMENT, count, (e) => at[e]); }
    return out;
  };
  const nodes = json.nodes.map((x, i) => ({ i, name: x.name ?? `node_${i}`, mesh: x.mesh, skin: x.skin, kids: x.children ?? [], parent: null, extras: x.extras, local: x.matrix ? new Matrix4().fromArray(x.matrix) : new Matrix4().compose(new Vector3(...(x.translation ?? [0, 0, 0])), new Quaternion(...(x.rotation ?? [0, 0, 0, 1])), new Vector3(...(x.scale ?? [1, 1, 1]))) }));
  for (const x of nodes) for (const k of x.kids) nodes[k].parent = x.i;
  const worldOf = (x) => (x.world ??= x.parent === null ? x.local.clone() : worldOf(nodes[x.parent]).clone().multiply(x.local)); nodes.forEach(worldOf);
  const used = new Set(), walk = (i) => { used.add(i); nodes[i].kids.forEach(walk); }; json.scenes[json.scene ?? 0].nodes.forEach(walk);
  const view = (i) => { const v = json.bufferViews[i]; return Buffer.from(bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength)); };
  return { json, read, view, nodes: nodes.filter((x) => used.has(x.i)), all: nodes };
}

/** GLB 쓰기: add 로 배열을 넣고 접근자 번호를 받은 뒤 finish(glTF JSON) */
export function writer() {
  const chunks = [], views = [], accessors = []; let bytes = 0;
  const put = (buf) => { const pad = (4 - (bytes % 4)) % 4; if (pad) { chunks.push(Buffer.alloc(pad)); bytes += pad; } const at = bytes; chunks.push(buf); bytes += buf.length; return at; };
  return {
    add(array, type, { target, range = false } = {}) {
      const size = SIZE[type], n = array.length / size, ct = +Object.keys(TYPE).find((k) => array instanceof TYPE[k]);
      views.push({ buffer: 0, byteOffset: put(Buffer.from(array.buffer, array.byteOffset, array.byteLength)), byteLength: array.byteLength, ...(target ? { target } : {}) });
      const lim = (f) => Array.from({ length: size }, (_, c) => { let v = array[c]; for (let e = 1; e < n; e++) v = f(v, array[e * size + c]); return v; });
      accessors.push({ bufferView: views.length - 1, componentType: ct, count: n, type, ...(range ? { min: lim(Math.min), max: lim(Math.max) } : {}) }); return accessors.length - 1;
    },
    image(buf) { views.push({ buffer: 0, byteOffset: put(buf), byteLength: buf.length }); return views.length - 1; },
    finish(gltf) {
      let js = Buffer.from(JSON.stringify({ asset: { version: '2.0', generator: 'globloani character register' }, ...gltf, accessors, bufferViews: views, buffers: [{ byteLength: bytes }] })); js = Buffer.concat([js, Buffer.alloc((4 - (js.length % 4)) % 4, 32)]);
      const bin = Buffer.concat([...chunks, Buffer.alloc((4 - (bytes % 4)) % 4)]), head = Buffer.alloc(20), mid = Buffer.alloc(8);
      head.write('glTF', 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(28 + js.length + bin.length, 8); head.writeUInt32LE(js.length, 12); head.write('JSON', 16); mid.writeUInt32LE(bin.length, 0); mid.write('BIN\0', 4);
      return Buffer.concat([head, js, mid, bin]);
    },
  };
}

/** PNG → {w, h, at(u, v) → [r, g, b] 0~1}. 얼굴 조각의 색을 그림에서 읽을 때만 쓴다. 8비트가 아니거나 줄 끼움(interlace) 그림이면 null */
export function readPng(buf) {
  if (buf.length < 33 || buf.toString('latin1', 1, 4) !== 'PNG') return null;
  let palette = null; const data = [], w = buf.readUInt32BE(16), h = buf.readUInt32BE(20), depth = buf[24], kind = buf[25], n = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[kind]; if (depth !== 8 || buf[28] || !n || w * h > 64e6) return null;
  for (let i = 8; i + 12 <= buf.length;) { const size = buf.readUInt32BE(i), type = buf.toString('latin1', i + 4, i + 8), body = buf.subarray(i + 8, i + 8 + size); if (type === 'IDAT') data.push(body); else if (type === 'PLTE') palette = body; i += size + 12; }
  const raw = inflateSync(Buffer.concat(data), { maxOutputLength: (w * n + 1) * h }), row = w * n, out = new Uint8Array(row * h);
  for (let y = 0; y < h; y++) { const f = raw[y * (row + 1)]; for (let x = 0; x < row; x++) { const a = x >= n ? out[y * row + x - n] : 0, b = y ? out[(y - 1) * row + x] : 0, c = x >= n && y ? out[(y - 1) * row + x - n] : 0, p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); out[y * row + x] = raw[y * (row + 1) + 1 + x] + [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][f]; } }
  return { w, h, at: (u, v) => { const x = Math.min(w - 1, Math.floor((u - Math.floor(u)) * w)), y = Math.min(h - 1, Math.floor((v - Math.floor(v)) * h)), i = (y * w + x) * n, q = kind === 3 ? palette.subarray(out[i] * 3, out[i] * 3 + 3) : n < 3 ? [out[i], out[i], out[i]] : out.subarray(i, i + 3); return [q[0] / 255, q[1] / 255, q[2] / 255]; } };
}
