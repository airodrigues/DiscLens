import { describe, expect, it } from 'vitest';
import { DiscogsError } from '../../src/lib/server/discogs/client';
import { authFailureLine } from '../../src/lib/server/log';

const LEAK = 'oauth_token=SECRETTOKEN123&oauth_token_secret=SECRETSECRET456';

describe('authFailureLine', () => {
	it('logs prefix, name and status, never the message', () => {
		const line = authFailureLine('callback', new DiscogsError(401, `Discogs 401 on /x?${LEAK}`));
		expect(line).toBe('[disclens:auth] callback failed name=DiscogsError status=401');
		expect(line).not.toContain('SECRET');
	});

	it('handles generic and non-Error failures without leaking', () => {
		const e = new Error(`bad ${LEAK}`);
		expect(authFailureLine('login', e)).toBe('[disclens:auth] login failed name=Error');
		expect(authFailureLine('login', LEAK)).toBe('[disclens:auth] login failed name=NonError');
	});

	it('sanitises odd error names', () => {
		const e = new Error('x');
		e.name = 'Evil\nname with spaces';
		expect(authFailureLine('login', e)).toBe('[disclens:auth] login failed name=Evilnamewithspaces');
	});
});
