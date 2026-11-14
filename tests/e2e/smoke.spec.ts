import { expect, test } from '@playwright/test';

test('home is served under /disclens', async ({ page }) => {
	const res = await page.goto('/disclens');
	expect(res?.status()).toBe(200);
	await expect(page.getByRole('heading', { level: 1 })).toContainText('DiscLens');
});

test('root outside base is not served', async ({ request }) => {
	expect((await request.get('/')).status()).toBe(404);
});
