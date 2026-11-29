// Admin podle tohoto souboru pozná, že se uložená změna už dostala na web.
// GitHub Actions při sestavení nastaví GITHUB_SHA na právě nasazovaný commit.
export function GET() {
  return new Response(
    JSON.stringify({
      commit: process.env.GITHUB_SHA ?? "local",
      built: new Date().toISOString(),
    }),
    { headers: { "Content-Type": "application/json" } },
  );
}
