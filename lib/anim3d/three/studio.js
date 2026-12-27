// 스튜디오 화면(scene.world.look = 'studio'): 구워 둔 간접광 + 방 풍경 반사 + 실제 질감 자료 + 거리에 따라 번지는 그림자.
// 무거운 간접광 계산은 배경마다 한 번만 Blender 로 하고(blender/bake_light.py), 매 프레임은 그 결과를 읽기만 한다.
import * as THREE from 'three';
import { lighting } from '../engine/world.mjs';
import { paintTexture } from './cinema.js';
import { COARSE_GLSL, coarseUniforms } from './coarse.js';

/** 표면 종류: tex 질감, rep 1 m 당 반복, nor 요철, lum 밝기 변화, rough 거칠기, coat 투명 막, fuzz 보풀 빛, sss 살빛 번짐 */
export const SURFACES = {
  plastic: { tex: 'plaster', rep: 2.2, nor: 0.5, lum: 0.3, rough: 0.34, coat: 0.5, sss: 0.35 },
  skin: { tex: 'plaster', rep: 2.6, nor: 0.25, lum: 0.12, rough: 0.46, coat: 0, sss: 1 },
  satin: { tex: 'satin', rep: 2.6, nor: 1.5, lum: 0.8, rough: 0.54, shine: 0.7, coat: 0, fuzz: 0.5 },
  knit: { tex: 'linen', rep: 4.2, nor: 1.6, lum: 1.2, rough: 0.82, fuzz: 1 },
  felt: { tex: 'felt', rep: 3.2, nor: 1.5, lum: 1.0, rough: 0.74, fuzz: 0.9 },
  fleece: { tex: 'fleece', rep: 3.0, nor: 1.6, lum: 2.6, rough: 0.95, fuzz: 1.5, fleck: 1 },
  hair: { tex: 'satin', rep: 3, nor: 0.3, lum: 0, rough: 0.52, coat: 0.1, strand: 1 },
  denim: { tex: 'linen', rep: 5, nor: 1.8, lum: 2.6, rough: 0.8, fuzz: 0.6 },
  shell: { tex: 'plaster', rep: 2.2, nor: 0.35, lum: 0.2, rough: 0.4, coat: 0.3 }, // 흰·검은 장난감 플라스틱(살빛 번짐 없음)
  metal: { tex: 'plaster', rep: 3, nor: 0.2, lum: 0.2, rough: 0.3 },
  glass: { tex: 'plaster', rep: 2, nor: 0, lum: 0, rough: 0.2, coat: 0.4 },
  rubber: { tex: 'plaster', rep: 3, nor: 0.7, lum: 0.4, rough: 0.42 },
  ink: { tex: 'plaster', rep: 2, nor: 0, lum: 0, rough: 0.5, shine: 0.12 }, // 눈·입 선은 반사로 뜨지 않게(표정이 또렷해야 한다)
  floor: { tex: 'wood', rep: 0.75, nor: 1.8, lum: 1.25, rough: 0.36, plank: 1 },
  wood: { tex: 'wood', rep: 1.0, nor: 1.6, lum: 1.2, rough: 0.42 },
  wall: { tex: 'plaster', rep: 0.8, nor: 4.5, lum: 2.4, rough: 0.92 },
  paint: { tex: 'plaster', rep: 1.6, nor: 1.6, lum: 0.8, rough: 0.5 },
  linen: { tex: 'linen', rep: 2.6, nor: 2.4, lum: 2.2, rough: 0.92, fuzz: 1 },
  rug: { tex: 'fleece', rep: 2.0, nor: 3.4, lum: 2.6, rough: 1, fuzz: 1.2 },
  sprig: { tex: 'satin', rep: 6, nor: 0.4, lum: 0.35, rough: 0.6, fuzz: 0.35, sss: 0.5 }, // 한 장씩 심은 나뭇잎
  leaf: { tex: 'satin', rep: 3, nor: 1.4, lum: 1, rough: 0.55 },
  gloss: { tex: 'plaster', rep: 2, nor: 0.1, lum: 0, rough: 0.14 },
  enamel: { tex: 'plaster', rep: 2, nor: 0.25, lum: 0.2, rough: 0.26 }, // 도장한 금속·도자기·매끈한 플라스틱
  tile: { tex: 'plaster', rep: 1.4, nor: 0.7, lum: 0.9, rough: 0.34 },
  lawn: { tex: 'fleece', rep: 1.1, nor: 4, lum: 3.4, rough: 1, fuzz: 0.8, wide: 1 },
  bush: { tex: 'fleece', rep: 1.5, nor: 4.5, lum: 3.2, rough: 0.9, fuzz: 0.9 },
  stone: { tex: 'plaster', rep: 1.1, nor: 4.5, lum: 3.2, rough: 0.95, wide: 1 },
  sand: { tex: 'fleece', rep: 1.7, nor: 2.4, lum: 2.2, rough: 1, wide: 1 },
  cloud: { tex: 'plaster', rep: 0.3, nor: 0, lum: 0, rough: 1, fuzz: 1 },
};
// 배경·소품의 표면은 재질 이름(env_#색_거칠기)으로 정한다. 색으로 뜻이 분명한 것만 표에 두고 나머지는 거칠기 구간을 따른다
const by = (surf, ...list) => list.map((c) => [`#${c}`, surf]);
const THING = Object.fromEntries([
  ...by('floor', 'e0b882', 'c89a63', 'cfa275', 'b3855a', 'f0cf9c', 'd9ae74', 'dcb483', 'bf9260'), ...by('wood', 'a8713f', 'd9a066', 'e9c792', '8a5a3b', 'e8c99a', 'f3dcb4', 'e6bd86', 'ecc79b', 'a97b47'),
  ...by('lawn', 'a9d672', '95c862', 'a9b08f'), ...by('stone', '6d7280', 'aaa598', 'cfc9bd', 'bcb5a6', 'c9c4bb', 'b98f6a', '8d8a84', 'b5563f', 'b9ab95'), ...by('sand', 'e9d8a6', 'e3c496', 'f3dfae'),
  ...by('tile', 'd8c9ab', 'f3ead8', 'a9d6e5', 'e8f4f8', 'dfe7ea', 'f1efe9', 'f1dcc0', 'd98f6a'), ...by('rubber', '2b2f36'), ...by('gloss', '3f6f9e'),
]), LEAVES = ['#4f9d5b', '#63b06a', '#5aa865'];
const SOFT = new Set(['sofa', 'bed', 'pillow', 'teddy', 'bag']);
export function thingSurface(hex, rough = 0.6, asset = null) {
  if (asset === 'teddy') return rough > 0.55 ? 'rug' : 'enamel';
  if (THING[hex] && !(hex === '#a8713f' && rough > 0.9)) return THING[hex];
  if (!asset && LEAVES.includes(hex) && rough > 0.75) return rough > 0.82 ? 'bush' : 'leaf';
  if (!asset && LEAVES.includes(hex) && Math.abs(rough - 0.71) < 0.005) return 'sprig';
  if (rough <= 0.12) return 'gloss';
  if (rough <= 0.36) return 'enamel';
  if (asset) return SOFT.has(asset) && rough > 0.55 ? 'linen' : 'paint';
  return rough > 0.99 ? 'cloud' : rough > 0.965 ? 'rug' : rough > 0.92 ? 'linen' : rough > 0.82 ? 'wall' : 'paint';
}
const NAMES = [...new Set(Object.values(SURFACES).map((s) => s.tex))];

