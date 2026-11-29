# Webyss Admin – správa obsahu (testovací kopie)

Jednoduchá administrace pro klienta na adrese **`/admin/`**:
<https://xaspi7.github.io/truhlar-breznovsky-cms-test/admin/>

Tenhle repozitář je testovací kopie webu Truhlářství Březnovský. Ostrý web
`breznovskytruhlar.cz` (repo `truhlar-breznovsky`) se odsud nemění.

## Jak to funguje

- **Správa webu = web sám.** `/admin/` je stejná stránka jako web (`src/pages/admin/index.astro`
  i `src/pages/index.astro` vykreslují `src/components/Site.astro`), jen se zapnutým režimem úprav.
  Klient klepne na text nebo fotku a rovnou je upraví, změny vidí okamžitě na stránce.
- **Místa k úpravě** označují atributy v šabloně:
  - `data-cms-text="home.title_line_1"` je text, `data-cms-img="about.image"` je fotka,
    `data-cms-img-area` je oblast, na kterou jde klepnout kvůli fotce,
  - `data-cms-list="services.items"` je seznam a jeho položky mají `data-cms-item`.
    Cesty začínající tečkou (`.title`, `.`) jsou relativní k položce. Šablonu nové položky
    nese `<template data-cms-proto>`, který se vykreslí jen ve správě webu,
  - `data-cms-tel`, `data-cms-wa`, `data-cms-mailto` jsou odkazy, které se přepočítají z telefonu nebo e-mailu,
  - `data-cms-label` je nadpis panelu úprav, `data-cms-multiline` víceřádkový text,
    `data-cms-add` popisek tlačítka „+ Přidat…“.
- **Obsah** je v `src/data/*.json`, **fotky** v `public/images/`. V JSON se fotky ukládají jako
  `/images/nazev.jpg` a base cestu doplní `src/lib/media.ts`.
- **Admin** (`public/admin/admin.js`, `admin.css`, nastavení v `config.js`) je bez build kroku
  a bez závislostí. Po přihlášení načte aktuální JSON z GitHubu a stránku podle něj překreslí.
- **Přihlášení** obstarává [DecapBridge](https://decapbridge.com) (PKCE): Google, Microsoft
  nebo heslo, klienti se zvou e-mailem a nepotřebují účet na GitHubu.
- **Zápis** jde přes git gateway DecapBridge. Jedno uložení = jeden commit se všemi změnami
  a novými fotkami.
- **Nasazení**: `pages-preview.yml` web při pushi do `main` zkontroluje, sestaví a nasadí.
  Sestavení zapíše commit do `/version.json` a admin podle něj pozná, kdy je změna na webu.
  `branch-check.yml` sestaví vedlejší větve bez nasazení a výsledek uloží do větve `ci-dist`
  na náhled.

## Co klient umí

- **Fotky realizací**: tlačítko „Přidat fotky“ dole nebo v galerii, víc fotek najednou,
  z galerie i fotoaparátu. Fotky se zmenší na max. 2000 px. Na fotku stačí klepnout
  a jde vyměnit, posunout, dát na první místo nebo odebrat.
- **Texty**: klepnutím na kterýkoli text s čárkovaným rámečkem. Odstavce, body u služeb
  a služby jde přidávat i mazat, služby i řadit.
- **Menu (☰)**: kontaktní údaje (e-mail není na mobilu na stránce vidět), texty pro Google,
  nápověda, zahození změn, odhlášení.
- **Bezpečnost**: neuložené změny přežijí obnovení stránky, před uložením se kontroluje,
  jestli nechybí fotka a jestli sedí e-mail a telefon, a admin nepřepíše změny, které mezitím
  udělal někdo jiný.

## Nastavení

Vše je v `public/admin/config.js` (`window.WEBYSS`): název webu, štítek testovací verze,
větev, složky s daty a fotkami a endpointy DecapBridge (ID webu). Po přihlášení se
DecapBridge vrací na `…/admin/index.html`. Pokud by hlásil chybný `redirect_uri`,
je potřeba tuhle adresu v DecapBridge povolit.

## Převod na ostrý web (až bude test odsouhlasený)

1. Přenést do ostrého repa `src/components/`, `src/lib/`, `src/data/`, `src/pages/` a `public/admin/`.
   V `Site.astro` vrátit skutečné odesílání formuláře (odstranit `data-preview` a texty „Testovací režim“)
   a povolit indexaci (`robots`).
2. V `public/admin/config.js` vypnout `isTest`.
3. V DecapBridge založit web pro repo `truhlar-breznovsky` a doplnit jeho ID do
   `auth.authorize` a `auth.token`.
4. Pozvat klienta e-mailem.

## Lokální vývoj

```bash
npm ci
npm run dev
```

Admin i na localhostu pracuje přímo s repozitářem na GitHubu přes DecapBridge, pokud
DecapBridge povolí přihlášení z localhostu. Na pokusy proto používej tenhle testovací repozitář.
