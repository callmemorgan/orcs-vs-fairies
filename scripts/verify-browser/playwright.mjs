// The checks launch Playwright's own Chromium. The runner points OVF_PLAYWRIGHT_MODULE here instead, so
// that every check uses one installed browser and the GPU without repeating launch options.
const playwright = await import(process.env.OVF_PLAYWRIGHT_TARGET ?? 'playwright');
const channel = process.env.OVF_BROWSER_CHANNEL ?? 'chrome';
const gpu = process.env.OVF_BROWSER_GPU === '0' ? [] : ['--use-angle=gl-egl', '--ignore-gpu-blocklist', '--enable-gpu'];

export const chromium = {
  launch: (options = {}) => playwright.chromium.launch({
    ...options,
    ...(channel === 'bundled' ? {} : { channel }),
    args: [...gpu, ...options.args ?? []],
  }),
};
export const firefox = playwright.firefox;