const lin = (c) => new THREE.Color(c).toArray(), DAY = { sun: 1.95, amb: lin('#dfe9f8').map((v) => v * 0.66) };
/** 시간·날씨·등 → 구운 빛(낮·실내등)에 곱할 색과 주광. 낮은 구운 그대로다 */
export function studioLight(light, probe, world = {}) {
  const { key } = probe.light, time = world.time ?? 'day', baked = new THREE.Vector3(...probe.keyDir).normalize(), a = THREE.MathUtils.degToRad(light.sun.azimuth), e = THREE.MathUtils.degToRad(light.sun.elevation);
  const dir = new THREE.Vector3(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)), colour = new THREE.Color(...key.color);
  if (probe.outdoor) {
    const amb = lin(light.ambient.color).map((v, i) => (v * light.ambient.intensity) / DAY.amb[i]);
    return { dir, color: time === 'day' ? colour.lerp(new THREE.Color(light.sun.color), 0.5) : new THREE.Color(light.sun.color), power: (0.88 * key.power * light.sun.intensity) / DAY.sun, day: amb, lamp: 0, lamps: light.lamps };
  }
  const on = light.lamps; // 실내: 낮의 빛 + 실내등 층
  if (time === 'night') return { dir: on ? dir : baked, color: new THREE.Color(on ? '#ffd9a8' : '#8fa8e8'), power: on ? 1.05 * on : 0.5, day: [0.035, 0.05, 0.1], lamp: 1.35 * on, lamps: 0 };
  const tone = { morning: ['#ffe6c8', 0.95, [1, 0.94, 0.86]], sunset: ['#ffbe88', 0.8, [0.74, 0.56, 0.48]] }[time];
  return { dir: baked, color: tone ? new THREE.Color(tone[0]) : colour, power: key.power * (tone?.[1] ?? 1), day: tone?.[2] ?? [1, 1, 1], lamp: on * (time === 'sunset' ? 0.8 : 0.3), lamps: 0 };
}

