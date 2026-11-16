# Discogs pelo navegador — design

Status: para aprovação do dono (2026-11-15). Caminho escolhido pelo dono: "o navegador de cada pessoa fala com o Discogs".

## Por que

Publicado em `toolcraftweb.com/disclens`, o login falha com 429 do Discogs. Medido em 2026-11-15:

| Origem | Autenticação | Resposta |
|---|---|---|
| Worker (borda Cloudflare, GRU) | nenhuma | 429, limite 25, usados 80 |
| Worker (borda Cloudflare, GRU) | token OAuth do usuário | 429, limite 60, usados 79 |
| PC do dono | mesmo token | 200, limite 60, usados 0 |

Causa: a API do Discogs está atrás da Cloudflare, e toda chamada de um Worker para outra zona Cloudflare chega com o mesmo IP de origem (`2a06:98c0:3600::103`, documentado pela Cloudflare "for security reasons"). O Discogs limita por IP de origem, inclusive com token de usuário. Para o Discogs, todos os Workers do mundo são um único cliente, e a cota vive esgotada. Não há ajuste dentro do Worker: IP direto e sockets TCP para IPs da Cloudflare são bloqueados, e IP de saída dedicado é pago.

A API do Discogs aceita CORS de qualquer origem, inclusive o cabeçalho `Authorization` (verificado). Então o navegador de cada pessoa pode chamar o Discogs com o IP dela, como no teste local.

## Objetivos

- O app publicado funciona: login, sincronização, Garimpo, países do mapa e preços.
- Toda chamada ao Discogs sai do navegador da pessoa. O Worker nunca chama `api.discogs.com`.
- Os segredos continuam só no servidor: consumer secret do app e token secret do usuário.
- Ninguém consegue entrar na conta de outra pessoa nem alterar o que outra pessoa vê.
- Continua 100% em planos gratuitos, sem servidor extra para manter, e escala com o número de usuários (a cota de cada pessoa é do IP dela).
- As regras dos termos do Discogs continuam valendo: frescor de 6 h, atribuição, nada de dados com mais de 6 h na tela.

## Não objetivos

- Repassador externo (Vercel, VPS): descartado pelo dono por não ser uma solução limpa.
- Pedir cota maior ao Discogs: pode ser pedido depois, mas o app não depende disso.
- Atualizar preços e países com o app fechado: sem chamadas do servidor, isso não existe mais (ver "Trabalho em segundo plano").

## Anti-objetivos (seria falha mesmo funcionando)

- O consumer secret chegar ao navegador, ou o token secret do usuário ficar guardado nele. O token secret passa pelo navegador uma única vez, no login, porque só o navegador consegue falar com o Discogs (ver "Decidido pelo dono").
- O servidor confiar no navegador para dizer quem é a pessoa.
- Uma pessoa conseguir mudar títulos, países, preços ou o selo que outra pessoa vê.
- O Worker passar a consumir mais CPU por requisição a ponto de passar de 10 ms.

## Abordagens consideradas

1. **Navegador fala com o Discogs; o servidor só assina** (escolhida pelo dono). Gratuita e escalável. Custo: reescrita do login, da sincronização, do Garimpo e da tarefa agendada no lado do cliente; o trabalho de fundo só roda com o app aberto.
2. **Repassador fora da Cloudflare** (Vercel/VPS). Pouca mudança de código, mas depende de IPs também compartilhados (Vercel) ou de um servidor para manter (VPS), e todos os usuários dividem uma cota. Descartada pelo dono.
3. **Pedir ao Discogs para limitar Workers pelo cabeçalho `CF-Worker`**. Fora do nosso controle e só adia o problema. Descartada como solução; fica como pedido opcional junto com a consulta sobre os termos.

## Desenho

### 1. Assinatura no servidor, chamada no navegador

