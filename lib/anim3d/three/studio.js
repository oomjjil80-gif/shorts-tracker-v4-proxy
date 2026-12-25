// 스튜디오 화면(scene.world.look = 'studio'): 구워 둔 간접광 + 방 풍경 반사 + 실제 질감 자료 + 거리에 따라 번지는 그림자.
// 무거운 간접광 계산은 배경마다 한 번만 Blender 로 하고(blender/bake_light.py), 매 프레임은 그 결과를 읽기만 한다.
import * as THREE from 'three';

/** 표면 종류: tex 질감, rep 1 m 당 반복, nor 요철, lum 밝기 변화, rough 거칠기, coat 투명 막, fuzz 보풀 빛, sss 살빛 번짐 */
export const SURFACES = {
  plastic: { tex: 'plaster', rep: 2.2, nor: 0.5, lum: 0.3, rough: 0.34, coat: 0.5, sss: 0.35 },
  skin: { tex: 'plaster', rep: 2.6, nor: 0.4, lum: 0.3, rough: 0.46, coat: 0, sss: 1 },
  satin: { tex: 'satin', rep: 2.6, nor: 1.7, lum: 0.8, rough: 0.4, coat: 0, fuzz: 0.5 },
  knit: { tex: 'linen', rep: 4.2, nor: 1.6, lum: 1.2, rough: 0.82, fuzz: 1 },
  felt: { tex: 'felt', rep: 3.2, nor: 1.5, lum: 1.0, rough: 0.74, fuzz: 0.9 },
  fleece: { tex: 'fleece', rep: 3.0, nor: 1.6, lum: 2.6, rough: 0.95, fuzz: 1.5, fleck: 1 },
  hair: { tex: 'satin', rep: 3, nor: 0.3, lum: 0, rough: 0.38, coat: 0.3, strand: 1 },
  rubber: { tex: 'plaster', rep: 3, nor: 0.7, lum: 0.4, rough: 0.42 },
  ink: { tex: 'plaster', rep: 2, nor: 0, lum: 0, rough: 0.5, shine: 0.12 }, // 눈·입 선은 반사로 뜨지 않게(표정이 또렷해야 한다)
  floor: { tex: 'wood', rep: 0.75, nor: 1.8, lum: 1.25, rough: 0.36, plank: 1 },
  wood: { tex: 'wood', rep: 1.0, nor: 1.6, lum: 1.2, rough: 0.42 },
  wall: { tex: 'plaster', rep: 0.8, nor: 4.5, lum: 2.4, rough: 0.92 },
  paint: { tex: 'plaster', rep: 1.6, nor: 1.6, lum: 0.8, rough: 0.5 },
  linen: { tex: 'linen', rep: 2.6, nor: 2.4, lum: 2.2, rough: 0.92, fuzz: 1 },
  rug: { tex: 'fleece', rep: 2.0, nor: 3.4, lum: 2.6, rough: 1, fuzz: 1.2 },
  leaf: { tex: 'satin', rep: 3, nor: 1.4, lum: 1, rough: 0.55 },
  gloss: { tex: 'plaster', rep: 2, nor: 0.1, lum: 0, rough: 0.14 },
};
const THING = { '#e0b882': 'floor', '#c89a63': 'floor', '#a8713f': 'wood', '#d9a066': 'wood', '#e9c792': 'wood', '#fde8c8': 'wall', '#f6d3a0': 'paint', '#f4f2ee': 'paint', '#efe3cf': 'paint', '#7fb8d8': 'rug', '#a8d5e8': 'rug', '#e07a5f': 'linen', '#f59a7a': 'linen', '#6fa8dc': 'linen', '#85bbe8': 'linen', '#63b06a': 'leaf', '#3f6f9e': 'gloss', '#2b2f36': 'rubber' };
export const thingSurface = (hex, asset) => (asset && !['sofa', 'tv', 'living_table', 'room_door'].includes(asset) ? 'paint' : THING[hex] ?? 'paint');
const NAMES = [...new Set(Object.values(SURFACES).map((s) => s.tex))];

const half = (buffer, [w, h]) => { const t = new THREE.DataTexture(new Uint16Array(buffer), w, h, THREE.RGBAFormat, THREE.HalfFloatType); t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; return t; };
/** 이 배경의 구운 빛·풍경·질감을 읽는다. 구운 자료가 없는 배경은 null(기존 화면을 쓴다) */
export async function loadStudio({ renderer, background, registry, loadAsset }) {
  const info = registry.backgrounds[background]?.studio;
  if (!info) return null;
  const json = async (p) => JSON.parse(new TextDecoder().decode(await loadAsset(p)));
  const tex = Object.fromEntries(await Promise.all(NAMES.map(async (n) => {
    const t = new THREE.Texture(await createImageBitmap(new Blob([await loadAsset(`env/tex/${n}.png`)]), { colorSpaceConversion: 'none' }));
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.needsUpdate = true;
    return [n, t];
  })));
  const probe = await json(`${info.dir}/probe.json`), [w, h] = probe.size, raw = new Uint16Array(await loadAsset(`${info.dir}/probe.f16`)), turned = new Uint16Array(raw.length);
  const { fromHalfFloat: read, toHalfFloat: write } = THREE.DataUtils;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4, o = (y * w + ((x + w / 4) % w)) * 4, c = [0, 1, 2].map((k) => read(raw[i + k])), l = 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2]; // Blender 와 three.js 의 앞 방향 차이
    c.forEach((v, k) => (turned[o + k] = write(l + (v - l) * 0.45))); turned[o + 3] = write(1); // 벽지 색이 옷과 피부를 물들이지 않게 채도를 낮춘다
  }
  const sky = half(turned.buffer, probe.size); sky.mapping = THREE.EquirectangularReflectionMapping; sky.wrapS = THREE.RepeatWrapping;
  const pm = new THREE.PMREMGenerator(renderer), environment = pm.fromEquirectangular(sky).texture;
  const maps = Object.fromEntries(await Promise.all(info.parts.map(async (n) => { const m = half(await loadAsset(`${info.dir}/${n}.f16`), (await json(`${info.dir}/${n}.json`)).size); m.channel = 1; return [n, m]; })));
  const { color, power, soft } = probe.light.key;
  return { info, exposure: info.exposure ?? 0.88, room: info.room ?? 0.82, white: info.white ?? [0.93, 1.0, 1.13], tex, maps, environment, key: { dir: new THREE.Vector3(...probe.keyDir).normalize(), color: new THREE.Color(...color), power, soft }, balls: { value: Array.from({ length: BALLS }, () => new THREE.Vector4(0, -9, 0, 0)) }, back: { value: new THREE.Vector3(0.35, 0.42, -0.84).normalize() }, backColor: { value: new THREE.Color(0.80, 0.90, 1).multiplyScalar(0.85) } };
}
export const BALLS = 30;

