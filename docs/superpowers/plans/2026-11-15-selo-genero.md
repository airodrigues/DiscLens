# Selo de gênero Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A collection badge for the dominant Discogs genre: shown in the sidebar (PC) and the dashboard header (phone), a celebration animation when it first appears or changes after a sync, and a "Seu selo" screen that exports square and stories images to share.

**Architecture:** The badge is computed in SQL at the end of every complete sync (one more statement in the final sync batch) and stored on `users`; existing users get it computed lazily on their first dashboard load. Layout/shell data carries it to every page. Genre art (colors, pictogram paths) lives in one data module used by the Svelte badge, the reveal animation and the canvas exporter (`Path2D` takes the same SVG path strings). The "seen" genre is stored server-side so the animation plays once per change across devices.

**Tech Stack:** SvelteKit 3 / Svelte 5, D1 (SQLite JSON1), Tailwind tokens, Paraglide, Canvas 2D + Web Share API, Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-11-15-selo-genero-design.md` (approved) and the approved mockup `docs/design/mockups/selo/` (`Selo.dc.html` = badge art and colors, `Animacao.dc.html` = animation keyframes and per-genre classes, `Compartilhar.dc.html` = image layouts and "Seu selo" screen, `Lugar.dc.html` = placements, `Main.dc.html` = the 15). Live canvas: https://claude.ai/artifact/PSouDabgPXrmcbKdK1QbLy

## Global Constraints

- All AGENTS.md rules: base path `/disclens`; UI copy only in `messages/pt.json` + `messages/en.json`; Discogs data (genre and style names) never translated; `src/lib/server/{db,discogs,jobs}` and `src/lib/types.ts` relative imports only; tests never call the real Discogs API; one commit per task on `fase-1`; no push, no deploy.
- Visual tokens and rules from AGENTS.md (bg `#1C1B19`, line `#34322E`, muted `#A39D92`, accent `#FFC83D` only for actions, radius 2 px, touch targets ≥ 44 px, no horizontal scroll at 390 px). Badge colors are fixed per genre (see Task 2) and are NOT chart slot colors.
- Rules from the spec, verbatim values: minimum 10 items with a genre; dominant genre = highest per-item genre count, ties by plain code-unit order of the label; percentage = dominant count ÷ all collection items, rounded to integer; top 3 styles among items having the dominant genre (each style once per item, ties by label); computed only when a sync reaches `done`; below the minimum the badge and `badge_seen_genre` are cleared; returning to a genre is celebrated again; `@usuario` toggle off by default and never remembered.
- Cloudflare free plan: badge computation stays in SQL inside the existing final sync batch (no extra round trip) or the one lazy dashboard computation; nothing per page view beyond reading columns already loaded with the shell; image generation only in the browser.
- Animation ≤ 2.6 s, skippable by click/tap anywhere, Esc, or a "Pular" button (≥ 44 px); `prefers-reduced-motion` → static 0.5 s fade; never blocks page rendering.

## Review Focus

1. A sync interrupted mid-collection must not change or clear the badge (only the `done` batch writes it). → Task 1 test.
2. Existing e2e flows must not be covered by the reveal overlay (seed users 1 and 3 are "already seen"). → Task 3 runs the whole e2e suite.
3. Share on iPhone needs the share call inside the tap: images are pre-generated when the badge screen opens/toggles; when `navigator.canShare({files})` is false the image downloads instead. → Task 4 e2e (download path).
4. Below-minimum and empty collections show no badge anywhere and no animation; the badge screen explains the minimum. → Tasks 1–3 tests.
5. Keyboard: overlay is a dialog that takes focus, Esc closes it, focus returns to where it was; the badge links are reachable and named. → Task 3 e2e.

---

### Task 1: Badge data — migration, SQL computation, seen API, shell data (Sonnet)

**Files:**
- Create: `migrations/0010_badge.sql`, `src/lib/server/db/badge.ts`, `src/routes/api/badge/seen/+server.ts`
- Modify: `src/lib/server/db/sync.ts` (final batch near line 347), `src/lib/server/db/library.ts` (`getShell`, line ~190: layout data), `src/lib/server/dashboard.ts` (lazy compute), `src/lib/types.ts`, `scripts/gen-seed.mjs` + regenerated `seed/dev.sql`
- Test: `tests/unit/badge.test.ts`, `tests/unit/reference-badge.ts` (JS oracle), existing sync tests

