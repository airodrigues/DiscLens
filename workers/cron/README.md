# disclens-cron

Scheduled Worker (hourly) that runs `runTick` from `src/lib/server/jobs/tick.ts`: **cleanup only**. It deletes expired
sessions, price snapshots older than 90 days, fetch-backoff rows 30 days past their retry, expired device codes,
device-code failure windows older than a day, and accounts with no session and no sync for 30 days (with their data).
It shares the `DB` D1 database with the app.

It never calls Discogs. Countries and prices are fetched by the browser worker while the app is open
(`src/lib/work-driver.svelte.ts`, `src/lib/server/work.ts`).

**Secrets: none.** No `DISCOGS_CONSUMER_KEY`, no `DISCOGS_CONSUMER_SECRET`, no `TOKEN_ENC_KEY`, and no `TICK_*` variables
(they used to size the Discogs calls). The only binding is `DB`.

Before deploying: check that `database_id` in `workers/cron/wrangler.jsonc` and in the main `wrangler.jsonc` is the
production D1 id (`preview_database_id` stays all zeros for the local databases).

Local run: `npm run cron:dev`, then request `http://localhost:8788/__scheduled`. `cron:dev` passes
`--persist-to .wrangler/state`, the same local state the app uses (`npm run preview`, `db:migrate:local`,
`db:seed:local`). Without that flag wrangler keeps the cron Worker's own empty D1 under `workers/cron/.wrangler`.
Run `npm run db:migrate:local` first.
