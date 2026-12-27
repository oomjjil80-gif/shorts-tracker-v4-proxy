// 화면 품질(scene.world 장면 전용): 재질별 질감·오염과 젖음, 하늘·시간·날씨, 등불, 주변광 차폐, 심도, 색 정리.
// GPU 가 없는 서버를 기준으로 만들었다: 추가 텍스처 없이 셰이더 안에서 무늬를 만들고, 무거운 단계는 절반 해상도로 계산한다.
import * as THREE from 'three';
import { shadowPars, SURFACES, SURF_AMBIENT, SURF_COLOR, SURF_HEAD, SURF_LIGHT, SURF_NORMAL, SURF_ROUGH, SURF_VERTEX, thingSurface } from './studio.js';
import { isGrass, lighting, paintTable, zoneAt } from '../engine/world.mjs';
import { CINE_AMBIENT, CINE_GLOW, CINE_HEAD, CINE_LIGHT, CINE_NORMAL, CINE_SURFACES, createCinema, FILM_AMBIENT, FILM_HEAD, FILM_LIGHT, FILM_MUD, FILM_THING, FILM_WORN, rigOf } from './cinema.js';
import { finishOf } from '../engine/finish.mjs';
import { defaultLight, lightAt, mixRig } from '../engine/mood.mjs';

const deg = THREE.MathUtils.degToRad;
/** 품질 단계: aa 계단 제거, ao 주변광 차폐 표본 수(0 이면 끔), dof 심도, shadow 그림자 크기, blades 풀잎 수, detail 질감 */
export const QUALITY = {
  preview: { aa: 0, ao: 0, dof: 0, shadow: 1024, blades: 0, detail: 0 },
  standard: { aa: 4, ao: 8, dof: 1, shadow: 2048, blades: 5000, detail: 1 },
  final: { aa: 4, ao: 12, dof: 1, shadow: 3072, blades: 9000, detail: 1 },
};

// ── 재질 분류 ─────────────────────────────────────────────────────────
const CLOTH = 1, HAIR = 2, SKIN = 3, HARD = 4, FUR = 5, WOOD = 6, MATTE = 7, GROUND = 8, SMOOTH = 9;
/** 캐릭터 메시 이름·재질 이름 → 재질 종류. 이름은 MASTER 공통 규칙(부위 이름)이다 */
function bodyClass(name, quad, robot) {
  const n = name.toLowerCase();
  if (/(_|^)(eyes|mouth|brows|teeth|tongue|tears|tick|screen|bezel)/.test(n)) return HARD;
  if (robot) return HARD;
  if (quad) return FUR;
  if (/hair|lock|strand|bun|tuft|spike/.test(n)) return HAIR;
  if (/shoe|sole|toe|button|watch|dial|needle|zip|pull|stud/.test(n)) return HARD;
  if (/head|hand|neck|shins|blush|_m_(upper|fore)arm|s_forearm/.test(n)) return SKIN;
  return CLOTH;
}
const CLASS_OF = { plastic: SKIN, skin: SKIN, satin: CLOTH, knit: CLOTH, felt: CLOTH, fleece: CLOTH, denim: CLOTH, linen: CLOTH, hair: HAIR, rubber: HARD, shell: HARD, metal: HARD, glass: HARD };
const SURF_OF = { [SKIN]: 'skin', [CLOTH]: 'knit', [HAIR]: 'hair', [HARD]: 'rubber', [FUR]: 'shell' }; // 표면 표시(재질의 extras.surface)가 없는 이전 MASTER
const WOODS = new Set(['#d9a066', '#a8713f', '#e0b882', '#c89a63', '#cfa275', '#b3855a', '#f0cf9c', '#d9ae74', '#dcb483', '#bf9260', '#e6bd86', '#e8c99a', '#f3dcb4', '#8a5a3b', '#e9c792']);
const GROUNDS = new Set(['#a9d672', '#95c862', '#a9b08f', '#6d7280', '#cfc9bd', '#e9d8a6', '#f3dfae', '#e3c496', '#bcb5a6', '#e8a06a', '#aaa598']);
const thingClass = (hex, rough) => (GROUNDS.has(hex) ? GROUND : WOODS.has(hex) ? WOOD : rough >= 0.78 ? MATTE : SMOOTH);
const GLOW = { '#fff0c2': 2.6, '#ffe9a8': 1.5, '#fff6de': 1.7, '#fff6d8': 1.6 }; // 등불 재질: 켜지면 빛난다

