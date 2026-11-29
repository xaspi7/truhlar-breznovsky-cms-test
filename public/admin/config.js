// Nastavení správy webu (Webyss Admin) pro tento web.
// Přihlášení a zápis do GitHubu zajišťuje DecapBridge (pozvánky e-mailem, přihlášení Googlem).
window.WEBYSS = {
  siteName: "Truhlářství Březnovský",
  isTest: true,
  branch: "main",
  dataDir: "src/data",
  mediaDir: "public/images",
  mediaUrl: "/images",
  auth: {
    base: "https://auth.decapbridge.com",
    authorize: "/sites/08834e99-a8bb-4cf8-9597-64f67d2a4acc/pkce",
    token: "/sites/08834e99-a8bb-4cf8-9597-64f67d2a4acc/token",
    clientId: ""
  },
  gateway: "https://gateway.decapbridge.com"
};
