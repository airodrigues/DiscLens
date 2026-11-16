// Cron Worker: cleanup only (expired sessions, old snapshots and backoff rows, device codes, orphan accounts).
// It never calls Discogs and needs no Discogs secret: countries and prices are fetched by the browser worker.
// Imports the job by relative path; the main app Worker never runs it.
import { runTick } from '../../src/lib/server/jobs/tick';

interface Env {
	DB: D1Database;
}

export default {
	async scheduled(event, env, ctx) {
		ctx.waitUntil(
			runTick(env, new Date(event.scheduledTime)).then((r) => {
				console.log(`[disclens:cron] cleanup ok=${r.ok}`);
			})
		);
	}
} satisfies ExportedHandler<Env>;
