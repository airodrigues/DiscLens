# disclens-cron

Scheduled Worker (every minute) that runs `runTick` from `src/lib/server/jobs/tick.ts`: pressing-country
enrichment and daily wantlist price snapshots. It shares the `DB` D1 database with the app.

Secrets it needs (names only; same values as the app):

- `DISCOGS_CONSUMER_KEY`
- `DISCOGS_CONSUMER_SECRET`
- `TOKEN_ENC_KEY`

Optional, local runs only: `DISCOGS_MOCK=1` uses the fixture-backed Discogs mock.

Local run: `npm run cron:dev`, then request `http://localhost:8788/__scheduled`.
