import { describe, expect, it } from 'vitest';
import { GENRE_ART, genreArt } from '../../src/lib/badge/genres';

const DISCOGS_GENRES = [
	'Rock', 'Latin', 'Jazz', 'Electronic', 'Funk / Soul', 'Hip Hop', 'Pop', 'Classical', 'Reggae', 'Blues',
	'Folk, World, & Country', 'Stage & Screen', 'Brass & Military', "Children's", 'Non-Music'
];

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
	it('gives an unknown genre a neutral art with no pictogram', () => {
		const art = genreArt('Something New');
		expect(art.color).toBe('#8F897E');
		expect(art.paths).toEqual([]);
		expect(genreArt('Jazz').color).toBe('#6F7FE6');
	});
});
