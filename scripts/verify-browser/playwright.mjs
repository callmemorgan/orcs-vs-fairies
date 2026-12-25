// The checks launch Playwright's own Chromium. The runner points OVF_PLAYWRIGHT_MODULE here instead, so
// that every check uses one installed browser and the GPU without repeating launch options.
const playwright = await import(process.env.OVF_PLAYWRIGHT_TARGET ?? 'playwright');
const channel = process.env.OVF_BROWSER_CHANNEL ?? 'chrome';
const gpu = process.env.OVF_BROWSER_GPU === '0' ? [] : ['--use-angle=gl-egl', '--ignore-gpu-blocklist', '--enable-gpu'];

export const firefox = playwright.firefox;
export const chromium = {
  launch: ({ args = [], ...options } = {}) => channel === 'firefox'
    // Checks that use the DevTools protocol, such as touch, cannot run there.
    ? firefox.launch({ ...options, firefoxUserPrefs: { 'webgl.force-enabled': true, 'media.autoplay.default': 0, ...options.firefoxUserPrefs } })
    : playwright.chromium.launch({ ...options, ...(channel === 'bundled' ? {} : { channel }), args: [...gpu, ...args] }),
};