const { fromHalfFloat: read, toHalfFloat: write } = THREE.DataUtils;
/** 구운 빛(RGB9E5). 낮 그대로면 바로 올리고, 아니면 낮 × 색 + 실내등을 한 번 섞어 올린다 */
function lightmap(size, day, tint, lamp, k) {
  const plain = !lamp && tint.every((v) => Math.abs(v - 1) < 1e-3), n = day.length;
  let t;
  if (plain) t = new THREE.DataTexture(day, ...size, THREE.RGBFormat, THREE.UnsignedInt5999Type);
  else {
    const out = new Uint16Array(n * 4), one = write(1);
    for (let i = 0; i < n; i++) {
      const a = day[i], p = 2 ** ((a >>> 27) - 24), b = lamp ? lamp[i] : 0, q = lamp ? k * 2 ** ((b >>> 27) - 24) : 0;
      for (let c = 0; c < 3; c++) out[i * 4 + c] = write(Math.min(60, ((a >>> (9 * c)) & 511) * p * tint[c] + ((b >>> (9 * c)) & 511) * q));
      out[i * 4 + 3] = one;
    }
    t = new THREE.DataTexture(out, ...size, THREE.RGBAFormat, THREE.HalfFloatType);
  }
  t.minFilter = t.magFilter = THREE.LinearFilter; t.channel = 1; t.needsUpdate = true;
  return t;
}
/** 둘러본 풍경: Blender 와 three.js 의 앞 방향 차이를 돌리고, 벽지 색이 옷과 피부를 물들이지 않게 채도를 낮춘다 */
function surroundings(renderer, [w, h], day, tint, lamp, k) {
  const out = new Uint16Array(day.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4, o = (y * w + ((x + w / 4) % w)) * 4, c = [0, 1, 2].map((j) => read(day[i + j]) * tint[j] + (lamp ? read(lamp[i + j]) * k : 0)), l = 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2];
    c.forEach((v, j) => (out[o + j] = write(l + (v - l) * 0.45))); out[o + 3] = write(1);
  }
  const sky = new THREE.DataTexture(out, w, h, THREE.RGBAFormat, THREE.HalfFloatType);
  Object.assign(sky, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, mapping: THREE.EquirectangularReflectionMapping, wrapS: THREE.RepeatWrapping, needsUpdate: true });
  const maker = new THREE.PMREMGenerator(renderer), made = maker.fromEquirectangular(sky);
  sky.dispose(); maker.dispose(); made.texture.addEventListener('dispose', () => made.dispose());
  return made.texture;
}
const lum = (c) => 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2], near = (v, a, b) => Math.min(b, Math.max(a, v));
const mean = (raw) => { const s = [0, 0, 0]; for (let i = 0; i < raw.length; i += 28) for (let j = 0; j < 3; j++) s[j] += read(raw[i + j]); return s.map((v) => (v * 28) / raw.length); };
/** 방마다 벽 밝기와 색이 달라도 화면 밝기와 흰색이 고르게 보이도록: 풍경의 평균으로 노출·흰색·실내등 세기를 정한다(기준은 거실) */
export function balance(day, lamp, outdoor) {
  if (outdoor) return { exposure: 0.9, room: 0.62, white: [0.98, 1.0, 1.04], lamp: 1 };
  const k = 0.644 / lum(day), w = day.map((v) => (day[1] / v) ** 0.6);
  return { exposure: 0.88 * near(k ** 0.45, 0.72, 1.12), room: 0.82 * near(k ** 0.35, 0.75, 1.1), white: w.map((v) => near(v, 0.86, 1.16)), lamp: lamp ? near((0.116 / lum(lamp)) ** 0.7, 0.6, 2.2) : 1 };
}
/** 이 장면의 배경마다 구운 빛·풍경을, 모두가 함께 쓰는 질감을 읽는다. 구운 자료가 없는 배경이 있으면 null(기존 화면을 쓴다) */
export async function loadStudio({ renderer, background, registry, loadAsset, world = {} }) {
  const infos = background.zones.map((z) => z.rich?.studio ?? registry.backgrounds[z.id]?.studio);
  if (infos.some((i) => !i?.props)) return null;
  const json = async (p) => JSON.parse(new TextDecoder().decode(await loadAsset(p)));
  const tex = Object.fromEntries(await Promise.all(NAMES.map(async (n) => {
    const t = new THREE.Texture(await createImageBitmap(new Blob([await loadAsset(`env/tex/${n}.png`)]), { colorSpaceConversion: 'none' }));
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.needsUpdate = true;
    return [n, t];
  })));
  const cine = world.look === 'cinema';
  if (cine) for (const n of ['leaves', 'turf']) tex[n] = paintTexture(n);
  const zones = await Promise.all(infos.map(async (info, i) => {
    const probe = await json(`${info.dir}/probe.json`), at = studioLight(lighting(background.zones[i].outdoor, world), probe, world), file = async (n, end, T) => new T(await loadAsset(`${info.dir}/${n}.${end}`)), lit = probe.lamp && at.lamp > 0, dayView = await file('probe', 'f16', Uint16Array), lampView = lit ? await file('probe_lamp', 'f16', Uint16Array) : null;
    const even = { ...balance(mean(dayView), lampView && mean(lampView), probe.outdoor), ...info }; at.lamp *= even.lamp;
    const maps = Object.fromEntries(await Promise.all(info.parts.map(async (n) => [n, lightmap((await json(`${info.dir}/${n}.json`)).size, await file(n, 'e5', Uint32Array), at.day, lit ? await file(`${n}_lamp`, 'e5', Uint32Array) : null, at.lamp)])));
    const environment = surroundings(renderer, probe.size, dayView, at.day, lampView, at.lamp);
    return { info, outdoor: probe.outdoor, exposure: even.exposure, room: even.room, white: even.white, maps, environment, lamps: at.lamps, key: { dir: at.dir, color: at.color, power: at.power, spread: Math.tan(THREE.MathUtils.degToRad(probe.light.key.soft / 2)) }, props: new Set(info.props), back: Math.max(...at.day) * 0.85 };
  }));
  const back = new THREE.Vector3(0.35, 0.42, -0.84).normalize(), backColor = new THREE.Color(), shared = { cine, film: cine && world.film === 'cinematic' && world.acting === 'full', dim: { value: 1 }, tex, amb: { value: new THREE.Vector3(1, 1, 1) }, rim: { value: new THREE.Vector3() }, fill: { value: new THREE.Vector4() }, balls: { value: Array.from({ length: BALLS }, () => new THREE.Vector4(0, -9, 0, 0)) }, back: { value: back }, backColor: { value: backColor }, shade: { value: 0.01 }, coarse: coarseUniforms() };
  /** 카메라가 있는 배경에 맞춰 함께 쓰는 값(뒤쪽 빛·그림자 번짐)을 바꾼다 */
  return { zones, ...shared, enter: (i, reach) => { backColor.setRGB(0.80, 0.90, 1).multiplyScalar(zones[i].back); shared.shade.value = zones[i].key.spread / (2 * reach); } };
}
export const BALLS = 50; // 다섯 명까지

