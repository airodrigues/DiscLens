import { describe, expect, it } from 'vitest';
import app from '../../wrangler.jsonc?raw';
import cron from '../../workers/cron/wrangler.jsonc?raw';

/** wrangler.jsonc allows comments and trailing commas; drop the // comment lines and parse the rest. */
const parse = (text: string) => JSON.parse(text.replace(/^\s*\/\/.*$/gm, ''));

describe('wrangler configs', () => {
	for (const [name, text] of [['app', app], ['cron', cron]] as const) {
		it(`${name}: no workers.dev address and no preview URLs`, () => {
			const config = parse(text);
			expect(config.workers_dev).toBe(false);
			expect(config.preview_urls).toBe(false);
		});
	}
	it('cron: cleanup only, hourly, with no vars (no Discogs secrets, no TICK_*) and no way to switch the mock on', () => {
		const config = parse(cron);
		expect(config.triggers.crons).toEqual(['0 * * * *']);
		expect(config.vars).toBeUndefined();
	});
});
