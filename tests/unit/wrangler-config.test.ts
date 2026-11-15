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
	it('cron: the slow-tick interval is set to every minute and the mock cannot be switched on', () => {
		const vars = parse(cron).vars;
		expect(vars.TICK_SLOW_EVERY).toBe('1');
		expect(vars.DISCOGS_MOCK).toBeUndefined();
		expect(vars.ALLOW_MOCK).toBeUndefined();
	});
});