**Interfaces:**
- Migration `0010_badge.sql`: `ALTER TABLE users ADD COLUMN` × 6: `badge_genre TEXT`, `badge_count INTEGER`, `badge_total INTEGER`, `badge_styles TEXT` (JSON array of ≤3 strings), `badge_at TEXT`, `badge_seen_genre TEXT`.
- `src/lib/types.ts`: `export interface Badge { genre: string; count: number; total: number; percent: number; styles: string[] }` and `export interface BadgeState { badge: Badge | null; seenGenre: string | null }`.
- `src/lib/server/db/badge.ts`:
  - `export const BADGE_MIN = 10;`
  - `export function badgeUpdateStatement(db: D1Database, userId: number, guardSql?: { sql: string; binds: unknown[] }): D1PreparedStatement` — ONE `UPDATE users SET … WHERE id = ?` that recomputes all badge columns from the user's collection with scalar subqueries (genre counts per item as in `facets.ts` GENRES guard; minimum check; styles of items having the dominant genre). Below the minimum it sets `badge_genre`, `badge_count`, `badge_total`, `badge_styles` and `badge_seen_genre` to NULL. Always sets `badge_at` to now. `guardSql` lets the sync batch append its `HOLDS_LOCK` condition.
  - `export function readBadge(row: { badge_genre: string | null; badge_count: number | null; badge_total: number | null; badge_styles: string | null; badge_seen_genre: string | null }): BadgeState` (percent = `Math.round(count / total * 100)`; malformed styles JSON → `[]`).
- Sync: add `badgeUpdateStatement(db, userId, { sql: HOLDS_LOCK, binds: [userId, lock] })` to the final batch BEFORE `advance(… 'done' …)`.
- Lazy compute: in `loadDashboard`, if the user's `badge_at` is NULL and `total > 0`, run `badgeUpdateStatement` once, then use the fresh values (one extra statement only in that case).
- Shell/layout data gains `badge: BadgeState` (read from the same `users` row the shell already reads; no new query).
- `POST /api/badge/seen`: requires a user (`apiUser(locals)`) and `isSameOrigin(request, url)` (403 otherwise); sets `badge_seen_genre = badge_genre` for that user; returns 204.
- Seed: `gen-seed.mjs` computes each seeded user's dominant genre in JS and writes `badge_seen_genre` = that genre for users 1 and 3 (so existing e2e never see the overlay), leaves other badge columns NULL (lazy compute fills them). Adds user 4 "reveal" (12 items, dominant Latin, `badge_seen_genre` NULL), user 5 "calm" (12 items, dominant Jazz, NULL — for the reduced-motion test), user 6 "tiny" (5 items with genres). Relative dates kept.

