import { expect, test, type Page } from '@playwright/test';

// Mock mode: the sync reads the fixture collection of "mockuser" (150 items over 2 pages of 100, a wantlist
// of 12). Playwright runs one spec file at a time (workers: 1), so the mock account is never deleted by the auth
// specs while a sync spec is using it; every test removes the account again when it is done.
test.describe.configure({ mode: 'serial' });

test.beforeEach(async ({ context }) => {
	await context.addCookies([{ name: 'dl_dev_user', value: '0', domain: 'localhost', path: '/' }]);
	// Other specs (offline, shell, worker) also log the mock account in and may leave a half-done sync behind. A sync
	// younger than 15 minutes resumes instead of starting over, so start every test from a deleted account: log in with
	// the sync calls blocked, delete the account, and drop the session.
	const page = await context.newPage();
	await page.route('**/api/sync/next', (route) => route.abort());
	await page.goto('/disclens');
	await page.getByRole('link', { name: 'Conectar com Discogs' }).click();
	await page.waitForURL(/\/disclens\/settings/);
	await page.request.delete('/disclens/api/account', { headers: { origin: 'http://localhost:4173' } });
	await page.close();
	await context.clearCookies();
	await context.addCookies([{ name: 'dl_dev_user', value: '0', domain: 'localhost', path: '/' }]);
});

test.afterEach(async ({ page }) => {
	await page.request.delete('/disclens/api/account', { headers: { origin: 'http://localhost:4173' } });
});

/** Slows every step (1.2 s) so the intermediate status lines can be observed. */
async function slowSteps(page: Page) {
	await page.route('**/api/sync/step', async (route) => {
		await new Promise((r) => setTimeout(r, 1200));
		await route.continue();
	});
}

/** Slows every browser call to the Discogs mock (400 ms), so each phase label stays on screen long enough to be recorded. */
async function slowMock(page: Page) {
	await page.route(
		(u) => u.pathname.includes('/__mock/discogs/') && !u.pathname.endsWith('/__mock/discogs/'),
		async (route) => {
			await new Promise((r) => setTimeout(r, 400));
			await route.continue();
		}
	);
}

/** The page asks the local mock of Discogs (/__mock/discogs) for this collection page; failure injection hooks that request. */
const isMockCollectionPage = (n: number) => (u: URL) =>
	u.pathname.includes('/__mock/discogs/') && u.pathname.endsWith('/collection/folders/0/releases') && u.searchParams.get('page') === String(n);

/** Remembers every distinct text the status line shows, so a short-lived line cannot be missed by polling. */
async function recordStatuses(page: Page) {
	await page.addInitScript(() => {
		const seen: string[] = [];
		(window as unknown as { __statuses: string[] }).__statuses = seen;
		new MutationObserver(() => {
			const t = document.querySelector('[data-testid="sync-status"]')?.textContent?.trim();
			if (t && seen.at(-1) !== t) seen.push(t);
		}).observe(document, { subtree: true, childList: true, characterData: true });
	});
}
const statuses = (page: Page) => page.evaluate(() => (window as unknown as { __statuses: string[] }).__statuses);

async function mockLogin(page: Page) {
	await page.goto('/disclens');
	await page.getByRole('link', { name: 'Conectar com Discogs' }).click();
}

async function expectDashboardSynced(page: Page) {
	await page.goto('/disclens/dashboard');
	await expect(page.getByRole('heading', { level: 1 })).toContainText('150');
	await expect(page.getByTestId('sidebar-rail')).not.toContainText('Ainda não sincronizado');
}

