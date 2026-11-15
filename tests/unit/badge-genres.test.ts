import { describe, expect, it } from 'vitest';
import { GENRE_ART, genreArt } from '../../src/lib/badge/genres';

const DISCOGS_GENRES = [
	'Rock', 'Latin', 'Jazz', 'Electronic', 'Funk / Soul', 'Hip Hop', 'Pop', 'Classical', 'Reggae', 'Blues',
	'Folk, World, & Country', 'Stage & Screen', 'Brass & Military', "Children's", 'Non-Music'
];

// Pinned from docs/design/mockups/selo/Selo.dc.html (checked against it in the Task 2 review): [color, FNV-1a of the
// paths joined with "|"]. A changed color or path fails here; update only together with the mockup.
const fnv = (s: string) => {
	let h = 0x811c9dc5;
	for (let i = 0; i < s.length; i++) {
		h ^= s.charCodeAt(i);
		h = Math.imul(h, 0x01000193) >>> 0;
	}
	return h.toString(16).padStart(8, '0');
};
const PINNED: Record<string, [string, string]> = {
	"Rock": ['#D9603F', 'e3cff7ea'],
	"Latin": ['#BA7C30', '5dc1c799'],
	"Jazz": ['#6F7FE6', '2529a6ce'],
	"Electronic": ['#3F8FD0', '7d0c3844'],
	"Funk / Soul": ['#C95E8C', 'ca5067de'],
	"Hip Hop": ['#9A74D1', 'cf27eda4'],
	"Pop": ['#2A9E8F', '19175864'],
	"Classical": ['#B38A24', 'd6961aa1'],
	"Reggae": ['#7F9832', 'c7ccfe1b'],
	"Blues": ['#4F78B8', '35001c24'],
	"Folk, World, & Country": ['#A8763E', '4b4acd62'],
	"Stage & Screen": ['#B05A7A', 'eb090a9d'],
	"Brass & Military": ['#8F897E', 'cfd5012b'],
	"Children's": ['#4FA89A', '9ed7d53d'],
	"Non-Music": ['#7A756C', '388ef628']
};

describe('GENRE_ART', () => {
	it('has exactly the 15 Discogs genres', () => {
		expect(Object.keys(GENRE_ART).sort()).toEqual([...DISCOGS_GENRES].sort());
		for (const [key, art] of Object.entries(GENRE_ART)) expect(art.key).toBe(key);
	});
	it('uses #RRGGBB colors and a distinct slug each', () => {
		for (const art of Object.values(GENRE_ART)) expect(art.color).toMatch(/^#[0-9A-Fa-f]{6}$/);
		const slugs = Object.values(GENRE_ART).map((a) => a.slug);
		expect(new Set(slugs).size).toBe(15);
	});
	it('has non-empty path strings made only of path commands and numbers', () => {
		for (const art of Object.values(GENRE_ART)) {
			expect(art.paths.length).toBeGreaterThan(0);
			for (const p of art.paths) {
				expect(p.length).toBeGreaterThan(0);
				expect(p).toMatch(/^[MLHVCSQTAZmlhvcsqtaz0-9 .,-]+$/);
			}
		}
	});
	it('matches the pinned color and path hash of every genre', () => {
		const actual = Object.fromEntries(Object.entries(GENRE_ART).map(([k, a]) => [k, [a.color, fnv(a.paths.join('|'))]]));
		expect(actual).toEqual(PINNED);
	});
	it('gives an unknown genre a neutral art with no pictogram', () => {
		const art = genreArt('Something New');
		expect(art.color).toBe('#8F897E');
		expect(art.paths).toEqual([]);
		expect(genreArt('Jazz').color).toBe('#6F7FE6');
	});
});
