import { afterEach, describe, expect, it, vi } from 'vitest';
import { finishLogin } from '../../src/lib/login-flow';

const text = (body: string) => new Response(body);
const jsonRes = (o: unknown) => new Response(JSON.stringify(o));

afterEach(() => vi.unstubAllGlobals());

describe('finishLogin', () => {
	it('still goes to settings with ?sync=1 when the profile step fails after complete', async () => {
		const assign = vi.fn();
		vi.stubGlobal('location', { assign });
		const calls: string[] = [];
		const f = (async (url: string | URL | Request) => {
			const u = String(url);
			calls.push(u);
			if (u.endsWith('/api/auth/access')) return jsonRes({ url: 'https://discogs.test/oauth/access_token' });
			if (u === 'https://discogs.test/oauth/access_token') return text('oauth_token=a&oauth_token_secret=b');
			if (u.endsWith('/api/auth/identity')) return jsonRes({ url: 'https://discogs.test/identity' });
			if (u === 'https://discogs.test/identity') return jsonRes({ id: 1, username: 'x' });
			if (u.endsWith('/api/auth/complete')) return jsonRes({ ok: true });
			if (u.endsWith('/api/discogs/sign')) return jsonRes({ url: 'https://discogs.test/users/x' });
			if (u === 'https://discogs.test/users/x') throw new TypeError('network down');
			throw new Error(`unexpected ${u}`);
		}) as typeof fetch;
		const result = await finishLogin(new URLSearchParams('oauth_token=t&oauth_verifier=v'), f);
		expect(result).toBe('ok');
		expect(assign).toHaveBeenCalledTimes(1);
		expect(assign).toHaveBeenCalledWith('/disclens/settings?sync=1');
		expect(calls.some((c) => c.endsWith('/api/auth/profile'))).toBe(false);
	});

	it('goes to the error page when complete itself fails', async () => {
		const assign = vi.fn();
		vi.stubGlobal('location', { assign });
		const f = (async (url: string | URL | Request) => {
			const u = String(url);
			if (u.endsWith('/api/auth/access')) return jsonRes({ url: 'https://discogs.test/oauth/access_token' });
			if (u === 'https://discogs.test/oauth/access_token') return text('oauth_token=a&oauth_token_secret=b');
			if (u.endsWith('/api/auth/identity')) return jsonRes({ url: 'https://discogs.test/identity' });
			if (u === 'https://discogs.test/identity') return jsonRes({ id: 1, username: 'x' });
			return new Response('no', { status: 400 });
		}) as typeof fetch;
		expect(await finishLogin(new URLSearchParams('oauth_token=t&oauth_verifier=v'), f)).toBe('error');
		expect(String(assign.mock.calls[0][0])).toContain('?auth=error');
	});
});
