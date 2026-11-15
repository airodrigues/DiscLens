import { expect, test, type Page } from '@playwright/test';
import en from '../../messages/en.json' with { type: 'json' };
import pt from '../../messages/pt.json' with { type: 'json' };

// Walks the seven screens under /en/ and fails when a Portuguese UI string shows up. The 20 strings are the most
// visible ones (navigation, headings, buttons, labels); each must differ between the two languages, otherwise it
// could not tell them apart.
const COMMON_KEYS = [
	'nav_main',
	'nav_dashboard',
	'nav_collection',
	'nav_deals',
	'nav_dig',
	'nav_stats',
	'nav_settings',
	'sync_button',
	'sync_never',
	'sync_done',
	'settings_sign_out',
	'language',
	'filter_apply',
	'filter_clear',
	'dash_by_decade',
	'dash_by_genre',
	'dash_formats',
	'dash_deals_all',
	'dash_pick_again',
	'landing_login'
] as const;

const ptText = pt as Record<string, string>;
const enText = en as Record<string, string>;

test('the 20 Portuguese probe strings are all different from their English text', () => {
	expect(COMMON_KEYS).toHaveLength(20);
	for (const key of COMMON_KEYS) expect(ptText[key], key).not.toBe(enText[key]);
});

/** Visible and hidden text of the document plus the text-bearing attributes (aria-label, placeholder, title, alt). */
async function pageStrings(page: Page): Promise<string> {
	return page.evaluate(() => {
		const root = document.documentElement.cloneNode(true) as HTMLElement;
		root.querySelectorAll('script, style').forEach((node) => node.remove());
		const parts = [root.textContent ?? ''];
		root.querySelectorAll('[aria-label], [placeholder], [title], [alt]').forEach((el) => {
			for (const attr of ['aria-label', 'placeholder', 'title', 'alt']) {
				const value = el.getAttribute(attr);
				if (value) parts.push(value);
			}
		});
		return parts.join('\n');
	});
}

const SCREENS = ['dashboard', 'collection', 'wantlist', 'deals', 'dig', 'settings'];

for (const [width, height] of [
	[1280, 800],
	[390, 844]
]) {
	test.describe(`no Portuguese UI text under /en/ (${width}px)`, () => {
		test.use({ viewport: { width, height } });

		for (const screen of SCREENS) {
			test(`/en/${screen}`, async ({ page }) => {
				await page.goto(`/disclens/en/${screen}`);
				await expect(page.locator('html')).toHaveAttribute('lang', 'en');
				await expect(page.locator('html')).toHaveAttribute('data-hydrated', '');
				const text = await pageStrings(page);
				const found = COMMON_KEYS.filter((key) => text.includes(ptText[key]));
				expect(found.map((key) => `${key}: ${ptText[key]}`)).toEqual([]);
			});
		}

		test('/en (landing page, signed out)', async ({ page, context, baseURL }) => {
			await context.addCookies([{ name: 'dl_dev_user', value: '0', url: baseURL! }]);
			await page.goto('/disclens/en');
			await expect(page.getByRole('link', { name: enText.landing_login })).toBeVisible();
			const text = await pageStrings(page);
			const found = COMMON_KEYS.filter((key) => text.includes(ptText[key]));
			expect(found.map((key) => `${key}: ${ptText[key]}`)).toEqual([]);
		});
	});
}

test('switching language sets only dl_locale scoped to /disclens', async ({ page, context }) => {
	await page.goto('/disclens/settings');
	await expect(page.locator('html')).toHaveAttribute('data-hydrated', '');
	await page.getByTestId('settings-language').getByRole('link', { name: 'en', exact: true }).click();
	await expect(page).toHaveURL(/\/disclens\/en\/settings/);
	const cookies = await context.cookies();
	const locale = cookies.find((c) => c.name === 'dl_locale');
	expect(locale?.value).toBe('en');
	expect(locale?.path).toBe('/disclens');
	expect(locale?.sameSite).toBe('Lax');
	expect(cookies.some((c) => c.name === 'PARAGLIDE_LOCALE')).toBe(false);
	expect(cookies.filter((c) => c.path === '/')).toEqual([]);
});
