# Webyss Admin – správa obsahu (testovací kopie)

Jednoduchá administrace pro klienta na adrese **`/admin/`**:
<https://xaspi7.github.io/truhlar-breznovsky-cms-test/admin/>

Tenhle repozitář je testovací kopie webu Truhlářství Březnovský. Ostrý web
`breznovskytruhlar.cz` (repo `truhlar-breznovsky`) se odsud nemění.

## Jak to funguje

- **Obsah** je v `src/data/*.json` (`home`, `about`, `services`, `gallery`, `contact`),
  stránka `src/pages/index.astro` ho jen vykresluje.
- **Fotky** jsou v `public/images/`. V JSON se ukládají jako `/images/nazev.jpg`
  (bez prefixu repozitáře) a web si cestu doplní sám, takže stejná data fungují
  na testovací adrese i na vlastní doméně.
- **Admin** (`public/admin/`) je statická aplikace bez build kroku a bez závislostí:
  `index.html` (nastavení), `admin.js`, `admin.css`.
- **Přihlášení** obstarává [DecapBridge](https://decapbridge.com) (PKCE): Google,
  Microsoft nebo heslo, klienti se zvou e-mailem a nepotřebují účet na GitHubu.
- **Zápis** jde přes git gateway DecapBridge (stejné GitHub API, jaké používá Decap CMS).
  Jedno uložení = jeden commit se všemi změnami a novými fotkami.
- **Nasazení**: workflow `pages-preview.yml` web při každém pushi do `main` zkontroluje,
  sestaví a nasadí. Sestavení zapíše commit do `/version.json` a admin podle něj pozná,
  kdy je změna opravdu na webu („Změny jsou na webu“).

## Co admin umí

- Fotky realizací: přidání více fotek najednou (z galerie i fotoaparátu), řazení šipkami,
  odebrání, náhled. Fotky se před nahráním zmenší na max. 2000 px (JPEG, kvalita 82 %).
- Úvod, O mně, Služby (přidat, smazat, seřadit, body pod popisem) a Kontakt.
- U každé fotky jde nahrát novou nebo vybrat některou z těch, co už na webu jsou.
- Neuložené změny přežijí obnovení stránky nebo zavření prohlížeče (localStorage + IndexedDB).
- Kontrola před uložením (chybějící fotka, špatný e-mail nebo telefon) a ochrana proti
  přepsání, když web mezitím upravil někdo jiný.

## Nastavení

Všechno je v `public/admin/index.html` v objektu `window.WEBYSS`:

| klíč | význam |
|---|---|
| `siteName`, `isTest` | název v adminu, štítek „Testovací verze“ |
| `branch`, `dataDir`, `mediaDir`, `mediaUrl` | kam se ukládá obsah a fotky |
| `auth.authorize`, `auth.token` | PKCE endpointy webu v DecapBridge (ID webu) |
| `gateway` | git gateway DecapBridge |

Přihlášení se po návratu z DecapBridge vrací na `…/admin/index.html`. Pokud by
DecapBridge hlásil chybný `redirect_uri`, je potřeba tuhle adresu povolit v nastavení
webu v DecapBridge.

## Převod na ostrý web (až bude test odsouhlasený)

1. Převést `src/pages/index.astro` v ostrém repu na čtení z `src/data/*.json` (jako tady)
   a přidat `src/pages/version.json.ts`.
2. Zkopírovat `public/admin/`, ve `window.WEBYSS` vypnout `isTest`.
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