- Trocar a assinatura OAuth de `PLAINTEXT` (que manda os segredos dentro do cabeçalho) por **`HMAC-SHA1`** (só a assinatura viaja). Implementar com `crypto.subtle` (HMAC SHA-1), com string base OAuth 1.0a completa: método, URL sem query, parâmetros da query e do OAuth ordenados e codificados (RFC 5849).
- **Os parâmetros OAuth vão na URL** (query string, RFC 5849 §3.5.3), **não no cabeçalho `Authorization`**. Medido em 2026-11-15: o Discogs aceita (`/oauth/identity` respondeu 200 com HMAC-SHA1 na query). Assim a chamada é um GET "simples" de CORS, sem consulta prévia. O `OPTIONS` que o navegador faria antes de cada chamada com `Authorization` **conta na cota** (medido: 3 OPTIONS somaram 3 ao contador) e dobraria o custo. O navegador não manda nenhum cabeçalho próprio.
- Nova rota `POST /disclens/api/discogs/sign` (mesma origem, usuário logado):
  - entrada: `{ path, query }`;
  - saída: `{ url }`, a URL completa já assinada para um único `GET`. As rotas que devolvem trabalho (`sync/next`, `work/next`) assinam em lote, sem uma ida ao servidor por chamada.
- O servidor só assina caminhos de uma **lista fechada**, sempre `GET`:
  - `/oauth/identity`
  - `/users/{eu}`, `/users/{eu}/collection/folders`, `/users/{eu}/collection/folders/0/releases`, `/users/{eu}/wants`, `/users/{eu}/collection/value`, onde `{eu}` é o username guardado na conta da sessão;
  - `/releases/{id}`, `/masters/{id}/versions`, `/database/search`.

  Os parâmetros de query também são validados por caminho (página, `per_page` ≤ 100, `curr_abbr` = moeda do usuário, campos de busca permitidos).
- **Sem contador de assinaturas no D1**, porque custaria uma escrita por assinatura. Uma assinatura só serve para ler com o token da própria pessoa, nos caminhos da lista; abuso só gasta a cota dela. O volume de requisições ao Worker fica protegido pela regra de limite da Cloudflare (a única do plano gratuito), ampliada para cobrir `/disclens/auth/*` e `/disclens/api/*` por IP.
- O navegador **não consegue ler** os cabeçalhos `X-Discogs-Ratelimit-*`, porque o Discogs não os expõe por CORS. Também **não recebe o 429 como 429**: a resposta 429 do Discogs vem sem `Access-Control-Allow-Origin`, então o `fetch` falha como erro de rede (medido). Regra do cliente: estando online, qualquer falha de rede numa chamada ao Discogs pausa as chamadas por 60 s. Serve tanto para 429 quanto para falha real. O ritmo é controlado pelo próprio cliente (seção 6), não pelos cabeçalhos.
- O navegador usa o próprio User-Agent, que não dá para trocar. Medido: o Discogs aceitou chamadas sem o User-Agent do app. O app fica identificado pelo `oauth_consumer_key` presente em toda chamada.

### 2. Login sem o servidor consultar o Discogs

Passos:

1. "Conectar com Discogs" abre `/disclens/auth/login`, uma página cliente.
2. A página pede ao servidor `POST /api/auth/request`. O servidor devolve a URL e o cabeçalho assinados (só com a consumer key e o callback) para `GET https://api.discogs.com/oauth/request_token`.
3. O navegador chama o Discogs e recebe `oauth_token` e `oauth_token_secret` da requisição temporária. Manda os dois a `POST /api/auth/request-done`. O servidor sela o par no cookie `dl_oauth` (como hoje) e responde com a URL de autorização. O navegador vai até ela.
4. O Discogs volta para `/disclens/auth/callback?oauth_token&oauth_verifier`, agora uma página cliente. Ela chama `POST /api/auth/access`. O servidor confere que `oauth_token` é o do cookie e devolve o cabeçalho assinado para `GET /oauth/access_token`; o segredo temporário está no cookie, então o servidor consegue assinar.
5. O navegador recebe o token de acesso (`key`, `secret`) e manda a `POST /api/auth/complete`. O servidor guarda o par criptografado e cria a sessão.
6. Com a sessão aberta, o navegador busca `/oauth/identity` e `/users/{nome}` (ambos assinados) e manda o resultado a `POST /api/auth/profile`. O servidor grava username e moeda **como rótulos daquela conta**.

