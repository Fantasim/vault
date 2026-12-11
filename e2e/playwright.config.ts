import { defineConfig, devices } from '@playwright/test'

// Every spec file starts its own `vault serve` (see support/server.ts) on a free port with a fresh data directory,
// so files never share state. Build the binary first: `make build` (from the repo root).
const projects = [
  { name: 'chromium-desktop', use: { ...devices['Desktop Chrome'] } },
  { name: 'chromium-mobile', use: { ...devices['Pixel 7'] } },
  { name: 'firefox-desktop', use: { ...devices['Desktop Firefox'] } },
]
// Real Google Chrome (has the H.264 codec the bundled Chromium lacks): opt in with E2E_CHROME=1 and run --project=chrome-desktop.
if (process.env.E2E_CHROME === '1') projects.push({ name: 'chrome-desktop', use: { ...devices['Desktop Chrome'], channel: 'chrome' } })
// WebKit needs system libraries that `playwright install-deps` (root) provides; opt in with E2E_WEBKIT=1.
if (process.env.E2E_WEBKIT === '1') projects.push({ name: 'webkit-mobile', use: { ...devices['iPhone 14'] } })

export default defineConfig({
  testDir: './tests',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false, // tests inside a file share one server and run in order
  workers: Number(process.env.E2E_WORKERS ?? 3),
  retries: 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  globalSetup: './support/global-setup.ts',
  use: { trace: 'retain-on-failure', screenshot: 'only-on-failure', video: 'off' },
  projects,
})
