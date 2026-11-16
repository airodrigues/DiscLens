# Song Search in the Garimpo — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A second Garimpo field searches by song name: a "Na sua coleção" section answered from stored track titles, and a paged "No Discogs" list (`track=` search), both with have/want markers.

**Architecture:** The background worker already fetches `/releases/{id}` in the browser; it now also sends the normalized track titles, which `applyWork` stores in `releases.tracks_text`. A new worker priority (PT) re-reads releases enriched before this change once. The song field calls a new local endpoint (`GET /api/search/tracks`, D1 only) and, in parallel, a signed `/database/search?track=…&sort=have` fetched by the browser and matched by the existing `POST /api/search/match`. Pressings of one master are folded into one row in the browser.

**Tech Stack:** SvelteKit 3 / Svelte 5, TypeScript, Cloudflare D1, Tailwind v4, Paraglide, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-11-16-busca-por-musica-design.md` (approved by the owner on 2026-11-16).

## Global Constraints

- The server never calls Discogs (`no-discogs-fetch.test.ts` must keep passing); every Discogs GET goes through `src/lib/discogs-fetch.ts` with a URL signed by `allowedRequest`.
- `src/lib/server/{db,discogs,jobs}`, `src/lib/types.ts` and any file they import (including the new `src/lib/tracks.ts`) use relative imports only.
- All UI copy lives in `messages/pt.json` and `messages/en.json`; Discogs data is not translated.
- Touch targets ≥ 44 px; search fields 52 px tall; no horizontal scroll at 390 px; status never by color or icon alone; radius 2 px; accent `#FFC83D` only for action/current/offer.
- Free Cloudflare plan: one song search = 1 Discogs call + 1 D1 round trip (`db.batch`); no new full-collection scans outside a user's own search.
- `tracks_text` limit: **8,000 characters**; local search limit: **50** rows; Discogs page size for songs: **50**; max page: **20**; term length: **2–100** characters; debounce **350 ms** (existing).
- Tests never call the real Discogs (`DISCOGS_MOCK=1`, fixtures in `src/lib/server/discogs/fixtures/`). Never run two `npm run e2e`/build processes at once.
- One commit per task on branch `fase-1`; no push, no deploy.

## Review Focus

1. **An old client (cached by the service worker) posts a work result without `tracks`** → the price/country is stored as today and `tracks_at` stays NULL (the release is re-read later); it must never be marked read with empty tracks. → Task 2 test.
2. **A song term with `%`, `_`, `'` or `"`** (e.g. `100% pure`) → matched literally, never as a wildcard. → Task 3 test.
3. **A release whose tracklist is empty, missing or only headings** → `tracks_text = ''` and `tracks_at` set, so PT never hands it out again. → Tasks 1 and 2 tests.
4. **The user types in the song field, then in the title field (or a new song) while a page is still loading** → the late answer is dropped; it never appends to the new list. → Task 5 e2e.
5. **"Carregar mais" returns a page whose rows all fold into already-shown masters** → the count and button still update, nothing duplicates, no automatic loop; the button is disabled while a page loads (no double call). → Tasks 4 and 5 tests.

---

### Task 1: Track text — migration, extraction, worker payload (Haiku)

**Files:**
- Create: `migrations/0017_release_tracks.sql`, `src/lib/tracks.ts`, `tests/unit/tracks.test.ts`
- Modify: `src/lib/work-core.ts` (`slimBody`), `tests/unit/helpers.ts` (migrate list), `tests/unit/work-core.test.ts` (`slimBody` block)

**Interfaces:**
- Produces: `TRACKS_MAX = 8000`; `tracksText(tracklist: unknown): string`; `cleanTracksText(v: unknown): string | null`; `slimBody(body)` now returns `{ id, country, lowest_price, num_for_sale, tracks }` where `tracks = tracksText(body.tracklist)` when `tracklist` is an array, else the key is absent.
- Columns: `releases.tracks_text TEXT`, `releases.tracks_at TEXT`; index `idx_releases_user_tracks ON releases(user_id, tracks_at)`.

