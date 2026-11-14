import { expect, test, type BrowserContext, type Page } from '@playwright/test';

// The Playwright webServer runs with DEV_USER_ID=1 (user "demo": 60 items, 12 wants).
// User 2 is empty and user 3 ("big") has 130 items; tests pick them with the dl_dev_user cookie.
const asUser = (context: BrowserContext, id: number) =>
	context.addCookies([{ name: 'dl_dev_user', value: String(id), url: 'http://localhost:4173' }]);

const noHorizontalScroll = (page: Page) =>
	page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth);

const items = (page: Page) => page.getByTestId('release-item');
const setView = (page: Page, view: 'grid' | 'list') =>
	page.addInitScript((v) => localStorage.setItem('dl_collection_view', v), view);

// The seed's 180-character title (release 1030).
const LONG_TITLE_START = 'Midnight Garden Golden Parade Silent Highway';

test('collection shows 60 items and the total', async ({ page }) => {
	await page.goto('/disclens/collection');
	await expect(page.getByRole('heading', { level: 1 })).toContainText('60');
	await expect(items(page)).toHaveCount(60);
	await expect(page.getByRole('navigation', { name: 'Paginação' })).toHaveCount(0);
});

test('decade filter keeps only that decade and shows the filtered count', async ({ page }) => {
	await page.goto('/disclens/collection?decade=1970');
	const n = await items(page).count();
	expect(n).toBeGreaterThan(0);
	expect(n).toBeLessThan(60);
	await expect(page.getByRole('heading', { level: 1 })).toContainText(`${n} de 60`);
	await expect(page.getByRole('link', { name: 'Limpar filtros' })).toBeVisible();
});

test('a search with no match shows the "not found" empty state', async ({ page }) => {
	await page.goto('/disclens/collection?q=zzzxxqq');
	await expect(items(page)).toHaveCount(0);
	await expect(page.getByRole('heading', { name: 'Nenhum disco encontrado' })).toBeVisible();
	await expect(page.getByRole('link', { name: 'Limpar filtros' }).first()).toBeVisible();
});

test('search ignores accents: "mare" finds Grupo Maré', async ({ page }) => {
	await page.goto('/disclens/collection?q=mare');
	expect(await items(page).count()).toBeGreaterThan(0);
	await expect(items(page).first()).toContainText('Grupo Maré');
});

test('the filter form works as a plain GET form', async ({ page }) => {
	await page.goto('/disclens/collection');
	// Svelte resets the SSR input's value when it hydrates; typing earlier loses the text.
	await page.locator('html[data-hydrated]').waitFor();
	await page.getByRole('searchbox').fill('mare');
	await page.getByRole('button', { name: 'Filtrar' }).click();
	await expect(page).toHaveURL(/[?&]q=mare/);
	await expect(items(page).first()).toContainText('Grupo Maré');
});

test('invalid query values are ignored', async ({ page }) => {
	const res = await page.goto('/disclens/collection?page=abc&decade=xyz&format=zzz&folder=-4');
	expect(res?.status()).toBe(200);
	await expect(items(page)).toHaveCount(60);
	const res2 = await page.goto('/disclens/collection?page=0');
	expect(res2?.status()).toBe(200);
	await expect(items(page)).toHaveCount(60);
});

test('empty collection links to settings', async ({ page, context }) => {
	await asUser(context, 2);
	await page.goto('/disclens/collection');
	await expect(
		page.getByRole('main').getByRole('link', { name: /configurações|settings/i })
	).toHaveAttribute('href', /\/settings$/);
	await expect(items(page)).toHaveCount(0);
});

test('page 3 of the 130-item collection has 10 items', async ({ page, context }) => {
	await asUser(context, 3);
	await page.goto('/disclens/collection?page=3');
	await expect(items(page)).toHaveCount(10);
	const nav = page.getByRole('navigation', { name: 'Paginação' });
	await expect(nav).toContainText('Página 3 de 3');
	await expect(nav.getByRole('link', { name: 'Anterior' })).toHaveAttribute('href', /page=2/);
	await expect(nav.getByRole('link', { name: 'Próxima' })).toHaveCount(0);
	const prev = await nav.getByRole('link', { name: 'Anterior' }).boundingBox();
	expect(prev!.height).toBeGreaterThanOrEqual(44);
});

