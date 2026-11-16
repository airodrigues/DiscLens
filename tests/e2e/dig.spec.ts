import { execSync } from 'node:child_process';
import { expect, test, type Page } from '@playwright/test';

// Mock mode, seed user 1 (BRL): its collection is releases 1001..1060 and its wantlist 2001..2012. The
// search fixtures are built around that data (see src/lib/server/discogs/fixtures/search.json). Opening a
// release stores its price in release_prices; the suite runs with one worker, so afterAll re-runs the seed
// to restore the seed state and no other spec ever sees the rows written here.
test.use({ viewport: { width: 390, height: 844 } });

test.afterAll(() => {
	// stdio is inherited so a failing seed shows its output; execSync throws on a non-zero exit.
	execSync('npm run db:seed:local', { stdio: 'inherit' });
});

async function open(page: Page) {
	await page.goto('/disclens/dig');
	await expect(page.getByTestId('dig-input')).toBeVisible();
}

async function search(page: Page, term: string) {
	await page.getByTestId('dig-input').fill(term);
}

const noHorizontalScroll = (page: Page) =>
	page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

test('idle screen: hint, 52px search field and camera button, no horizontal scroll', async ({ page }) => {
	await open(page);
	await expect(page.getByRole('heading', { level: 1, name: 'Garimpo' })).toBeVisible();
	await expect(page.getByTestId('dig-hint')).toHaveText(
		'Busque um disco, uma música ou leia o código de barras para saber se você já tem.'
	);
	const field = await page.getByTestId('dig-input').locator('xpath=ancestor::label').boundingBox();
	const camera = await page.getByRole('button', { name: 'Ler código de barras com a câmera' }).boundingBox();
	expect(field!.height).toBeGreaterThanOrEqual(52);
	expect(camera!.height).toBeGreaterThanOrEqual(52);
	expect(camera!.width).toBeGreaterThanOrEqual(52);
	await expect(page.getByTestId('dig-input')).toHaveAttribute('inputmode', 'search');
	await expect(page.getByTestId('dig-input')).toHaveAttribute('enterkeyhint', 'search');
	expect(await noHorizontalScroll(page)).toBe(true);
});

test('(a) first result on the wantlist: band, price and copies for sale', async ({ page }) => {
	await open(page);
	await search(page, 'kilo kane'); // debounced: no Enter needed
	const banner = page.getByTestId('main-banner');
	await expect(banner).toContainText('Está na sua wantlist');
	await expect(page.getByTestId('main-price')).toHaveText('R$ 82,00');
	await expect(page.getByTestId('main-for-sale')).toHaveText('5');
	await expect(page.getByRole('heading', { name: 'Outros resultados' })).toBeVisible();
	expect(await page.getByTestId('result-item').count()).toBe(2);
	expect(await noHorizontalScroll(page)).toBe(true);
	for (const item of await page.getByTestId('result-item').all()) {
		expect((await item.boundingBox())!.height).toBeGreaterThanOrEqual(44);
	}
});

test('(b) first result in the collection, with other editions', async ({ page }) => {
	await open(page);
	await search(page, 'golden orchestra');
	await expect(page.getByTestId('main-banner')).toContainText('Já tenho');
	await expect(page.getByTestId('main-price')).toHaveText('R$ 210,00');
	const versions = page.getByTestId('other-versions');
	await expect(page.getByRole('heading', { name: 'Outras edições' })).toBeVisible();
	// Exact matches only: "you have another pressing" would be noise next to a record that is owned.
	await expect(versions.getByText('Você tem outra edição')).toHaveCount(0);
	await expect(versions.getByRole('listitem')).not.toHaveCount(0);
	// Promoting a secondary result: it becomes the main one and the page scrolls to the top.
	await page.getByTestId('result-item').filter({ hasText: 'Golden Orchestra Live' }).click();
	await expect(page.getByTestId('main-result')).toContainText('Golden Orchestra Live');
	await expect(page.getByTestId('main-price')).toHaveText('R$ 120,00');
	await expect(page.getByTestId('main-banner')).toHaveCount(0);
	expect(await page.evaluate(() => window.scrollY)).toBe(0);
	// The previous main result moved down into the list.
	await expect(page.getByTestId('result-item').filter({ hasText: 'Golden Orchestra' }).first()).toBeVisible();
});

test('(c) another pressing of a record in the collection: have-other banner', async ({ page }) => {
	await open(page);
	await search(page, 'electric harbor');
	await expect(page.getByTestId('main-banner')).toContainText('Você tem outra edição');
	await expect(page.getByTestId('other-versions').getByText('Já tenho')).toBeVisible();
});

