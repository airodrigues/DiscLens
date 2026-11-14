# DiscLens Fase 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Construir o DiscLens fase 1 — companion do Discogs com painel, coleção, wantlist, oportunidades e Garimpo mobile — publicado em `toolcraftweb.com/disclens`.

**Architecture:** Um app SvelteKit publicado como Cloudflare Worker com assets estáticos e base path `/disclens`; D1 guarda usuários, sessões, cache compartilhado de releases, preços e estado de sincronização. Toda chamada ao Discogs passa por um único cliente de servidor. Um segundo Worker mínimo (`workers/cron`) roda a cada minuto para enriquecer releases e registrar preços, reutilizando o código de `src/lib/server/jobs`.

**Tech Stack:** SvelteKit 2 / Svelte 5 (runes), TypeScript, `@sveltejs/adapter-cloudflare`, Tailwind CSS v4, Paraglide (inlang) para i18n, `lucide-svelte`, `@fontsource/archivo` + `@fontsource/ibm-plex-mono`, Cloudflare D1, Wrangler, Vitest (+ `@cloudflare/vitest-pool-workers` para testes com D1), Playwright, `barcode-detector` (ponyfill).

**Spec:** `docs/superpowers/specs/2026-11-14-disclens-design.md` — leia antes de qualquer tarefa. Mockups (especificação visual): https://claude.ai/artifact/891aoUKh92MfsmQ8rV4yxk, artboards "A · Painel" e "A · Garimpo".

## Global Constraints

- Base path `/disclens`; nenhum link ou asset com caminho absoluto fora dele. Use `base` de `$app/paths` (ou os helpers do Paraglide) em todo `href`.
- `User-Agent: DiscLens/1.0 +https://toolcraftweb.com/disclens` em toda chamada ao Discogs.
- Nenhum módulo fora de `src/lib/server/discogs/` chama `api.discogs.com`. Nenhum segredo ou token em código de cliente, logs ou respostas JSON.
- Fase 1 é somente leitura no Discogs: só requisições `GET` (mais o `POST` do fluxo OAuth).
- Tokens visuais (únicos permitidos): fundo `#0D0D0C`, texto `#F1EDE4`, texto-suave `#9A948A`, linha `#2A2926`, destaque `#FFC83D`, barra-neutra `#5E5A52`, séries `#8F897E` e `#4A4741`. Texto sobre destaque é `#0D0D0C`. Raio de canto 2px. Sem cartões com fundo: seções separadas por linha.
- Fontes: Archivo (400/500/600/800) e IBM Plex Mono (400/500), servidas pelo próprio app.
- Alvos de toque ≥ 44px; busca e botão de câmera 52px. Nenhuma rolagem horizontal em 390px.
- Estado nunca só por cor: "na wantlist" = faixa destaque cheia + ícone coração; "já tenho" = etiqueta contornada + ícone check.
- Gráficos em SVG/CSS próprios; nenhuma biblioteca de gráficos.
- Idiomas: `pt` (padrão, sem prefixo) e `en` (`/disclens/en/...`). Todo texto de interface vem de `messages/pt.json` e `messages/en.json`. Dados vindos do Discogs não são traduzidos.
- Identificadores de código e commits em inglês.
- Testes automáticos nunca chamam a API real do Discogs.
- Modelos: tarefas marcadas **Sonnet** ou **Haiku** são executadas por subagentes com esse modelo. Os **Checkpoints Fable** são feitos pelo modelo principal e bloqueiam a fase seguinte.

## Review Focus

1. **Coleção ou wantlist vazia** — todas as telas mostram estado vazio com chamada para sincronizar; nenhuma divisão por zero nem gráfico quebrado. (Teste na Task 4 e Task 5.)
2. **Release sem ano (0/null), sem país, sem gênero ou sem capa** — entra no balde "desconhecido", aparece na lista com bloco de cor; nada lança erro. (Task 4, Task 6.)
3. **Discogs devolve 429/5xx no meio da sincronização** — o passo falha com mensagem legível, o estado fica salvo e o próximo clique continua da mesma página. (Task 10.)
4. **Token revogado ou expirado (401 do Discogs)** — a sessão é encerrada e o usuário vê "reconecte sua conta", não uma tela de erro. (Task 9.)
5. **Coleção grande (5.000 itens) e títulos muito longos em 390px** — lista paginada (60 por página), títulos quebram ou truncam, sem rolagem horizontal. (Task 6.)

## Estrutura de arquivos

```
wrangler.jsonc                      Worker "disclens", D1 "disclens-db" (binding DB), rotas
migrations/0001_init.sql            esquema
seed/dev.sql                        dados de exemplo para dev e e2e
messages/{pt,en}.json               textos de interface
src/app.css                         Tailwind + tokens (@theme)
src/app.d.ts                        App.Locals { user }, App.Platform { env }
src/hooks.server.ts                 sessão → locals.user; i18n
src/lib/types.ts                    tipos de domínio
src/lib/stats.ts                    agregações do painel (puro)
src/lib/deals.ts                    regra de oportunidade (puro)
src/lib/match.ts                    cruzamento do Garimpo (puro)
src/lib/offline/library.ts          cópia local em IndexedDB + busca local
src/lib/components/*.svelte         AppShell, Sidebar, BottomBar, MonoLabel, Stat, Button, StatusBanner, CoverThumb, BarChart, HBarList, StackedBar, EmptyState, RandomPick
src/lib/server/db/*.ts              consultas D1 por área (users, library, prices, sync)
src/lib/server/crypto.ts            AES-GCM para tokens
src/lib/server/session.ts           criar/ler/encerrar sessão
src/lib/server/discogs/client.ts    cliente único (assinatura, UA, rate, erros)
src/lib/server/discogs/normalize.ts respostas do Discogs → tipos de domínio
src/lib/server/discogs/mock.ts      fetch de fixtures quando DISCOGS_MOCK=1
src/lib/server/sync.ts              passos de sincronização
src/lib/server/jobs/tick.ts         enriquecimento + preços (usado pelo cron)
src/routes/...                      telas e rotas de API (ver tarefas)
src/service-worker.ts               PWA
workers/cron/{wrangler.jsonc,index.ts}  Worker agendado
tests/unit/*.test.ts  tests/e2e/*.spec.ts  tests/fixtures/discogs/*.json
```