test('pagination links preserve the filters', async ({ page, context }) => {
	await asUser(context, 3);
	await page.goto('/disclens/collection?q=a');
	const next = page.getByRole('navigation', { name: 'Paginação' }).getByRole('link', { name: 'Próxima' });
	await expect(next).toHaveAttribute('href', /q=a/);
	await expect(next).toHaveAttribute('href', /page=2/);
});

test('page past the end falls back to the last page', async ({ page, context }) => {
	await asUser(context, 3);
	await page.goto('/disclens/collection?page=99');
	await expect(items(page)).toHaveCount(10);
	await expect(page.getByRole('navigation', { name: 'Paginação' })).toContainText('Página 3 de 3');
});

test('view toggle switches to list and is remembered', async ({ page }) => {
	await page.goto('/disclens/collection');
	await expect(page.getByTestId('release-grid')).toBeVisible();
	await page.locator('html[data-hydrated]').waitFor();
	await page.getByRole('button', { name: 'Lista' }).click();
	await expect(page.getByTestId('release-list')).toBeVisible();
	await expect(items(page)).toHaveCount(60);
	await page.reload();
	await expect(page.getByTestId('release-list')).toBeVisible();
	expect(await page.evaluate(() => localStorage.getItem('dl_collection_view'))).toBe('list');
});

for (const view of ['grid', 'list'] as const) {
	test(`390px collection (${view}): no horizontal scroll, long title rendered`, async ({ page }) => {
		await page.setViewportSize({ width: 390, height: 844 });
		await setView(page, view);
		await page.goto('/disclens/collection');
		const long = items(page).filter({ hasText: LONG_TITLE_START });
		await expect(long).toHaveCount(1);
		await long.scrollIntoViewIfNeeded();
		await expect(long).toBeVisible();
		expect(await noHorizontalScroll(page)).toBe(true);
	});
}

test('grid is 2 columns at 390px', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto('/disclens/collection');
	const cols = await page
		.getByTestId('release-grid')
		.evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length);
	expect(cols).toBe(2);
});

test('list rows have no dangling separators or placeholder text', async ({ page }) => {
	await setView(page, 'list');
	await page.goto('/disclens/collection');
	await expect(items(page)).toHaveCount(60);
	const text = await page.getByTestId('release-list').innerText();
	expect(text).not.toMatch(/NaN|undefined|null/);
	for (const line of text.split('\n')) {
		expect(line).not.toMatch(/·\s*·|^\s*·|·\s*$/);
	}
});

test('wantlist shows 12 rows with prices, copies and a dash when unknown', async ({ page }) => {
	await page.goto('/disclens/wantlist');
	await expect(page.getByRole('heading', { level: 1 })).toContainText('12');
	await expect(items(page)).toHaveCount(12);
	const list = page.getByTestId('release-list');
	await expect(list).toContainText('R$');
	await expect(list).toContainText('5 à venda');
	await expect(list).toContainText('—');
});

test('390px wantlist has no horizontal scroll', async ({ page }) => {
	await page.setViewportSize({ width: 390, height: 844 });
	await page.goto('/disclens/wantlist');
	await expect(items(page)).toHaveCount(12);
	expect(await noHorizontalScroll(page)).toBe(true);
});

test('empty wantlist shows the empty state', async ({ page, context }) => {
	await asUser(context, 2);
	await page.goto('/disclens/wantlist');
	await expect(page.getByRole('heading', { name: 'Sua wantlist está vazia' })).toBeVisible();
	await expect(items(page)).toHaveCount(0);
});

test('english collection uses English labels', async ({ page }) => {
	await page.goto('/disclens/en/collection?decade=1970');
	await expect(page.getByRole('heading', { level: 1 })).toContainText(/\d+ of 60/);
	await expect(page.getByRole('link', { name: 'Clear filters' })).toBeVisible();
});
