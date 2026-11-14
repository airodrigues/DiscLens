import { describe, expect, it } from 'vitest';
import { decrypt, encrypt } from '../../src/lib/server/crypto';
import { OTHER_KEY_B64, TEST_KEY_B64 } from './helpers';

const CTX = 'user-token';

describe('crypto', () => {
	it('round-trips', async () => {
		const enc = await encrypt('hello token', TEST_KEY_B64, CTX);
		expect(enc).not.toContain('hello');
		expect(await decrypt(enc, TEST_KEY_B64, CTX)).toBe('hello token');
	});

	it('two encryptions of the same text differ', async () => {
		expect(await encrypt('same', TEST_KEY_B64, CTX)).not.toBe(await encrypt('same', TEST_KEY_B64, CTX));
	});

	it('rejects a wrong key', async () => {
		const enc = await encrypt('secret', TEST_KEY_B64, CTX);
		await expect(decrypt(enc, OTHER_KEY_B64, CTX)).rejects.toThrow();
	});

	it('rejects a payload sealed for another context', async () => {
		const enc = await encrypt('secret', TEST_KEY_B64, 'user-token');
		await expect(decrypt(enc, TEST_KEY_B64, 'oauth-cookie')).rejects.toThrow();
		const enc2 = await encrypt('secret', TEST_KEY_B64, 'oauth-cookie');
		await expect(decrypt(enc2, TEST_KEY_B64, 'user-token')).rejects.toThrow();
		expect(await decrypt(enc2, TEST_KEY_B64, 'oauth-cookie')).toBe('secret');
	});

	it('rejects tampered payloads', async () => {
		const enc = await encrypt('secret', TEST_KEY_B64, CTX);
		const bytes = Uint8Array.from(atob(enc), (c) => c.charCodeAt(0));
		bytes[bytes.length - 1] ^= 1;
		await expect(decrypt(btoa(String.fromCharCode(...bytes)), TEST_KEY_B64, CTX)).rejects.toThrow();
	});
});
