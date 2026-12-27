// 서버 렌더에 쓰는 브라우저·GPU 대체 렌더러·ffmpeg 선택. 기본은 운영 Worker 와 같은 @sparticuz/chromium.
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const LVP = ['/usr/share/vulkan/icd.d/lvp_icd.json', '/usr/share/vulkan/icd.d/lvp_icd.x86_64.json'];
export const FFMPEG = process.env.FFMPEG_PATH || (() => { try { return require('ffmpeg-static') || 'ffmpeg'; } catch { return 'ffmpeg'; } })();

/**
 * 소프트웨어 렌더러: Mesa lavapipe(무료, apt mesa-vulkan-drivers)가 설치돼 있으면 그것을, 없으면 브라우저에 든 SwiftShader 를 쓴다.
 * 같은 브라우저에서 lavapipe 가 4배쯤 빠르다. ANIM3D_GL 로 고정할 수 있다.
 * Chromium 은 옛 Mesa(운영 서버의 Debian 13 은 25.0)의 llvmpipe 에서 WebGL2 를 끈다. 그 우회 목록을 꺼야 운영에서 그려진다.
 */
export function glMode() {
  const icd = LVP.find((f) => existsSync(f));
  const mode = process.env.ANIM3D_GL || (icd ? 'lavapipe' : 'swiftshader');
  if (mode === 'lavapipe' && !icd) throw new Error('lavapipe 가 설치되어 있지 않습니다(mesa-vulkan-drivers)');
  return mode === 'lavapipe'
    ? { mode, args: ['--use-angle=vulkan', '--enable-features=Vulkan', '--ignore-gpu-blocklist', '--disable-gpu-driver-bug-workarounds'], env: { ...process.env, VK_ICD_FILENAMES: icd, VK_DRIVER_FILES: icd } }
    : { mode: 'swiftshader', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'], env: process.env };
}

/** 두 브라우저를 같은 모양으로 연다: {browser, page, version} */
export async function launchPage(width, height) {
  const gl = glMode();
  if (process.env.ANIM3D_BROWSER === 'playwright') { // 개발용
    const browser = await require('playwright').chromium.launch({ args: gl.args, env: gl.env });
    return { browser, page: await browser.newPage({ viewport: { width, height } }), version: browser.version() };
  }
  const { default: puppeteer } = await import('puppeteer-core');
  const { default: chromium } = await import('@sparticuz/chromium');
  chromium.setGraphicsMode = true; // WebGL 을 켠다
  const browser = await puppeteer.launch({
    args: await puppeteer.defaultArgs({ args: [...chromium.args, ...gl.args], headless: 'shell' }), env: gl.env,
    executablePath: process.env.ANIM3D_CHROMIUM_PATH || await chromium.executablePath(), headless: 'shell', protocolTimeout: 120_000,
  });
  const page = await browser.newPage();
  await page.setViewport({ width, height });
  return { browser, page, version: (await browser.version()).replace(/^[A-Za-z]+\//, '') };
}