test('(d) no results shows the empty state', async ({ page }) => {
	await open(page);
	await search(page, 'zzzz nothing');
	await expect(page.getByTestId('dig-none')).toContainText('Nenhum disco encontrado');
});

test('(e) a barcode query', async ({ page }) => {
	await open(page);
	await search(page, '7891234567895');
	await expect(page.getByTestId('main-result')).toContainText('Paper Letters');
	await expect(page.getByTestId('main-result')).toContainText('Dona Marta');
	await expect(page.getByTestId('main-price')).toHaveText('—');
	await expect(page.getByTestId('main-for-sale')).toHaveText('0');
});

test('an injected 500 shows the error and "Tentar de novo" repeats the request', async ({ page }) => {
	// The browser calls Discogs itself (here the local mock path): fail that call.
	await page.route('**/__mock/discogs/database/search*', (route) => route.fulfill({ status: 500, body: '{}' }));
	await open(page);
	await search(page, 'golden orchestra');
	await expect(page.getByTestId('dig-error')).toContainText('Discogs não respondeu. Tente de novo.');
	const retry = page.getByRole('button', { name: 'Tentar de novo' });
	await expect(retry).toBeVisible();
	expect((await retry.boundingBox())!.height).toBeGreaterThanOrEqual(44);
	await page.unroute('**/__mock/discogs/database/search*');
	await retry.click();
	await expect(page.getByTestId('main-banner')).toContainText('Já tenho');
	await expect(page.getByTestId('dig-error')).toHaveCount(0);
});

test('a failing release call keeps the result list and offers a retry', async ({ page }) => {
	await page.route('**/__mock/discogs/releases/*', (route) => route.fulfill({ status: 500, body: '{}' }));
	await open(page);
	await search(page, 'kilo kane');
	await expect(page.getByTestId('dig-release-error')).toBeVisible();
	await expect(page.getByTestId('result-item')).toHaveCount(2);
	await page.unroute('**/__mock/discogs/releases/*');
	await page.getByRole('button', { name: 'Tentar de novo' }).click();
	await expect(page.getByTestId('main-banner')).toContainText('Está na sua wantlist');
});

test('a slow older response never overwrites a newer search', async ({ page }) => {
	await page.route('**/__mock/discogs/database/search*', async (route) => {
		if (route.request().url().includes('kilo')) await new Promise((r) => setTimeout(r, 1500));
		await route.continue();
	});
	await open(page);
	await search(page, 'kilo kane');
	await page.waitForTimeout(500); // the slow request is in flight
	await search(page, 'electric harbor');
	await expect(page.getByTestId('main-banner')).toContainText('Você tem outra edição');
	await page.waitForTimeout(1500);
	await expect(page.getByTestId('main-result')).toContainText('Electric Harbor');
	await expect(page.getByTestId('main-result')).not.toContainText('Broken Garden');
});

test('scanner without a camera falls back to typing the barcode', async ({ page }) => {
	await open(page);
	const camera = page.getByRole('button', { name: 'Ler código de barras com a câmera' });
	await camera.click();
	const dialog = page.getByRole('dialog', { name: 'Ler código de barras' });
	await expect(dialog).toBeVisible();
	await expect(page.getByTestId('scanner-unavailable')).toBeVisible();
	// Invalid code: stays open with a message.
	await page.getByTestId('scanner-manual').fill('123');
	await dialog.getByRole('button', { name: 'Buscar' }).click();
	await expect(dialog.getByRole('alert')).toHaveText('Digite de 8 a 14 números.');
	await page.getByTestId('scanner-manual').fill('7891234567895');
	await page.keyboard.press('Enter');
	await expect(dialog).toHaveCount(0);
	await expect(page.getByTestId('dig-input')).toHaveValue('7891234567895');
	await expect(page.getByTestId('main-result')).toContainText('Paper Letters');
	await expect(camera).toBeFocused();
});

test('Escape closes the scanner and returns focus to the camera button', async ({ page }) => {
	await open(page);
	const camera = page.getByRole('button', { name: 'Ler código de barras com a câmera' });
	await camera.click();
	await expect(page.getByRole('dialog')).toBeVisible();
	// Focus stays inside the overlay.
	for (let i = 0; i < 4; i++) {
		await page.keyboard.press('Tab');
		expect(await page.evaluate(() => !!document.activeElement?.closest('[role="dialog"]'))).toBe(true);
	}
	await page.keyboard.press('Escape');
	await expect(page.getByRole('dialog')).toHaveCount(0);
	await expect(camera).toBeFocused();
});

