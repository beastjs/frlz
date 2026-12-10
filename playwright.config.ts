import { defineConfig } from "@playwright/test";

const port = 4173;
const baseURL = `http://127.0.0.1:${port}`;
const buildOptions = "--dist-path dist-e2e --env-dir e2e";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  workers: 2,
  use: {
    baseURL,
    browserName: "chromium",
    trace: "retain-on-failure",
  },
  webServer: {
    command: `rsbuild build ${buildOptions} && rsbuild preview ${buildOptions} --host 127.0.0.1 --port ${port} --strict-port`,
    url: baseURL,
    timeout: 120_000,
    env: {
      PUBLIC_CONVEX_URL: "https://freshpic-browser-test.invalid",
      PUBLIC_FIREBASE_API_KEY: "",
    },
  },
});
