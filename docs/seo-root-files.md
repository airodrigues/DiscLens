# Arquivos de raiz para SEO (toolcraftweb.com)

O DiscLens vive em `https://toolcraftweb.com/disclens`, mas `robots.txt` e `sitemap.xml` precisam ficar na raiz do domínio, que este app não serve. O dono coloca os dois arquivos abaixo em `https://toolcraftweb.com/`. Se o site da raiz já tiver esses arquivos, só acrescente as linhas do DiscLens.

## robots.txt

```
User-agent: *
Disallow: /disclens/dashboard
Disallow: /disclens/collection
Disallow: /disclens/wantlist
Disallow: /disclens/deals
Disallow: /disclens/dig
Disallow: /disclens/settings
Disallow: /disclens/api/
Disallow: /disclens/auth/
Disallow: /disclens/en/dashboard
Disallow: /disclens/en/collection
Disallow: /disclens/en/wantlist
Disallow: /disclens/en/deals
Disallow: /disclens/en/dig
Disallow: /disclens/en/settings
Disallow: /disclens/en/api/
Disallow: /disclens/en/auth/

Sitemap: https://toolcraftweb.com/sitemap.xml
```

As páginas logadas também enviam `<meta name="robots" content="noindex">`. Com `Disallow`, o Google não rastreia essas páginas e portanto não chega a ler o `noindex`; isso é aceitável porque elas exigem login (não têm conteúdo público) e o `Disallow` evita rastreamento inútil. As páginas públicas (`/disclens/` e `/disclens/en`) não precisam de `Allow`: nada as bloqueia.

A URL canônica do português é `https://toolcraftweb.com/disclens/` (com barra final), porque `/disclens` responde 308 para ela.

## sitemap.xml

```xml
<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml">
  <url>
    <loc>https://toolcraftweb.com/disclens/</loc>
    <xhtml:link rel="alternate" hreflang="pt-BR" href="https://toolcraftweb.com/disclens/"/>
    <xhtml:link rel="alternate" hreflang="en" href="https://toolcraftweb.com/disclens/en"/>
    <xhtml:link rel="alternate" hreflang="x-default" href="https://toolcraftweb.com/disclens/"/>
  </url>
  <url>
    <loc>https://toolcraftweb.com/disclens/en</loc>
    <xhtml:link rel="alternate" hreflang="pt-BR" href="https://toolcraftweb.com/disclens/"/>
    <xhtml:link rel="alternate" hreflang="en" href="https://toolcraftweb.com/disclens/en"/>
    <xhtml:link rel="alternate" hreflang="x-default" href="https://toolcraftweb.com/disclens/"/>
  </url>
</urlset>
```
