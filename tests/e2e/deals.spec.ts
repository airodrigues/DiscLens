import { expect, test } from '@playwright/test';

// The Playwright webServer runs with DEV_USER_ID=1 (user "demo"): the seed has exactly 2 deals
// (one price drop, one back in stock). User 2 is empty; user 3 ("big") has no wants.
const asUser = (context: import('@playwright/test').BrowserContext, id: number) =>
	context.addCookies([{ name: 'dl_dev_user', value: String(id), url: 'http://localhost:4173' }]);

test('deals page lists exactly the seeded deals with reason tags', async ({ page }) => {
	await page.goto('/disclens/deals');
	await expect(page.getByRole('heading', { level: 1 })).toContainText('2');
	const items = page.getByTestId('deal-item');
	await expect(items).toHaveCount(2);
	await expect(items.nth(0)).toContainText(/−\d+% em 30 dias/);
	await expect(items.nth(1)).toContainText('voltou a ter cópias');
	await expect(page.getByTestId('collecting-note')).toHaveCount(0);
});

test('english deals page uses English tags', async ({ page }) => {
	await page.goto('/disclens/en/deals');
	const items = page.getByTestId('deal-item');
	await expect(items.nth(0)).toContainText(/−\d+% in 30 days/);
	await expect(items.nth(1)).toContainText('back in stock');
});

test('dashboard shows the deal count and a preview', async ({ page }) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.goto('/disclens/dashboard');
	const kpi = page.getByRole('region', { name: 'Resumo' });
	await expect(kpi).toContainText('Oportunidades');
	await expect(kpi.getByText('2', { exact: true })).toBeVisible();
	await expect(page.getByTestId('dash-deals').getByRole('listitem')).toHaveCount(2);
	await expect(page.getByRole('link', { name: 'Ver todas' })).toHaveAttribute('href', /\/deals$/);
});

for (const id of [2, 3]) {
	test(`user ${id} without wants sees the empty state`, async ({ page, context }) => {
		await asUser(context, id);
		await page.goto('/disclens/deals');
		await expect(page.getByRole('heading', { name: 'Sua wantlist está vazia' })).toBeVisible();
		await expect(page.getByTestId('deal-item')).toHaveCount(0);
	});
}

test('390px deals has no horizontal scroll', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto('/disclens/deals');
	await expect(page.getByTestId('deal-item')).toHaveCount(2);
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
