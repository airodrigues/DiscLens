import { expect, test, type BrowserContext, type Page } from '@playwright/test';

// Accessibility and states sweep. The webServer runs with DEV_USER_ID=1 (user "demo"); seed user 2 ("empty") has
// no collection and no wantlist, seed user 3 ("big") has a large collection. The cookie below picks the user.
const SCREENS = ['dashboard', 'collection', 'wantlist', 'deals', 'dig', 'settings'];

const asUser = (context: BrowserContext, baseURL: string | undefined, id: number) =>
	context.addCookies([{ name: 'dl_dev_user', value: String(id), url: baseURL! }]);

const h1Count = (page: Page) => page.locator('h1').count();

test.describe('exactly one <h1> in every state', () => {
	test('the empty user (seed user 2): dashboard, collection, wantlist and deals', async ({ page, context, baseURL }) => {
		await asUser(context, baseURL, 2);
		for (const screen of ['dashboard', 'collection', 'wantlist', 'deals']) {
			await page.goto(`/disclens/en/${screen}`);
			await expect(page.getByRole('heading', { level: 2 }).first()).toBeVisible(); // the empty state is showing
			expect(await h1Count(page), screen).toBe(1);
		}
	});

	test('all screens with data, in both languages', async ({ page }) => {
		for (const prefix of ['', '/en']) {
			for (const screen of SCREENS) {
				await page.goto(`/disclens${prefix}/${screen}`);
				expect(await h1Count(page), `${prefix}/${screen}`).toBe(1);
			}
		}
	});

	test('filters that match nothing, and the landing page', async ({ page, context, baseURL }) => {
		await page.goto('/disclens/collection?q=zzzzzzzz-no-match');
		await expect(page.getByTestId('release-item')).toHaveCount(0);
		expect(await h1Count(page)).toBe(1);
		await context.clearCookies();
		await asUser(context, baseURL, 0);
		await page.goto('/disclens');
		expect(await h1Count(page)).toBe(1);
	});

	test('the empty-state dashboard heading is the page name', async ({ page, context, baseURL }) => {
		await asUser(context, baseURL, 2);
		await page.goto('/disclens/en/dashboard');
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Dashboard');
	});
});

test.describe('no NaN / undefined / null in the page text', () => {
	const bad = /\b(NaN|undefined|null)\b/;
	for (const user of [1, 2, 3]) {
		test(`user ${user}: every screen, both languages`, async ({ page, context, baseURL }) => {
			await asUser(context, baseURL, user);
			for (const prefix of ['', '/en']) {
				for (const screen of SCREENS) {
					await page.goto(`/disclens${prefix}/${screen}`);
					const text = await page.evaluate(() => {
						const root = document.body.cloneNode(true) as HTMLElement;
						root.querySelectorAll('script, style').forEach((n) => n.remove());
						return (root.textContent ?? '') + '\n' + [...root.querySelectorAll('[aria-label]')].map((e) => e.getAttribute('aria-label')).join('\n');
					});
					expect(text.match(bad)?.[0] ?? null, `user ${user} ${prefix}/${screen}`).toBeNull();
				}
			}
		});
	}
});

/** What marks the focused element: its own outline, or (for a field inside a label) the label's focus-within outline. */
const focusIndicator = (page: Page) =>
	page.evaluate(() => {
		const el = document.activeElement as HTMLElement | null;
		if (!el || el === document.body) return null;
		const styleOf = (node: Element) => {
			const s = getComputedStyle(node);
			return { style: s.outlineStyle, width: parseFloat(s.outlineWidth), color: s.outlineColor };
		};
		const own = styleOf(el);
		const label = el.closest('label');
		const wrapper = label && own.style === 'none' ? styleOf(label) : null;
		const used = wrapper && wrapper.style !== 'none' ? wrapper : own;
		const name = `${el.tagName.toLowerCase()}${el.getAttribute('aria-label') ? `[${el.getAttribute('aria-label')}]` : ''} ${(el.textContent ?? '').trim().slice(0, 30)}`;
		return { ...used, name, listButton: el.tagName === 'BUTTON' && !!el.closest('ol'), id: `${el.tagName}|${el.getAttribute('href') ?? ''}|${el.getAttribute('data-testid') ?? ''}|${name}` };
	});