Rotas de tela: `/` (entrada), `/dashboard`, `/collection`, `/wantlist`, `/deals`, `/dig`, `/settings`. Rotas de servidor: `/auth/login`, `/auth/callback`, `/auth/logout`, `/api/sync/step`, `/api/search`, `/api/release/[id]`, `/api/library`, `/api/random`, `/api/account`.

---

## Fase 0 — Fundação

### Task 1: Projeto, deploy local e esqueleto de testes — **Sonnet**

**Files:** Create: `package.json`, `svelte.config.js`, `vite.config.ts`, `wrangler.jsonc`, `src/app.html`, `src/app.css`, `src/app.d.ts`, `src/routes/+page.svelte`, `playwright.config.ts`, `tests/e2e/smoke.spec.ts`, `.gitignore`, `.dev.vars.example`

**Interfaces:**
- Produces: scripts `npm run dev` (vite dev, porta 5173), `npm run test` (vitest), `npm run e2e` (playwright contra `npm run preview` via wrangler), `npm run check`. Bindings em `App.Platform['env']`: `DB: D1Database`, `DISCOGS_CONSUMER_KEY`, `DISCOGS_CONSUMER_SECRET`, `TOKEN_ENC_KEY`, `DISCOGS_MOCK?: string`, `DEV_USER_ID?: string`.

- [ ] **Step 1:** `git init`; criar o projeto SvelteKit (TypeScript, Svelte 5) com `adapter-cloudflare`, `kit.paths.base = '/disclens'`, Tailwind v4 pelo plugin Vite. Consulte a documentação atual do adapter e do Wrangler em vez de confiar em memória.
- [ ] **Step 2:** `wrangler.jsonc`: `name: "disclens"`, `compatibility_date` atual, D1 `disclens-db` com binding `DB` e `migrations_dir: "migrations"`. Sem rotas de produção ainda (Task 15). `.dev.vars.example` com as quatro variáveis; `.dev.vars` no `.gitignore`.
- [ ] **Step 3:** Escrever `tests/e2e/smoke.spec.ts`:

```ts
test('home is served under /disclens', async ({ page }) => {
  const res = await page.goto('/disclens');
  expect(res?.status()).toBe(200);
  await expect(page.getByRole('heading', { level: 1 })).toContainText('DiscLens');
});
test('root outside base is not served', async ({ request }) => {
  expect((await request.get('/')).status()).toBe(404);
});
```

- [ ] **Step 4:** Rodar `npm run e2e` → FAIL; criar `+page.svelte` mínima com `<h1>DiscLens</h1>`; rodar → PASS. `npm run check` sem erros.
- [ ] **Step 5:** Commit `chore: scaffold SvelteKit on Cloudflare Workers under /disclens`.

### Task 2: Esquema D1, dados de exemplo e acesso a dados — **Sonnet** (seed: **Haiku**)

**Files:** Create: `migrations/0001_init.sql`, `seed/dev.sql`, `src/lib/types.ts`, `src/lib/server/db/library.ts`, `src/lib/server/db/users.ts`, `src/lib/server/db/prices.ts`, `vitest.config.ts`, `tests/unit/db.test.ts`

**Interfaces — Produces:**

```ts
// src/lib/types.ts
export type FormatBucket = 'LP' | '12"' | '10"' | '7"' | 'CD' | 'Cassette' | 'Other';
export interface ReleaseSummary { id: number; masterId: number | null; title: string; artist: string;
  year: number | null; country: string | null; format: FormatBucket; formatText: string;
  genres: string[]; styles: string[]; label: string | null; thumb: string | null }
export interface CollectionItem extends ReleaseSummary { instanceId: number; folderId: number; dateAdded: string }
export interface WantItem extends ReleaseSummary { dateAdded: string; lowestPrice: number | null; numForSale: number | null }
export interface PricePoint { day: string; lowestPrice: number | null; numForSale: number } // day = 'YYYY-MM-DD'
export interface Folder { id: number; name: string; count: number }
export interface CollectionValue { minimum: string; median: string; maximum: string }
export interface User { id: number; username: string; currency: string; locale: 'pt' | 'en' }
export interface CollectionFilter { folderId?: number; format?: FormatBucket; decade?: number; genre?: string; q?: string; page?: number }

// src/lib/server/db/library.ts  (pageSize fixo = 60)
getCollection(db: D1Database, userId: number, f?: CollectionFilter): Promise<{ items: CollectionItem[]; total: number }>
getAllCollection(db, userId): Promise<CollectionItem[]>          // para agregações
getWants(db, userId, currency: string): Promise<WantItem[]>
getFolders(db, userId): Promise<Folder[]>
getCollectionValue(db, userId): Promise<CollectionValue | null>
getRandomItem(db, userId): Promise<CollectionItem | null>
// src/lib/server/db/prices.ts
getPriceHistory(db, releaseIds: number[], currency: string, sinceDay: string): Promise<Map<number, PricePoint[]>>
```

