# Busca por música no Garimpo — design

Status: rascunho para aprovação do dono (2026-11-16).

## Intenção

O pai do dono, usando o DiscLens, pediu para achar discos (LP, CD, compacto, fita…) **pelo nome de uma música**. O dono quer as duas respostas numa busca só:

1. **Quais discos existem com essa música** (todos, não só o primeiro).
2. **Se algum deles já está na coleção ou na wantlist** — com um marcador visível sobre a capa e o texto "já tenho" / "na wantlist".

O dono preferiu um **campo próprio para música** (separado do campo "Artista, título ou código de barras"): fica mais direto e o resultado não se mistura com discos cujo *título* tem as mesmas palavras.

## Decisões do dono

- Campo novo de música na tela do Garimpo, abaixo do campo atual.
- Abordagem **B** (escolhida em 2026-11-16): além da busca no Discogs, o app guarda os nomes das faixas dos discos da coleção e da wantlist, e o resultado abre com uma seção **"Na sua coleção"** respondida pelo nosso banco. Abaixo, a lista completa do Discogs.
- Marcador: ícone pequeno sobre a capa (✓ coleção, ♥ wantlist) **e** a etiqueta de texto que o Garimpo já usa.

## O que a API do Discogs oferece (medido em 2026-11-16, chaves do app)

`GET /database/search` (a mesma chamada do Garimpo hoje) aceita `track=<nome da faixa>`:

- Procura no nome das faixas de cada disco (achou "Chega de Saudade" no *Live Acoustic at Fnac* do Angra, que não tem a música no título).
- Ignora acentos e maiúsculas ("aguas de marco" = "Águas de Março": 2.121 resultados nos dois).
- A busca é **por palavra, não pela frase**: "drain you" também traz "Brain Drain" e "Driven Men".
- A ordem padrão é por relevância de texto, ruim para música: compactos obscuros e regravações primeiro, *Nevermind* fora da primeira página. Com **`sort=have&sort_order=desc`** (mais colecionados primeiro), *Nevermind* e *Elis & Tom* vêm em 1º. Esse `sort` funciona, mas **não está na documentação** da API. Se o Discogs deixar de respeitá-lo, a busca continua funcionando, só com uma ordem pior.
- `type=release` traz prensagens (2.121 para "aguas de marco"); `type=master` traz discos agrupados, mas só os que têm master (262), e deixa de fora muitos compactos e lançamentos pequenos. **Usar `type=release`** e agrupar no app (abaixo).
- O resultado não traz a lista de faixas, então não dá para mostrar *qual* faixa bateu sem uma chamada extra por disco (fora do escopo).
- `per_page` vai até 100; uma página custa 1 chamada da cota da pessoa (60/min).
- O corpo de `/releases/{id}` (que o trabalhador do navegador já busca para país e preço) traz `tracklist` com `position`, `type_` (`track`, `heading`, `index`), `title` e, em índices, `sub_tracks`.

## Objetivos

- Campo "Música" no Garimpo; buscar dispara as duas partes em paralelo:
  - **Na sua coleção**: discos da coleção ou da wantlist com uma faixa cujo nome contém o termo (sem acento, sem maiúsculas, **como frase**). Resposta do nosso banco, sem chamada ao Discogs.
  - **No Discogs**: `track=<termo>`, `type=release`, `sort=have`, `sort_order=desc`, `per_page=50`; "Carregar mais" busca a página seguinte. Cada linha recebe o status de sempre (`have`, `have-other`, `want`, `want-other`, `none`).
- Prensagens repetidas do mesmo disco (mesmo `master_id`) aparecem uma vez: fica a primeira que chegou, que é a mais colecionada. Isso também vale entre páginas. Lançamentos sem master nunca são agrupados.
- Guardar as faixas de cada disco da coleção e da wantlist, aproveitando as respostas de `/releases/{id}` que o trabalhador já busca. Os discos já consultados antes desta mudança são lidos de novo **uma vez**.
- Enquanto faltam discos para ler, a seção "Na sua coleção" mostra **"lendo as faixas da sua coleção · N de M"**: o resultado pode estar incompleto.

## Não-objetivos

- Mostrar qual faixa bateu (posição "A3") ou a lista de faixas.
- Busca por música sem conexão (offline): o campo de música mostra uma mensagem de que precisa de conexão, como acontece hoje com o código de barras.
- Filtros extras (artista, formato, ano). Ficam para depois, se o pai sentir falta.
- Busca por música nas telas Coleção e Wantlist.
- Juntar as buscas por texto e por música num campo só.

