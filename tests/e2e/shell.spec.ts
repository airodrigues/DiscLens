import { expect, test } from '@playwright/test';

// The Playwright webServer runs with DEV_USER_ID=1 (user "demo").
test('desktop shows sidebar, hides bottom bar', async ({ page }) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.goto('/disclens/dashboard');
	await expect(
		page.getByRole('navigation', { name: 'Principal' }).getByRole('link', { name: /Painel/ })
	).toBeVisible();
	await expect(page.getByTestId('bottom-bar')).toBeHidden();
});

test('mobile shows bottom bar with 4 targets >= 44px and no horizontal scroll', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto('/disclens/dashboard');
	const links = page.getByTestId('bottom-bar').getByRole('link');
	await expect(links).toHaveCount(4);
	for (const l of await links.all()) expect((await l.boundingBox())!.height).toBeGreaterThanOrEqual(44);
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
		true
	);
});

test('english under /en', async ({ page }) => {
	await page.goto('/disclens/en/dashboard');
	await expect(page.getByRole('link', { name: /Collection/ }).first()).toBeVisible();
	await expect(page.locator('html')).toHaveAttribute('lang', 'en');
});

test('logged-out home offers Discogs login', async ({ page, context }) => {
	await context.addCookies([{ name: 'dl_dev_user', value: '0', url: 'http://localhost:4173' }]);
	await page.goto('/disclens');
	await expect(page.getByRole('link', { name: /Conectar com Discogs/ })).toHaveAttribute(
		'href',
		/\/disclens\/auth\/login$/
	);
	await expect(page.locator('html')).toHaveAttribute('lang', 'pt-BR');
});

test('logged-out screens redirect to the landing page', async ({ page, context }) => {
	await context.addCookies([{ name: 'dl_dev_user', value: '0', url: 'http://localhost:4173' }]);
	await page.goto('/disclens/collection');
	await expect(page).toHaveURL(/\/disclens\/?$/);
});

test('logged-in home redirects to the dashboard', async ({ page }) => {
	await page.goto('/disclens');
	await expect(page).toHaveURL(/\/disclens\/dashboard$/);
});

test('first visit with English Accept-Language lands on /en', async ({ browser }) => {
	const ctx = await browser.newContext({
		locale: 'en-US',
		extraHTTPHeaders: { 'Accept-Language': 'en-US,en;q=0.9' }
	});
	await ctx.addCookies([{ name: 'dl_dev_user', value: '0', url: 'http://localhost:4173' }]);
	const page = await ctx.newPage();
	await page.goto('/disclens');
	await expect(page).toHaveURL(/\/disclens\/en$/);
	await expect(page.getByRole('link', { name: /Connect with Discogs/ })).toBeVisible();
	await ctx.close();
});

test('primary link keeps a readable label on hover', async ({ page, context }) => {
	await context.addCookies([{ name: 'dl_dev_user', value: '0', url: 'http://localhost:4173' }]);
	// Reduced motion makes colour transitions instant; otherwise the first poll reads the
	// pre-transition colour and the test cannot fail.
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await page.goto('/disclens');
	const link = page.getByRole('link', { name: /Conectar com Discogs/ });
	await link.hover();
	// Wait until the hover styles are actually applied (hover:brightness-110) before reading colours.
	await expect(link).toHaveCSS('filter', 'brightness(1.1)');
	await expect(link).toHaveCSS('color', 'rgb(28, 27, 25)');
	await expect(link).toHaveCSS('background-color', 'rgb(255, 200, 61)');
});

test('desktop sidebar stays fixed to the viewport on long pages', async ({ page }) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.goto('/disclens/collection');
	const nav = page.getByRole('navigation', { name: 'Principal' });
	await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
	expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(100);
	await expect(nav.getByRole('link', { name: 'Sincronizar dados' })).toBeInViewport();
	const box = (await nav.boundingBox())!;
	expect(box.height).toBe(900);
	expect(box.y).toBe(0);
	// The rail carrying the right border spans the whole page, not just the first viewport.
	const rail = (await page.getByTestId('sidebar-rail').boundingBox())!;
	expect(rail.height).toBeGreaterThanOrEqual(
		await page.evaluate(() => document.documentElement.scrollHeight)
	);
});

for (const [path, last] of [
	['/disclens/wantlist', '[data-testid="release-item"]'],
	['/disclens/settings', '[data-testid="settings-footer"]']
] as const) {
	test(`mobile: end of ${path} clears the bottom bar`, async ({ page }) => {
		await page.setViewportSize({ width: 390, height: 844 });
		await page.goto(path);
		await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
		const bar = (await page.getByTestId('bottom-bar').boundingBox())!;
		const lastBox = (await page.locator(last).last().boundingBox())!;
		expect(lastBox.y + lastBox.height).toBeLessThanOrEqual(bar.y);
	});
}

test('viewport meta opts into safe-area insets', async ({ page }) => {
	await page.goto('/disclens/dashboard');
	await expect(page.locator('meta[name="viewport"]')).toHaveAttribute('content', /viewport-fit=cover/);
});

test('the dev user is only honored for a localhost request', async ({ request }) => {
	const local = await request.get('/disclens/dashboard', { maxRedirects: 0 });
	expect(local.status()).toBe(200);
	const spoofed = await request.get('/disclens/dashboard', { maxRedirects: 0, headers: { host: 'toolcraftweb.com' } });
	expect(spoofed.status()).toBe(303);
	expect(spoofed.headers()['location']).toBe('/disclens');
});
