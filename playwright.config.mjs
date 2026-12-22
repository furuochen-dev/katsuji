import { defineConfig } from '@playwright/test';
import { fileURLToPath } from 'node:url';

const browserName = process.env.KATSUJI_BROWSER;

export default defineConfig({
  testDir: './test/browser',
  fullyParallel: false,
  workers: 1,
  timeout: 30_000,
  retries: 0,
  reporter: [
    [process.env.CI ? 'dot' : 'list'],
    [fileURLToPath(new URL('./test/support/geometry-reporter.js', import.meta.url))],
  ],
  globalSetup: './test/support/browser-server.mjs',
  use: {
    baseURL: 'http://127.0.0.1:4174',
    locale: 'zh-CN',
    ...(browserName ? { browserName } : { channel: 'chrome' }),
  },
});
