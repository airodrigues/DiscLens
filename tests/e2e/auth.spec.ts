import { expect, test, type Page } from '@playwright/test';

// The webServer runs with DISCOGS_MOCK=1 and DEV_USER_ID=1. Every test uses a throwaway mock user
// ("mockuser", whose account id is assigned at login) and the dl_dev_user=0 cookie so the dev fallback never logs seed user 1 in.
test.describe.configure({ mode: 'serial' });

test.beforeEach(async ({ context }) => {
	await context.addCookies([{ name: 'dl_dev_user', value: '0', domain: 'localhost', path: '/' }]);
});

// A test that leaves while its sync step is in flight keeps the account's step lock for 30 s, which would make the next
// test's login wait for it: every test removes the account (a 401 when it already logged out is fine).
test.afterEach(async ({ page }) => {
	await page.request.delete('/disclens/api/account', { headers: { origin: 'http://localhost:4173' } });
});

async function mockLogin(page: Page) {
	await page.goto('/disclens');
	await page.getByRole('link', { name: 'Conectar com Discogs' }).click();
	// The settings page drops ?sync=1 from the address once it starts the sync.
	await expect(page).toHaveURL(/\/disclens\/settings(\?sync=1)?$/);
}

test('mock login lands on settings with the mock username and secure cookies', async ({ page, context }) => {
	await mockLogin(page);
	await expect(page.getByTestId('settings-account')).toContainText('mockuser');
	const cookies = await context.cookies();
	const session = cookies.find((c) => c.name === 'dl_session')!;
	expect(session).toMatchObject({ httpOnly: true, secure: true, sameSite: 'Lax', path: '/disclens' });
	expect(cookies.find((c) => c.name === 'dl_oauth')).toBeUndefined();
});

test('no response carries tokens, token secrets or the session id', async ({ page, context }) => {
	await mockLogin(page);
	const sessionId = (await context.cookies()).find((c) => c.name === 'dl_session')!.value;
	const html = await page.content();
	const lib = await page.request.get('/disclens/api/library');
	expect(lib.status()).toBe(200);
	const bodies = [html, await lib.text()];
	for (const body of bodies) {
		for (const secret of ['mock-access-token', 'mock-access-secret', 'mock-request', 'e2e-dummy', sessionId]) {
			expect(body).not.toContain(secret);
		}
	}
});

/** The internal account id of the signed-in mock user (the library answer carries it). */
async function accountId(page: Page): Promise<number> {
	return ((await (await page.request.get('/disclens/api/library')).json()) as { userId: number }).userId;
}

const json = { 'content-type': 'application/json', origin: 'http://localhost:4173' };

test('callback with a mismatched oauth_token redirects to landing with an error', async ({ page, context }) => {
	// Seal a request token in dl_oauth the way the login does, then come back with a token that is not ours.
	const start = await page.request.post('/disclens/api/auth/request-done', {
		headers: json,
		data: { key: 'mock-request-token', secret: 'mock-request-secret' }
	});
	expect(start.status()).toBe(200);
	expect((await context.cookies()).find((c) => c.name === 'dl_oauth')).toBeDefined();
	await page.goto('/disclens/auth/callback?oauth_token=attacker&oauth_verifier=x');
	await expect(page).toHaveURL(/\/disclens\/?\?auth=error$/);
	await expect(page.getByTestId('auth-notice')).toHaveText('Não foi possível conectar ao Discogs. Tente de novo.');
	expect((await context.cookies()).find((c) => c.name === 'dl_session')).toBeUndefined();
});

test('complete from another Origin is refused and opens no session', async ({ page, context }) => {
	await page.request.post('/disclens/api/auth/request-done', {
		headers: json,
		data: { key: 'mock-request-token', secret: 'mock-request-secret' }
	});
	const body = { key: 'k', secret: 's', identity: { id: 4242, username: 'someone' } };
	const foreign = await page.request.post('/disclens/api/auth/complete', {
		headers: { ...json, origin: 'https://evil.example' },
		data: body
	});
	expect(foreign.status()).toBe(403);
	expect((await context.cookies()).find((c) => c.name === 'dl_session')).toBeUndefined();
});

