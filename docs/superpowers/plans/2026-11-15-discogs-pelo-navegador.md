# Discogs from the Browser — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every Discogs call leaves the user's browser (their own IP); the Worker only signs requests (HMAC-SHA1, OAuth params in the query string), validates what the browser brings back, and stores it per user.

**Architecture:**
- **Signing:** a pure signing module builds signed `https://api.discogs.com/...` URLs for a closed allowlist.
- **Server routes:** they hand out signed URLs (login, sync, Garimpo, background work), then accept the raw Discogs bodies and run the existing validators and writers.
- **Accounts:** an account is identified by the hash of its token pair. A 6-digit device code links more devices.
- **Per-user data:** every table that held shared Discogs data gets `user_id` in its key.
- **Background work:** the cron Worker keeps only cleanup. Countries and prices are fetched by a browser worker while the app is open.

**Tech Stack:** SvelteKit 3 / Svelte 5 + TypeScript, adapter-cloudflare (base `/disclens`), Cloudflare D1, Paraglide (pt/en), Vitest (@cloudflare/vitest-plugin), Playwright.

**Spec:** `docs/superpowers/specs/2026-11-15-discogs-pelo-navegador-design.md` (approved 2026-11-15). Read it before your task, and AGENTS.md before anything.

## Global Constraints

- **AGENTS.md rules apply:**
  - no push/deploy;
  - TDD, one commit per task on `fase-1`;
  - tests never touch the real Discogs;
  - never two e2e/build processes at once;
  - relative imports only in `src/lib/server/{db,discogs,jobs}` and `src/lib/types.ts`;
  - UI text in `messages/pt.json` + `messages/en.json`;
  - touch targets ≥ 44 px, no horizontal scroll at 390 px;
  - free Cloudflare plan only.
- **Working directory:** run every command from the uppercase path `Z:\etc\webapps\DiscLens`.
- **No server calls to Discogs:** after Task 7, nothing under `src/` or `workers/` may `fetch` `api.discogs.com` from server code. The only server-side Discogs code is URL signing.
- **Signing:**
  - method `HMAC-SHA1` (RFC 5849), `oauth_*` parameters in the query string, never an `Authorization` header;
  - the browser sends no custom headers to Discogs, so it stays a CORS "simple" GET with no preflight;
  - the consumer secret never leaves the server;
  - the user token secret crosses the browser only once, in the login `access_token` response, and is never stored client-side.
- **Signable allowlist** (GET only):
  - `/oauth/request_token`, `/oauth/access_token`, `/oauth/identity`;
  - `/users/{me}`, `/users/{me}/collection/folders`, `/users/{me}/collection/folders/0/releases`, `/users/{me}/wants`, `/users/{me}/collection/value`, where `{me}` is the session account's stored username, URL-encoded;
  - `/releases/{id}`, `/masters/{id}/versions`, `/database/search`.
- **Allowed query keys:**
  - listings: `page` (1–10000), `per_page` (≤100);
  - `/releases/{id}`: `curr_abbr` must equal the user's currency;
  - `/masters/{id}/versions`: `per_page` (≤5);
  - `/database/search`: the keys `parseSearchParams` accepts today plus `type=release` and `per_page=20`.
- **Every new or changed POST route** checks `isSameOrigin(request, url)` (`src/lib/server/origin.ts`) and answers 403 `{error:'forbidden'}` otherwise.
- **Account key:** `users.token_hash` = hex SHA-256 of `key + '\n' + secret` of the access token, UNIQUE. A matched account never has its stored token overwritten by a match.
- **Client pacing:**
  - background worker ≤ 20 Discogs calls/min;
  - one tab only (the `dl_sync_lock` cross-tab lock);
  - only while `document.visibilityState === 'visible'`, `navigator.onLine`, and no sync is running;
  - any `fetch` rejection to Discogs while online → pause 60 s. A Discogs 429 arrives without CORS headers, so it shows up as a network error.
