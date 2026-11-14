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
