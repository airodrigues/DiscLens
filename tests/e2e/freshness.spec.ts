import { expect, test, type BrowserContext, type Page } from '@playwright/test';

// Discogs data may not be shown once it is more than six hours old. Seed user 7 ("stale", no token) has a last sync
// two days ago and one want whose price was checked 7 hours ago; seed user 1 ("demo") synced an hour ago.
// Playwright runs spec files one at a time (workers: 1).
const asUser = (context: BrowserContext, id: number) =>
	context.addCookies([{ name: 'dl_dev_user', value: String(id), url: 'http://localhost:4173' }]);

/** Counts every POST to the sync step; each answer is delayed so the status line can be seen. */
async function countSyncSteps(page: Page, delayMs = 700) {
	const state = { n: 0 };
	await page.route('**/api/sync/step', async (route) => {
		state.n++;
		await new Promise((r) => setTimeout(r, delayMs));
		await route.continue();
	});
	return state;
}

test('a stale last sync starts exactly one sync on load and shows the status line', async ({ page, context }) => {
	await asUser(context, 7);
	const steps = await countSyncSteps(page);
	await page.goto('/disclens/dashboard');
	await expect(page.getByTestId('sync-auto')).toHaveText('Atualizando com o Discogs…');
	await expect(page.getByTestId('sync-auto')).toHaveCount(0);
	// Moving around the app does not start another run (once per page load).
	await page.getByRole('link', { name: 'Wantlist' }).first().click();
	await expect(page).toHaveURL(/\/wantlist$/);
	await page.waitForTimeout(1200);
	expect(steps.n).toBe(1);
});

test('a fresh last sync starts no sync', async ({ page }) => {
	const steps = await countSyncSteps(page);
	await page.goto('/disclens/dashboard');
	await expect(page.getByRole('heading', { level: 1 })).toContainText('60');
	await page.waitForTimeout(1200);
	expect(steps.n).toBe(0);
	await expect(page.getByTestId('sync-auto')).toHaveCount(0);
});

test('offline, no sync request is made even when the last sync is stale', async ({ page, context }) => {
	await asUser(context, 7);
	// navigator.onLine is false from the first script of the page (context.setOffline would also block the load itself).
	await page.addInitScript(() => Object.defineProperty(navigator, 'onLine', { get: () => false }));
	const steps = await countSyncSteps(page, 0);
	await page.goto('/disclens/dashboard');
	await expect(page.getByRole('main')).toBeVisible();
	await page.waitForTimeout(1200);
	expect(steps.n).toBe(0);
	await expect(page.getByTestId('sync-auto')).toHaveCount(0);
});

test('a want whose price is 7 hours old shows "atualizando…" and no number; fresh ones keep their price', async ({ page, context }) => {
	await asUser(context, 7);
	await page.goto('/disclens/wantlist');
	const row = page.getByTestId('release-item');
	await expect(row).toHaveCount(1);
	await expect(row.getByTestId('price-updating')).toHaveText('atualizando…');
	await expect(row).not.toContainText('19,90');
	await expect(row).not.toContainText('à venda');

	await asUser(context, 1);
	await page.goto('/disclens/wantlist');
	await expect(page.getByTestId('release-list')).toContainText('R$');
	await expect(page.getByTestId('price-updating')).toHaveCount(4); // the four wants without a price check yet
});

test('english: the updating label is translated', async ({ page, context }) => {
	await asUser(context, 7);
	await page.goto('/disclens/en/wantlist');
	await expect(page.getByTestId('price-updating')).toHaveText('updating…');
});

test('coming back to a stale tab runs the check again; a manual sync from Settings shows the status line too', async ({ page, context }) => {
	await asUser(context, 7);
	const steps = await countSyncSteps(page, 300);
	await page.goto('/disclens/dashboard');
	await expect(page.getByTestId('sync-auto')).toBeVisible();
	await expect(page.getByTestId('sync-auto')).toHaveCount(0);
	expect(steps.n).toBe(1);
	await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
	await expect.poll(() => steps.n).toBe(2);
	await page.goto('/disclens/settings');
	await expect(page.getByTestId('sync-auto')).toHaveCount(0);
	await page.getByTestId('sync-button').click();
	await expect(page.getByTestId('sync-auto')).toBeVisible();
});