/** 가까운 곳은 또렷하고 먼 곳은 번지는 그림자: 가린 물체까지의 거리를 먼저 어림하고 그만큼만 번지게 한다 */
const softShadow = (depth, least) => /* glsl */`
${COARSE_GLSL}
uniform float uShade; // 1 m 떨어진 곳이 번지는 폭(그림자 지도 비율)
float getShadow( sampler2DShadow shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float shadowRadius, vec4 shadowCoord ) {
  shadowCoord.xyz /= shadowCoord.w; shadowCoord.z += shadowBias;
  if ( shadowCoord.x < 0.0 || shadowCoord.x > 1.0 || shadowCoord.y < 0.0 || shadowCoord.y > 1.0 || shadowCoord.z > 1.0 ) return 1.0;
  float known = coarseShadow( shadowCoord.xyz, 1.9 * uShade, 0.02 / ${depth.toFixed(1)}, 0.35 / ${depth.toFixed(1)}, 1.9 / ${depth.toFixed(1)} ); // 둘레가 모두 밝거나 모두 가려졌으면 표본을 읽지 않는다
  if ( known > 1.5 ) return 1.0;
  int rings = known > 0.5 ? 1 : 4;
  if ( known > -0.5 && known < 0.5 ) return mix( 1.0, 0.0, shadowIntensity );
  float phi = interleavedGradientNoise( gl_FragCoord.xy ) * PI2, far = 0.0, hit = 0.0;
  for ( int k = 0; k < rings; k ++ ) { float t = k == 0 ? 0.02 : k == 1 ? 0.35 : k == 2 ? 0.95 : 1.9, r = max( t, 0.2 ) * uShade, b = 0.0;
    for ( int i = 0; i < 4; i ++ ) b += 1.0 - texture( shadowMap, vec3( shadowCoord.xy + vogelDiskSample( i, 4, phi ) * r, shadowCoord.z - t / ${depth.toFixed(1)} ) );
    if ( b > 0.0 ) { far += t * b; hit += b; } }
  if ( hit <= 0.0 ) return 1.0;
  float gap = max( ${least}, 1.5 * far / hit ), wide = gap * uShade, sum = 0.0;
  for ( int i = 0; i < 14; i ++ ) sum += texture( shadowMap, vec3( shadowCoord.xy + vogelDiskSample( i, 14, phi ) * wide, shadowCoord.z - 0.3 * gap * sqrt( ( float( i ) + 0.5 ) / 14.0 ) / ${depth.toFixed(1)} ) );
  return mix( 1.0, sum / 14.0, shadowIntensity );
}`;
export const SHADOW = { near: 1, far: 40 };
export function shadowPars(least = '0.05') { // 이 재질에만 적용한다(다른 장면의 그림자는 그대로)
  const s = THREE.ShaderChunk.shadowmap_pars_fragment, from = s.indexOf('float getShadow( sampler2DShadow'), end = s.indexOf('#elif defined( SHADOWMAP_TYPE_VSM )');
  return s.slice(0, from) + softShadow(SHADOW.far - SHADOW.near, least) + '\n' + s.slice(end);
}

