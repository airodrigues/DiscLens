import { expect, test } from '@playwright/test';

test('home is served under /disclens', async ({ page, context }) => {
	// Logged out (dl_dev_user=0), otherwise the dev user is redirected to the dashboard.
	await context.addCookies([{ name: 'dl_dev_user', value: '0', url: 'http://localhost:4173' }]);
	const res = await page.goto('/disclens');
	expect(res?.status()).toBe(200);
	await expect(page.getByRole('heading', { level: 1 })).toContainText('DiscLens');
});

test('root outside base is not served', async ({ request }) => {
	expect((await request.get('/')).status()).toBe(404);
});
