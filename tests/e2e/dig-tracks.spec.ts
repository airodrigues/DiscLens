import { execSync } from 'node:child_process';
import { expect, test, type Page } from '@playwright/test';
import { trackSearchUrl } from '../../src/lib/discogs-links';

// Mock mode. Song search in the Garimpo: seed user 1 owns release 1001 (which has the track "Lua de Março" stored) and
// wants 2001 (same track); the mock Discogs answers the term "lua de marco" with 60 results over two pages of 50 (see
// src/lib/server/discogs/fixtures/search.json, "tracks"). Opening a release stores its price, so afterAll re-seeds.
test.use({ viewport: { width: 390, height: 844 } });

test.afterAll(() => {
	execSync('npm run db:seed:local', { stdio: 'inherit' });
});

const TERM = 'lua de marco';
const SEARCH_URL = '**/__mock/discogs/database/search*';

async function open(page: Page) {
	await page.goto('/disclens/dig');
	await expect(page.getByTestId('dig-track-input')).toBeVisible();
}

const asUser = (page: Page, id: number) =>
	page.context().addCookies([{ name: 'dl_dev_user', value: String(id), domain: 'localhost', path: '/' }]);

const song = (page: Page, term: string) => page.getByTestId('dig-track-input').fill(term);

const discogsRows = (page: Page) => page.getByTestId('track-discogs').getByTestId('track-discogs-item');

/** The release ids of the Discogs rows, read from each row's "Ver no Discogs" link. */
async function discogsIds(page: Page): Promise<string[]> {
	return page
		.getByTestId('track-discogs')
		.getByRole('link', { name: 'Ver no Discogs' })
		.evaluateAll((links) => links.map((a) => (a as HTMLAnchorElement).href.split('/release/')[1]));
}

const noHorizontalScroll = (page: Page) =>
	page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

test('song field: 52px, music icon label, and the new hint', async ({ page }) => {
	await open(page);
	await expect(page.getByTestId('dig-hint')).toHaveText(
		'Busque um disco, uma música ou leia o código de barras para saber se você já tem.'
	);
	const field = await page.getByTestId('dig-track-input').locator('xpath=ancestor::label').boundingBox();
	expect(field!.height).toBeGreaterThanOrEqual(52);
	await expect(page.getByRole('searchbox', { name: 'Buscar pelo nome da música' })).toBeVisible();
	await expect(page.getByRole('search', { name: 'Buscar pelo nome da música' })).toBeVisible();
	expect(await noHorizontalScroll(page)).toBe(true);
});

test('a song shows "Na sua coleção" and "No Discogs", with cover marks and tags, and loads more', async ({ page }) => {
	await open(page);
	await song(page, TERM);

	const local = page.getByTestId('track-local');
	await expect(local.getByRole('heading', { name: /Na sua coleção/ })).toBeVisible();
	const localRows = local.getByTestId('track-local-item');
	await expect(localRows).toHaveCount(2);
	await expect(localRows.nth(0)).toContainText(/já tenho/i);
	await expect(localRows.nth(1)).toContainText(/está na sua wantlist/i);
	await expect(localRows.nth(0).getByTestId('cover-mark')).toBeVisible();
	await expect(localRows.nth(1).getByTestId('cover-mark')).toBeVisible();
	await expect(localRows.nth(0).getByTestId('cover-mark')).toHaveAttribute('aria-hidden', 'true');

	const discogs = page.getByTestId('track-discogs');
	await expect(discogs.getByRole('heading', { name: /No Discogs/ })).toContainText('60 prensagens');
	const first = await discogsRows(page).count();
	expect(first).toBeGreaterThan(0);
	expect(first).toBeLessThan(50); // pressings of one master are folded
	await expect(discogsRows(page).filter({ hasText: /já tenho/i }).first()).toBeVisible();
	await expect(discogsRows(page).filter({ hasText: /está na sua wantlist/i }).first()).toBeVisible();
	await expect(discogsRows(page).filter({ hasText: /você tem outra edição/i }).first()).toBeVisible();
	await expect(discogs.getByTestId('cover-mark').first()).toBeVisible();

	const more = page.getByRole('button', { name: 'Carregar mais' });
	expect((await more.boundingBox())!.height).toBeGreaterThanOrEqual(44);
	await more.click();
	await expect(more).toHaveCount(0);
	expect(await discogsRows(page).count()).toBeGreaterThan(first);
	const ids = await discogsIds(page);
	expect(new Set(ids).size).toBe(ids.length);
	expect(await noHorizontalScroll(page)).toBe(true);
	for (const row of await discogsRows(page).all()) {
		expect((await row.boundingBox())!.height).toBeGreaterThanOrEqual(44);
	}
});

