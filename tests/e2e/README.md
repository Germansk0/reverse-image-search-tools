# Chromium extension tests

From the source directory, use the Node version in `.nvmrc`.

```sh
npm ci
npx playwright install chromium
npm run test:e2e
```

The test command runs the full catalogue suite, then rebuilds `dist/chrome` with the Chrome release lineup and tests that package. Both suites load the extension unpacked in fresh Chromium profiles. Use `npm run test:e2e:release` for the release checks alone or `PW_HEADED=1 npm run test:e2e` to see the browser. Reports, screenshots, and browser logs are under `test-results/chromium-report`, `test-results/chromium`, and `test-results/chromium-release`.

The Chrome toolbar action is configured to open the side panel. The native panel test opens that browser surface through Chrome’s gesture-gated API and uses Playwright to select a crop on the active tab. The remaining panel tests load the same extension document in a tab so Playwright can exercise controls and resize the viewport. The background service worker, extension storage, file chooser, tab groups, and provider adapter run with Chrome’s real APIs. HTTP fixtures stand in for image hosts and provider pages.

The right-click settings test checks whether Chromium registered the expected command after reordering engines and toggling the menu. Selecting a command in Chrome’s native menu requires a separate manual check.

Run the existing logic tests with `node --test tests/*.test.js`.

## Verify a Chrome Web Store upload

Open **Actions → CI → Run workflow** on GitHub and select the ref you intend to release. CI builds the Chrome ZIP, checks the manifest version, and runs the release engine and Bing right-click fixtures against a copy unpacked from that ZIP.

After the run passes, download the Chrome ZIP from its artifacts and upload that file to the Chrome Web Store. The job summary lists its version and SHA-256. A push of a release tag also verifies the Chrome ZIP before creating the draft GitHub release.
