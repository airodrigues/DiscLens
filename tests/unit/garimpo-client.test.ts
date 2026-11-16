import { describe, expect, it } from 'vitest';
import { GarimpoError, searchDiscogs } from '../../src/lib/garimpo-client';

const refusing = (status: number, error: string) => (async () => new Response(JSON.stringify({ error }), { status })) as unknown as typeof fetch;

describe('Garimpo sign refusals keep their own code (the screen words them)', () => {
	it.each([
		[409, 'no_token'],
		[400, 'not_allowed']
	])('a sign answer of %i %s becomes the %s code', async (status, code) => {
		const err = await searchDiscogs('miles', undefined, refusing(status, code)).catch((e) => e);
		expect(err).toBeInstanceOf(GarimpoError);
		expect(err.code).toBe(code);
	});
});
