import { describe, expect, it } from 'vitest';
import { LOCALE_COOKIE, localeCookieString } from '../../src/lib/locale-cookie';

describe('localeCookieString', () => {
	it('is named dl_locale and scoped to the base path', () => {
		expect(LOCALE_COOKIE).toBe('dl_locale');
		const c = localeCookieString('en', '/disclens', true);
		expect(c).toContain('dl_locale=en');
		expect(c).toContain('Path=/disclens');
		expect(c).toContain('SameSite=Lax');
		expect(c).toContain('Secure');
		expect(c).toContain('Max-Age=31536000');
		expect(c).not.toContain('PARAGLIDE');
	});
	it('omits Secure when asked (plain http on localhost)', () => {
		expect(localeCookieString('pt', '/disclens', false)).not.toContain('Secure');
	});
});
