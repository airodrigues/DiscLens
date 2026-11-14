import { defineConfig } from '@playwright/test';

const PORT = 4173;

export default defineConfig({
	testDir: 'tests/e2e',
	use: { baseURL: `http://localhost:${PORT}` },
	projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
	webServer: {
		command: 'npm run db:migrate:local && npm run db:seed:local && npm run preview',
		port: PORT,
		reuseExistingServer: false,
		timeout: 180_000
	}
});