- [ ] **Step 1: Write failing tests** in `tests/unit/tracks.test.ts`:
  - `tracksText([{type_:'track',title:'Águas de  Março'},{type_:'heading',title:'Side B'},{type_:'index',title:'Suite',sub_tracks:[{type_:'track',title:'Part I'}]}])` → `'aguas de marco\npart i'` (the index title itself is left out; sub_tracks enter).
  - entries without `type_` count as tracks; empty or non-string titles are skipped; `tracksText(undefined)`, `tracksText([])` and headings-only → `''`.
  - output longer than 8,000 chars is cut at 8,000 and never ends with `\n`.
  - `cleanTracksText('Águas De Março\n\nX')` → `'aguas de marco\nx'` (re-normalizes each line, drops empty lines); a number, object or null → `null`; a 20,000-char string → length ≤ 8,000.
  - `slimBody` (work-core test): with `tracklist` it has `tracks`; without `tracklist` it has no `tracks` key; it never carries `tracklist`.
- [ ] **Step 2: Run** `npx vitest run tests/unit/tracks.test.ts tests/unit/work-core.test.ts` — expect FAIL (module missing).
- [ ] **Step 3: Implement** `src/lib/tracks.ts` (uses `normalizeText` from `./text`) and the `slimBody` change; write the migration (two `ALTER TABLE releases ADD COLUMN`, one `CREATE INDEX`) and add it to `migrate()` in `helpers.ts`.
- [ ] **Step 4: Run** `npm run test` — expect PASS (whole unit suite, the migration runs everywhere).
- [ ] **Step 5: Commit** `feat: track titles extracted from release answers (migration 0017)`.

### Task 2: Worker stores tracks and re-reads old releases (Sonnet)

**Files:**
- Modify: `src/lib/server/work.ts`, `tests/unit/work.test.ts`

**Interfaces:**
- Consumes: `cleanTracksText` (Task 1), columns from Task 1.
- Produces: `PT_SQL` (exported, like `P1_SQL`); `nextWork` order P1 → (1 P2 slot when P1 fills) → P2 → **PT** → P3 → P4; PT tasks are `kind: 'price'`, no `copies`.

- [ ] **Step 1: Write failing tests** in `work.test.ts` (`applyWork` and `nextWork` blocks):
  - enrich 200 with `tracks: 'a\nb'` → row has `tracks_text='a\nb'`, `tracks_at=now`, country stored as before.
  - price 200 with `tracks` → tracks stored; the same result applied again with identical `tracks` writes **0 rows** to `releases` (use `countingDb` rows written, as the existing large-backlog test does).
  - 200 **without** `tracks` (enrich and price) → `tracks_at` stays NULL (Review Focus 1).
  - `tracks: ''` → `tracks_text=''`, `tracks_at` set; `tracks: 42` → treated as absent.
  - 404/410 → `tracks_text=''`, `tracks_at` set (only when NULL before).
  - `nextWork`: a held release with `enriched_at` set and `tracks_at` NULL is handed out as `price`; it comes after due wants and before never-priced (P3) ones; it never displaces P1 enrich tasks; a release in active backoff is skipped; a release with `tracks_at` set is not handed out by PT; PT runs even when `work_scan_after` is in the future.
- [ ] **Step 2: Run** `npx vitest run tests/unit/work.test.ts` — expect FAIL.
- [ ] **Step 3: Implement.** `PT_SQL` mirrors `P1_SQL` (`INDEXED BY idx_releases_user_tracks`, `tracks_at IS NULL AND enriched_at IS NOT NULL`, held by collection or wants, not backed off, no `ORDER BY`, `LIMIT ?3`) and joins the **first** `db.batch` (no new round trip). In `applyWork`: the enrich `UPDATE` also sets `tracks_text`/`tracks_at` when `cleanTracksText(body.tracks)` is a string; for price results a separate `UPDATE … WHERE user_id=?1 AND id=?2 AND (tracks_at IS NULL OR tracks_text IS NOT ?3)`; 404/410 set `tracks_text = COALESCE(tracks_text, '')`, `tracks_at = COALESCE(tracks_at, ?)`. Keep it one `db.batch()`.
- [ ] **Step 4: Run** `npm run test` — expect PASS, including the existing "large backlog (rows read)" test unchanged.
- [ ] **Step 5: Commit** `feat: the worker stores track titles and re-reads older releases once`.