- **Session lifetime:** 365 days, extended back to 365 days whenever fewer than 300 remain at read time (at most one write every ~65 days).
- **Device code:**
  - 6 decimal digits, valid 10 minutes, single use, stored as SHA-256 only;
  - failed redemptions are counted globally per 10-minute window; after 30 failures the window answers 429 `{error:'rate_limited'}`.
- **Freshness rules stay** (`src/lib/freshness.ts`, `FRESH_MS` = 6 h, shared client clock `src/lib/now.svelte.ts`). Wants are due for a price when `checked_at` is NULL or older than 5 h. Snapshots are one row per user per release per day (`INSERT OR IGNORE`).
- **Mock mode:**
  - with `DISCOGS_MOCK=1`, and only on `localhost`/`127.0.0.1`, signed URLs point to `${url.origin}/disclens/__mock/discogs<path>?…`, served from the existing fixtures;
  - the route answers 404 outside mock mode;
  - e2e failure injection uses Playwright `page.route` on that path.

## Review Focus

1. **Forged bodies.** A user posts a forged or garbage body (wrong page, wrong release id, oversized arrays, non-JSON). Expect: the step fails with the existing codes, nothing is written, and no other user's rows change. Owned by Tasks 2, 5, 6 and 7 (each has an isolation or validation test).
2. **Expired login cookie.** The login is replayed or completed without the `dl_oauth` cookie, or from another origin. Expect: 400/403, no session, and the cookie is consumed on success. Owned by Task 4.
3. **Discogs unreachable mid-run.** A network error or 429 hits during a sync page or a worker batch. Expect: the sync shows `rate_limited`/`discogs_unavailable` and resumes later; the worker pauses 60 s and loses no state. Owned by Tasks 5 and 7 (e2e with `page.route(...).abort()`).
4. **Two tabs open, or the tab hidden.** Expect: only one tab runs the worker, it stops when hidden and resumes when visible, and it never runs during a sync. Owned by Task 7.
5. **Currency change on Discogs.** Expect: the next sync updates the currency, the user's old-currency prices are deleted, and no price in the old currency is ever shown. Owned by Tasks 2 and 5.

---

### Task 1: Signed URLs and the local mock route (Sonnet)

**Files:**
- Create: `src/lib/server/discogs/sign.ts`, `src/routes/__mock/discogs/[...path]/+server.ts`
- Modify: `src/lib/server/discogs/mock.ts` (export a function that answers one URL from fixtures; add `/oauth/request_token` and `/oauth/access_token` answers if missing)
- Test: `tests/unit/sign.test.ts`, `tests/e2e/mock-route.spec.ts`

**Interfaces:**
- Produces, in `sign.ts`:
  - `export type DiscogsQuery = Record<string, string | number>;`
  - `export interface SignEnv { DISCOGS_CONSUMER_KEY: string; DISCOGS_CONSUMER_SECRET: string; DISCOGS_MOCK?: string; ALLOW_MOCK?: string }`
  - `export function discogsBase(env: SignEnv, origin: string): string`: `'https://api.discogs.com'`, or `${origin}/disclens/__mock/discogs` when `mockActive(env)`.
  - `export async function signUrl(env: SignEnv, origin: string, path: string, query: DiscogsQuery, token?: { key: string; secret: string }, extraOauth?: Record<string, string>, now?: () => number, nonce?: () => string): Promise<string>`: full URL with `oauth_consumer_key, oauth_nonce, oauth_signature_method=HMAC-SHA1, oauth_timestamp, oauth_version=1.0, [oauth_token], ...extraOauth, oauth_signature`.
    - The signature base string always uses the **real** `https://api.discogs.com` path, so mock URLs carry the same signature.
    - Use RFC 3986 encoding (`encodeURIComponent` plus `!'()*`).
  - `export function baseString(method: 'GET', url: string, params: Record<string, string>): string` (exported for the test).
  - `export function allowedRequest(path: string, query: DiscogsQuery, me: { username: string; currency: string } | null): boolean`: implements the allowlist from Global Constraints. `null` = not logged in, which allows only `/oauth/request_token` and `/oauth/access_token`.
