// meshopt 로 압축한 GLB 를 Blender 가 읽는 보통 GLB 로 푼다: node meshopt_plain.mjs <입력.glb> <출력.glb>
import { readFileSync, writeFileSync } from 'node:fs';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
await MeshoptDecoder.ready;
for (let a = 2; a + 1 < process.argv.length; a += 2) {
  const data = readFileSync(process.argv[a]), n = data.readUInt32LE(12), j = JSON.parse(data.subarray(20, 20 + n)), bin = data.subarray(28 + n), out = []; let at = 0;
  for (const v of j.bufferViews) {
    const e = v.extensions?.EXT_meshopt_compression; let part;
    if (e) { part = new Uint8Array(e.count * e.byteStride); MeshoptDecoder.decodeGltfBuffer(part, e.count, e.byteStride, bin.subarray(e.byteOffset ?? 0, (e.byteOffset ?? 0) + e.byteLength), e.mode, e.filter); delete v.extensions; } else part = bin.subarray(v.byteOffset ?? 0, (v.byteOffset ?? 0) + v.byteLength);
    v.buffer = 0; v.byteOffset = at; v.byteLength = part.length; out.push(Buffer.from(part), Buffer.alloc(-part.length & 3)); at += part.length + (-part.length & 3);
  }
  j.buffers = [{ byteLength: at }];
  for (const k of ['extensionsUsed', 'extensionsRequired']) if (j[k]) { j[k] = j[k].filter((x) => x !== 'EXT_meshopt_compression'); if (!j[k].length) delete j[k]; }
  let t = Buffer.from(JSON.stringify(j)); t = Buffer.concat([t, Buffer.alloc(-t.length & 3, 32)]);
  const h = Buffer.alloc(20), b = Buffer.alloc(8); h.write('glTF'); h.writeUInt32LE(2, 4); h.writeUInt32LE(28 + t.length + at, 8); h.writeUInt32LE(t.length, 12); h.writeUInt32LE(0x4e4f534a, 16); b.writeUInt32LE(at, 0); b.writeUInt32LE(0x004e4942, 4);
  writeFileSync(process.argv[a + 1], Buffer.concat([h, t, b, ...out]));
}