test('at 1440px the Garimpo heading has the same size as the wantlist heading', async ({ page }) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	const size = (p: Page) => p.getByRole('heading', { level: 1 }).evaluate((h) => getComputedStyle(h).fontSize);
	await page.goto('/disclens/wantlist');
	const wantlist = await size(page);
	await open(page);
	expect(wantlist).toBe('56px');
	expect(await size(page)).toBe(wantlist);
});

test('a long price keeps its cents and stays inside its column at 390px', async ({ page }) => {
	await open(page);
	await search(page, 'rare pressing');
	const price = page.getByTestId('main-price');
	await expect(price).toHaveText(/^R\$\s1\.234,50$/);
	const fits = await price.evaluate((el) => {
		const column = el.parentElement!.getBoundingClientRect();
		const box = el.getBoundingClientRect();
		const style = getComputedStyle(el);
		return {
			inside: box.right <= column.right + 0.5 && box.left >= column.left - 0.5,
			noOverflow: el.scrollWidth <= el.clientWidth,
			size: style.fontSize,
			nowrap: style.whiteSpace
		};
	});
	expect(fits).toEqual({ inside: true, noOverflow: true, size: '26px', nowrap: 'nowrap' });
	expect(await noHorizontalScroll(page)).toBe(true);
});

test('tapping an other-edition row promotes it to the main result and keeps the results list', async ({ page }) => {
	await open(page);
	await search(page, 'golden orchestra');
	await expect(page.getByTestId('main-banner')).toContainText('Já tenho');
	await expect(page.getByTestId('main-price')).toHaveText('R$ 210,00');
	const items = await page.getByTestId('result-item').count();
	const row = page.getByTestId('other-versions').getByRole('button').nth(1);
	expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44);
	await row.scrollIntoViewIfNeeded();
	await row.click();
	await expect(page.getByTestId('main-price')).toHaveText('R$ 390,00');
	await expect(page.getByTestId('main-banner')).toContainText('Você tem outra edição');
	await expect(page.getByTestId('main-result')).toContainText('Golden Orchestra');
	expect(await page.evaluate(() => window.scrollY)).toBe(0);
	expect(await page.getByTestId('result-item').count()).toBeGreaterThanOrEqual(items - 1);
	await expect(page.getByTestId('result-item').first()).toBeVisible();
});

test('a nine-character price keeps 32px and fits its column at 390px', async ({ page }) => {
	// Tabular numerals make every digit the same width, so R$ 210,00 measures like R$ 999,99.
	await open(page);
	await search(page, 'golden orchestra');
	const price = page.getByTestId('main-price');
	await expect(price).toHaveText('R$ 210,00');
	const fit = await price.evaluate((el) => {
		const column = el.parentElement!.getBoundingClientRect();
		const range = document.createRange();
		range.selectNodeContents(el);
		const text = range.getBoundingClientRect();
		return { size: getComputedStyle(el).fontSize, inside: text.right <= column.right && text.width <= column.width };
	});
	expect(fit).toEqual({ size: '32px', inside: true });
});

test('at 1440px the Garimpo column starts at the same left edge as the wantlist', async ({ page }) => {
	await page.setViewportSize({ width: 1440, height: 900 });
	const left = (p: Page) => p.getByRole('heading', { level: 1 }).evaluate((h) => h.getBoundingClientRect().left);
	await page.goto('/disclens/wantlist');
	const wantlist = await left(page);
	await open(page);
	expect(await left(page)).toBe(wantlist);
});

test('the main result shows a full-width band for every match state', async ({ page }) => {
	await open(page);
	const states: Array<[string, string, string]> = [
		['kilo kane', 'Está na sua wantlist', 'rgb(255, 200, 61)'],
		['golden orchestra', 'Já tenho', 'rgb(241, 237, 228)'],
		['electric harbor', 'Você tem outra edição', 'rgba(0, 0, 0, 0)'],
		['distant horizon', 'Outra edição na wantlist', 'rgba(0, 0, 0, 0)']
	];
	const heights: number[] = [];
	for (const [term, text, background] of states) {
		await search(page, term);
		const banner = page.getByTestId('main-banner');
		await expect(banner).toContainText(text);
		const box = await banner.locator('> *').first().evaluate((el) => {
			const column = el.closest('section')!.getBoundingClientRect();
			const r = el.getBoundingClientRect();
			return { width: r.width, height: r.height, column: column.width, bg: getComputedStyle(el).backgroundColor, display: getComputedStyle(el).display };
		});
		expect(Math.abs(box.width - box.column), term).toBeLessThanOrEqual(1);
		expect(box.bg, term).toBe(background);
		expect(box.display).toBe('flex');
		heights.push(box.height);
	}
	// Filled and outlined bands have the same height.
	for (const h of heights) expect(Math.abs(h - heights[0])).toBeLessThanOrEqual(0.5);
});