**Proteções obrigatórias do login e de todas as rotas `POST` novas:**

- Todas as rotas novas (`auth/*`, `discogs/sign`, `sync/next`, `sync/step`, `work/*`, `search/match`, `release/*/match`) exigem `Origin` igual ao do app (`src/lib/server/origin.ts`). A proteção nativa do SvelteKit não cobre corpo JSON. Sem essa checagem, uma página de terceiros poderia fazer o navegador da vítima postar o token do atacante e ligá-lo à conta da vítima.
- `auth/access` e `auth/complete` exigem o cookie `dl_oauth` daquele login, e `complete` o consome (uso único). O `oauth_token` recebido tem que ser o do cookie.

O token de acesso passa pelo navegador uma vez, no passo 5. Isso é inevitável sem chamada do servidor e é o mesmo nível de confiança da própria sessão. Ele nunca é guardado no navegador.

**Identidade da conta = o token, não o username.** O servidor não pode conferir com o Discogs quem é a pessoa, então:

- `users` ganha `token_hash` = SHA-256 de **`key` e `secret` juntos** (único). A `key` sozinha não serve: ela viaja aberta em toda URL assinada e pode vazar em histórico ou logs. O `secret` nunca sai do servidor depois do login. Quando uma conta é encontrada pelo hash, o par guardado nunca é sobrescrito.
- `users.id` deixa de ser o id do Discogs e passa a ser interno. `discogs_id` e `username` viram colunas informativas, sem unicidade e sem papel na autorização.
- Quem forjar respostas só cria uma conta nova para si mesmo; não chega à conta de ninguém. Os caminhos `{eu}` são assinados com o token da própria pessoa, então o Discogs nega dados privados de outra pessoa.
- **O Discogs entrega um token novo a cada login** (medido em 2026-11-15: duas entradas seguidas do dono, impressões `c3c643…` e `9c4b2d…`). Então um login novo, sem outra prova, é sempre uma conta nova. Para a mesma pessoa usar mais de um aparelho e não perder dados:
  - **Código para ligar aparelhos** (decisão do dono): em Configurações, "Conectar outro aparelho" mostra um código de 6 dígitos, válido por 10 minutos e de uso único, guardado no D1 só como hash e ligado à conta. Na tela de entrada, "Tenho um código" abre um campo. O código certo cria uma sessão na mesma conta, sem passar pelo Discogs. Proteções: no máximo 5 tentativas erradas por código (depois ele é invalidado), checagem de `Origin` e limite de requisições da regra da Cloudflare.
  - **Sessão de 1 ano**, renovada a cada uso (hoje a sessão é mais curta), para quase ninguém precisar entrar de novo.
  - **Troca de token com sessão ativa:** se a pessoa fizer o login do Discogs num aparelho que já tem sessão válida e o `discogs_id` informado for o mesmo da conta, o token novo substitui o guardado na mesma conta. Se for outro `discogs_id` (aparelho compartilhado), a sessão antiga é encerrada e nasce outra conta.
  - **"Sair" em todos os aparelhos e entrar de novo** cria uma conta nova. A confirmação do "Sair" avisa: "Seu histórico fica nesta conta; para entrar em outro aparelho, use 'Conectar outro aparelho' antes de sair." A coleção volta na sincronização automática; perdem-se o histórico de preços (Oportunidades) e o "já vi" do selo. Contas sem nenhuma sessão há 30 dias são apagadas pela limpeza.

**Proteções obrigatórias do login e de todas as rotas `POST` novas:**