/** 가까운 곳은 또렷하고 먼 곳은 번지는 그림자: 가린 물체까지의 거리를 먼저 어림하고 그만큼만 번지게 한다 */
const softShadow = (depth, span, tan) => /* glsl */`
float getShadow( sampler2DShadow shadowMap, vec2 shadowMapSize, float shadowIntensity, float shadowBias, float shadowRadius, vec4 shadowCoord ) {
  shadowCoord.xyz /= shadowCoord.w; shadowCoord.z += shadowBias;
  if ( shadowCoord.x < 0.0 || shadowCoord.x > 1.0 || shadowCoord.y < 0.0 || shadowCoord.y > 1.0 || shadowCoord.z > 1.0 ) return 1.0;
  float phi = interleavedGradientNoise( gl_FragCoord.xy ) * PI2, far = 0.0, hit = 0.0;
  for ( int k = 0; k < 4; k ++ ) { float t = k == 0 ? 0.02 : k == 1 ? 0.35 : k == 2 ? 0.95 : 1.9, r = max( t, 0.2 ) * ${(tan / span).toFixed(6)}, b = 0.0;
    for ( int i = 0; i < 4; i ++ ) b += 1.0 - texture( shadowMap, vec3( shadowCoord.xy + vogelDiskSample( i, 4, phi ) * r, shadowCoord.z - t / ${depth.toFixed(1)} ) );
    if ( b > 0.0 ) { far += t * b; hit += b; } }
  if ( hit <= 0.0 ) return 1.0;
  float gap = max( 0.05, 1.5 * far / hit ), wide = gap * ${(tan / span).toFixed(6)}, sum = 0.0;
  for ( int i = 0; i < 14; i ++ ) sum += texture( shadowMap, vec3( shadowCoord.xy + vogelDiskSample( i, 14, phi ) * wide, shadowCoord.z - 0.3 * gap * sqrt( ( float( i ) + 0.5 ) / 14.0 ) / ${depth.toFixed(1)} ) );
  return mix( 1.0, sum / 14.0, shadowIntensity );
}`;
export const SHADOW = { reach: 5, near: 1, far: 40 };
export function shadowPars(soft) { // 이 재질에만 적용한다(다른 장면의 그림자는 그대로)
  const s = THREE.ShaderChunk.shadowmap_pars_fragment, from = s.indexOf('float getShadow( sampler2DShadow'), end = s.indexOf('#elif defined( SHADOWMAP_TYPE_VSM )');
  return s.slice(0, from) + softShadow(SHADOW.far - SHADOW.near, 2 * SHADOW.reach, Math.tan(THREE.MathUtils.degToRad(soft / 2))) + '\n' + s.slice(end);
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
  vec3 a = texture2D(tDetail, q.zy * rep).xyz, b = texture2D(tDetail, q.xz * rep).xyz, c = texture2D(tDetail, q.xy * rep).xyz;
  tiltO = vec3(0.0, a.y - 0.5, a.x - 0.5) * w.x * 2.0 + vec3(b.x - 0.5, 0.0, b.y - 0.5) * w.y * 2.0 + vec3(c.x - 0.5, c.y - 0.5, 0.0) * w.z * 2.0;
  float l = dot(vec3(a.z, b.z, c.z), w) * 2.0 - 1.0; gloss = l;
  diffuseColor.rgb *= tone * max(0.2, 1.0 + l * uSurf.z);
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
    put(joint('foot_L'), 0.15 * s, -0.02 * s); put(joint('foot_R'), 0.15 * s, -0.02 * s); put(joint('knee_L'), 0.17 * s); put(joint('knee_R'), 0.17 * s);
    put(joint('body'), 0.26 * s, 0.02 * s); put(joint('torso'), 0.27 * s, 0.38 * s); put(joint('head'), 0.27 * s, 0.24 * s);
    for (const q of ['elbow_L', 'elbow_R']) put(joint(q), 0.12 * s); for (const q of ['wrist_L', 'wrist_R']) put(joint(q), 0.12 * s, -0.1 * s);
  }
  for (; n < list.length; n++) list[n].set(0, -9, 0, 0);
}
