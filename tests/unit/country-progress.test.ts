import { describe, expect, it } from 'vitest';
import { eventsSince, mergeCountryEvents } from '../../src/lib/country-progress';
import { countryEvent, type WorkerResult, type WorkerTask } from '../../src/lib/work-core';

const base = { rows: [{ label: 'UK', count: 2 }], unknown: 5, pending: 4 };

describe('mergeCountryEvents', () => {
	it('returns the base unchanged without events', () => {
		expect(mergeCountryEvents(base, [])).toEqual(base);
	});
	it('adds a known country: count up, unknown and pending down, by the instances the release covers', () => {
		const out = mergeCountryEvents(base, [
			{ releaseId: 1, country: 'UK', copies: 1 },
			{ releaseId: 2, country: 'Brazil', copies: 2 }
		]);
		expect(out).toEqual({ rows: [{ label: 'UK', count: 3 }, { label: 'Brazil', count: 2 }], unknown: 2, pending: 1 });
	});
	it('counts each release once', () => {
		const out = mergeCountryEvents(base, [
			{ releaseId: 1, country: 'US', copies: 1 },
			{ releaseId: 1, country: 'US', copies: 1 }
		]);
		expect(out.pending).toBe(3);
		expect(out.rows).toContainEqual({ label: 'US', count: 1 });
	});
	it('a release Discogs gives no country settles (pending down) but stays unknown', () => {
		expect(mergeCountryEvents(base, [{ releaseId: 3, country: null, copies: 1 }])).toEqual({ ...base, pending: 3 });
	});
	it('ignores releases with no copies in the collection and never goes below zero', () => {
		expect(mergeCountryEvents(base, [{ releaseId: 4, country: 'US', copies: 0 }])).toEqual(base);
		const out = mergeCountryEvents({ rows: [], unknown: 1, pending: 1 }, [{ releaseId: 5, country: 'US', copies: 3 }]);
		expect(out).toMatchObject({ unknown: 0, pending: 0 });
	});
});

describe('eventsSince', () => {
	const e = (releaseId: number, at?: number) => ({ releaseId, country: 'UK', copies: 1, at });
	it('drops what a read at that server time already includes and keeps what came at or after it', () => {
		expect(eventsSince([e(1, 99), e(2, 100), e(3, 101)], 100).map((x) => x.releaseId)).toEqual([2, 3]);
	});
	it('keeps an event without a time', () => {
		expect(eventsSince([e(1)], 100)).toHaveLength(1);
	});
});

describe('countryEvent', () => {
	const task: WorkerTask = { kind: 'enrich', releaseId: 7, url: 'u', currency: 'BRL', copies: 2 };
	const result = (status: number, body: unknown, kind: 'enrich' | 'price' = 'enrich'): WorkerResult => ({ kind, releaseId: 7, status, body, currency: 'BRL' });
	it('turns an answer the server will store into an event', () => {
		expect(countryEvent(task, result(200, { id: 7, country: 'Japan', num_for_sale: 0 }))).toEqual({ releaseId: 7, country: 'Japan', copies: 2 });
		expect(countryEvent(task, result(200, { id: 7, num_for_sale: 1 }))).toEqual({ releaseId: 7, country: null, copies: 2 });
		expect(countryEvent(task, result(404, null))).toEqual({ releaseId: 7, country: null, copies: 2 });
	});
	it('gives nothing for failures, wrong bodies, prices and wants-only releases', () => {
		expect(countryEvent(task, result(500, null))).toBeNull();
		expect(countryEvent(task, result(200, { id: 8, country: 'UK', num_for_sale: 1 }))).toBeNull();
		expect(countryEvent(task, result(200, { id: 7, country: 'UK' }))).toBeNull();
		expect(countryEvent({ ...task, kind: 'price' }, result(200, { id: 7, num_for_sale: 1 }, 'price'))).toBeNull();
		expect(countryEvent({ ...task, copies: 0 }, result(200, { id: 7, country: 'UK', num_for_sale: 1 }))).toBeNull();
	});
});
