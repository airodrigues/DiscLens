import { expect, test } from '@playwright/test';

// The Playwright webServer runs with DEV_USER_ID=1 (user "demo", 60 items); user 2 is empty.
test('dashboard shows totals, value and every breakdown section', async ({ page }) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.goto('/disclens/dashboard');
	await expect(page.getByRole('heading', { level: 1 })).toContainText('60');
	await expect(page.getByText('R$ 86.400,00')).toBeVisible();
	await expect(page.getByText('R$ 52.100,00')).toBeVisible();
	await expect(page.getByText('R$ 141.900,00')).toBeVisible();
	for (const name of ['Por década', 'Por gênero', 'Formatos', 'Onde seus discos foram prensados']) {
		await expect(page.getByRole('heading', { name })).toBeVisible();
	}
	await expect(page.getByRole('heading', { name: 'Oportunidades na wantlist' })).toBeVisible();
	for (const img of await page.getByRole('img').all()) {
		expect(((await img.getAttribute('aria-label')) ?? '').length).toBeGreaterThan(0);
	}
	const text = await page.locator('main').innerText();
	expect(text).not.toMatch(/NaN|undefined|null/);
});

test('colored charts and new sections render for user 1', async ({ page }) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.goto('/disclens/dashboard');
	for (const name of ['Por década', 'Por gênero', 'Estilos mais presentes', 'Coleção crescendo', 'Artistas', 'Selos', 'Formatos']) {
		await expect(page.getByRole('heading', { name })).toBeVisible();
	}
	await expect(page.getByText('Novos em 12 meses')).toBeVisible();
	const months = page.getByTestId('month-bar');
	await expect(months).toHaveCount(24);
	await expect(months.last()).toHaveCSS('background-color', 'rgb(255, 200, 61)');
	await expect(months.first()).toHaveCSS('background-color', 'rgb(63, 143, 208)');
	const genres = page.getByTestId('genre-bar');
	await expect(genres.nth(0)).toHaveCSS('background-color', 'rgb(42, 158, 143)');
	await expect(genres.nth(1)).toHaveCSS('background-color', 'rgb(217, 96, 63)');
	const text = await page.locator('main').innerText();
	expect(text).not.toMatch(/NaN|undefined|null/);
});

test('english dashboard shows Top styles', async ({ page }) => {
	await page.goto('/disclens/en/dashboard');
	await expect(page.getByRole('heading', { name: 'Top styles' })).toBeVisible();
});

test('"Sortear outro" keeps a non-empty pick', async ({ page }) => {
	await page.goto('/disclens/dashboard');
	const title = page.getByTestId('pick-title');
	await expect(title).not.toBeEmpty();
	const button = page.getByRole('button', { name: 'Sortear outro' });
	// Server-rendered button stays disabled until the component hydrates (no dead click).
	await expect(button).toBeEnabled();
	const responded = page.waitForResponse((r) => r.url().includes('/api/random') && r.ok());
	await button.click();
	await responded;
	await expect(title).not.toBeEmpty();
});

test('GET /api/random returns an item for the user and 401 when logged out', async ({
	request,
	context
}) => {
	const ok = await request.get('/disclens/api/random');
	expect(ok.status()).toBe(200);
	expect((await ok.json()).title).toBeTruthy();
	await context.addCookies([{ name: 'dl_dev_user', value: '0', url: 'http://localhost:4173' }]);
	const denied = await context.request.get('/disclens/api/random');
	expect(denied.status()).toBe(401);
});

test('no horizontal scroll at 390px', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto('/disclens/dashboard');
	await expect(page.getByRole('heading', { level: 1 })).toContainText('60');
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
		true
	);
});

test('english dashboard uses English headings', async ({ page }) => {
	await page.goto('/disclens/en/dashboard');
	await expect(page.getByRole('heading', { name: 'By decade' })).toBeVisible();
	await expect(page.getByRole('heading', { level: 1 })).toContainText('records');
});

