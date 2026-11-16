# AGENTS.md — DiscLens

Guia para qualquer agente (ou pessoa) que continue este projeto. Leia isto primeiro.

## O que é

DiscLens é um companion do Discogs para colecionadores: painel analítico da coleção (desktop) e "Garimpo" (celular) para consultar em loja se o disco já está na coleção ou na wantlist e quanto custa. Produto público, login com a conta Discogs de cada usuário. Endereço final: `https://toolcraftweb.com/disclens`.

O dono fala português do Brasil — responda em português. Código, identificadores e commits em inglês.

## Documentos que mandam

| Documento | Papel |
|---|---|
| `docs/superpowers/specs/2026-11-14-disclens-design.md` | Design aprovado. É a autoridade: em conflito, vale o design. |
| `docs/superpowers/plans/2026-11-14-disclens-fase1.md` | Plano de implementação: 15 tarefas em 4 fases, com interfaces, testes e valores exatos. |
| `docs/design/mockups/` (e https://claude.ai/artifact/891aoUKh92MfsmQ8rV4yxk) | Mockups da direção **A** ("Matriz"): o HTML é a especificação visual (medidas, cores, tipografia). A direção B foi descartada. |
| `.superpowers/sdd/2026-11-14-disclens-fase1/progress.md` | Diário de execução (local, fora do git): decisões tomadas e tarefas concluídas. |

## Stack

SvelteKit 3 / Svelte 5 + TypeScript, `adapter-cloudflare` (Cloudflare Worker com assets, base path `/disclens`), Tailwind CSS v4, Paraglide (pt/en), Cloudflare D1, Vitest, Playwright. Um segundo Worker pequeno (`workers/cron`) roda a tarefa agendada.

## Regras que valem para toda tarefa

- Base path `/disclens` em todo link e asset (`base` de `$app/paths`).
- **O servidor nunca chama o Discogs** (teste de guarda: nenhum `fetch(` em arquivos de servidor). O navegador de cada pessoa faz as chamadas, sempre por `src/lib/discogs-fetch.ts`, com URLs que o servidor assina (`src/lib/server/discogs/sign.ts`, lista de caminhos permitidos em `allowedRequest`). Somente leitura (`GET`). Ver "Chamadas ao Discogs pelo navegador".
- Nenhum segredo ou token no cliente, em logs, em respostas JSON ou no repositório. Segredos ficam em `.dev.vars` (local, ignorado pelo git) e em segredos do Worker.
- Visual: fundo `#1C1B19`, texto `#F1EDE4`, texto-suave `#A39D92`, linha `#34322E`, destaque `#FFC83D` (só para ação, atual e oferta), barra-neutra `#5E5A52`, séries `#8F897E` e `#4A4741`, séries s1–s8 (`#2A9E8F`, `#D9603F`, `#6F7FE6`, `#7F9832`, `#C95E8C`, `#3F8FD0`, `#BA7C30`, `#9A74D1`), mapa map1–map5 (`#62511F`, `#8A6C20`, `#B38A24`, `#DDAA2E`, `#FFC83D`) e sem dados `#2E2C28`. Texto sobre destaque é `#1C1B19`. Cor nunca é o único indicador: toda marca colorida tem rótulo, legenda ou nome acessível. Raio 2px. Sem cartões com fundo — seções separadas por linhas. Fontes Archivo e IBM Plex Mono, servidas pelo app.
- Alvos de toque ≥ 44px (busca e câmera 52px). Sem rolagem horizontal em 390px. Estado nunca só por cor.
- Gráficos em SVG/CSS próprios, sem biblioteca.
- Todo texto de interface em `messages/pt.json` e `messages/en.json`. Dados do Discogs não são traduzidos.
- `src/lib/server/{db,discogs,jobs}` e `src/lib/types.ts` usam só imports relativos (o Worker de cron os importa).
- Testes automáticos nunca chamam a API real do Discogs (`DISCOGS_MOCK=1` usa fixtures).
- Login de desenvolvimento: com `DEV_USER_ID` definido, o cookie `dl_dev_user=<id>` troca o usuário e `dl_dev_user=0` simula deslogado. Nunca vale sem `DEV_USER_ID`.
- `seed/dev.sql` usa datas relativas (`date('now','-N days')`).

## Como o trabalho é feito

- Git sempre: um commit por tarefa, na branch `fase-1`. `main` só tem os documentos. **Não fazer push nem deploy sem o dono pedir.** O envio ao GitHub será feito depois, a pedido dele.
- Cada tarefa segue TDD: teste falhando → implementação → teste passando → commit. Depois, uma revisão independente do diff (conformidade com o plano + qualidade) antes da tarefa seguinte.
- Economia: decisões de design e revisão visual ficam com o modelo mais capaz; implementação e testes com modelos mais baratos. O plano marca cada tarefa (Sonnet/Haiku) e três checkpoints de revisão visual.
- A Tarefa 9 precisa de `DISCOGS_CONSUMER_KEY` e `DISCOGS_CONSUMER_SECRET` em `.dev.vars` (o dono tem os valores). A Tarefa 15 (publicação) só roda com autorização explícita do dono.
- Ao apresentar alternativas ao dono, sempre recomendar uma.

## Comandos

```
npm run dev      # servidor local
npm run test     # testes de unidade (Vitest)
npm run e2e      # testes ponta a ponta (Playwright)
npm run check    # verificação de tipos
```

## Progresso

Atualize esta seção ao concluir cada tarefa (o diário detalhado fica em `.superpowers/`, fora do git).

- [x] Tarefa 1 — Projeto, deploy local e esqueleto de testes
- [x] Tarefa 2 — Esquema D1, dados de exemplo, acesso a dados
- [x] Tarefa 3 — Sistema visual, casca do app, i18n
- [x] Tarefa 4 — Agregações do painel
- [x] Tarefa 5 — Painel
- [x] Tarefa 6 — Coleção e Wantlist
- [x] Tarefa 7 — Regra de oportunidade e tela Oportunidades
- [x] Tarefa 8 — Configurações
- [x] Checkpoint 1 — revisão visual das telas
- [x] Tarefa 9 — Cliente Discogs, OAuth, sessão
- [x] Tarefa 10 — Sincronização
- [x] Tarefa 11 — Garimpo
- [x] Checkpoint 2 — Garimpo e login (revisão visual feita; teste com conta real do dono fica para antes da publicação: `npm run db:migrate:real` + `npm run dev:real`, http://localhost:5180/disclens/)
- [x] Tarefa 12 — Tarefa agendada (enriquecimento e preços)
- [x] Tarefa 13 — PWA e Garimpo offline
- [x] Tarefa 14 — Textos, estados, acessibilidade
- [x] Checkpoint 3 — revisão final (visual e textos aprovados)
- [x] Revisão do branch inteiro e leva de correções
- [x] Tarefa 15 — Publicação (2026-11-16, autorizada pelo dono; testada por ele no celular e no app instalado). Pendentes da lista: itens 0, 6, 7, 9 e 10.
- [x] Painel v2 — mapa de prensagem, paleta nova, gráficos coloridos (2026-11-15)
- [x] Conformidade com os termos da API do Discogs e SEO da página de entrada (2026-11-15; revisão final aprovada após correções)
- [x] Selo de gênero — selo na barra lateral e no Painel, tela "Seu selo", animação de comemoração e imagens para compartilhar (2026-11-15; revisão final aprovada após correções)
- [x] Busca por música no Garimpo (2026-11-16; publicada no mesmo dia a pedido do dono: PR #1 incorporado, migration 0017 aplicada no remoto antes do deploy, versão do Worker 69a916e4. Falta o dono testar no celular com a conta real)

## Decisões já tomadas fora do plano

- Sem worktree: trabalho direto na branch `fase-1`.
- O seed cria os usuários 1 (60 itens, inclui um título de 180 caracteres e itens sem capa/ano), 2 (vazio) e 3 (130 itens) desde a Tarefa 2.
- A tarefa agendada fica em um Worker separado (`workers/cron`), não no Worker principal.
- SvelteKit 3: sem `svelte.config.js` (config em `vite.config.ts`); imports internos `#lib/….js`; links com o helper `href()`/`resolve()`; bindings via `cloudflare:workers`.
- Busca sem acento: `src/lib/text.ts` (`normalizeText`) + coluna `releases.search_text` (migration 0002). Toda escrita em `releases` precisa preencher `search_text`.
- Etiquetas em linhas de lista: `StatusBanner compact` — "na wantlist" preenchida em destaque com coração; "já tenho" contornada com check. A faixa cheia fica para o resultado principal do Garimpo.
- A tela de Oportunidades mostra oportunidades sempre que existirem; o aviso "coletando histórico" só aparece quando não há nenhuma e o histórico é curto.
- Capturas para revisão visual: `npm run shots` (variável `SHOTS_DIR` define a pasta de saída).
- Sondagem da API real (ver `docs/discogs-findings.md`): com as chaves do app, `curr_abbr` é ignorado em `/releases/{id}`. Toda consulta de preço usa o token de um usuário (o do próprio usuário no Garimpo; o de alguém que deseja o disco na tarefa agendada). Confirmado no teste real do dono em 2026-11-15: a resposta vem na moeda do perfil Discogs desse usuário.
- Segurança: "Sair" é só POST (formulário); `DELETE /api/account` e `POST /api/sync/step` exigem `Origin` igual ao do app; `encrypt`/`decrypt` recebem contexto (`'user-token'` ou `'oauth-cookie'`); dados simulados do Discogs ficam em `src/lib/server/discogs/fixtures/`.
- Na publicação: regra de limite de requisições na Cloudflare cobrindo `/disclens/auth/*` e `/disclens/api/*` (item 6 da lista de publicação).
- Tarefa agendada: desde o plano `2026-11-15-discogs-pelo-navegador` o `workers/cron` só faz limpeza (ver "Chamadas ao Discogs pelo navegador"). O desenho antigo (laço por usuário com `job_state`, `TICK_BUDGET`/`TICK_USERS`/`TICK_SLOW_EVERY`) foi removido; `job_state` ficou sem uso e `docs/discogs-findings.md` guarda as medições daquela época.
- Frescor de 6 h (termos do Discogs): nenhum preço nem valor da coleção com mais de 6 h aparece (`src/lib/freshness.ts`, `FRESH_MS`); a UI mostra "atualizando…" e a sincronização automática roda ao abrir o app quando `last_sync_at` passa de 6 h. O preço de cada want é renovado quando passa de 5 h. Não voltar a seleções globais entre todos os usuários (estouram limites do D1).
- Offline: só o Garimpo é guardado no aparelho; a página guardada só é usada quando a rede falha; cópia local e página expiram em 30 dias; tudo é apagado ao sair, ao apagar a conta ou quando a sessão some. Residual aceito e documentado no README: sessão encerrada com o aparelho offline.
- Clone limpo: `npm ci` roda `prepare` (gera `src/lib/paraglide`, que fica fora do git). Na publicação, não instalar com `--omit=dev`.
- Nunca rodar dois processos de `npm run e2e`/build ao mesmo tempo (porta e D1 local compartilhados).
- Só planos gratuitos da Cloudflare (decisão do dono): nada pode exigir plano pago. Limites que mandam: 10 ms de CPU por execução (cron incluso), 50 consultas D1 por execução (um `db.batch()` conta como uma) e, por dia, 100 mil requisições ao Worker, 5 milhões de linhas lidas e 100 mil linhas escritas no D1. Desde que o navegador fala com o Discogs, os limites diários são os que apertam primeiro. Medir no painel da Cloudflare depois da publicação.
- Windows: o build rodado de um cwd com letra de unidade minúscula (`z:...`, comum no Git Bash) gerava duas cópias do runtime do Paraglide no bundle SSR e as mensagens renderizadas no servidor (inclusive `/disclens/en`) saíam em pt. `vite.config.ts` agora normaliza a letra da unidade (`process.chdir`) antes de resolver caminhos; o teste `seo.spec.ts` (HTML cru do servidor em /en) cobre. URL canônica do pt é `https://toolcraftweb.com/disclens/` (com barra final; `/disclens` responde 308).
- Onda de correções da revisão final: cookie de idioma é `dl_locale` (`Path=/disclens`, `SameSite=Lax`, `Secure` em https), escrito por `switchLocale()` em `src/lib/i18n.ts`; o Paraglide usa só `url` e `baseLocale`. `DEV_USER_ID` e `DISCOGS_MOCK` só valem para requisições a `localhost`/`127.0.0.1` (`discogsEnv(url)`, `devUserId`); no Worker de cron o mock exige também `ALLOW_MOCK=1`. Páginas e APIs usam `requireUser(locals)` / `apiUser(locals)`. Painel, Ofertas, Coleção, busca do Garimpo e layout agregam em SQL (`src/lib/server/db/facets.ts`, `deals.ts`, `dig.ts`); as agregações antigas em JS ficam em `tests/unit/reference-*.ts` como oráculo dos testes de equivalência. A moeda do usuário é atualizada do perfil Discogs no início de cada sincronização. Ticks lentos também apagam sessões vencidas e snapshots com mais de 90 dias (migração 0009 cria os índices).

## Busca por música — pedido do dono em 2026-11-16, implementado

Design: `docs/superpowers/specs/2026-11-16-busca-por-musica-design.md`. Plano: `docs/superpowers/plans/2026-11-16-busca-por-musica.md`.

Decisões:
- Campo próprio de música no Garimpo (`data-testid="dig-track-input"`, 52 px, ícone `Music`), abaixo do campo de título/código. Os dois campos são independentes: digitar em um esvazia o outro e cancela a busca dele (um único `searchSeq` protege todas as respostas, locais e do Discogs).
- A busca no Discogs usa `track=` com `sort=have&sort_order=desc` (o `sort` funciona, mas não está na documentação da API; se deixar de valer, só piora a ordem) e `type=release`, 50 por página, até 20 páginas. As prensagens são agrupadas por `master_id` no cliente (`foldByMaster`, a primeira vence; sem master nunca agrupa). `type=master` foi descartado: perde a maioria dos compactos.
- Os nomes das faixas dos discos da pessoa ficam guardados já normalizados em `releases.tracks_text` (migração 0017, `tracks_at` diz quando foram lidos), só para busca; nunca são exibidos. Quem os extrai é o navegador (trabalhador) e o servidor reconfere o texto.
- A releitura dos discos antigos (prioridade PT em `nextWork`) só vale para clientes que pedem `?tracks=1`; o índice parcial `idx_releases_tracks_todo` mantém a fila barata.
- A seção "Na sua coleção" vem de `GET /api/search/tracks` (nosso banco, sem chamada ao Discogs) e mostra "lendo as faixas da sua coleção · N de M" enquanto faltam discos por ler. Sem coleção nem wantlist, a seção não aparece. As seções local e do Discogs têm carga e erro independentes.
- No modo música nenhum disco abre sozinho; tocar numa linha abre o detalhe no lugar das listas, e "Voltar aos resultados da música" as traz de volta sem nova chamada ao Discogs. Marcador na capa (`CoverMark`, só nas listas de música): check para tenho, coração para wantlist, `aria-hidden`; a etiqueta de texto continua.
- Offline: o campo de música mostra "A busca por música precisa de conexão." (as faixas não vão para a cópia do aparelho).
- Seed: `scripts/gen-seed.mjs` grava `tracks_text`/`tracks_at` (usuário 1 todos lidos, com "Lua de Março" nos discos 1001 e 2001; usuário 3 metade lida). O `seed/dev.sql` tem, no fim, linhas dos usuários 41 a 45 escritas à mão: ao regerar, preservá-las (o arquivo gerado não as inclui).

## Estado atual e lista de publicação (Tarefa 15)

PUBLICADO em 2026-11-16 (`main` = `fase-1`; migrations remotas até a 0016; cron sem segredos). O dono testou login, sincronização, mapa ao vivo, Garimpo por código de barras, app instalado e "Apagar meus dados" + nova conexão. Ainda abertos: item 0 (suporte do Discogs), item 6 (regra de limite, no painel), item 7 (medir), item 9 (5xx com CORS) e item 10 (SEO na raiz). Ideia guardada para depois: botões "Adicionar à coleção/wantlist" no Garimpo (quebra o "somente leitura"; decidir antes do item 0). Histórico: Implementação concluída na branch `fase-1`, incluindo o plano `2026-11-15-discogs-pelo-navegador` (revisão final aprovada após correções). O banco D1 de produção já existe (`disclens-db`, id nos dois `wrangler.jsonc`) e os segredos do app já foram digitados pelo dono. Falta, nesta ordem:

0. Antes de publicar, escrever ao suporte do Discogs (https://support.discogs.com) descrevendo o DiscLens (gratuito, somente leitura, "DiscLens for Discogs", atribuição, frescor de 6 h, histórico de preços, chamadas feitas pelo navegador de cada pessoa com o token dela) e pedir confirmação de que o uso está de acordo com os termos da API — decisão do dono. Ver `docs/discogs-terms-review.md`.
1. Teste com login real: `npm run db:migrate:real` e `npm run dev:real`, abrir http://localhost:5180/disclens/, entrar com o Discogs, sincronizar, abrir um disco no Garimpo e deixar o app aberto alguns minutos para o mapa e os preços se preencherem. Testar também "Conectar outro aparelho" (código) numa janela anônima.
2. Migrations remotas até a 0017: `npx wrangler d1 migrations apply DB --remote`. Conferir que o `database_id` dos dois `wrangler.jsonc` é o de produção. Aplicar a migration 0017 no remoto ANTES do `npm run deploy` (`PT_SQL` usa `INDEXED BY idx_releases_tracks_todo`; sem o índice, `/api/work/next` responde 500).
3. Segredos só no Worker do app: `DISCOGS_CONSUMER_KEY`, `DISCOGS_CONSUMER_SECRET`, `TOKEN_ENC_KEY` (nunca o dos testes). O Worker de cron não precisa de nenhum; se ainda tiver segredos de antes, apagar (`npx wrangler secret delete <NOME> --config workers/cron/wrangler.jsonc`). Nenhum dos dois pode ter `DEV_USER_ID`, `DISCOGS_MOCK` ou `ALLOW_MOCK`. O dono digita os segredos.
4. Cadastro do app no Discogs: Callback URL `https://toolcraftweb.com/disclens/auth/callback`.
5. Instalar com `npm ci` completo e publicar: `npm run deploy` (build + rotas `toolcraftweb.com/disclens*` e `/DiscLens*`) e `npm run deploy:cron`. Conferir que `https://toolcraftweb.com/` continua igual. A raiz do domínio precisa continuar estática e sem scripts de terceiros: ela tem a mesma origem do app.
6. Regra de limite de requisições da Cloudflare (a única do plano gratuito) cobrindo `/disclens/auth/*` e `/disclens/api/*`, por IP, folgada o bastante para não travar uma sincronização (sugestão: 60 requisições em 10 s).
7. Depois de publicar, ler no painel da Cloudflare: tempo de CPU (limite: 10 ms) do painel, oportunidades, coleção, `/api/search`, `/api/search/tracks` (linhas lidas), `/api/sync/step`, `/api/work/next` e `/api/work/done`; requisições ao Worker por dia (limite: 100 mil); linhas lidas (5 milhões) e escritas (100 mil) do D1 por dia.
8. No celular, publicado (precisa de HTTPS): login, código de aparelho PC → celular, leitura de código de barras pela câmera, instalação como app e compartilhamento do selo num iPhone real.
9. Conferir se uma resposta 5xx do Discogs chega ao navegador com CORS (hoje o cliente trata qualquer falha de rede como "limitado, tente em um minuto").
10. SEO na raiz do domínio (fora deste Worker): publicar `robots.txt` e `sitemap.xml` em `https://toolcraftweb.com/` com o conteúdo de `docs/seo-root-files.md`; conferir `https://toolcraftweb.com/disclens/og/disclens-og.png` e testar a prévia de link (WhatsApp/Telegram) e o Rich Results Test do Google para a página de entrada; cadastrar o sitemap no Google Search Console.

E-mail de contato do produto, quando for exibido em algum lugar: `contact@toolcraftweb.com`. Os commits usam o e-mail pessoal do dono (decisão dele).

## Painel v2 (redesenho pedido pelo dono em 2026-11-15) — implementado

Mockup aprovado pelo dono: https://claude.ai/artifact/JoTfZGgDL6zwuCCiSDjes1 (cópia em `docs/design/mockups/painel-v2/`). Plano: `docs/superpowers/plans/2026-11-15-painel-v2.md`. Diário: `.superpowers/sdd/2026-11-15-painel-v2/progress.md`.

Decisões:
- Paleta nova no site inteiro (ver "Visual" nas regras). Cor de gênero = posição no top 6 de gêneros do usuário (1º → s1 … 6º → s6; o resto é "Outros" em `bar`). Formatos: s7, s8, series3, bar, "Outros" em series4. `slotClass()` em `src/lib/genre-colors.ts` usa classes literais (o Tailwind não gera classes montadas em tempo de execução).
- Gênero principal de um disco = o primeiro do array `genres` (texto). As colunas por década e a cor dos estilos usam ele.
- Mapa = país de PRENSAGEM (`releases.country`); a tela diz que não é a origem do artista. Tabela Discogs → ISO em `src/lib/countries.ts` (`placeCountries`, `mapStep`, `countryName`). Regiões ("Europe", "UK & Europe"…), países extintos (USSR, Yugoslavia, Czechoslovakia…), nomes desconhecidos e países sem contorno no mapa 110m (Hong Kong, Singapura…) vão para a lista "Fora do mapa". DECIDIDO pelo dono: a Alemanha Oriental ("German Democratic Republic (GDR)") conta na Alemanha, com a nota "inclui N da Alemanha Oriental" na leitura e no nome acessível; URSS, Iugoslávia e Tchecoslováquia ficam fora do mapa porque não dá para saber o país atual da fábrica.
- Contornos: `npm run map:gen` (`scripts/gen-world-map.mjs`, world-atlas 2.0.2 / Natural Earth 110m, projeção Natural Earth 1) gera `static/geo/world-110m.json` e `src/lib/geo/map-ids.json`, ambos no git. O navegador busca o arquivo; o servidor só renderiza textos e listas (nada de SVG no Worker).
- Consultas: tudo continua num único `db.batch()` em `getDashboardFacets` (uma ida ao D1). Década × gênero substituiu a consulta de décadas; entraram estilos (janela `ROW_NUMBER`), meses (24, a partir de `today`), artistas, selos e todos os países (limite 250). São cinco varreduras a mais da coleção por visita ao painel (o CTE do top de gêneros, estilos, meses, artistas e selos): depois de publicar, acompanhar as linhas lidas do D1 por dia (item 7 da lista acima).
- No teste local (`npm run dev:real`) os países se preenchem sozinhos com o app aberto: o trabalhador do navegador busca até 50 discos por minuto. `npm run cron:real` só roda a limpeza no banco do login real (`.wrangler/real`); `npm run cron:dev` faz o mesmo no banco de teste (`.wrangler/state`).
- O service worker pré-carrega `static/geo/world-110m.json` (114 KB) junto com os outros arquivos estáticos; o mapa funciona offline.
- Mapa acessível: uma parada de Tab, setas percorrem os países na ordem de quantidade; 'Ver todos os países' dá acesso por toque aos países pequenos.
- Foco no mapa: o caminho focado/selecionado é destacado por um contorno sobreposto (não reordena o DOM); o retângulo do `:focus-visible` global fica desligado nos países.
- Mapa ao vivo (2026-11-16): o mapa aparece assim que a coleção tem disco; enquanto faltam discos por consultar, uma linha de progresso (sobreposta ao mapa, ponto pulsante em destaque + "carregando países · N de M", região `status` polida atualizada no máximo a cada 4 s; N e M em INSTÂNCIAS da coleção, a mesma unidade de `total`) sinaliza que ainda há consulta. O país novo pisca ~1 s no mapa. Com movimento reduzido não há pulso nem piscada (CSS `.dl-dot`/`.dl-flash` em `app.css`, só sob `no-preference`). `nextWork` devolve `copies` (instâncias da coleção) nas tarefas de enriquecimento; depois de `/api/work/done` aceitar o lote, o navegador publica os países em `src/lib/work-events.svelte.ts` (`countryEvent` em `work-core.ts`) e o Painel os soma às contagens carregadas com `mergeCountryEvents` (`src/lib/country-progress.ts`), sem leitura extra no servidor. "Pendente" = sem país e sem `enriched_at` (`countriesPending`); disco que o Discogs responde sem país conta como consultado. Com o mapa em andamento não há recarga de 5 min no Painel; quando o último é consultado, um único `invalidateAll()` deixa os outros gráficos exatos. Seed: usuários 44 (`worker-d`, sete discos sem país) e 45 (`worker-e`, movimento reduzido) cobrem isso em `worker.spec.ts`. Correções (2026-11-16): `pending_country` não conta disco em backoff ativo (o trabalhador o pula; senão a linha de progresso travava em "N-1 de N"); o servidor devolve `countriesAt` (hora do servidor da leitura) e o `/api/work/done` devolve `at` (hora do servidor depois da gravação): o Painel só soma os eventos com `at >= countriesAt` (`eventsSince`), então uma recarga cuja leitura antecedeu um lote não o perde, e a recarga final não entra em laço. Os eventos só são coletados com o Painel montado (`watchCountryEvents`). A recarga de 5 min só fica desligada enquanto chegou evento nos últimos 2 min (`liveMapActive`). Com a conta marcada para reconectar não há linha de progresso. A região `role="status"` do mapa fica sempre no DOM (vazia quando ociosa) e anuncia "países carregados" ao terminar; em telas estreitas a linha de progresso fica abaixo do mapa (não cobre país), de `sm` para cima fica sobre o canto inferior esquerdo com fundo `bg-bg/85`. "N sem país informado" desconta os que ainda estão sendo consultados.
- Pendência anterior que continua: teste automático para o redirecionamento externo do login (commit 73cd48e).

## Dica de instalação como app (PWA) — pedido do dono em 2026-11-15, implementado

Plano: `docs/superpowers/plans/2026-11-15-install-hint.md`. `installMode()` (`src/lib/install.ts`) escolhe entre `installed`, `prompt` (Android/Chromium com `beforeinstallprompt`: botão "Instalar o DiscLens"), `ios` (passos Compartilhar → Adicionar à Tela de Início), `android-manual` (menu ⋮ → Instalar app) e `desktop`. O evento do Chrome é capturado uma vez no layout raiz (`src/lib/install-prompt.svelte.ts`) e vale em qualquer tela; depois de usado (aceito ou recusado) é descartado. Aparece em Configurações (seção `#install`) e numa linha dispensável no topo do Garimpo (`localStorage` `dl_install_hint_dismissed`), nunca no computador nem quando já instalado. O app instalado abre no Painel (Estatísticas): `start_url` = `/disclens/dashboard` (pedido do dono em 2026-11-16); sem rede, o service worker leva qualquer tela ao Garimpo guardado. A instalação real só pode ser testada publicado (HTTPS) — incluir no item 8 da lista de publicação.

## Conformidade com os termos da API do Discogs e SEO — pedido do dono em 2026-11-15, implementado

Leitura dos termos: `docs/discogs-terms-review.md`. Plano: `docs/superpowers/plans/2026-11-15-conformidade-seo.md`. Diário: `.superpowers/sdd/2026-11-15-conformidade-seo/progress.md`.

Decisões:
- Nome público "DiscLens for Discogs" (formato aceito pela política de nomes). Nunca usar o logotipo do Discogs nem comparar o DiscLens com o Discogs ("o Discogs não faz X").
- Aviso de não afiliação em inglês (texto exigido) com tradução: rodapé da página de entrada e Configurações (`DiscogsNotice`).
- "Dados fornecidos pelo Discogs" (`DiscogsAttribution`) ao lado dos dados, com link sem `nofollow` para a página exata do discogs.com (`src/lib/discogs-links.ts`): Painel e Coleção → coleção do usuário; Wantlist e Oportunidades → wantlist; Garimpo → o disco (`/release/{id}`). Toda linha de disco tem "Ver no Discogs" como link irmão, nunca dentro de um botão (`SecondaryRow`). A imagem de compartilhamento do selo também leva a menção.
- Frescor de 6 h: ver a regra da tarefa agendada em "Decisões já tomadas". O histórico de preços (snapshots de 90 dias) continua guardado e serve só para comparar; o preço exibido vem sempre de `release_prices` fresco.
- SEO da página de entrada: `src/lib/components/Seo.svelte` monta título, descrição, canonical, hreflang (pt-BR, en, x-default), Open Graph, Twitter e JSON-LD (`WebApplication` + `FAQPage`, o mesmo texto do FAQ visível). URLs absolutas sempre com `SITE_ORIGIN` (`src/lib/seo.ts`). Canonical pt `https://toolcraftweb.com/disclens/`, en `https://toolcraftweb.com/disclens/en`. Imagem `static/og/disclens-og.png`, gerada por `npm run og:gen`. As páginas logadas (`(app)`) têm `noindex`.
- `robots.txt` e `sitemap.xml` ficam na raiz de `toolcraftweb.com`, fora deste Worker: conteúdo em `docs/seo-root-files.md` (item 9 da lista de publicação).
- Frescor em aba aberta: `src/lib/now.svelte.ts` é o relógio único do cliente (tique a cada 60 s e ao voltar à aba); toda decisão de frescor no cliente lê `clock.now`, e o mesmo tique refaz a checagem da sincronização automática.
- Idioma na primeira visita: `/disclens/` só redireciona para `/en` (por `Accept-Language`) em navegação real de navegador (`Sec-Fetch-Mode: navigate` + `Sec-Fetch-Dest: document`); robôs e prévias de link recebem a página pt canônica. Imagem de compartilhamento por idioma: `disclens-og.png` (pt) e `disclens-og-en.png` (en).

## Selo de gênero — pedido do dono em 2026-11-15, implementado

Design aprovado: `docs/superpowers/specs/2026-11-15-selo-genero-design.md`. Mockups: `docs/design/mockups/selo/` (Selo, Lugar, Animacao, Compartilhar). Plano: `docs/superpowers/plans/2026-11-15-selo-genero.md`. Diário: `.superpowers/sdd/2026-11-15-selo-genero/progress.md`.

Decisões:
- Selo = gênero do Discogs com mais discos na coleção (gêneros como o Discogs define: Latin é Latin). Mínimo de 10 discos com gênero (`BADGE_MIN`). Arte dos 15 gêneros em `src/lib/badge/genres.ts` (cores e desenhos travados em teste); gênero desconhecido usa cor neutra sem desenho.
- Colunas em `users` (migration 0010): `badge_genre`, `badge_count`, `badge_total`, `badge_styles`, `badge_at`, `badge_seen_genre`. Calculado em SQL no lote final da sincronização (`badgeUpdateStatement`, `src/lib/server/db/badge.ts`). Usuários que sincronizaram antes do selo: cálculo preguiçoso uma única vez em `getShell` (`ensureBadge`), só com `badge_at` nulo, `last_sync_at` preenchido e coleção não vazia; depois disso custo zero.
- Comemoração (`BadgeReveal.svelte`): no Painel, só no cliente, quando o gênero atual difere de `badge_seen_genre` (gravado no servidor por `POST /api/badge/seen`, depois `invalidate('app:shell')`). Voltar a um gênero já tido é comemorado de novo (decisão do dono). Movimento reduzido = só esmaecer.
- Lugares: barra lateral (abaixo do logo), topo do Painel em todas as larguras, linha em Configurações e tela `/badge` (com atribuição ao Discogs e `noindex`).
- Imagens para compartilhar (quadrada 1080×1080 e stories 1080×1920) geradas no aparelho com Canvas (`src/lib/badge/layout.ts`, `image.ts`, `BadgeShare.svelte`); nada vai ao servidor. `@usuário` só com a caixa marcada (sempre desmarcada ao abrir). Termos do Discogs: a imagem leva "Dados fornecidos pelo Discogs", o topo diz só "Minha coleção" e "DiscLens" é sempre o texto de marca maior (teste garante). Compartilhar usa Web Share com arquivo quando disponível; senão baixa. Testar o compartilhamento num iPhone real depois de publicar (item 8 da lista).
- Seed: usuários 1 e 3 já viram o selo (Rock); 4 (Latin) e 5 (Jazz) não viram — abrem a comemoração; 6 tem só 5 itens (sem selo); 31 e 32 têm selo ainda não calculado (`badge_at` nulo).
- Testes e2e intermitentes conhecidos (passam ao rodar sozinhos; investigar antes de publicar): `install.spec`, `library.spec` "390px collection (list)", `auth.spec` "a 401 from Discogs keeps the user signed in…" e `attribution.spec` "release rows link to the release on Discogs" (largura do link medida antes de o layout assentar).
- Publicação: `npm run deploy` (build + `wrangler deploy` com as rotas `toolcraftweb.com/disclens*` e `/DiscLens*` passadas por `--route`) e `npm run deploy:cron`. As rotas NÃO ficam no `wrangler.jsonc`: com rotas no arquivo, o `wrangler dev` se apresenta como o domínio de produção (`request.url` vira `https://toolcraftweb.com/...`), o que quebra o login local e as travas de `localhost` (mock, `DEV_USER_ID`). O `database_id` de produção fica no arquivo; `preview_database_id` (zeros) mantém os bancos locais.
- Callback do Discogs: o cadastro do app no Discogs (Callback URL) aponta para produção, `https://toolcraftweb.com/disclens/auth/callback`; o `oauth_callback` que o app manda é confirmado pelo Discogs (`oauth_callback_confirmed=true`).

## Chamadas ao Discogs pelo navegador — decidido pelo dono em 2026-11-15, implementado

Design aprovado: `docs/superpowers/specs/2026-11-15-discogs-pelo-navegador-design.md`. Plano: `docs/superpowers/plans/2026-11-15-discogs-pelo-navegador.md`. Diário: `.superpowers/sdd/2026-11-15-discogs-pelo-navegador/progress.md`.

Por quê: publicado, todo Worker sai para o Discogs pelo mesmo IP da Cloudflare (`CF-Connecting-IP 2a06:98c0:3600::103` em chamadas entre zonas), e o Discogs limita por IP (60/min autenticado, 25/min anônimo). A cota desse IP é dividida com outros sites hospedados na Cloudflare, então o login dava 429. O dono recusou proxy externo e pedido de cota maior.

Decisões:
- O servidor só assina URLs: OAuth 1.0a HMAC-SHA1 com os parâmetros na query, não no cabeçalho `Authorization`, porque assim não há `OPTIONS` prévio (que contaria na cota). O consumer secret e o token secret ficam no servidor. O token secret passa pelo navegador uma única vez, no login (aprovado pelo dono).
- Fatos medidos do Discogs no navegador: CORS `*`; respostas 429 e 401 vêm sem CORS, então o navegador só vê erro de rede; os cabeçalhos `X-Discogs-Ratelimit-*` não são expostos; o User-Agent do navegador é aceito; `oauth_callback` é respeitado; cada login gera um token novo.
- 401 ou 429: em erro de rede, `src/lib/discogs-fetch.ts` consulta a raiz pública `https://api.discogs.com/` (responde com CORS). Raiz ok e o mesmo caminho falhando de novo depois de 60 s conta como token revogado. Mesmo assim isso **não encerra a sessão**: a conta recebe `users.reconnect_needed_at` (migration 0014), o servidor responde 403 `reconnect_needed`, o trabalhador e a sincronização automática param e o app mostra "Reconecte sua conta do Discogs" com "Reconectar". Reconectar faz o login normal com a sessão ativa: mesmo `discogs_id`, o token é trocado na mesma conta e o aviso some. Regra atual (2026-11-16): uma suspeita só vira nova falha contada se a MESMA chamada (caminho mais a query sem `oauth_*`, então buscas diferentes não se misturam) falhar de novo pelo menos 60 s depois da última contada; Garimpo e sincronização leem 401 na 2ª falha, o trabalhador exige 3 (`strikes: 3`); qualquer sucesso apaga todas as suspeitas e uma suspeita não repetida em 5 min é esquecida. Na prática o trabalhador nunca marca a conta sozinho: um disco que falha é pulado por 10 min (`SKIP_FAILED_MS`), então um disco quebrado não gera falso "Reconecte"; a revogação real é descoberta pela sincronização ou pelo Garimpo. O trabalhador chama com `suspect: false`: suas falhas nunca registram nem avançam suspeitas (a chave é a mesma da página do disco no Garimpo). Em vez disso, 3 rodadas seguidas com falha confirmada pela sonda (≥ 60 s entre elas) levam a uma checagem de identidade (`/oauth/identity` assinado por `/api/discogs/sign`, regra de 2 falhas com 61 s de intervalo); se também falhar, o trabalhador envia um resultado 401 em `/api/work/done` e a conta é marcada para reconectar. Um disco quebrado sozinho nunca marca. A sincronização espera `waitForRoom(55)` antes de cada chamada ao Discogs; só o trabalhador é preso ao orçamento da aba (50), o Garimpo não é limitado.
- Login pelo navegador: rotas `/api/auth/{request,request-done,access,identity,complete,profile}` e `src/lib/login-flow.ts`. Toda rota `POST` nova exige `Origin` igual ao do app; `access` e `complete` exigem o cookie `dl_oauth` do login, e `complete` o consome.
- Contas: `users.token_hash` = SHA-256 de key e secret juntos (migration 0012, `src/lib/server/db/accounts.ts`). Um login novo sem sessão é uma conta nova. Para usar mais de um aparelho: "Conectar outro aparelho" em Configurações mostra um código de 6 dígitos (10 min, uso único, guardado como hash; 5 erros invalidam o código e mais de 10 erros por IP em 10 min bloqueiam); "Tenho um código" fica na entrada. Resgatar um código encerra a sessão anterior daquele aparelho. Sessões duram 365 dias e são renovadas quando faltam menos de 300.
- Dados por usuário (migration 0011): `releases`, `release_prices`, `price_snapshots` e `fetch_backoff` pertencem a uma conta; nada é compartilhado entre contas.
- Sincronização: `/api/sync/next` devolve as URLs assinadas da próxima página, o navegador busca e posta em `/api/sync/step`. A gravação pula linhas iguais (`ON CONFLICT … DO UPDATE … WHERE` algo mudou) e a remoção de itens apagados no Discogs usa `sync_state.seen_ids`, então sincronizar de novo uma coleção sem mudanças escreve poucas linhas.
- Garimpo: o navegador busca e o servidor só confere com a biblioteca (`/api/search/match`, `/api/release/[id]/match`). O preço do Garimpo só é gravado para discos que a pessoa tem ou deseja.
- Países e preços: trabalhador no navegador (`src/lib/work-core.ts`, `work-driver.svelte.ts`, `/api/work/next` e `/api/work/done`, `src/lib/server/work.ts`), no máximo 50 chamadas por minuto (decisão do dono em 2026-11-16: o Discogs permite 60 por pessoa e a folga de 10 fica para Garimpo, sincronização e sonda), uma aba só (trava `dl_work_lock`), só com a aba visível, online e sem sincronização. `work/next` devolve `{tasks, nextAt}`; sem nada devido, o navegador dorme até `nextAt` (entre 5 e 60 min). As varreduras da coleção inteira (nunca precificado, preço antigo) só rodam depois de uma sincronização ou troca de moeda (`users.work_scan_after`). Orçamento da aba (2026-11-16): todo `fetchDiscogs` (sincronização, Garimpo, sonda, trabalhador) entra num registro único de 60 s da aba (`discogsCallsInLastMinute`); o trabalhador só reserva chamada quando o total da aba está abaixo de 50 (`MAX_TAB_CALLS_PER_MINUTE`) E a parte dele abaixo de 50, então sobra para o Garimpo o que ele não usou. Ele também fica quieto 60 s depois de uma sincronização que terminou com erro nesta aba ou que terminou em outra aba (evento `storage` de `dl_sync_lock`); depois de uma sincronização concluída nesta aba ele começa na hora, porque as chamadas dela já estão no orçamento da aba e o mapa precisa começar a encher logo após o primeiro login e enquanto o Garimpo (`/dig`) é a tela aberta (`createQuietGate`). Duas abas ou dois aparelhos no mesmo IP não se coordenam; só a regra de 3 falhas e as pausas protegem contra falso positivo. Falhas confirmadas em 3 rodadas levam à checagem de identidade que pode marcar a conta (ver o item de 401); o trabalhador não grava suspeitas.
- Custo de leitura do trabalhador (migration 0015): `nextWork` não relê o que já percorreu. P1 (sem país) não tem `ORDER BY` (com o índice, a leitura para nos primeiros 5); P3 (coleção nunca precificada) retoma depois de `users.work_p3_after` (último id entregue; volta ao início uma vez ao chegar no fim, para reoferecer o que ficou sem resposta); P2 (wants vencidos) fica em pausa até `users.work_p2_after` quando nenhum want está vencido, e quando há atraso de P1 ainda leva 1 vaga por rodada, então os wants seguem frescos durante um backlog longo. Uma sincronização concluída e a troca de moeda zeram `work_scan_after`, `work_p2_after` e `work_p3_after`. Medido com 2.000 releases sem país e 100 wants: de ~6.200 linhas lidas por rodada para ~13 (wants frescos) ou ~310 (100 wants vencidos, cerca de 3 por want).
- A marca de reconectar (`reconnect_needed_at`) é inferida, então também se desfaz sozinha: uma resposta 200 do Discogs enviada ao Garimpo (`/api/search/match`, `/api/release/[id]/match`) prova que o token funciona e limpa a marca (mesma ida ao D1, em `getMatchEntries`). Na tela do Garimpo a linha de reconexão do topo não aparece (a página tem a própria).
- Limite de falhas de código de aparelho por endereço: IPv6 conta pelo prefixo /64 (`ipKey`). A limpeza de contas que nunca sincronizaram poupa quem tem `sync_state` movimentado nos últimos 2 dias. O trabalhador acorda quando uma sincronização termina em outra aba (evento `storage` da trava `dl_sync_lock`).
- Cron (`workers/cron`, a cada hora, sem segredos): apaga sessões vencidas, snapshots com mais de 90 dias, backoff antigo, códigos de aparelho vencidos, contas sem sessão e sem sincronização há 30 dias e contas que nunca sincronizaram, criadas há mais de 2 dias.
- Testes: a rota simulada `/disclens/__mock/discogs/...` (só em `localhost` com `DISCOGS_MOCK=1`) serve as fixtures, e o navegador fala com ela como falaria com o Discogs. Em modo simulado o trabalhador só roda com o cookie `dl_work=1` (`worker.spec.ts`; usuários de seed 41 a 43). O cliente Discogs antigo do servidor virou apoio de teste (`tests/unit/support/discogs-client.ts`).
- Contas do desenho antigo (antes de `token_hash`, quando `users.id` era o id do Discogs): a migration 0016 preenche `discogs_id = id`, para "Reconectar" trocar o token na mesma conta em vez de abrir outra.
- Aceito: com a mesma conta aberta em dois aparelhos, os dois trabalhadores rodam. Isso gasta a cota da pessoa em dobro, mas nada quebra.
