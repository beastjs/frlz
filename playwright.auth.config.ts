import { defineConfig } from '@playwright/test'

const port = 4174
const baseURL = `http://127.0.0.1:${port}`
const buildOptions = '--config rsbuild.e2e-auth.config.ts --dist-path dist-e2e-auth --env-dir e2e-auth'

export default defineConfig({
  testDir: './e2e-auth',
  outputDir: 'test-results-auth',
  testMatch: '**/*.spec.ts',
  workers: 1,
  use: { baseURL, browserName: 'chromium', trace: 'retain-on-failure' },
  webServer: {
    command: `rsbuild build ${buildOptions} && rsbuild preview ${buildOptions} --host 127.0.0.1 --port ${port} --strict-port`,
    url: baseURL,
    timeout: 120_000,
    env: {
      PUBLIC_CONVEX_URL: 'https://freshpic-browser-test.invalid',
      PUBLIC_FIREBASE_API_KEY: '',
    },
  },
})
