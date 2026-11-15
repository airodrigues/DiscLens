import { expect, test, type Page } from '@playwright/test';

const noHScroll = (page: Page) =>
	page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

test.describe('user 1 (has a badge)', () => {
	test('sidebar badge link at 1440 names the genre and opens /badge', async ({ page }) => {
		await page.setViewportSize({ width: 1440, height: 900 });
		await page.goto('/disclens/dashboard');
		const nav = page.getByRole('navigation', { name: 'Principal' });
		const link = nav.getByRole('link', { name: /selo/i });
		await expect(link).toBeVisible();
		await expect(link).toContainText('%');
		await link.click();
		await expect(page).toHaveURL(/\/disclens\/badge$/);
		await expect(page.getByRole('heading', { level: 1, name: 'Seu selo' })).toBeVisible();
		await expect(page.getByTestId('badge-genre')).toBeVisible();
		await expect(page.getByTestId('badge-summary')).toContainText('%');
	});

	for (const width of [390, 1440]) {
		test(`dashboard header badge at ${width} links to /badge without horizontal scroll`, async ({ page }) => {
			await page.setViewportSize({ width, height: 900 });
			await page.goto('/disclens/dashboard');
			const link = page.getByTestId('dash-badge');
			await expect(link).toBeVisible();
			await expect(link).toHaveAttribute('aria-label', /^Seu selo: /);
			expect(await noHScroll(page)).toBe(true);
			await link.click();
			await expect(page).toHaveURL(/\/disclens\/badge$/);
			await expect(page.getByTestId('badge-summary')).toContainText('%');
			expect(await noHScroll(page)).toBe(true);
		});
	}

	test('/badge page: back link, share placeholder, attribution, noindex, settings row', async ({ page }) => {
		await page.setViewportSize({ width: 390, height: 844 });
		await page.goto('/disclens/badge');
		const back = page.getByRole('link', { name: 'Voltar ao Painel' });
		expect((await back.boundingBox())!.height).toBeGreaterThanOrEqual(44);
		await expect(page.getByTestId('badge-share')).toBeAttached();
		const attr = page.locator('a[href^="https://www.discogs.com/user/demo/collection"]', { hasText: 'Dados fornecidos pelo Discogs' });
		await expect(attr).toBeVisible();
		expect(await attr.getAttribute('rel')).not.toContain('nofollow');
		await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex');
		await page.goto('/disclens/settings');
		await page.getByRole('link', { name: 'Seu selo' }).click();
		await expect(page).toHaveURL(/\/disclens\/badge$/);
	});

	test('english page title', async ({ page }) => {
		await page.goto('/disclens/en/badge');
		await expect(page.getByRole('heading', { level: 1, name: 'Your badge' })).toBeVisible();
		await expect(page.getByRole('link', { name: 'Back to Dashboard' })).toBeVisible();
	});
});

// Seed users 31 and 32 qualify (12 items with a genre, synced) but have never had a badge computed (badge_at NULL). No other
// spec uses them, so the first page each test opens is the first page ever opened for that user.
test.describe('lazy badge from any entry page', () => {
	test('first page ever is /badge: shows the badge, not the minimum text', async ({ page, context }) => {
		await context.addCookies([{ name: 'dl_dev_user', value: '31', url: 'http://localhost:4173' }]);
		await page.setViewportSize({ width: 390, height: 844 });
		await page.goto('/disclens/badge');
		await expect(page.getByTestId('badge-genre')).toContainText('Latin');
		await expect(page.getByTestId('badge-summary')).toContainText('%');
		await expect(page.getByTestId('badge-none')).toHaveCount(0);
	});

	test('first page ever is /collection at 1440: the sidebar already shows the badge', async ({ page, context }) => {
		await context.addCookies([{ name: 'dl_dev_user', value: '32', url: 'http://localhost:4173' }]);
		await page.setViewportSize({ width: 1440, height: 900 });
		await page.goto('/disclens/collection');
		const link = page.getByRole('navigation', { name: 'Principal' }).getByRole('link', { name: /selo/i });
		await expect(link).toBeVisible();
		await expect(link).toContainText('Jazz');
		await expect(link).toContainText('%');
	});
});

test.describe('user 6 (below the minimum)', () => {
	test.beforeEach(async ({ context }) => {
		await context.addCookies([{ name: 'dl_dev_user', value: '6', url: 'http://localhost:4173' }]);
	});

	test('no badge in sidebar or header; /badge explains the minimum', async ({ page }) => {
		await page.setViewportSize({ width: 1440, height: 900 });
		await page.goto('/disclens/dashboard');
		await expect(page.getByRole('navigation', { name: 'Principal' }).getByRole('link', { name: /selo/i })).toHaveCount(0);
		await expect(page.getByTestId('dash-badge')).toHaveCount(0);
		await page.goto('/disclens/badge');
		await expect(page.getByTestId('badge-none')).toContainText('pelo menos 10');
		await expect(page.getByTestId('badge-genre')).toHaveCount(0);
	});
});
