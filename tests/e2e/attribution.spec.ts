import { expect, test } from '@playwright/test';

const noHScroll = (page: import('@playwright/test').Page) =>
	page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

// User 1 ("demo") is the default dev user. Mock search term: golden orchestra.
const NOTICE_EN =
	'This application uses Discogs’ API but is not affiliated with, sponsored or endorsed by Discogs. ‘Discogs’ is a trademark of Zink Media, LLC.';
const NOTICE_PT =
	'Este aplicativo usa a API do Discogs, mas não é afiliado, patrocinado nem endossado pelo Discogs. ‘Discogs’ é uma marca registrada da Zink Media, LLC.';

for (const path of ['/dashboard', '/collection', '/wantlist', '/deals', '/dig']) {
	test(`${path} attributes Discogs data with a followable link`, async ({ page }) => {
		await page.goto(`/disclens${path}`);
		if (path === '/dig') {
			await page.getByTestId('dig-input').fill('golden orchestra');
			await expect(page.getByTestId('main-price')).toBeVisible();
		}
		const link = page.locator('a[href^="https://www.discogs.com/"]', { hasText: 'Dados fornecidos pelo Discogs' });
		await expect(link.first()).toBeVisible();
		const rels = await link.evaluateAll((els) => els.map((e) => e.getAttribute('rel') ?? ''));
		for (const rel of rels) expect(rel).not.toContain('nofollow');
	});
}

test('release rows link to the release on Discogs', async ({ page }) => {
	await page.addInitScript(() => localStorage.setItem('dl_collection_view', 'list'));
	await page.goto('/disclens/collection');
	const row = page.getByTestId('release-item').first();
	const link = row.getByRole('link', { name: 'Ver no Discogs' });
	await expect(link).toHaveAttribute('href', /^https:\/\/www\.discogs\.com\/release\/\d+$/);
	const box = await link.boundingBox();
	expect(box!.width).toBeGreaterThanOrEqual(44);
	expect(box!.height).toBeGreaterThanOrEqual(44);
});

test('landing and settings show the non-affiliation notice', async ({ page, context, baseURL }) => {
	await page.goto('/disclens/settings');
	await expect(page.getByTestId('settings-footer')).toContainText(NOTICE_EN);
	await expect(page.getByTestId('settings-footer')).toContainText(NOTICE_PT);
	await context.addCookies([{ name: 'dl_dev_user', value: '0', url: baseURL! }]);
	await page.goto('/disclens/');
	await expect(page.locator('main')).toContainText(NOTICE_EN);
	await expect(page.locator('main')).toContainText(NOTICE_PT);
	await page.goto('/disclens/en');
	await expect(page.locator('main')).toContainText(NOTICE_EN);
	await expect(page.locator('main')).not.toContainText('Este aplicativo');
});

test('Garimpo secondary rows have a sibling Discogs link and no link sits inside a button (390 px)', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto('/disclens/dig');
	await page.getByTestId('dig-input').fill('golden orchestra');
	const versions = page.getByTestId('other-versions');
	await expect(versions).toBeVisible();
	const rows = versions.locator('li');
	const n = await rows.count();
	expect(n).toBeGreaterThan(0);
	for (let i = 0; i < n; i++) {
		await expect(rows.nth(i).locator(':scope > a[href*="/release/"]')).toHaveCount(1);
	}
	const list = page.getByTestId('result-list').locator('li');
	expect(await list.count()).toBeGreaterThan(0);
	for (let i = 0; i < (await list.count()); i++) {
		await expect(list.nth(i).locator(':scope > a[href*="/release/"]')).toHaveCount(1);
	}
	await expect(page.locator('main button a')).toHaveCount(0);
	expect(await noHScroll(page)).toBe(true);
});

test('wantlist has no horizontal scroll at 390 px with the link column', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto('/disclens/wantlist');
	expect(await noHScroll(page)).toBe(true);
});
