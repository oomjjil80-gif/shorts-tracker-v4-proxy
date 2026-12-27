// 다 그린 화면을 영상 인코더가 쓰는 YUV 4:2:0 로 바꿔 담는다. PNG 로 묶고 푸는 시간이 없고 옮길 양도 8분의 3이다.
import * as THREE from 'three';

/** @returns {(() => Uint8Array) | null} 위 줄부터 Y, U, V 순서(ffmpeg yuv420p). 크기가 4의 배수가 아니면 null */
export function createPacker(renderer, W, H) {
  if (W % 4 || H % 4) return null;
  const from = new THREE.FramebufferTexture(W, H), out = new THREE.WebGLRenderTarget(W / 4, (H * 3) / 2, { depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
  from.minFilter = from.magFilter = THREE.NearestFilter;
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false, toneMapped: false, blending: THREE.NoBlending, uniforms: { tFrom: { value: from } },
    vertexShader: 'void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }',
    // BT.601 제한 범위: ffmpeg 이 PNG(RGB)를 yuv420p 로 바꿀 때 쓰는 값과 같다
    fragmentShader: `uniform sampler2D tFrom; const int W = ${W}, H = ${H};
      vec3 at(int x, int y){ return texelFetch(tFrom, ivec2(x, H - 1 - y), 0).rgb; }
      float luma(int x, int y){ return floor(16.5 + dot(at(x, y), vec3(65.481, 128.553, 24.966))) / 255.0; }
      float chroma(int n, vec3 k){ int x = 2 * (n % (W / 2)), y = 2 * (n / (W / 2)); vec3 c = 0.25 * (at(x, y) + at(x + 1, y) + at(x, y + 1) + at(x + 1, y + 1)); return floor(128.5 + dot(c, k)) / 255.0; }
      void main(){ ivec2 p = ivec2(gl_FragCoord.xy); int x = p.x * 4;
        if (p.y < H) { gl_FragColor = vec4(luma(x, p.y), luma(x + 1, p.y), luma(x + 2, p.y), luma(x + 3, p.y)); return; }
        int n = (p.y - H) * W + x, all = W * H / 4; vec3 k = n < all ? vec3(-37.797, -74.203, 112.0) : vec3(112.0, -93.786, -18.214); if (n >= all) n -= all;
        gl_FragColor = vec4(chroma(n, k), chroma(n + 1, k), chroma(n + 2, k), chroma(n + 3, k)); }`,
  })), camera = new THREE.Camera(), buffer = new Uint8Array((W * H * 3) / 2);
  quad.frustumCulled = false;
  return () => {
    renderer.setRenderTarget(null); renderer.copyFramebufferToTexture(from);
    renderer.setRenderTarget(out); renderer.render(quad, camera);
    renderer.readRenderTargetPixels(out, 0, 0, W / 4, (H * 3) / 2, buffer); renderer.setRenderTarget(null);
    return buffer;
  };
}