test('a five-digit price stays inside its column at 390px', async ({ page }) => {
	await open(page);
	await search(page, 'grail pressing');
	const price = page.getByTestId('main-price');
	await expect(price).toHaveText(/^R\$\s12\.345,00$/);
	const fit = await price.evaluate((el) => {
		const column = el.parentElement!.getBoundingClientRect();
		const range = document.createRange();
		range.selectNodeContents(el);
		const text = range.getBoundingClientRect();
		return { size: getComputedStyle(el).fontSize, inside: text.right <= column.right + 0.5 && el.scrollWidth <= el.clientWidth };
	});
	expect(fit).toEqual({ size: '22px', inside: true });
	expect(await noHorizontalScroll(page)).toBe(true);
});

test('a release left open for six hours swaps its price for "atualizando…" and is fetched again', async ({ page }) => {
	await page.clock.install({ time: new Date() });
	let blockRefresh = true;
	let releaseCalls = 0;
	await page.route('**/__mock/discogs/releases/*', async (route) => {
		releaseCalls++;
		if (releaseCalls > 1 && blockRefresh) return route.abort();
		await route.continue();
	});
	await open(page);
	await search(page, 'kilo kane');
	await expect(page.getByTestId('main-price')).toHaveText('R$ 82,00');
	await expect(page.getByTestId('price-updating')).toHaveCount(0);
	await page.clock.fastForward('05:50:00');
	await expect(page.getByTestId('main-price')).toHaveText('R$ 82,00');
	// Past six hours: never the number, and the refresh (blocked here) leaves "updating…" on screen.
	await page.clock.fastForward('00:20:00');
	await expect(page.getByTestId('price-updating')).toHaveText('atualizando…');
	await expect(page.getByTestId('main-price')).toHaveCount(0);
	await expect(page.getByTestId('main-for-sale')).toHaveCount(0);
	await expect.poll(() => releaseCalls).toBe(2);
});

test('the stale detail is fetched again and shows the new price when the network answers', async ({ page }) => {
	await page.clock.install({ time: new Date() });
	await open(page);
	await search(page, 'kilo kane');
	await expect(page.getByTestId('main-price')).toHaveText('R$ 82,00');
	await page.clock.fastForward('06:05:00');
	await expect(page.getByTestId('main-price')).toHaveText('R$ 82,00');
	await expect(page.getByTestId('price-updating')).toHaveCount(0);
});

test('an aborted Discogs release call shows the rate-limited message and keeps the result list', async ({ page }) => {
	// A Discogs 429 arrives without CORS headers, so the browser sees a network error: an abort is the same thing.
	await page.route('**/__mock/discogs/releases/*', (route) => route.abort());
	// The public probe (the API root) fails too: a Discogs 429 is a network error all the way. With the root answering, a failed call reads as a revoked token (401).
	await page.route('**/__mock/discogs/', (route) => route.abort());
	await open(page);
	await search(page, 'kilo kane');
	await expect(page.getByTestId('dig-release-error')).toContainText('O Discogs está limitando as chamadas');
	await expect(page.getByTestId('result-item')).toHaveCount(2);
});

test('an aborted Discogs search shows the rate-limited message', async ({ page }) => {
	await page.route('**/__mock/discogs/database/search*', (route) => route.abort());
	// The public probe (the API root) fails too: a Discogs 429 is a network error all the way. With the root answering, a failed call reads as a revoked token (401).
	await page.route('**/__mock/discogs/', (route) => route.abort());
	await open(page);
	await search(page, 'golden orchestra');
	await expect(page.getByTestId('dig-error')).toContainText('O Discogs está limitando as chamadas');
});

test('the browser, not the server, fetches from Discogs: search and release go to the mock path and the match is posted', async ({ page }) => {
	const seen: string[] = [];
	page.on('request', (r) => {
		const u = new URL(r.url());
		if (/__mock\/discogs|api\/(discogs\/sign|search\/match|release\/\d+\/match)/.test(u.pathname)) seen.push(`${r.method()} ${u.pathname.replace('/disclens', '')}`);
	});
	await open(page);
	await search(page, 'golden orchestra');
	await expect(page.getByTestId('main-price')).toHaveText('R$ 210,00');
	expect(seen).toContain('GET /__mock/discogs/database/search');
	expect(seen).toContain('POST /api/search/match');
	expect(seen.filter((x) => x === 'POST /api/discogs/sign').length).toBeGreaterThanOrEqual(3);
	expect(seen.some((x) => /^POST \/api\/release\/\d+\/match$/.test(x))).toBe(true);
	expect(seen.some((x) => /^GET \/__mock\/discogs\/releases\/\d+$/.test(x))).toBe(true);
});