- Todas as rotas novas (`auth/*`, `discogs/sign`, `sync/next`, `sync/step`, `work/*`, `search/match`, `release/*/match`) exigem `Origin` igual ao do app (`src/lib/server/origin.ts`). A proteção nativa do SvelteKit não cobre corpo JSON. Sem essa checagem, uma página de terceiros poderia fazer o navegador da vítima postar o token do atacante e ligá-lo à conta da vítima.
- `auth/access` e `auth/complete` exigem o cookie `dl_oauth` daquele login, e `complete` o consome (uso único). O `oauth_token` recebido tem que ser o do cookie.

O token de acesso passa pelo navegador uma vez, no passo 5. Isso é inevitável sem chamada do servidor e é o mesmo nível de confiança da própria sessão. Ele nunca é guardado no navegador.

**Identidade da conta = o token, não o username.** O servidor não pode conferir com o Discogs quem é a pessoa, então:

- `users` ganha `token_hash` = SHA-256 de **`key` e `secret` juntos** (único). A `key` sozinha não serve: ela viaja aberta em toda URL assinada e pode vazar em histórico ou logs. O `secret` nunca sai do servidor depois do login. Quando uma conta é encontrada pelo hash, o par guardado nunca é sobrescrito.
- `users.id` deixa de ser o id do Discogs e passa a ser interno. `discogs_id` e `username` viram colunas informativas, sem unicidade e sem papel na autorização.
- Quem forjar respostas só cria uma conta nova para si mesmo; não chega à conta de ninguém. Os caminhos `{eu}` são assinados com o token da própria pessoa, então o Discogs nega dados privados de outra pessoa.
- **Nova entrada da mesma pessoa:**
  - Se o Discogs devolver o mesmo token, cai na mesma conta.
  - Se devolver outro, a pessoa ainda tiver uma sessão válida no aparelho **e** o `discogs_id` informado for o mesmo da conta, o token novo é ligado à conta atual (troca do token). Se o `discogs_id` for outro (aparelho compartilhado), a sessão antiga é encerrada e entra-se na outra conta (ou nasce uma).
  - Sem sessão e com token novo, nasce uma conta nova. A antiga fica órfã e é apagada pela limpeza depois de 30 dias sem sessão.
  - Perdas nesse último caso: o "já vi" do selo (a comemoração aparece de novo) e o histórico de preços para Oportunidades. A coleção volta na sincronização automática.
  - A fase de implementação mede qual comportamento o Discogs tem, com duas entradas do dono.

### 3. Dados escritos a partir do navegador ficam por usuário

Tudo o que chega do navegador pode ser forjado. Hoje há tabelas compartilhadas entre usuários (`releases`, `release_prices`, `price_snapshots`, `fetch_backoff`). Com dados vindos do navegador, um usuário poderia mudar títulos, países ou preços que outros veem.

Decisão proposta: **todas essas tabelas passam a ter `user_id` na chave**.

- `releases` (user_id, id)
- `release_prices` (user_id, release_id)
- `price_snapshots` (user_id, release_id, day)
- `fetch_backoff` (user_id, release_id)

A moeda deixa de fazer parte da chave de preço: é sempre a do usuário. Uma troca de moeda apaga os preços dele. Todas as consultas ganham `r.user_id = c.user_id` (painel, coleção, wantlist, oportunidades, Garimpo, biblioteca offline, selo).

Custo: mais linhas quando várias pessoas têm o mesmo disco (irrelevante na escala atual) e uma migração grande. Como não há dados publicados, a migração recria as tabelas, sem conversão de dados de produção. Localmente, `db:seed:local` refaz o seed. O banco do teste real do dono (`.wrangler/real`) é recriado e ele entra de novo.

O servidor continua validando cada resposta antes de gravar, com os validadores atuais (`listing()`, `basicOf`, normalizadores). O que é inválido falha o passo, como hoje.

### 4. Sincronização

O motor atual (`runSyncStep`, `sync_state`, travas, fases folders → collection → wants → value → done) continua no servidor, mas cada passo vira dois tempos:

1. `POST /api/sync/next`: o servidor diz qual chamada fazer (fase, página) e devolve URL e cabeçalho assinados.
2. O navegador chama o Discogs e manda o corpo da resposta a `POST /api/sync/step` com `{ phase, page, status, body }`. O servidor valida que é a fase e a página esperadas, grava e avança.

A fase `folders` também atualiza a moeda a partir de `/users/{eu}`, uma chamada a mais. `sync-core.ts` e `sync-driver.svelte.ts` mantêm a trava entre abas, a sincronização automática por frescor de 6 h e a linha de status. Erros do Discogs (401, 429, 5xx) chegam com o `status` e seguem os códigos atuais (`unauthorized`, `rate_limited`, `discogs_unavailable`).

### 5. Garimpo

- **Busca:** o navegador busca `/database/search` assinado e manda os resultados a `POST /api/search/match`. O servidor normaliza, cruza com a coleção e a wantlist e responde com o status de cada disco. Nada é gravado.
- **Detalhe:** o navegador busca `/releases/{id}` (com `curr_abbr`) e, se houver master, `/masters/{id}/versions`, e manda os dois a `POST /api/release/{id}/match`. O servidor grava o preço do usuário em `release_prices`, com `checked_at` do momento da gravação, e devolve o detalhe com status.
- O modo offline não muda.

### 6. Trabalho em segundo plano (países e preços)

Hoje a tarefa agendada (`workers/cron`) busca países (P1) e preços da wantlist (P2–P4) chamando o Discogs. Isso deixa de ser possível.

- Um **trabalhador no navegador** roda enquanto o app está aberto e visível, em qualquer tela logada:
  - pede ao servidor `POST /api/work/next` uma lista de até 5 tarefas devidas, cada uma com URL e cabeçalho assinados, usando a mesma priorização de hoje (P1 enriquecer, P2 preço de want vencendo em 5 h, P3 nunca precificado, P4 preço antigo);
  - chama o Discogs e manda cada resultado a `POST /api/work/done`.
- Ritmo: no máximo 50 chamadas por minuto (era 20; o dono pediu o máximo em 2026-11-16), deixando 10 da cota de 60 da pessoa para o Garimpo, a sincronização e a sonda. **O trabalhador para quando não há nada devido**, ou seja, todos os discos têm país e toda want tem preço com menos de 5 h. Em regime normal ele só acorda para renovar as wants que vão vencer (uma wantlist de 100 discos dá cerca de 20 chamadas por hora); não roda sem parar. Pausa quando a aba fica oculta, quando está offline, durante uma sincronização ou depois de um 429 (espera 60 s).
- Só roda em uma aba: a mesma trava entre abas da sincronização.
- Quem fica dias sem abrir o app vê "atualizando…" nos preços até o trabalhador alcançar. É o que os termos exigem. Uma wantlist de 180 discos leva cerca de 9 minutos com o app aberto.
- O histórico diário de preços continua (um snapshot por disco por dia por usuário), alimentado pelo trabalhador. Fica menos regular, e os motivos "voltou ao menor preço" e "menor em 90 dias" dependem disso.
- `workers/cron` fica só com a limpeza: sessões vencidas, snapshots com mais de 90 dias, contas órfãs com mais de 30 dias sem sessão e linhas de limite de assinatura antigas. Sem chamadas ao Discogs e sem segredos do Discogs.

### 7. Testes e modo simulado

- O `oauth_callback` enviado no `request_token` é respeitado pelo Discogs (`oauth_callback_confirmed=true`, medido), então o login local volta para `localhost` sem mexer no cadastro do app no Discogs. As rotas de produção ficam fora do `wrangler.jsonc` (ver AGENTS.md) para o `wrangler dev` continuar se vendo como `localhost`.

