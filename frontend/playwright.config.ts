import { randomUUID } from 'node:crypto'
import { defineConfig, devices } from '@playwright/test'

// Generated on every run so no credentials live in the repo; workers inherit it from the environment.
process.env.E2E_PASSWORD ??= randomUUID()

// Another project may be using the port.
const port = Number(process.env.E2E_PORT ?? 8123)
const baseURL = `http://127.0.0.1:${port}`

/** They change the price list, and work in the evening opened by `evening.spec.ts`. */
const DURING_THE_EVENING = [
  'sync', 'queue', 'orders', 'cart', 'stock', 'loads', 'preparation', 'order-list', 'cancel', 'count', 'order-qr',
].map((name) => `${name}.spec.ts`)
/** Every test has a server of its own, or only asks the real one to sign in: they depend on nothing, and take up the time the others wait for. */
const ON_THEIR_OWN = ['pwa', 'qr-trial', 'numbers', 'closing', 'service', 'seat', 'qr-exchange'].map((name) => `${name}.spec.ts`)

export default defineConfig({
  testDir: 'e2e',
  forbidOnly: !!process.env.CI,
  globalTimeout: 5 * 60_000,
  // Most of the time is spent waiting. More than this, and the only server of the tests keeps them waiting.
  workers: 8,
  use: {
    ...devices['iPad (gen 11) landscape'],
    // Chromium with the iPad viewport is the fastest: the engine of the real iPads has a project of its own below.
    defaultBrowserType: 'chromium',
    // A whole 10-inch iPad, as in the installed app: grid and cart are side by side.
    viewport: { width: 1080, height: 810 },
    baseURL,
    locale: 'it-IT',
    timezoneId: 'Europe/Rome',
    // Without the film of the page, recorded for every test only to be thrown away: it takes much of the processor. There is still each step.
    trace: { mode: 'retain-on-failure', screenshots: false },
  },
  projects: [
    { name: 'app', testIgnore: ['evening.spec.ts', ...ON_THEIR_OWN, ...DURING_THE_EVENING, 'between-evenings.spec.ts', 'takeover.spec.ts', 'webkit.spec.ts'] },
    // Opens the evening in which the next ones work.
    { name: 'evening', testMatch: 'evening.spec.ts' },
    { name: 'alone', testMatch: ON_THEIR_OWN, fullyParallel: true },
    // Service worker and local database in WebKit, which is what every iPad runs. Before the next ones in this list, so that it runs beside
    // them: its tests go one at a time, and at the end everything would wait for them.
    { name: 'webkit', testMatch: 'webkit.spec.ts', dependencies: ['app', 'evening'], use: { defaultBrowserType: 'webkit' } },
    // After the admin's tests, which expect to find the price list empty and to change it alone.
    { name: 'sync', testMatch: DURING_THE_EVENING, dependencies: ['app', 'evening'], fullyParallel: true },
    // Closes the evening of all the others, so it comes after them.
    { name: 'between', testMatch: 'between-evenings.spec.ts', dependencies: ['sync', 'webkit', 'alone'] },
    // Real devices that take each other's place. Last, because what they decide prevails on the devices of the others, which do not say who they are.
    { name: 'takeover', testMatch: 'takeover.spec.ts', dependencies: ['between'] },
  ],
  webServer: {
    // Not `artisan serve`: it leaves orphan PHP processes behind and Playwright never exits.
    command: [
      'php artisan migrate:fresh --force --seeder=E2eSeeder',
      'cd public',
      `exec php -S 127.0.0.1:${port} ../vendor/laravel/framework/src/Illuminate/Foundation/resources/server.php 2>/dev/null`,
    ].join(' && '),
    cwd: '../backend',
    url: `${baseURL}/up`,
    reuseExistingServer: false,
    env: {
      APP_ENV: 'e2e',
      APP_URL: baseURL,
      // Ignore any cached config, which would point migrate:fresh at the development database.
      APP_CONFIG_CACHE: 'bootstrap/cache/config.e2e.php',
      // A DB_URL in .env would win over DB_DATABASE.
      DB_URL: '',
      DB_DATABASE: 'comanda_e2e',
      SESSION_SECURE_COOKIE: 'false',
      // As in the API tests: at full cost each login keeps this server, which answers one request at a time, busy for 0.2 s.
      BCRYPT_ROUNDS: '4',
    },
  },
})
