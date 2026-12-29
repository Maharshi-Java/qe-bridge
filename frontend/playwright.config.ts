import { defineConfig } from '@playwright/test';
import { existsSync } from 'node:fs';

const baseURL = 'http://127.0.0.1:4177';
export default defineConfig({
  testDir: './e2e',
  outputDir: './dist/ui-results',
  workers: 1,
  timeout: 45000,
  expect: { timeout: 10000 },
  use: {
    baseURL, browserName: 'chromium',
    channel: existsSync('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe') ? 'msedge' : undefined,
  },
  webServer: {
    command: 'npm run build && vite preview --host 127.0.0.1 --port 4177 --strictPort',
    url: baseURL,
    timeout: 120000,
  },
});
