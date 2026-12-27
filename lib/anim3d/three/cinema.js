// 시네마틱 화면(scene.world.look = 'cinema'): studio 화면(구운 간접광·질감) 위에 조명 배치, 부드러운 재질, 잎 덩어리, 후처리를 바꾼다.
// 'studio' 로 되돌리면 이 파일은 쓰이지 않고 이전 화면이 그대로 나온다. 외부 후처리 라이브러리는 쓰지 않는다(docs/anim3d-cinema.md 의 비교).
import * as THREE from 'three';

// ── 조명 프리셋 ───────────────────────────────────────────────────────
// key 주광 배율·색, amb 주변광 배율·색(그늘의 색), rim 카메라 뒤편에서 오는 윤곽 빛, haze 먼 곳의 공기, lift/gain 어두운·밝은 곳의 색, sat 채도, con 대비
const P = {
  day: { key: 1.95, keyColor: [1, 0.89, 0.7], amb: 0.7, ambColor: [0.84, 0.96, 1.16], rim: [1.0, 0.93, 0.78], rimK: 0.9, haze: 0.006, hazeColor: [0.66, 0.84, 1.0], lift: [0.0, 0.002, 0.008], gain: [1.04, 1.0, 0.95], sat: 1.2, con: 0.34, exposure: 1.0, bloom: 0.22, sky: [0.72, 0.9, 1.08] },
  morning: { key: 1.8, keyColor: [1, 0.82, 0.6], amb: 0.68, ambColor: [0.84, 0.95, 1.2], rim: [1.0, 0.8, 0.56], rimK: 1.05, haze: 0.014, hazeColor: [1.0, 0.88, 0.74], lift: [0.0, 0.003, 0.01], gain: [1.05, 1.0, 0.94], sat: 1.18, con: 0.32, exposure: 1.02, bloom: 0.28, sky: [1, 0.95, 0.95] },
  sunset: { key: 1.8, keyColor: [1, 0.68, 0.4], amb: 0.72, ambColor: [0.84, 0.86, 1.2], rim: [1.0, 0.6, 0.32], rimK: 1.3, haze: 0.016, hazeColor: [1.0, 0.64, 0.46], lift: [0.006, 0.0, 0.014], gain: [1.05, 0.99, 0.93], sat: 1.16, con: 0.32, exposure: 1.05, bloom: 0.34, sky: [1, 0.9, 0.93] },
  dull: { key: 1.4, keyColor: [1, 0.97, 0.93], amb: 0.85, ambColor: [0.92, 0.97, 1.08], rim: [0.82, 0.9, 1.0], rimK: 0.7, haze: 0.01, hazeColor: null, lift: [0.0, 0.002, 0.008], gain: [1.0, 1.0, 1.0], sat: 1.1, con: 0.28, exposure: 1.0, bloom: 0.18, sky: [0.95, 0.98, 1.03] },
  night: { key: 1.7, keyColor: [0.76, 0.84, 1.0], amb: 0.9, ambColor: [0.7, 0.82, 1.35], rim: [0.42, 0.68, 1.0], rimK: 1.5, haze: 0.012, hazeColor: [0.05, 0.1, 0.26], lift: [0.0, 0.002, 0.012], gain: [1.06, 1.0, 0.95], sat: 1.16, con: 0.3, exposure: 1.32, bloom: 0.55, lamp: 1.7, fill: 0.16, sky: [0.8, 0.9, 1.1] },
  in_day: { key: 1.85, keyColor: [1, 0.88, 0.7], amb: 0.76, ambColor: [0.95, 0.98, 1.04], rim: [0.9, 0.97, 1.0], rimK: 0.8, haze: 0, hazeColor: null, lift: [0.0, 0.001, 0.005], gain: [1.03, 1.0, 0.96], sat: 1.16, con: 0.32, exposure: 1.0, bloom: 0.17, sky: [1, 1, 1] },
  in_sunset: { key: 1.75, keyColor: [1, 0.72, 0.44], amb: 0.76, ambColor: [0.92, 0.92, 1.14], rim: [1.0, 0.68, 0.42], rimK: 1.05, haze: 0, hazeColor: null, lift: [0.004, 0.0, 0.01], gain: [1.04, 0.99, 0.94], sat: 1.14, con: 0.3, exposure: 1.03, bloom: 0.32, sky: [1, 1, 1] },
  in_night: { key: 1.8, keyColor: [1, 0.8, 0.54], amb: 0.85, ambColor: [0.9, 0.96, 1.16], rim: [0.45, 0.66, 1.0], rimK: 1.1, haze: 0, hazeColor: null, lift: [0.0, 0.002, 0.01], gain: [1.05, 1.0, 0.94], sat: 1.14, con: 0.28, exposure: 1.38, bloom: 0.45, sky: [1, 1, 1] },
};
export function rigOf(outdoor, world = {}) {
  const time = world.time ?? 'day';
  if (!outdoor) return P[time === 'night' ? 'in_night' : time === 'sunset' ? 'in_sunset' : 'in_day'];
  if (time === 'day' && (world.weather ?? 'clear') !== 'clear') return P.dull;
  return P[time] ?? P.day;
}

