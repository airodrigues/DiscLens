# DiscLens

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