Esquema (`0001_init.sql`), nomes exatos:

```sql
CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT NOT NULL, currency TEXT NOT NULL DEFAULT 'USD',
  locale TEXT NOT NULL DEFAULT 'pt', token_enc TEXT, created_at TEXT NOT NULL, last_sync_at TEXT);
CREATE TABLE sessions (id TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at TEXT NOT NULL);
CREATE TABLE releases (id INTEGER PRIMARY KEY, master_id INTEGER, title TEXT NOT NULL, artist TEXT NOT NULL, year INTEGER,
  country TEXT, format TEXT NOT NULL, format_text TEXT NOT NULL, genres TEXT NOT NULL, styles TEXT NOT NULL,
  label TEXT, thumb TEXT, enriched_at TEXT);                      -- genres/styles = JSON array
CREATE TABLE release_prices (release_id INTEGER NOT NULL, currency TEXT NOT NULL, lowest_price REAL, num_for_sale INTEGER NOT NULL,
  checked_at TEXT NOT NULL, PRIMARY KEY (release_id, currency));
CREATE TABLE price_snapshots (release_id INTEGER NOT NULL, currency TEXT NOT NULL, day TEXT NOT NULL, lowest_price REAL,
  num_for_sale INTEGER NOT NULL, PRIMARY KEY (release_id, currency, day));
CREATE TABLE folders (user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, id INTEGER NOT NULL, name TEXT NOT NULL,
  count INTEGER NOT NULL, PRIMARY KEY (user_id, id));
CREATE TABLE collection_items (user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, instance_id INTEGER NOT NULL,
  release_id INTEGER NOT NULL, folder_id INTEGER NOT NULL, date_added TEXT NOT NULL, PRIMARY KEY (user_id, instance_id));
CREATE TABLE wants (user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, release_id INTEGER NOT NULL,
  date_added TEXT NOT NULL, PRIMARY KEY (user_id, release_id));
CREATE TABLE collection_value (user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, minimum TEXT NOT NULL,
  median TEXT NOT NULL, maximum TEXT NOT NULL, fetched_at TEXT NOT NULL);
CREATE TABLE sync_state (user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, phase TEXT NOT NULL,
  page INTEGER NOT NULL, pages INTEGER, error TEXT, updated_at TEXT NOT NULL);
```

Mais índices em `collection_items(release_id)`, `wants(release_id)`, `releases(enriched_at)`, `releases(master_id)`.

`seed/dev.sql`: usuário `id=1, username='demo', currency='BRL'`; 3 pastas; 60 itens de coleção cobrindo todas as décadas de 1950 a 2020, os 7 formatos, pelo menos 2 itens sem ano e 2 sem país; 12 wants; `collection_value` ('R$ 52.100,00', 'R$ 86.400,00', 'R$ 141.900,00'); 30 dias de `price_snapshots` para 4 wants de modo que exatamente 2 satisfaçam a regra da Task 7 (um por queda ≥ 10%, um por voltar a ter cópias).

- [ ] **Step 1:** Escrever `tests/unit/db.test.ts` (pool workers, aplica migration + seed): `getCollection(db,1)` → `total === 60`, `items.length === 60`; com `{page:2}` → `items.length === 0`; com `{decade:1970}` → todos com `year` entre 1970 e 1979; com `{q:'<trecho de um título do seed>'}` → ≥ 1; `getWants(db,1,'BRL')` → 12; `getRandomItem` em usuário sem itens → `null`; `getCollectionValue(db,1)?.median === 'R$ 86.400,00'`.
- [ ] **Step 2:** Rodar → FAIL. Implementar migration, seed e consultas. Rodar → PASS.
- [ ] **Step 3:** Adicionar scripts `db:migrate:local` e `db:seed:local` (wrangler d1, `--local`). Commit `feat: D1 schema, dev seed and library queries`.

### Task 3: Sistema visual, casca do app e i18n — **Sonnet**

**Files:** Create: `src/app.css` (tokens), `messages/pt.json`, `messages/en.json`, `src/lib/components/{AppShell,Sidebar,BottomBar,MonoLabel,Stat,Button,StatusBanner,CoverThumb,EmptyState}.svelte`, `src/routes/+layout.svelte`, `src/routes/+layout.server.ts`, `src/hooks.server.ts`, `tests/e2e/shell.spec.ts`. Modify: `src/routes/+page.svelte`.

**Interfaces — Produces:**
- Tokens Tailwind (`@theme`): cores `bg`, `ink`, `muted`, `line`, `accent`, `bar`, `series3`, `series4`; fontes `font-sans` (Archivo), `font-mono` (IBM Plex Mono); raio padrão 2px.
- `Button` props `{ variant: 'primary' | 'outline'; href?: string }`; `StatusBanner` props `{ status: 'want' | 'have' | 'have-other' }`; `CoverThumb` props `{ src: string | null; size: number; seed: number }` (sem `src` → bloco de cor sólida derivada de `seed`); `MonoLabel`, `Stat` props `{ label: string; value: string; hint?: string; accent?: boolean }`; `EmptyState` props `{ title: string; body: string; actionHref?: string; actionLabel?: string }`.
- `hooks.server.ts`: se `dev` e `env.DEV_USER_ID` definido e sem sessão, `locals.user` = esse usuário (substituído pela sessão real na Task 9). `+layout.server.ts` devolve `{ user, counts: { collection, wants }, lastSyncAt }`.
- Navegação: itens `dashboard`, `collection`, `wantlist`, `deals`, `dig` no menu lateral (numerados 01–05); barra inferior com `collection`, `wantlist`, `dig`, `dashboard` (rótulo "Estatísticas"/"Stats"); ícone de configurações no topo em celular. Troca em 1024px.
- Entrada (`/` sem usuário): título, uma frase, botão "Conectar com Discogs" → `/auth/login`, seletor de idioma. Com usuário → redireciona para `/dashboard`.