// ── 재질 ─────────────────────────────────────────────────────────────
/** studio 표면 값 위에 덮어쓰는 값: 투명 막(플라스틱 광택)을 걷고, 살·털·옷·머리의 차이를 키운다. 색과 형상은 MASTER 그대로다 */
export const CINE_SURFACES = {
  plastic: { rough: 0.56, coat: 0, sss: 0.7, nor: 0.4, lum: 0.18 }, // 뉴비: 부드러운 비닐 장난감
  skin: { rough: 0.6, sss: 1.1 },
  shell: { tex: 'felt', rep: 3.4, nor: 0.55, lum: 0.22, rough: 0.8, coat: 0, fuzz: 1.1, sss: 0.45 }, // 구비: 짧은 벨벳
  satin: { rough: 0.6, fuzz: 0.6 }, knit: { nor: 2.1, lum: 1.5, fuzz: 1.2 }, felt: { nor: 1.9, fuzz: 1.1 }, denim: { nor: 2.3, lum: 2.8 },
  hair: { rough: 0.44, coat: 0 },
  bush: { tex: 'leaves', rep: 0.62, nor: 2.6, lum: 1.15, rough: 0.72, fuzz: 0.5, ragged: 1 }, leaf: { tex: 'leaves', rep: 1.0, nor: 2.4, lum: 1.0, rough: 0.6, ragged: 1 },
  lawn: { tex: 'turf', rep: 1.0, nor: 1.2, lum: 0.75, rough: 0.95, fuzz: 0.5 },
  rug: { cap: 3.2 }, enamel: { rough: 0.34 }, floor: { rough: 0.42, nor: 2.2 }, wall: { nor: 3.2, lum: 1.6 },
};
/** 잎 덩어리·풀 질감: 파일 없이 불러올 때 한 번 만든다(기존 질감과 같은 방식: 빨강·초록 기울기, 파랑 밝기) */
export function paintTexture(kind, size = 512) {
  const h = new Float32Array(size * size), tone = new Float32Array(size * size).fill(0.32); let s = 7;
  const R = () => ((s = (s * 16807) % 2147483647) / 2147483647), wrap = (v) => ((v % size) + size) % size, leaves = kind === 'leaves';
  for (let i = 0, n = leaves ? 1500 : 5200; i < n; i++) { // 아래에서 위로 겹쳐 그린다
    const cx = R() * size, cy = R() * size, a = R() * Math.PI * 2, long = leaves ? 13 + 9 * R() : 12 + 14 * R(), wide = leaves ? 5.5 + 3 * R() : 1.3 + 0.9 * R(), top = i / n, dye = 0.36 + 0.3 * top + 0.16 * (R() - 0.5), c = Math.cos(a), d = Math.sin(a), box = Math.ceil(long);
    for (let y = -box; y <= box; y++) for (let x = -box; x <= box; x++) {
      const u = (x * c + y * d) / long, v = (-x * d + y * c) / (wide * (leaves ? 1 - 0.45 * u : 1 - 0.6 * Math.abs(u))), r = u * u + v * v;
      if (r > 1) continue;
      const k = wrap(cy + y | 0) * size + wrap(cx + x | 0);
      h[k] = top * 3 + (1 - r) * (leaves ? 1.1 : 0.7) - (leaves ? 0.35 * Math.max(0, 1 - Math.abs(v) * 5) : 0); tone[k] = dye * (0.72 + 0.28 * (1 - r));
    }
  }
  const px = new Uint8Array(size * size * 4), at = (x, y) => h[wrap(y) * size + wrap(x)], put = (v) => Math.max(0, Math.min(255, Math.round(v)));
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const k = y * size + x, o = k * 4;
    px[o] = put(128 - 60 * (at(x + 1, y) - at(x - 1, y))); px[o + 1] = put(128 - 60 * (at(x, y + 1) - at(x, y - 1))); px[o + 2] = put(255 * tone[k]); px[o + 3] = 255;
  }
  const t = new THREE.DataTexture(px, size, size, THREE.RGBAFormat);
  Object.assign(t, { wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, anisotropy: 4, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, needsUpdate: true });
  return t;
}

