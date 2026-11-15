# Discogs Terms Compliance + SEO Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development. Steps use checkbox (`- [ ]`) syntax.

**Goal:** Make DiscLens comply with the Discogs API Terms (attribution next to data with links, non-affiliation notice, nothing shown more than 6 hours older than Discogs) and give the public landing page a real SEO setup built around what DiscLens does.

**Architecture:** Attribution is a small reusable component placed next to every Discogs-derived block. Freshness is one rule (`FRESH_MS = 6 h`) applied where data is displayed: prices and collection value older than that are replaced by an "updating" state; the sync driver moves from the Settings page into a shared client module that also runs automatically when the last sync is older than 6 h; the scheduled job refreshes wanted-release prices every ~5 h instead of once a day. SEO is head metadata + landing content + JSON-LD, all in pt and en.

**Tech Stack:** SvelteKit 3 / Svelte 5, D1, the cron Worker (`workers/cron`, `src/lib/server/jobs/tick.ts`), Paraglide, Vitest, Playwright.

**Spec:** `docs/discogs-terms-review.md` (terms reading + owner decisions, 2026-11-15) and the owner's decisions in that conversation: auto-sync when last sync > 6 h; prices shown only if checked ≤ 6 h ago ("atualizando…" otherwise); deals shown only when the current price is ≤ 6 h old; price history kept; the owner will ask Discogs support before publishing. SEO direction approved: title "DiscLens for Discogs …", feature sections, FAQ, pt/en alternates, noindex on logged-in pages, robots/sitemap handed to the owner.

## Global Constraints