Copie medidas, espaçamentos e tipografia dos artboards A (o HTML deles é a referência; não reproduza de memória).

- [ ] **Step 1:** Escrever `tests/e2e/shell.spec.ts` (com `DEV_USER_ID=1`):

```ts
test('desktop shows sidebar, hides bottom bar', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 }); await page.goto('/disclens/dashboard');
  await expect(page.getByRole('navigation', { name: 'Principal' }).getByRole('link', { name: /Painel/ })).toBeVisible();
  await expect(page.getByTestId('bottom-bar')).toBeHidden();
});
test('mobile shows bottom bar with 4 targets >= 44px and no horizontal scroll', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 }); await page.goto('/disclens/dashboard');
  const links = page.getByTestId('bottom-bar').getByRole('link'); await expect(links).toHaveCount(4);
  for (const l of await links.all()) expect((await l.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
test('english under /en', async ({ page }) => {
  await page.goto('/disclens/en/dashboard'); await expect(page.getByRole('link', { name: /Collection/ }).first()).toBeVisible();
});
test('logged-out home offers Discogs login', async ({ page }) => { /* sem DEV_USER_ID */
  await page.goto('/disclens'); await expect(page.getByRole('link', { name: /Conectar com Discogs/ })).toHaveAttribute('href', /\/disclens\/auth\/login$/);
});
```

- [ ] **Step 2:** Rodar → FAIL. Implementar tokens, fontes, Paraglide (pt sem prefixo, en com `/en`, cookie de preferência, detecção por `Accept-Language` na primeira visita), componentes e casca. Criar páginas-casca vazias para as 6 rotas de tela.
- [ ] **Step 3:** Rodar → PASS; `npm run check`. Commit `feat: design tokens, app shell and pt/en i18n`.

---

## Fase 1 — Telas sobre dados de exemplo

### Task 4: Agregações do painel — **Sonnet**

**Files:** Create: `src/lib/stats.ts`, `tests/unit/stats.test.ts`

**Interfaces — Produces:**

```ts
export interface Bucket { label: string; count: number }
export interface Breakdown { buckets: Bucket[]; unknown: number }
byDecade(items: ReleaseSummary[]): Breakdown      // labels '1950s'…; ordem cronológica; inclui décadas vazias entre a 1ª e a última
byGenre(items, top = 6): Breakdown                // cada gênero conta 1 por item; ordem decrescente
byCountry(items, top = 5): Breakdown
byFormat(items): Array<Bucket & { share: number }> // share 0–1, ordem decrescente, soma 1 (ou [] se vazio)
```

- [ ] **Step 1:** Testes: anos `[1972, 1975, 1991, 0, null]` → `byDecade` = buckets `1970s:2, 1980s:0, 1990s:1`, `unknown:2`; gêneros `[['Rock','Latin'],['Rock'],[]]` → `Rock:2, Latin:1`, `unknown:1`; `byFormat` de `['LP','LP','CD','7"']` → primeiro `{label:'LP',count:2,share:0.5}`; **entrada vazia** → `byDecade([])` = `{buckets:[],unknown:0}` e `byFormat([])` = `[]`; país `null` conta em `unknown`.
- [ ] **Step 2:** Rodar → FAIL; implementar; rodar → PASS. Commit `feat: collection breakdown aggregations`.

### Task 5: Painel — **Sonnet**

**Files:** Create: `src/routes/dashboard/+page.server.ts`, `src/routes/dashboard/+page.svelte`, `src/lib/components/{BarChart,HBarList,StackedBar,RandomPick}.svelte`, `src/routes/api/random/+server.ts`, `tests/e2e/dashboard.spec.ts`

**Interfaces:**
- Consumes: `getAllCollection`, `getCollectionValue`, `getWants`, `getRandomItem`, `stats.ts`, `findDeals` (Task 7 — até lá, passe `deals: []`; a Task 7 liga).
- Produces: `GET /api/random` → `CollectionItem | null` (JSON). `BarChart` props `{ data: Bucket[] }` (maior barra em `accent`, demais em `bar`, valor acima e rótulo abaixo); `HBarList` props `{ data: Bucket[] }`; `StackedBar` props `{ data: Array<Bucket & { share: number }> }` (cores na ordem accent, ink, series3, series4; 5º em diante agrupado em "Outros").

Layout conforme artboard "A · Painel", com o bloco "O que tocar hoje?" (`RandomPick`: capa, título, artista, ano, formato, botão "Sortear outro" que chama `/api/random`). Em celular, tudo empilhado em uma coluna. Cada gráfico tem alternativa textual (`aria-label` resumindo os valores). Países mostram "coletando dados" enquanto `unknown` > metade dos itens.

- [ ] **Step 1:** `tests/e2e/dashboard.spec.ts`: h1 contém `60`; mediana `R$ 86.400,00` visível; as seções "Por década", "Por gênero", "Formatos", "Países de prensagem" existem; clicar "Sortear outro" troca ou mantém um título não vazio; em 390px sem rolagem horizontal; **com usuário sem itens** (crie `id=2` no seed, sem dados) a tela mostra o estado vazio com link para `/settings` e nenhum `NaN`.
- [ ] **Step 2:** Rodar → FAIL; implementar; rodar → PASS. Commit `feat: dashboard`.

