import { defineConfig, devices } from 'playwright/test';

export default defineConfig({
  workers: 1,
  testDir: './browser-tests',
  use: { baseURL: 'http://127.0.0.1:8765' },
  webServer: {
    command: 'node browser-tests/server.mjs',
    url: 'http://127.0.0.1:8765'
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], channel: process.env.HK_BROWSER_CHANNEL || 'chromium' } },
    { name: 'android', use: { ...devices['Pixel 7'], channel: process.env.HK_BROWSER_CHANNEL || 'chromium' } },
    { name: 'ios', use: { ...devices['iPhone 13'] } }
  ]
});

