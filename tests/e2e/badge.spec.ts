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

test.describe('share images', () => {
	const downloadOf = async (page: Page) => {
		const button = page.getByRole('button', { name: 'Baixar imagem' });
		await expect(button).toBeEnabled();
		const [download] = await Promise.all([page.waitForEvent('download'), button.click()]);
		return download;
	};

	test('square and stories downloads, preview sizes, checkbox starts unchecked', async ({ page }) => {
		await page.setViewportSize({ width: 390, height: 844 });
		await page.goto('/disclens/badge');
		const share = page.getByTestId('badge-share');
		const preview = share.locator('img');
		const checkbox = share.getByRole('checkbox');
		await expect(checkbox).not.toBeChecked();
		await expect(share.getByRole('button', { name: 'Quadrado' })).toHaveAttribute('aria-pressed', 'true');
		await expect.poll(() => preview.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(1080);
		expect(await preview.evaluate((i: HTMLImageElement) => i.naturalHeight)).toBe(1080);
		const sq = await downloadOf(page);
		expect(sq.suggestedFilename()).toMatch(/^disclens-selo-rock-square\.png$/);
		const stream = await sq.createReadStream();
		let size = 0;
		for await (const chunk of stream) size += (chunk as Buffer).length;
		expect(size).toBeGreaterThan(10_000);

		await share.getByRole('button', { name: 'Stories' }).click();
		await expect(share.getByRole('button', { name: 'Stories' })).toHaveAttribute('aria-pressed', 'true');
		await expect.poll(() => preview.evaluate((i: HTMLImageElement) => i.naturalHeight)).toBe(1920);
		expect(await preview.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(1080);
		expect((await downloadOf(page)).suggestedFilename()).toBe('disclens-selo-rock-stories.png');

		await checkbox.check();
		await page.reload();
		await expect(page.getByTestId('badge-share').getByRole('checkbox')).not.toBeChecked();
		expect(await noHScroll(page)).toBe(true);
	});

	test('Share and Download are disabled while the images regenerate', async ({ page }) => {
		await page.goto('/disclens/badge');
		const share = page.getByTestId('badge-share');
		await expect(share.getByRole('button', { name: 'Baixar imagem' })).toBeEnabled();
		const seen = await page.evaluate(async () => {
			const busyBox = document.querySelector('[data-testid="badge-share"] [aria-busy]')!;
			const buttons = [...busyBox.querySelectorAll('button')];
			let sawBusy = false;
			const check = () => {
				if (busyBox.getAttribute('aria-busy') === 'true' && buttons.every((b) => b.disabled)) sawBusy = true;
			};
			const mo = new MutationObserver(check);
			mo.observe(busyBox, { attributes: true, subtree: true });
			(document.querySelector('[data-testid="badge-share"] input[type=checkbox]') as HTMLInputElement).click();
			while (busyBox.getAttribute('aria-busy') !== 'true') await new Promise((r) => setTimeout(r, 0));
			check();
			mo.disconnect();
			return sawBusy;
		});
		expect(seen).toBe(true);
		await expect(share.getByRole('button', { name: 'Baixar imagem' })).toBeEnabled();
		await expect(share.getByRole('button', { name: 'Compartilhar' })).toBeEnabled();
	});

	test('share controls meet the touch target sizes', async ({ page }) => {
		await page.setViewportSize({ width: 390, height: 844 });
		await page.goto('/disclens/badge');
		const share = page.getByTestId('badge-share');
		expect((await share.getByRole('button', { name: 'Compartilhar' }).boundingBox())!.height).toBeGreaterThanOrEqual(52);
		for (const n of ['Baixar imagem', 'Quadrado', 'Stories'])
			expect((await share.getByRole('button', { name: n }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
		await expect(share.getByText('Nada é enviado ao DiscLens')).toBeVisible();
	});

	test('share uses navigator.share with the file when files can be shared', async ({ page }) => {
		await page.addInitScript(() => {
			(window as any).__shared = null;
			navigator.canShare = () => true;
			navigator.share = async (d) => {
				(window as any).__shared = { name: d?.files?.[0]?.name, type: d?.files?.[0]?.type };
			};
		});
		await page.goto('/disclens/badge');
		const button = page.getByRole('button', { name: 'Compartilhar' });
		await expect(button).toBeEnabled();
		await button.click();
		await expect.poll(() => page.evaluate(() => (window as any).__shared)).toEqual({
			name: 'disclens-selo-rock-square.png',
			type: 'image/png'
		});
	});

	test('"@usuario" checkbox keeps image generation working (user 4, Latin)', async ({ page, context, baseURL }) => {
		await context.addCookies([{ name: 'dl_dev_user', value: '4', url: baseURL! }]);
		await page.goto('/disclens/en/badge');
		await page.keyboard.press('Escape');
		const share = page.getByTestId('badge-share');
		await expect(share.getByRole('checkbox')).toBeVisible();
		await expect(share.getByText('Show @reveal on the image')).toBeVisible();
		await share.getByRole('checkbox').check();
		await expect.poll(() => share.locator('img').evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(1080);
		const [d] = await Promise.all([page.waitForEvent('download'), share.getByRole('button', { name: 'Download image' }).click()]);
		expect(d.suggestedFilename()).toBe('disclens-selo-latin-square.png');
	});
});