/** 재질 셰이더에 더하는 조각(CINE 재질에만 들어간다) */
export const CINE_HEAD = 'uniform vec3 uAmb, uRim; uniform vec4 uFill;\n';
/** 잎: 옆에서 스치는 면을 잎 모양으로 뜯어 공처럼 매끈한 윤곽을 없앤다 */
export const CINE_NORMAL = /* glsl */`
#ifdef RAGGED
{ float nv = abs(dot(normalize(nonPerturbedNormal), normalize(vViewPosition))); if (nv < 0.42 * clamp(0.62 - gloss, 0.0, 1.0)) discard; }
#endif
`;
/** film 장면: 배경의 간접광을 조금 낮춰 인물이 먼저 보이게 하고, 넓은 조명판이 비치는 광택·어두운 표면의 형태 빛·화면 발광을 더한다. uFilm: 광택·금속·발광·형태 */
export const FILM_HEAD = 'uniform vec4 uFilm, uWorn; uniform float uDim;\n';
/** 상태(TASK 25-D): 낡음은 색 위에서 바래고 긁히며 천에는 덧댄 조각이 생긴다. 진흙은 아래쪽부터 두껍게 묻어 젖은 흙처럼 번들거린다. 반창고는 볼에 붙는다 */
export const FILM_WORN = /* glsl */`
float mud = 0.0, plaster = 0.0;
if (uWorn.y > 0.001) { float n = vnoise(vObj * 5.0 + 21.0) * 0.6 + vnoise(vObj * 19.0) * 0.4, g = dot(diffuseColor.rgb, vec3(0.3, 0.6, 0.1)), headOnly = step(0.5, uFeel.w);
  diffuseColor.rgb = mix(diffuseColor.rgb, mix(diffuseColor.rgb, vec3(g), 0.22) * 0.90 + 0.02, uWorn.y * (0.35 + 0.65 * n) * (1.0 - 0.7 * headOnly));
  float scuff = smoothstep(0.72, 0.8, vnoise(vec3(vObj.x * 60.0, vObj.y * 9.0, vObj.z * 60.0))) * smoothstep(0.5, 0.65, n); diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * 1.25 + 0.04, 0.5 * scuff * uWorn.y * (1.0 - headOnly));
  #ifdef PATCH
  if (headOnly < 0.5 && vObj.z > 0.0) { // 앞면의 덧댄 천: 칸마다 하나씩, 어긋난 자리에 조금 기울여
    vec2 q = vObj.xy / 0.30 + vec2(0.13, 0.37), id = floor(q); float r = h13(vec3(id, 3.0)); vec2 o = (fract(q) - 0.5 - 0.16 * (vec2(h13(vec3(id, 7.0)), h13(vec3(id, 9.0))) - 0.5)) * 0.30; float an = (r - 0.5) * 0.7; o = mat2(cos(an), -sin(an), sin(an), cos(an)) * o;
    vec2 half2 = vec2(0.058, 0.05) * (0.85 + 0.4 * h13(vec3(id, 5.0))), d2 = abs(o) - half2; float d = max(d2.x, d2.y), on = step(0.52, r) * uWorn.y, px = max(foot, 0.0015);
    float body = (1.0 - smoothstep(-px, px, d)) * on; vec3 cloth = g > 0.35 ? diffuseColor.rgb * vec3(0.62, 0.56, 0.52) : diffuseColor.rgb * 1.7 + vec3(0.05, 0.045, 0.035);
    diffuseColor.rgb = mix(diffuseColor.rgb, cloth, body); bumpH += 0.006 * body;
    float along = d2.x > d2.y ? o.y : o.x, st = (1.0 - smoothstep(0.0025, 0.0025 + px, abs(d + 0.008))) * step(0.42, fract(along * 62.0)) * on; diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.86, 0.80, 0.68), 0.85 * st); }
  #endif
}
if (uWorn.z > 0.001 && uFeel.w > 0.5) { vec3 f = vObj - uFaceAt; vec2 o = f.xy - vec2(uCheek.x * 1.05, uCheek.y - 0.004); o = mat2(0.88, 0.47, -0.47, 0.88) * o; vec2 e = abs(o) - vec2(0.046, 0.0); float d = length(vec2(max(e.x, 0.0), o.y)) - 0.024, px = max(foot, 0.001);
  plaster = (1.0 - smoothstep(-px, px, d)) * step(0.0, f.z) * uWorn.z; float pad = (1.0 - smoothstep(0.0, 2.0 * px, max(abs(o.x) - 0.021, abs(o.y) - 0.019)));
  vec2 h = fract(vec2(o.x, o.y) / 0.0085) - 0.5; float dots = (1.0 - smoothstep(0.16, 0.3, length(h))) * (1.0 - pad) * step(d, -0.004);
  vec3 c = mix(vec3(0.78, 0.33, 0.22), vec3(0.93, 0.84, 0.76), pad) * (1.0 - 0.22 * dots) * (1.0 - 0.35 * smoothstep(-0.005, 0.0, d)); diffuseColor.rgb = mix(diffuseColor.rgb, c, plaster); bumpH += 0.003 * plaster; }
`;
export const FILM_MUD = /* glsl */`
if (uWorn.x > 0.001) { float n = 0.6 * vnoise(vObj * 6.0 + 4.0) + 0.28 * vnoise(vObj * 17.0) + 0.12 * vnoise(vObj * 52.0), low = 1.0 - clamp((vWp.y - uWater.w) / 1.35, 0.0, 1.0), keep = uFeel.w > 0.5 ? 0.42 : 1.0;
  mud = smoothstep(0.0, 0.05, n - 0.86 + uWorn.x * keep * (0.30 + 0.26 * low)); mud *= 1.0 - plaster;
  #if CLS == 4
  if (uFeel.w > 0.5) mud = 0.0; // 눈·입은 가리지 않는다
  #endif
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.118, 0.066, 0.034) * (0.7 + 0.7 * n), mud * 0.96); bumpH = mix(bumpH, bumpH + 0.010 * n, mud); }
`;
export const FILM_AMBIENT = '#ifdef USE_LIGHTMAP\nirradiance *= uDim; radiance *= uDim;\n#endif\n';
export const FILM_LIGHT = /* glsl */`
{ vec3 v = normalize(vViewPosition), box = normalize(vec3(uFill.w * 1.5, 0.80, 0.72)), r = reflect(-v, normal); float nv = clamp(dot(normal, v), 0.0, 1.0), rr = clamp(roughnessFactor, 0.05, 1.0), wide = mix(0.05, 0.5, rr);
  vec3 lamp = uAmb * 0.9 + uRim * 0.35; float k = smoothstep(1.0 - 1.5 * wide, 1.0 - 0.35 * wide, dot(r, box)) * (1.0 - 0.55 * rr), fres = 0.04 + 0.96 * pow(1.0 - nv, 5.0);
  #ifdef STRAND
  k *= 0.35 + 1.1 * smoothstep(0.35, 0.8, vnoise(vec3(vStrand.x * 60.0, vStrand.y * 1.6, 5.0)));
  #endif
  outgoingLight += mix(vec3(1.0), diffuseColor.rgb * 2.2, uFilm.y) * lamp * uFilm.x * (k * (0.13 + 0.6 * fres + 0.5 * uFilm.y) + 0.10 * fres);
  outgoingLight += lamp * uFilm.w * (0.004 + 0.016 * clamp(dot(normal, box), 0.0, 1.0)) * (1.0 - 0.6 * soil);
  outgoingLight += diffuseColor.rgb * uFilm.z; totalEmissiveRadiance += diffuseColor.rgb * uFilm.z; }
`;
/** 배경·소품에서 조명이 비치는 표면 */
export const FILM_THING = { gloss: 0.8, enamel: 0.5, tile: 0.35, floor: 0.22, metal: 0.8, glass: 0.8, paint: 0.1, rubber: 0.15 };
export const CINE_AMBIENT = '#ifdef CAP\nirradiance *= min(1.0, CAP / max(max(irradiance.r, irradiance.g), irradiance.b)); // 구운 빛의 튀는 조각(깔개 옆면)\n#endif\nirradiance *= uAmb; iblIrradiance *= uAmb; radiance *= mix(vec3(1.0), uAmb, 0.6);\n';
export const CINE_LIGHT = /* glsl */`
{ vec3 v = normalize(vViewPosition); float nv = clamp(dot(normal, v), 0.0, 1.0), lum = dot(diffuseColor.rgb, vec3(0.3, 0.6, 0.1));
  vec3 amb = reflectedLight.indirectDiffuse + reflectedLight.directDiffuse;
  outgoingLight += (amb * 0.5 + 0.003) * pow(1.0 - nv, 3.0) * uKind.x;
  #ifdef RAGGED
  outgoingLight += diffuseColor.rgb * vec3(1.15, 1.0, 0.35) * uRim * 0.42 * clamp(gloss + 0.5, 0.0, 1.0) * smoothstep(-0.2, 0.9, dot(normal, normalize((viewMatrix * vec4(uBack, 0.0)).xyz))); // 잎을 통과한 빛
  #endif
  #ifndef USE_LIGHTMAP
  { vec3 b = normalize((viewMatrix * vec4(uBack, 0.0)).xyz); float wrap = smoothstep(-0.05, 0.75, dot(normal, b)), edge = pow(1.0 - nv, 2.2);
    outgoingLight += (diffuseColor.rgb * 0.75 + 0.085) * uRim * wrap * edge * (0.45 + 0.55 * smoothstep(-0.3, 0.6, normal.y + 0.4));                       // 뒤쪽 빛이 감싸는 윤곽
    outgoingLight += diffuseColor.rgb * uFill.rgb * pow(clamp(dot(normal, normalize(vec3(uFill.w, 0.35, 1.0))), 0.0, 1.0), 1.5) / PI; }                   // 카메라 쪽 약한 채움 빛: 표정이 그늘에 묻히지 않게
  #endif
  if (uKind.y > 0.0) { float lit = dot(reflectedLight.directDiffuse, vec3(0.333)) / max(lum, 0.02); outgoingLight += diffuseColor.rgb * vec3(0.66, 0.25, 0.15) * uFill.rgb * uKind.y * exp(-pow((lit - 0.12) * 3.4, 2.0)); }
}
`;