test('login auto-starts the sync, shows page progress and ends with the collection loaded', async ({ page }) => {
	await slowSteps(page);
	await slowMock(page);
	await recordStatuses(page);
	await mockLogin(page);
	const status = page.getByTestId('sync-status');
	await expect(page.getByTestId('sync-progress')).toBeVisible();
	await expect(page.getByTestId('sync-button')).toHaveText('Sincronizando…');
	await expect(page.getByTestId('sync-button')).toBeDisabled();
	await expect(status).toHaveText('Sincronização concluída', { timeout: 20_000 });
	const seen = await statuses(page);
	expect(seen[0]).toBe('Pastas');
	expect(seen.at(-1)).toBe('Sincronização concluída');
	expect(seen).toEqual(expect.arrayContaining(['Coleção: página 2 de 2', 'Wantlist', 'Valor da coleção']));
	await expect(page.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '100');
	await expect(page.getByTestId('sync-button')).toHaveText('Sincronizar dados');
	await expect(page.getByTestId('sync-button')).toBeEnabled();
	await expect(page).toHaveURL(/\/disclens\/settings$/); // ?sync=1 is gone from the address
	await expectDashboardSynced(page);
});

test('an aborted Discogs call on collection page 2 shows the rate-limit copy and "Tentar de novo" resumes at page 2', async ({ page }) => {
	// A Discogs 429 reaches the browser as a network error (no CORS headers), so an abort is the faithful stand-in.
	await page.route(isMockCollectionPage(2), (route) => route.abort());
	// The public probe (the API root) fails too: a Discogs 429 is a network error all the way. With the root answering, a failed call reads as a revoked token (401).
	await page.route('**/__mock/discogs/', (route) => route.abort());
	await mockLogin(page);
	await expect(page.getByTestId('sync-status')).toHaveText('O Discogs está limitando as chamadas. Tente de novo em um minuto.');
	const retry = page.getByTestId('sync-retry');
	await expect(retry).toBeVisible();
	await expect(page.getByTestId('sync-button')).toBeEnabled();
	await page.unroute(isMockCollectionPage(2));
	// The retry resumes at page 2: the server is asked for page 2 only, never page 1 again.
	const pages: string[] = [];
	await page.route(
		(u) => u.pathname.includes('/__mock/discogs/') && u.pathname.endsWith('/collection/folders/0/releases'),
		(route) => {
			pages.push(new URL(route.request().url()).searchParams.get('page') ?? '');
			return route.continue();
		}
	);
	await retry.click();
	await expect(page.getByTestId('sync-status')).toHaveText('Sincronização concluída', { timeout: 15_000 });
	await expect(retry).toBeHidden();
	expect(pages).toEqual(['2']);
	await expectDashboardSynced(page);
});

test('a second run from the button starts over and finishes again', async ({ page }) => {
	await mockLogin(page);
	await expect(page.getByTestId('sync-status')).toHaveText('Sincronização concluída', { timeout: 15_000 });
	// A second run from the button starts from scratch and finishes again.
	await page.getByTestId('sync-button').click();
	await expect(page.getByTestId('sync-status')).toHaveText('Sincronização concluída', { timeout: 15_000 });
});

test('the endpoint needs a same-origin Origin header and a stored token', async ({ page, context }) => {
	// Seed user "demo" (dev fallback): signed in, but without a Discogs token.
	await context.addCookies([{ name: 'dl_dev_user', value: '1', domain: 'localhost', path: '/' }]);
	for (const route of ['next', 'step']) {
		const path = `/disclens/api/sync/${route}`;
		expect((await page.request.post(path)).status()).toBe(403);
		const foreign = await page.request.post(path, { headers: { origin: 'https://evil.example' } });
		expect(foreign.status()).toBe(403);
		// next: no token, nothing to sign. step: a well-formed post nobody claimed is busy (no database lookup for the token).
		const noToken = await page.request.post(path, {
			headers: { origin: 'http://localhost:4173' },
			data: route === 'step' ? { phase: 'folders', page: 1, token: 't', responses: [{ status: 200, body: {} }, { status: 200, body: {} }] } : undefined
		});
		expect(noToken.status()).toBe(409);
		expect(await noToken.json()).toEqual({ error: route === 'next' ? 'no_token' : 'busy' });
	}
	await context.addCookies([{ name: 'dl_dev_user', value: '0', domain: 'localhost', path: '/' }]);
	for (const route of ['next', 'step']) {
		const anon = await page.request.post(`/disclens/api/sync/${route}`, { headers: { origin: 'http://localhost:4173' } });
		expect(anon.status()).toBe(401);
	}
});