### Task 6: Coleção e Wantlist — **Sonnet**

**Files:** Create: `src/routes/collection/+page.server.ts`, `+page.svelte`, `src/routes/wantlist/+page.server.ts`, `+page.svelte`, `src/lib/components/{ReleaseRow,ReleaseGrid,Pagination,FilterBar}.svelte`, `tests/e2e/library.spec.ts`

**Interfaces:**
- Consumes: `getCollection` (filtros pela query string: `folder`, `format`, `decade`, `genre`, `q`, `page`), `getFolders`, `getWants`.
- Produces: `ReleaseRow` props `{ release: ReleaseSummary; price?: number | null; numForSale?: number | null; currency?: string; badge?: 'want' | 'have' | 'have-other' }` — reutilizado nas Tasks 7 e 11.

Coleção: alternância grade de capas / lista (preferência em `localStorage`), filtros como formulário GET (funciona sem JS), 60 por página. Wantlist: lista com menor preço e quantidade à venda; "—" quando ainda não consultado. Preço formatado com `Intl.NumberFormat(locale, { style: 'currency', currency })`.

- [ ] **Step 1:** `tests/e2e/library.spec.ts`: `/collection` mostra 60 itens e "60"; `?decade=1970` mostra só itens dos anos 70; `?q=` com termo inexistente mostra estado vazio; `/wantlist` mostra 12 linhas; **inserir no seed um título com 180 caracteres e um item sem capa/ano** e verificar em 390px ausência de rolagem horizontal e que a linha renderiza; paginação: com seed de teste de 130 itens (fixture SQL adicional para o usuário 3), página 3 mostra 10 itens.
- [ ] **Step 2:** Rodar → FAIL; implementar; rodar → PASS. Commit `feat: collection and wantlist screens`.

### Task 7: Regra de oportunidade e tela Oportunidades — **Sonnet**

**Files:** Create: `src/lib/deals.ts`, `tests/unit/deals.test.ts`, `src/routes/deals/+page.server.ts`, `+page.svelte`, `tests/e2e/deals.spec.ts`. Modify: `src/routes/dashboard/+page.server.ts` (ligar `deals`).

**Interfaces — Produces:**

```ts
export type DealReason = 'drop' | 'lowest' | 'back';
export interface Deal { want: WantItem; reason: DealReason; dropPct: number | null } // dropPct inteiro positivo, só em 'drop'
evaluateDeal(history: PricePoint[], today: string): { reason: DealReason; dropPct: number | null } | null
findDeals(wants: WantItem[], histories: Map<number, PricePoint[]>, today: string): Deal[]   // ordem: drop (maior queda primeiro), back, lowest
hasEnoughHistory(histories: Map<number, PricePoint[]>): boolean                              // algum release com ≥ 7 dias
```

Regra (do spec §8): considerar os registros dos 30 dias anteriores a `today` com `lowestPrice != null`. `drop`: ≥ 7 desses dias e preço de hoje ≤ 90% da média deles. `back`: registro anterior mais recente com `numForSale === 0` e hoje `numForSale > 0`. `lowest`: ≥ 7 dias de histórico total e preço de hoje estritamente menor que todos os anteriores. Precedência: `drop` > `back` > `lowest`. Sem registro de hoje → `null`.

- [ ] **Step 1:** Testes unitários: 10 dias a 100 e hoje 90 → `{reason:'drop', dropPct:10}`; hoje 91 → não é `drop` (mas é `lowest`); 6 dias a 100 e hoje 50 → `null`; ontem `numForSale 0`, hoje `numForSale 3, lowestPrice 200` → `back`; histórico vazio → `null`; hoje com `lowestPrice null` → `null`.
- [ ] **Step 2:** Rodar → FAIL; implementar; PASS.
- [ ] **Step 3:** Tela: lista de `Deal` com `ReleaseRow` + etiqueta ("−18% em 30 dias" / "voltou a ter cópias" / "menor preço registrado"). Sem histórico suficiente: wantlist por menor preço com aviso "coletando histórico de preços". e2e: com o seed, exatamente 2 oportunidades; painel mostra "2".
- [ ] **Step 4:** Commit `feat: wantlist deal rule and deals screen`.

### Task 8: Configurações (casca) — **Haiku**

**Files:** Create: `src/routes/settings/+page.svelte`, `+page.server.ts`, `tests/e2e/settings.spec.ts`

Seções: conta (username, link para o perfil Discogs), sincronização (data da última, botão "Sincronizar dados", barra de progresso — ligados na Task 10), idioma (pt/en), sair (`/auth/logout`), "Apagar meus dados" com confirmação (ligado na Task 9), rodapé "Dados fornecidos pelo Discogs" com link. e2e: os cinco blocos visíveis; troca de idioma muda o título da página. Commit `feat: settings screen shell`.

### ◆ Checkpoint Fable 1 — revisão visual

O executor gera capturas (Playwright) de todas as telas em 1440×900 e 390×844, em pt, e para. O modelo principal compara com os artboards A, lista correções e só então a Fase 2 começa.

---

## Fase 2 — Discogs de verdade

### Task 9: Cliente Discogs, sondagem da API, login OAuth e sessão — **Sonnet**