test('user without items sees the empty state and no NaN', async ({ page, context }) => {
	await context.addCookies([{ name: 'dl_dev_user', value: '2', url: 'http://localhost:4173' }]);
	await page.goto('/disclens/dashboard');
	await expect(page.getByRole('main').getByRole('link', { name: /configurações|settings/i })).toHaveAttribute(
		'href',
		/\/settings$/
	);
	await expect(page.getByRole('heading', { name: 'Por década' })).toHaveCount(0);
	const text = await page.locator('main').innerText();
	expect(text).not.toMatch(/NaN|undefined|null/);
});

test('random pick is present in the server-rendered HTML', async ({ request }) => {
	const res = await request.get('/disclens/dashboard');
	expect(res.status()).toBe(200);
	const html = await res.text();
	expect(html).toMatch(/data-testid="pick-title"[^>]*>\s*[^<\s][^<]*</);
	expect(html).toContain('Sortear outro');
	expect(html).not.toContain('Nenhum disco para sortear');
});

test('decade chart uses short axis labels without truncation at 390px', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto('/disclens/dashboard');
	const chart = page.getByRole('img', { name: /1950s/ });
	await expect(chart).toBeVisible();
	await expect(chart.getByText('50s', { exact: true })).toBeVisible();
	expect(await chart.getAttribute('aria-label')).toContain('1950s');
	expect(await chart.evaluate((el) => el.textContent)).not.toContain('…');
	const truncated = await chart.evaluate((el) =>
		[...el.querySelectorAll('span')].some((s) => s.scrollWidth > s.clientWidth)
	);
	expect(truncated).toBe(false);
});