for (const [label, width, height] of [
	['desktop', 1280, 800],
	['mobile', 390, 844]
] as const) {
	test.describe(`keyboard and focus (${label})`, () => {
		test.use({ viewport: { width, height } });

		for (const screen of ['dashboard', 'collection', 'wantlist', 'deals', 'dig', 'settings']) {
			test(`first 15 Tab stops on /${screen} show the 2px accent outline and are distinct`, async ({ page }) => {
				await page.goto(`/disclens/${screen}`);
				await expect(page.locator('html')).toHaveAttribute('data-hydrated', '');
				const seen = new Set<string>();
				let pressingList = false;
				for (let i = 0; i < 15; i++) {
					await page.keyboard.press('Tab');
					const focus = await focusIndicator(page);
					if (!focus) break; // fewer than 15 focusable elements on this screen: focus left the page
					// The map is a single stop; its focus is a stroke on the shape (covered in dashboard.spec.ts), not an outline.
					if (focus.name.startsWith('path[')) {
						seen.add(focus.id);
						continue;
					}
					if (focus.listButton) pressingList = true;
					expect(focus.style, `stop ${i + 1}: ${focus.name}`).not.toBe('none');
					expect(focus.width, `stop ${i + 1}: ${focus.name}`).toBeGreaterThanOrEqual(2);
					expect(focus.color, `stop ${i + 1}: ${focus.name}`).toBe('rgb(255, 200, 61)');
					expect(seen.has(focus.id), `stop ${i + 1} repeats ${focus.name}`).toBe(false);
					seen.add(focus.id);
				}
				expect(seen.size).toBeGreaterThanOrEqual(3);
				// The map is one Tab stop, so the budget reaches "Mais prensados" (checked with the accent outline above).
				if (screen === 'dashboard') expect(pressingList, 'a "Mais prensados" button is reached').toBe(true);
			});
		}

		test('the active screen is marked aria-current="page" in the visible navigation', async ({ page }) => {
			const nav = page.locator(label === 'desktop' ? '[data-testid="sidebar-rail"] nav' : '[data-testid="bottom-bar"]');
			const screens = label === 'desktop' ? ['dashboard', 'collection', 'wantlist', 'deals', 'dig'] : ['dashboard', 'collection', 'wantlist', 'dig'];
			for (const screen of screens) {
				await page.goto(`/disclens/${screen}`);
				const current = nav.locator('a[aria-current="page"]');
				await expect(current, screen).toHaveCount(1);
				await expect(current).toHaveAttribute('href', new RegExp(`/${screen}$`));
			}
		});
	});
}

test.describe('reduced motion', () => {
	test.use({ reducedMotion: 'reduce' });

	/** Longest transition or animation duration (seconds) found on any element or pseudo-element of the page. */
	const longestMotion = (page: Page) =>
		page.evaluate(() => {
			const seconds = (list: string) => list.split(',').map((v) => parseFloat(v) || 0);
			let longest = 0;
			let where = '';
			for (const el of document.querySelectorAll('*')) {
				for (const pseudo of [null, '::before', '::after']) {
					const s = getComputedStyle(el, pseudo);
					const worst = Math.max(0, ...seconds(s.transitionDuration), ...seconds(s.animationDuration));
					if (worst > longest) {
						longest = worst;
						where = `${el.tagName.toLowerCase()}.${el.getAttribute('class')?.slice(0, 60) ?? ''}${pseudo ?? ''}`;
					}
				}
			}
			return { longest, where };
		});

	test('no transition or animation runs longer than ~0.01 ms on any screen', async ({ page }) => {
		for (const screen of SCREENS) {
			await page.goto(`/disclens/${screen}`);
			const { longest, where } = await longestMotion(page);
			expect(longest, `${screen}: ${where}`).toBeLessThanOrEqual(0.0000101);
		}
	});

	test('the Garimpo loading skeleton does not pulse', async ({ page }) => {
		await page.route('**/disclens/api/search/match', async (route) => {
			await new Promise((r) => setTimeout(r, 1500));
			await route.continue();
		});
		await page.goto('/disclens/dig');
		await page.getByTestId('dig-input').fill('golden orchestra');
		await expect(page.getByTestId('dig-loading')).toBeVisible();
		const { longest, where } = await longestMotion(page);
		expect(longest, where).toBeLessThanOrEqual(0.0000101);
		expect(await page.getByTestId('dig-loading').evaluate((el) => getComputedStyle(el).animationName)).toBe('none');
	});
});

test.describe('error page', () => {
	test('an unknown address under /en shows a translated 404 with one h1 and a way back', async ({ page }) => {
		const res = await page.goto('/disclens/en/does-not-exist');
		expect(res?.status()).toBe(404);
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Page not found');
		expect(await h1Count(page)).toBe(1);
		await expect(page.locator('main')).toHaveCount(1);
		await expect(page.getByRole('link', { name: 'Back to the start' })).toHaveAttribute('href', /\/disclens\/en\/?$/);
		await expect(page).toHaveTitle('Page not found · DiscLens');
	});

	test('in Portuguese too', async ({ page }) => {
		await page.goto('/disclens/nao-existe');
		await expect(page.getByRole('heading', { level: 1 })).toHaveText('Página não encontrada');
	});
});