**Files:** Create: `src/lib/server/discogs/client.ts`, `src/lib/server/discogs/mock.ts`, `tests/fixtures/discogs/*.json`, `src/lib/server/crypto.ts`, `src/lib/server/session.ts`, `src/lib/server/db/users.ts` (completar), `src/routes/auth/{login,callback,logout}/+server.ts`, `src/routes/api/account/+server.ts`, `scripts/discogs-probe.ts`, `docs/discogs-findings.md`, `tests/unit/{client,crypto,session}.test.ts`. Modify: `src/hooks.server.ts`.

**Interfaces — Produces:**

```ts
// client.ts
export class DiscogsError extends Error { status: number }
export interface Rate { limit: number; used: number; remaining: number }
export interface DiscogsClient { get<T>(path: string, query?: Record<string, string | number>): Promise<{ data: T; rate: Rate }> }
createDiscogsClient(o: { consumerKey: string; consumerSecret: string; token?: { key: string; secret: string }; fetch?: typeof fetch }): DiscogsClient
clientFor(env: App.Platform['env'], user?: { tokenEnc: string }): Promise<DiscogsClient>   // usa mock.ts quando env.DISCOGS_MOCK === '1'
requestToken(env, callbackUrl: string): Promise<{ key: string; secret: string; authorizeUrl: string }>
accessToken(env, request: { key: string; secret: string }, verifier: string): Promise<{ key: string; secret: string }>
// crypto.ts
encrypt(plain: string, keyB64: string): Promise<string>;  decrypt(payload: string, keyB64: string): Promise<string>   // AES-GCM, base64(iv‖cipher)
// session.ts  — cookie 'dl_session', HttpOnly, Secure, SameSite=Lax, Path=/disclens, 30 dias
createSession(db, userId, cookies): Promise<void>;  readSession(db, cookies): Promise<User | null>;  destroySession(db, cookies): Promise<void>
```

Comportamento do cliente: base `https://api.discogs.com`; cabeçalho `User-Agent` das Global Constraints; assinatura OAuth 1.0a `PLAINTEXT` (cabeçalho `Authorization: OAuth …`), ou `Authorization: Discogs key=…, secret=…` quando não há token de usuário; em 429 espera 2s e tenta de novo até 2 vezes, depois lança `DiscogsError(429)`; qualquer status ≥ 400 lança `DiscogsError(status)`; `rate` lido de `X-Discogs-Ratelimit*`.

Login: `/auth/login` pede request token (segredo guardado em cookie `dl_oauth`, HttpOnly, 10 min) e redireciona; `/auth/callback` troca por access token, chama `GET /oauth/identity` e `GET /users/{username}` (campo `curr_abbr` → `users.currency`, padrão `USD`), grava usuário com `token_enc`, cria sessão, redireciona para `/settings?sync=1`. `hooks.server.ts` passa a usar `readSession`. `DELETE /api/account` apaga o usuário (cascata) e a sessão.

- [ ] **Step 1 (sondagem — requer `.dev.vars` com a chave e o segredo do dono; se ausentes, pare e peça):** `scripts/discogs-probe.ts` faz chamadas reais e registra em `docs/discogs-findings.md`: (a) `PLAINTEXT` é aceito no `request_token`? (b) campos de `basic_information` em uma coleção pública — tem `master_id`? tem `country`? (c) `GET /releases/{id}?curr_abbr=BRL` devolve `lowest_price` em BRL? (d) valores de `X-Discogs-Ratelimit*` e se o contador é compartilhado entre chamadas com chave do app. Se (a) falhar, implementar HMAC-SHA1 no lugar; se (b) divergir do esperado, anote e avise o modelo principal antes da Task 10.
- [ ] **Step 2:** Testes unitários com `fetch` falso: toda requisição leva o `User-Agent` exato; 429,429,200 → resolve após 2 novas tentativas; 429×3 → `DiscogsError` com `status 429`; 401 → `DiscogsError` com `status 401`; `encrypt`→`decrypt` devolve o original e dois `encrypt` do mesmo texto diferem; `readSession` com sessão expirada → `null`.
- [ ] **Step 3:** Rodar → FAIL; implementar; PASS.
- [ ] **Step 4:** e2e com `DISCOGS_MOCK=1`: clicar "Conectar com Discogs" termina em `/settings` com o username da fixture; nenhuma resposta do app contém o token; **rota protegida com `DiscogsError(401)` simulado** encerra a sessão e mostra "reconecte sua conta" na entrada; `DELETE /api/account` → usuário some do D1 e a entrada volta a aparecer.
- [ ] **Step 5:** Commit `feat: Discogs client, OAuth login and sessions`.

### Task 10: Sincronização — **Sonnet**

**Files:** Create: `src/lib/server/discogs/normalize.ts`, `src/lib/server/sync.ts`, `src/lib/server/db/sync.ts`, `src/routes/api/sync/step/+server.ts`, `tests/unit/{normalize,sync}.test.ts`. Modify: `src/routes/settings/+page.svelte`.

**Interfaces — Produces:**

```ts
// normalize.ts
formatBucket(formats: Array<{ name: string; descriptions?: string[] }>): FormatBucket
toReleaseSummary(basic: unknown): ReleaseSummary      // a partir de basic_information
// sync.ts
export type SyncPhase = 'folders' | 'collection' | 'wants' | 'value' | 'done';
export interface SyncProgress { phase: SyncPhase; page: number; pages: number | null; error: string | null }
runSyncStep(db: D1Database, client: DiscogsClient, user: User): Promise<SyncProgress>
```

`formatBucket`: `CD`→`CD`; `Cassette`→`Cassette`; `Vinyl` com descrição `LP`→`LP`, senão `7"`, `10"`, `12"` (nessa ordem de verificação), senão `Other`; demais nomes → `Other`. Usa o primeiro formato da lista.