test('attribution under the Discogs list links to the Discogs search for the term', async ({ page }) => {
	await open(page);
	await song(page, TERM);
	await expect(discogsRows(page).first()).toBeVisible();
	const attribution = page.getByTestId('track-discogs').getByRole('link', { name: 'Dados fornecidos pelo Discogs' });
	await expect(attribution).toHaveAttribute('href', trackSearchUrl(TERM));
});

test('typing in one field clears the other', async ({ page }) => {
	await open(page);
	await page.getByTestId('dig-input').fill('kilo kane');
	await expect(page.getByTestId('main-banner')).toContainText('Está na sua wantlist');
	await song(page, TERM);
	await expect(page.getByTestId('dig-input')).toHaveValue('');
	await expect(page.getByTestId('track-local')).toBeVisible();
	await expect(page.getByTestId('main-result')).toHaveCount(0);
	await page.getByTestId('dig-input').fill('kilo kane');
	await expect(page.getByTestId('dig-track-input')).toHaveValue('');
	await expect(page.getByTestId('track-discogs')).toHaveCount(0);
	await expect(page.getByTestId('main-banner')).toContainText('Está na sua wantlist');
});

test('a slow page 2 never lands on a newer song search, and the button is disabled while loading', async ({ page }) => {
	let delayed = false;
	await page.route(SEARCH_URL, async (route) => {
		if (route.request().url().includes('page=2') && !delayed) {
			delayed = true;
			await new Promise((r) => setTimeout(r, 1500));
		}
		await route.continue();
	});
	await open(page);
	await song(page, TERM);
	await expect(discogsRows(page).first()).toBeVisible();
	const more = page.getByRole('button', { name: 'Carregar mais' });
	await more.click();
	await expect(more).toBeDisabled();
	await song(page, `${TERM} x`); // a newer search while page 2 is in flight
	await expect(page.getByTestId('track-discogs').getByRole('heading', { name: /No Discogs/ })).toContainText('60 prensagens');
	await expect(discogsRows(page).first()).toBeVisible();
	const count = await discogsRows(page).count();
	await page.waitForTimeout(1800);
	expect(await discogsRows(page).count()).toBe(count); // page 2 of the old search was dropped
	const ids = await discogsIds(page);
	expect(new Set(ids).size).toBe(ids.length);
});

test('opening a row shows the detail and hides the lists; "Voltar" restores them without a new Discogs search', async ({ page }) => {
	let searches = 0;
	page.on('request', (req) => {
		if (req.url().includes('/__mock/discogs/database/search')) searches++;
	});
	await open(page);
	await song(page, TERM);
	await expect(discogsRows(page).first()).toBeVisible();
	await expect(page.getByTestId('track-local-item')).toHaveCount(2);
	const before = await discogsRows(page).count();
	const searchesBefore = searches;
	expect(searchesBefore).toBe(1);

	await discogsRows(page).filter({ hasText: /está na sua wantlist/i }).first().getByRole('button').click();
	await expect(page.getByTestId('main-price')).toHaveText('R$ 82,00');
	// The pressed row is gone: the keyboard lands on "Voltar".
	await expect(page.getByTestId('track-back')).toBeFocused();
	await expect(page.getByTestId('track-discogs')).toHaveCount(0);
	await expect(page.getByTestId('track-local')).toHaveCount(0);

	await page.getByRole('button', { name: 'Voltar aos resultados da música' }).click();
	await expect(page.getByTestId('track-local-item')).toHaveCount(2);
	await expect(discogsRows(page)).toHaveCount(before);
	await expect(page.getByTestId('main-price')).toHaveCount(0);
	expect(searches).toBe(searchesBefore);
	// The opened row's button has focus again.
	await expect(discogsRows(page).filter({ hasText: /está na sua wantlist/i }).first().getByRole('button')).toBeFocused();
});

