// MC-TEST-01 browser test configuration. Development/test tooling only; the app has no build step and does not use Playwright at runtime.
// Every test runs in a fresh, disposable browser context (no real profile, no stored credentials) against a loopback server.
import { defineConfig, devices } from "@playwright/test";
export default defineConfig({
  testDir: "tests/browser",
  outputDir: "tests/.artifacts/playwright",
  fullyParallel: false, workers: 1, retries: 0, timeout: 60000,
  expect: { timeout: 10000 },
  reporter: [["list"]],   // the gate adds its own reporter on the command line; no fixed result file exists that could be read by mistake
  use: { ...devices["Desktop Chrome"], viewport: { width: 1366, height: 768 }, serviceWorkers: "allow", screenshot: "only-on-failure", trace: "retain-on-failure", locale: "en-US" },
  projects: [{ name: "chromium", use: { browserName: "chromium" } }],
});
