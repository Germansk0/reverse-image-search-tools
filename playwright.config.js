import path from 'node:path';
import {defineConfig} from '@playwright/test';

const phase = process.env.RIST_E2E_PHASE || 'all-engines';
const reportDir = process.env.RIST_QA_REPORT_DIR;
const reporter = [['list']];

if (phase === 'all-engines') {
  reporter.push([
    'html',
    {open: 'never', outputFolder: 'test-results/chromium-report'}
  ]);
}
if (reportDir) {
  reporter.push(['junit', {outputFile: path.resolve(reportDir, `${phase}.xml`)}]);
}

export default defineConfig({
  testDir: './tests/e2e',
  outputDir: 'test-results/chromium',
  reporter,
  workers: 1,
  timeout: 30000
});
