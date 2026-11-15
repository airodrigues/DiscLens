# disclens-cron

Scheduled Worker (every minute) that runs `runTick` from `src/lib/server/jobs/tick.ts`: pressing-country
enrichment and daily wantlist price snapshots. It shares the `DB` D1 database with the app.

Secrets it needs (names only; same values as the app):

- `DISCOGS_CONSUMER_KEY`
- `DISCOGS_CONSUMER_SECRET`
- `TOKEN_ENC_KEY`

Plain vars in `wrangler.jsonc`: `TICK_BUDGET` (Discogs calls per tick, default 6), `TICK_USERS` (users per tick, default 3),
`TICK_SLOW_EVERY` (minutes between ticks that also run want snapshots and price refreshes, default 1).

Optional, local runs only: the fixture-backed Discogs mock needs both `DISCOGS_MOCK=1` and `ALLOW_MOCK=1` (a lone DISCOGS_MOCK is ignored, so it cannot replace Discogs by accident).

Before deploying: `database_id` in `workers/cron/wrangler.jsonc` and in the main `wrangler.jsonc` are placeholders
(`00000000-0000-0000-0000-000000000000`); replace both with the real D1 id.

Local run: `npm run cron:dev`, then request `http://localhost:8788/__scheduled`. `cron:dev` passes
`--persist-to .wrangler/state`, the same local state the app uses (`npm run preview`, `db:migrate:local`,
`db:seed:local`). Without that flag wrangler keeps the cron Worker's own empty D1 under `workers/cron/.wrangler`
(verified: the tick then fails with a D1 error for lack of tables; with the flag it runs against the migrated
local database). Run `npm run db:migrate:local` first. Add `--var DISCOGS_MOCK:1 --var ALLOW_MOCK:1 --var DISCOGS_CONSUMER_KEY:x
--var DISCOGS_CONSUMER_SECRET:x --var TOKEN_ENC_KEY:<32-byte base64>` after `--` to use the fixture-backed mock.
