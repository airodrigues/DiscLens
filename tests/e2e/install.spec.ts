import { expect, test } from '@playwright/test';

// The Playwright webServer runs with DEV_USER_ID=1.
const IPHONE =
	'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const ANDROID =
	'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';

test.describe('iPhone', () => {
	test.use({ userAgent: IPHONE, viewport: { width: 390, height: 844 } });

	test('settings shows the steps; Garimpo strip links to settings and stays dismissed', async ({ page }) => {
		await page.goto('/disclens/settings');
		await expect(page.getByText('Instalar no celular')).toBeVisible();
		await expect(page.getByText('Escolha “Adicionar à Tela de Início”')).toBeVisible();

		await page.goto('/disclens/dig');
		const strip = page.getByTestId('install-strip');
		await expect(strip).toBeVisible();
		await expect(strip.getByRole('link', { name: 'Como instalar' })).toHaveAttribute(
			'href',
			/\/disclens\/settings#install$/
		);
		await page.getByRole('button', { name: 'Dispensar' }).click();
		await expect(strip).toBeHidden();
		await page.reload();
		await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
		await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
		await expect(page.getByTestId('install-strip')).toHaveCount(0);
	});

	test('no horizontal scroll on settings and Garimpo', async ({ page }) => {
		for (const path of ['/disclens/settings', '/disclens/dig']) {
			await page.goto(path);
			await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
			const overflow = await page.evaluate(
				() => document.documentElement.scrollWidth > document.documentElement.clientWidth
			);
			expect(overflow).toBe(false);
		}
	});
});

test.describe('standalone', () => {
	test('settings says installed and Garimpo has no strip', async ({ page }) => {
		await page.addInitScript(() => {
			const orig = window.matchMedia.bind(window);
			window.matchMedia = (q: string) =>
				q.includes('display-mode: standalone')
					? ({ matches: true, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false } as unknown as MediaQueryList)
					: orig(q);
		});
		await page.goto('/disclens/settings');
		await expect(page.getByText('O DiscLens já está instalado neste aparelho.')).toBeVisible();
		await page.goto('/disclens/dig');
		await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
		await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
		await expect(page.getByTestId('install-strip')).toHaveCount(0);
	});
});

test.describe('Android with install prompt', () => {
	test.use({ userAgent: ANDROID, viewport: { width: 390, height: 844 } });

	test('button calls prompt and then shows installed', async ({ page }) => {
		await page.goto('/disclens/settings');
		await expect(page.getByText('Instalar no celular')).toBeVisible();
		await page.evaluate(() => {
			const ev = new Event('beforeinstallprompt', { cancelable: true });
			Object.assign(ev, {
				prompt: () => {
					(window as unknown as { __prompted: boolean }).__prompted = true;
					return Promise.resolve();
				},
				userChoice: Promise.resolve({ outcome: 'accepted' })
			});
			window.dispatchEvent(ev);
		});
		await page.getByRole('button', { name: 'Instalar o DiscLens' }).click();
		expect(await page.evaluate(() => (window as unknown as { __prompted?: boolean }).__prompted)).toBe(true);
		await expect(page.getByText('O DiscLens já está instalado neste aparelho.')).toBeVisible();
	});
});

test.describe('Android, prompt declined', () => {
	test.use({ userAgent: ANDROID, viewport: { width: 390, height: 844 } });

	test('after dismissing the native prompt the button is gone and the manual steps show', async ({ page }) => {
		await page.goto('/disclens/settings');
		await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
		await page.evaluate(() => {
			const ev = new Event('beforeinstallprompt', { cancelable: true });
			Object.assign(ev, {
				prompt: () => Promise.resolve(),
				userChoice: Promise.resolve({ outcome: 'dismissed' })
			});
			window.dispatchEvent(ev);
		});
		await page.getByRole('button', { name: 'Instalar o DiscLens' }).click();
		await expect(page.getByRole('button', { name: 'Instalar o DiscLens' })).toHaveCount(0);
		await expect(page.getByText('Escolha “Instalar app” ou “Adicionar à tela inicial”')).toBeVisible();
	});

	test('a prompt captured on Garimpo is still usable after navigating to settings', async ({ page }) => {
		await page.goto('/disclens/dig');
		await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
		await page.evaluate(() => {
			const ev = new Event('beforeinstallprompt', { cancelable: true });
			Object.assign(ev, { prompt: () => Promise.resolve(), userChoice: Promise.resolve({ outcome: 'accepted' }) });
			window.dispatchEvent(ev);
		});
		await expect(page.getByTestId('install-strip').getByRole('button', { name: 'Instalar o DiscLens' })).toBeVisible();
		await page.getByRole('link', { name: 'Configurações' }).first().click();
		await expect(page.getByTestId('settings-install').getByRole('button', { name: 'Instalar o DiscLens' })).toBeVisible();
	});
});

test.describe('desktop', () => {
	test.use({ viewport: { width: 1440, height: 900 } });

	test('settings points to the phone; Garimpo has no strip', async ({ page }) => {
		await page.goto('/disclens/settings');
		await expect(page.getByText('Abra o DiscLens no celular para instalá-lo como app.')).toBeVisible();
		await page.goto('/disclens/dig');
		await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
		await page.locator('html[data-hydrated]').waitFor({ state: 'attached' });
		await expect(page.getByTestId('install-strip')).toHaveCount(0);
	});
});