- Produces, mock route: `GET /disclens/__mock/discogs/<path>?<query>`.
  - Outside mock mode or off localhost: 404.
  - Otherwise: ignores `oauth_*`, answers like `createMockFetch` would for `https://api.discogs.com/<path>?<other query>`, and adds `access-control-allow-origin: *`.

- [ ] **Step 1: Write the failing tests**

  - `baseString` reproduces the RFC 5849 §3.4.1.1 normalization: sorted, encoded params, `GET&<enc url>&<enc params>`, with the spec's example params moved to a GET.
  - `signUrl` signature equals `createHmac('sha1', enc(cs)+'&'+enc(ts)).update(base).digest('base64')` from `node:crypto`, with fixed `now`/`nonce`. Cover both with and without a token (no token → key `enc(cs)+'&'`).
  - `signUrl` output has no `Authorization`-only fields missing (all `oauth_*` present in the query), and `discogsBase` switches only when `DISCOGS_MOCK=1` and `ALLOW_MOCK=1`.
  - `allowedRequest` cases:
    - `/users/other/wants` with `me.username='me'` → false;
    - `/users/me/wants?page=2&per_page=100` → true; `per_page=101` → false;
    - `/releases/12?curr_abbr=EUR` with currency BRL → false;
    - `/releases/abc` → false;
    - unknown query key → false;
    - `/oauth/identity` with `me=null` → false;
    - `/oauth/request_token` with `me=null` → true.
  - e2e `mock-route.spec.ts`:
    - `GET /disclens/__mock/discogs/releases/<a fixture id>?oauth_token=x` → 200 JSON with that id and `access-control-allow-origin: *`;
    - `/disclens/__mock/discogs/oauth/identity` → the identity fixture.

- [ ] **Step 2: Run** `npm run test -- sign` and `npx playwright test tests/e2e/mock-route.spec.ts`. Expected: FAIL (module/route missing).
- [ ] **Step 3: Implement** `sign.ts` with `crypto.subtle` HMAC SHA-1, and the mock route using the mock module (localhost guard via `isLocalHost(url.hostname)` plus `mockActive(discogsEnv(url))`).
- [ ] **Step 4: Run** the same commands, then `npm run check`. Expected: PASS, 0 errors.
- [ ] **Step 5: Commit** `feat: sign Discogs URLs with HMAC-SHA1 and serve fixtures locally`

### Task 2: Per-user Discogs data (Sonnet)

**Files:**
- Create: `migrations/0011_per_user_data.sql`
- Modify:
  - `src/lib/server/db/{sync,facets,library,badge}.ts`, `src/lib/server/{deals,dig,dashboard,collection-page}.ts`, `src/lib/server/jobs/tick.ts` (queries only; Task 7 replaces the Discogs part);
  - `scripts/gen-seed.mjs`, `seed/dev.sql` (regenerated);
  - `tests/unit/reference-*.ts` and any test that inserts releases/prices.
- Test: `tests/unit/per-user.test.ts`, plus the existing equivalence tests.

**Interfaces:**
- Produces, schema after 0011. The migration drops and recreates these tables, since there is no production data. Only `releases`, `release_prices`, `price_snapshots`, `fetch_backoff` change.
  - `releases(user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, id INTEGER NOT NULL, … same columns …, PRIMARY KEY(user_id, id))`. Indexes `(user_id, master_id)`, `(user_id, enriched_at)`.
  - `release_prices(user_id …, release_id …, lowest_price REAL, num_for_sale INTEGER NOT NULL, checked_at TEXT NOT NULL, PRIMARY KEY(user_id, release_id))`, with no currency column, because prices are always in the user's current currency.
  - `price_snapshots(user_id, release_id, day, lowest_price, num_for_sale, PRIMARY KEY(user_id, release_id, day))`.
  - `fetch_backoff(user_id, release_id, fail_count, retry_after, PRIMARY KEY(user_id, release_id))`, keeping today's other columns minus currency.
