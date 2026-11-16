import { expect, test, type Page } from '@playwright/test';

// The browser worker (countries and prices). In mock mode the app's /api/work/next stays idle unless the test sets the
// dl_work=1 cookie, so the other specs keep reading seed data that nobody rewrites. Seed users 41 to 43 ("worker-a" to
// "worker-c", one per test (44, "worker-d", is the live map test with seven) because the worker rewrites its user's rows) each have two collection releases without a
// country and two wants without a price; the mock Discogs answers ids 600001-600004.
test.describe.configure({ mode: 'serial' });

const ORIGIN = 'http://localhost:4173';
const asWorker = (context: import('@playwright/test').BrowserContext, id: number) =>
	context.addCookies([
		{ name: 'dl_dev_user', value: String(id), domain: 'localhost', path: '/' },
		{ name: 'dl_work', value: '1', domain: 'localhost', path: '/' }
	]);
const releaseCalls = (page: Page) => {
	const urls: string[] = [];
	page.on('request', (r) => {
		if (/\/__mock\/discogs\/releases\/\d+/.test(r.url())) urls.push(r.url());
	});
	return urls;
};

test('the pressing map shows a progress line and fills live, without a reload', async ({ page, context }) => {
	// User 44 has seven collection releases without a country: the worker settles five in its first round and two in the
	// next. The second round is held back so the half-way state stays on screen long enough to look at.
	await asWorker(context, 44);
	let rounds = 0;
	await page.route(/\/api\/work\/next(\?|$)/, async (route) => {
		if (++rounds === 2) await new Promise((r) => setTimeout(r, 6000));
		await route.continue();
	});
	const dataLoads: string[] = [];
	page.on('request', (r) => {
		if (r.url().includes('__data.json')) dataLoads.push(r.url());
	});
	await page.goto('/disclens/dashboard');
	const progress = page.getByTestId('map-progress');
	// The map is there from the start (not a static "collecting" text), with the progress line above it.
	await expect(page.getByTestId('map-readout')).toBeVisible();
	await expect(progress).toBeVisible();
	await expect(progress).toContainText(/\d+ de 7/);
	const first = Number(/(\d+) de 7/.exec((await progress.textContent()) ?? '')?.[1]);
	// The dot pulses (motion allowed by default).
	expect(await progress.locator('.dl-dot').evaluate((e) => getComputedStyle(e).animationName)).not.toBe('none');
	// Half-way: part of the records have a country (the first round settles five tasks, not all of them owned copies), and the map already shows them, no reload involved.
	await expect(progress).toContainText(/[1-6] de 7/, { timeout: 20_000 });
	expect(Number(/(\d+) de 7/.exec((await progress.textContent()) ?? '')?.[1])).toBeGreaterThan(first);
	await expect(page.locator('ol').getByRole('button', { name: /Reino Unido|Estados Unidos|Brasil|Alemanha|Japão|França/ }).first()).toBeVisible();
	const loadsSoFar = dataLoads.length;
	await page.waitForTimeout(1500);
	expect(dataLoads.length).toBe(loadsSoFar);
	// The rest arrives and the line goes away.
	await expect(progress).toHaveCount(0, { timeout: 30_000 });
});

test('with reduced motion the loading indicator keeps updating but nothing animates or flashes', async ({ page, context }) => {
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await asWorker(context, 45);
	let rounds = 0;
	await page.route(/\/api\/work\/next(\?|$)/, async (route) => {
		if (++rounds === 1) await new Promise((r) => setTimeout(r, 2500));
		await route.continue();
	});
	let flashed = 0;
	await page.goto('/disclens/dashboard');
	const progress = page.getByTestId('map-progress');
	await expect(progress).toContainText('carregando países · 0 de 2');
	expect(await progress.locator('.dl-dot').evaluate((e) => getComputedStyle(e).animationName)).toBe('none');
	const watch = setInterval(() => void page.getByTestId('map-flash').count().then((n) => (flashed += n)).catch(() => {}), 100);
	await expect(progress).toHaveCount(0, { timeout: 30_000 });
	clearInterval(watch);
	expect(flashed).toBe(0);
});

test('the dashboard fills countries and the wantlist fills prices without a reload', async ({ page, context }) => {
	await asWorker(context, 41);
	await page.goto('/disclens/dashboard');
	// Countries arrive through the browser: the map's "most pressed" list gets a country (600001 is UK, 600002 US).
	await expect(page.locator('ol').getByRole('button', { name: /Reino Unido|Estados Unidos/ }).first()).toBeVisible({ timeout: 30_000 });
	// Wants had no price ("atualizando…"); the worker's enrichment stored one for each.
	await page.getByRole('link', { name: 'Wantlist' }).first().click();
	const rows = page.getByTestId('release-item');
	await expect(rows).toHaveCount(2);
	await expect(page.getByTestId('price-updating')).toHaveCount(0, { timeout: 30_000 });
	await expect(rows.first()).toContainText(/R\$\s?\d/);
	// The same round trip stored the track titles: the library song search finds each release the worker fetched.
	for (const id of [600001, 600002, 600003, 600004]) {
		await expect
			.poll(
				async () => {
					const res = await page.request.get(`/disclens/api/search/tracks?q=${encodeURIComponent(`track ${id} a`)}`);
					return ((await res.json()) as { results: Array<{ id: number }> }).results.map((r) => r.id);
				},
				{ timeout: 30_000 }
			)
			.toEqual([id]);
	}
});

