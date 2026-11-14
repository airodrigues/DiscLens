import { describe, expect, it } from 'vitest';
import { decrypt, encrypt } from '../../src/lib/server/crypto';
import { OTHER_KEY_B64, TEST_KEY_B64 } from './helpers';

describe('crypto', () => {
	it('round-trips', async () => {
		const enc = await encrypt('hello token', TEST_KEY_B64);
		expect(enc).not.toContain('hello');
		expect(await decrypt(enc, TEST_KEY_B64)).toBe('hello token');
	});

	it('two encryptions of the same text differ', async () => {
		expect(await encrypt('same', TEST_KEY_B64)).not.toBe(await encrypt('same', TEST_KEY_B64));
	});

	it('rejects a wrong key', async () => {
		const enc = await encrypt('secret', TEST_KEY_B64);
		await expect(decrypt(enc, OTHER_KEY_B64)).rejects.toThrow();
	});

	it('rejects tampered payloads', async () => {
		const enc = await encrypt('secret', TEST_KEY_B64);
		const bytes = Uint8Array.from(atob(enc), (c) => c.charCodeAt(0));
		bytes[bytes.length - 1] ^= 1;
		await expect(decrypt(btoa(String.fromCharCode(...bytes)), TEST_KEY_B64)).rejects.toThrow();
	});
});
