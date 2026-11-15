import { defineConfig } from '@playwright/test';

const PORT = 4173;

export default defineConfig({
	testDir: 'tests/e2e',
	// The auth and sync specs share the mock user (id 9001) and one local D1: run spec files one at a time.
	workers: 1,
	// The production preview registers the service worker; only tests/e2e/offline.spec.ts wants it (it opts back in),
	// so no cached page or asset can make any other spec flaky.
	use: { baseURL: `http://localhost:${PORT}`, locale: 'pt-BR', serviceWorkers: 'block' },
	projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
	webServer: {
		command: 'npm run db:migrate:local && npm run db:seed:local && npm run preview -- --var DEV_USER_ID:1 --var DISCOGS_MOCK:1 --var DISCOGS_CONSUMER_KEY:e2e-dummy-key --var DISCOGS_CONSUMER_SECRET:e2e-dummy-secret --var TOKEN_ENC_KEY:f4iKAqAj2XWaEvb5Hg3DjDJyojLtGXy5hrimg5QSP7w=',
		port: PORT,
		reuseExistingServer: false,
		timeout: 180_000
	}
});