`runSyncStep` executa **uma** chamada ao Discogs por invocação: `folders` → `collection` (pasta 0, `per_page=100`, uma página por passo) → `wants` (idem) → `value` → `done`. Cada página faz upsert em `releases` (sem tocar em `country` e `enriched_at` já preenchidos) e nos itens do usuário. No início de `collection` e de `wants`, os itens antigos do usuário são marcados e, ao concluir a fase, os não vistos são removidos (assim uma sincronização interrompida não apaga dados). Em `done` grava `users.last_sync_at`. Erro: grava `sync_state.error`, mantém `phase` e `page`, e devolve o erro sem lançar.

`POST /api/sync/step` → `SyncProgress`. A tela de Configurações chama em laço até `done`, mostrando "Coleção: página 3 de 13"; com `?sync=1` começa sozinha.

- [ ] **Step 1:** Testes: `formatBucket` para `[{name:'Vinyl',descriptions:['LP','Album']}]`→`LP`, `[{name:'Vinyl',descriptions:['7"','45 RPM']}]`→`7"`, `[{name:'CD'}]`→`CD`, `[]`→`Other`; `toReleaseSummary` com `year: 0` → `year null`, sem `thumb` → `null`, dois artistas → nomes unidos por `', '`; sincronização completa com fixtures (2 páginas de coleção, 1 de wants) → contagens corretas no D1 e fase final `done`; **página 2 devolvendo 500** → `SyncProgress.error` preenchido, `phase 'collection'`, `page 2`, itens da página 1 preservados, e a chamada seguinte (com 200) retoma na página 2; segunda sincronização sem um item → item removido.
- [ ] **Step 2:** Rodar → FAIL; implementar; PASS. e2e (`DISCOGS_MOCK=1`): login → progresso aparece → painel mostra o total da fixture.
- [ ] **Step 3:** Commit `feat: resumable collection and wantlist sync`.

### Task 11: Garimpo — **Sonnet**

**Files:** Create: `src/lib/match.ts`, `tests/unit/match.test.ts`, `src/routes/api/search/+server.ts`, `src/routes/api/release/[id]/+server.ts`, `src/routes/api/library/+server.ts`, `src/routes/dig/+page.svelte`, `src/lib/components/BarcodeScanner.svelte`, `tests/e2e/dig.spec.ts`

**Interfaces — Produces:**

```ts
// match.ts
export interface LibraryEntry { releaseId: number; masterId: number | null; title: string; artist: string; year: number | null; thumb: string | null; status: 'have' | 'want' }
export type MatchStatus = 'have' | 'have-other' | 'want' | 'want-other' | 'none';
matchRelease(r: { id: number; masterId: number | null }, library: LibraryEntry[]): MatchStatus
// precedência: have > want > have-other > want-other > none; masterId null nunca casa por master
```

- `GET /api/library` → `LibraryEntry[]` do usuário.
- `GET /api/search?q=` ou `?barcode=` → `Array<ReleaseSummary & { status: MatchStatus }>` (até 20; `GET /database/search`, `type=release`).
- `GET /api/release/[id]` → `{ release: ReleaseSummary; lowestPrice: number | null; numForSale: number; currency: string; status: MatchStatus; otherVersions: Array<ReleaseSummary & { status: MatchStatus }> }` (preço de `GET /releases/{id}?curr_abbr=<moeda do usuário>`; grava em `release_prices`; outras edições via `GET /masters/{id}/versions`, até 5).

Tela conforme artboard "A · Garimpo": busca com atraso de 350ms, botão de câmera abre `BarcodeScanner` (`barcode-detector`, formatos `ean_13`, `ean_8`, `upc_a`; câmera traseira; sem permissão → mensagem e campo para digitar o código), primeiro resultado aberto com `StatusBanner`, preço, quantidade à venda e "Outras edições". `have-other`/`want-other` usam `StatusBanner` com texto "Você tem outra edição" / "Outra edição está na wantlist".

- [ ] **Step 1:** Testes de `matchRelease`: mesmo id em `have` → `have`; mesmo master, outro id, em `have` → `have-other`; id em `want` e master em `have` → `want`; `masterId null` dos dois lados e ids diferentes → `none`; biblioteca vazia → `none`.
- [ ] **Step 2:** Rodar → FAIL; implementar; PASS.
- [ ] **Step 3:** e2e 390px (`DISCOGS_MOCK=1`): digitar termo da fixture → faixa "Está na sua wantlist" e preço visíveis; termo sem resultados → estado vazio; busca com Discogs simulado em 500 → mensagem de erro com botão "Tentar de novo"; campo de busca e botão de câmera com altura ≥ 52px.
- [ ] **Step 4:** Commit `feat: crate digging search with collection and wantlist matching`.

### ◆ Checkpoint Fable 2 — Garimpo e fluxo de login/sincronização (capturas em 390px e revisão das decisões de `docs/discogs-findings.md`).

---

## Fase 3 — Segundo plano, offline e publicação

### Task 12: Tarefa agendada (enriquecimento e preços) — **Sonnet**

**Files:** Create: `src/lib/server/jobs/tick.ts`, `tests/unit/tick.test.ts`, `workers/cron/index.ts`, `workers/cron/wrangler.jsonc`

**Interfaces — Produces:**

```ts
runTick(env: { DB: D1Database; DISCOGS_CONSUMER_KEY: string; DISCOGS_CONSUMER_SECRET: string; DISCOGS_MOCK?: string },
        now: Date, budget = 40): Promise<{ enriched: number; priced: number; stoppedBy: 'budget' | 'empty' | 'rate' }>
```

