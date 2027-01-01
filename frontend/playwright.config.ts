import { randomUUID } from 'node:crypto'
import { defineConfig, devices } from '@playwright/test'

// Generated on every run so no credentials live in the repo; workers inherit it from the environment.
process.env.E2E_PASSWORD ??= randomUUID()

// Another project may be using the port.
const port = Number(process.env.E2E_PORT ?? 8123)
const baseURL = `http://127.0.0.1:${port}`

export default defineConfig({
  testDir: 'e2e',
  forbidOnly: !!process.env.CI,
  globalTimeout: 5 * 60_000,
  use: {
    ...devices['iPad (gen 11) landscape'],
    // Chromium with the iPad viewport is the fastest: the engine of the real iPads has a project of its own below.
    defaultBrowserType: 'chromium',
    // A whole 10-inch iPad, as in the installed app: grid and cart are side by side.
    viewport: { width: 1080, height: 810 },
    baseURL,
    locale: 'it-IT',
    timezoneId: 'Europe/Rome',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'app', testIgnore: ['evening.spec.ts', 'sync.spec.ts', 'orders.spec.ts', 'cart.spec.ts', 'stock.spec.ts', 'loads.spec.ts', 'preparation.spec.ts', 'numbers.spec.ts', 'order-list.spec.ts', 'cancel.spec.ts', 'closing.spec.ts', 'service.spec.ts', 'count.spec.ts', 'between-evenings.spec.ts', 'webkit.spec.ts'] },
    // Opens the evening in which the next ones work.
    { name: 'evening', testMatch: 'evening.spec.ts' },
    // After the admin's tests, which expect to find the price list empty and to change it alone.
    { name: 'sync', testMatch: ['sync.spec.ts', 'orders.spec.ts', 'cart.spec.ts', 'stock.spec.ts', 'loads.spec.ts', 'preparation.spec.ts', 'numbers.spec.ts', 'order-list.spec.ts', 'cancel.spec.ts', 'closing.spec.ts', 'service.spec.ts', 'count.spec.ts'], dependencies: ['app', 'evening'], fullyParallel: true },
    // Closes the evening of all the others, so it comes last.
    { name: 'between', testMatch: 'between-evenings.spec.ts', dependencies: ['sync', 'webkit'] },
    // Service worker and local database in WebKit, which is what every iPad runs.
    { name: 'webkit', testMatch: 'webkit.spec.ts', dependencies: ['app', 'evening'], use: { defaultBrowserType: 'webkit' } },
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
