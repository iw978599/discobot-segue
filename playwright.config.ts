import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './test/browser',
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: 'list',
  use: { baseURL: 'http://127.0.0.1:4200/discobot-segue/', trace: 'retain-on-failure', screenshot: 'only-on-failure', launchOptions: { args: ['--autoplay-policy=no-user-gesture-required'] } },
  projects: [{ name: 'desktop', use: { ...devices['Desktop Chrome'] } }, { name: 'phone', use: { ...devices['Pixel 7'] } }],
  webServer: { command: 'npx vite build && npx vite preview --host 127.0.0.1 --port 4200 --strictPort', url: 'http://127.0.0.1:4200/discobot-segue/', timeout: 120_000 },
});
