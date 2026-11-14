# DiscLens — documento de design

Data: 2026-11-14 · Status: aguardando aprovação do dono do projeto

## 1. Intenção

O DiscLens é um companion do Discogs para apaixonados por música que usam o Discogs e sentem falta de uma interface mais rica: um painel bonito sobre a própria coleção e uma ferramenta de bolso para garimpar em loja física. É um produto público: qualquer pessoa entra com a própria conta Discogs.

Endereço: `https://toolcraftweb.com/disclens` (`/DiscLens` redireciona para ele). O site estático que já existe em `toolcraftweb.com` não tem relação com o DiscLens e não pode ser alterado.

## 2. Objetivos, não-objetivos, anti-objetivos

**Objetivos da fase 1**

1. Login com Discogs (OAuth) e sincronização de coleção, pastas e wantlist.
2. Painel: discos por década, gênero, país de prensagem e formato; valor estimado da coleção (mínimo, mediano, máximo).
3. "O que tocar hoje?": sorteia um disco da coleção.
4. Garimpo (celular): busca por texto ou código de barras pela câmera; mostra na hora "já tenho", "está na wantlist", menor preço à venda e quantos estão à venda.
5. Oportunidades: itens da wantlist com queda de preço, com alertas só dentro do app.
6. Interface em português e inglês.
7. Instalável no celular (PWA); o Garimpo responde "já tenho / está na wantlist" sem sinal.

**Não-objetivos (fase 2 ou nunca)**

- Playlists no Spotify e alertas por e-mail/Telegram: fase 2.
- Recursos sociais, gestão de estoque de vendedor: fora.
- Escrever no Discogs (adicionar à coleção, editar wantlist, dar nota): a fase 1 é somente leitura.
- Login por token pessoal: só OAuth.
- Qualquer dado que a API do Discogs não entregue (histórico de vendas, frete) é simplesmente desconsiderado.

**Anti-objetivos**

- Parecer "mais um dashboard escuro genérico". A identidade visual aprovada (seção 5) é requisito, não enfeite.
- Rolagem horizontal ou alvos de toque pequenos no celular.
- Token do Discogs ou chave do app chegando ao navegador.
- Estourar o limite da API e derrubar o app para todos os usuários.

## 3. Restrições