test('a user without a token sees a hint instead of a progress bar', async ({ page, context }) => {
	await context.addCookies([{ name: 'dl_dev_user', value: '1', domain: 'localhost', path: '/' }]);
	await page.goto('/disclens/settings');
	await page.getByTestId('sync-button').click();
	await expect(page.getByTestId('sync-no-token')).toContainText('Conecte-se com o Discogs');
	await expect(page.getByTestId('sync-progress')).toBeHidden();
	await expect(page.getByTestId('sync-button')).toBeEnabled();
});

test('a 401 from Discogs during sync flags the account for reconnecting and keeps the session', async ({ page, context }) => {
	await mockLogin(page);
	await expect(page.getByTestId('sync-status')).toHaveText('Sincronização concluída', { timeout: 15_000 });
	const id = ((await (await page.request.get('/disclens/api/library')).json()) as { userId: number }).userId;
	// What the browser would post if Discogs answered 401: claim a step, then report the 401 for it.
	const origin = 'http://localhost:4173';
	const claim = (await (await page.request.post('/disclens/api/sync/next', { headers: { origin } })).json()) as { phase: string; page: number; token: string; urls: string[] };
	const res = await page.request.post('/disclens/api/sync/step', {
		headers: { origin },
		data: { phase: claim.phase, page: claim.page, token: claim.token, responses: claim.urls.map(() => ({ status: 401, body: null })) }
	});
	expect(res.status()).toBe(403);
	expect(await res.json()).toEqual({ error: 'reconnect_needed' });
	// The session stays, and the account is the same one.
	const after = await page.request.get('/disclens/api/library');
	expect(after.status()).toBe(200);
	expect(((await after.json()) as { userId: number }).userId).toBe(id);
	// Nothing more is handed out until the person reconnects.
	expect((await page.request.post('/disclens/api/sync/next', { headers: { origin } })).status()).toBe(403);
	await page.goto('/disclens/settings');
	await expect(page.getByTestId('reconnect-notice')).toBeVisible();
	await context.addCookies([{ name: 'dl_dev_user', value: String(id), domain: 'localhost', path: '/' }]);
	expect((await page.request.delete('/disclens/api/account', { headers: { origin: 'http://localhost:4173' } })).status()).toBe(204);
});

test('a first sync that finishes while the dashboard is open celebrates the new badge', async ({ page }) => {
	await slowSteps(page);
	await mockLogin(page);
	await expect(page.getByTestId('sync-button')).toHaveText('Sincronizando…');
	// Client-side navigation keeps the sync running; the dashboard mounts with no badge yet.
	await page.getByRole('navigation', { name: 'Principal' }).getByRole('link', { name: /Painel/ }).first().click();
	await expect(page).toHaveURL(/\/disclens\/dashboard/);
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await expect(page.getByRole('dialog')).toBeVisible({ timeout: 25_000 });
	await expect(page).toHaveURL(/\/disclens\/dashboard/);
});

test('after a login sync ends in this tab, the worker starts looking up countries at once', async ({ page, context }) => {
	// The quiet minute after a sync is only for a sync that failed or ran in another tab: a finished sync's calls are already
	// in this tab's shared budget, and the dashboard must not sit at "0 de N" for a minute after the first login.
	await context.addCookies([{ name: 'dl_work', value: '1', domain: 'localhost', path: '/' }]);
	const releaseCalls: number[] = [];
	page.on('request', (r) => {
		if (/\/__mock\/discogs\/releases\/\d+/.test(r.url())) releaseCalls.push(Date.now());
	});
	await mockLogin(page);
	await expect(page.getByTestId('sync-status')).toHaveText('Sincronização concluída', { timeout: 15_000 });
	const doneAt = Date.now();
	await expect.poll(() => releaseCalls.length, { timeout: 20_000 }).toBeGreaterThan(0);
	expect(releaseCalls[0] - doneAt).toBeLessThan(20_000);
});
