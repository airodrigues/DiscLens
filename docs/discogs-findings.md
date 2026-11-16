# Discogs API probe findings

> Historical (2026-11-14). The server no longer calls Discogs: since the plan `2026-11-15-discogs-pelo-navegador` the browser makes every call and the cron Worker only cleans up, so the `TICK_*` sizing below no longer applies. See AGENTS.md, "Chamadas ao Discogs pelo navegador".

Probe: `scripts/discogs-probe.mjs`, run 2026-11-14 against the real API (about 12 requests, all `GET`
except one OAuth `request_token`). Credentials come from the git-ignored `.dev.vars`; nothing secret
is recorded here. Requests used `Authorization: Discogs key=..., secret=...` and the project `User-Agent`.

## Deviations from the plan

- **Currency with app-key auth (affects the price cron).** `GET /releases/249504?curr_abbr=BRL` returned
  `lowest_price` 0.53 and `num_for_sale` 126, and the identical numbers came back for `curr_abbr=USD`,
  `curr_abbr=EUR` and with no `curr_abbr` at all. So with key/secret authentication the `curr_abbr`
  parameter is ignored (the value is in the default currency, in practice USD). Per-currency prices
  likely need a call authenticated with a user's OAuth token (the user's own currency applies). This
  could not be verified here because the probe never holds a user token. Task 10+ must not assume
  `curr_abbr=BRL` yields BRL on app-key calls.
- `master_id` is present in the collection `basic_information` (no deviation), `country` is **absent**
  (as the plan's nullable `releases.country` expects): country has to come from `/releases/{id}`.

## (a) PLAINTEXT signature on `/oauth/request_token`

Accepted: HTTP 200, a token and token secret were issued, `oauth_callback_confirmed=true`. Header used:
`OAuth oauth_consumer_key, oauth_nonce, oauth_signature="<secret>&", oauth_signature_method="PLAINTEXT",
oauth_timestamp, oauth_callback="<url-encoded callback>"`. The client implements PLAINTEXT (no HMAC-SHA1).

## (b) Collection item shape

`GET /users/{username}/collection/folders/0/releases?per_page=1` on a public collection (the first
candidate username had no public collection; a second one worked).

- Item keys: `id`, `instance_id`, `date_added`, `rating`, `basic_information`.
- `basic_information` keys: `id`, `master_id`, `master_url`, `resource_url`, `thumb`, `cover_image`, `title`,
  `year`, `formats`, `labels`, `artists`, `genres`, `styles`.
- Present: `master_id` yes (0 when the release has no master), `year` yes, `formats` yes, `genres` yes,
  `styles` yes, `labels` yes, `thumb` yes, `cover_image` yes. Absent: `country`.
- `formats[]` keys: `name`, `qty`, `descriptions`. `labels[]` keys: `name`, `catno`, `entity_type`,
  `entity_type_name`, `id`, `resource_url`.
- `pagination` keys: `page`, `pages`, `per_page`, `items`, `urls`.

## (c) `GET /releases/{id}?curr_abbr=BRL` (release 249504)

Returns `lowest_price` (number) and `num_for_sale` (number). Currency is not honoured with app-key
auth, see Deviations. Other useful keys: `id`, `year`, `country`, `master_id`, `title`, `artists`,
`labels`, `formats`, `genres`, `styles`, `thumb`, `images`, `community`, `blocked_from_sale`.

## (d) Rate limit headers

Key/secret authenticated calls: `X-Discogs-Ratelimit: 60`, and `-Used` rose by exactly one per call
(3, 4, 5, 6 on four consecutive calls) while `-Remaining` fell 57, 56, 55, 54. The counter is shared
across calls made with the app key (the earlier calls of the same run counted too). Authenticated
(60/min) limit applies to key/secret calls.

## (e) `GET /database/search?q=...&type=release&per_page=1`

Result keys: `country`, `year`, `format`, `label`, `type`, `genre`, `style`, `id`, `barcode`, `master_id`,
`master_url`, `uri`, `catno`, `title`, `thumb`, `cover_image`, `resource_url`, `community`,
`format_quantity`, `formats`.

- `title` is `"Artist - Title"` combined (there is no separate artist field); split on the first ` - `.
- `year` is a string, `country` a string, `format` an array of strings (e.g. Vinyl, LP, Album),
  `barcode` an array of strings, `master_id` a number, `thumb` a string URL.

## Scheduled job

`workers/cron` (Worker `disclens-cron`, cron `* * * * *`) runs `runTick` from `src/lib/server/jobs/tick.ts`.
Every `/releases/{id}?curr_abbr=X` call uses the stored OAuth token of a user who has the release and that
user's currency (app-key auth ignores `curr_abbr`, see above). Cloudflare limits (checked in Cloudflare's docs):
Workers Free allows 50 external subrequests per invocation, so the Discogs call budget is capped at 40
(`DEFAULT_BUDGET`; `parseTickSize` clamps `TICK_BUDGET` to it), which leaves room for the 429 retries of the client
(up to two per call; a call still answered 429 stops the tick). D1 on the free plan allows 50 queries per Worker
invocation, where "a `db.batch()` call counts as a single query, not one query per statement" and a batch is one
transaction. The tick sends all its end-of-tick writes in one `db.batch()`, so what counts is D1 round trips (pick +
selections + pending-backoff lookups + 1 batch), measured in the tests: at most 40 asserted, 37 measured in the worst
case below. CPU time on Workers Free is 10 ms per invocation, Cron Triggers included. The app runs on free plans only,
so the deployed tick is small (see "Free-plan sizing" below) and the numbers in this section are the caps, not the
defaults.