test('the worker never touches Discogs while the tab is hidden, and resumes when it is shown', async ({ page, context }) => {
	await asWorker(context, 42);
	await page.addInitScript(() => {
		let state = 'hidden';
		Object.defineProperty(document, 'visibilityState', { get: () => state, configurable: true });
		Object.defineProperty(document, 'hidden', { get: () => state === 'hidden', configurable: true });
		(window as unknown as { __show: () => void }).__show = () => {
			state = 'visible';
			document.dispatchEvent(new Event('visibilitychange'));
		};
	});
	const calls = releaseCalls(page);
	await page.goto('/disclens/dashboard');
	await expect(page.getByRole('main')).toBeVisible();
	await page.waitForTimeout(3000);
	expect(calls).toHaveLength(0);
	await page.evaluate(() => (window as unknown as { __show: () => void }).__show());
	await expect.poll(() => calls.length, { timeout: 15_000 }).toBeGreaterThan(0);
});

test('a network failure to Discogs pauses the worker for 60 s', async ({ page, context }) => {
	await asWorker(context, 43);
	await page.clock.install();
	// Everything under the mock Discogs fails: the call, and the public probe that follows it (network or 429, not a bad token).
	await page.route('**/__mock/discogs/**', (route) => route.abort());
	const calls = releaseCalls(page);
	await page.goto('/disclens/dashboard');
	await expect(page.getByRole('main')).toBeVisible();
	await expect.poll(() => calls.length, { timeout: 15_000 }).toBeGreaterThan(0);
	const first = calls.length;
	await page.clock.runFor(55_000);
	await page.waitForTimeout(500);
	expect(calls.length).toBe(first);
	await page.clock.runFor(10_000);
	await expect.poll(() => calls.length, { timeout: 10_000 }).toBeGreaterThan(first);
});

test.describe('a revoked token', () => {
	test.beforeEach(async ({ context }) => {
		await context.addCookies([
			{ name: 'dl_dev_user', value: '0', domain: 'localhost', path: '/' },
			{ name: 'dl_work', value: '1', domain: 'localhost', path: '/' }
		]);
	});
	test.afterEach(async ({ page }) => {
		await page.request.delete('/disclens/api/account', { headers: { origin: ORIGIN } });
	});

	test('a release call that fails while the public root answers does not flag the account when the identity check passes: the worker pauses and does not retry that release', async ({ page }) => {
		// Discogs answers 401 or 429 without CORS headers, so the browser sees a failed call and the root probe still answers.
		// The worker cannot tell them apart from one call: it pauses and skips the failed release for ten minutes. A single
		// broken release never flags; repeated failures lead to an identity check, which here succeeds, so nothing is flagged.
		await page.clock.install();
		const calls = releaseCalls(page);
		await page.route('**/__mock/discogs/releases/**', (route) => route.abort());
		await page.goto('/disclens');
		await page.getByRole('link', { name: 'Conectar com Discogs' }).click();
		// The sync after the login ends first and the worker keeps quiet for a minute after it: move the fake clock on until it calls.
		for (let i = 0; i < 10 && calls.length === 0; i++) {
			await page.clock.runFor(30_000);
			await page.waitForTimeout(500);
		}
		expect(calls.length).toBeGreaterThan(0);
		for (let i = 0; i < 6; i++) {
			await page.clock.runFor(61_000);
			await page.waitForTimeout(500);
		}
		await expect(page).not.toHaveURL(/auth=expired/);
		await expect(page.getByTestId('reconnect-line').or(page.getByTestId('reconnect-notice'))).toHaveCount(0);
		const ids = calls.map((u) => new URL(u).pathname.split("/").pop());
		expect(new Set(ids).size).toBe(ids.length);
	});

	test('repeated confirmed failures lead to an identity check, and identity failing twice 60 s apart flags the account', async ({ page }) => {
		await page.clock.install();
		const calls = releaseCalls(page);
		await page.route('**/__mock/discogs/releases/**', (route) => route.abort());
		await page.goto('/disclens');
		await page.getByRole('link', { name: 'Conectar com Discogs' }).click();
		const flagged = page.getByTestId('reconnect-line').or(page.getByTestId('reconnect-notice'));
		for (let i = 0; i < 10 && calls.length === 0; i++) {
			await page.clock.runFor(30_000);
			await page.waitForTimeout(500);
		}
		// The login itself used the identity endpoint; only now does it start to fail.
		await page.route('**/__mock/discogs/oauth/identity**', (route) => route.abort());
		for (let i = 0; i < 25 && !(await flagged.count()); i++) {
			await page.clock.runFor(30_000);
			await page.waitForTimeout(400);
		}
		expect(calls.length).toBeGreaterThan(0);
		await expect(flagged.first()).toBeVisible();
	});
});