- Hoje `DISCOGS_MOCK=1` troca o `fetch` do servidor por fixtures. Agora quem chama é o navegador. Em modo simulado (só em `localhost`, como hoje), a rota de assinatura devolve URLs para uma rota local `/disclens/__mock/discogs/...`, que responde com as mesmas fixtures. Ela só existe com `DISCOGS_MOCK` e localhost, e o e2e continua sem tocar no Discogs real.
- Testes de unidade:
  - assinatura HMAC-SHA1 contra um vetor conhecido (RFC 5849);
  - lista fechada de caminhos e parâmetros;
  - limite de assinaturas;
  - conta por `token_hash` e troca de token com sessão;
  - código de aparelho: emissão, uso único, expiração, 5 tentativas;
  - validação dos corpos recebidos;
  - isolamento por usuário (um usuário gravando não muda o que outro vê).
- e2e:
  - login completo simulado;
  - sincronização;
  - Garimpo;
  - trabalhador preenchendo país e preço;
  - pausa com aba oculta;
  - 429 simulado.
- Teste manual no app publicado (lista de publicação): login real, sincronização, Garimpo, mapa e preços preenchendo com o app aberto, e o "User-Agent" aceito pelo Discogs.

### 8. Limites gratuitos

Os limites que passam a mandar são os **diários**: 100 mil requisições ao Worker e 100 mil linhas escritas no D1. Continuam valendo os 5 milhões de linhas lidas por dia e os 10 ms de CPU por execução.

- **CPU:** cada rota nova faz no máximo um `db.batch()` (dois na gravação de um passo de sincronização), mais assinaturas HMAC, que custam microssegundos. Nenhuma chamada externa.
- **Requisições ao Worker:** as assinaturas saem em lote. Cada chamada ao Discogs custa em média cerca de 1,2 requisição ao Worker: o `next` traz até 5 URLs assinadas e o `done` devolve os resultados em lote. Sincronizar 2 mil discos dá umas 25 páginas, ou cerca de 30 requisições.
- **Escritas no D1** (o limite mais apertado): cada resultado do trabalhador escreve até 3 linhas (disco, preço e snapshot do dia). O snapshot usa `INSERT OR IGNORE`, então só escreve uma vez por dia.
  - Usuário novo com 1.000 discos e 100 wants: cerca de 1.000 escritas para os países (uma vez só) e 300 para os preços, ou seja, cerca de 1,3 mil no primeiro dia.
  - Depois disso: 100 wants × 5 renovações × 2 linhas, cerca de 1 mil escritas por dia.
  - Com 100 mil por dia, cabem uns 70 usuários ativos por dia nesse perfil. Acima disso, o ajuste é renovar as wants só quando a pessoa abre Wantlist ou Oportunidades, em vez de a cada 5 h. Medir no painel depois de publicar.
- **Cron:** passa a fazer só limpeza, com custo bem menor.

## Decidido pelo dono

- Caminho 1, o navegador fala com o Discogs (2026-11-15).
- Mais de um aparelho por pessoa: código de 6 dígitos para ligar aparelhos e sessão de 1 ano (2026-11-15, depois do teste que mostrou token novo a cada login).
- A confirmar na aprovação deste documento: o token secret do usuário passa pelo navegador uma única vez, no login. É inevitável neste caminho.
- Nada de repassador externo nem dependência de cota extra.

## Chamadas minhas (o dono pode mudar)

- Tabelas por usuário (seção 3), em vez de manter compartilhadas com filtros.
- Conta identificada pelo hash de key e secret juntos; troca de token só com sessão ativa e mesmo `discogs_id` (seção 2).
- Assinatura na URL, sem cabeçalho, para evitar a consulta prévia que gasta cota.
- Ritmo do trabalhador: 50 chamadas por minuto (era 20, mudado pelo dono em 2026-11-16), uma aba, só com o app visível (seção 6).
- O cron vira só limpeza.

## Fica com quem implementar

- Divisão em tarefas e ordem.
- Nomes exatos das rotas e dos módulos novos.
- Detalhes do vetor de teste HMAC.
- Formato das fixtures na rota simulada.
