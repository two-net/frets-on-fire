import { defineConfig, devices } from "@playwright/test";

// The tests play the public version of the game, in real time. Songs cannot be hurried.
// Set PORT to run two sets of tests side by side.
const port = Number(process.env.PORT ?? 5198), folder = `dist-test/${port}`;

export default defineConfig({
  testDir: "e2e",
  // Playwright empties this folder when it starts, so runs must not share it
  outputDir: `test-results/${port}`,
  fullyParallel: true,
  workers: 6,
  timeout: 60_000,
  reporter: "list",
  use: { baseURL: `http://127.0.0.1:${port}`, viewport: { width: 960, height: 600 }, trace: "retain-on-failure" },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 960, height: 600 }, launchOptions: { args: process.platform === "darwin" ? ["--use-angle=metal"] : [] } } },
    { name: "firefox", use: { ...devices["Desktop Firefox"], viewport: { width: 960, height: 600 } } },
    { name: "webkit", use: { ...devices["Desktop Safari"], viewport: { width: 960, height: 600 } } },
    // INSTALLED=1 also uses the Chrome and Edge that are installed on this computer, and FIREFOX=<program> that Firefox
    ...(process.env.FIREFOX ? [{ name: "installed-firefox", use: { ...devices["Desktop Firefox"], channel: "moz-firefox", launchOptions: { executablePath: process.env.FIREFOX }, viewport: { width: 960, height: 600 } } }] : []),
    ...(process.env.INSTALLED ? ["chrome", "msedge"].map((channel) => ({ name: channel, use: { ...devices["Desktop Chrome"], channel, viewport: { width: 960, height: 600 } } })) : []),
  ],
  webServer: {
    // A folder of its own, so that a test build is never mistaken for the real one
    command: `npx vite build --mode production --outDir ${folder} --logLevel warn && node e2e/serve.mjs ${folder} ${port}`,
    env: { SOURCE_URL: "https://example.org/source" },
    url: `http://127.0.0.1:${port}`,
    reuseExistingServer: false,
  },
});