test('user 3 (collection half read): the reading line shows and an unmatched song says so', async ({ page }) => {
	await asUser(page, 3);
	await open(page);
	await song(page, TERM);
	const local = page.getByTestId('track-local');
	await expect(local).toContainText(/lendo as faixas da sua coleção · \d+ de 130/);
	await expect(local).toContainText('Nenhum disco seu tem essa música.');
	await expect(local.getByTestId('track-local-item')).toHaveCount(0);
});

test('user 2 (empty library): no "Na sua coleção" section', async ({ page }) => {
	await asUser(page, 2);
	await open(page);
	await song(page, TERM);
	await expect(discogsRows(page).first()).toBeVisible();
	await expect(page.getByTestId('track-local')).toHaveCount(0);
});

test('offline: the song field says it needs a connection', async ({ page, context }) => {
	await open(page);
	await context.setOffline(true);
	await song(page, TERM);
	await expect(page.getByTestId('dig-track-offline')).toContainText('A busca por música precisa de conexão.');
	await expect(page.getByTestId('track-discogs')).toHaveCount(0);
});

test('a Discogs 500 on the song search shows the error and a retry; the local section stays', async ({ page }) => {
	await page.route(SEARCH_URL, (route) => route.fulfill({ status: 500, body: '{}' }));
	await open(page);
	await song(page, TERM);
	await expect(page.getByTestId('dig-error')).toContainText('Discogs não respondeu. Tente de novo.');
	await expect(page.getByTestId('track-local-item')).toHaveCount(2);
	// The local rows still carry Discogs data: the attribution shows although the Discogs list failed.
	await expect(page.getByRole('link', { name: 'Dados fornecidos pelo Discogs' })).toHaveAttribute('href', trackSearchUrl(TERM));
	await page.unroute(SEARCH_URL);
	await page.getByTestId('dig-error').getByRole('button', { name: 'Tentar de novo' }).click();
	await expect(discogsRows(page).first()).toBeVisible();
	await expect(page.getByTestId('dig-error')).toHaveCount(0);
});

test('a failed page 2 keeps the loaded rows, shows an error and retries that page', async ({ page }) => {
	let fail = true;
	await page.route(SEARCH_URL, (route) => {
		if (fail && route.request().url().includes('page=2')) return route.abort();
		return route.continue();
	});
	await open(page);
	await song(page, TERM);
	await expect(discogsRows(page).first()).toBeVisible();
	const first = await discogsRows(page).count();
	const more = page.getByRole('button', { name: 'Carregar mais' });
	await more.click();
	await expect(page.getByTestId('track-more-error')).toBeVisible();
	await expect(discogsRows(page)).toHaveCount(first);
	await expect(page.getByTestId('dig-track-offline')).toHaveCount(0);
	fail = false;
	await more.click();
	await expect(more).toHaveCount(0);
	expect(await discogsRows(page).count()).toBeGreaterThan(first);
	await expect(page.getByTestId('track-more-error')).toHaveCount(0);
});

test('one section offline keeps the other: the Discogs match call fails, "Na sua coleção" stays, retry restores', async ({ page }) => {
	const MATCH = '**/api/search/match';
	await page.route(MATCH, (route) => route.abort());
	await open(page);
	await song(page, TERM);
	await expect(page.getByTestId('track-local-item')).toHaveCount(2);
	const line = page.getByTestId('track-discogs').getByTestId('dig-track-offline');
	await expect(line).toContainText('A busca por música precisa de conexão.');
	await expect(page.getByTestId('dig-track-offline')).toHaveCount(1); // not the whole-screen notice
	await page.unroute(MATCH);
	await line.getByRole('button', { name: 'Tentar de novo' }).click();
	await expect(discogsRows(page).first()).toBeVisible();
	await expect(page.getByTestId('dig-track-offline')).toHaveCount(0);
	await expect(page.getByTestId('track-local-item')).toHaveCount(2);
});