test('a failing request_token call ends at the landing page with the error banner', async ({ page }) => {
	await page.route('**/__mock/discogs/oauth/request_token*', (route) => route.abort());
	await page.goto('/disclens');
	await page.getByRole('link', { name: 'Conectar com Discogs' }).click();
	await expect(page).toHaveURL(/\/disclens\/?\?auth=error$/);
	await expect(page.getByTestId('auth-notice')).toHaveText('Não foi possível conectar ao Discogs. Tente de novo.');
});

test('logout returns to landing and protected pages then redirect there', async ({ page }) => {
	await mockLogin(page);
	await page.getByTestId('settings-session').getByRole('button', { name: 'Sair' }).click();
	await page.getByTestId('settings-session').getByRole('button', { name: 'Confirmar saída' }).click();
	await expect(page).toHaveURL(/\/disclens\/?$/);
	await page.goto('/disclens/dashboard');
	await expect(page).toHaveURL(/\/disclens\/?$/);
});

test('logging out while a sync step is in flight never ends at ?auth=expired', async ({ page }) => {
	// Order the race: the first sync step is held until the server has destroyed the session, and the logout
	// redirect is held a moment longer, so the step's 401 reaches the page before the redirect commits.
	let step = 0;
	let sessionDestroyed!: () => void;
	const destroyed = new Promise<void>((r) => (sessionDestroyed = r));
	await page.route('**/api/sync/step', async (route) => {
		if (step++ === 0) await destroyed;
		await route.continue().catch(() => {});
	});
	await page.route('**/auth/logout', async (route) => {
		const response = await route.fetch({ maxRedirects: 0 });
		sessionDestroyed();
		await new Promise((r) => setTimeout(r, 1500));
		await route.fulfill({ response }).catch(() => {});
	});
	await mockLogin(page);
	await expect.poll(() => step).toBeGreaterThan(0);
	await page.getByTestId('settings-session').getByRole('button', { name: 'Sair' }).click();
	await page.getByTestId('settings-session').getByRole('button', { name: 'Confirmar saída' }).click();
	await expect(page).toHaveURL(/\/disclens\/?$/, { timeout: 10_000 });
	await page.waitForTimeout(1000);
	await expect(page).toHaveURL(/\/disclens\/?$/);
});

test('a failed account deletion keeps the running sync going and shows the error', async ({ page }) => {
	let held = false;
	await page.route('**/api/sync/step', async (route) => {
		if (!held) {
			held = true;
			await new Promise((r) => setTimeout(r, 1500)); // the sync is still running when the delete is attempted
		}
		await route.continue().catch(() => {});
	});
	await page.route('**/api/account', (route) =>
		route.request().method() === 'DELETE' ? route.fulfill({ status: 500, body: '{}' }) : route.continue()
	);
	await mockLogin(page);
	await expect.poll(() => held).toBe(true);
	await page.getByTestId('settings-danger').locator('summary').click();
	await page.getByTestId('delete-account').click();
	await expect(page.getByTestId('delete-error')).toBeVisible();
	await expect(page.getByTestId('sync-status')).toHaveText('Sincronização concluída', { timeout: 20_000 });
});

test('GET on the logout route is refused and keeps the session', async ({ page }) => {
	await mockLogin(page);
	const res = await page.request.get('/disclens/auth/logout', { maxRedirects: 0 });
	expect(res.status()).toBe(405);
	expect((await page.request.get('/disclens/api/library')).status()).toBe(200);
});