- Every join between `collection_items`/`wants` and `releases`/`release_prices`/`price_snapshots` also matches `user_id`.
- Produces: `export function clearUserPrices(db: D1Database, userId: number): D1PreparedStatement[]` in `src/lib/server/db/sync.ts`. It deletes the user's `release_prices`, `price_snapshots` and `fetch_backoff`, and is run in the same batch that changes `users.currency`.

- [ ] **Step 1: Write the failing test** `per-user.test.ts`. Two users hold release 100 with different titles and prices. The dashboard facets, collection page, deals, Garimpo match entries, library and badge for user A never show user B's title or price. Deleting user B removes only B's rows. A currency change for A deletes A's prices only.
- [ ] **Step 2: Run** `npm run test -- per-user`. Expected: FAIL.
- [ ] **Step 3: Implement** the migration and the query changes. Regenerate the seed (`npm run db:seed:gen`), where every release row now carries its owner's `user_id`. Update the reference oracles the same way.
- [ ] **Step 4: Run** `npm run test`, `npm run check`, then one full `npm run e2e`. Expected: all green. Known flakes, rerun alone: install, library "390px collection (list)", auth "401 ends the session", attribution "release rows link".
- [ ] **Step 5: Commit** `feat: keep Discogs data per user`

### Task 3: Accounts by token, long sessions, device codes (Sonnet)

**Files:**
- Create: `migrations/0012_accounts.sql`, `src/lib/server/db/accounts.ts`, `src/routes/api/device/code/+server.ts`, `src/routes/api/device/redeem/+server.ts`
- Modify: `src/lib/server/session.ts`, `src/lib/server/db/users.ts`, `src/routes/(app)/settings/+page.svelte`, `src/routes/+page.svelte` (landing: "Tenho um código"), the logout confirmation, `messages/*.json`, `seed/dev.sql` (`token_hash` for seed users that have tokens)
- Test: `tests/unit/accounts.test.ts`, `tests/unit/session.test.ts`, `tests/e2e/device-code.spec.ts`

**Interfaces:**
- Schema:
  - `users` gains `token_hash TEXT UNIQUE` and `discogs_id INTEGER`. `users.id` stays `INTEGER PRIMARY KEY`; new rows take the next rowid.
  - New tables:
    - `device_codes(code_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at TEXT NOT NULL)`
    - `device_code_failures(window TEXT PRIMARY KEY, count INTEGER NOT NULL)`
- `accounts.ts` produces:
  - `export async function tokenHash(t: { key: string; secret: string }): Promise<string>`
  - `export async function findOrCreateAccount(db: D1Database, encKey: string, t: { key: string; secret: string }, current: { userId: number; discogsId: number | null } | null, claimedDiscogsId: number | null): Promise<{ userId: number; created: boolean }>`
    - hash match → that account, token untouched;
    - else if `current` and `claimedDiscogsId !== null` and `current.discogsId === claimedDiscogsId` → store the new token, encrypted with context `'user-token'`, plus its hash on `current.userId`;
    - else → insert a new user. Username `''`, currency `'USD'`, `discogs_id` = `claimedDiscogsId`.
  - `export async function issueDeviceCode(db: D1Database, userId: number): Promise<{ code: string; expiresAt: string }>`: 6 digits from `crypto.getRandomValues`; deletes the user's previous codes.
  - `export async function redeemDeviceCode(db: D1Database, code: string, now?: Date): Promise<number | 'invalid' | 'rate_limited'>`
- Routes:
  - `POST /api/device/code` (logged in) → `{code, expiresAt}`.
  - `POST /api/device/redeem {code}` → on success `createSession` and `{ok:true}`; else 400 `{error:'invalid'}` / 429 `{error:'rate_limited'}`.
