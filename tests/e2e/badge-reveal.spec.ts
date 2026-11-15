import { expect, test, type BrowserContext, type Page } from '@playwright/test';

// Seed users 4 ("reveal") and 5 ("calm") have a badge they have not seen yet (4: Latin, 5: Jazz); users 1 and 3 already saw theirs.
const asUser = (context: BrowserContext, baseURL: string | undefined, id: number) =>
	context.addCookies([{ name: 'dl_dev_user', value: String(id), url: baseURL! }]);

// User 5's POST /api/badge/seen is blocked in two tests, so its reveal stays "unseen" for the next one.
const blockSeen = (page: Page) => page.route('**/api/badge/seen', (route) => route.fulfill({ status: 500 }));

test.describe.configure({ mode: 'serial' });

test('long genre (Latin): stays open until its last motion plus the hold, locks page scroll, no overflow at 390', async ({
	page,
	context,
	baseURL
}) => {
	await blockSeen(page);
	await page.setViewportSize({ width: 390, height: 844 });
	await asUser(context, baseURL, 4);
	// Record how long the dialog lives, in the page (independent of test-runner latency).
	await page.addInitScript(() => {
		const w = window as unknown as { __reveal: { open?: number; close?: number } };
		w.__reveal = {};
		new MutationObserver(() => {
			const there = !!document.querySelector('[data-testid=badge-reveal]');
			if (there && w.__reveal.open === undefined) w.__reveal.open = performance.now();
			if (!there && w.__reveal.open !== undefined && w.__reveal.close === undefined) w.__reveal.close = performance.now();
		}).observe(document, { childList: true, subtree: true });
	});
	await page.goto('/disclens/dashboard');
	const dialog = page.getByRole('dialog', { name: /Latin/ });
	await expect(dialog).toBeVisible();

	// Scroll lock while open; 390 px has no horizontal scroll.
	const lock = () =>
		page.evaluate(() => ({
			html: getComputedStyle(document.documentElement).overflow,
			body: getComputedStyle(document.body).overflow
		}));
	const open = await lock();
	expect(open.html === 'hidden' || open.body === 'hidden').toBe(true);
	expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
	expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);

	await expect(dialog).toHaveCount(0, { timeout: 8000 });
	const { open: t0, close: t1 } = await page.evaluate(
		() => (window as unknown as { __reveal: { open: number; close: number } }).__reveal
	);
	// Latin's last motion ends at 2.85 s, plus the 1.2 s hold: the old fixed 3.8 s timer was too early.
	expect(t1 - t0).toBeGreaterThan(3900);
	expect(t1 - t0).toBeLessThan(5200);
	const after = await lock();
	expect(after).not.toEqual({ html: 'hidden', body: 'hidden' });
	expect(after.html === 'hidden' || after.body === 'hidden').toBe(false);
});

test('user 4: reveal opens, Esc closes it, it stays seen after client navigation and reload', async ({
	page,
	context,
	baseURL
}) => {
	await asUser(context, baseURL, 4);
	await page.goto('/disclens/dashboard');
	const dialog = page.getByRole('dialog', { name: /Latin/ });
	await expect(dialog).toBeVisible({ timeout: 1000 });
	await expect(dialog).toHaveAttribute('aria-modal', 'true');
	const seen = page.waitForResponse((r) => r.url().includes('/api/badge/seen') && r.status() === 204);
	await page.keyboard.press('Escape');
	await expect(dialog).toHaveCount(0);
	await seen;

	// Client-side navigation away and back (no reload) must not replay it.
	const nav = page.getByRole('navigation', { name: 'Principal' });
	await nav.getByRole('link', { name: /Cole/ }).first().click();
	await expect(page).toHaveURL(/\/disclens\/collection/);
	await nav.getByRole('link', { name: /Painel/ }).first().click();
	await expect(page).toHaveURL(/\/disclens\/dashboard/);
	await expect(page.getByTestId('dash-badge')).toBeVisible();
	await page.waitForTimeout(500);
	await expect(page.getByRole('dialog')).toHaveCount(0);

	await page.reload();
	await expect(page.getByTestId('dash-badge')).toBeVisible();
	await page.waitForTimeout(500);
	await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('user 5 with reduced motion: no animation classes, click anywhere closes', async ({ page, context, baseURL }) => {
	await blockSeen(page);
	await page.emulateMedia({ reducedMotion: 'reduce' });
	await asUser(context, baseURL, 5);
	await page.goto('/disclens/dashboard');
	const dialog = page.getByRole('dialog', { name: /Jazz/ });
	await expect(dialog).toBeVisible();
	const disc = dialog.locator('svg > g').first();
	expect(await disc.evaluate((el) => getComputedStyle(el).animationName)).toBe('none');
	expect(await dialog.getByTestId('reveal-name').evaluate((el) => getComputedStyle(el).animationName)).toBe('none');
	await page.mouse.click(200, 300);
	await expect(dialog).toHaveCount(0);
});

test('animated reveal: Jazz motion runs, Pular closes it and focus returns', async ({ page, context, baseURL }) => {
	await blockSeen(page);
	await asUser(context, baseURL, 5);
	await page.addInitScript(() => {
		window.addEventListener('DOMContentLoaded', () => {
			const b = document.createElement('button');
			b.id = 'pre-focus';
			b.textContent = 'x';
			document.body.appendChild(b);
			b.focus();
		});
	});
	await page.goto('/disclens/dashboard');
	const dialog = page.getByRole('dialog', { name: /Jazz/ });
	await expect(dialog).toBeVisible();
	const disc = dialog.locator('svg > g').first();
	expect(await disc.evaluate((el) => getComputedStyle(el).animationName)).toContain('spin');
	const skip = dialog.getByRole('button', { name: 'Pular' });
	expect((await skip.boundingBox())!.height).toBeGreaterThanOrEqual(44);
	await page.keyboard.press('Tab');
	expect(await page.evaluate(() => !!document.activeElement?.closest('[role=dialog]'))).toBe(true);
	await skip.click();
	await expect(dialog).toHaveCount(0);
	expect(await page.evaluate(() => document.activeElement?.id)).toBe('pre-focus');
});

test('user 1 (already seen): no reveal on the dashboard', async ({ page }) => {
	await page.goto('/disclens/dashboard');
	await expect(page.getByTestId('dash-badge')).toBeVisible();
	await page.waitForTimeout(500);
	await expect(page.getByRole('dialog')).toHaveCount(0);
});