Fila, nesta ordem, até esgotar `budget` (uma chamada `GET /releases/{id}?curr_abbr=X` por item, autenticada com chave do app):
1. releases com `enriched_at IS NULL` presentes em alguma coleção ou wantlist — grava `country`, `enriched_at` e `release_prices` (moeda do usuário dono; se vários, a de qualquer um deles);
2. pares (release em alguma wantlist, moeda de quem deseja) sem `price_snapshots` no dia UTC de `now` — grava snapshot e `release_prices`;
3. `release_prices` de itens de coleção com `checked_at` há mais de 7 dias.

Para ao receber `rate.remaining < 5` (`stoppedBy: 'rate'`) ou `DiscogsError(429)`. Um 404 marca `enriched_at` e segue. `workers/cron`: Worker `disclens-cron`, mesmo D1, cron `* * * * *`, `scheduled` chama `runTick`.

- [ ] **Step 1:** Testes (D1 + fetch falso): 50 pendentes e `budget 40` → `enriched 40`, `stoppedBy 'budget'`; nada pendente → `stoppedBy 'empty'`; want já com snapshot de hoje não é consultado de novo; `remaining 3` na 2ª resposta → para com `stoppedBy 'rate'` após 2; 404 não trava a fila; prioridade 1 antes da 2.
- [ ] **Step 2:** Rodar → FAIL; implementar; PASS. Medir com `wrangler dev --test-scheduled` o tempo de CPU de um tick de 40 e anotar em `docs/discogs-findings.md` (se exceder o plano grátis, reduzir `budget` e avisar o modelo principal).
- [ ] **Step 3:** Commit `feat: scheduled enrichment and daily wantlist price snapshots`.

### Task 13: PWA e Garimpo offline — **Sonnet**

**Files:** Create: `static/manifest.webmanifest`, `static/icons/*`, `src/service-worker.ts`, `src/lib/offline/library.ts`, `tests/unit/offline.test.ts`, `tests/e2e/offline.spec.ts`. Modify: `src/app.html`, `src/routes/dig/+page.svelte`, `src/routes/+layout.svelte`.

**Interfaces — Produces:**

```ts
saveLibrary(entries: LibraryEntry[]): Promise<void>      // IndexedDB 'disclens', store 'library'
loadLibrary(): Promise<LibraryEntry[]>
searchLocal(entries: LibraryEntry[], q: string): LibraryEntry[]   // sem acentos e maiúsculas; todos os termos devem aparecer em título+artista; máx. 20
```

Manifest: `name "DiscLens"`, `start_url "/disclens/dig"`, `scope "/disclens/"`, `display "standalone"`, `background_color` e `theme_color` `#0D0D0C`. Ícone: disco do logotipo (círculos + centro `#FFC83D`). Service worker: pré-cache da casca e assets; páginas network-first com fallback ao cache; nunca cachear `/api/*` nem `/auth/*`. O layout baixa `/api/library` após login e após cada sincronização e chama `saveLibrary`. No Garimpo, sem rede: resultados de `searchLocal` com `StatusBanner` e aviso "sem conexão: preço indisponível".

- [ ] **Step 1:** Testes: `searchLocal` acha "Tábua de Esmeralda" com `tabua esmeralda`; `milton clube` exige os dois termos; consulta vazia → `[]`. e2e: carregar `/dig` online, `context.setOffline(true)`, buscar título da fixture → faixa de status visível e aviso de sem conexão.
- [ ] **Step 2:** Rodar → FAIL; implementar; PASS. Commit `feat: installable PWA and offline crate digging`.

### Task 14: Passada final de textos, estados e acessibilidade — **Haiku** (revisão: Fable)

Conferir que todo texto está em `messages/pt.json` e `messages/en.json` (nenhuma string fixa em `.svelte`); todas as telas têm estados carregando / vazio / erro / sincronizando; foco visível em todos os controles; `prefers-reduced-motion` respeitado; contraste do texto-suave ≥ 4.5:1. Adicionar teste e2e que percorre as 7 telas em `en` e falha se encontrar qualquer uma das 20 strings mais comuns do `pt.json`. Commit `chore: copy, states and accessibility pass`.

### ◆ Checkpoint Fable 3 — revisão final de visual e textos pt/en.

### Task 15: Publicação — **Sonnet**, **somente com autorização explícita do dono**

- [ ] **Step 1:** Mostrar ao dono os comandos e o que cada um cria (D1 remoto, dois Workers, duas rotas no domínio) e esperar o "pode".
- [ ] **Step 2:** `wrangler d1 create disclens-db`; aplicar migrations no remoto; `wrangler secret put` para `DISCOGS_CONSUMER_KEY`, `DISCOGS_CONSUMER_SECRET`, `TOKEN_ENC_KEY` (32 bytes aleatórios em base64) nos dois Workers — o dono digita os valores.
- [ ] **Step 3:** Em `wrangler.jsonc`: rotas `toolcraftweb.com/disclens*` e `toolcraftweb.com/DiscLens*` (zona `toolcraftweb.com`). `hooks.server.ts` redireciona 301 qualquer caminho que comece com `/DiscLens` (outra capitalização) para `/disclens`.
- [ ] **Step 4:** Deploy dos dois Workers. Verificar: `https://toolcraftweb.com/` continua igual (site estático intocado); `/disclens` abre a entrada; `/DiscLens` redireciona; login real do dono, sincronização e Garimpo no celular; após alguns minutos, `releases.enriched_at` sendo preenchido.
- [ ] **Step 5:** Commit `chore: production routes and deploy config`.