const NOISE = /* glsl */`
float h13(vec3 p){ p = fract(p * 0.1031); p += dot(p, p.zyx + 31.32); return fract((p.x + p.y) * p.z); }
float vnoise(vec3 p){ vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(h13(i), h13(i + vec3(1,0,0)), f.x), mix(h13(i + vec3(0,1,0)), h13(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(h13(i + vec3(0,0,1)), h13(i + vec3(1,0,1)), f.x), mix(h13(i + vec3(0,1,1)), h13(i + vec3(1,1,1)), f.x), f.y), f.z); }
`;
const HEAD = /* glsl */`
varying vec3 vObj; varying vec3 vWp;
uniform vec4 uMud, uWater, uFeel; // 흙·얼룩·음식·눈 / 젖음·젖은땅·눈덮임·바닥높이 / 추위·더위·볼붉힘·얼굴이면 1
uniform vec3 uMouth, uCheek, uFaceAt; // uFaceAt: 머리 관절 자리(스킨 메시는 몸 전체 좌표로 저장돼 있다)
#ifdef BITES
uniform vec4 uBite[5]; varying vec3 vRoot;
#endif
#ifdef CUT
uniform vec4 uGone[16];
#endif
float bumpH = 0.0;
${NOISE}
vec3 bend(vec3 n, vec3 pos, float h, float face){
  vec3 sx = dFdx(pos), sy = dFdy(pos); vec3 r1 = cross(sy, n), r2 = cross(n, sx); float det = dot(sx, r1) * face;
  vec3 g = sign(det) * (dFdx(h) * r1 + dFdy(h) * r2); return normalize(abs(det) * n - g);
}
`;
const COLOR = /* glsl */`
#ifdef CUT
#ifdef KEEP_FLOOR
if (vWp.y > 0.06 || abs(normalize(cross(dFdx(vWp), dFdy(vWp))).y) < 0.9) // 바닥에 깔린 카펫·매트는 남긴다(비켜 준 가구만 지운다)
#endif
for (int i = 0; i < 8; i++) if (uGone[i * 2].w > 0.5 && all(greaterThan(vWp, uGone[i * 2].xyz)) && all(lessThan(vWp, uGone[i * 2 + 1].xyz))) discard;
#endif
float foot = length(fwidth(vObj)); // 화면 한 점이 덮는 크기: 멀면 잔무늬를 지운다
#ifdef BITES
bool inner = false;
for (int i = 0; i < 5; i++) if (uBite[i].w > 0.0 && distance(vRoot, uBite[i].xyz) < uBite[i].w * (0.93 + 0.14 * vnoise(vRoot * 60.0))) discard;
inner = !gl_FrontFacing;
if (inner) diffuseColor.rgb = diffuseColor.rgb * 1.08 + 0.03;
#endif
float baseLum = dot(diffuseColor.rgb, vec3(0.3, 0.6, 0.1));
#if DETAIL == 2
//SURF
#endif
#if DETAIL == 1
#if CLS == ${CLOTH}
{ float w = 1.0 - smoothstep(0.0016, 0.0062, foot);
  vec3 q = vObj * 330.0; float weave = sin(q.x + q.z) * sin(q.y) * 0.5 + 0.5;
  float fold = vnoise(vObj * vec3(9.0, 17.0, 9.0)), nap = vnoise(vObj * 46.0);
  diffuseColor.rgb *= 0.94 + 0.12 * nap + 0.10 * (weave - 0.5) * w;
  diffuseColor.rgb += (0.012 + 0.02 * baseLum) * weave * w;
  bumpH = 0.0011 * weave * w + 0.009 * fold + 0.0016 * nap; }
#elif CLS == ${HAIR}
{ float w = 1.0 - smoothstep(0.004, 0.014, foot);
  float s = vnoise(vec3(vObj.x * 85.0, vObj.y * 9.0, vObj.z * 85.0)), t = vnoise(vec3(vObj.x * 26.0, vObj.y * 4.0, vObj.z * 26.0));
  diffuseColor.rgb *= mix(1.0, 0.72 + 0.46 * s, 0.8 * w) * (0.88 + 0.24 * t);
  bumpH = 0.0028 * s * w + 0.0045 * t; }
#elif CLS == ${SKIN}
{ float s = vnoise(vObj * 30.0); diffuseColor.rgb *= 0.985 + 0.03 * s; bumpH = 0.0005 * vnoise(vObj * 150.0) * (1.0 - smoothstep(0.002, 0.006, foot)); }
#elif CLS == ${FUR}
{ float w = 1.0 - smoothstep(0.003, 0.011, foot); float s = vnoise(vObj * vec3(120.0, 60.0, 120.0)), t = vnoise(vObj * 22.0);
  diffuseColor.rgb *= 0.95 + 0.06 * t + 0.07 * (s - 0.5) * w; diffuseColor.rgb += 0.012 * s * w; bumpH = 0.0022 * s * w + 0.003 * t; }
#elif CLS == ${WOOD}
{ vec3 q = abs(dFdx(vWp.y)) + abs(dFdy(vWp.y)) < 0.0008 ? vWp.zyx : vWp.yxz; // 누운 면은 앞뒤로, 선 면은 위아래로 결이 흐른다
  float g = vnoise(vec3(q.x * 2.2, q.y * 34.0, q.z * 34.0)), f = vnoise(vec3(q.x * 5.0, q.y * 120.0, q.z * 120.0));
  float w = 1.0 - smoothstep(0.006, 0.02, foot);
  diffuseColor.rgb *= 0.86 + 0.2 * g + 0.10 * (f - 0.5) * w; bumpH = 0.0012 * g + 0.0006 * f * w; }
#elif CLS == ${MATTE}
{ float w = 1.0 - smoothstep(0.004, 0.012, foot); float s = vnoise(vWp * 70.0), t = vnoise(vWp * 2.3), u = vnoise(vObj * 14.0);
  diffuseColor.rgb *= 0.955 + 0.05 * t + 0.03 * u + 0.05 * (s - 0.5) * w; bumpH = 0.0014 * s * w + 0.0015 * u; }
#elif CLS == ${GROUND}
{ float w = 1.0 - smoothstep(0.006, 0.025, foot); float a = vnoise(vWp * vec3(0.7, 1.0, 0.7)), b = vnoise(vWp * vec3(5.0, 1.0, 5.0)), c = vnoise(vWp * vec3(60.0, 1.0, 60.0));
  diffuseColor.rgb *= 0.84 + 0.16 * a + 0.14 * b + 0.18 * (c - 0.5) * w; bumpH = 0.004 * c * w + 0.004 * b; }
#else
{ float t = vnoise(vWp * 3.1); diffuseColor.rgb *= 0.98 + 0.035 * t; }
#endif
#endif
// 상태: 흙 → 얼룩 → 음식 → 젖음 → 눈. MASTER 색은 그대로 두고 그 위에 얹는다
float soil = 0.0, film = uWater.x, stuck = 0.0;
if (uMud.x > 0.001) { float n = 0.55 * vnoise(vObj * 9.0) + 0.3 * vnoise(vObj * 27.0) + 0.15 * vnoise(vObj * 80.0);
  float low = 1.0 - clamp((vWp.y - uWater.w) / 1.5, 0.0, 1.0); soil = smoothstep(0.0, 0.16, n - 0.8 + uMud.x * (0.36 + 0.3 * low));
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.155, 0.095, 0.052) * (0.75 + 0.5 * n), soil * 0.9);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.3, 0.22, 0.14), 0.16 * uMud.x); bumpH += 0.004 * soil * n; }
if (uMud.y > 0.001) { float n = vnoise(vObj * 6.5 + 7.0) * 0.8 + vnoise(vObj * 24.0) * 0.2, s = smoothstep(0.0, 0.06, n - 0.83 + 0.3 * uMud.y);
  float ring = s * (1.0 - smoothstep(0.03, 0.11, n - 0.83 + 0.3 * uMud.y));
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.62, 0.36, 0.2) + vec3(0.05, 0.02, 0.0), 0.62 * s + 0.2 * ring); }
if (uMud.z > 0.001 && uFeel.w > 0.5) { vec3 d = (vObj - uFaceAt - uMouth) * vec3(1.0, 1.25, 0.6); float n = vnoise(vObj * 34.0 + 3.0), r = length(d);
  stuck = smoothstep(0.0, 0.05, n - 0.36 - r * (4.6 - 2.2 * uMud.z)) * step(0.0, vObj.z) * smoothstep(0.0, 0.2, uMud.z);
  vec3 c = vnoise(vObj * 15.0 + 11.0) > 0.5 ? vec3(0.62, 0.05, 0.02) : vec3(0.75, 0.42, 0.10); diffuseColor.rgb = mix(diffuseColor.rgb, c, stuck * 0.93); bumpH += 0.008 * stuck; }
if (uFeel.w > 0.5) { vec3 f = vObj - uFaceAt; float side = exp(-pow(length((vec3(abs(f.x), f.yz) - uCheek) * vec3(1.0, 1.15, 0.45)) / 0.085, 2.0)) * step(0.0, vObj.z);
  float rosy = clamp(uFeel.x * 0.62 + uFeel.y * 0.5 + uFeel.z * 0.7, 0.0, 0.8) * side;
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.05, 0.38, 0.34) + vec3(0.10, 0.0, 0.0), rosy); }
#if CLS == ${SKIN} || CLS == ${FUR}
diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.80, 0.90, 1.12) + vec3(0.0, 0.004, 0.02), 0.55 * uFeel.x);
diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(1.08, 0.74, 0.66), 0.5 * uFeel.y);
#endif
vec3 upN = normalize(cross(dFdx(vWp), dFdy(vWp))); if (!gl_FrontFacing) upN = upN; upN *= sign(dot(upN, cameraPosition - vWp) + 1e-5);
float up = upN.y, pool = 0.0;
if (uWater.y > 0.001) { pool = smoothstep(0.75, 0.97, up) * smoothstep(0.42, 0.62, vnoise(vWp * vec3(0.9, 1.0, 0.9)) * 0.7 + vnoise(vWp * vec3(3.1, 1.0, 3.1)) * 0.3); film = max(film, uWater.y * (0.45 + 0.55 * pool)); }
float snowy = 0.0;
if (uWater.z + uMud.w > 0.001) { float k = max(uWater.z, uMud.w); snowy = smoothstep(0.18, 0.5, up + 0.55 * (vnoise(vWp * 7.0) - 0.5) - 0.62 * (1.0 - k)) * min(1.0, k * 1.3);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.83, 0.88, 0.95) * (0.94 + 0.08 * vnoise(vWp * 40.0)), snowy); bumpH = mix(bumpH, 0.006 * vnoise(vWp * 22.0), snowy); film *= 1.0 - snowy; }
diffuseColor.rgb *= 1.0 - 0.42 * film * (CLS == ${SKIN} || CLS == ${HARD} ? 0.35 : 1.0);
`;
const ROUGH = /* glsl */`
#if DETAIL == 1
#if CLS == ${CLOTH}
roughnessFactor = max(roughnessFactor, 0.78);
#elif CLS == ${HAIR}
roughnessFactor = clamp(roughnessFactor - 0.08, 0.36, 0.7);
#elif CLS == ${FUR}
roughnessFactor = max(roughnessFactor, 0.62);
#endif
#endif
roughnessFactor = mix(roughnessFactor, 0.95, soil * 0.85);
roughnessFactor = mix(roughnessFactor, 0.95, snowy);
roughnessFactor = mix(roughnessFactor, 0.28, stuck);
float beads = 0.0;
if (uWater.x > 0.02) { vec3 q = vObj * 26.0, c = floor(q) + 0.5; float r = h13(c); vec3 o = q - c - (vec3(h13(c + 5.0), h13(c + 9.0), h13(c + 13.0)) - 0.5) * 0.5; beads = r > 0.45 ? smoothstep(0.26, 0.10, length(o)) * uWater.x : 0.0; bumpH += 0.007 * beads; }
roughnessFactor = mix(roughnessFactor, mix(0.30, 0.07, max(beads, pool)), film * 0.9);
`;
const NORMAL = /* glsl */`
#ifdef BITES
if (inner) { float near = 9.0; vec3 c = vec3(0.0); for (int i = 0; i < 5; i++) if (uBite[i].w > 0.0) { float d = distance(vRoot, uBite[i].xyz); if (d < near) { near = d; c = uBite[i].xyz; } } vec3 k = normalize(c - vRoot + 0.3 * (vnoise(vRoot * 90.0) - 0.5)); normal = normalize(normal * 0.25 + (viewMatrix * vec4(k, 0.0)).xyz); }
#endif
normal = bend(normal, -vViewPosition, bumpH, faceDirection);
`;
const LIGHT = /* glsl */`
#if CLS == ${SKIN}
{ float lit = clamp(dot(reflectedLight.directDiffuse, vec3(0.333)) / max(baseLum, 0.02), 0.0, 1.0); outgoingLight += diffuseColor.rgb * vec3(0.16, 0.055, 0.03) * (1.0 - lit) * (1.0 - film * 0.5); }
#elif CLS == ${FUR}
{ float rim = pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 2.6); outgoingLight += (diffuseColor.rgb + 0.03) * rim * 0.32 * (0.35 + dot(irradiance, vec3(0.1))); }
#elif CLS == ${CLOTH}
{ float rim = pow(1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0), 3.2); outgoingLight += (diffuseColor.rgb * 0.6 + 0.018) * rim * 0.4 * (1.0 - film); }
#endif
`;

