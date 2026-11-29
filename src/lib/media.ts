// Fotky jsou v datech uložené jako "/images/xy.jpg" (bez base cesty webu).
// Tady se jim doplní base, aby fungovaly na testovací adrese i na vlastní doméně.
// Starší data mohou mít base už v cestě, proto ji nepřidáváme dvakrát.
export function mediaPath(path: string): string {
  if (!path) return "";
  const prefix = import.meta.env.BASE_URL.replace(/\/+$/, "") + "/";
  return path.startsWith(prefix) ? path : prefix + path.replace(/^\/+/, "");
}