### Task 3: Local song search endpoint (Sonnet)

**Files:**
- Create: `src/lib/server/db/tracks.ts`, `src/routes/api/search/tracks/+server.ts`, `tests/unit/track-search.test.ts`
- Modify: `src/lib/types.ts`

**Interfaces:**
- Produces (types.ts): `interface TrackLibraryAnswer { results: ReleaseWithStatus[]; read: number; total: number }`.
- Produces: `searchLibraryTracks(db: D1Database, userId: number, term: string, now?: Date): Promise<TrackLibraryAnswer>` — one `db.batch` of two statements.
- Route: `GET /disclens/api/search/tracks?q=<term>` → 200 `TrackLibraryAnswer`; 400 `{error:'invalid'}` when `q` trimmed is not 2–100 chars; 401 via `apiUser(locals)`; `noStore` headers.

- [ ] **Step 1: Write failing tests** (`track-search.test.ts`, seeding its own users like `dig-endpoints.test.ts`):
  - phrase match on `normalizeText(term)` via `instr(tracks_text, ?) > 0`: "aguas de marco" finds `'aguas de marco'`; "marco aguas" does not; accents and case are ignored.
  - `100% pure` matches only a release whose tracks contain `100% pure` literally; `a_b` does not match `axb` (Review Focus 2).
  - status `have` when in the collection (even if also wanted), `want` otherwise; releases of other users never appear; a release with matching tracks that is neither held nor wanted does not appear.
  - rows carry `ReleaseSummary` fields from `releases` (`format`, `formatText`, `genres` parsed from JSON, `thumb`…), ordered by artist then title, at most 50.
  - `total` = held releases; `read` = `total` minus releases with `tracks_at` NULL that are not in an active backoff.
  - route: 400 for `q` of 1 or 101 chars; 401 without session; 200 shape.
- [ ] **Step 2: Run** `npx vitest run tests/unit/track-search.test.ts` — expect FAIL.
- [ ] **Step 3: Implement** (relative imports in `db/tracks.ts`; map rows the way `releases` rows become `ReleaseSummary` elsewhere — reuse the existing mapper in `src/lib/server/db/library.ts` if it fits).
- [ ] **Step 4: Run** `npm run test` and `npm run check` — expect PASS.
- [ ] **Step 5: Commit** `feat: search the library by song`.

### Task 4: Discogs song search — signing, mock, client, folding (Sonnet)

**Files:**
- Create: `src/lib/track-results.ts`, `tests/unit/track-results.test.ts`
- Modify: `src/lib/server/discogs/sign.ts`, `src/lib/server/dig.ts` (`matchSearch` slice), `src/lib/server/discogs/mock.ts`, `src/lib/server/discogs/fixtures/search.json`, `src/lib/garimpo-client.ts`, `src/lib/discogs-links.ts`, `tests/unit/sign.test.ts`, `tests/unit/garimpo-client.test.ts`, `tests/unit/dig-endpoints.test.ts`

**Interfaces:**
- Produces: `searchTracks(term: string, page: number, signal?: AbortSignal, f?: typeof fetch): Promise<{ results: ReleaseWithStatus[]; items: number; pages: number }>` and `libraryTracks(term: string, signal?: AbortSignal, f?: typeof fetch): Promise<TrackLibraryAnswer>` in `garimpo-client.ts` (same `GarimpoError` codes as `searchDiscogs`).
- Produces: `foldByMaster(shown: ReleaseWithStatus[], incoming: ReleaseWithStatus[]): ReleaseWithStatus[]` — returns `shown` plus the incoming rows whose `masterId` is null or not yet present (first wins, order kept).
- Produces: `trackSearchUrl(term: string): string` → `https://www.discogs.com/search/?type=release&track=<encoded term>`.
- Signed query for songs: `{ track, type: 'release', sort: 'have', sort_order: 'desc', per_page: 50, page }`.