/** 빛을 등진 면은 주광이 0 이라 그림자를 셈할 필요가 없다 */
const LIT = THREE.ShaderChunk.lights_fragment_begin.replace('( directLight.visible && receiveShadow ) ? getShadow( directionalShadowMap', '( directLight.visible && receiveShadow && dot( geometryNormal, directLight.direction ) > 0.0 ) ? getShadow( directionalShadowMap');
/** 이미 있는 재질에 질감과 상태를 얹는다. shared: 같은 캐릭터·소품이 함께 쓰는 uniform */
export function dress(material, cls, shared, { detail = 1, bites = false, head = false, gone = null, faceAt = null, limb = false, surf = null, studio = null, strand = false, finish = null } = {}) {
  const cine = Boolean(studio?.cine), film = Boolean(cine && studio.film), S = finish ? { ...SURFACES[surf], ...finish, coat: 0, shine: 0 } : surf && studio ? (cine ? { ...SURFACES[surf], ...CINE_SURFACES[surf] } : SURFACES[surf]) : null;
  const m = S?.coat || S?.shine ? new THREE.MeshPhysicalMaterial({ name: material.name, color: material.color, vertexColors: material.vertexColors, roughness: material.roughness, metalness: material.metalness, emissive: material.emissive, emissiveIntensity: material.emissiveIntensity, side: material.side, clearcoat: S.coat ?? 0, clearcoatRoughness: 0.16, specularIntensity: S.shine ?? 1 }) : material.clone();
  if (material.transparent) Object.assign(m, { transparent: true, opacity: material.opacity, depthWrite: false }); // 유리병·투명 컵
  if (S) { detail = 2; if (strand && S.strand) m.defines = { ...m.defines, STRAND: 1 }; if (S.plank) m.defines = { ...m.defines, PLANK: 1 }; if (S.fleck) m.defines = { ...m.defines, FLECK: 1 }; if (S.wide) m.defines = { ...m.defines, WIDE: 1 }; if (S.ragged) m.defines = { ...m.defines, RAGGED: 1 }; if (S.cap) m.defines = { ...m.defines, CAP: S.cap.toFixed(1) }; }
  if (finish) { m.metalness = finish.metal ?? 0; }
  if (S) m.userData.surf = surf;
  m.defines = { ...m.defines, CLS: cls, DETAIL: detail, ...(bites ? { BITES: 1 } : {}), ...(gone ? { CUT: 1, ...(film ? { KEEP_FLOOR: 1 } : {}) } : {}), ...(limb ? { BINDPOS: 1 } : {}) };
  const patch = film && (cls === CLOTH || finish?.cloth) && !head; if (patch) m.defines.PATCH = 1; // 낡은 상태에서 덧댄 천이 생기는 곳
  if (bites) m.side = THREE.DoubleSide;
  const feel = head ? shared.uFeelHead : shared.uFeel;
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { uMud: shared.uMud, uWater: shared.uWater, uFeel: feel, uMouth: shared.uMouth, uCheek: shared.uCheek, ...(m.defines.STRAND ? { uSway: shared.uSway, uPush: shared.uPush, uSwayAt: shared.uSwayAt } : {}), uFaceAt: { value: faceAt ?? new THREE.Vector3() }, ...(bites ? { uBite: shared.uBite, uRoot: m.userData.uRoot } : {}), ...(gone ? { uGone: gone } : {}) });
    if (S) Object.assign(s.uniforms, { tDetail: { value: studio.tex[S.tex] }, uSurf: { value: new THREE.Vector4(S.rep, S.nor, S.lum, S.rough) }, uKind: { value: new THREE.Vector4(S.fuzz ?? 0, S.sss ?? 0, 0, 0) }, uBalls: studio.balls, uBack: studio.back, uBackColor: studio.backColor, uShade: studio.shade, tCoarse: studio.coarse.map, uCoarse: studio.coarse.info, ...(cine ? { uAmb: studio.amb, uRim: studio.rim, uFill: studio.fill } : {}), ...(film ? { uWorn: shared.uWorn ?? V4(), uDim: studio.dim, uFilm: { value: new THREE.Vector4(finish ? finish.spec ?? 0 : FILM_THING[surf] ?? 0, finish?.metal ?? 0, finish?.glow ?? 0, finish?.lift ?? 0) } } : {}) });
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\nvarying vec3 vObj; varying vec3 vWp;\n${m.defines.BINDPOS ? 'attribute vec3 aBind;\n' : ''}${bites ? 'varying vec3 vRoot; uniform mat4 uRoot;' : ''}`)
      .replace('#include <project_vertex>', `#include <project_vertex>\n${m.defines.BINDPOS ? 'vObj = aBind;' : 'vObj = position;'} vWp = (modelMatrix * vec4(transformed, 1.0)).xyz;\n${bites ? 'vRoot = (uRoot * vec4(position, 1.0)).xyz;' : ''}`);
    if (S) s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${SURF_VERTEX.pars}\n${m.defines.BINDPOS ? 'attribute vec3 aBindN;\n#define BIND_N aBindN' : '#define BIND_N normal'}\n#ifdef STRAND\nattribute vec2 aStrand; varying vec2 vStrand; attribute float aSway; uniform vec3 uSway, uPush, uSwayAt;\n#endif`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\n#ifdef STRAND\ntransformed += aSway * (cross(uSway, position - uSwayAt) + uPush);\n#endif`)
      .replace('#include <project_vertex>', `#include <project_vertex>\n${SURF_VERTEX.body}\n#ifdef STRAND\nvStrand = aStrand;\n#endif`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\n${HEAD}${S ? SURF_HEAD : ''}${S && cine ? CINE_HEAD : ''}${S && film ? FILM_HEAD : ''}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\n${(S && film ? COLOR.replace('// 상태: 흙', `${FILM_WORN}// 상태: 흙`).replace('vec3 upN = ', `${FILM_MUD}vec3 upN = `) : COLOR).replace('//SURF', S ? SURF_COLOR : '')}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${S ? SURF_ROUGH : ''}${ROUGH}${S && film ? 'roughnessFactor = mix(roughnessFactor, 0.34, mud); roughnessFactor = mix(roughnessFactor, 0.6, plaster);\n' : ''}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${S ? SURF_NORMAL : ''}${S && cine ? CINE_NORMAL : ''}${NORMAL}`)
      .replace('#include <shadowmap_pars_fragment>', S ? shadowPars(cine ? '0.2' : undefined) : '#include <shadowmap_pars_fragment>')
      .replace('#include <lights_fragment_begin>', S && !S.coat ? LIT : '#include <lights_fragment_begin>')
      .replace('#include <lights_fragment_maps>', S ? SURF_AMBIENT + (cine ? CINE_AMBIENT : '') + (film ? FILM_AMBIENT : '') : '#include <lights_fragment_maps>')
      .replace('#include <opaque_fragment>', `${S ? (cine ? CINE_LIGHT + (film ? FILM_LIGHT : '') : SURF_LIGHT) : LIGHT}\n#include <opaque_fragment>${S && cine ? CINE_GLOW : ''}`);
  };
  m.customProgramCacheKey = () => `look${cls}${detail}${bites ? 'b' : ''}${gone ? 'g' : ''}${limb ? 'l' : ''}${S ? `s${S.coat ? 1 : 0}${m.defines.STRAND ? 'h' : ''}${S.plank ? 'p' : ''}${S.fleck ? 'f' : ''}${m.lightMap ? 'm' : ''}${cine ? 'c' : ''}${S.ragged && cine ? 'r' : ''}${S.cap ? 'k' : ''}${film ? 'F' : ''}${patch ? 'P' : ''}` : ''}`;
  m.userData = { ...m.userData, head };
  return m;
}
const V4 = () => ({ value: new THREE.Vector4(0, 0, 0, 0) });
export const sharedState = () => ({ uWorn: V4(), uMud: V4(), uWater: V4(), uFeel: V4(), uFeelHead: V4(), uSway: { value: new THREE.Vector3() }, uPush: { value: new THREE.Vector3() }, uSwayAt: { value: new THREE.Vector3() }, uMouth: { value: new THREE.Vector3() }, uCheek: { value: new THREE.Vector3(9, 9, 9) }, uBite: { value: Array.from({ length: 5 }, () => new THREE.Vector4(0, 0, 0, 0)) } });

