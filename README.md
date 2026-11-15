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