- [ ] **Step 1: Write failing tests:**
  - `sign.test.ts`: the song query above is allowed for pages 1 and 20; rejected for page 0 or 21, `per_page` 20 or 100, `sort=year`, `sort_order=asc`, `type=master`, `track` of 1 or 101 chars, `track` together with `q` or `barcode`, and `sort`/`sort_order`/`page`/`per_page=50` without `track`; the existing `q`/`barcode` cases keep their results.
  - `dig-endpoints.test.ts`: `matchSearch` keeps up to 50 results.
  - `track-results.test.ts`: two pressings with the same master fold to the first; null masters never fold; folding a page that adds nothing returns `shown` unchanged (Review Focus 5).
  - `garimpo-client.test.ts`: `searchTracks` signs the song query with the page asked, returns `items`/`pages` from `pagination` (0/0 when missing), maps 401 to `reconnect_needed` like `searchDiscogs`; `libraryTracks` GETs `/disclens/api/search/tracks?q=…`.
- [ ] **Step 2: Run** the four test files — expect FAIL.
- [ ] **Step 3: Implement.** Mock: `/database/search` with `track` answers from a new `tracks` list in `search.json` (`{match, results}` like `queries`), sliced by `page`/`per_page`, with a real `pagination` (`items`, `pages`). Fixture: one entry `match: "lua de marco"` with **60** results: the seed ids used in Task 5 (one collection release, one wantlist release, one release sharing a master with a collection release), two pressings of one other master, the rest generated-looking unique releases.
- [ ] **Step 4: Run** `npm run test` and `npm run check` — expect PASS.
- [ ] **Step 5: Commit** `feat: Discogs song search, signed and folded by master`.

### Task 5: Garimpo song field and results (Sonnet) — then visual checkpoint (Fable)

**Files:**
- Modify: `src/routes/(app)/dig/+page.svelte`, `src/lib/components/ReleaseRow.svelte`, `src/lib/components/SecondaryRow.svelte`, `messages/pt.json`, `messages/en.json`, `seed/dev.sql`, `AGENTS.md`
- Create: `src/lib/components/CoverMark.svelte`, `tests/e2e/dig-tracks.spec.ts`

**Interfaces:**
- Consumes: `searchTracks`, `libraryTracks`, `foldByMaster`, `trackSearchUrl` (Task 4); `TrackLibraryAnswer` (Task 3).
- Produces: `ReleaseRow`/`SecondaryRow` prop `coverMark?: boolean` (default false) — when true and `badge` is set, `CoverMark` overlays the 52 px cover: 20 px square, bottom-right, `Check` on `bg-ink text-bg` for `have`/`have-other`, `Heart` (filled) on `bg-accent text-bg` for `want`/`want-other`, 2 px `bg` ring, `aria-hidden="true"`.
- Messages (pt / en):
  - `dig_hint`: "Busque um disco, uma música ou leia o código de barras para saber se você já tem." / "Search for a record or a song, or scan a barcode, to see if you already have it."
  - `dig_track_label`: "Buscar pelo nome da música" / "Search by song title"
  - `dig_track_placeholder`: "Nome da música" / "Song title"
  - `dig_track_library`: "Na sua coleção" / "In your collection"
  - `dig_track_library_none`: "Nenhum disco seu tem essa música." / "None of your records has this song."
  - `dig_track_reading`: "lendo as faixas da sua coleção · {read} de {total}" / "reading your collection's tracks · {read} of {total}"
  - `dig_track_discogs`: "No Discogs" / "On Discogs"
  - `dig_track_count`: "{count} prensagens" / "{count} pressings"
  - `dig_track_more`: "Carregar mais" / "Load more"
  - `dig_track_back`: "Voltar aos resultados da música" / "Back to song results"
  - `dig_track_offline`: "A busca por música precisa de conexão." / "Song search needs a connection."