- `wrangler deploy --dry-run --outdir <tmp>` from `workers/cron`: succeeded, total upload 238 KiB (gzip 17.6 KiB),
  binding `env.DB`. Nothing was uploaded.
- Local run (`npm run cron:dev` with `--persist-to .wrangler/crontest`, `DISCOGS_MOCK=1`, 1 user with a token,
  60 unenriched releases in the collection, 15 of them also wanted), `GET /__scheduled`:
  - tick 1: `enriched=40 priced=40 stoppedBy=budget`, 44 ms for the whole request (wrangler's own timing);
  - tick 2: `enriched=20 priced=20 stoppedBy=empty` (20 ms); tick 3: `enriched=0 priced=0 stoppedBy=empty` (10 ms).
  - All 15 wanted releases got today's snapshot as part of their enrichment call (10 in tick 1, 5 in tick 2).
- CPU time: `wrangler dev` does not print CPU time and the mock fetch answers instantly, so only the wall-clock
  figure above exists. It cannot show whether a real 40-call tick stays inside the free plan's 10 ms CPU limit
  (real calls are mostly I/O wait, which is not CPU, but parsing 40 responses and building the batch is). Size for the free plan
  (see "Free-plan sizing") and read the CPU time of the cron Worker and of the sync step from the Cloudflare dashboard
  after the first deploy.
- D1 reads per day: see "Read cost" below (per-user selection; the idle cost follows the number of users, not the collections).

### Read cost

Design (per-user selection, see the header comment of `src/lib/server/jobs/tick.ts`): the job never selects work for
all users at once. One statement reads the token-holding users joined to `job_state` (`LEFT JOIN`, defaults for a
user without a row) and picks at most 6, least recently served first, whose flags say work may be pending. Each
picked user then gets up to four bounded queries (enrichment; on slow ticks also want snapshots, never-priced
collection releases, stale collection prices), each scoped to that user's own rows and driven by the primary keys
of `collection_items (user_id, instance_id)` and `wants (user_id, release_id)`, with `release_prices`,
`price_snapshots`, `fetch_backoff` and `releases` reached by their primary keys. A user's holdings are scanned at
most once per priority per reset, not every tick: a selection that comes back short sets its done flag
(`enrich_done`, `unpriced_done`; `snap_day` and `stale_day` hold the UTC day) and the user drops out of the pick
query. The flags are reset by a finished sync (which also sets `reset_at`) and by a login (the row is deleted).
Backed-off pairs are retried by a targeted mechanism, not a periodic reset: when a fetch fails with a backoff, the
user's `retry_at` keeps the earliest `retry_after` among its failed pairs; the pick query brings the user back once
`retry_at <= now` (on a non-slow tick once, for priority 1; the other priorities on the next slow tick), with all
its flags treated as not done, and the flags and `retry_at` are rewritten from what that tick found. A 401 or an
undecryptable token sets `auth_failed_at`; that user is not picked for 24 hours.

Cost per tick, in two different units, both measured with a counter in the unit tests. A D1 round trip is each
`.all()/.first()/.run()` outside a batch, or one whole `db.batch()`; it is what the 50-queries-per-invocation limit
counts. A prepared statement is one SQL statement; of those, about 7 to 15 travel in the single batch. "Slow tick":
the UTC minute of the day is divisible by `TICK_SLOW_EVERY` (every tick with the deployed value 1).

| Tick | Prepared statements | D1 round trips |
| --- | --- | --- |
| No pending user, not a slow tick (any number of users) | 1 (the pick) | 1 |
| No pending user, slow tick | 4 (pick + three prune deletes) | 2 (pick, one prune batch) |
| 6 users, slow tick, work in all four priorities (24 calls) | 34 (pick, 24 selections, 9 writes) | 26 |
| 6 users, slow tick, all four priorities each, every user going done with a pending backoff pair (24 calls) | 40 (pick, 24 selections, 6 pending-backoff, 9 writes) | 32 |
| Worst case reached by a test: slow tick, 6 users, five cut at priority 4 by their share, the sixth using one call so a second pass runs, a pending backoff pair for every user (40 calls) | asserted <= 50 | 37 (pick 1, selections 29, pending-backoff 6, batch 1), asserted equal to 37 and <= 40; 50 is the Cloudflare limit |
| Same, by arithmetic | | at most 1 + 30 selections + 6 pending-backoff + 1 batch = 38 |

The prune batch (slow ticks only) deletes old `fetch_backoff` rows (30 days past `retry_after`), expired `sessions` and
`price_snapshots` older than 90 days. All three are index-driven (migration 0009 adds the indexes; the unit tests check
EXPLAIN QUERY PLAN), so an idle prune reads next to no rows.

Every statement binds at most 100 parameters (the job_state upsert takes 10 users per statement; the statement that gives other holders a retry_at takes 33 failed pairs), independent of the number of users (a unit test with 30 token users
fails any statement over 100). The pick statement binds 5 values.

Rough rows read per day, an estimate and not a measurement on D1:

- Steady state, 1,000 users with 5,000 items each, all flags done (not the deployment: the owner and a few relatives): every tick runs the pick, which reads the user
  rows and looks up each `job_state` row: about 1,440 ticks x 1,000 user rows = 1.4M, plus about as many
  `job_state` primary-key lookups, so about 2.9M rows per day, independent of the size of the collections.
- There is no daily rescan: a user is scanned again only when a sync finished for it, when it logs in again, or
  when one of its backed-off pairs comes due. With a typical few failing pairs per day that is a small fraction of
  the users, each costing about 34k rows for one full re-evaluation (5,000 collection items and 1,000 wants: roughly
  12k for enrichment, 2k for want snapshots, 10k for never-priced, 10k for stale prices). The steady-state figure
  above is therefore the estimate to plan with; a first sync or a burst of failing pairs adds the 34k rows per
  affected user. Whether the free plan's 5M rows per day holds depends on how many users are re-evaluated per day
  (about 100 per day would use it up), which is not measured.
- A due retry costs one extra statement (the earliest backoff still pending among the user's holdings) so that a pair
  that was not yet due is not forgotten; six due users on a slow tick measured 38 statements.

Known limit, closed: a sync that finishes while a tick is running sets `reset_at` (a fresh clock reading taken when its
`done` batch is built, not the time the step started); the tick's final upsert keeps the flags the sync left for any row
whose `reset_at` is at or after the tick's start (a tie keeps them; decided inside the SQL statement). What remains is the
few milliseconds between the sync building its batch and committing it.

Pairs already in `fetch_backoff` (put there by another user, or before a login deleted the `job_state` row, or before
migration 0007) are skipped by the selections. For every user whose flags go done in a tick, one bounded statement reads
the earliest pending `retry_after` among that user's holdings in its currency and `retry_at` becomes the earliest of that
and this tick's own failures, so such a pair is retried when it is due. Budget left after the first pass goes to the users
whose selection was cut off by their share (second pass, still within the 50-statement bound).

Free-plan sizing. The cron Worker reads three plain vars (wrangler `vars`, not secrets): `TICK_BUDGET` (Discogs calls per
tick, integer clamped to 1..40, default 6), `TICK_USERS` (users served per tick, clamped to 1..6, default 3) and
`TICK_SLOW_EVERY` (slow-tick interval in minutes, clamped to 1..60, default 1); a missing or invalid value falls back to
the default. `workers/cron/wrangler.jsonc` sets 6, 3 and 1. Capacity is budget x 1440 / slow interval, shared by all
priorities: with 6 and 1 that is 8,640 Discogs calls a day (`runTick` itself keeps 10 as the default of its parameter,
which the tests rely on; the deployed value comes from the var). A 1,000-item wantlist needs 1,000 calls a day for its
snapshots, so it completes in about a day when nothing else competes; priority 2 also rotates (never-priced wants first,
then the oldest `release_prices.checked_at`), so a wantlist larger than a day's capacity is covered over several days
instead of the same lowest release ids every day. These numbers are deliberately small to stay under the 10 ms CPU
limit of Workers Free; the vars can be raised later without a code change (the caps are the 40 calls and 6 users
described above, whose worst case is the 37 round trips measured by the test). The CPU time of the cron Worker and of
the sync step is not known yet: read both from the Cloudflare dashboard after the first deploy and raise the vars only
while they stay under 10 ms.

D1 Free daily limits (Cloudflare docs): 5 million rows read and 100,000 rows written per day, 50 queries per Worker
invocation. Estimated cost at the deployed values, for the owner plus a few relatives (say 5 users): an idle tick reads
the 5 user rows and their `job_state` rows plus the prune probes, about 10 to 15 rows, so 1,440 ticks read about 15,000
to 22,000 rows a day, around 0.4 % of the limit (the interval of 1 minute makes this 10 times the old 10-minute figure
for the slow queries, but the pick already ran every minute). Writes: at most 8,640 calls a day, each writing a
`release_prices` row and, for want snapshots, a `price_snapshots` row with its index entry, plus one `job_state` row per
served user per tick (up to 4,320): roughly 35,000 rows written a day at full capacity, about a third of the limit. These
are estimates, not measurements on D1.

EXPLAIN QUERY PLAN of the priority 3 and 4 selections (local D1, `sqlite_autoindex_*` are the primary keys; the
`fc` column is one more primary-key lookup on `fetch_backoff` per returned row). Both start from the user's own rows
and reach everything else by primary key; none uses a scan of a whole table:

```
P3  SEARCH ci USING INDEX sqlite_autoindex_collection_items_1 (user_id=?)
    CORRELATED SCALAR SUBQUERY 1
      SEARCH rp USING COVERING INDEX sqlite_autoindex_release_prices_1 (release_id=? AND currency=?)
    CORRELATED SCALAR SUBQUERY 2
      SEARCH b USING INDEX sqlite_autoindex_fetch_backoff_1 (release_id=? AND currency=?)
    USE TEMP B-TREE FOR DISTINCT
P4  SEARCH ci USING INDEX sqlite_autoindex_collection_items_1 (user_id=?)
    CORRELATED SCALAR SUBQUERY 1
      SEARCH b USING INDEX sqlite_autoindex_fetch_backoff_1 (release_id=? AND currency=?)
    SEARCH rp USING INDEX sqlite_autoindex_release_prices_1 (release_id=? AND currency=?)
    USE TEMP B-TREE FOR DISTINCT
    USE TEMP B-TREE FOR ORDER BY
```

No selection uses `idx_release_prices_checked_at`, so migration 0008 drops it. (The plans were taken on empty tables,
without `ANALYZE`; the temp B-trees sort only the user's own candidate rows.)
