import { defineConfig, devices } from '@playwright/test'
import 'dotenv/config'

import { requireLocalDatabase } from './test/local-env.test-utils'

requireLocalDatabase(process.env)

export default defineConfig({
  testDir: './test/e2e',
  forbidOnly: !!process.env.CI,
  failOnFlakyTests: !!process.env.CI,
  workers: process.env.CI ? 1 : undefined,
  reporter: 'html',
  use: {
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], channel: 'chromium' },
    },
  ],
  webServer: {
    command: process.env.CI ? 'pnpm build && pnpm start' : 'pnpm dev',
    reuseExistingServer: !process.env.CI,
    timeout: 300_000,
    url: 'http://localhost:3000',
  },
})