- `session.ts`: `SESSION_DAYS = 365`, and `readSession` extends `expires_at` (and the cookie) when fewer than 300 days remain.
- UI copy, pt (add en equivalents):
  - Settings section "Conectar outro aparelho": button "Gerar código", then the code shown big plus "Válido por 10 minutos".
  - Landing link "Tenho um código", opening a numeric field and an "Entrar" button.
  - Logout confirmation text: "Seu histórico fica nesta conta; para entrar em outro aparelho, use \"Conectar outro aparelho\" antes de sair."

- [ ] **Step 1: Write the failing tests**
  - `findOrCreateAccount`: the three branches above, and a matched account keeps its old `token_enc`.
  - Device code: a code works once; it fails after 10 minutes (injected `now`); a 31st failure in a window returns `rate_limited`; the stored value is not the plain code.
  - Session: extension happens only under 300 days left.
  - e2e: logged-in user 1 generates a code; a fresh context redeems it on the landing and sees user 1's dashboard; reusing the code fails with the pt error text; the redeem POST from another Origin → 403.
- [ ] **Step 2: Run** `npm run test -- accounts session` and `npx playwright test tests/e2e/device-code.spec.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm run test`, `npm run check`, one full `npm run e2e`. Expected: green.
- [ ] **Step 5: Commit** `feat: accounts by token, one-year sessions and device codes`

### Task 4: Login through the browser (Sonnet)

**Files:**
- Create:
  - `src/routes/auth/login/+page.svelte`, `src/routes/auth/callback/+page.svelte` (replacing the `+server.ts` files);
  - `src/routes/api/auth/{request,request-done,access,complete,profile}/+server.ts`;
  - `src/lib/login-flow.ts` (client).
- Modify: `src/lib/server/auth-flow.ts` (server half only: cookie sealing and checks; no Discogs calls), `src/lib/server/discogs/client.ts` (remove `requestToken`/`accessToken`), messages
- Test: `tests/unit/auth-flow.test.ts`, `tests/e2e/auth.spec.ts` (rewritten for the new flow)

**Interfaces:**
- Consumes: `signUrl`, `allowedRequest` (Task 1); `findOrCreateAccount`, `createSession` (Task 3).
- Routes (`src/routes/api/auth/{request,request-done,access,identity,complete,profile}/+server.ts`), all POST with the same-origin check:
  - `request` → `{url}` signed for `/oauth/request_token` with `extraOauth {oauth_callback: <origin>/disclens/auth/callback}`, no token.
  - `request-done {key, secret}` → seals `{key, secret}` in `dl_oauth` (context `'oauth-cookie'`, 600 s, as today) → `{authorizeUrl: 'https://www.discogs.com/oauth/authorize?oauth_token=<key>'}`. In mock mode, the mock callback URL with `oauth_verifier=mock-verifier` instead.
  - `access {oauthToken, verifier}` → requires `dl_oauth` with the same key → `{url}` signed for `/oauth/access_token` with the request token and `extraOauth {oauth_verifier}`.
  - `identity {key, secret}` → requires `dl_oauth` (not consumed) → `{url}` signed for `/oauth/identity` with that posted token.
  - `complete {key, secret, identity}` → requires `dl_oauth`, deletes it. Validates `identity.id` (int) and `identity.username` (1–100 chars). Then `findOrCreateAccount(…, current session or null, identity.id)` → sets `username` and `discogs_id` on that account → `createSession` → `{ok:true}`.
  - `profile {user}` (logged in) → validates `user.curr_abbr` (`/^[A-Z]{3}$/`, else `'USD'`) → updates `currency`. A changed currency also clears the user's prices (`clearUserPrices`).
