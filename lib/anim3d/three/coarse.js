// 그림자 지도를 16×16점씩 묶어 가장 가까운 깊이와 먼 깊이만 적은 작은 지도. 둘레까지 전부 밝거나 전부 가려진 자리는
// 부드러운 그림자의 표본 30개를 읽지 않고 답을 안다(읽었을 때와 값이 같다).
import * as THREE from 'three';

const CELL = 16;
/** 쓰지 않을 때 넣어 두는 값: uCoarse.x 가 0 이면 셰이더가 건너뛴다 */
export const coarseUniforms = () => ({ map: { value: null }, info: { value: new THREE.Vector4() } });
export const COARSE_GLSL = /* glsl */`
uniform highp sampler2D tCoarse; uniform vec4 uCoarse; // 칸 수, 번질 수 있는 최대 폭(지도 비율)
/** 2 밝음, 1 바로 곁(첫 고리)만 살피면 됨, 0 가려짐, -1 모름 */
float coarseShadow(vec3 c, float reach, float nearest, float next, float farthest) {
  if (uCoarse.x < 1.0 || reach > uCoarse.y) return -1.0;
  vec2 d = texelFetch(tCoarse, ivec2(clamp(c.xy * uCoarse.x, vec2(0.0), vec2(uCoarse.x - 1.0))), 0).xy;
  return c.z - nearest < d.x - 2e-6 ? 2.0 : c.z - next < d.x - 2e-6 ? 1.0 : c.z - farthest > d.y + 2e-6 ? 0.0 : -1.0;
}`;

export function createCoarse(renderer, uniforms) {
  const gl = renderer.getContext(); if (!gl.getExtension('EXT_color_buffer_float')) return null;
  const raw = gl.createSampler(); // 그림자 지도는 비교용으로 묶여 있다. 깊이 값 그대로 읽으려고 이 단계에서만 바꿔 끼운다
  for (const [k, v] of [[gl.TEXTURE_COMPARE_MODE, gl.NONE], [gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.samplerParameteri(raw, k, v);
  const pass = (body) => new THREE.ShaderMaterial({ depthTest: false, depthWrite: false, toneMapped: false, blending: THREE.NoBlending, uniforms: { tFrom: { value: null } }, vertexShader: 'void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }', fragmentShader: `uniform highp sampler2D tFrom;\n${body}` });
  const fold = pass(`void main(){ ivec2 p = ivec2(gl_FragCoord.xy) * ${CELL}; float a = 1.0, b = 0.0; for (int y = 0; y < ${CELL}; y++) for (int x = 0; x < ${CELL}; x++) { float d = texelFetch(tFrom, p + ivec2(x, y), 0).x; a = min(a, d); b = max(b, d); } gl_FragColor = vec4(a, b, 0.0, 1.0); }`);
  const grow = pass('void main(){ ivec2 p = ivec2(gl_FragCoord.xy), last = textureSize(tFrom, 0) - 1; float a = 1.0, b = 0.0; for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 d = texelFetch(tFrom, clamp(p + ivec2(x, y), ivec2(0), last), 0).xy; a = min(a, d.x); b = max(b, d.y); } gl_FragColor = vec4(a, b, 0.0, 1.0); }');
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), fold), camera = new THREE.Camera(); quad.frustumCulled = false;
  let one = null, two = null;
  const drop = () => { one?.dispose(); two?.dispose(); one = two = null; };
  return {
    /** 그림자 지도를 다 그린 뒤 부른다 */
    update(map, size) {
      const n = size / CELL;
      if (!Number.isInteger(n) || !map?.depthTexture) { uniforms.info.value.x = 0; return; }
      if (one?.width !== n) { drop(); [one, two] = [0, 1].map(() => new THREE.WebGLRenderTarget(n, n, { type: THREE.FloatType, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter })); }
      const to = renderer.getRenderTarget(), auto = renderer.autoClear; renderer.autoClear = false;
      fold.uniforms.tFrom.value = map.depthTexture; quad.material = fold; gl.bindSampler(0, raw);
      try { renderer.setRenderTarget(one); renderer.render(quad, camera); } finally { gl.bindSampler(0, null); }
      grow.uniforms.tFrom.value = one.texture; quad.material = grow; renderer.setRenderTarget(two); renderer.render(quad, camera);
      renderer.setRenderTarget(to); renderer.autoClear = auto;
      uniforms.map.value = two.texture; uniforms.info.value.set(n, (CELL - 2) / size, 0, 0); // 두 점은 보간에 쓰인다
    },
    dispose() { drop(); gl.deleteSampler(raw); fold.dispose(); grow.dispose(); quad.geometry.dispose(); uniforms.map.value = null; uniforms.info.value.x = 0; },
  };
}
