# ![DiscLens](./.github/capa.jpg)

<p align="center">
  <a href="https://toolcraftweb.com/disclens/"><img src="./.github/botao.svg" alt="Abrir DiscLens" width="168"></a><br><sub>Requer conta do Discogs.</sub>
</p>

Achou um disco no sebo e não lembra se já tem aquela edição? O **Garimpo** consulta sua coleção e sua lista de desejos do Discogs pelo celular. No computador, o painel ajuda a explorar os artistas, estilos e países da coleção.

**SvelteKit · TypeScript · Cloudflare Workers · D1**

## Por onde começar

- [Sincronização](src/lib/sync-core.ts) — Como o aplicativo atualiza os dados da coleção.
- [Estatísticas](src/lib/stats.ts) — Como os registros viram indicadores no painel.
- [Garimpo](src/lib/garimpo-client.ts) e [armazenamento offline](src/lib/offline/) — O que fica disponível quando a loja está sem sinal.

Antes de iniciar, rode `npm ci` e configure suas credenciais do Discogs em `.dev.vars` a partir do [arquivo de exemplo](.dev.vars.example).

## Testar com o Discogs real

Para entrar com a sua conta real do Discogs na sua máquina, sem apagar nada com os testes:

```
npm run db:migrate:real   # cria o banco local separado (só migrações, sem dados de teste)
npm run dev:real          # compila e sobe o app em http://localhost:5180/disclens/
```

- Abra `http://localhost:5180/disclens/` e entre com o Discogs.
- As chaves do app Discogs vêm do arquivo `.dev.vars` (ignorado pelo git). Não há `DEV_USER_ID` nem modo simulado.
- Não é preciso mudar a URL de callback no app do Discogs: o DiscLens envia a própria URL de retorno.
- Esse banco local fica em `.wrangler/real` e é separado dos dados de teste: `npm run e2e` e `db:seed:local` não o tocam.
- Depois de mudar o código, pare o servidor e rode `npm run dev:real` de novo (ele recompila).

## Privacidade e uso offline

O Garimpo funciona sem conexão. Para isso, o DiscLens guarda duas coisas no próprio aparelho:

- a página do Garimpo (o "casco" da tela), que inclui o seu nome de usuário e as contagens de itens;
- uma cópia local dos títulos da sua coleção e da sua wantlist (título, artista, ano e capa).

Preços e tokens nunca são guardados no aparelho. As demais telas (painel, coleção, wantlist, ofertas, ajustes) também nunca são guardadas.

Esses dados são apagados:

- ao sair da conta (logout);
- ao excluir a conta;
- sempre que o app abre sem um usuário conectado (por exemplo, sessão expirada ou revogada).

Eles também expiram 30 dias depois da última atualização feita com conexão: depois disso a cópia é descartada e o Garimpo avisa que a cópia offline ainda não está disponível.

Risco residual aceito: se a sessão terminar enquanto o aparelho está sem conexão, a cópia local continua utilizável até o aparelho ficar online de novo (quando ela é apagada) ou até passarem os 30 dias.

## Créditos

Os contornos do mapa-múndi vêm do Natural Earth (domínio público), pelo pacote `world-atlas`; o arquivo estático é gerado por `npm run map:gen`.

---

[Mais projetos de Alexandre Iglesias Rodrigues](https://github.com/airodrigues)
