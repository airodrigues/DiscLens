import { expect, test } from '@playwright/test';

test('home is served under /disclens', async ({ page, context }) => {
	// Logged out (dl_dev_user=0), otherwise the dev user is redirected to the dashboard.
	await context.addCookies([{ name: 'dl_dev_user', value: '0', url: 'http://localhost:4173' }]);
	const res = await page.goto('/disclens');
	expect(res?.status()).toBe(200);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Enxergue sua coleção.');
	await expect(page.getByText('DiscLens', { exact: true })).toBeVisible();
});

test('root outside base is not served', async ({ request }) => {
	expect((await request.get('/')).status()).toBe(404);
});

test.describe('landing page', () => {
	test.beforeEach(async ({ context }) => {
		await context.addCookies([{ name: 'dl_dev_user', value: '0', url: 'http://localhost:4173' }]);
	});

	test('english landing has the English h1 and exactly one h1', async ({ page }) => {
		await page.goto('/disclens/en/');
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('See your collection.');
		await expect(page.locator('h1')).toHaveCount(1);
	});

	test('lists three features and the read-only note', async ({ page }) => {
		await page.goto('/disclens');
		await expect(page.locator('h1')).toHaveCount(1);
		await expect(page.getByTestId('landing-features').getByRole('listitem')).toHaveCount(3);
		await expect(page.getByText('Somente leitura.', { exact: false })).toBeVisible();
	});

	test('no horizontal scroll at 390px', async ({ page }) => {
		await page.setViewportSize({ width: 390, height: 844 });
		await page.goto('/disclens');
		await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
		expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
	});
});