test.describe('pressing map', () => {
	test('map paths are focusable and the readout shows a count', async ({ page }) => {
		await page.setViewportSize({ width: 1440, height: 900 });
		await page.goto('/disclens/dashboard');
		await expect(page.getByRole('heading', { name: 'Onde seus discos foram prensados' })).toBeVisible();
		const paths = page.locator('svg path[tabindex="0"]');
		await expect(paths.first()).toBeAttached();
		expect(await paths.count()).toBeGreaterThan(0);
		const hint = 'Passe o mouse, toque ou use Tab em um país';
		await paths.first().focus();
		const label = (await paths.first().getAttribute('aria-label')) ?? '';
		const name = label.split(':')[0];
		const readout = page.getByTestId('map-readout');
		await expect(readout).toContainText(name);
		await expect(readout).toContainText(/\d+ discos?/);
		await expect(readout).not.toContainText(hint);
		expect(await paths.first().evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('none');
		await expect(page.locator('svg path[aria-hidden="true"].stroke-ink')).toHaveCount(1);

	});

	test('the map is a single Tab stop and arrow keys move between countries', async ({ page }) => {
		await page.setViewportSize({ width: 1440, height: 900 });
		await page.goto('/disclens/dashboard');
		await expect(page.locator('svg path[role="button"]').first()).toBeAttached();
		await expect(page.locator('svg path[tabindex="0"]')).toHaveCount(1);
		const stop = page.locator('svg path[tabindex="0"]');
		const readout = page.getByTestId('map-readout');
		await stop.focus();
		await expect(readout).toHaveAttribute('aria-live', 'off');
		await page.keyboard.press('Tab');
		expect(await page.evaluate(() => document.activeElement?.tagName.toLowerCase())).not.toBe('path');
		await expect(readout).toHaveAttribute('aria-live', 'polite');
		// Count order = the order of "Mais prensados" (user 1 has 6 countries on the map).
		const names = await page.locator('ol button > span:nth-child(2) > span:first-child').allInnerTexts();
		expect(names.length).toBeGreaterThan(2);
		await stop.focus();
		await page.keyboard.press('Home');
		await expect(readout).toContainText(names[0]);
		const first = await page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? '');
		await page.keyboard.press('ArrowRight');
		const second = await page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? '');
		expect(await page.evaluate(() => document.activeElement?.tagName.toLowerCase())).toBe('path');
		expect(second).not.toBe(first);
		await expect(readout).toContainText(names[1]);
		await page.keyboard.press('ArrowLeft');
		await expect(readout).toContainText(names[0]);
		await page.keyboard.press('End');
		await expect(readout).toContainText(names[names.length - 1]);
		await expect(page.locator('svg path[tabindex="0"]')).toHaveCount(1);
		await expect(page.locator('svg[aria-describedby="map-keys"]')).toHaveCount(1);
		await expect(page.locator('#map-keys')).toHaveText('Use as setas para percorrer os países.');
	});

	test('"Ver todos" lists every country on demand (user 3)', async ({ page, context }) => {
		await context.addCookies([{ name: 'dl_dev_user', value: '3', url: 'http://localhost:4173' }]);
		await page.setViewportSize({ width: 1440, height: 900 });
		await page.goto('/disclens/dashboard');
		const toggle = page.getByText(/^Show all \d+ countries$|^Ver todos os \d+ países$/);
		await expect(toggle).toBeVisible();
		expect((await toggle.boundingBox())!.height).toBeGreaterThanOrEqual(44);
		const ninth = page.locator('details ol button').first();
		await expect(ninth).toBeHidden();
		await toggle.click();
		await expect(ninth).toBeVisible();
		await expect(ninth.locator('span').first()).toHaveText('09');
		await ninth.click();
		await expect(ninth).toHaveAttribute('aria-pressed', 'true');
		const name = await ninth.locator('span').nth(1).locator('span').first().innerText();
		await expect(page.getByTestId('map-readout')).toContainText(name);
	});

	test('top list selects a country and the off-map list shows regions', async ({ page }) => {
		await page.setViewportSize({ width: 1440, height: 900 });
		await page.goto('/disclens/dashboard');
		const brasil = page.locator('ol').getByRole('button', { name: /Brasil/ });
		await brasil.click();
		await expect(brasil).toHaveAttribute('aria-pressed', 'true');
		await expect(page.getByTestId('map-readout').filter({ hasText: 'Brasil' })).toBeVisible();
		await expect(page.getByRole('heading', { name: 'Fora do mapa' })).toBeVisible();
		await expect(page.getByText('Europe', { exact: false }).first()).toBeVisible();
		await expect(page.getByText('USSR', { exact: false }).first()).toBeVisible();
	});

	test('East Germany note appears once in the readout and in the map label', async ({ page }) => {
		await page.setViewportSize({ width: 1440, height: 900 });
		await page.goto('/disclens/dashboard');
		await page.locator('ol').getByRole('button', { name: /Alemanha/ }).click();
		const readout = page.getByTestId('map-readout');
		await expect(readout).toContainText('inclui 1 da Alemanha Oriental');
		const text = await readout.innerText();
		expect(text.split('inclui 1 da Alemanha Oriental').length - 1).toBe(1);
		await expect(page.locator('svg path[aria-label^="Alemanha"]')).toHaveAttribute(
			'aria-label',
			/inclui 1 da Alemanha Oriental/
		);
	});

	test('a failed map download keeps the lists and shows an error line', async ({ page }) => {
		await page.route('**/geo/world-110m.json', (r) => r.abort());
		await page.goto('/disclens/dashboard');
		await expect(page.getByText('Não foi possível carregar o mapa.')).toBeVisible();
		await expect(page.getByRole('heading', { name: 'Mais prensados' })).toBeVisible();
		await expect(page.locator('svg path[tabindex="0"]')).toHaveCount(0);
	});
});

test('the collection value follows the page locale (stored as Discogs sends it: R$86,400.00)', async ({ page }) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	await page.goto('/disclens/dashboard');
	await expect(page.getByText('R$ 86.400,00')).toBeVisible();
	await expect(page.getByText('R$ 52.100,00')).toBeVisible();
	await page.goto('/disclens/en/dashboard');
	await expect(page.getByText('R$86,400.00')).toBeVisible();
	await expect(page.getByText('min R$52,100.00')).toBeVisible();
	await expect(page.getByText('max R$141,900.00')).toBeVisible();
});