## Anti-objetivos (falharia mesmo funcionando)

- O servidor chamar o Discogs (regra do projeto: nenhum `fetch(` no servidor).
- Gastar cota do Discogs a mais por busca: uma busca de música custa **1 chamada** (a página do Discogs). A seção local custa zero.
- Tirar países ou preços do caminho: a releitura das faixas não pode atrasar o mapa ao vivo nem deixar os preços da wantlist passarem de 6 h.
- Estourar o plano gratuito: nada que leia a coleção inteira repetidamente sem a pessoa pedir.
- Status só por cor ou só por ícone.

## Restrições

- Plano gratuito da Cloudflare: 10 ms de CPU por execução; 50 consultas D1 por execução; por dia 5 milhões de linhas lidas e 100 mil escritas; banco D1 com no máximo 500 MB.
- Termos do Discogs: frescor de 6 h para o que é exibido; atribuição "Dados fornecidos pelo Discogs" ao lado dos dados; nunca guardar além do necessário.
- Regras de `AGENTS.md`: textos em `messages/pt.json` e `en.json`; alvos de toque ≥ 44 px (campos de busca 52 px); sem rolagem horizontal em 390 px; `src/lib/server/{db,discogs,jobs}` com imports relativos; testes nunca chamam o Discogs real (`DISCOGS_MOCK=1`).

## Abordagens consideradas

- **A) Só a busca do Discogs** com marcadores. Pequena, mas o disco da pessoa pode estar na 150ª posição: ela não descobre que tem a música.
- **B) A + faixas guardadas e seção "Na sua coleção"** — *escolhida pelo dono*. Responde "já tenho essa música?" na hora e de graça na cota; custa uma coluna nova, uma releitura única da coleção e uma consulta local por busca.
- **Mesmo campo, buscando título e música ao mesmo tempo**: descartada. Duas chamadas por busca (cota em dobro) e resultados misturados.
- **`type=master`**: descartada pela medição acima (perde a maioria dos compactos).

## Como funciona

### Dados (migração 0017)

- `releases.tracks_text TEXT` — nomes das faixas já normalizados (`normalizeText`: sem acento, minúsculas, espaços simples), um por linha (`\n`). Entram `type_ = 'track'` e os `sub_tracks` de um `index`; `heading` fica de fora. Limite de 8.000 caracteres (caixas enormes são cortadas no fim). Disco sem faixas = texto vazio `''`.
- `releases.tracks_at TEXT` — quando as faixas foram lidas. `NULL` = ainda não lidas.
- Índice parcial `idx_releases_tracks_todo ON releases(user_id) WHERE tracks_at IS NULL AND enriched_at IS NOT NULL`: fica vazio numa conta nova (discos ainda sem enriquecer) e de novo quando a releitura termina, então a fila de releitura nunca percorre a coleção inteira.
- Tamanho: ~400 bytes por disco (12 faixas). 2.000 discos ≈ 0,8 MB por pessoa.
- A sincronização não mexe nessas colunas. Um disco novo entra com `tracks_at` nulo e é lido pela primeira consulta do trabalhador.

### Gravação (trabalhador, `applyWork`)

- Quem extrai as faixas é o **navegador**: uma função pura compartilhada (por exemplo `src/lib/tracks.ts`, imports relativos) monta `tracks_text` a partir de `tracklist`, e `slimBody` (`src/lib/work-core.ts`) passa a mandar só esse texto (`tracks`), nunca a `tracklist` crua. Assim cinco resultados por lote continuam pequenos (até 5 × 8.000 caracteres; conferir o limite de corpo de `/api/work/done`). O servidor não confia no texto: aceita só `string`, aplica `normalizeText` linha a linha de novo e corta em 8.000. Na pior hipótese, um cliente adulterado grava texto ruim nas próprias linhas, e só a própria busca dele sai prejudicada.
- Uma resposta 200 sem `tracks` (aba antiga) grava país e preço como hoje e deixa `tracks_at` nulo.
- Toda resposta 200 válida de `/releases/{id}` (enriquecimento **ou** preço) com `tracks` grava `tracks_text` e `tracks_at`. Para não gastar escrita a cada preço renovado (wants a cada 5 h), a gravação só acontece quando o texto mudou ou `tracks_at` é nulo (`WHERE tracks_at IS NULL OR tracks_text IS NOT ?`). No enriquecimento, as faixas entram no mesmo `UPDATE` do país.
- Respostas 404/410 marcam `tracks_at` com texto vazio (como já acontece com `enriched_at`), para o disco não voltar à fila.
- Frescor: as faixas **nunca são exibidas**, só servem para decidir quais discos aparecem em "Na sua coleção". O que a seção mostra (título, artista, capa, ano) são os dados do disco que já ficam guardados e são renovados a cada sincronização. Mesmo assim, as faixas se renovam sozinhas a cada resposta nova de `/releases/{id}`: a cada 5 h para os discos da wantlist e a cada 7 dias para os da coleção (P4). Não há fila extra de renovação.