/** 번짐은 빛을 내는 것(등·창·화면·하늘)만: 그림의 알파에 그 양을 적는다. 밝은 살이나 흰 옷이 번지면 눈과 입이 뿌옇게 덮인다 */
export const CINE_GLOW = '\n#ifdef OPAQUE\ngl_FragColor.a = clamp(dot(totalEmissiveRadiance, vec3(1.0)), 0.0, 1.0);\n#endif';

// ── 후처리 ───────────────────────────────────────────────────────────
const VS = 'varying vec2 uv0; void main(){ uv0 = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const pass = (fragmentShader, uniforms, defines = {}) => new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: `varying vec2 uv0;\n${fragmentShader}`, uniforms, defines, depthTest: false, depthWrite: false, toneMapped: false });
const DEPTH = `uniform sampler2D tDepth; uniform vec2 clip, lens;
float dist(vec2 uv){ float z = texture2D(tDepth, uv).x * 2.0 - 1.0; return 2.0 * clip.x * clip.y / (clip.y + clip.x - z * (clip.y - clip.x)); }
vec3 view(vec2 uv, float d){ return vec3((uv * 2.0 - 1.0) * lens * d, -d); }
`;
const V = (...v) => ({ value: v.length === 2 ? new THREE.Vector2(...v) : v.length === 3 ? new THREE.Vector3(...v) : new THREE.Vector4(...v) }), T = () => ({ value: null });
/** 크게 그려 줄이기(계단 제거) → 주변광 차폐 → 심도(앞·뒤) → 번짐 → 색 → 남은 계단 정리 */
export function createCinema({ renderer, q, draw, width, height }) {
  const SS = q.aa ? 1.4 : 1, target = (w, h, o = {}) => new THREE.WebGLRenderTarget(Math.max(2, Math.round(w)), Math.max(2, Math.round(h)), { type: THREE.HalfFloatType, depthBuffer: false, ...o });
  const near = { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }, shared = { tDepth: T(), clip: V(0, 0), lens: V(0, 0) }, all = {};
  const aoMat = pass(`${DEPTH} uniform vec2 px;
    void main(){ float d = dist(uv0); if (d > 40.0) { gl_FragColor = vec4(1.0, d, 0.0, 1.0); return; }
      vec3 p = view(uv0, d), a = view(uv0 + vec2(px.x, 0.0), dist(uv0 + vec2(px.x, 0.0))) - p, b = p - view(uv0 - vec2(px.x, 0.0), dist(uv0 - vec2(px.x, 0.0)));
      vec3 c = view(uv0 + vec2(0.0, px.y), dist(uv0 + vec2(0.0, px.y))) - p, e = p - view(uv0 - vec2(0.0, px.y), dist(uv0 - vec2(0.0, px.y)));
      vec3 n = normalize(cross(abs(a.z) < abs(b.z) ? a : b, abs(c.z) < abs(e.z) ? c : e));
      float turn = 6.2831853 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))), sum = 0.0, all = 0.0;
      for (int i = 0; i < SAMPLES; i++) { float k = (float(i) + 0.5) / float(SAMPLES), t = turn + float(i) * 2.399963, r = 0.62 * (0.05 + 0.95 * k * k);
        vec2 u = uv0 + vec2(cos(t), sin(t)) * r / (d * lens) * 0.5; float dd = dist(u); vec3 v = view(u, dd) - p; float l = length(v), w = 1.25 - 0.75 * k;
        sum += w * max(0.0, dot(v / max(l, 1e-4), n) - 0.08) * (1.0 - smoothstep(0.45, 0.95, l)); all += w; }
      gl_FragColor = vec4(clamp(1.0 - 2.3 * sum / all, 0.0, 1.0), d, 0.0, 1.0); }`, { ...shared, px: V(0, 0) }, { SAMPLES: Math.max(1, q.ao) });
  const aoBlur = pass(`uniform sampler2D tAo; uniform vec2 dir; void main(){ vec2 c = texture2D(tAo, uv0).xy; float s = c.x, w = 1.0;
      for (int i = 1; i <= 4; i++) for (int j = -1; j <= 1; j += 2) { vec2 a = texture2D(tAo, uv0 + dir * float(i * j)).xy; float k = exp(-float(i * i) * 0.09) * clamp(1.0 - abs(a.y - c.y) / (0.05 * c.y), 0.0, 1.0); s += a.x * k; w += k; } gl_FragColor = vec4(s / w, c.y, 0.0, 1.0); }`, { tAo: T(), dir: V(0, 0) });
  // 심도: 뒤(r=1) 와 앞(r=-1)을 나눠 담는다. 초점이 맞은 곳의 색은 섞이지 않는다
  const cocMat = pass(`${DEPTH} uniform sampler2D tColor; uniform vec4 dof; void main(){ float d = dist(uv0); vec3 c = min(texture2D(tColor, uv0).rgb, vec3(5.0));
      #ifdef NEAR
      float k = clamp((dof.x * dof.w - d) / (dof.x * 0.28), 0.0, 1.0);
      #else
      float k = clamp((d - dof.x - dof.y) * dof.z / max(d, 0.1), 0.0, 1.0);
      #endif
      gl_FragColor = vec4(c * k, k); }`, { ...shared, tColor: T(), dof: V(0, 0, 0, 0) });
  const nearMat = cocMat.clone(); nearMat.defines = { NEAR: 1 }; Object.assign(nearMat.uniforms, cocMat.uniforms);
  const diskMat = pass(`uniform sampler2D tColor; uniform vec2 dir; void main(){ vec4 s = texture2D(tColor, uv0); float w = 1.0, turn = 6.2831853 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
      for (int i = 0; i < 26; i++) { float r = sqrt((float(i) + 0.6) / 26.0), t = turn * 0.24 + float(i) * 2.399963; vec4 c = texture2D(tColor, uv0 + vec2(cos(t), sin(t)) * r * dir); float k = 1.0 + 0.7 * dot(c.rgb, vec3(0.33)); s += c * k; w += k; } gl_FragColor = s / w; }`, { tColor: T(), dir: V(0, 0) });
  const softMat = pass(`uniform sampler2D tColor; uniform vec2 dir; void main(){ vec4 s = vec4(0.0); for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) s += texture2D(tColor, uv0 + vec2(float(x), float(y)) * dir) * (x == 0 ? 2.0 : 1.0) * (y == 0 ? 2.0 : 1.0); gl_FragColor = s / 16.0; }`, { tColor: T(), dir: V(0, 0) });
  const glowMat = pass('uniform sampler2D tColor; void main(){ vec4 s = texture2D(tColor, uv0); vec3 c = min(s.rgb, vec3(6.0)); float l = max(c.r, max(c.g, c.b)); gl_FragColor = vec4(c * s.a * smoothstep(1.05, 2.4, l), 1.0); }', { tColor: T() });
  const lineMat = pass('uniform sampler2D tColor; uniform vec2 dir; void main(){ vec4 s = vec4(0.0); float w = 0.0; for (int i = -5; i <= 5; i++) { float k = exp(-0.5 * float(i * i) / 6.0); s += texture2D(tColor, uv0 + dir * float(i)) * k; w += k; } gl_FragColor = s / w; }', { tColor: T(), dir: V(0, 0) });
  const outMat = pass(`${DEPTH} uniform sampler2D tColor, tAo, tFar, tNear, tGlow; uniform vec2 aoPx, px; uniform vec4 dof, haze, lift, gain, mood; uniform vec3 uWhite, sun, sunColor; // haze 색·짙기, lift.a 대비, gain.a 채도, mood 노출·번짐·가장자리·하늘
    vec3 grab(vec2 u){ vec3 c = vec3(0.0); float w = 0.0; // 큰 그림을 줄일 때 밝은 점이 튀지 않게 밝기로 나눠 평균낸다
      #if SS > 0
      for (int i = 0; i < 4; i++) { vec2 o = i == 0 ? vec2(-0.37, -0.13) : i == 1 ? vec2(0.13, -0.37) : i == 2 ? vec2(0.37, 0.13) : vec2(-0.13, 0.37); vec3 s = texture2D(tColor, u + o * px).rgb; float k = 1.0 / (1.0 + max(s.r, max(s.g, s.b))); c += s * k; w += k; }
      return c / w;
      #else
      return texture2D(tColor, u).rgb;
      #endif
    }
    vec3 tone(vec3 c){ // 색상을 지키는 톤매핑: 밝은 쪽만 부드럽게 눕히고(가장 밝은 성분 기준) 아주 밝을 때만 흰색으로 간다
      float peak = max(c.r, max(c.g, c.b)); if (peak < 0.6) return c; float np = 1.0 - 0.16 / (peak - 0.6 + 0.4); c *= np / peak; return mix(c, vec3(np), 1.0 - 1.0 / (0.12 * (peak - np) + 1.0)); }
    void main(){ vec3 c = grab(uv0); float d = dist(uv0);
      #ifdef AO
      { float s = 0.0, w = 0.0; for (int y = 0; y <= 1; y++) for (int x = 0; x <= 1; x++) { vec2 a = texture2D(tAo, uv0 + (vec2(float(x), float(y)) - 0.5) * aoPx).xy; float k = 1.0 / (0.02 + abs(a.y - d) / max(d, 0.1) * 8.0); s += a.x * k; w += k; }
        float o = s / w, lit = clamp(dot(c, vec3(0.33)) * 0.8 - 0.1, 0.0, 0.6); c *= mix(vec3(1.0), pow(vec3(o), vec3(1.05, 1.25, 1.15)), 1.0 - 0.75 * lit); }
      #endif
      #ifdef DOF
      { float k = clamp((d - dof.x - dof.y) * dof.z / max(d, 0.1), 0.0, 1.0); vec4 b = texture2D(tFar, uv0); c = mix(c, b.rgb / max(b.a, 1e-3), smoothstep(0.0, 0.7, k) * step(1e-3, b.a)); }
      #endif
      vec3 ray = normalize(vec3((uv0 * 2.0 - 1.0) * lens, -1.0)); float to = max(0.0, dot(ray, sun));
      if (d < 90.0) c = mix(c, haze.rgb + sunColor * 0.35 * pow(to, 6.0), 1.0 - exp(-haze.a * max(0.0, d - 6.0))); else c *= mood.w;
      #ifdef DOF
      { vec4 n = texture2D(tNear, uv0); float a = smoothstep(0.0, 0.6, n.a); if (a > 0.002) c = mix(c, n.rgb / max(n.a, 1e-3), a); }
      #endif
      c += texture2D(tGlow, uv0).rgb * mood.y + sunColor * 0.05 * pow(to, 5.0);
      c *= uWhite * mood.x; c = tone(c);
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722)), hi = smoothstep(0.0, 0.8, l);
      c = max(vec3(0.0), c * mix(vec3(1.0), gain.rgb, hi) + lift.rgb * (1.0 - hi)); c = mix(vec3(l), c, gain.a * (1.0 - 0.10 * hi));
      c = pow(clamp(c, 0.0, 1.0), vec3(1.0 / 2.2)); c = mix(c, c * c * (3.0 - 2.0 * c), lift.a);                       // 대비 곡선은 눈에 보이는 밝기에서
      vec2 e = (uv0 - vec2(0.5, 0.52)) * vec2(0.86, 1.0); c *= 1.0 - mood.z * smoothstep(0.2, 0.75, dot(e, e) * 2.0);
      gl_FragColor = vec4(c + (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0, 1.0); }`,
  { ...shared, tColor: T(), tAo: T(), tFar: T(), tNear: T(), tGlow: T(), aoPx: V(0, 0), px: V(0, 0), dof: cocMat.uniforms.dof, haze: V(0, 0, 0, 0), lift: V(0, 0, 0, 0), gain: V(0, 0, 0, 0), mood: V(0, 0, 0, 0), uWhite: V(1, 1, 1), sun: V(0, 0, 0), sunColor: V(0, 0, 0) },
  { SS: q.aa ? 1 : 0, ...(q.ao ? { AO: 1 } : {}), ...(q.dof ? { DOF: 1 } : {}) });
  const edgeMat = pass(`uniform sampler2D tColor; uniform vec2 px; float L(vec3 c){ return dot(c, vec3(0.299, 0.587, 0.114)); }
    void main(){ vec3 m = texture2D(tColor, uv0).rgb; float a = L(texture2D(tColor, uv0 - 0.5 * px).rgb), b = L(texture2D(tColor, uv0 + vec2(0.5, -0.5) * px).rgb), c = L(texture2D(tColor, uv0 + vec2(-0.5, 0.5) * px).rgb), d = L(texture2D(tColor, uv0 + 0.5 * px).rgb), o = L(m);
      float lo = min(o, min(min(a, b), min(c, d))), hi = max(o, max(max(a, b), max(c, d))); if (hi - lo < max(0.045, hi * 0.11)) { gl_FragColor = vec4(m, 1.0); return; }
      vec2 g = vec2(-((a + b) - (c + d)), (a + c) - (b + d)); g *= 1.0 / (min(abs(g.x), abs(g.y)) + max((a + b + c + d) * 0.03125, 0.0078)); g = clamp(g, -6.0, 6.0) * px;
      vec3 s = 0.5 * (texture2D(tColor, uv0 - g / 6.0).rgb + texture2D(tColor, uv0 + g / 6.0).rgb), t = 0.5 * s + 0.25 * (texture2D(tColor, uv0 - g * 0.5).rgb + texture2D(tColor, uv0 + g * 0.5).rgb); float l = L(t); gl_FragColor = vec4(l < lo || l > hi ? s : t, 1.0); }`, { tColor: T(), px: V(0, 0) });
  const mats = [aoMat, aoBlur, cocMat, nearMat, diskMat, softMat, glowMat, lineMat, outMat, edgeMat], drop = () => { for (const t of Object.values(all)) t.dispose(); };
  let W, H;
  function setSize(w, h) {
    drop(); W = w; H = h;
    const sw = Math.round(w * SS), sh = Math.round(h * SS);
    Object.assign(all, { full: target(sw, sh, { depthBuffer: true, depthTexture: new THREE.DepthTexture(sw, sh, THREE.UnsignedIntType) }), glowA: target(w / 5, h / 5), glowB: target(w / 5, h / 5) });
    if (q.ao) Object.assign(all, { ao: target(w / 2, h / 2, near), aoTmp: target(w / 2, h / 2, near) });
    if (q.dof) Object.assign(all, { far: target(w / 2.5, h / 2.5), nearT: target(w / 4, h / 4), farTmp: target(w / 2.5, h / 2.5), nearTmp: target(w / 4, h / 4) });
    if (q.aa) all.flat = target(w, h, { type: THREE.UnsignedByteType });
    shared.tDepth.value = all.full.depthTexture;
    aoMat.uniforms.px.value.set(2 / w, 2 / h); outMat.uniforms.aoPx.value.set(2 / w, 2 / h); outMat.uniforms.px.value.set(1 / w, 1 / h); edgeMat.uniforms.px.value.set(1 / w, 1 / h);
  }
  setSize(width, height);
  const run = (m, from, to, x, y) => { m.uniforms.tColor.value = from.texture; if (x !== undefined) m.uniforms.dir.value.set(x, y); draw(m, to); }, v3 = new THREE.Vector3();
  return {
    setSize,
    get full() { return all.full; },
    render(camera, { focus, close, light, rig, white, exposure, sunDir }) {
      const u = outMat.uniforms, asp = camera.aspect, tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
      shared.clip.value.set(camera.near, camera.far); shared.lens.value.set(tan * asp, tan);
      if (q.ao) { draw(aoMat, all.ao); for (const [a, b, x, y] of [[all.ao, all.aoTmp, 2 / W, 0], [all.aoTmp, all.ao, 0, 2 / H]]) { aoBlur.uniforms.tAo.value = a.texture; aoBlur.uniforms.dir.value.set(x, y); draw(aoBlur, b); } }
      u.dof.value.set(focus, 0.7 + 0.12 * focus, 1.6 * close, 0.5);
      if (q.dof) {
        const r = 0.0045 + 0.0075 * Math.min(1.2, close);
        run(cocMat, all.full, all.far); run(diskMat, all.far, all.farTmp, r / asp, r); run(softMat, all.farTmp, all.far, 1.2 / all.far.width, 1.2 / all.far.height);
        run(nearMat, all.full, all.nearT); run(diskMat, all.nearT, all.nearTmp, 0.016 / asp, 0.016); run(softMat, all.nearTmp, all.nearT, 1.2 / all.nearT.width, 1.2 / all.nearT.height);
        u.tFar.value = all.far.texture; u.tNear.value = all.nearT.texture;
      }
      run(glowMat, all.full, all.glowA); for (const k of [0.004, 0.011]) { run(lineMat, all.glowA, all.glowB, k / asp, 0); run(lineMat, all.glowB, all.glowA, 0, k); }
      u.tColor.value = all.full.texture; u.tAo.value = all.ao?.texture ?? null; u.tGlow.value = all.glowA.texture;
      const sky = new THREE.Color(light.horizon), h = rig.hazeColor ?? sky.toArray();
      u.haze.value.set(...h, Math.max(light.fog * (rig.fog ?? 1), rig.haze)); u.lift.value.set(...rig.lift, rig.con); u.gain.value.set(...rig.gain, rig.sat); u.mood.value.set(exposure * rig.exposure, rig.bloom, rig.edge ?? 0.11, 1);
      u.uWhite.value.set(...white); v3.copy(sunDir).transformDirection(camera.matrixWorldInverse); u.sun.value.copy(v3); u.sunColor.value.set(...(light.outdoor ? rig.keyColor.map((x) => x * (light.night > 0.9 ? 0.12 : 1)) : [0, 0, 0]));
      if (q.aa) { draw(outMat, all.flat); run(edgeMat, all.flat, null); } else draw(outMat, null);
    },
    dispose() { drop(); for (const m of mats) m.dispose(); },
  };
}
