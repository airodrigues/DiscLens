import { describe, expect, it } from 'vitest';
import type { LibraryEntry } from '../../src/lib/match';
import { searchLocal } from '../../src/lib/offline/library';

const entry = (releaseId: number, title: string, artist: string, status: 'have' | 'want' = 'have'): LibraryEntry => ({
	releaseId,
	masterId: null,
	title,
	artist,
	year: null,
	thumb: null,
	status
});

const library = [
	entry(1, 'Tábua de Esmeralda', 'Jorge Ben'),
	entry(2, 'Clube da Esquina', 'Milton Nascimento & Lô Borges'),
	entry(3, 'Milton', 'Milton Nascimento', 'want'),
	entry(4, 'Clube da Esquina 2', 'Milton Nascimento', 'want')
];

describe('searchLocal', () => {
	it('ignores accents and case', () => {
		expect(searchLocal(library, 'tabua esmeralda').map((e) => e.releaseId)).toEqual([1]);
		expect(searchLocal(library, 'TÁBUA').map((e) => e.releaseId)).toEqual([1]);
	});

	it('requires every term, across title and artist', () => {
		expect(searchLocal(library, 'milton clube').map((e) => e.releaseId)).toEqual([2, 4]);
		expect(searchLocal(library, 'jorge clube')).toEqual([]);
	});

	it('returns nothing for an empty or blank query', () => {
		expect(searchLocal(library, '')).toEqual([]);
		expect(searchLocal(library, '   ')).toEqual([]);
	});

	it('orders have before want, then by title', () => {
		const rows = [
			entry(10, 'Zebra', 'X', 'have'),
			entry(11, 'Alfa', 'X', 'want'),
			entry(12, 'Beta', 'X', 'have'),
			entry(13, 'Água', 'X', 'want')
		];
		expect(searchLocal(rows, 'x').map((e) => e.releaseId)).toEqual([12, 10, 13, 11]);
	});

	it('returns at most 20 results', () => {
		const rows = Array.from({ length: 30 }, (_, i) => entry(i, `Disco ${String(i).padStart(2, '0')}`, 'Banda'));
		expect(searchLocal(rows, 'disco')).toHaveLength(20);
	});

	it('never matches an all-digits query (barcodes are not stored)', () => {
		const rows = [entry(1, '1984', 'Van Halen'), entry(2, '12345678', 'Numbers')];
		expect(searchLocal(rows, '1984')).toEqual([]);
		expect(searchLocal(rows, '12345678')).toEqual([]);
		expect(searchLocal(rows, '1984 halen').map((e) => e.releaseId)).toEqual([1]);
	});

	it('does not mutate its input', () => {
		const copy = [...library];
		searchLocal(library, 'milton');
		expect(library).toEqual(copy);
	});
});