- `login-flow.ts` produces:
  - `export async function startLogin(fetchImpl?: typeof fetch): Promise<void>` → request → GET Discogs → parse `oauth_token`/`oauth_token_secret` → request-done → `location.assign(authorizeUrl)`.
  - `export async function finishLogin(params: URLSearchParams, fetchImpl?: typeof fetch): Promise<'ok' | 'error'>` → access → GET Discogs → parse → identity → GET Discogs → complete → then sign `/users/{name}` through `POST /api/discogs/sign`, fetch it, and post it to `profile`.
  - A failure at any step → `location.assign(base + '/?auth=error')`. Success → `/settings?sync=1`, as today.
  - The sign route, `POST /api/discogs/sign {path, query}` → `{url}` or 400 `{error:'not_allowed'}`, is created here (logged in; `allowedRequest` with the session's username and currency).
- The landing "Conectar com Discogs" link keeps pointing to `/disclens/auth/login`, now a page.

- [ ] **Step 1: Write the failing tests**
  - unit: `access` without `dl_oauth` → 400; with a mismatched token → 400; `complete` twice with one cookie → the second is 400.
  - e2e (mock): full login from the landing ends logged in, `/settings?sync=1` shown, user named from the identity fixture. Another Origin on `complete` → 403. `page.route` aborting the mock `request_token` → `?auth=error` banner.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Delete the server-side calls in `auth-flow.ts`.
- [ ] **Step 4: Run** `npm run test`, `npm run check`, one full `npm run e2e`. Expected: green.
- [ ] **Step 5: Commit** `feat: log in with Discogs from the browser`

### Task 5: Sync through the browser (Sonnet)

**Files:**
- Create: `src/routes/api/sync/next/+server.ts`
- Modify: `src/lib/server/sync.ts` (split call and apply), `src/routes/api/sync/step/+server.ts`, `src/lib/sync-core.ts`, `src/lib/sync-driver.svelte.ts`
- Test: `tests/unit/sync.test.ts` (adapted), `tests/unit/sync-core.test.ts`, `tests/e2e/sync.spec.ts`, `tests/e2e/freshness.spec.ts`

**Interfaces:**
- `sync.ts` produces:
  - `export async function nextSyncRequests(db: D1Database, user: User, signer: (path: string, query: DiscogsQuery) => Promise<string>, nowMs?: number): Promise<{ phase: SyncPhase; page: number; urls: string[] } | 'busy'>`
    - claims the step lock as `runSyncStep` does today;
    - the `folders` phase returns two URLs, `[/users/{me}, /users/{me}/collection/folders]`; every other phase returns one.
  - `export async function applySyncResponses(db: D1Database, user: User, step: { phase: SyncPhase; page: number }, responses: Array<{ status: number; body: unknown }>, nowMs?: number): Promise<SyncProgress>`
    - rejects with `SyncBusyError` if `step` is not the claimed phase/page;
    - maps `status` 401 → `unauthorized`, 429 → `rate_limited`, ≥500 → `discogs_unavailable`, `0` (network) → `rate_limited`;
    - otherwise runs today's validators and commits;
    - the 404 restart rule is unchanged.
  - `runSyncStep` and the server Discogs client calls in this file are removed.
- Routes:
  - `POST /api/sync/next` → `{phase, page, urls}`, or 409 `{error:'busy'}` / `{error:'no_token'}`.
  - `POST /api/sync/step {phase, page, responses}` → `SyncProgress`, or 401 (ends the session, as today) / 409 busy. The body is capped at 2 MB; anything bigger → 413.
- `sync-core.ts`: `SyncDeps.step` is replaced by `next(signal)` + `fetchDiscogs(url, signal) → {status, body}` + `post(step, responses, signal)`. A rejected fetch → `{status: 0, body: null}`. The lock, auto-sync, status line and abort behave as today.

- [ ] **Step 1: Write the failing tests**
  - unit: `applySyncResponses` with a forged body for the wrong page → `SyncBusyError`; with a garbage body → `unknown`, nothing written; with status 0 → `rate_limited`; with a currency change in the `folders` responses → prices cleared and currency updated.
  - sync-core: the runner calls `next` → `fetchDiscogs` → `post` per step, and stops at `done`.
  - e2e (mock): a full sync from Settings fills the collection. `page.route` aborting the mock collection page 2 → the error line shows `rate_limited` copy, and a retry resumes at page 2.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm run test`, `npm run check`, one full `npm run e2e`. Expected: green.
- [ ] **Step 5: Commit** `feat: sync from the browser`

### Task 6: Garimpo through the browser (Sonnet)

**Files:**
- Create: `src/routes/api/search/match/+server.ts`, `src/routes/api/release/[id]/match/+server.ts`
- Modify:
  - `src/lib/server/dig.ts`: `searchReleases`/`getReleaseDetail` take Discogs bodies instead of a client;
  - `src/routes/(app)/dig/+page.svelte`, or its client helper;
  - `src/routes/api/search/+server.ts` and `src/routes/api/release/[id]/+server.ts`: removed or turned into "give me signed URLs" GETs;
  - remove `src/routes/api/me/+server.ts` and `src/lib/server/discogs-guard.ts` if unused.
- Test: `tests/unit/dig.test.ts`, `tests/e2e/dig.spec.ts`, `tests/e2e/offline.spec.ts`

**Interfaces:**
- `dig.ts` produces:
  - `export async function matchSearch(db: D1Database, userId: number, body: unknown): Promise<ReleaseWithStatus[]>`: normalizes up to 20 results and drops the invalid ones.
  - `export async function matchRelease(db: D1Database, user: User, id: number, release: unknown, versions: unknown | null): Promise<ReleaseDetail>`:
    - requires `release.id === id`, else throws `DigFailure(400,'invalid')`;
    - stores the user's price in `release_prices (user_id, release_id)` with `checked_at` = now.
- Client: search signs `/database/search` through `POST /api/discogs/sign`, fetches it, and POSTs the body to `/api/search/match`. The detail view signs `/releases/{id}` with `curr_abbr` and `/masters/{mid}/versions` (`per_page 5`), fetches both, and POSTs them to `/api/release/{id}/match`. A network error → the existing `rate_limited` message. Offline behavior is unchanged.

- [ ] **Step 1: Write the failing tests**
  - unit: `matchRelease` with a mismatched id → invalid, nothing stored; user A's stored price is invisible to user B.
  - e2e (mock): search by name and barcode, then open a detail with price and versions (existing assertions, new flow). An aborted mock release fetch → the rate-limited message.
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npm run test`, `npm run check`, one full `npm run e2e`. Expected: green.
- [ ] **Step 5: Commit** `feat: Garimpo talks to Discogs from the browser`

### Task 7: Background worker in the browser; cron keeps only cleanup (Sonnet)

**Files:**
- Create: `src/lib/server/work.ts`, `src/routes/api/work/next/+server.ts`, `src/routes/api/work/done/+server.ts`, `src/lib/work-driver.svelte.ts`, `src/lib/work-core.ts`
- Modify:
  - `src/routes/(app)/+layout.svelte` (start the worker);
  - `src/lib/server/jobs/tick.ts`: drop priorities and Discogs calls; keep pruning;
  - add pruning of accounts with no session for 30 days, expired `device_codes`, and `device_code_failures` older than a day;
  - `workers/cron/index.ts`, `workers/cron/wrangler.jsonc`, `workers/cron/README.md`: no Discogs secrets, no `TICK_*` vars.
- Test: `tests/unit/work.test.ts`, `tests/unit/work-core.test.ts`, `tests/unit/tick.test.ts` (reduced), `tests/e2e/worker.spec.ts`

**Interfaces:**
- `work.ts` produces:
  - `export type WorkKind = 'enrich' | 'price';`
  - `export async function nextWork(db: D1Database, user: User, signer: (path: string, query: DiscogsQuery) => Promise<string>, limit = 5, now?: Date): Promise<Array<{ kind: WorkKind; releaseId: number; url: string }>>`
    - priority as today's tick: P1 releases without `enriched_at`; P2 wants with price NULL or older than 5 h; P3 never-priced collection releases; P4 prices older than `STALE_PRICE_DAYS`;
    - skips `fetch_backoff` rows whose `retry_after` is in the future;
    - at most one `db.batch()`.
  - `export async function applyWork(db: D1Database, user: User, results: Array<{ kind: WorkKind; releaseId: number; status: number; body: unknown }>, now?: Date): Promise<{ applied: number }>`
    - at most 5 results;
    - validates `body.id === releaseId`;
    - enrich → country/genres/styles/label as tick does today, `enriched_at`;
    - price → upsert `release_prices`, plus `INSERT OR IGNORE` of the day's snapshot;
    - status ≠ 200 → backoff as today;
    - one `db.batch()`.
- Routes, both logged in with the same-origin check:
  - `POST /api/work/next` → `{tasks}`, an empty array when nothing is due.
  - `POST /api/work/done {results}` → `{applied}`.
- `work-core.ts` produces `export function createWorker(deps: { next(): Promise<Task[]>; fetchDiscogs(url: string): Promise<{status:number; body:unknown}>; done(results): Promise<void>; canRun(): boolean; now?: () => number; sleep?: (ms:number)=>Promise<void> })` with:
  - pacing of 20 calls per rolling minute;
  - status 0 → pause 60 s;
  - an empty `next` → idle 5 minutes before asking again;
  - `canRun()` false → idle until it turns true.
- `work-driver.svelte.ts` wires `canRun` to: visible, online, no sync running, and holds the `dl_sync_lock` (the same lock as sync).
- The dashboard, wantlist and deals pages re-run their load (`invalidate`) at most once a minute while the worker applies results, so "atualizando…" turns into a price without a reload.

- [ ] **Step 1: Write the failing tests**
  - unit: `nextWork` order P1 > P2 > P3 > P4 and backoff skipping; `applyWork` with a mismatched id writes nothing; two price results on the same day write one snapshot.
  - work-core with a fake clock: never more than 20 fetches in 60 s; status 0 → no fetch for 60 s; hidden → stops.
  - tick: no Discogs fetch possible (the module no longer imports the client); orphan accounts older than 30 days are pruned.
  - e2e (mock): a seed user with releases lacking a country and wants without a price opens the dashboard. Within 30 s the map list shows a country, and the wantlist shows a price instead of "atualizando…". `page.route` abort → no further mock calls for 60 s (use `page.clock`).
- [ ] **Step 2: Run.** Expected: FAIL.
- [ ] **Step 3: Implement.** Delete `src/lib/server/discogs/client.ts`, or reduce it to types if still imported. Add a unit test asserting no file under `src/lib/server` or `workers/` contains `fetch(` together with `api.discogs.com`.
- [ ] **Step 4: Run** `npm run test`, `npm run check`, one full `npm run e2e`. Expected: green.
- [ ] **Step 5: Commit** `feat: countries and prices from the browser; cron keeps cleanup only`

### Task 8: Controller — docs, local real test, publish checklist

- [ ] Shots: landing with "Tenho um código", Settings with "Conectar outro aparelho", Garimpo detail, dashboard map filling.
- [ ] AGENTS.md:
  - replace the cron/tick capacity paragraph with the browser-worker model;
  - add the decisions (signing in the query, per-user tables, accounts by token hash, device codes, 1-year sessions, the mock route);
  - update the publication list:
    - widen the Cloudflare rate rule to `/disclens/auth/*` and `/disclens/api/*`;
    - the cron Worker needs no Discogs secrets;
    - apply migrations 0011–0012 remotely;
    - `npm run deploy` and `npm run deploy:cron`.
  - Commit `docs: record the browser-calls decisions`.
- [ ] Owner test locally with real login (`npm run dev:real`): login, sync, Garimpo, map/prices filling, device code from PC to phone (phone on the same Wi-Fi via the PC's LAN IP is not localhost, so mock is off; the real flow needs the published app — do this part after publishing).
- [ ] With owner authorization: publish (migrations remote, `npm run deploy`, `npm run deploy:cron`), then the owner's real test on `toolcraftweb.com/disclens`.
