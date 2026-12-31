import { defineConfig } from '@playwright/test'

const port = Number(process.env.LIVE_FORM_E2E_PORT || '4177')
const baseURL = `http://127.0.0.1:${port}`
const buildOptions = '--config test-fixtures/live-form/rsbuild.config.ts --dist-path dist-e2e-live-form --env-dir e2e'

export default defineConfig({
  testDir: './test-fixtures/live-form',
  outputDir: 'test-results-live-form',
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