### Releitura dos discos antigos (`nextWork`)

- Nova prioridade **PT** depois de P2 (preços da wantlist) e antes de P3: discos da pessoa (coleção ou wantlist) com `tracks_at IS NULL`, `enriched_at` preenchido, sem backoff ativo, **sem `ORDER BY`** (com o índice parcial, a leitura para nos primeiros 5, como em P1). Não depende de `work_scan_after` (como P1, esvazia sozinha).
- O navegador novo sempre manda `tracks` (texto vazio quando o disco não tem faixas) e pede trabalho com `POST /api/work/next?tracks=1`. Só quem manda essa marca recebe tarefas PT: uma aba antiga, aberta durante a publicação, continua buscando países e preços, mas nunca recebe PT, então os mesmos discos não voltam em laço.
- A tarefa PT é do tipo `price`: busca `/releases/{id}` na moeda da pessoa e grava preço e faixas. Não gera evento de país (o mapa não muda).
- Ordem final: P1 (países) → 1 vaga de P2 quando há atraso → P2 → PT → P3 → P4. O ritmo continua o mesmo (no máximo 50 chamadas por minuto, a aba precisa estar aberta e visível): 1.000 discos levam uns 20 minutos.
- Custo: ~2 escritas por disco, uma única vez (faixas + preço).

### Busca local ("Na sua coleção")