test('a 401 from Discogs keeps the user signed in, shows the reconnect line, and reconnecting clears it on the same account', async ({ page }) => {
	await mockLogin(page);
	const id = await accountId(page);
	// Discogs (here the local mock path) answers the browser's Garimpo call with 401: the app asks to reconnect, nothing is signed out.
	await page.route('**/__mock/discogs/database/search*', (route) => route.fulfill({ status: 401, body: '{}' }));
	await page.goto('/disclens/dig');
	await page.getByTestId('dig-input').fill('golden orchestra');
	await expect(page.getByTestId('dig-reconnect')).toBeVisible();
	// The Garimpo has its own notice: the shell's top line stays out of its way.
	await expect(page.getByTestId('reconnect-line')).toHaveCount(0);
	await expect(page).toHaveURL(/\/disclens\/dig/);
	await page.unroute('**/__mock/discogs/database/search*');
	await page.goto('/disclens/dashboard');
	await expect(page.getByTestId('reconnect-line')).toBeVisible();
	await page.goto('/disclens/settings');
	await expect(page.getByTestId('reconnect-notice')).toBeVisible();
	expect(await accountId(page)).toBe(id);
	await page.getByTestId('reconnect-notice').getByRole('button', { name: 'Reconectar' }).click();
	await expect(page).toHaveURL(/\/disclens\/settings(\?sync=1)?$/);
	await expect(page.getByTestId('settings-account')).toContainText('mockuser');
	await expect(page.getByTestId('reconnect-notice')).toHaveCount(0);
	// Read from the page itself: the browser holds the fresh cookie the reconnect just set.
	// Polled: right after the redirect the browser may still be swapping the session cookie.
	await expect
		.poll(() => page.evaluate(async () => ((await (await fetch('/disclens/api/library')).json()) as { userId?: number }).userId))
		.toBe(id);
	// The login ends in a sync; let it finish before leaving the page.
	await expect(page.getByTestId('sync-status')).toHaveText('Sincronização concluída', { timeout: 15_000 });
	await page.goto('/disclens/dashboard');
	await expect(page.getByTestId('reconnect-line')).toHaveCount(0);
});

test('the landing page words a session that is really gone', async ({ page }) => {
	await page.goto('/disclens?auth=expired');
	await expect(page.getByTestId('auth-notice')).toHaveText('Sua conexão com o Discogs expirou. Reconecte sua conta.');
});

test('account deletion needs a same-origin Origin header', async ({ page, context }) => {
	await mockLogin(page);
	const id = await accountId(page);
	expect((await page.request.delete('/disclens/api/account')).status()).toBe(403);
	const foreign = await page.request.delete('/disclens/api/account', { headers: { origin: 'https://evil.example' } });
	expect(foreign.status()).toBe(403);
	// The user still exists: the dev fallback resolves it by id.
	await context.addCookies([{ name: 'dl_dev_user', value: String(id), domain: 'localhost', path: '/' }]);
	await page.goto('/disclens/settings');
	await expect(page.getByTestId('settings-account')).toContainText('mockuser');
	await context.addCookies([{ name: 'dl_dev_user', value: '0', domain: 'localhost', path: '/' }]);
	const ok = await page.request.delete('/disclens/api/account', { headers: { origin: 'http://localhost:4173' } });
	expect(ok.status()).toBe(204);
});

test('deleting the account removes the user and the session', async ({ page, context }) => {
	await mockLogin(page);
	await page.waitForLoadState('networkidle');
	const id = await accountId(page);
	await page.getByTestId('settings-danger').locator('summary').click();
	await page.getByTestId('delete-account').click();
	await expect(page).toHaveURL(/\/disclens\/?$/);
	await expect(page.getByRole('link', { name: 'Conectar com Discogs' })).toBeVisible();
	const me = await page.request.get('/disclens/api/library');
	expect(me.status()).toBe(401);
	// Prove the row itself is gone: the dev fallback resolves users by id, so a surviving row would
	// make /settings render for that account. A deleted one resolves to null and redirects to landing.
	await context.addCookies([{ name: 'dl_dev_user', value: String(id), domain: 'localhost', path: '/' }]);
	await page.goto('/disclens/settings');
	await expect(page).toHaveURL(/\/disclens\/?$/);
	await context.addCookies([{ name: 'dl_dev_user', value: '0', domain: 'localhost', path: '/' }]);
	// The same mock account can connect again: a fresh row is created.
	await mockLogin(page);
	await expect(page.getByTestId('settings-account')).toContainText('mockuser');
});
