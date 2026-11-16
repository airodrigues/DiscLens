import { expect, test } from '@playwright/test';

// The Playwright webServer runs with DEV_USER_ID=1 (user "demo").
test('settings shows the five sections and the footer', async ({ page }) => {
	await page.goto('/disclens/settings');
	for (const id of [
		'settings-account',
		'settings-sync',
		'settings-language',
		'settings-session',
		'settings-danger'
	]) {
		await expect(page.getByTestId(id)).toBeVisible();
	}
	await expect(page.getByTestId('settings-footer')).toBeVisible();
});

test('profile link points to the Discogs profile of the user', async ({ page }) => {
	await page.goto('/disclens/settings');
	const link = page.getByTestId('settings-account').getByRole('link', { name: 'Ver perfil no Discogs' });
	await expect(link).toHaveAttribute('href', /\/user\/demo$/);
	await expect(link).toHaveAttribute('target', '_blank');
});

test('sign out is a POST form to the logout route under the base path', async ({ page }) => {
	await page.goto('/disclens/settings');
	await expect(page.locator('html')).toHaveAttribute('data-hydrated', '');
	await page.getByTestId('settings-session').getByRole('button', { name: 'Sair' }).click();
	const form = page.getByTestId('settings-session').locator('form');
	await expect(form).toHaveAttribute('action', /\/disclens\/auth\/logout$/);
	await expect(form).toHaveAttribute('method', /post/i);
	await expect(form.getByRole('button', { name: 'Confirmar saída' })).toBeVisible();
});

test('switching to English changes the URL and the page title', async ({ page }) => {
	await page.goto('/disclens/settings');
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Configurações');
	await page.getByTestId('settings-language').getByRole('link', { name: 'en' }).click();
	await expect(page).toHaveURL(/\/disclens\/en\/settings\/?$/);
	await expect(page.getByRole('heading', { level: 1 })).toHaveText('Settings');
});

test('sync button and sign out button are at least 44px tall', async ({ page }) => {
	await page.goto('/disclens/settings');
	const sync = await page.getByTestId('sync-button').boundingBox();
	const logout = await page.getByTestId('settings-session').getByRole('button', { name: 'Sair' }).boundingBox();
	expect(sync!.height).toBeGreaterThanOrEqual(44);
	expect(logout!.height).toBeGreaterThanOrEqual(44);
});

test('390px settings has no horizontal scroll', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto('/disclens/settings');
	await expect(page.getByTestId('settings-danger')).toBeVisible();
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
		true
	);
});
