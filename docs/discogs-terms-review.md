# Termos da API do Discogs — o que valem para o DiscLens

Leitura feita em 2026-11-15 dos textos oficiais (não é parecer jurídico):

- API Terms of Use, "Last Updated: May 27th, 2025" — https://support.discogs.com/hc/en-us/articles/360009334593-API-Terms-of-Use
- Application Name and Description Policy (vigente desde 2019-12-11) — https://support.discogs.com/hc/en-us/articles/360009207054-Application-Name-and-Description-Policy

## Obrigações que o app ainda não cumpre

1. **Aviso de não afiliação (obrigatório, "prominently").** Texto exigido, em inglês: "This application uses Discogs' API but is not affiliated with, sponsored or endorsed by Discogs. 'Discogs' is a trademark of Zink Media, LLC." Pode ficar nos termos/documentação, mas o mais seguro é no rodapé da página de entrada e nas Configurações (com tradução ao lado em pt).
2. **"Data provided by Discogs" ao lado dos dados, com link para a página do discogs.com que tem aquele dado, sem `nofollow`.** Hoje o app tem só uma linha genérica no rodapé. Precisa: link para `discogs.com/release/{id}` nas linhas de disco e no resultado do Garimpo; link para a coleção/wantlist do usuário no discogs.com no Painel, Coleção, Wantlist e Oportunidades; e a menção também na imagem do selo.
3. **Dados com no máximo 6 horas de defasagem.** "You may not display in any format or to any audience the Content if it is more than six (6) hours older than the information on Our online properties." E: não guardar o conteúdo por mais tempo do que o necessário para o serviço. Afeta preços (atualizados por dia), o histórico de preços (snapshots de 90 dias) e a coleção (sincronizada quando a pessoa pede). **Decisão do dono pendente.**

## O que pode

- Uso gratuito do app: permitido. Proibido cobrar por acesso a algo que o Discogs dá de graça, revender dados/API, usar dados restritos (coleção, wantlist, preços) com plataformas de anúncio/marketing ou para fins comerciais.
- Nome: "DiscLens" está correto. A política aceita expressamente o formato "<nome próprio> for Discogs" (ex.: "Collect for Discogs"), então **"DiscLens for Discogs"** pode ser usado no título e na descrição. Também são aceitas frases como "Log in with Discogs", "View your Discogs Collection".
- Não pode: logotipo do Discogs, nomes que juntem "Discogs" com outros termos ("My Discogs", "Discogs Collector"), dar destaque maior à marca Discogs do que ao DiscLens, ou usar "NearMint", "Crate Diggers", "VinylHub".

## Consequências para o SEO

- Título e descrição podem dizer "DiscLens for Discogs" e descrever o que o app faz com a coleção do Discogs.
- O rodapé público ganha o aviso obrigatório.
- Não comparar com o Discogs ("o Discogs não faz X"): descrever só o que o DiscLens faz.
