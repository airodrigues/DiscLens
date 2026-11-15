# Selo de gênero — design

Status: aprovado pelo dono em 2026-11-15. Mockup aprovado: https://claude.ai/artifact/PSouDabgPXrmcbKdK1QbLy (cópia em `docs/design/mockups/selo/`). Plano: `docs/superpowers/plans/2026-11-15-selo-genero.md`.

## Intenção

O dono quer que o colecionador **sinta orgulho** da própria coleção e possa **mostrar isso fora do app**: um selo do gênero dominante da coleção, que dá para salvar ou postar (WhatsApp, Instagram, stories). Uma animação curta comemora o selo na primeira sincronização e sempre que o gênero dominante mudar depois de uma sincronização ("era Rock, virou Latin").

## Decisões do dono

- O selo segue os **gêneros do Discogs** (15), não os estilos. Se a coleção é dominada por Latin, o selo e a animação são Latin. Estilos aparecem só como texto dentro do selo.
- Conteúdo do selo (opção 3): emblema do gênero + nome do gênero + porcentagem e total ("38% de 1.284 discos") + os 3 estilos mais fortes dentro desse gênero + `@usuario` opcional. Exportado em **dois formatos**: quadrado 1080×1080 (feed, WhatsApp) e vertical 1080×1920 (stories).
- `@usuario` fica **desligado por padrão**; a pessoa liga na hora de compartilhar (proposta minha, aceita).
- Animação (opção 3): **um roteiro comum com um "sotaque" de movimento por gênero**.
- Lugar: no PC, junto do logo na barra lateral; no celular, no topo do Painel ao lado da contagem de discos. Tocar/clicar no selo abre a tela do selo, grande, com os botões de compartilhar.

## Objetivos

- 15 emblemas originais, um por gênero do Discogs: Blues; Brass & Military; Children's; Classical; Electronic; Folk, World, & Country; Funk / Soul; Hip Hop; Jazz; Latin; Non-Music; Pop; Reggae; Rock; Stage & Screen.
- Gênero dominante calculado a cada sincronização concluída; animação mostrada uma vez por mudança, em qualquer aparelho da pessoa (o "já vi" fica no servidor).
- Compartilhar no celular pela janela do sistema; no PC, baixar a imagem.

## Não-objetivos

- Selos por estilo; histórico ou coleção de selos antigos; conquistas/níveis.
- Postar direto nas redes pelo app (login em Instagram etc.).
- Gerar a imagem no servidor.
- Selo da wantlist.

## Anti-objetivos (falharia mesmo funcionando)

- Emblema que imite logotipo de marca, capa de disco, gravadora ou arte de terceiros: tudo desenhado do zero, no traço do DiscLens.
- Animação que atrapalhe: mais de 3 s, que não dê para pular, que volte a cada visita, ou que trave o Painel enquanto roda.
- Imagem compartilhada que exponha o usuário sem ele pedir.
- Qualquer custo fora do plano gratuito da Cloudflare.

## Regras

- **Gênero dominante** = o de maior contagem entre os itens da coleção, contando cada gênero uma vez por item (mesma contagem do gráfico "Por gênero"). Empate: ordem alfabética (código, igual ao resto do painel).
- **Mínimo:** só há selo com pelo menos 10 itens que têm gênero. Abaixo disso, nada aparece (nem selo, nem animação). Minha decisão: evita selo de coleção de 2 discos.
- **Porcentagem** = itens com o gênero dominante ÷ total de itens da coleção, arredondada ao inteiro ("38%"). O total é o mesmo número grande do Painel.
- **3 estilos** = os estilos mais frequentes entre os itens que têm o gênero dominante (cada estilo uma vez por item; empate alfabético). Podem ser menos de 3; com zero, a linha some.
- **Quando calcula:** no fim de cada sincronização concluída (fase `done` em `src/lib/server/db/sync.ts`), numa consulta agregada (sem carregar a coleção), gravando no usuário: gênero, porcentagem, total, estilos e data. A tarefa agendada não mexe nisso.
- **Quando anima:** o Painel compara o gênero atual com o "último gênero visto". Se forem diferentes (inclui a primeira vez), toca a animação. Ao terminar ou ao pular, o app grava o "visto" no servidor (`POST`, com a mesma checagem de `Origin` das outras ações). Assim não repete no celular depois de ter tocado no PC.
- **Se a pessoa sincroniza e o gênero não muda:** nada de animação; o selo só atualiza números/estilos em silêncio.
- **Apagar conta / sair:** os campos vão junto com o usuário (já é assim para o resto).

## Casos de borda (decisões minhas, depois da leitura do revisor)

