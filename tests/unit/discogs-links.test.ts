import { describe, expect, it } from 'vitest';
import { collectionUrl, profileUrl, releaseUrl, wantlistUrl } from '../../src/lib/discogs-links';

describe('discogs-links', () => {
	it('builds the release URL', () => {
		expect(releaseUrl(1001)).toBe('https://www.discogs.com/release/1001');
	});
	it('builds user URLs', () => {
		expect(collectionUrl('demo')).toBe('https://www.discogs.com/user/demo/collection');
		expect(wantlistUrl('demo')).toBe('https://www.discogs.com/wantlist?user=demo');
		expect(profileUrl('demo')).toBe('https://www.discogs.com/user/demo');
	});
	it('URL-encodes a username with a space and an ampersand', () => {
		expect(collectionUrl('a b&c')).toBe('https://www.discogs.com/user/a%20b%26c/collection');
		expect(wantlistUrl('a b&c')).toBe('https://www.discogs.com/wantlist?user=a%20b%26c');
		expect(profileUrl('a b&c')).toBe('https://www.discogs.com/user/a%20b%26c');
	});
});
