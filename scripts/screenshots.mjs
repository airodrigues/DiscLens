// Captures full-page screenshots of every screen for visual review.
// Usage: npm run shots   (SHOTS_DIR overrides the output folder, default ./shots)
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { connect } from 'node:net';
import { resolve } from 'node:path';
import { chromium } from '@playwright/test';

const PORT = 4173;
const ORIGIN = `http://localhost:${PORT}`;
// Same command as the webServer in playwright.config.ts (dev user enabled, Discogs in mock mode so Garimpo works).
const SERVER_COMMAND =
	'npm run db:migrate:local && npm run db:seed:local && npm run preview -- --var DEV_USER_ID:1 --var DISCOGS_MOCK:1 --var DISCOGS_CONSUMER_KEY:e2e-dummy-key --var DISCOGS_CONSUMER_SECRET:e2e-dummy-secret --var TOKEN_ENC_KEY:f4iKAqAj2XWaEvb5Hg3DjDJyojLtGXy5hrimg5QSP7w=';
const OUT = resolve(process.env.SHOTS_DIR ?? 'shots');
const MAX_HEIGHT = 3000;
const SIZES = {
	desktop: { width: 1440, height: 900 },
	mobile: { width: 390, height: 844 }
};

function portOpen() {
	return new Promise((done) => {
		const socket = connect(PORT, '127.0.0.1');
		socket.once('connect', () => (socket.destroy(), done(true)));
		socket.once('error', () => done(false));
	});
}

async function waitForPort(timeoutMs) {
	const end = Date.now() + timeoutMs;
	while (Date.now() < end) {
		if (await portOpen()) return;
		await new Promise((r) => setTimeout(r, 500));
	}
	throw new Error(`server did not open port ${PORT} within ${timeoutMs}ms`);
}

function stopServer(child) {
	if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F']);
	else child.kill('SIGTERM');
}

async function shoot(browser, { name, path, user, listView, prepare, sizes }) {
	for (const [size, viewport] of Object.entries(SIZES)) {
		if (sizes && !sizes.includes(size)) continue;
		const context = await browser.newContext({
			viewport,
			locale: 'pt-BR',
			reducedMotion: 'reduce'
		});
		await context.addCookies([{ name: 'dl_dev_user', value: String(user), url: ORIGIN }]);
		if (listView) {
			await context.addInitScript(() => localStorage.setItem('dl_collection_view', 'list'));
		}
		const page = await context.newPage();
		await page.goto(`${ORIGIN}/disclens${path}`, { waitUntil: 'networkidle' });
		await prepare?.(page);
		await page.evaluate(() => document.fonts.ready);
		const height = await page.evaluate(() => document.documentElement.scrollHeight);
		const file = resolve(OUT, `${name}-${size}.png`);
		await page.screenshot({
			path: file,
			fullPage: true,
			...(height > MAX_HEIGHT ? { clip: { x: 0, y: 0, width: viewport.width, height: MAX_HEIGHT } } : {})
		});
		console.log(`${file} (${height}px${height > MAX_HEIGHT ? `, clipped to ${MAX_HEIGHT}` : ''})`);
		await context.close();
	}
}

// Garimpo states: same queries as tests/e2e/dig.spec.ts. Each waits for the main result to finish loading.
const digSearch = (term) => async (page) => {
	await page.getByTestId('dig-input').fill(term);
	await page.getByTestId('main-price').waitFor();
};
const DIG = [
	{ name: 'dig-idle', prepare: (page) => page.getByTestId('dig-hint').waitFor() },
	{ name: 'dig-want', prepare: digSearch('kilo kane') },
	{ name: 'dig-have', prepare: digSearch('golden orchestra') },
	{ name: 'dig-have-other', prepare: digSearch('electric harbor') },
	{
		name: 'dig-none',
		prepare: async (page) => {
			await page.getByTestId('dig-input').fill('zzzz nothing');
			await page.getByTestId('dig-none').waitFor();
		}
	},
	{
		// No camera in headless Chromium: the overlay shows its typing fallback.
		name: 'dig-scanner',
		prepare: async (page) => {
			await page.getByTestId('dig-camera').click();
			await page.getByTestId('scanner-unavailable').waitFor();
		}
	},
	{ name: 'dig-long-price', prepare: digSearch('rare pressing'), sizes: ['mobile'] }
].map((shot) => ({ ...shot, path: '/dig', user: 1 }));

const SHOTS = [
	{ name: 'dashboard', path: '/dashboard', user: 1 },
	{ name: 'collection', path: '/collection', user: 1 },
	{ name: 'collection-list', path: '/collection', user: 1, listView: true },
	{ name: 'wantlist', path: '/wantlist', user: 1 },
	{ name: 'deals', path: '/deals', user: 1 },
	{ name: 'settings', path: '/settings', user: 1 },
	{ name: 'dashboard-empty', path: '/dashboard', user: 2 },
	{ name: 'landing', path: '/', user: 0 },
	...DIG
];

if (await portOpen()) throw new Error(`port ${PORT} is already in use; stop the other server first`);
mkdirSync(OUT, { recursive: true });
const server = spawn(SERVER_COMMAND, { shell: true, stdio: 'ignore' });
let browser;
try {
	await waitForPort(180_000);
	browser = await chromium.launch();
	for (const shot of SHOTS) await shoot(browser, shot);
} finally {
	await browser?.close();
	stopServer(server);
}