- **Só sincronização completa conta.** O selo é recalculado só quando a sincronização chega ao fim normal (a coleção inteira foi lida). Sincronização interrompida ou reiniciada não mexe no selo. Se a pessoa tirou discos da coleção no Discogs, o selo reflete a coleção atual.
- **Quando a animação toca:** na próxima vez que o Painel aparece com o gênero novo — ao abrir a página ou quando o app recarrega os dados do Painel depois de uma sincronização. Não há verificação contínua em segundo plano.
- **Abaixo do mínimo ou coleção vazia:** o selo some (sem selo, sem animação) e o "último gênero visto" é apagado. DECIDIDO pelo dono: voltar a um gênero é comemorado de novo — Rock → Latin → Rock comemora as duas trocas, e Rock → nada → Rock também comemora a volta.
- **Base da porcentagem:** todos os itens da coleção, de todas as pastas (o número grande do Painel), inclusive os sem gênero. É o número honesto: "38% de 1.284 discos".
- **Quem já tem conta quando isso for publicado:** se o selo nunca foi calculado e a coleção não está vazia, o Painel calcula uma vez na primeira visita (a mesma consulta agregada) e grava. A primeira visita depois da publicação comemora o selo, como uma primeira vez.
- **Imagem e compartilhar:** as duas imagens (quadrada e stories) são geradas ao abrir a tela do selo e de novo quando o interruptor do `@usuario` muda. Assim, o toque em Compartilhar chama a janela do sistema na hora (o iPhone exige que isso aconteça direto no toque). Os emblemas são SVG desenhados no canvas como imagem; os textos são escritos pelo canvas com as fontes do app já carregadas. Se a janela do sistema não aceitar arquivo, a imagem é baixada.
- **Como chegar à tela do selo:** pelo selo no Painel (celular e PC), pelo selo na barra lateral (PC) e por uma linha "Seu selo" nas Configurações. Nas outras telas do celular (Garimpo etc.) o selo não aparece.
- **Interruptor do `@usuario`:** não é lembrado. Toda vez que a tela abre, ele começa desligado.

## Animação

- Sobreposição de tela cheia sobre o Painel (diálogo acessível com nome), fundo do app.
- Roteiro comum, ~2,5 s: um disco gira e desacelera → o emblema do gênero se forma a partir do rótulo do disco → o nome do gênero aparece → o selo assenta e a sobreposição some, revelando o selo no lugar dele (barra lateral ou topo do Painel).
- "Sotaque" por gênero (o mesmo roteiro, com ritmo/curva/efeito próprios):
  - Rock: ataque forte, tremor curto no final.
  - Latin: batida sincopada (3-3-2) no giro e no surgimento do nome.
  - Jazz: tempos "atrasados" (swing).
  - Electronic: pulso regular 4/4, brilho em grade.
  - Funk / Soul: balanço no contratempo (bounce).
  - Hip Hop: "scratch" — o disco vai e volta antes de parar.
  - Pop: entrada elástica e brilho.
  - Classical: crescendo lento, movimento contínuo.
  - Reggae: ênfase no contratempo, balanço lento.
  - Blues: arrasto lento, curva ("bend") no nome.
  - Folk, World, & Country: balanço suave em 3.
  - Stage & Screen: luz de palco abrindo.
  - Brass & Military: marcha 2/4, passos rígidos.
  - Children's: saltinhos.
  - Non-Music: ondulação sem ritmo, como ruído.
- Pular: toque/clique em qualquer lugar, Esc ou botão "Pular" (≥ 44 px). O foco volta para onde estava.
- `prefers-reduced-motion`: sem giro nem sotaque; o selo aparece parado com um esmaecer curto.
- Feita em SVG/CSS próprios, sem biblioteca. Não bloqueia o carregamento do Painel (entra depois de a página aparecer).

## Selo e compartilhamento

- **Cor do selo:** cada gênero tem uma cor fixa de selo, a mesma para todos os usuários (o selo é identidade, não gráfico). Minha decisão; as cores saem das 8 cores de série e de tons do destaque, definidas no mockup. Isto é diferente da regra dos gráficos (cor pela posição no top 6) de propósito.
- **Tela do selo** (rota nova, "Seu selo" / "Your badge"): selo grande, texto explicando de onde vem ("O gênero com mais discos na sua coleção do Discogs"), interruptor "Mostrar @usuario", e dois botões: "Quadrado" e "Stories" (ou um seletor de formato + um botão Compartilhar). Sem selo ainda: texto explicando o mínimo de 10 discos.
- **Imagem:** gerada no aparelho (canvas) depois de as fontes do app carregarem; PNG. Celular: compartilhar pela janela do sistema quando o navegador aceita arquivo; senão, baixar. PC: baixar. Nome do arquivo: `disclens-selo-<genero>.png`.
- **Texto na imagem:** o nome do gênero fica como o Discogs escreve (não traduzido); o resto ("de 1.284 discos", "DiscLens") segue o idioma da pessoa. Marca discreta "DiscLens · toolcraftweb.com/disclens" no rodapé da imagem.

## Abordagens consideradas (animação)

1. Um roteiro só, trocando cor e emblema — barato, mas todos os gêneros "se mexem" igual.
2. Quinze animações próprias — mais rica, ~15× o custo, risco de algumas ficarem fracas.
3. **Escolhida:** roteiro comum + sotaque por gênero — sensação de quinze animações pelo custo de uma bem feita mais quinze ajustes de ritmo.

## Restrições

- Plano gratuito da Cloudflare: o cálculo roda uma vez por sincronização, numa consulta agregada; o Painel só lê campos já gravados (nenhuma consulta extra relevante).
- Tokens visuais e regras do AGENTS.md (raio 2 px, alvos ≥ 44 px, sem rolagem horizontal em 390 px, textos em `messages/pt.json` e `en.json`, base `/disclens`).
- Dados do Discogs não são traduzidos (nomes de gênero e estilo).

## Fica para quem constrói

- Os desenhos exatos dos 15 emblemas e as cores de cada selo: definidos no mockup que o dono aprova.
- Detalhes de curva/tempo de cada sotaque, dentro do que está acima e de ~2,5 s.
- Nome da migração, das colunas e da rota.
