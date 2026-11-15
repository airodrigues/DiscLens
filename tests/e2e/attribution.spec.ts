import { expect, test } from '@playwright/test';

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

test('landing and settings show the non-affiliation notice', async ({ page, context }) => {
	await page.goto('/disclens/settings');
	await expect(page.getByTestId('settings-footer')).toContainText(NOTICE_EN);
	await expect(page.getByTestId('settings-footer')).toContainText(NOTICE_PT);
	await context.addCookies([{ name: 'dl_dev_user', value: '0', url: 'http://localhost:4173' }]);
	await page.goto('/disclens/');
	await expect(page.locator('main')).toContainText(NOTICE_EN);
	await expect(page.locator('main')).toContainText(NOTICE_PT);
	await page.goto('/disclens/en');
	await expect(page.locator('main')).toContainText(NOTICE_EN);
	await expect(page.locator('main')).not.toContainText('Este aplicativo');
});
