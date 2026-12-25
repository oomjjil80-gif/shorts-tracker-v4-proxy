// 환경 반사 조회를 가볍게 한다. 소프트웨어 렌더러(서버·저사양 휴대폰)에서는 three.js 의 textureCubeUV 가 프레임 시간의 대부분이다.
// 같은 함수의 결과를 방향(팔면체 펼침) × 거칠기 칸의 작은 표로 한 번 구워 두고, 그리는 동안에는 표에서 1~2번만 읽는다.
import * as THREE from 'three';

const SIZE = 64, LAYERS = 16;
const FAST = /* glsl */`
#ifdef ENVMAP_TYPE_CUBE_UV
	const float ENV_SIZE = ${SIZE}.0;
	const float ENV_LAST = ${LAYERS - 1}.0;
	vec4 envTable( sampler2D table, vec2 uv, float layer ) {
		return texture2D( table, vec2( uv.x, ( uv.y + layer * ENV_SIZE ) / ( ENV_SIZE * ( ENV_LAST + 1.0 ) ) ) );
	}
	vec4 envLookup( sampler2D envMap, vec3 dir, float roughness ) {
		vec3 n = dir / ( abs( dir.x ) + abs( dir.y ) + abs( dir.z ) );
		vec2 o = n.y >= 0.0 ? n.xz : ( 1.0 - abs( n.zx ) ) * vec2( n.x >= 0.0 ? 1.0 : - 1.0, n.z >= 0.0 ? 1.0 : - 1.0 );
		vec2 t = ( o * 0.5 + 0.5 ) * ( ENV_SIZE - 1.0 ) + 0.5; // 가장자리 칸의 중심이 정확히 경계라 이음매가 없다
		t.x /= ENV_SIZE;
		float r = clamp( roughness, 0.0, 1.0 ) * ENV_LAST;
		float a = floor( r ), f = r - a;
		vec4 c = envTable( envMap, t, a );
		return f > 0.0 ? mix( c, envTable( envMap, t, a + 1.0 ), f ) : c;
	}
#endif
`;
// PMREM 을 만드는 셰이더는 원래 함수를 그대로 쓰므로, 재질이 환경을 읽는 곳만 바꾼다
const KEY = 'envmap_physical_pars_fragment';
if (!THREE.ShaderChunk[KEY].includes('envLookup')) THREE.ShaderChunk[KEY] = FAST + THREE.ShaderChunk[KEY].replaceAll('textureCubeUV(', 'envLookup(');

/** PMREM 결과 → 표. 원래 텍스처는 버린다. */
export function fastEnvironment(renderer, source) {
  const h = source.image.height, maxMip = Math.log2(h) - 2;
  const target = new THREE.WebGLRenderTarget(SIZE, SIZE * LAYERS, { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: false });
  const material = new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false, toneMapped: false, uniforms: { source: { value: source } },
    defines: { ENVMAP_TYPE_CUBE_UV: '', CUBEUV_TEXEL_WIDTH: 1 / (3 * Math.max(2 ** maxMip, 7 * 16)), CUBEUV_TEXEL_HEIGHT: 1 / h, CUBEUV_MAX_MIP: `${maxMip}.0` },
    vertexShader: 'void main() { gl_Position = vec4( position.xy, 0.0, 1.0 ); }',
    fragmentShader: `uniform sampler2D source;\n#include <common>\n#include <cube_uv_reflection_fragment>
      void main() {
        float layer = floor( gl_FragCoord.y / ${SIZE}.0 );
        vec2 o = ( ( vec2( gl_FragCoord.x, gl_FragCoord.y - layer * ${SIZE}.0 ) - 0.5 ) / ${SIZE - 1}.0 ) * 2.0 - 1.0;
        vec3 d = vec3( o.x, 1.0 - abs( o.x ) - abs( o.y ), o.y );
        if ( d.y < 0.0 ) d.xz = ( 1.0 - abs( d.zx ) ) * vec2( d.x >= 0.0 ? 1.0 : - 1.0, d.z >= 0.0 ? 1.0 : - 1.0 );
        gl_FragColor = textureCubeUV( source, normalize( d ), layer / ${LAYERS - 1}.0 );
      }`,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;
  const before = renderer.getRenderTarget();
  renderer.setRenderTarget(target);
  renderer.render(quad, new THREE.Camera());
  renderer.setRenderTarget(before);
  quad.geometry.dispose();
  material.dispose();
  source.dispose();
  target.texture.mapping = THREE.CubeUVReflectionMapping; // three.js 가 USE_ENVMAP·CUBE_UV 경로로 다루게 한다
  return target.texture;
}