// ── 하늘·환경 ─────────────────────────────────────────────────────────
/** 하늘 그라데이션 + 바닥 반사광 + 밝은 창: 반사와 주변광의 재료 */
export function skyEnvironment(renderer, light, bounce) {
  const scene = new THREE.Scene(), geo = new THREE.SphereGeometry(20, 32, 24), pos = geo.attributes.position, colors = [];
  const amb = new THREE.Color(light.ambient.color), top = light.outdoor ? new THREE.Color(light.sky).lerp(amb, 0.55).multiplyScalar(1.1) : amb.clone().multiplyScalar(1.08);
  const mid = light.outdoor ? new THREE.Color(light.horizon).lerp(amb, 0.4) : amb.clone().lerp(new THREE.Color(bounce), 0.35), low = new THREE.Color(bounce).multiplyScalar(light.night ? 0.32 : 0.5);
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i) / 20, c = y > 0 ? mid.clone().lerp(top, Math.min(1, y * 1.6)) : mid.clone().lerp(low, Math.min(1, -y * 2.6));
    colors.push(c.r, c.g, c.b);
  }
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  scene.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })));
  const k = light.night ? 0.8 : 1;
  for (const [x, y, z, s, b] of [[-9, 9, 8, 6, 2.1], [11, 5, 3, 4, 1.4]]) {
    const box = new THREE.Mesh(new THREE.PlaneGeometry(s, s * 0.7), new THREE.MeshBasicMaterial({ color: new THREE.Color(b * k, b * k, b * k * 0.96), side: THREE.DoubleSide }));
    box.position.set(x, y, z); box.lookAt(0, 1, 0); scene.add(box);
  }
  return new THREE.PMREMGenerator(renderer).fromScene(scene, 0.03).texture;
}
function skyDome(light, rig = null) {
  const m = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, depthTest: true, toneMapped: false,
    defines: rig ? { CLOUDS: light.fog > 0.012 ? 2 : 1 } : {},
    uniforms: { ...(rig ? { tint: { value: new THREE.Vector3(...rig.sky) } } : {}), top: { value: new THREE.Color(light.sky) }, low: { value: new THREE.Color(light.horizon) }, night: { value: light.night > 0.9 ? 1 : 0 }, sun: { value: sunDir(light) }, sunColor: { value: new THREE.Color(light.sun.color).multiplyScalar(light.sun.intensity * (light.fog > 0.012 ? 0.05 : 0.35)) } },
    vertexShader: 'varying vec3 d; void main(){ d = position; vec4 p = projectionMatrix * mat4(mat3(viewMatrix)) * vec4(position, 1.0); gl_Position = p.xyww; }',
    fragmentShader: `varying vec3 d; uniform vec3 top, low, sun, sunColor; uniform float night; ${NOISE}
#ifdef CLOUDS
uniform vec3 tint;
#endif
      void main(){ vec3 n = normalize(d); float h = clamp(n.y * 1.5 + 0.06, 0.0, 1.0); vec3 c = mix(low, top, pow(h, 0.62));
        c += sunColor * (0.35 * pow(max(dot(n, sun), 0.0), 9.0) + 0.5 * pow(max(dot(n, sun), 0.0), 220.0));
        if (night > 0.5 && n.y > 0.03) { vec3 q = n * 95.0; float s = h13(floor(q)); if (s > 0.985) c += vec3(0.85, 0.9, 1.0) * smoothstep(0.42, 0.05, length(fract(q) - 0.5)) * (s - 0.985) * 90.0; }
        #ifdef CLOUDS
        if (n.y > 0.0) { vec2 q = n.xz / (n.y + 0.22) * 1.5; float f = 0.0, a = 0.56; for (int i = 0; i < 4; i++) { f += a * vnoise(vec3(q, 3.0 + float(i))); q = q * 2.07 + 5.3; a *= 0.5; } // 뭉게구름: 해 쪽은 밝고 아래는 하늘색 그늘
          float k = smoothstep(CLOUDS == 2 ? 0.30 : 0.50, CLOUDS == 2 ? 0.75 : 0.74, f) * smoothstep(0.0, 0.16, n.y); vec3 lit = mix(vec3(0.95, 0.96, 1.0), vec3(1.25, 1.16, 1.05) + sunColor * 0.12, smoothstep(0.55, 0.85, f)); c = mix(c, lit * (night > 0.5 ? low * 1.6 + 0.015 : mix(low, vec3(1.0), 0.72)), k * (CLOUDS == 2 ? 0.55 : 0.85)); }
        c *= tint;
        #endif
        gl_FragColor = vec4(c, 1.0); }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 20), m);
  mesh.frustumCulled = false; mesh.renderOrder = -10;
  return mesh;
}
const sunDir = (light) => { const a = deg(light.sun.azimuth), e = deg(light.sun.elevation); return new THREE.Vector3(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e)); };

// ── 화면 후처리 ────────────────────────────────────────────────────────
const VS = 'varying vec2 uv0; void main(){ uv0 = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const DEPTH = `uniform sampler2D tDepth; uniform vec2 clip; uniform vec2 lens;
float dist(vec2 uv){ float z = texture2D(tDepth, uv).x * 2.0 - 1.0; return 2.0 * clip.x * clip.y / (clip.y + clip.x - z * (clip.y - clip.x)); }
vec3 view(vec2 uv, float d){ return vec3((uv * 2.0 - 1.0) * lens * d, -d); }`;
const pass = (fragmentShader, uniforms, defines = {}) => new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader, uniforms, defines, depthTest: false, depthWrite: false, toneMapped: false });

/** 장면 화면 품질 묶음 */
export function createLook({ renderer, scene, data, background, width, height, quality = 'final', studio = null }) {
  const q = QUALITY[quality], world = data.world;
  const lights = background.zones.map((z, i) => { const l = lighting(z.outdoor, world), s = studio?.zones[i]; return s ? { ...l, glow: l.lamps, lamps: s.lamps, exposure: s.exposure } : l; }), paints = background.zones.map((z) => paintTable(z.outdoor, world));
  const rigs = studio?.cine ? background.zones.map((z) => rigOf(z.outdoor, world)) : null, film = Boolean(rigs && studio.film), rigNow = (i, T) => (film ? mixRig(rigs[i], lightAt(data.light, T, defaultLight(world, background.zones[i].outdoor))) : rigs[i]), domes = lights.map((l, i) => skyDome(l, rigs?.[i]));
  const lamps = Array.from({ length: 3 }, () => { const l = new THREE.PointLight('#ffffff', 0, 10, 1.6); scene.add(l); return l; });
  const spots = [];
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2)), ortho = new THREE.Camera();
  quad.frustumCulled = false;
  let full, half, ao, blurA, blurB, glowA, glowB;
  const glowMat = pass('varying vec2 uv0; uniform sampler2D tColor; void main(){ vec3 c = min(texture2D(tColor, uv0).rgb, vec3(4.0)); gl_FragColor = vec4(c * smoothstep(1.0, 2.0, dot(c, vec3(0.3, 0.4, 0.3))), 1.0); }', { tColor: { value: null } });
  const target = (w, h, o = {}) => new THREE.WebGLRenderTarget(Math.max(2, Math.round(w)), Math.max(2, Math.round(h)), { type: THREE.HalfFloatType, depthBuffer: false, ...o });
  const shared = { tDepth: { value: null }, clip: { value: new THREE.Vector2() }, lens: { value: new THREE.Vector2() } };
  const aoMat = pass(`varying vec2 uv0; ${DEPTH} uniform vec2 px;
    void main(){ float d = dist(uv0); if (d > 60.0) { gl_FragColor = vec4(1.0, d, 0.0, 1.0); return; }
      vec3 p = view(uv0, d), n; { vec3 a = view(uv0 + vec2(px.x, 0.0), dist(uv0 + vec2(px.x, 0.0))) - p, b = p - view(uv0 - vec2(px.x, 0.0), dist(uv0 - vec2(px.x, 0.0)));
        vec3 c = view(uv0 + vec2(0.0, px.y), dist(uv0 + vec2(0.0, px.y))) - p, e = p - view(uv0 - vec2(0.0, px.y), dist(uv0 - vec2(0.0, px.y)));
        n = normalize(cross(abs(a.z) < abs(b.z) ? a : b, abs(c.z) < abs(e.z) ? c : e)); }
      vec2 g = mod(gl_FragCoord.xy, 4.0); float turn = (g.x * 4.0 + mod(g.x + g.y * 2.0, 4.0) * 1.0) * 0.3926991, sum = 0.0;
      for (int i = 0; i < SAMPLES; i++) { float k = (float(i) + 0.5) / float(SAMPLES), a = turn + float(i) * 2.399963; float r = RADIUS * (0.08 + 0.92 * k * k);
        vec2 o = vec2(cos(a), sin(a)) * r / (d * lens); vec2 u = uv0 + o * 0.5; float dd = dist(u); vec3 v = view(u, dd) - p; float l = length(v);
        sum += max(0.0, dot(v / max(l, 1e-4), n) - 0.09) * (1.0 - smoothstep(RADIUS * 0.7, RADIUS * 1.5, l)) * (0.6 + 0.4 * (1.0 - k)); }
      gl_FragColor = vec4(clamp(1.0 - 1.9 * sum / float(SAMPLES), 0.0, 1.0), d, 0.0, 1.0); }`, { ...shared, px: { value: new THREE.Vector2() } }, { SAMPLES: Math.max(1, q.ao), RADIUS: '0.42' });
  const farMat = pass(`varying vec2 uv0; ${DEPTH} uniform sampler2D tColor; uniform vec3 dof;
    void main(){ vec3 c = texture2D(tColor, uv0).rgb; float d = dist(uv0), w = clamp((d - dof.x - dof.y) * 1.2, 0.0, 1.0); c = min(c, vec3(6.0)); gl_FragColor = vec4(c * (w + 0.002), w + 0.002); }`, { ...shared, tColor: { value: null }, dof: { value: new THREE.Vector3() } });
  const blurMat = pass(`varying vec2 uv0; uniform sampler2D tColor; uniform vec2 dir;
    void main(){ vec4 s = vec4(0.0); float w = 0.0; for (int i = -5; i <= 5; i++) { float k = exp(-0.5 * float(i * i) / 7.0); s += texture2D(tColor, uv0 + dir * float(i)) * k; w += k; } gl_FragColor = s / w; }`, { tColor: { value: null }, dir: { value: new THREE.Vector2() } });
  const outMat = pass(`varying vec2 uv0; ${DEPTH} uniform vec3 uWhite; uniform sampler2D tColor, tAo, tBlur, tBloom; uniform vec2 aoPx; uniform vec3 dof, fogColor; uniform vec4 mood; // 안개, 노출, 채도, 가장자리
    vec3 tone(vec3 c){ float x = min(c.r, min(c.g, c.b)), off = x < 0.08 ? x - 6.25 * x * x : 0.04; c -= off * 0.6; float peak = max(c.r, max(c.g, c.b)); if (peak < 0.76) return c; float d = 1.0 - 0.76, np = 1.0 - d * d / (peak + d - 0.76); c *= np / peak; float g = 1.0 - 1.0 / (0.15 * (peak - np) + 1.0); return mix(c, vec3(np), g); }
    void main(){ vec3 c = texture2D(tColor, uv0).rgb; float d = dist(uv0);
      #ifdef USE_AO
      float s = 0.0, w = 0.0; for (int y = -1; y <= 2; y++) for (int x = -1; x <= 2; x++) { vec2 a = texture2D(tAo, uv0 + (vec2(float(x), float(y)) - 0.5) * aoPx).xy; float k = 1.0 / (0.02 + abs(a.y - d) / max(d, 0.1) * 6.0); s += a.x * k; w += k; }
      float o = s / w; float bright = clamp(dot(c, vec3(0.33)) * 0.9, 0.0, 0.55); c *= mix(vec3(1.0), mix(vec3(0.42, 0.33, 0.36), vec3(1.0), o), 1.0 - bright * 0.6);
      #endif
      #ifdef USE_DOF
      { float k = clamp((d - dof.x - dof.y) * dof.z / max(d, 0.1), 0.0, 1.0); if (k > 0.002) { vec4 b = texture2D(tBlur, uv0); c = mix(c, b.rgb / b.a, smoothstep(0.0, 1.0, k)); } }
      #endif
      #ifdef BLOOM
      c += texture2D(tBloom, uv0).rgb * 0.10;
      #endif
      if (d < 90.0) c = mix(c, fogColor, 1.0 - exp(-mood.x * max(0.0, d - 2.5)));
      #ifdef WHITE
      c *= WHITE;
      #endif
      c *= mood.y; c = tone(c); float l = dot(c, vec3(0.2126, 0.7152, 0.0722)); c = mix(vec3(l), c, mood.z);
      c = mix(c, c * c * (3.0 - 2.0 * c), 0.10); vec2 e = uv0 - 0.5; c *= 1.0 - mood.w * dot(e, e);
      c = clamp(c, 0.0, 1.0); c = mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
      gl_FragColor = vec4(c + (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0, 1.0); }`,
  { ...shared, tColor: { value: null }, tAo: { value: null }, tBlur: { value: null }, tBloom: { value: null }, aoPx: { value: new THREE.Vector2() }, dof: farMat.uniforms.dof, uWhite: { value: new THREE.Vector3(1, 1, 1) }, fogColor: { value: new THREE.Color() }, mood: { value: new THREE.Vector4() } },
  { ...(studio ? { WHITE: 'uWhite' } : {}), ...(studio && q.detail ? { BLOOM: 1 } : {}), ...(q.ao ? { USE_AO: 1 } : {}), ...(q.dof ? { USE_DOF: 1 } : {}) });
  function resize(w, h) {
    for (const t of [full, half, ao, blurA, blurB]) t?.dispose();
    full = target(w, h, { samples: q.aa, depthBuffer: true, depthTexture: new THREE.DepthTexture(w, h, THREE.UnsignedIntType) });
    ao = target(w / 2, h / 2, { type: THREE.HalfFloatType, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    if (studio) { glowA?.dispose(); glowB?.dispose(); glowA = target(w / 6, h / 6); glowB = target(w / 6, h / 6); }
    half = target(w / 3, h / 3); blurA = target(w / 3, h / 3); blurB = target(w / 3, h / 3);
    shared.tDepth.value = full.depthTexture;
    aoMat.uniforms.px.value.set(1 / ao.width, 1 / ao.height); outMat.uniforms.aoPx.value.set(1 / ao.width, 1 / ao.height);
  }
  const draw = (material, to) => { quad.material = material; renderer.setRenderTarget(to); renderer.render(quad, ortho); };
  const cine = rigs ? createCinema({ renderer, q, draw, width, height }) : null;
  if (!cine) resize(width, height);

  // ── 비·눈 ──
  let fall = null;
  const wet = lights.find((l) => l.rain || l.flakes);
  if (wet) {
    const n = wet.rain ? 520 : 620, geo = wet.rain ? new THREE.CylinderGeometry(0.0035, 0.0035, 0.34, 4) : new THREE.IcosahedronGeometry(0.021, 0);
    fall = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial({ color: wet.rain ? '#dce9f5' : '#ffffff', transparent: true, opacity: wet.rain ? 0.42 : 0.95, depthWrite: false }), n);
    fall.frustumCulled = false; fall.userData = { rain: wet.rain }; scene.add(fall);
    if (wet.rain) { fall.rings = new THREE.InstancedMesh(new THREE.RingGeometry(0.8, 1, 18), new THREE.MeshBasicMaterial({ color: '#eaf4fb', transparent: true, opacity: 0.4, depthWrite: false }), 90); fall.rings.frustumCulled = false; scene.add(fall.rings); }
  }
  const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), P = new THREE.Vector3(), S = new THREE.Vector3(1, 1, 1), F = (x) => x - Math.floor(x), H = (i, k) => F(Math.sin(i * 12.9898 + k * 78.233) * 43758.5453);
  function weather(T, c, eyeAt = null) {
    if (!fall) return;
    const { rain } = fall.userData, box = 9, speed = rain ? 10 : 1.05, high = 7;
    for (let i = 0; i < fall.count; i++) {
      const x = c.x - box / 2 + box * F(H(i, 1) - c.x / box + (rain ? 0 : 0.05 * Math.sin(T * 0.9 + i))), z = c.z - box / 2 + box * F(H(i, 2) - c.z / box + (rain ? 0 : 0.05 * Math.cos(T * 0.7 + i))), y = high * (1 - F(H(i, 3) + (T * speed * (0.85 + 0.3 * H(i, 4))) / high));
      fall.setMatrixAt(i, M.compose(P.set(x, y, z), Q.identity(), S.setScalar(eyeAt && studio?.film && Math.hypot(x - eyeAt.x, z - eyeAt.z) < 1.5 ? 0 : rain ? 1 : 0.6 + 0.9 * H(i, 5))));
    }
    fall.instanceMatrix.needsUpdate = true;
    if (fall.rings) {
      Q.setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
      for (let i = 0; i < fall.rings.count; i++) { const u = F(H(i, 6) + T * 2.2), k = Math.floor(H(i, 6) + T * 2.2); fall.rings.setMatrixAt(i, M.compose(P.set(c.x - 4 + 8 * H(i + k * 7, 7), 0.03, c.z - 4 + 8 * H(i + k * 11, 8)), Q, S.setScalar(0.012 + 0.06 * u * (u < 0.92 ? 1 : 0)))); }
      fall.rings.instanceMatrix.needsUpdate = true;
    }
  }

  const eye = new THREE.Vector3(), gone = { value: Array.from({ length: 16 }, () => new THREE.Vector4(0, 0, 0, 0)) };
  return {
    q, rigs, rigNow, lights, paints, domes, spots, light: lights[0],
    zone: (x) => background.zones.indexOf(zoneAt(background, x)),
    lamp: (pos, l, zone) => spots.push({ pos: new THREE.Vector3(...pos), color: new THREE.Color(l.color ?? '#ffd9a0'), power: l.power ?? 9, range: l.range ?? 8, zone }),
    /** 배경·소품 재질: 다시 칠하기(계절·창문·사용자 색) → 등불 → 질감 */
    thing(material, zone, state, options = {}) {
      const name = /^env_(#[0-9a-f]{6})_(\d+)/i.exec(material.name ?? ''), hex = name?.[1].toLowerCase() ?? `#${material.color.getHexString()}`, rough = material.roughness, light = lights[zone];
      let cls = thingClass(hex, rough);
      const m0 = material.clone(), recolor = (options.scenery ? paints[zone] : options.paint ?? {})[hex];
      if (recolor) m0.color.set(recolor);
      if (hex === '#aee0ff' && options.scenery) { cls = SMOOTH; m0.emissive.copy(m0.color); m0.emissiveIntensity = light.outdoor ? (light.night > 0.9 ? 1.25 : light.night ? 0.5 : 0.06) : light.night > 0.9 ? 0.25 : 0.55; }
      if (studio && hex === '#aee0ff' && options.scenery && !light.outdoor) { m0.emissive.set(light.night > 0.9 ? '#31508f' : light.night ? '#ffc79a' : '#dff1ff'); m0.emissiveIntensity = light.night > 0.9 ? 0.6 : 1.7; }
      if (studio && GLOW[hex] && !light.outdoor) { m0.emissive.set(hex === '#ffe9a8' ? '#ffcf86' : hex); m0.emissiveIntensity = light.night > 0.9 && !light.glow ? 0 : 1.5; }
      else if (GLOW[hex]) { m0.emissive.set(hex); m0.emissiveIntensity = GLOW[hex] * light.lamps; }
      const own = studio ? dress(m0, cls, state, { detail: q.detail, bites: options.bites, gone: options.scenery ? gone : null, surf: thingSurface(hex, rough, options.asset), studio }) : dress(m0, cls, state, { detail: q.detail, bites: options.bites, gone: options.scenery ? gone : null });
      if (studio && options.lightMap) { own.lightMap = options.lightMap; own.lightMapIntensity = studio.zones[zone].room; /* 배경을 조금 낮춰 캐릭터가 먼저 보이게 */ }
      return own;
    },
    body: (material, name, quadruped, robot, state, faceAt, limb = false, strand = false, who = null) => { const n = name.toLowerCase(), finish = studio?.film && who ? finishOf(who, n.split(' ')[0]) : null, surf = material.userData.surface ?? (/_m_(eyes|mouth|brows|tick|tears|tongue|teeth)/.test(n) ? 'ink' : studio ? SURF_OF[bodyClass(name, quadruped, robot)] : null), cls = CLASS_OF[surf] ?? bodyClass(name, quadruped, robot); return dress(material, cls, state, { detail: q.detail, faceAt, limb, surf, studio, strand, finish, head: /_(m|s)_(head|neck|hair|blush)/.test(n) }); },
    setSize: (w, h) => (cine ? cine.setSize(w, h) : resize(w, h)),
    /** 카메라가 있는 배경의 하늘·등불을 켜고, 후처리까지 그린다 */
    render(camera, fr, T) {
      const c = new THREE.Vector3(...fr.camera.target), zi = this.zone(c.x), light = lights[zi];
      domes.forEach((d, i) => (d.visible = i === zi));
      for (let i = 0; i < 8; i++) { const k = fr.camera.gone?.[i]; gone.value[i * 2].set(...(k ? [k[0][0] - 0.35, Math.max(studio ? -0.003 : 0.03, k[0][1] - 0.35), k[0][2] - 0.35] : [0, 0, 0]), k ? 1 : 0); if (k) gone.value[i * 2 + 1].set(...k[1].map((v) => v + 0.35), 0); }
      const near = spots.filter((s) => s.zone === zi).sort((a, b) => a.pos.distanceTo(c) - b.pos.distanceTo(c));
      lamps.forEach((l, i) => { const s = near[i]; l.intensity = s ? s.power * light.lamps * (rigs?.[zi].lamp ?? 1) : 0; if (s) { l.position.copy(s.pos); l.color.copy(s.color); l.distance = s.range; } });
      weather(T, c, camera.position);
      if (fall) { const on = Boolean(light.rain || light.flakes); fall.visible = on; if (fall.rings) fall.rings.visible = on; }
      if (cine) { // 카메라를 기준으로 윤곽 빛은 주광 반대편 뒤에서, 채움 빛은 주광 쪽 앞에서 온다
        const rig = rigNow(zi, T), look = c.clone().sub(camera.position).setY(0).normalize(), side = new THREE.Vector3(-look.z, 0, look.x), dir = studio.zones[zi].key.dir, s = dir.dot(side) > 0 ? -1 : 1;
        if (film && !light.outdoor) { // 방을 반대로 볼 때(주광을 마주 볼 때) 낮인데도 벽과 얼굴이 어두워지지 않게 되비친 빛을 더한다
          const into = THREE.MathUtils.clamp((look.dot(new THREE.Vector3(dir.x, 0, dir.z).normalize()) - 0.1) / 0.6, 0, 1) * (light.night > 0.9 ? 0.4 : 1);
          rig.amb *= 1 + 0.75 * into; rig.back *= 1 + 1.3 * into; rig.fill = (rig.fill ?? 0.3) * (1 + 0.5 * into);
        }
        studio.back.value.copy(look).addScaledVector(side, 0.95 * s).setY(0.7).normalize(); studio.rim.value.set(...rig.rim).multiplyScalar(rig.rimK); studio.amb.value.set(...rig.ambColor).multiplyScalar(rig.amb); studio.fill.value.set(...rig.ambColor.map((v) => v * (rig.fill ?? 0.3)), -0.5 * s);
        const focus = camera.position.distanceTo(c), close = THREE.MathUtils.clamp(3.6 / focus, 0.25, 1.4) * (data.world.focus ?? 1) * (rig.dof ?? 1);
        if (film) studio.dim.value = rig.back;
        renderer.setRenderTarget(cine.full); renderer.clear(); renderer.render(scene, camera);
        return cine.render(camera, { focus, close, light, rig, white: studio.zones[zi].white, exposure: light.exposure * (world.exposure ?? 1), sunDir: dir });
      }
      renderer.setRenderTarget(full); renderer.clear(); renderer.render(scene, camera);
      shared.clip.value.set(camera.near, camera.far); shared.lens.value.set(Math.tan(deg(camera.fov / 2)) * camera.aspect, Math.tan(deg(camera.fov / 2)));
      if (q.ao) draw(aoMat, ao);
      const focus = eye.copy(camera.position).distanceTo(c), close = THREE.MathUtils.clamp(3.6 / focus, 0.25, 1.4) * (data.world.focus ?? 1);
      farMat.uniforms.dof.value.set(focus, 0.75 + 0.12 * focus, 1.5 * close);
      if (q.dof) {
        farMat.uniforms.tColor.value = full.texture; draw(farMat, half);
        const r = (0.0016 + 0.0016 * close);
        for (const [from, to, k] of [[half, blurB, 1], [blurB, half, 1.7]]) { // 두 번 번지게 해 둥근 흐림에 가깝게
          blurMat.uniforms.tColor.value = from.texture; blurMat.uniforms.dir.value.set((r * k) / camera.aspect, 0); draw(blurMat, blurA);
          blurMat.uniforms.tColor.value = blurA.texture; blurMat.uniforms.dir.value.set(0, r * k); draw(blurMat, to);
        }
      }
      if (outMat.defines.BLOOM !== undefined) { // 밝은 창·등·광택 둘레의 은은한 번짐
        glowMat.uniforms.tColor.value = full.texture; draw(glowMat, glowA);
        for (const k of [0.006, 0.014]) { blurMat.uniforms.tColor.value = glowA.texture; blurMat.uniforms.dir.value.set(k / camera.aspect, 0); draw(blurMat, glowB); blurMat.uniforms.tColor.value = glowB.texture; blurMat.uniforms.dir.value.set(0, k); draw(blurMat, glowA); }
        outMat.uniforms.tBloom.value = glowA.texture;
      }
      outMat.uniforms.tColor.value = full.texture; outMat.uniforms.tAo.value = ao.texture; outMat.uniforms.tBlur.value = half.texture;
      outMat.uniforms.fogColor.value.set(light.horizon); if (studio) outMat.uniforms.uWhite.value.set(...studio.zones[zi].white);
      outMat.uniforms.mood.value.set(light.fog, light.exposure * (world.exposure ?? 1), 1.05, 0.28);
      draw(outMat, null);
    },
    dispose() { cine?.dispose(); for (const t of [full, half, ao, blurA, blurB, glowA, glowB]) t?.dispose(); for (const m of [aoMat, farMat, blurMat, glowMat, outMat]) m.dispose(); },
  };
}

