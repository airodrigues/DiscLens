// Cron Worker: runs the scheduled job (enrichment and price snapshots) every minute.
// Imports the job by relative path; the main app Worker never runs it.
import { runTick } from '../../src/lib/server/jobs/tick';

interface Env {
	DB: D1Database;
	DISCOGS_CONSUMER_KEY: string;
	DISCOGS_CONSUMER_SECRET: string;
	TOKEN_ENC_KEY: string;
	/** '1' makes the job use the fixture-backed Discogs mock (local runs only). */
	DISCOGS_MOCK?: string;
}

export default {
	async scheduled(event, env, ctx) {
		ctx.waitUntil(
			runTick(env, new Date(event.scheduledTime)).then((r) => {
				console.log(`[disclens:cron] enriched=${r.enriched} priced=${r.priced} stoppedBy=${r.stoppedBy}`);
			})
		);
	}
} satisfies ExportedHandler<Env>;
