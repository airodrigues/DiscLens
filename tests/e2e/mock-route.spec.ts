import { expect, test } from '@playwright/test';

test('mock route serves a release fixture with CORS', async ({ request }) => {
	const res = await request.get('/disclens/__mock/discogs/releases/1002?oauth_token=x');
	expect(res.status()).toBe(200);
	expect((await res.json()).id).toBe(1002);
	expect(res.headers()['access-control-allow-origin']).toBe('*');
});

test('mock route serves the identity fixture', async ({ request }) => {
	const res = await request.get('/disclens/__mock/discogs/oauth/identity');
	expect(res.status()).toBe(200);
	expect((await res.json()).username).toBe('mockuser');
});