- Notice text, verbatim (English, required): `This application uses Discogs’ API but is not affiliated with, sponsored or endorsed by Discogs. ‘Discogs’ is a trademark of Zink Media, LLC.` Shown with a Portuguese translation on the pt pages: "Este aplicativo usa a API do Discogs, mas não é afiliado, patrocinado nem endossado pelo Discogs. ‘Discogs’ é uma marca registrada da Zink Media, LLC."
- Attribution text next to data: pt "Dados fornecidos pelo Discogs" / en "Data provided by Discogs", as a link to the discogs.com page holding that data, no `rel="nofollow"` (plain `rel="noopener"` + `target="_blank"` is fine). URLs: release `https://www.discogs.com/release/{id}`; collection `https://www.discogs.com/user/{username}/collection`; wantlist `https://www.discogs.com/wantlist?user={username}`; user profile `https://www.discogs.com/user/{username}` (username URL-encoded).
- Never use the Discogs logo; never put "Discogs" as the most prominent mark; the name form allowed is "DiscLens for Discogs". No comparative claims about Discogs.
- `FRESH_MS = 6 * 60 * 60 * 1000` in one shared module; every freshness decision uses it.
- AGENTS.md rules (base path, i18n in messages/*.json, tokens, ≥44 px targets, no horizontal scroll at 390 px, relative imports in server/db|discogs|jobs, mock Discogs in tests, free Cloudflare plan limits: tick budget/users unchanged).

## Review Focus

1. Offline Garimpo copy must not show a price older than 6 h. → Task 2 e2e/unit.
2. Auto-sync must not loop, run twice in parallel (two tabs/pages), or run offline; a failed auto-sync leaves the app usable with the stale banner. → Task 2 tests.
3. The cron change must stay inside the existing per-tick budget and keep exactly one snapshot row per wanted release per day. → Task 2 tick tests.
4. Every list/page showing Discogs data has an attribution link (Dashboard, Coleção, Wantlist, Oportunidades, Garimpo result, release rows/grid). → Task 1 e2e.
5. Logged-in pages are `noindex`; the landing page is indexable with correct canonical/alternates per locale. → Task 3 e2e.

---

### Task 1: Attribution and non-affiliation notice (Sonnet)

**Files:** Create `src/lib/discogs-links.ts`, `src/lib/components/DiscogsAttribution.svelte`. Modify `ReleaseRow.svelte`, `ReleaseGrid.svelte`, `src/routes/(app)/dig/+page.svelte` (main result), `dashboard`, `collection`, `wantlist`, `deals` pages, `src/routes/+page.svelte` (landing footer), `settings` footer, messages. Test `tests/unit/discogs-links.test.ts`, `tests/e2e/attribution.spec.ts`.

**Interfaces:** `discogs-links.ts`: `releaseUrl(id: number): string`, `collectionUrl(username: string): string`, `wantlistUrl(username: string): string`, `profileUrl(username: string): string`. `DiscogsAttribution.svelte` props `{ href: string; class?: string }` renders the attribution link (mono 12 px muted, underline on hover, ≥44 px touch height via padding where it stands alone).

Placement:
- Release rows and grid cards: the title area links to nothing new; add a small trailing link icon-button "Ver no Discogs" / "View on Discogs" (lucide `ExternalLink`, 44×44, aria-label) to `releaseUrl(id)`; plus one `DiscogsAttribution` under each list/grid pointing to `collectionUrl` or `wantlistUrl` (deals → wantlist).
- Garimpo main result: `DiscogsAttribution` right under the price block linking to `releaseUrl(id)`.
- Dashboard: `DiscogsAttribution` under the header summary linking to `collectionUrl`.
- Landing footer and Settings footer: the notice (Global Constraints), English verbatim plus the pt translation on pt pages (en pages show only the English text). Settings keeps its profile link.

- [ ] Tests: unit for the four URL builders (encoding of a username with a space and `&`); e2e (user 1): each of /dashboard, /collection, /wantlist, /deals, /dig?q=<a seeded title> has at least one `a[href^="https://www.discogs.com/"]` with text "Dados fornecidos pelo Discogs" and no `rel` containing `nofollow`; release rows have a link to `/release/<id>`; landing and settings show the notice text exactly. RED → implement → GREEN (`npm run test`, `npm run check`, whole `npm run e2e`, alone). Commit `feat: attribute Discogs data next to where it is shown`.

### Task 2: Six-hour freshness (Sonnet; review on Opus)

**Files:** Create `src/lib/freshness.ts`, `src/lib/sync-driver.svelte.ts`. Modify `src/routes/(app)/settings/+page.svelte` (use the driver), `src/routes/(app)/+layout.svelte` or the AppShell (auto-sync + status line), price displays (`ReleaseRow.svelte`, `dashboard`, `deals`, `wantlist`, `dig` pages), `src/lib/server/db/library.ts` and `deals.ts` (carry `checked_at` / `fetched_at`), `src/lib/server/jobs/tick.ts` (P2), offline Garimpo rendering, messages. Tests: `tests/unit/freshness.test.ts`, tick tests, deals tests, `tests/e2e/freshness.spec.ts`.

**Interfaces:**
- `freshness.ts`: `export const FRESH_MS = 21_600_000;` `export function isFresh(iso: string | null | undefined, now: number = Date.now()): boolean` (null/invalid → false).
- Data carried to the UI: every price carries `priceCheckedAt: string | null`; collection value carries `fetchedAt`. Types in `src/lib/types.ts` updated accordingly.
- UI rule: a price (lowest price, for-sale count) or the collection value whose timestamp is not fresh renders `fresh_updating` "atualizando…" / "updating…" (muted, no number). Deals: the list and the dashboard preview include only deals whose current price is fresh; the count tile counts only those. Garimpo online fetches live (already fresh); the offline cached copy shows no price older than 6 h (`fresh_offline_price` "Preço disponível só com internet." / "Price available online only.").
- `sync-driver.svelte.ts`: extract the existing step loop from the Settings page into `startSync({ auto: boolean }): Promise<void>` plus a reactive `syncState` (`idle | running | done | error`, progress). A module-level guard prevents two concurrent runs in the same tab; a `localStorage` lock key `dl_sync_lock` with a timestamp (stale after 2 min, try/catch) prevents parallel runs across tabs. Settings uses it unchanged in behavior.
- Auto-sync: on the authenticated app layout mount, if `navigator.onLine` and `!isFresh(lastSyncAt)`, call `startSync({ auto: true })` once per page load; while running show a one-line status in the sidebar/topbar `sync_auto` "Atualizando com o Discogs…" / "Updating from Discogs…"; on done `invalidateAll()`; on error show nothing intrusive (Settings still shows the error state).
- Cron P2 (`tick.ts`): wanted releases are due when `release_prices.checked_at` is NULL or older than `FRESH_MS - 1 h` (i.e. 5 h), instead of once per day; the daily snapshot write stays an upsert keyed by day (one row per release per day). Same budget, same users-per-tick; document the capacity (≈864 checks/day ⇒ ≈180 wanted releases kept fresh in total) in AGENTS.md "Decisões".

- [ ] Tests: unit `isFresh` boundaries (exactly 6 h → false, 5 h 59 m → true, null → false); tick tests: a want checked 5 h 30 m ago is due, one checked 4 h ago is not, two refreshes on the same day leave one snapshot row; deals: a deal whose price is 7 h old is excluded from list and count; sync driver: a second `startSync` while running returns the same promise; e2e: user 1 with a stale `last_sync_at` (seed or test setup) triggers exactly one `/api/sync/step` sequence on dashboard load and shows the status line; with `context.setOffline(true)` no sync request happens; a stale price renders "atualizando…" (seed one wanted release with `checked_at` 7 h ago); offline Garimpo shows the offline price text. RED → implement → GREEN (whole suite, alone). Commit `feat: never show Discogs data older than six hours`.

### Task 3: Landing SEO (Sonnet)

**Files:** Modify `src/routes/+page.svelte`, `src/routes/+layout.svelte` or a new `src/lib/components/Seo.svelte`, `src/routes/(app)/+layout.svelte` (noindex), messages; Create `static/og/disclens-og.png` (1200×630, generated by a script from the badge art: dark bg, three badges, "DiscLens for Discogs" and the tagline) via `scripts/gen-og.mjs` using the existing icon pipeline (`scripts/gen-icons.mjs` shows how images are generated), `docs/seo-root-files.md` (robots.txt and sitemap.xml contents for the owner to put at the root of toolcraftweb.com). Test `tests/e2e/seo.spec.ts`.

**Content (pt / en):**
- `<title>`: "DiscLens for Discogs — painel, mapa e garimpo da sua coleção de discos" / "DiscLens for Discogs — dashboard, map and digging for your record collection".
- Meta description (≤160 chars): "Conecte sua coleção do Discogs e veja décadas, gêneros e países de prensagem, consulte discos na loja mesmo sem internet e acompanhe quedas de preço da wantlist." / "Connect your Discogs collection to see decades, genres and pressing countries, check records in the shop even offline, and track wantlist price drops."
- Landing: keep the h1 "Enxergue sua coleção." and lead; add one h2 per feature (Painel da coleção; Mapa dos países de prensagem; Garimpo com código de barras, mesmo offline; Quedas de preço na wantlist; Selo do seu gênero) with 1–2 sentences each, then an FAQ h2 "Perguntas frequentes" with: "O DiscLens é do Discogs?" (answer = the non-affiliation notice in plain pt), "É grátis?" ("Sim."), "Altera minha conta do Discogs?" (read-only), "Funciona sem internet?" (Garimpo cached on the phone; prices only online). English equivalents. Copy describes DiscLens only; no comparisons.
- Head: canonical `https://toolcraftweb.com/disclens` (pt) and `https://toolcraftweb.com/disclens/en` (en); `<link rel="alternate" hreflang="pt-BR" …>`, `hreflang="en"`, `hreflang="x-default"` → pt; Open Graph (`og:title`, `og:description`, `og:url`, `og:image` absolute URL of `/disclens/og/disclens-og.png`, `og:locale` pt_BR/en_US, `og:type` website) and `twitter:card` summary_large_image; JSON-LD `WebApplication` (name "DiscLens for Discogs", applicationCategory "MusicApplication", operatingSystem "Web", offers price 0) and `FAQPage` with the FAQ above.
- Logged-in pages (`(app)` group) get `<meta name="robots" content="noindex">`.

- [ ] Tests: e2e: landing pt/en have the exact title, description, canonical, three alternates, og:image URL that returns 200, valid JSON-LD (parse both scripts; `@type` WebApplication and FAQPage with 4 questions); `/disclens/dashboard` has robots noindex; landing has no horizontal scroll at 390; all FAQ answers visible as text. RED → implement → GREEN (whole suite, alone). Commit `feat: landing page SEO for DiscLens for Discogs`.

### Task 4: Controller — screenshots, docs

- [ ] Shots of landing (pt/en, 390/1440), a list with attribution, a stale price, the auto-sync status line. AGENTS.md: decisions (FRESH_MS, auto-sync, cron P2 cadence and capacity, attribution placements, SEO head, robots/sitemap pending at root, ask Discogs support before publishing — add to the publication checklist). Commit.
