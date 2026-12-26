import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import tsconfigPaths from 'vite-tsconfig-paths'
import { playwright } from '@vitest/browser-playwright'

const ignored = ['**/node_modules/**', 'dist/**', 'test/e2e/**']
const dialogue = 'test/int/conversation*.int.test.ts'
const worker = 'test/int/archive-worker.int.test.ts'
const browserTests = ['**/*.browser.test.{ts,tsx}']
// WARNING: touch emulation sets `(pointer: coarse)` and `(hover: none)` for the whole page, so touch tests get their own browser.
const touchTests = ['**/*.touch.browser.test.{ts,tsx}']
const browserDefine = { 'process.env': JSON.stringify({ NODE_ENV: 'test' }) }

export default defineConfig({
  plugins: [tsconfigPaths(), react()],
  test: {
    unstubGlobals: true,
    unstubEnvs: true,
    projects: [
      {
        extends: true,
        test: {
          name: 'node',
          setupFiles: ['./vitest.setup.ts'],
          environment: 'node',
          include: ['**/*.{int,unit}.test.{ts,tsx}'],
          exclude: [...ignored, worker, dialogue],
        },
      },
      {
        extends: true,
        test: {
          name: 'node-worker',
          setupFiles: ['./vitest.setup.ts'],
          include: [worker],
          sequence: { groupOrder: 1 },
        },
      },
      {
        extends: true,
        test: {
          name: 'node-dialogue',
          setupFiles: ['./vitest.setup.ts'],
          include: [dialogue],
          fileParallelism: false,
          sequence: { groupOrder: 2 },
        },
      },
      {
        extends: true,
        test: {
          name: 'dom',
          setupFiles: ['./vitest.setup.ts'],
          environment: 'jsdom',
          include: ['**/*.dom.test.{ts,tsx}'],
          exclude: ignored,
        },
      },
      {
        extends: true,
        define: browserDefine,
        optimizeDeps: { entries: browserTests },
        test: {
          name: 'browser',
          include: browserTests,
          exclude: [...ignored, ...touchTests],
          setupFiles: ['./vitest.browser.setup.ts'],
          browser: {
            enabled: true,
            headless: true,
            provider: playwright(),
            instances: [{ browser: 'chromium', viewport: { width: 1280, height: 800 } }],
          },
        },
      },
      {
        extends: true,
        define: browserDefine,
        optimizeDeps: { entries: touchTests },
        test: {
          name: 'touch',
          include: touchTests,
          exclude: ignored,
          setupFiles: ['./vitest.browser.setup.ts'],
          browser: {
            enabled: true,
            headless: true,
            provider: playwright({ contextOptions: { hasTouch: true } }),
            instances: [{ browser: 'chromium', viewport: { width: 390, height: 844 } }],
          },
        },
      },
    ],
  },
})
