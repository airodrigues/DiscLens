// Cron Worker: runs the scheduled job (enrichment and price snapshots) every minute.
// Imports the job by relative path; the main app Worker never runs it.
import { parseTickSize, runTick } from '../../src/lib/server/jobs/tick';

interface Env {
	DB: D1Database;
	DISCOGS_CONSUMER_KEY: string;
	DISCOGS_CONSUMER_SECRET: string;
	TOKEN_ENC_KEY: string;
	/** '1' makes the job use the fixture-backed Discogs mock (local runs only). */
	DISCOGS_MOCK?: string;
	/** Plain vars (wrangler `vars`): Discogs calls per tick (1..40, default 6) and users served per slow tick (1..6, default 3). */
	TICK_BUDGET?: string;
	TICK_USERS?: string;
}

export default {
	async scheduled(event, env, ctx) {
		const size = parseTickSize(env);
		ctx.waitUntil(
			runTick(env, new Date(event.scheduledTime), size.budget, {}, size.users).then((r) => {
				console.log(`[disclens:cron] enriched=${r.enriched} priced=${r.priced} stoppedBy=${r.stoppedBy}`);
			})
		);
	}
} satisfies ExportedHandler<Env>;
