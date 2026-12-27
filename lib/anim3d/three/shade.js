// 배경 그림자 다시 쓰기: 해가 비추는 범위와 배경이 그대로면, 배경만 그려 둔 그림자 지도를 복사하고 그 위에 움직이는 것만 그린다.
// three.js 의 그림자 단계를 두 번 부르고, 두 번째에는 지우기 대신 복사를 한다. 결과는 한 번에 다 그린 것과 같다.

/** @param still {roots, key(fr)}: 움직이지 않는 물체와 그 상태 */
export function reuseShadows({ renderer, scene, sun, still, coarse }) {
  const gl = renderer.getContext(), shadows = renderer.shadowMap, draw = shadows.render, roots = new Set(still.roots), stats = { full: 0, reused: 0 };
  let kept = null, live = null, last = '', key = '';
  const framebuffer = (t) => renderer.properties.get(t).__webglFramebuffer;
  /** 그 물체들만 보이게 하고 그린다 */
  const only = (want, run) => { const off = scene.children.filter((o) => o.visible && roots.has(o) !== want); for (const o of off) o.visible = false; try { run(); } finally { for (const o of off) o.visible = true; } };
  shadows.render = (lights, world, camera) => {
    if (world !== scene || !shadows.enabled || !sun.castShadow || lights.length !== 1 || lights[0] !== sun) return draw.call(shadows, lights, world, camera);
    const size = sun.shadow.mapSize.x, now = `${size} ${sun.position.toArray()} ${sun.target.position.toArray()} ${sun.shadow.camera.right} ${key}`;
    if (!live || live !== sun.shadow.map) { // 처음이거나 크기가 바뀌었다: three.js 가 지도를 만들게 한다
      kept?.depthTexture?.dispose(); kept?.dispose(); kept = null; last = '';
      draw.call(shadows, lights, world, camera); live = sun.shadow.map;
      sun.shadow.map = null; only(true, () => draw.call(shadows, lights, world, camera)); kept = sun.shadow.map; sun.shadow.map = live; last = now; coarse?.update(live, size);
      return;
    }
    if (now !== last) { sun.shadow.map = kept; only(true, () => draw.call(shadows, lights, world, camera)); sun.shadow.map = live; last = now; stats.full++; } else stats.reused++;
    const clear = renderer.clear;
    renderer.clear = () => { // 지우는 대신 배경 그림자를 옮긴다
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, framebuffer(kept)); // three.js 의 기억을 거치면 두 번째부터 묶지 않는다
      gl.blitFramebuffer(0, 0, size, size, 0, 0, size, size, gl.DEPTH_BUFFER_BIT, gl.NEAREST);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    };
    try { only(false, () => draw.call(shadows, lights, world, camera)); } finally { renderer.clear = clear; }
    coarse?.update(live, size);
  };
  return { stats, frame: (fr) => { key = still.key(fr); }, dispose() { coarse?.dispose(); shadows.render = draw; kept?.depthTexture?.dispose(); kept?.dispose(); } };
}