- [ ] **Step 1: Seed.** In `seed/dev.sql` set `tracks_text`/`tracks_at` on every user-1 release (normalized, `\n`-joined); the track "Lua de Março" (`lua de marco`) on one collection release and on wantlist release 2001; user 3: about half its releases with `tracks_text` set and half with `tracks_at` NULL. Use the same ids as the Task 4 fixture.
- [ ] **Step 2: Write failing e2e** `tests/e2e/dig-tracks.spec.ts` (mock mode, 390 px and desktop projects as the other dig specs):
  - user 1 types "lua de marco" in the song field: "Na sua coleção" lists the collection release with "já tenho" and release 2001 with "na wantlist", each with a cover mark; "No Discogs" shows "60 prensagens" (folded rows fewer than 50 on page 1), rows with the existing compact tags; "Carregar mais" loads page 2, then disappears; no row id appears twice.
  - typing in the song field clears the title field and the other way round; with a delayed (`page.route`) page-2 answer, typing a new song before it arrives leaves only the new results (Review Focus 4); the button is disabled while loading.
  - tapping a row opens the detail (price) and hides the lists; "Voltar aos resultados da música" brings the same lists back without a new Discogs call (count requests to `__mock/discogs/database/search`).
  - user 3: the "lendo as faixas da sua coleção · N de M" line shows; a song with no local match shows "Nenhum disco seu tem essa música."
  - user 2 (empty library): no "Na sua coleção" section.
  - offline (`context.setOffline(true)`): the song field shows "A busca por música precisa de conexão."; the title field's offline behavior is unchanged.
  - Discogs search 500 on the song query → the existing error + "Tentar de novo".
  - attribution under the Discogs list links to `trackSearchUrl(term)`; `document.documentElement.scrollWidth <= 390` at 390 px.
- [ ] **Step 3: Run** `npx playwright test tests/e2e/dig-tracks.spec.ts` — expect FAIL.
- [ ] **Step 4: Implement** the page: a second `<label>` field (52 px, `Music` icon, full width, below the title row, inside the same `role="search"` form or its own) with `data-testid="dig-track-input"`; a `mode: 'title' | 'track'` state; the song search runs `libraryTracks` and `searchTracks(term, 1)` in parallel under the existing `searchSeq` guard (each answer checks its seq); local and Discogs sections each have their own loading/error state so one failing does not hide the other; no automatic detail in song mode; "Carregar mais" shows while `page < Math.min(pages, 20)`; the detail view with a back button replaces the lists while a row is selected; `coverMark` only on the song lists. Messages in both files. Update `AGENTS.md`: progress line for this feature and a short "Busca por música" section with the decisions from the spec.
- [ ] **Step 5: Run** `npx playwright test tests/e2e/dig-tracks.spec.ts tests/e2e/dig.spec.ts tests/e2e/offline.spec.ts tests/e2e/a11y.spec.ts`, then `npm run test` and `npm run check` — expect PASS.
- [ ] **Step 6: Commit** `feat: song search in the Garimpo`.
- [ ] **Step 7: Visual checkpoint (Fable, not the implementer).** `npm run shots` with the song results for user 1 at 390 px and desktop, plus user 3 (reading line); compare with the spec's sketch and the visual rules; fix what the review asks in a follow-up commit.

### Final: whole-branch review

- [ ] Run `npm run test`, `npm run check` and the full `npm run e2e` once (known flaky specs listed in `AGENTS.md` may need a rerun alone).
- [ ] Independent review of the diff since `1ae1cae` against the spec and the Review Focus list; fix findings; update the `AGENTS.md` progress line.
- [ ] Not part of this plan (owner's call): publishing (`npx wrangler d1 migrations apply DB --remote` for 0017, `npm run deploy`).
