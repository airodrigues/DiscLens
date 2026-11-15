# Discogs API probe findings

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
user's currency (app-key auth ignores `curr_abbr`, see above). Budget per tick: 40 calls (the free plan allows
about 50 outbound requests per invocation); at most about 13 D1 statements per tick at that budget.

- `wrangler deploy --dry-run --outdir <tmp>` from `workers/cron`: succeeded, total upload 238 KiB (gzip 17.6 KiB),
  binding `env.DB`. Nothing was uploaded.
- Local run (`npm run cron:dev` with `--persist-to .wrangler/crontest`, `DISCOGS_MOCK=1`, 1 user with a token,
  60 unenriched releases in the collection, 15 of them also wanted), `GET /__scheduled`:
  - tick 1: `enriched=40 priced=40 stoppedBy=budget`, 44 ms for the whole request (wrangler's own timing);
  - tick 2: `enriched=20 priced=20 stoppedBy=empty` (20 ms); tick 3: `enriched=0 priced=0 stoppedBy=empty` (10 ms).
  - All 15 wanted releases got today's snapshot as part of their enrichment call (10 in tick 1, 5 in tick 2).
- CPU time: `wrangler dev` does not print CPU time and the mock fetch answers instantly, so only the wall-clock
  figure above exists. It cannot show whether a real 40-call tick stays inside the free plan's 10 ms CPU limit
  (real calls are mostly I/O wait, which is not CPU). Check the CPU time in the Workers metrics after the first deploy.
- Local D1 reads per day: an idle tick reads only the pending releases (indexed), today's wants and the
  collection items whose price is stale. The stale-collection check scans `collection_items` every minute, which
  grows with the collection size; watch D1 "rows read" on the free plan (5M per day) once libraries are large.

### Read cost

Design: priority 1 (enrichment) runs behind a one-row guard: an unenriched release that is held (collection or
wantlist) by a user with a token and whose (release, that user's currency) pair is not in backoff. Releases that
only token-less users hold, that nobody holds, or that are in backoff do not trigger it. Priorities 2 to 4 (daily
want snapshots, collection releases never priced, stale collection prices) only run on ticks whose UTC minute is
divisible by 10. All selections join `users` and bind a constant number of parameters (the dead users as one JSON
array, `now`, the limit, a day or a cutoff), so the number of users does not matter. Priority 4 numbers only the
400 oldest stale candidates (read through `idx_release_prices_checked_at`); priorities 1 to 3 number the rows that
need work, so the cost follows the backlog, not the collection size. Pairs in `fetch_backoff` are skipped by every
phase, and on 10-minute ticks backoff rows more than 30 days past their `retry_after` are deleted.

Priorities 2 to 4 yield to priority 1: on a tick where priority 1 spends the whole budget they are not even
selected, so a large enrichment backlog (a first sync) delays snapshots and price refreshes until it is drained.

Statements per tick (D1 statements, not Discogs calls):

| Tick | Statements |
| --- | --- |
| Nothing serviceable for priority 1, minute not divisible by 10 | 1 (the guard) |
| Same, minute divisible by 10 and nothing to fetch (idle) | 6: guard, users, wants, never-priced, stale, backoff prune |
| Priority 1 uses the whole budget of 40 | about 9 to 12 (+1 prune on a 10-minute tick): guard, users, 1 selection, 2 enrich updates, 3 price upserts, up to 3 snapshot upserts, 1 backoff delete |
| 40 failing items | about 5: guard, users, 1 selection, 2 backoff upserts |

Every write chunk stays within 100 bound parameters (checked by a unit test that fails on any statement over 100).

Rough rows read per day for one user with 5,000 collection items and 1,000 wants, everything already enriched and
priced (the steady state): 1,296 non-10 ticks x about 1 row (guard) = 1.3k; 144 idle 10-minute ticks x about
18k rows (wants 1,000 + snapshot lookups 1,000 + backoff lookups, collection scan 5,000 + `release_prices` lookups
5,000 + backoff lookups, stale index scan 0) = about 2.6M. Total about 2.6M of the free plan's 5M rows read per day,
almost all from the never-priced scan of `collection_items`. These are estimates, not measured on D1. More users add
their own collection and wants to those scans; the next lever is running the never-priced phase hourly. A guard that
stays true for a serviceable release in a long backoff costs nothing extra: backed-off pairs do not satisfy it.