- Tudo na Cloudflare, começando no plano grátis.
- API do Discogs: 60 chamadas/minuto autenticadas; `User-Agent: DiscLens/1.0 +https://toolcraftweb.com/disclens` obrigatório em toda chamada; listas com no máximo 100 itens por página; OAuth 1.0a.
- Referência da API fornecida pelo dono: `discogs_api_reference_guide.md` (colada na conversa; o executor deve pedir ou consultar a documentação oficial em https://www.discogs.com/developers, que bloqueia acesso automático).
- Economia de tokens: design e plano são feitos pelo modelo principal; implementação e testes por subagentes Sonnet (Haiku para tarefas mecânicas). O modelo principal só revisa visual e decisões críticas.

## 4. Abordagens consideradas

| Abordagem | Vantagem | Custo |
|---|---|---|
| **1. SvelteKit em um único Cloudflare Worker (escolhida)** | Um projeto só: telas, proxy, D1 e tarefa agendada; pacote leve no celular; subpasta por rota do Worker | É "Workers", não "Pages" (Pages não ocupa subpasta de outro site nem tem tarefa agendada) |
| 2. Next.js em Worker (OpenNext) | React | Camada de adaptação, pacote maior, mais atrito |
| 3. Site estático (Vite) + API Hono separada | Mais leve de hospedar | Dois projetos; roteamento, i18n e login feitos à mão |

O dono escolheu a 1.

## 5. Visual (decidido pelo dono: direção A, "Matriz")

Mockups de referência: https://claude.ai/artifact/891aoUKh92MfsmQ8rV4yxk (artboards "A · Painel" e "A · Garimpo"; a direção B foi descartada). O código-fonte dos mockups está nos artboards e deve ser tratado como a especificação visual.

**Princípios**: estética de catálogo de selo. Fundo preto, sem cartões — seções separadas por linhas finas; números grandes; rótulos pequenos em monoespaçada maiúscula; um único destaque amarelo; cantos retos (raio 2px).

**Tokens**

| Token | Valor | Uso |
|---|---|---|
| fundo | `#0D0D0C` | página |
| texto | `#F1EDE4` | texto principal, linha forte |
| texto-suave | `#9A948A` | rótulos, metadados |
| linha | `#2A2926` | divisórias |
| destaque | `#FFC83D` | ação principal, item ativo, "está na wantlist", barra em evidência |
| barra-neutra | `#5E5A52` | barras de gráfico não destacadas |
| cinzas de série | `#8F897E`, `#4A4741` | 3ª e 4ª séries (formatos) |

Fontes: **Archivo** (400/500/600/800) para interface e títulos; **IBM Plex Mono** (400/500) para números de catálogo, rótulos e valores de tabela. Hospedadas no próprio app (sem chamada ao Google Fonts).

**Regras**

- Texto sobre amarelo é sempre `#0D0D0C`.
- Estados nunca dependem só de cor: "está na wantlist" = faixa amarela cheia com ícone de coração; "já tenho" = etiqueta contornada com ícone de check.
- Alvos de toque ≥ 44px; campo de busca e botão de câmera com 52px.
- Ícones Lucide, traço fino.
- Gráficos em SVG/CSS feitos à mão (barras simples), sem biblioteca de gráficos.
- Transições discretas (150–200ms), respeitando `prefers-reduced-motion`.
- Capas vêm do Discogs; enquanto carregam, bloco de cor sólida.

**Desktop (≥ 1024px)**: menu lateral numerado (01 Painel, 02 Coleção, 03 Wantlist, 04 Oportunidades, 05 Garimpo), status de sincronização e botão "Sincronizar dados" no rodapé do menu.

**Celular**: barra inferior com Coleção, Wantlist, Garimpo, Estatísticas (o Painel em versão empilhada). Configurações por ícone no topo.

**Diferença em relação ao mockup A** (decisão do modelo, aceita pelo dono sem objeção): "O que tocar hoje?" é um bloco no painel mostrando o disco sorteado (capa, título, artista, ano, formato) com botão "Sortear outro", não apenas um botão.

## 6. Telas da fase 1

| Tela | Conteúdo |
|---|---|
| Entrada (sem login) | O que é o DiscLens, botão "Conectar com Discogs", seletor de idioma |
| Painel | KPIs (total de discos, valor mediano com faixa mín–máx, wantlist, oportunidades), por década, por gênero, formatos, países, prévia de oportunidades, "O que tocar hoje?" |
| Coleção | Grade de capas / lista; filtro por pasta, formato, década, gênero; busca local |
| Wantlist | Lista com menor preço atual e quantos à venda |
| Oportunidades | Itens da wantlist que atendem à regra de oportunidade (seção 8) |
| Garimpo | Busca por texto e câmera; resultado com faixa de status, preço, outras edições |
| Configurações | Conta conectada, sincronizar, idioma, desconectar, apagar meus dados |

Só Painel e Garimpo têm mockup. As demais telas são derivadas pelo executor a partir dos mesmos tokens e regras, e revisadas pelo modelo principal antes de serem dadas como prontas.

Todas as telas precisam de estados: carregando, vazio (coleção vazia, wantlist vazia), sincronizando (com progresso), erro, e "ainda coletando dados" (países e histórico de preços).

## 7. Arquitetura

- **App**: SvelteKit (Svelte 5) com `adapter-cloudflare`, `paths.base = '/disclens'`, Tailwind CSS v4, TypeScript.
- **Publicação**: um Worker com assets estáticos, rotas `toolcraftweb.com/disclens*` e `toolcraftweb.com/DiscLens*` (a segunda só redireciona). O domínio precisa estar como zona na conta Cloudflare do dono.
- **Banco**: Cloudflare D1, com migrations versionadas.
- **Tarefa agendada**: Cron Trigger a cada minuto no mesmo Worker (seção 8).
- **Segredos do Worker**: chave e segredo do app Discogs; chave de criptografia dos tokens.
- **i18n**: Paraglide (inlang). Português sem prefixo, inglês em `/disclens/en/...`. Na primeira visita usa o idioma do navegador; a escolha fica em cookie. Nomes vindos do Discogs (gêneros, estilos, países, títulos) aparecem como o Discogs os entrega, sem tradução.
- **PWA**: manifest e service worker com escopo `/disclens/`.

**Proxy do Discogs** — um único módulo de servidor por onde passa toda chamada: injeta `User-Agent`, assina com OAuth 1.0a, lê os cabeçalhos `X-Discogs-Ratelimit-*`, trata 429 com espera e nova tentativa, e normaliza erros. Nenhuma rota do navegador fala com o Discogs diretamente.

**Login** — fluxo OAuth 1.0a de três etapas (`request_token` → `authorize` → `access_token`), depois `GET /oauth/identity`. Callback: `https://toolcraftweb.com/disclens/auth/callback`. A sessão é um identificador aleatório em cookie `HttpOnly; Secure; SameSite=Lax; Path=/disclens`, com registro no D1. Os tokens de acesso ficam no D1 criptografados (AES-GCM) e nunca vão ao navegador.

**Dados (D1)** — esquema lógico; nomes e índices ficam com o executor:

- `users`: id Discogs, username, moeda, idioma, datas.
- `sessions`: id, usuário, expiração.
- `releases`: cache **compartilhado entre usuários** — id, master_id, título, artistas, ano, país, formatos, gêneros, estilos, selo, miniatura, data do último enriquecimento.
- `release_prices`: por (release, moeda) — menor preço, quantidade à venda, data da consulta.
- `price_snapshots`: por (release, moeda, dia) — menor preço e quantidade à venda. Só para releases que estão na wantlist de alguém.
- `folders`, `collection_items` (usuário, instância, release, pasta, data de entrada), `wants` (usuário, release, data).
- `collection_value`: mínimo, mediano e máximo por usuário, como o Discogs devolve.
- `sync_state`: fase, página atual, total, erro, por usuário.

## 8. Comportamentos decididos

**Sincronização** — em duas camadas:

1. *Listagem* (rápida, disparada pelo botão): o navegador chama repetidamente uma rota "próximo passo"; cada passo baixa uma página de 100 itens (pastas, coleção, wantlist, valor da coleção) e grava no D1. A tela mostra o progresso. Uma coleção de 1.300 discos são ~15 chamadas.
2. *Enriquecimento* (lento, em segundo plano): a listagem da coleção não traz país nem preço. A tarefa agendada chama `GET /releases/{id}` para cada release ainda não enriquecido e grava país, menor preço e quantidade à venda. Como o cache é compartilhado, um disco já visto por outro usuário não é buscado de novo.

A primeira sincronização acontece automaticamente após o login. Depois, só pelo botão.

**Orçamento de chamadas** — tratar o limite de 60/min como **global do app** até prova em contrário. A tarefa agendada é a única consumidora em lote e gasta no máximo ~40 chamadas por minuto, deixando folga para chamadas interativas (login, busca do Garimpo, passos de listagem). Prioridade da fila: (1) enriquecimento de coleções recém-sincronizadas, (2) preço diário dos itens de wantlist, (3) atualização de preços antigos.

**Moeda** — preços são pedidos e guardados na moeda do perfil Discogs do usuário; por isso `release_prices` e `price_snapshots` têm a moeda na chave.

**Regra de oportunidade** — um item da wantlist é oportunidade quando:
- o menor preço de hoje está ≥ 10% abaixo da média dos registros diários dos últimos 30 dias, com pelo menos 7 dias de histórico; ou
- é o menor preço desde que o DiscLens começou a acompanhar (mínimo 7 dias); ou
- não havia nenhum à venda e agora há.

Enquanto não há 7 dias de histórico, a tela mostra a wantlist ordenada por menor preço com o aviso "coletando histórico de preços".

**Garimpo** — busca via `GET /database/search` (`q` ou `barcode`, `type=release`). Cada resultado é cruzado com coleção e wantlist por `release_id` e por `master_id`, distinguindo "tenho esta edição" de "tenho outra edição". Preço via `GET /releases/{id}` do resultado aberto. Leitura de código de barras pela câmera, com alternativa de digitar o número. Sem sinal: a busca roda sobre a cópia local (IndexedDB) de coleção e wantlist e responde só "já tenho / está na wantlist", avisando que preço exige conexão.

**Valor da coleção** — `GET /users/{username}/collection/value`, exibido como o Discogs devolve.

**Privacidade** — "Apagar meus dados" remove usuário, sessões, itens e tokens (o cache compartilhado de releases permanece). Rodapé com "Dados fornecidos pelo Discogs" e link.

## 9. Testes

- Unidade (Vitest): assinatura OAuth, proxy (cabeçalhos, 429), agregações do painel, regra de oportunidade, cruzamento do Garimpo.
- Ponta a ponta (Playwright) em 390px e 1440px com o Discogs simulado por fixtures: login, sincronização, painel, garimpo. Verificar ausência de rolagem horizontal em 390px.
- Nenhum teste automático chama a API real do Discogs.

## 10. Riscos a verificar logo no início (antes de construir em cima)

1. **Escopo do limite de 60/min** (por app, por usuário ou por IP) — medir com chamadas reais. Se for por usuário, o orçamento global pode ser relaxado.
2. **`price_suggestions`** — o guia fornecido diz mín/mediano/máx; a lembrança do modelo é que devolve preço por estado do disco e exige perfil de vendedor. Não é usado na fase 1; só confirmar para a fase 2.
3. **Campos de `basic_information`** na listagem da coleção (em especial `master_id` e ausência de país).
4. **Limites do plano grátis do Workers** (tempo de CPU e subrequisições por execução) com 40 chamadas por tick. Se não couber, reduzir o lote ou passar para o plano pago (US$ 5/mês) — decisão do dono.
5. **Rota do Worker sobre domínio servido pelo Pages** e sensibilidade a maiúsculas da rota.
6. **Termos de uso da API do Discogs** quanto a cache e exibição de dados e imagens — o dono deve ler ao registrar o app.
7. **Leitura de código de barras no Safari/iOS** (a API nativa não existe lá; precisa de biblioteca).

## 11. O que depende do dono

- Registrar o app em Discogs → Settings → Developers, com o callback acima, e fornecer chave e segredo (como segredos do Worker, nunca no repositório).
- Confirmar que `toolcraftweb.com` é uma zona na conta Cloudflare e autenticar o `wrangler`.

## 12. O que fica com o executor

Estrutura de pastas, nomes de tabelas e índices, biblioteca de leitura de código de barras, estratégia de cache do service worker, layout detalhado das telas sem mockup (seguindo a seção 5), textos de interface em PT e EN (revisados pelo modelo principal), e a ordem das tarefas no plano.