export const SURF_VERTEX = { pars: 'varying vec3 vObjN; varying vec3 vWn;', body: 'vObjN = BIND_N; vWn = inverseTransformDirection(transformedNormal, viewMatrix);' };
export const SURF_HEAD = /* glsl */`
varying vec3 vObjN; varying vec3 vWn; uniform sampler2D tDetail; uniform vec4 uSurf; uniform vec4 uKind; uniform vec4 uBalls[${BALLS}]; uniform vec3 uBack, uBackColor; // uSurf: 반복·요철·밝기·거칠기, uKind: 보풀·살빛·가닥·널판
#ifdef STRAND
varying vec2 vStrand;
#endif
vec3 tiltO = vec3(0.0); float gloss = 0.0;
vec3 objToView(vec3 d, vec3 pos, vec3 n){ // 펴진 자세의 방향 → 지금 자세의 화면 방향
  vec3 e1 = dFdx(vObj), e2 = dFdy(vObj), v1 = dFdx(pos), v2 = dFdy(pos); float a = dot(e1, e1), b = dot(e1, e2), c = dot(e2, e2), k = a * c - b * b; if (abs(k) < 1e-20) return vec3(0.0);
  float p = dot(d, e1), q = dot(d, e2); return ((p * c - q * b) * v1 + (q * a - p * b) * v2) / k; }
float charShade(vec3 p, vec3 n){ float o = 1.0; for (int i = 0; i < ${BALLS}; i++) { vec4 b = uBalls[i]; if (b.w <= 0.0) break; vec3 v = b.xyz - p; float d2 = dot(v, v); o *= 1.0 - clamp(max(0.0, dot(n, v)) / sqrt(d2) * b.w * b.w / max(d2, b.w * b.w * 0.6), 0.0, 0.85) * 0.8; } return o; }
`;
export const SURF_COLOR = /* glsl */`
{ vec3 q = vObj; float rep = uSurf.x, tone = 1.0; vec3 on = normalize(vObjN);
  #ifdef PLANK
  { float i = floor((vWp.x + 3.1) / 0.42), cut = -2.2 + 0.9 + mod(i * 1.37, 3.2), id = h13(vec3(i, step(cut, vWp.z), 3.0)), i2 = h13(vec3(i, step(cut, vWp.z), 9.0)); q = vWp + vec3(id * 3.7, 0.0, i2 * 5.1); tone = 0.84 + 0.26 * id; diffuseColor.rgb *= mix(vec3(1.0), vec3(1.05, 0.96, 0.86), i2); }
  #endif
  vec3 w = pow(abs(on), vec3(6.0)); w /= w.x + w.y + w.z;
  vec2 qa = q.zy * rep, qb = q.xz * rep, qc = q.xy * rep; vec3 a = vec3(0.5), b = a, c = a; // 거의 안 보이는 방향의 질감은 읽지 않는다
  if (w.x > 0.002) a = texture2D(tDetail, qa).xyz;
  if (w.y > 0.002) b = texture2D(tDetail, qb).xyz;
  if (w.z > 0.002) c = texture2D(tDetail, qc).xyz;
  tiltO = vec3(0.0, a.y - 0.5, a.x - 0.5) * w.x * 2.0 + vec3(b.x - 0.5, 0.0, b.y - 0.5) * w.y * 2.0 + vec3(c.x - 0.5, c.y - 0.5, 0.0) * w.z * 2.0;
  float l = dot(vec3(a.z, b.z, c.z), w) * 2.0 - 1.0; gloss = l;
  diffuseColor.rgb *= tone * max(0.2, 1.0 + l * uSurf.z);
  #ifdef WIDE
  diffuseColor.rgb *= 0.74 + 0.26 * vnoise(vWp * vec3(0.42, 1.0, 0.42)) + 0.20 * vnoise(vWp * vec3(1.9, 1.0, 1.9)); // 넓은 땅의 얼룩진 밝기
  #endif
  #ifdef FLECK
  { float s = smoothstep(0.60, 0.78, vnoise(vObj * vec3(210.0, 90.0, 210.0))) * (1.0 - smoothstep(0.0025, 0.007, foot)); diffuseColor.rgb += vec3(0.009, 0.012, 0.012) * s; }
  #endif
  #ifdef STRAND
  { float s = vnoise(vec3(vStrand.x * 74.0, vStrand.y * 2.2, 1.0)), t = vnoise(vec3(vStrand.x * 27.0, vStrand.y * 1.5, 7.0)), f = vnoise(vec3(vStrand.x * 260.0, vStrand.y * 5.0, 3.0));
    float k = 0.68 * t + 0.32 * s; diffuseColor.rgb *= mix(vec3(0.58, 0.45, 0.36), vec3(1.62, 1.72, 1.60), smoothstep(0.20, 0.84, k)) * (0.95 + 0.10 * f); bumpH += 0.0006 * s + 0.0002 * f; }
  #endif
}
`;
export const SURF_NORMAL = 'if (uSurf.y > 0.0) { vec3 t = objToView(tiltO * uSurf.y, -vViewPosition, normal); normal = normalize(normal + t - normal * dot(t, normal)); }';
export const SURF_ROUGH = 'roughnessFactor = clamp(uSurf.w * (1.0 - 0.35 * gloss), 0.06, 1.0);';
/** 간접광: 구운 자료가 있으면 그 값에 캐릭터가 가린 만큼을 곱한다. 풍경 반사는 어두운 구석에서 줄인다 */
export const SURF_AMBIENT = /* glsl */`
#ifdef USE_LIGHTMAP
{ vec3 lm = texture2D(lightMap, vLightMapUv).rgb * PI * lightMapIntensity; float shade = charShade(vWp, normalize(vWn));
  #ifdef CUT
  for (int i = 0; i < 8; i++) if (uGone[i * 2].w > 0.5 && uGone[i * 2].y < 0.1) { /* 비켜 준 나무 기둥의 밑자국만 지운다(나뭇잎 상자는 그대로) */
    vec2 a = uGone[i * 2].xz, b = uGone[i * 2 + 1].xz; float r = 0.5 * min(b.x - a.x, b.y - a.y);
    if (vWp.y < 0.1) lm = mix(max(lm, 0.62 * getIBLIrradiance(normal)), lm, smoothstep(r - 0.33, r, distance(vWp.xz, 0.5 * (a + b)))); }
  #endif
  float turn = dot(getIBLIrradiance(normal), vec3(0.333)) / max(0.02, dot(getIBLIrradiance(nonPerturbedNormal), vec3(0.333)));
  irradiance += lm * shade * clamp(turn, 0.5, 1.6); radiance += getIBLRadiance(geometryViewDir, normal, material.roughness) * clamp(dot(lm, vec3(0.2)), 0.05, 1.0) * shade; }
#else
#include <lights_fragment_maps>
#endif
`;
export const SURF_LIGHT = /* glsl */`
{ float nv = clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), back = dot(normal, normalize((viewMatrix * vec4(uBack, 0.0)).xyz));
  vec3 amb = reflectedLight.indirectDiffuse + reflectedLight.directDiffuse;
  outgoingLight += (amb * 0.55 + diffuseColor.rgb * 0.05 + 0.004) * pow(1.0 - nv, 3.0) * uKind.x; // 보풀: 가장자리에서 빛을 머금는다
  #ifndef USE_LIGHTMAP
  outgoingLight += (diffuseColor.rgb * 0.7 + 0.05) * uBackColor * smoothstep(0.0, 0.9, back + 0.25) * pow(1.0 - nv, 1.6) * 0.5;            // 창에서 들어온 뒤쪽 빛
  #endif
  if (uKind.y > 0.0) { float lit = dot(reflectedLight.directDiffuse, vec3(0.333)) / max(dot(diffuseColor.rgb, vec3(0.333)), 0.02); outgoingLight += diffuseColor.rgb * vec3(0.17, 0.05, 0.025) * uKind.y * exp(-pow((lit - 0.12) * 4.0, 2.0)); }
}
`;
/** 캐릭터가 바닥·벽에 드리우는 은은한 그늘을 셈할 공 모양 자리 */
export function placeBalls(balls, actors) {
  const v = new THREE.Vector3(), list = balls.value; let n = 0;
  const put = (node, r, up = 0) => { if (!node || n >= list.length) return; node.updateWorldMatrix(true, false); v.set(0, up, 0).applyMatrix4(node.matrixWorld); list[n++].set(v.x, v.y, v.z, r); };
  for (const { joint, scale: s } of actors) {
    if (joint('leg_FL')) { // 네발 동물: 다리 넷·몸통·머리
      for (const q of ['leg_FL', 'leg_FR', 'leg_BL', 'leg_BR']) put(joint(q), 0.13 * s, -0.27 * s);
      put(joint('body'), 0.42 * s); put(joint('head'), 0.33 * s, 0.1 * s);
      continue;
    }
    put(joint('foot_L'), 0.15 * s, -0.02 * s); put(joint('foot_R'), 0.15 * s, -0.02 * s); put(joint('knee_L'), 0.17 * s); put(joint('knee_R'), 0.17 * s);
    put(joint('body'), 0.26 * s, 0.02 * s); put(joint('torso'), 0.27 * s, 0.38 * s); put(joint('head'), 0.27 * s, 0.24 * s);
    for (const q of ['elbow_L', 'elbow_R']) put(joint(q), 0.12 * s); for (const q of ['wrist_L', 'wrist_R']) put(joint(q), 0.12 * s, -0.1 * s);
  }
  for (; n < list.length; n++) list[n].set(0, -9, 0, 0);
}