/** 풀밭: 위에서 내려다본 색 지도로 잔디인 곳을 찾아 풀잎을 심는다(길·집·놀이기구 자리는 비운다) */
export function plantGrass({ renderer, scene, group, zone, look, index, seed = 0 }) {
  const paint = look.paints[index], light = look.lights[index], cine = Boolean(look.rigs), n = look.q.blades * (cine ? 7 : 1); // 시네마: 짧고 촘촘한 풀 무더기
  if (!n || !light.outdoor || light.snow > 0.5) return null;
  const size = 22, res = 352, cam = new THREE.OrthographicCamera(-size / 2, size / 2, size / 2, -size / 2, 0.1, 60), cx = zone.dx + (zone.walk[0] + zone.walk[1]) / 2 - zone.dx, cz = (zone.walk[2] + zone.walk[3]) / 2;
  cam.position.set(cx, 40, cz); cam.up.set(0, 0, -1); cam.lookAt(cx, 0, cz);
  const map = new THREE.Scene(), flat = new Map(), swap = [];
  const parent = group.parent; map.add(group);
  group.traverse((o) => { if (!o.isMesh) return; const hex = /^env_(#[0-9a-f]{6})/i.exec(o.material.name ?? '')?.[1] ?? '#000000'; if (!flat.has(hex)) flat.set(hex, new THREE.MeshBasicMaterial({ color: isGrass(hex) ? '#00ff00' : '#ff0000', toneMapped: false })); swap.push([o, o.material]); o.material = flat.get(hex); });
  const rt = new THREE.WebGLRenderTarget(res, res), px = new Uint8Array(res * res * 4);
  renderer.setRenderTarget(rt); renderer.clear(); renderer.render(map, cam); renderer.readRenderTargetPixels(rt, 0, 0, res, res, px); renderer.setRenderTarget(null); rt.dispose();
  for (const [o, m] of swap) o.material = m;
  parent.add(group);
  const geo = new THREE.BufferGeometry(); // 삼각형 두 개로 된 휜 풀잎
  geo.setAttribute('position', new THREE.Float32BufferAttribute([-0.008, 0, 0, 0.008, 0, 0, 0.005, 0.055, 0.012, -0.005, 0.055, 0.012, 0, 0.1, 0.034], 3));
  geo.setIndex([0, 1, 2, 0, 2, 3, 3, 2, 4, 2, 1, 0, 3, 2, 0, 4, 2, 3]); // 양면을 같은 법선으로: 뒷면이 검게 보이지 않는다
  geo.setAttribute('normal', new THREE.Float32BufferAttribute([0, 0.9, 0.4, 0, 0.9, 0.4, 0, 0.9, 0.4, 0, 0.9, 0.4, 0, 0.9, 0.4], 3));
  const base = new THREE.Color(paint['#a9d672'] ?? '#a9d672'), mesh = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ roughness: 0.85, vertexColors: cine }), n);
  if (cine) geo.setAttribute('color', new THREE.Float32BufferAttribute([0.62, 0.7, 0.56, 0.62, 0.7, 0.56, 0.92, 0.95, 0.8, 0.92, 0.95, 0.8, 1.2, 1.16, 0.95], 3)); // 뿌리는 어둡고 끝은 밝다
  const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), F = (x) => x - Math.floor(x), H = (i, k) => F(Math.sin((i + seed) * 12.9898 + k * 78.233) * 43758.5453), up = new THREE.Vector3(0, 1, 0), c = new THREE.Color();
  let k = 0;
  for (let i = 0; k < n && i < n * 5; i++) {
    const r = 0.5 * size * Math.pow(H(i, 1), 0.7) * 0.98, a = Math.PI * 2 * H(i, 2), x = cx + r * Math.cos(a), z = cz + r * Math.sin(a);
    if (cine && F(Math.sin(Math.floor(x * 2.2) * 41.3 + Math.floor(z * 2.2) * 17.9) * 4375.85) * 0.75 + 0.25 < H(i, 7)) continue; // 군데군데 뭉쳐 자란다
    const u = Math.floor(((x - cx) / size + 0.5) * res), v = Math.floor((0.5 - (z - cz) / size) * res);
    if (u < 0 || v < 0 || u >= res || v >= res || px[(v * res + u) * 4 + 1] < 200) continue;
    const s = cine ? 0.38 + 0.5 * H(i, 3) * H(i, 8) : 0.65 + 0.8 * H(i, 3);
    mesh.setMatrixAt(k, M.compose(new THREE.Vector3(x, -0.004, z), Q.setFromAxisAngle(up, Math.PI * 2 * H(i, 4)), new THREE.Vector3(cine ? 0.55 : 1.1, s, s)));
    mesh.setColorAt(k++, c.copy(base).offsetHSL(0.03 * (H(i, 5) - 0.6), 0.04, 0.09 * (H(i, 6) - 0.62)));
  }
  mesh.count = k; mesh.receiveShadow = true; mesh.position.x = 0;
  return cine ? tiles(mesh, size) : mesh;
}
/** 풀밭을 네모 칸으로 나눈다: 화면 밖의 칸은 three.js 가 통째로 건너뛴다. 풀잎의 자리·색은 그대로다 */
function tiles(mesh, size) {
  const n = 10, step = size / n, cells = new Map(), at = mesh.instanceMatrix.array, tint = mesh.instanceColor.array, group = new THREE.Group();
  for (let i = 0; i < mesh.count; i++) { const key = `${Math.floor(at[i * 16 + 12] / step)},${Math.floor(at[i * 16 + 14] / step)}`; if (!cells.has(key)) cells.set(key, []); cells.get(key).push(i); }
  for (const list of cells.values()) {
    const part = new THREE.InstancedMesh(mesh.geometry, mesh.material, list.length); part.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(list.length * 3), 3);
    list.forEach((i, k) => { part.instanceMatrix.array.set(at.subarray(i * 16, i * 16 + 16), k * 16); part.instanceColor.array.set(tint.subarray(i * 3, i * 3 + 3), k * 3); });
    part.receiveShadow = true; part.computeBoundingSphere(); group.add(part);
  }
  mesh.dispose();
  return group;
}
