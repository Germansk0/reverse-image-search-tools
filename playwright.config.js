import {defineConfig} from '@playwright/test';

export default defineConfig({
  testDir: './tests/e2e',
  outputDir: 'test-results/chromium',
  reporter: [
    ['list'],
    ['html', {open: 'never', outputFolder: 'test-results/chromium-report'}]
  ],
  workers: 1,
  timeout: 30000
});
