# Browser checks

The `scripts/verify_*.mjs` scripts play the game through its ordinary controls and check the results. One command runs them and prints which passed.

```sh
npm run build && npm run build:server
OVF_PLAYWRIGHT_MODULE=/path/to/playwright/index.mjs npm run verify:browser
npm run verify:browser -- --list               # names, and what each needs
npm run verify:browser -- controls conquest    # some of them
npm run verify:browser -- --jobs 3             # how many at once; the default is 2
```

## What you need

- Playwright, outside the project's dependencies. Point `OVF_PLAYWRIGHT_MODULE` at its `index.mjs`, as [shots.mjs](../scripts/dev/shots.mjs) does.
- Google Chrome. Set `OVF_BROWSER_CHANNEL=bundled` for the Chromium that Playwright downloads. Set `OVF_BROWSER_GPU=0` on a machine without a GPU.
- For Firefox, set `OVF_BROWSER_CHANNEL=firefox` and install Playwright's build of it. `touch` and `whole_game` need Chrome, because they send real touches through the DevTools protocol.
- A current production build, for every check that `--list` does not mark `source`.
- A clean checkout, for the checks marked `sealed`. They compare the build, their fixtures and the scripts with `HEAD`, so commit first. They are skipped with a reason otherwise.

The runner starts its own servers on free ports and stops them afterwards. Logs, screenshots and downloads go to `work/verify-browser`, or to `OVF_VERIFY_OUTPUT`. A check is stopped after seven minutes; change that with `OVF_VERIFY_TIMEOUT_SECONDS`. Checks with short waits can time out on a busy machine. Run a failed one again by itself before looking for a bug.

## Adding one

The [winter festival](ASSET_RUNTIME.md#winter-festival) is off in automated browsers. A check that is about it opens the page with `?festival=on`.

Name it `scripts/verify_NAME.mjs`, read the page address from its first argument, and exit with an error when something is wrong. Then list it in [checks.mjs](../scripts/verify-browser/checks.mjs). The runner refuses to start while a script is missing from that list. Scripts under `RETIRED` there produced the evidence in `docs/evidence` and need inputs that this repository no longer generates.
