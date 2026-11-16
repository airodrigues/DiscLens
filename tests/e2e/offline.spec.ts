import { expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';

// Lets page.route() also see (and delay) the requests the service worker itself makes. Read when the browser starts.
process.env.PW_EXPERIMENTAL_SERVICE_WORKER_NETWORK_EVENTS = '1';

// The preview server is a production build, so the service worker is real here. This spec is the only one that
// lets it run (playwright.config.ts blocks it elsewhere). Everything happens in contexts created by this file and
// closed in afterAll, which discards the worker, its caches and IndexedDB.
test.use({ viewport: { width: 390, height: 844 }, serviceWorkers: 'allow' });
test.describe.configure({ mode: 'serial' });

const LIBRARY_ENTRIES = 72; // seed user 1: 60 in the collection + 12 on the wantlist

async function newContext(browser: Browser, baseURL: string | undefined): Promise<BrowserContext> {
	return browser.newContext({
		baseURL,
		locale: 'pt-BR',
		viewport: { width: 390, height: 844 },
		serviceWorkers: 'allow'
	});
}

/** Reads the local library without creating the database when it does not exist. */
const readLibrary = (page: Page) =>
	page.evaluate(async () => {
		const dbs = await indexedDB.databases();
		if (!dbs.some((d) => d.name === 'disclens')) return { exists: false, count: 0, meta: null as unknown };
		const db: IDBDatabase = await new Promise((resolve, reject) => {
			const req = indexedDB.open('disclens');
			req.onsuccess = () => resolve(req.result);
			req.onerror = () => reject(req.error);
		});
		try {
			const ask = <T>(store: string, run: (s: IDBObjectStore) => IDBRequest<T>) =>
				new Promise<T>((resolve, reject) => {
					const req = run(db.transaction(store, 'readonly').objectStore(store));
					req.onsuccess = () => resolve(req.result);
					req.onerror = () => reject(req.error);
				});
			return {
				exists: true,
				count: await ask('library', (s) => s.count()),
				meta: ((await ask('meta', (s) => s.get('current'))) ?? null) as unknown
			};
		} finally {
			db.close();
		}
	});

/** URLs stored in the page caches of the worker. */
const cachedUrls = (page: Page) =>
	page.evaluate(async () => {
		const urls: string[] = [];
		for (const name of await caches.keys()) {
			if (!name.startsWith('disclens-pages-')) continue;
			for (const req of await (await caches.open(name)).keys()) urls.push(new URL(req.url).pathname);
		}
		return urls;
	});

/** URLs stored in any cache (pages and precached shell). */
const allCachedPaths = (page: Page) =>
	page.evaluate(async () => {
		const urls: string[] = [];
		for (const name of await caches.keys()) {
			for (const req of await (await caches.open(name)).keys()) urls.push(new URL(req.url).pathname);
		}
		return urls;
	});

const workerReady = (page: Page) =>
	page.evaluate(async () => {
		const registration = await navigator.serviceWorker.ready;
		return { scope: registration.scope, active: registration.active?.state ?? null };
	});

async function search(page: Page, term: string) {
	await page.getByTestId('dig-input').fill(term);
}

test.describe('installable app and offline Garimpo (seed user 1)', () => {
	let context: BrowserContext;
	let page: Page;

	test.beforeAll(async ({ browser, baseURL }) => {
		context = await newContext(browser, baseURL);
		page = await context.newPage();
	});

	test.afterAll(async () => {
		await context.setOffline(false);
		await page.evaluate(async () => {
			for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister();
			for (const name of await caches.keys()) await caches.delete(name);
		});
		await context.close();
	});

	test('manifest and icons are served under /disclens/', async () => {
		await page.goto('/disclens/dig');
		await expect(page.getByTestId('dig-input')).toBeVisible();
		const manifestHref = await page.locator('link[rel="manifest"]').getAttribute('href');
		expect(new URL(manifestHref!, page.url()).pathname).toBe('/disclens/manifest.webmanifest');
		await expect(page.locator('meta[name="theme-color"]')).toHaveAttribute('content', '#1C1B19');
		await expect(page.locator('meta[name="apple-mobile-web-app-status-bar-style"]')).toHaveAttribute(
			'content',
			'black-translucent'
		);

		const res = await page.request.get(manifestHref!);
		expect(res.status()).toBe(200);
		const manifest = await res.json();
		expect(manifest).toMatchObject({
			name: 'DiscLens',
			start_url: '/disclens/dashboard',
			scope: '/disclens/',
			id: '/disclens/',
			display: 'standalone',
			background_color: '#1C1B19',
			theme_color: '#1C1B19',
			lang: 'pt-BR'
		});
		const purposes = manifest.icons.map((i: { sizes: string; purpose: string }) => `${i.sizes}:${i.purpose}`);
		expect(purposes).toEqual(expect.arrayContaining(['192x192:any', '512x512:any', '512x512:maskable']));

		const iconUrls: string[] = manifest.icons.map((i: { src: string }) => i.src);
		for (const rel of ['apple-touch-icon', 'icon']) {
			iconUrls.push((await page.locator(`link[rel="${rel}"]`).getAttribute('href'))!);
		}
		expect(iconUrls.length).toBe(5);
		for (const raw of iconUrls) {
			const url = new URL(raw, page.url()).pathname; // the browser may hand back the resolved URL
			expect(url.startsWith('/disclens/'), url).toBe(true);
			const icon = await page.request.get(url);
			expect(icon.status(), url).toBe(200);
			expect(icon.headers()['content-type'], url).toMatch(/^image\//);
		}
	});

	test('the service worker registers with scope /disclens/ and the library copy is saved', async () => {
		const ready = await workerReady(page);
		expect(new URL(ready.scope).pathname).toBe('/disclens/');
		await expect.poll(async () => (await workerReady(page)).active).toBe('activated');
		// The unrelated site at the domain root is out of reach: no registration covers '/' or any sibling path.
		const outside = await page.evaluate(async () => ({
			root: (await navigator.serviceWorker.getRegistration('/'))?.scope ?? null,
			sibling: (await navigator.serviceWorker.getRegistration('/other-site/page'))?.scope ?? null,
			all: (await navigator.serviceWorker.getRegistrations()).map((r) => new URL(r.scope).pathname)
		}));
		expect(outside).toEqual({ root: null, sibling: null, all: ['/disclens/'] });
		await expect.poll(async () => (await readLibrary(page)).count, { timeout: 15_000 }).toBe(LIBRARY_ENTRIES);
		expect(((await readLibrary(page)).meta as { userId: number }).userId).toBe(1);
		// The Garimpo screen is stored for offline use, and nothing from /api or /auth ever is.
		await expect.poll(() => cachedUrls(page), { timeout: 15_000 }).toContain('/disclens/dig');
		const all = await allCachedPaths(page);
		expect(all.some((p) => p.includes('/api/') || p.includes('/auth/'))).toBe(false);
		expect(all).toContain('/disclens/manifest.webmanifest');
	});

	test('offline: collection and wantlist answers come from the local copy, without price', async () => {
		await page.goto('/disclens/dig');
		await expect(page.getByTestId('dig-input')).toBeVisible();
		await page.reload(); // controlled by the worker from here on
		await expect(page.getByTestId('dig-input')).toBeVisible();
		await context.setOffline(true);

		await search(page, 'golden orchestra');
		await expect(page.getByTestId('main-banner')).toContainText('Já tenho');
		await expect(page.getByTestId('offline-notice')).toContainText(
			'Sem conexão. Mostrando só o que está na sua coleção e wantlist.'
		);
		await expect(page.getByTestId('main-result')).toContainText('Golden Orchestra');
		await expect(page.getByTestId('offline-price')).toHaveText('Preço disponível só com internet.');
		await expect(page.getByTestId('main-price')).toHaveCount(0);
		// Offline attribution: the main result and every other row link to the release on Discogs.
		await expect(page.getByTestId('main-result').locator('a[href*="/release/"]')).toHaveCount(1);
		const offlineRows = page.getByTestId('result-item');
		for (let i = 0; i < (await offlineRows.count()); i++) {
			await expect(offlineRows.nth(i).locator(':scope > a[href*="/release/"]')).toHaveCount(1);
		}
		await expect(page.locator('main button a')).toHaveCount(0);

		await search(page, 'distant horizon (want)');
		await expect(page.getByTestId('main-banner')).toContainText('Está na sua wantlist');
		await expect(page.getByTestId('main-result')).toContainText('Distant Horizon (Want)');
		await expect(page.getByTestId('main-price')).toHaveCount(0);

		// Case-insensitive, every term required.
		await search(page, 'DISTANT   horizon (WANT)');
		await expect(page.getByTestId('main-result')).toContainText('Distant Horizon (Want)');

		await search(page, 'zzzz nothing');
		await expect(page.getByTestId('offline-none')).toContainText(
			'Nada na sua coleção ou wantlist com esse termo. Sem conexão para buscar no Discogs.'
		);
		await expect(page.getByTestId('offline-notice')).toBeVisible();
		await expect(page.getByTestId('main-result')).toHaveCount(0);
	});

	test('offline: a barcode needs a connection', async () => {
		await search(page, '7891234567895');
		await expect(page.getByTestId('offline-notice')).toBeVisible();
		await expect(page.getByTestId('offline-barcode')).toContainText('código de barras precisa de conexão');
		await expect(page.getByTestId('main-result')).toHaveCount(0);
	});

	test('offline: /api/library is never served from a cache; the page itself reloads from the worker', async () => {
		const outcome = await page.evaluate(() =>
			fetch('/disclens/api/library').then(
				() => 'answered',
				() => 'network error'
			)
		);
		expect(outcome).toBe('network error');

		await page.reload();
		await expect(page.getByTestId('dig-input')).toBeVisible();
		await expect(page.getByRole('heading', { level: 1, name: 'Garimpo' })).toBeVisible();
		await search(page, 'golden orchestra');
		await expect(page.getByTestId('main-banner')).toContainText('Já tenho');
	});

	test('back online, "Tentar de novo" resumes the online search with the price', async () => {
		await search(page, 'golden orchestra');
		await expect(page.getByTestId('offline-notice')).toBeVisible();
		await context.setOffline(false);
		await page.getByTestId('offline-notice').getByRole('button', { name: 'Tentar de novo' }).click();
		await expect(page.getByTestId('main-price')).toHaveText('R$ 210,00');
		await expect(page.getByTestId('offline-notice')).toHaveCount(0);
		await expect(page.getByTestId('main-banner')).toContainText('Já tenho');
	});

	test('English paths get the English offline texts', async () => {
		await page.goto('/disclens/en/dig');
		await expect(page.getByTestId('dig-input')).toBeVisible();
		await context.setOffline(true);
		await search(page, 'golden orchestra');
		await expect(page.getByTestId('offline-notice')).toContainText(
			"Offline. Showing only what's in your collection and wantlist."
		);
		await expect(page.getByTestId('offline-price')).toHaveText('Price available online only.');
		await context.setOffline(false);
	});
});

test('logout wipes the local library and the cached pages (mock user, not seed user 1)', async ({
	browser,
	baseURL
}) => {
	const context = await newContext(browser, baseURL);
	try {
		await context.addCookies([{ name: 'dl_dev_user', value: '0', domain: 'localhost', path: '/' }]);
		const page = await context.newPage();
		await page.goto('/disclens');
		await page.getByRole('link', { name: 'Conectar com Discogs' }).click();
		await expect(page).toHaveURL(/\/disclens\/settings(\?sync=1)?$/);
		await workerReady(page);
		await expect
			.poll(async () => ((await readLibrary(page)).meta as { userId: number } | null)?.userId, { timeout: 15_000 })
			.toBeGreaterThan(3);
		await page.goto('/disclens/dig');
		await expect(page.getByTestId('dig-input')).toBeVisible();
		await expect.poll(() => cachedUrls(page), { timeout: 15_000 }).toContain('/disclens/dig');

		await page.goto('/disclens/settings');
		await expect(page.getByTestId('settings-session')).toBeVisible();
		await expect(page.locator('html')).toHaveAttribute('data-hydrated', '');
		await page.getByTestId('settings-session').getByRole('button', { name: 'Sair' }).click();
		await page.getByTestId('settings-session').getByRole('button', { name: 'Confirmar saída' }).click();
		await expect(page).toHaveURL(/\/disclens\/?$/);

		expect(await readLibrary(page)).toMatchObject({ count: 0, meta: null });
		expect(await cachedUrls(page)).toEqual([]);
		const all = await allCachedPaths(page);
		expect(all.filter((p) => /\/(dashboard|collection|wantlist|deals|dig|settings)\/?$/.test(p))).toEqual([]);
	} finally {
		await context.close();
	}
});

// --- fix round 1: privacy and data minimisation -----------------------------------------------------------

/** A seed-user-1 context whose worker is active, whose library copy is saved and whose Garimpo page is cached. */
async function primed(browser: Browser, baseURL: string | undefined) {
	const context = await newContext(browser, baseURL);
	const page = await context.newPage();
	await page.goto('/disclens/dig');
	await expect(page.getByTestId('dig-input')).toBeVisible();
	await expect.poll(async () => (await workerReady(page)).active).toBe('activated');
	await expect.poll(async () => (await readLibrary(page)).count, { timeout: 15_000 }).toBe(LIBRARY_ENTRIES);
	await expect.poll(() => cachedUrls(page), { timeout: 15_000 }).toContain('/disclens/dig');
	return { context, page };
}

const expectWiped = async (page: Page) => {
	await expect.poll(async () => (await readLibrary(page)).count).toBe(0);
	expect((await readLibrary(page)).meta).toBeNull();
	await expect.poll(() => cachedUrls(page)).toEqual([]);
};

test.describe('privacy and data minimisation', () => {
	test.describe.configure({ mode: 'default' });
	test('a dead session (cookie gone) is bounced to the landing page, which wipes everything', async ({
		browser,
		baseURL
	}) => {
		const { context, page } = await primed(browser, baseURL);
		try {
			await context.addCookies([{ name: 'dl_dev_user', value: '0', domain: 'localhost', path: '/' }]);
			await page.goto('/disclens/dig');
			await expect(page).toHaveURL(/\/disclens\/?$/);
			await expectWiped(page);
			// The logged-out bounce itself was not stored either.
			expect(await allCachedPaths(page)).not.toContain('/disclens/dig');
		} finally {
			await context.close();
		}
	});

	test('a logout posted without the app JS (raw POST) is still wiped when the landing page mounts', async ({
		browser,
		baseURL
	}) => {
		const context = await newContext(browser, baseURL);
		try {
			await context.addCookies([{ name: 'dl_dev_user', value: '0', domain: 'localhost', path: '/' }]);
			const page = await context.newPage();
			await page.goto('/disclens');
			await page.getByRole('link', { name: 'Conectar com Discogs' }).click();
			await expect(page).toHaveURL(/\/disclens\/settings(\?sync=1)?$/);
			await workerReady(page);
			await expect
				.poll(async () => ((await readLibrary(page)).meta as { userId: number } | null)?.userId, { timeout: 15_000 })
				.toBeGreaterThan(3);
			await page.goto('/disclens/dig');
			await expect.poll(() => cachedUrls(page), { timeout: 15_000 }).toContain('/disclens/dig');
			const out = await page.request.post('/disclens/auth/logout', { headers: { origin: baseURL! } });
			expect(out.ok()).toBe(true);
			await page.goto('/disclens');
			await expect(page.getByRole('link', { name: 'Conectar com Discogs' })).toBeVisible();
			await expectWiped(page);
		} finally {
			await context.close();
		}
	});

	test('a copy labelled with another account is never shown offline', async ({ browser, baseURL }) => {
		const { context, page } = await primed(browser, baseURL);
		try {
			await page.evaluate(
				() =>
					new Promise<void>((resolve, reject) => {
						const open = indexedDB.open('disclens');
						open.onsuccess = () => {
							const db = open.result;
							const tx = db.transaction(['library', 'meta'], 'readwrite');
							tx.objectStore('meta').put({ userId: 999, savedAt: Date.now() }, 'current');
							tx.oncomplete = () => (db.close(), resolve());
							tx.onerror = () => reject(tx.error);
						};
					})
			);
			await context.setOffline(true);
			await page.reload();
			await search(page, 'golden orchestra');
			await expect(page.getByTestId('offline-empty')).toBeVisible();
			await expect(page.getByTestId('main-result')).toHaveCount(0);
		} finally {
			await context.setOffline(false);
			await context.close();
		}
	});

	test('only the Garimpo page is ever stored; other screens never are', async ({ browser, baseURL }) => {
		const { context, page } = await primed(browser, baseURL);
		try {
			for (const path of ['dashboard', 'collection', 'wantlist', 'deals', 'settings', 'en/dig', 'en/dashboard']) {
				await page.goto(`/disclens/${path}`);
				await expect(page.locator('html')).toHaveAttribute('data-hydrated', '');
			}
			await page.waitForTimeout(500); // any stray background store would have landed by now
			const urls = await cachedUrls(page);
			expect(urls.length).toBeGreaterThan(0);
			for (const url of urls) expect(['/disclens/dig', '/disclens/en/dig']).toContain(url);
		} finally {
			await context.close();
		}
	});

	test('offline: an app screen lands on the cached Garimpo URL; the landing page never shows it', async ({
		browser,
		baseURL
	}) => {
		const { context, page } = await primed(browser, baseURL);
		try {
			await context.setOffline(true);
			await page.goto('/disclens/dashboard');
			await expect(page).toHaveURL(/\/disclens\/dig$/);
			await expect(page.getByTestId('dig-input')).toBeVisible();

			await expect(page.goto('/disclens')).rejects.toThrow();
			await expect(page.goto('/disclens/auth/login')).rejects.toThrow();
			await expect(page.goto('/disclens/en')).rejects.toThrow();
			await expect(page.getByTestId('dig-input')).toHaveCount(0);
		} finally {
			await context.setOffline(false);
			await context.close();
		}
	});

	test('a server 5xx on search is an error, not "offline"', async ({ browser, baseURL }) => {
		const { context, page } = await primed(browser, baseURL);
		try {
			await page.route('**/disclens/api/search/match', (route) =>
				route.fulfill({ status: 503, contentType: 'application/json', body: '{"error":"discogs_unavailable"}' })
			);
			await search(page, 'golden orchestra');
			await expect(page.getByTestId('dig-error')).toBeVisible();
			await expect(page.getByTestId('offline-notice')).toHaveCount(0);
		} finally {
			await context.close();
		}
	});
});

// --- final pass: no timeout race, 30-day expiry, wipe races, false triggers ---------------------------------

const DAY_MS = 24 * 60 * 60 * 1000;
const PAGE_KEY = '/disclens/dig';
const STORED_AT = 'x-disclens-stored-at';

/** Replaces the cached Garimpo page by a marked copy stored `ageMs` ago. */
const plantCachedPage = (page: Page, ageMs: number) =>
	page.evaluate(
		async ({ ageMs, key, header }) => {
			const name = (await caches.keys()).find((n) => n.startsWith('disclens-pages-'))!;
			const cache = await caches.open(name);
			await cache.put(
				location.origin + key,
				new Response('<!doctype html><html><body><h1 data-testid="cached-marker">CACHED COPY</h1></body></html>', {
					headers: { 'content-type': 'text/html', [header]: String(Date.now() - ageMs) }
				})
			);
		},
		{ ageMs, key: PAGE_KEY, header: STORED_AT }
	);

/** Writes (or, with `undefined`, deletes) the `current` meta record of the local library. */
const setMeta = (page: Page, value: unknown) =>
	page.evaluate(
		(value) =>
			new Promise<void>((resolve, reject) => {
				const open = indexedDB.open('disclens');
				open.onsuccess = () => {
					const db = open.result;
					const tx = db.transaction(['meta'], 'readwrite');
					if (value === undefined) tx.objectStore('meta').delete('current');
					else tx.objectStore('meta').put(value, 'current');
					tx.oncomplete = () => (db.close(), resolve());
					tx.onerror = () => reject(tx.error);
				};
			}),
		value
	);

/** A gate a route handler can wait on, and a flag that says the handler has been reached. */
function gate() {
	let open!: () => void;
	let reached!: () => void;
	return {
		wait: new Promise<void>((r) => (open = r)),
		open: () => open(),
		reached: new Promise<void>((r) => (reached = r)),
		markReached: () => reached()
	};
}

const postToWorker = (page: Page, message: unknown) =>
	page.evaluate(async (message) => (await navigator.serviceWorker.ready).active!.postMessage(message), message);

test.describe('no timeout race, expiry and wipe races', () => {
	test.describe.configure({ mode: 'default' });

	test('online, a slow server still gets the network page, never the cached copy', async ({ browser, baseURL }) => {
		const { context, page } = await primed(browser, baseURL);
		try {
			await plantCachedPage(page, 0);
			await context.route('**/disclens/dig', async (route) => {
				await new Promise((r) => setTimeout(r, 5000));
				await route.continue();
			});
			const started = Date.now();
			await page.goto('/disclens/dig');
			expect(Date.now() - started).toBeGreaterThanOrEqual(4500); // the delay really applied to the worker's request
			await expect(page.getByTestId('dig-input')).toBeVisible();
			await expect(page.getByTestId('cached-marker')).toHaveCount(0);
		} finally {
			await context.close();
		}
	});

	test('offline, a 29-day-old cached page is served; one stored 31 days ago is refused and deleted', async ({
		browser,
		baseURL
	}) => {
		const { context, page } = await primed(browser, baseURL);
		try {
			await plantCachedPage(page, 29 * DAY_MS);
			await context.setOffline(true);
			await page.goto('/disclens/dig');
			await expect(page.getByTestId('cached-marker')).toBeVisible();

			await plantCachedPage(page, 31 * DAY_MS);
			await expect(page.goto('/disclens/dig')).rejects.toThrow();
			await context.setOffline(false);
			await page.goto('/disclens/settings');
			await expect.poll(() => cachedUrls(page)).not.toContain(PAGE_KEY);
		} finally {
			await context.close();
		}
	});

	test('a local library saved 31 days ago is "not available yet" offline; 29 days is still used', async ({
		browser,
		baseURL
	}) => {
		const { context, page } = await primed(browser, baseURL);
		try {
			await setMeta(page, { userId: 1, savedAt: Date.now() - 29 * DAY_MS });
			await context.setOffline(true);
			await page.reload();
			await search(page, 'golden orchestra');
			await expect(page.getByTestId('main-banner')).toContainText('Já tenho');

			await setMeta(page, { userId: 1, savedAt: Date.now() - 31 * DAY_MS });
			await page.reload();
			await search(page, 'golden orchestra');
			await expect(page.getByTestId('offline-empty')).toBeVisible();
			await expect(page.getByTestId('main-result')).toHaveCount(0);
			expect((await readLibrary(page)).meta).toBeNull(); // deleted, not just hidden
		} finally {
			await context.setOffline(false);
			await context.close();
		}
	});

	test('a library download that started before a wipe does not bring the copy back', async ({ browser, baseURL }) => {
		const { context, page } = await primed(browser, baseURL);
		try {
			await setMeta(page, undefined); // stale: the next page load downloads again
			const hold = gate();
			await page.route('**/disclens/api/library', async (route) => {
				hold.markReached();
				await hold.wait;
				await route.fulfill({
					contentType: 'application/json',
					body: JSON.stringify({
						userId: 1,
						entries: [
							{ releaseId: 1, masterId: null, title: 'Late', artist: 'Ghost', year: null, thumb: null, status: 'have' }
						]
					})
				});
			});
			await page.reload();
			await hold.reached; // the download is in flight

			// Another tab ends the session: the landing page wipes the device.
			await context.addCookies([{ name: 'dl_dev_user', value: '0', domain: 'localhost', path: '/' }]);
			const other = await context.newPage();
			await other.goto('/disclens');
			await expect(other.getByRole('link', { name: 'Conectar com Discogs' })).toBeVisible();
			await expectWiped(other);

			hold.open();
			await page.waitForTimeout(1000); // the late answer has been handled by now
			expect(await readLibrary(other)).toMatchObject({ count: 0, meta: null });
		} finally {
			await context.close();
		}
	});

	test('a page store that started before a wipe does not recreate the cache', async ({ browser, baseURL }) => {
		const { context, page } = await primed(browser, baseURL);
		try {
			await postToWorker(page, { type: 'clear-pages' });
			await expect.poll(() => cachedUrls(page)).toEqual([]);
			const hold = gate();
			await context.route('**/disclens/dig', async (route) => {
				hold.markReached();
				await hold.wait;
				await route.continue();
			});
			// The worker starts storing the Garimpo page (its own request is held) ...
			await postToWorker(page, { type: 'cache-pages', urls: ['/disclens/dig'] });
			await hold.reached;
			// ... a wipe lands while the request is in flight ...
			await postToWorker(page, { type: 'clear-pages' });
			await page.waitForTimeout(300);
			hold.open();
			// ... and the late answer must not put anything back.
			await page.waitForTimeout(1500);
			expect(await cachedUrls(page)).toEqual([]);
		} finally {
			await context.close();
		}
	});

	test('a trailing-slash redirect between app screens is not "session gone"', async ({ browser, baseURL }) => {
		const { context, page } = await primed(browser, baseURL);
		try {
			// A second stored page (English) that a false wipe would remove, and that the redirect itself never re-creates.
			await page.goto('/disclens/en/dig');
			await expect.poll(() => cachedUrls(page)).toContain('/disclens/en/dig');
			await page.goto('/disclens/dig/');
			await expect(page).toHaveURL(/\/disclens\/dig$/);
			await expect(page.getByTestId('dig-input')).toBeVisible();
			await page.waitForTimeout(1000); // the worker's check of the redirect has finished by now
			expect(await cachedUrls(page)).toEqual(expect.arrayContaining([PAGE_KEY, '/disclens/en/dig']));
			expect((await readLibrary(page)).count).toBe(LIBRARY_ENTRIES);
		} finally {
			await context.close();
		}
	});

	test('the worker alone wipes the page cache when an app screen bounces to the landing page', async ({
		browser,
		baseURL
	}) => {
		const { context, page } = await primed(browser, baseURL);
		try {
			// The landing document is replaced by an empty one, so none of the app's own wipe code can run.
			await page.route(
				(url) => url.pathname === '/disclens',
				(route) =>
					route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>blank</title><p>landing stub</p>' })
			);
			await context.addCookies([{ name: 'dl_dev_user', value: '0', domain: 'localhost', path: '/' }]);
			await page.goto('/disclens/dig');
			await expect(page).toHaveURL(/\/disclens\/?$/);
			await expect(page.getByText('landing stub')).toBeVisible();
			await expect.poll(() => cachedUrls(page)).toEqual([]);
			expect((await readLibrary(page)).count).toBe(LIBRARY_ENTRIES); // the page-side wipe never ran
		} finally {
			await context.close();
		}
	});
});