- [ ] **Step 1: Tests first.** Oracle `referenceBadge(items)` in `tests/unit/reference-badge.ts` over `getAllCollection` (same rules as Global Constraints). `badge.test.ts`: for seed users 1, 2, 3, 4, 5, 6 and the odd users from f2-dashboard fixtures (copy their setup or reuse helpers), running `badgeUpdateStatement` then `readBadge` equals the oracle; user 6 and user 2 → `badge: null`; a tie case (two genres equal counts) picks the lower code-unit label; styles counted once per item; `badge_seen_genre` cleared when going below the minimum (set it, delete items, recompute → NULL). Sync: a test that drives a sync to `done` with the mock and asserts `badge_genre` is set; a sync stopped before `done` leaves badge columns unchanged. API: 204 with same origin and `badge_seen_genre` updated; 403 without Origin; 401 logged out.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** `npm run test`, `npm run check` → PASS; `npm run e2e` (whole, alone) → PASS (proves seeds didn't break flows). **Step 5: Commit** `feat: compute the collection genre badge at the end of each sync`.

### Task 2: Badge art, placements and "Seu selo" screen (Sonnet)

**Files:**
- Create: `src/lib/badge/genres.ts`, `src/lib/components/Badge.svelte`, `src/routes/(app)/badge/+page.svelte`, `src/routes/(app)/badge/+page.server.ts`
- Modify: `src/lib/components/Sidebar.svelte` (below the logo), `src/routes/(app)/dashboard/+page.svelte` (header, next to the h1), `src/routes/(app)/settings/+page.svelte` (a "Seu selo" link row), `messages/pt.json`, `messages/en.json`
- Test: `tests/unit/badge-genres.test.ts`, `tests/e2e/badge.spec.ts`

**Interfaces:**
- `genres.ts`: `export interface GenreArt { key: string; color: string; paths: string[] }`; `export const GENRE_ART: Record<string, GenreArt>` keyed by the exact Discogs genre name, 15 entries, keys/colors/paths copied from `docs/design/mockups/selo/Selo.dc.html` (`C()`/`E()` helpers expanded to literal path strings) and slugs from `Animacao.dc.html` (`rock`, `latin`, `jazz`, `electronic`, `funk`, `hiphop`, `pop`, `classical`, `reggae`, `blues`, `folk`, `stage`, `brass`, `children`, `nonmusic`); `export function genreArt(genre: string): GenreArt` (unknown genre → a neutral fallback: color `#8F897E`, no pictogram paths).
- `Badge.svelte` props `{ genre: string; size: number; discClass?: string; labelClass?: string }`: the exact SVG of `Selo.dc.html` (viewBox 200, disc `#121110`, grooves `#2A2926` r 91/85/79/73/67, sheen arc, label r 58 in genre color, pictogram group `translate(100 100) scale(1.5) translate(-32 -32)`, stroke `#1C1B19` width 3 round). `role="img"` + `aria-label` from `badge_aria` ("Selo {genre}" / "{genre} badge").
- Placements exactly as `Lugar.dc.html`: sidebar link row (Badge 48 px, genre name 15 px semibold, mono 11 px "seu selo · {percent}%"), dashboard header link (Badge 60 px + mono 11 px genre name) shown at all widths to the right of the h1. Both link to `/badge`. Nothing renders when `badge` is null.
- `/badge` page (layout per `Compartilhar.dc.html` right column): back link to dashboard (44 px), h1 `badge_title` "Seu selo"/"Your badge", intro `badge_intro`, Badge 120 + genre + "{percent}% de {total} discos" + styles line, then a placeholder container `data-testid="badge-share"` where Task 4 mounts the share controls. No badge → `badge_none` text explaining the 10-item minimum ("Seu selo aparece quando pelo menos 10 discos da sua coleção tiverem gênero no Discogs.").
- Settings: a row link `settings_badge` "Seu selo" → `/badge`.

- [ ] Steps: unit test that `GENRE_ART` has exactly the 15 Discogs genres, every color is `#RRGGBB`, every path string is non-empty and parses as `new Path2D`-compatible (regex `^[MLHVCSQTAZmlhvcsqtaz0-9 .,-]+$`); e2e (user 1): sidebar badge link visible at 1440 with accessible name containing the genre, dashboard header badge visible at 390 and 1440 without horizontal scroll, clicking goes to `/disclens/badge` showing the genre and "%"; user 6: no badge in sidebar/header and `/badge` shows the minimum text; English page title "Your badge". RED → implement → GREEN (`npm run test`, `npm run check`, `npm run e2e` whole, alone). Commit `feat: genre badge art, placements and badge screen`.

### Task 3: Reveal animation (Sonnet)

**Files:**
- Create: `src/lib/components/BadgeReveal.svelte`
- Modify: `src/routes/(app)/dashboard/+page.svelte`, `src/app.css` (keyframes, or keep them in the component's `<style>` — component is preferred), messages
- Test: `tests/e2e/badge-reveal.spec.ts`

**Interfaces:**
- `BadgeReveal.svelte` props `{ badge: Badge; onclose: () => void }`. Full-screen fixed overlay, bg `#1C1B19`, `role="dialog"`, `aria-modal="true"`, `aria-label` `reveal_aria` ("Seu novo selo: {genre}"); content per `Animacao.dc.html` stage: eyebrow `reveal_eyebrow` "Seu selo", Badge 220 with `discClass="d-{key}"` and `labelClass="a-label"`, genre name 44 px with `n-{key}`, 40×3 rule in genre color + "{percent}% de {total} discos" + styles with `a-stats`. Keyframes and the 15 `d-*`/`n-*` classes copied verbatim from `Animacao.dc.html`. "Pular" button top-right. Closes on: animation end + 1.2 s hold, click/tap anywhere, Esc, "Pular". On mount it focuses the dialog (or the Pular button) and on close returns focus to the previously focused element. `prefers-reduced-motion: reduce` → none of the d-/n-/a- classes, the stage uses a 0.5 s fade only.
- Dashboard: when `data.badge.badge` exists and `badge.genre !== data.badge.seenGenre`, mount `BadgeReveal` after hydration (client only, `onMount`), and on close `fetch(POST /disclens/api/badge/seen)` (fire and forget; failure is silent) and unmount. SSR never renders it.

- [ ] Steps: e2e (user 4, one serial test): dashboard shows the dialog named with "Latin" within 1 s; Esc closes it; reload → no dialog (seen persisted). e2e (user 5, `page.emulateMedia({ reducedMotion: 'reduce' })`): dialog appears, the Badge disc element has no `animation-name` other than none/fade (assert computed `animation-name` of the disc group is `none`), click anywhere closes. e2e (user 1): no dialog on dashboard. Focus returns: before the reveal closes via Pular, record `document.activeElement` after Tab; after close it is back. RED → implement → GREEN (`npm run test`, `npm run check`, whole `npm run e2e`, alone). Commit `feat: celebrate a new collection genre badge`.

### Task 4: Share images (Sonnet)

**Files:**
- Create: `src/lib/badge/image.ts`, `src/lib/badge/layout.ts`, `src/lib/components/BadgeShare.svelte`
- Modify: `src/routes/(app)/badge/+page.svelte` (mount BadgeShare in `data-testid="badge-share"`), messages
- Test: `tests/unit/badge-layout.test.ts`, `tests/e2e/badge.spec.ts`

**Interfaces:**
- `layout.ts` (pure, testable): `export type ShareFormat = 'square' | 'stories'`; `export interface ShareText { eyebrow: string; genre: string; stat: string; styles: string; user: string | null; footer: string }`; `export function shareLayout(format: ShareFormat): { width: number; height: number; badge: { x: number; y: number; size: number }; topBar: number; lines: Array<{ key: keyof ShareText; x: number; y: number; size: number; font: 'sans' | 'mono'; weight: number; align: 'left' | 'center' | 'right'; color: 'ink' | 'muted' }> }` — square 1080×1080, stories 1080×1920, positions scaled ×2.5 (square) and ×3 (stories) from `Compartilhar.dc.html` (top bar 4 px → 10/12 px in genre color; footer "DiscLens · toolcraftweb.com/disclens").
- `image.ts`: `export async function renderBadgeImage(opts: { badge: Badge; text: ShareText; format: ShareFormat }): Promise<Blob>` — canvas of the layout size, bg `#1C1B19`, top bar in genre color, disc drawn with canvas arcs + `new Path2D(path)` for the pictogram (scale/translate as in Badge.svelte), texts with `ctx.font` using the app's Archivo / IBM Plex Mono after `await document.fonts.load(...)` for each used font; PNG via `canvas.toBlob`.
- `BadgeShare.svelte` per `Compartilhar.dc.html`: format buttons Quadrado/Stories (`aria-pressed`), checkbox "Mostrar @{username} na imagem" (unchecked on every mount), primary "Compartilhar" (52 px, accent), secondary "Baixar imagem", note `share_note` "A imagem é criada no seu aparelho. Nada é enviado ao DiscLens." Both images are (re)generated on mount and when the checkbox changes, kept as `File`s named `disclens-selo-<key>-<format>.png`. Compartilhar: if `navigator.canShare?.({ files: [file] })` → `navigator.share({ files: [file], title })` synchronously in the click handler; else download. Baixar: always download (object URL + temporary `<a download>`). A small preview `<img>` of the selected format.

- [ ] Steps: unit tests for `shareLayout` (sizes; every line inside the canvas; badge centered horizontally; `user` line only used when provided — the renderer skips null). e2e (user 1, Chromium without file share): `/badge` → "Baixar imagem" triggers a download named `disclens-selo-<key>-square.png` with size > 10 KB; switching to Stories then download → `-stories.png`; the preview `<img>` naturalWidth is 1080 and naturalHeight 1080 / 1920; checkbox starts unchecked after reload. RED → implement → GREEN (`npm run test`, `npm run check`, whole `npm run e2e`, alone). Commit `feat: export the genre badge as square and stories images`.

### Task 5: Visual checkpoint and docs (controller)

- [ ] `npm run shots` plus screenshots of `/badge` (390/1440), the sidebar, the dashboard header and a mid-animation frame; compare with the mockup; fix or send back.
- [ ] AGENTS.md: progress + decisions (badge columns, computed in the final sync batch, lazy for existing users, seen server-side, seed users 4–6); commit `docs: record the genre badge decisions`.