- `GET /api/search/tracks?q=<termo>` (2–100 caracteres, mesmo limite do campo atual). Uma ida ao D1 (`db.batch`):
  1. Discos da pessoa (coleção ou wantlist) com `tracks_text LIKE '%' || termo_normalizado || '%'` (com `%`, `_` e `\` escapados), no formato e com o status das linhas do Garimpo (`have` vence `want`), ordenados por artista e título, no máximo 50.
  2. Contagem de discos da pessoa com `tracks_at IS NULL` e o total de discos da pessoa, para a linha "lendo as faixas · N de M" (N = lidos, M = total).
- Lê uma vez os discos da pessoa (2.000 discos = ~2.000 linhas por busca). Com o *debounce* de 350 ms, fica bem dentro de 5 milhões por dia.
- Exige sessão (`apiUser`), só `GET`, nenhuma chamada ao Discogs.

### Busca no Discogs ("No Discogs")

- `searchTracks(term, page)` em `src/lib/garimpo-client.ts`: assina `/database/search` com `{ track, type: 'release', sort: 'have', sort_order: 'desc', per_page: 50, page }`, busca no navegador e manda o corpo para `POST /api/search/match` (o mesmo de hoje), que devolve as linhas com status. O servidor passa a aceitar até 50 resultados no corpo.
- O agrupamento por `master_id` (primeira prensagem vence) é feito no cliente, sobre tudo o que já foi carregado. O total "N discos no Discogs" vem de `pagination.items`; "Carregar mais" aparece enquanto `page < pagination.pages`, e para em 20 páginas (1.000 prensagens).
- `allowedRequest` (`src/lib/server/discogs/sign.ts`): `/database/search` passa a aceitar `track` (mesma validação de `q`: 2–100 caracteres), `sort=have`, `sort_order=desc`, `page` (1–20) e `per_page=50`. Essas quatro chaves só valem junto com `track`; `q`, `barcode` e `track` não podem vir juntos; a busca atual continua igual (`per_page=20`, sem `sort` e sem `page`).
- Erros (limite, Discogs fora, 401 → reconectar) seguem o mesmo caminho e as mesmas mensagens da busca de hoje.

### Tela

```
Garimpo
[🔍 Artista, título ou código de barras ] [▮▮]
[♪  Nome da música                      ]

NA SUA COLEÇÃO · "águas de março"
 [capa✓] Elis & Tom                       já tenho      ↗
         Elis Regina & Tom Jobim · 1974 · LP
 [capa♥] Jobim                            na wantlist   ↗
 lendo as faixas da sua coleção · 412 de 1.050

NO DISCOGS · 2.121 prensagens
 [capa ] Elis & Tom · 1974 · LP                         ↗
 [capa ] Elis · 1972 · LP                               ↗
 ...
 [ Carregar mais ]
 Dados fornecidos pelo Discogs
```

- O campo de música é um segundo campo de 52 px, ícone `Music` (lucide) e rótulo acessível "Buscar pelo nome da música". O botão da câmera continua só na linha do primeiro campo; o segundo campo ocupa a largura toda.
- Os dois campos são independentes: digitar em um limpa o outro e cancela a busca anterior (a busca mais recente vence, como hoje). Mesmo *debounce* (350 ms) e mínimo de 2 caracteres.
- No modo música **não há "resultado principal" aberto automaticamente**: a tela mostra só as duas listas. Tocar numa linha abre o detalhe do disco (preço, à venda, outras edições) no topo, como no Garimpo de hoje. Um link "voltar aos resultados da música" leva de volta às listas sem refazer a busca.
- "Na sua coleção" vazia: "Nenhum disco seu tem essa música." (com a linha de progresso, se ainda houver faixas por ler). Em pessoa sem coleção nem wantlist, a seção não aparece.
- "No Discogs" vazia: o estado vazio que já existe ("Nenhum disco encontrado").
- Marcador na capa: um selo de 20 px no canto inferior direito da capa de 52 px. ✓ sobre `ink` para `have` e `have-other`, ♥ sobre `accent` para `want` e `want-other`, com contorno `bg` de 2 px para separar da capa. Fica `aria-hidden`, porque a etiqueta de texto da linha (`StatusBanner compact`) já diz o mesmo. Só nas listas da busca por música.
- Atribuição "Dados fornecidos pelo Discogs" abaixo da lista do Discogs (link para a busca do Discogs com o mesmo termo) e "Ver no Discogs" em cada linha, como hoje.
- Texto de ajuda inicial: "Busque um disco, uma música ou leia o código de barras para saber se você já tem."
- Sem conexão: o campo de música mostra "A busca por música precisa de conexão." A seção local também fica de fora offline (as faixas não vão para a cópia do aparelho).

### Testes

- Unidade: extração e normalização das faixas (`track`, `index` com `sub_tracks`, `heading` fora, limite de tamanho); `allowedRequest` com as combinações novas (e a busca antiga intacta); `applyWork` grava faixas em enriquecimento e em preço e não escreve de novo quando nada mudou; PT entra depois de P2 e antes de P3 e não passa à frente de P1; busca local (frase, acento, `%`/`_` literais, status, contagem N de M); agrupamento por master entre páginas.
- Fixtures: `releases.json` ganha `tracklist`; o mock de `/database/search` passa a responder a `track` e `page`; o seed (`seed/dev.sql`) ganha `tracks_text`/`tracks_at` para um usuário com faixas lidas e outro com leitura pela metade.
- E2E (390 px e desktop): buscar música mostra as duas seções com marcadores e etiquetas; "Carregar mais"; abrir um disco e voltar; sem rolagem horizontal; offline mostra a mensagem.

## Decisões minhas (para o dono conferir)

- `type=release` + agrupamento por master no app, em vez de `type=master` (medição acima).
- 50 por página no modo música (uma chamada traz mais discos depois do agrupamento); a busca de hoje continua com 20.
- A releitura dos discos antigos usa tarefas de preço (aproveita a mesma chamada) e entra depois dos preços da wantlist.
- Guardar só o texto normalizado das faixas (o necessário para buscar), sem posição nem título original.
- Marcador na capa só nas listas da busca por música.
- No modo música, nenhum disco abre sozinho.
- As faixas são extraídas no navegador e conferidas no servidor; não têm renovação própria (não são exibidas e se renovam junto com os preços).

## O que fica para quem implementa

- Nomes de funções, rotas e mensagens; detalhes do mock; como o detalhe aberto convive com as listas no componente da página.
- Medir no painel da Cloudflare, depois de publicar, as linhas lidas por `/api/search/tracks`.
