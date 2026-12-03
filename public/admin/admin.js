/*
 * Webyss Admin – jednoduchá správa obsahu webu.
 *
 * Správa webu běží přímo na stránce webu (src/pages/admin/index.astro): klient klepne na
 * text nebo fotku a upraví je. Místa k úpravě označují atributy data-cms-* v šabloně.
 * Bez build kroku a bez závislostí. Obsah webu je v JSON souborech (src/data/*.json),
 * fotky v public/images. Přihlášení: DecapBridge (PKCE), zápis: DecapBridge git gateway
 * (stejné GitHub API, jaké používá Decap CMS). Každé uložení = jeden commit,
 * GitHub Actions pak web sestaví a nasadí; admin čeká na /version.json, dokud se nová
 * verze neobjeví na webu.
 */
(() => {
  "use strict";

  const CFG = window.WEBYSS;
  const SITE_ROOT = new URL("../", location.href);
  const FILES = ["gallery", "home", "about", "services", "contact"];
  const SECTION = { gallery: "Fotky", home: "Úvod", about: "O mně", services: "Služby", contact: "Kontakt" };
  const ANCHOR = { gallery: "#realizace", home: "#uvod", about: "#o-mne", services: "#sluzby", contact: "#kontakt" };
  const AUTH_KEY = "webyss-auth";
  const DRAFT_KEY = "webyss-draft-v1";
  const PKCE_KEY = "webyss-pkce";
  const MAX_SIDE = 2000;
  const JPEG_QUALITY = 0.82;

  const state = {
    user: null,
    data: {},      // aktuální (upravovaný) obsah
    orig: {},      // obsah tak, jak je uložený v GitHubu (JSON string)
    shas: {},      // git blob SHA souborů v GitHubu
    pending: new Map(), // nové fotky čekající na uložení: "/images/x.jpg" -> { blob, url }
    local: new Map(),   // náhledy fotek, které ještě nejsou na webu: path -> { url }
    publish: null,
    saving: false,
  };

  // ------------------------------------------------------------------ utility

  let uidCounter = 0;
  const uid = () => "f" + (++uidCounter);

  function h(tag, props, ...children) {
    const el = document.createElement(tag);
    if (props) {
      for (const [k, v] of Object.entries(props)) {
        if (v == null || v === false) continue;
        if (k === "class") el.className = v;
        else if (k === "value") el.value = v;
        else if (k === "html") el.innerHTML = v;
        else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2).toLowerCase(), v);
        else el.setAttribute(k, v === true ? "" : String(v));
      }
    }
    for (const c of children.flat(Infinity)) {
      if (c == null || c === false) continue;
      el.append(c instanceof Node ? c : String(c));
    }
    return el;
  }

  const ICONS = {
    back: '<path d="M15 18l-6-6 6-6"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
    left: '<path d="M15 18l-6-6 6-6"/>',
    right: '<path d="M9 6l6 6-6 6"/>',
    up: '<path d="M6 15l6-6 6 6"/>',
    down: '<path d="M6 9l6 6 6-6"/>',
    check: '<path d="M5 12l5 5L20 7"/>',
    ext: '<path d="M14 4h6v6M10 14L20 4M19 13v7H4V5h7"/>',
    camera: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
    images: '<rect x="3" y="3" width="15" height="15" rx="3"/><path d="M5 15l4-4 4 4 2-2 3 3"/><path d="M8 21h10a3 3 0 003-3V8"/>',
    type: '<path d="M4 7V5h16v2M12 5v14M8 19h8"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0116 0"/>',
    tools: '<path d="M14 6l4 4M8 12l8-8 4 4-8 8M5 21l-2-2 8-8 2 2-8 8z"/>',
    phone: '<path d="M21 16.5v3a2 2 0 01-2.2 2A19 19 0 012.5 5.2 2 2 0 014.5 3h3a2 2 0 012 1.7l.5 2.8a2 2 0 01-.6 1.8L8 10.7a16 16 0 006.3 6.3l1.4-1.4a2 2 0 011.8-.6l2.8.5a2 2 0 011.7 2z"/>',
    logout: '<path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10"/>',
    alert: '<path d="M12 9v4M12 16.5v.5"/><path d="M10.3 4.3L2.6 18a2 2 0 001.7 3h15.4a2 2 0 001.7-3L13.7 4.3a2 2 0 00-3.4 0z"/>',
    star: '<path d="M12 4l2.4 5 5.6.8-4 3.9.9 5.5L12 16.6 7.1 19.2 8 13.7 4 9.8 9.6 9z"/>',
    gallerypick: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    pencil: '<path d="M4 20h4L19 9l-4-4L4 16v4z"/><path d="M13.5 6.5l4 4"/>',
    menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/>',
    help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 114 2c-.9.6-1.5 1.1-1.5 2.2M12 17v.5"/>',
    undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h10a6 6 0 010 12h-3"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>',
  };
  function icon(name, cls = "") {
    const s = h("span", { class: "ico " + cls, "aria-hidden": "true" });
    s.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + ICONS[name] + "</svg>";
    return s;
  }

  function utf8ToB64(str) {
    const bytes = new TextEncoder().encode(str);
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }
  function b64ToBytes(b64) {
    const bin = atob(String(b64).replace(/\s/g, ""));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }
  const b64ToUtf8 = b64 => new TextDecoder().decode(b64ToBytes(b64));
  function blobToB64(blob) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result).split(",")[1]);
      r.onerror = () => reject(r.error);
      r.readAsDataURL(blob);
    });
  }
  function randomString(len) {
    const chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-.";
    return Array.from(crypto.getRandomValues(new Uint8Array(len)), v => chars[v % chars.length]).join("");
  }
  async function sha256b64url(text) {
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
    return btoa(String.fromCharCode(...new Uint8Array(digest))).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
  }
  const clone = v => JSON.parse(JSON.stringify(v));
  const plural = (n, one, few, many) => n === 1 ? one : (n >= 2 && n <= 4 ? few : many);

  // ------------------------------------------------------------------ přihlášení

  class AuthError extends Error {}
  class NetError extends Error {}
  class ConflictError extends Error {}

  const auth = {
    redirectUri() {
      let p = location.pathname;
      if (p.endsWith("/")) p += "index.html";
      return location.origin + p;
    },
    url(path) { return CFG.auth.base.replace(/\/+$/, "") + path; },
    load() {
      try { return JSON.parse(localStorage.getItem(AUTH_KEY) || "null"); } catch { return null; }
    },
    clear() { try { localStorage.removeItem(AUTH_KEY); } catch {} },
    claims(token) {
      try {
        const part = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
        return JSON.parse(b64ToUtf8(part + "=".repeat((4 - part.length % 4) % 4)));
      } catch { return {}; }
    },
    save(data) {
      const c = this.claims(data.access_token);
      const exp = c.exp ? c.exp * 1000 : (data.expires_in ? Date.now() + data.expires_in * 1000 : null);
      localStorage.setItem(AUTH_KEY, JSON.stringify({ token: data.access_token, refresh: data.refresh_token || null, exp }));
    },
    async login() {
      const verifier = randomString(96);
      const nonce = randomString(24);
      sessionStorage.setItem(PKCE_KEY, JSON.stringify({ verifier, nonce, back: location.hash }));
      const u = new URL(this.url(CFG.auth.authorize));
      u.searchParams.set("client_id", CFG.auth.clientId || "");
      u.searchParams.set("redirect_uri", this.redirectUri());
      u.searchParams.set("response_type", "code");
      u.searchParams.set("scope", "openid email");
      u.searchParams.set("state", JSON.stringify({ auth_type: "pkce", nonce }));
      u.searchParams.set("code_challenge_method", "S256");
      u.searchParams.set("code_challenge", await sha256b64url(verifier));
      location.assign(u.href);
    },
    async completeIfReturning() {
      const params = new URLSearchParams(location.search);
      if (!params.has("code") && !params.has("error")) return false;
      let saved = null;
      try { saved = JSON.parse(sessionStorage.getItem(PKCE_KEY) || "null"); } catch {}
      sessionStorage.removeItem(PKCE_KEY);
      history.replaceState(null, "", location.pathname + (saved && saved.back ? saved.back : ""));
      if (params.has("error")) throw new Error(params.get("error_description") || params.get("error"));
      let nonce = null;
      const rawState = params.get("state") || "";
      try { nonce = JSON.parse(rawState).nonce; } catch {
        try { nonce = JSON.parse(rawState.replace(/\\"/g, '"')).nonce; } catch {}
      }
      if (!saved || !nonce || nonce !== saved.nonce) throw new Error("Přihlášení se nepodařilo dokončit. Zkuste to prosím znovu.");
      const data = await this.tokenRequest({
        client_id: CFG.auth.clientId || "",
        code: params.get("code"),
        grant_type: "authorization_code",
        redirect_uri: this.redirectUri(),
        code_verifier: saved.verifier,
      });
      this.save(data);
      return true;
    },
    async tokenRequest(body) {
      let res;
      try {
        res = await fetch(this.url(CFG.auth.token), {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded; charset=utf-8" },
          body: new URLSearchParams(body).toString(),
        });
      } catch { throw new NetError("Nepodařilo se spojit s přihlašovací službou."); }
      let data = {};
      try { data = await res.json(); } catch {}
      if (!res.ok || data.error || !data.access_token) {
        throw new Error(data.error_description || data.error || "Přihlášení se nepodařilo (" + res.status + ").");
      }
      return data;
    },
    refreshing: null,
    async token() {
      const a = this.load();
      if (!a || !a.token) throw new AuthError("");
      if (a.exp && a.exp - Date.now() < 60_000) {
        if (!a.refresh) { this.clear(); throw new AuthError("expired"); }
        if (!this.refreshing) {
          this.refreshing = this.tokenRequest({
            client_id: CFG.auth.clientId || "",
            grant_type: "refresh_token",
            redirect_uri: this.redirectUri(),
            refresh_token: a.refresh,
          }).then(d => {
            if (!d.refresh_token) d.refresh_token = a.refresh;
            this.save(d);
            return d.access_token;
          }).catch(() => { this.clear(); throw new AuthError("expired"); })
            .finally(() => { this.refreshing = null; });
        }
        return this.refreshing;
      }
      return a.token;
    },
    user() {
      const a = this.load();
      if (!a) return null;
      const c = this.claims(a.token);
      const first = c.first_name || c.given_name || "";
      const last = c.last_name || c.family_name || "";
      const email = c.email || "";
      return { first, name: [first, last].filter(Boolean).join(" ") || c.name || email.split("@")[0] || "Správce", email };
    },
  };

  // ------------------------------------------------------------------ GitHub přes DecapBridge

  async function gh(path, { method = "GET", body, cache = "no-store" } = {}) {
    const token = await auth.token();
    let res;
    try {
      res = await fetch(CFG.gateway.replace(/\/+$/, "") + "/github" + path, {
        method,
        cache,
        headers: { Authorization: "Bearer " + token, "Content-Type": "application/json; charset=utf-8" },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch { throw new NetError("Nepodařilo se spojit se serverem. Zkontrolujte připojení k internetu."); }
    if (res.status === 401) { auth.clear(); throw new AuthError("expired"); }
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    if (!res.ok) {
      const err = new Error((data && data.message) || ("Chyba serveru " + res.status));
      err.status = res.status;
      throw err;
    }
    return data;
  }

  const repo = {
    async head() {
      const b = await gh("/branches/" + encodeURIComponent(CFG.branch));
      return { commit: b.commit.sha, tree: b.commit.commit.tree.sha };
    },
    async listDir(dir, ref) {
      const t = await gh("/git/trees/" + ref + ":" + encodeURIComponent(dir));
      return (t.tree || []).filter(e => e.type === "blob");
    },
    async blob(sha) {
      return (await gh("/git/blobs/" + sha, { cache: "force-cache" })).content;
    },
    async createBlob(b64) {
      return (await gh("/git/blobs", { method: "POST", body: { content: b64, encoding: "base64" } })).sha;
    },
  };

  let mediaListPromise = null;
  function mediaList() {
    if (!mediaListPromise) {
      mediaListPromise = repo.head()
        .then(head => repo.listDir(CFG.mediaDir, head.commit))
        .catch(e => { mediaListPromise = null; throw e; });
    }
    return mediaListPromise;
  }

  async function loadAll() {
    const head = await repo.head();
    const entries = await repo.listDir(CFG.dataDir, head.commit);
    await Promise.all(FILES.map(async name => {
      const e = entries.find(x => x.path === name + ".json");
      if (!e) throw new Error("V repozitáři chybí soubor " + CFG.dataDir + "/" + name + ".json.");
      const data = JSON.parse(b64ToUtf8(await repo.blob(e.sha)));
      state.data[name] = data;
      state.orig[name] = JSON.stringify(data);
      state.shas[name] = e.sha;
    }));
  }

  // ------------------------------------------------------------------ rozpracované změny (přežijí obnovení stránky)

  const idb = {
    db: null,
    open() {
      if (!this.db) {
        this.db = new Promise((resolve, reject) => {
          const r = indexedDB.open("webyss-admin", 1);
          r.onupgradeneeded = () => r.result.createObjectStore("pending");
          r.onsuccess = () => resolve(r.result);
          r.onerror = () => reject(r.error);
        });
      }
      return this.db;
    },
    async run(mode, fn) {
      const db = await this.open();
      return new Promise((resolve, reject) => {
        const tx = db.transaction("pending", mode);
        const req = fn(tx.objectStore("pending"));
        tx.oncomplete = () => resolve(req && req.result);
        tx.onerror = () => reject(tx.error);
      });
    },
    put(k, v) { return this.run("readwrite", s => s.put(v, k)).catch(() => {}); },
    get(k) { return this.run("readonly", s => s.get(k)).catch(() => null); },
    clear() { return this.run("readwrite", s => s.clear()).catch(() => {}); },
  };

  const isDirty = name => JSON.stringify(state.data[name]) !== state.orig[name];
  const dirtyFiles = () => FILES.filter(isDirty);

  let draftTimer = null;
  function saveDraftSoon() {
    clearTimeout(draftTimer);
    draftTimer = setTimeout(saveDraft, 300);
  }
  function saveDraft() {
    const dirty = dirtyFiles();
    try {
      if (!dirty.length) { localStorage.removeItem(DRAFT_KEY); return; }
      const draft = { shas: {}, data: {}, pending: [...state.pending.keys()] };
      for (const n of dirty) { draft.shas[n] = state.shas[n]; draft.data[n] = state.data[n]; }
      localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
    } catch {}
  }
  function clearDraft() {
    try { localStorage.removeItem(DRAFT_KEY); } catch {}
    idb.clear();
  }
  async function restoreDraft() {
    let draft = null;
    try { draft = JSON.parse(localStorage.getItem(DRAFT_KEY) || "null"); } catch {}
    if (!draft || !draft.data) return false;
    const names = Object.keys(draft.data).filter(n => FILES.includes(n));
    if (!names.length || names.some(n => draft.shas[n] !== state.shas[n])) {
      clearDraft();
      return false;
    }
    for (const path of draft.pending || []) {
      const blob = await idb.get(path);
      if (blob) state.pending.set(path, { blob, url: URL.createObjectURL(blob) });
    }
    for (const n of names) state.data[n] = draft.data[n];
    return dirtyFiles().length > 0;
  }

  // ------------------------------------------------------------------ fotky

  function relPath(path) {
    path = String(path || "");
    if (path.startsWith(SITE_ROOT.pathname)) return path.slice(SITE_ROOT.pathname.length);
    return path.replace(/^\/+/, "");
  }
  function imageSrc(path) {
    const p = state.pending.get(path) || state.local.get(path);
    if (p) return p.url;
    return new URL(relPath(path), SITE_ROOT).href;
  }
  function imgEl(path, alt = "", cls = "") {
    const img = h("img", { src: imageSrc(path), alt, class: cls, loading: "lazy", decoding: "async" });
    img.addEventListener("error", () => imageFallback(img, path), { once: true });
    return img;
  }
  // Fotka je uložená v GitHubu, ale web se ještě nenasadil: načteme ji přímo z repozitáře.
  async function imageFallback(img, path) {
    try {
      const name = relPath(path).split("/").pop();
      const entry = (await mediaList()).find(e => e.path === name);
      if (!entry) throw new Error("missing");
      const ext = name.split(".").pop().toLowerCase();
      const type = ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg";
      const url = URL.createObjectURL(new Blob([b64ToBytes(await repo.blob(entry.sha))], { type }));
      state.local.set(path, { url });
      img.src = url;
    } catch {
      img.classList.add("is-broken");
      img.alt = "Fotku se nepodařilo načíst";
    }
  }

  async function decodeImage(file) {
    if (window.createImageBitmap) {
      try { return await createImageBitmap(file, { imageOrientation: "from-image" }); } catch {}
    }
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.src = url;
      await img.decode();
      return img;
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
  }
  async function prepareImage(file) {
    let src;
    try { src = await decodeImage(file); } catch {
      throw new Error("Fotku „" + file.name + "“ se nepodařilo otevřít. Zkuste vybrat jinou.");
    }
    const w0 = src.width || src.naturalWidth, h0 = src.height || src.naturalHeight;
    const scale = Math.min(1, MAX_SIDE / Math.max(w0, h0));
    const w = Math.round(w0 * scale), hgt = Math.round(h0 * scale);
    const canvas = document.createElement("canvas");
    canvas.width = w; canvas.height = hgt;
    const ctx = canvas.getContext("2d");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(src, 0, 0, w, hgt);
    if (src.close) src.close();
    const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", JPEG_QUALITY));
    canvas.width = canvas.height = 0;
    if (!blob) throw new Error("Fotku „" + file.name + "“ se nepodařilo upravit.");
    return blob;
  }
  function newImagePath() {
    const d = new Date();
    const p = n => String(n).padStart(2, "0");
    const stamp = d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + "-" + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
    return CFG.mediaUrl.replace(/\/+$/, "") + "/foto-" + stamp + "-" + randomString(4).replace(/[-.]/g, "x").toLowerCase() + ".jpg";
  }
  async function addImageFile(file) {
    const blob = await prepareImage(file);
    const path = newImagePath();
    state.pending.set(path, { blob, url: URL.createObjectURL(blob) });
    idb.put(path, blob);
    return path;
  }
  function filePicker({ multiple = false, onFiles }) {
    const input = h("input", { type: "file", accept: "image/*", class: "visually-hidden", tabindex: "-1" });
    if (multiple) input.multiple = true;
    input.addEventListener("change", () => {
      const files = [...input.files];
      input.value = "";
      if (files.length) onFiles(files);
    });
    return input;
  }

  function usedImagePaths() {
    const used = new Set();
    const d = state.data;
    (d.gallery.images || []).forEach(p => used.add(p));
    used.add(d.home.image); used.add(d.about.image);
    (d.services.items || []).forEach(s => used.add(s.image));
    return used;
  }

  // ------------------------------------------------------------------ uložení

  function validate() {
    const d = state.data, problems = [];
    if (!String(d.home.title_line_1 || "").trim()) problems.push(["home", "Úvod: chybí hlavní nadpis."]);
    if (!d.home.image) problems.push(["home", "Úvod: chybí hlavní fotka."]);
    if (!d.about.image) problems.push(["about", "O mně: chybí fotka."]);
    (d.services.items || []).forEach((s, i) => {
      if (!String(s.title || "").trim()) problems.push(["services", "Služby: služba č. " + (i + 1) + " nemá název."]);
      if (!s.image) problems.push(["services", "Služby: služba „" + (s.title || i + 1) + "“ nemá fotku."]);
    });
    const digits = String(d.contact.phone_display || "").replace(/\D/g, "");
    if (digits.length < 9) problems.push(["contact", "Kontakt: telefonní číslo vypadá neúplně."]);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(d.contact.email || "").trim())) problems.push(["contact", "Kontakt: e-mail není ve správném tvaru."]);
    return problems;
  }

  function normalizeBeforeSave() {
    const d = state.data;
    const trimList = list => (list || []).map(s => String(s).trim()).filter(Boolean);
    d.about.paragraphs = trimList(d.about.paragraphs);
    (d.services.items || []).forEach(s => { s.highlights = trimList(s.highlights); });
    d.gallery.images = (d.gallery.images || []).filter(Boolean);
    d.contact.email = String(d.contact.email || "").trim();
  }

  async function saveAll(progress) {
    normalizeBeforeSave();
    const dirty = dirtyFiles();
    if (!dirty.length) return null;
    progress("Kontroluji aktuální verzi webu…");
    const head = await repo.head();
    const entries = await repo.listDir(CFG.dataDir, head.commit);
    const changedMeanwhile = dirty.filter(n => {
      const e = entries.find(x => x.path === n + ".json");
      return !e || e.sha !== state.shas[n];
    });
    if (changedMeanwhile.length) throw new ConflictError(changedMeanwhile.map(n => SECTION[n]).join(", "));

    const used = usedImagePaths();
    const uploads = [...state.pending.entries()].filter(([p]) => used.has(p));
    const tree = [];
    let i = 0;
    for (const [path, item] of uploads) {
      i++;
      progress(uploads.length > 1 ? "Nahrávám fotky (" + i + " z " + uploads.length + ")…" : "Nahrávám fotku…");
      const sha = await repo.createBlob(await blobToB64(item.blob));
      tree.push({ path: CFG.mediaDir + "/" + path.split("/").pop(), mode: "100644", type: "blob", sha });
    }
    progress("Ukládám texty…");
    const newShas = {};
    for (const n of dirty) {
      const sha = await repo.createBlob(utf8ToB64(JSON.stringify(state.data[n], null, 2) + "\n"));
      newShas[n] = sha;
      tree.push({ path: CFG.dataDir + "/" + n + ".json", mode: "100644", type: "blob", sha });
    }
    progress("Zveřejňuji…");
    const newTree = await gh("/git/trees", { method: "POST", body: { base_tree: head.tree, tree } });
    const user = state.user || {};
    const commitBody = {
      message: "Webyss Admin: " + dirty.map(n => SECTION[n]).join(", ") + (user.name ? " – " + user.name : ""),
      tree: newTree.sha,
      parents: [head.commit],
    };
    if (user.email) commitBody.author = { name: user.name, email: user.email, date: new Date().toISOString() };
    const commit = await gh("/git/commits", { method: "POST", body: commitBody });
    try {
      await gh("/git/refs/heads/" + encodeURIComponent(CFG.branch), { method: "PATCH", body: { sha: commit.sha, force: false } });
    } catch (e) {
      if (e.status === 422) throw new ConflictError("");
      throw e;
    }

    for (const n of dirty) { state.orig[n] = JSON.stringify(state.data[n]); state.shas[n] = newShas[n]; }
    for (const [path, item] of uploads) { state.local.set(path, { url: item.url }); state.pending.delete(path); }
    for (const [path, item] of state.pending) URL.revokeObjectURL(item.url);
    state.pending.clear();
    mediaListPromise = null;
    clearDraft();
    return commit.sha;
  }

  function discardAll() {
    for (const n of FILES) state.data[n] = JSON.parse(state.orig[n]);
    for (const [, item] of state.pending) URL.revokeObjectURL(item.url);
    state.pending.clear();
    clearDraft();
  }

  // ------------------------------------------------------------------ nasazení na web

  function watchDeploy(sha) {
    state.publish = { status: "building", sha, started: Date.now() };
    renderStatus();
    const tick = async () => {
      if (!state.publish || state.publish.sha !== sha) return;
      try {
        const r = await fetch(new URL("version.json?t=" + Date.now(), SITE_ROOT), { cache: "no-store" });
        if (r.ok) {
          const v = await r.json();
          if (v.commit === sha) {
            state.publish.status = "done";
            renderStatus();
            return;
          }
        }
      } catch {}
      if (Date.now() - state.publish.started > 8 * 60_000) {
        state.publish.status = "slow";
        renderStatus();
        return;
      }
      setTimeout(tick, 6000);
    };
    setTimeout(tick, 20_000);
  }

  // ------------------------------------------------------------------ společné části UI

  function toast(message, kind = "") {
    const t = h("div", { class: "cms-ui toast " + kind, role: "status" }, kind === "ok" ? icon("check") : null, message);
    document.body.append(t);
    requestAnimationFrame(() => t.classList.add("is-in"));
    setTimeout(() => { t.classList.remove("is-in"); setTimeout(() => t.remove(), 300); }, 3600);
  }

  // Spodní panel (sheet). Vrací { close, box }.
  function sheet({ title, text, content, actions = [], dismissable = true, onClose, top = false }) {
    const backdrop = h("div", { class: "cms-ui sheet-backdrop" + (top ? " is-top" : "") });
    let closed = false;
    const close = () => {
      if (closed) return;
      closed = true;
      backdrop.classList.remove("is-in");
      document.removeEventListener("keydown", onKey);
      setTimeout(() => backdrop.remove(), 250);
      if (onClose) onClose();
    };
    const onKey = e => { if (e.key === "Escape" && dismissable) close(); };
    const box = h("div", { class: "sheet", role: "dialog", "aria-modal": "true", "aria-label": title || "" },
      h("div", { class: "sheet-head" },
        h("h2", { class: "sheet-title" }, title || ""),
        dismissable && h("button", { class: "sheet-close", type: "button", "aria-label": "Zavřít", onClick: () => close() }, icon("close"))),
      text && h("p", { class: "sheet-text" }, text),
      content,
      actions.length && h("div", { class: "sheet-actions" }, actions.map(a =>
        h("button", { class: "btn " + (a.kind || "btn-ghost"), type: "button", onClick: () => { if (a.onClick) a.onClick(); close(); } }, a.label))));
    backdrop.append(box);
    if (dismissable) backdrop.addEventListener("click", e => { if (e.target === backdrop) close(); });
    document.addEventListener("keydown", onKey);
    document.body.append(backdrop);
    requestAnimationFrame(() => backdrop.classList.add("is-in"));
    return { close, box };
  }
  function ask({ title, text, ok, cancel = "Zpět", danger = false }) {
    return new Promise(resolve => {
      let done = false;
      const answer = v => { if (!done) { done = true; resolve(v); } };
      sheet({
        title, text,
        onClose: () => answer(false),
        actions: [
          { label: ok, kind: danger ? "btn-danger" : "btn-primary", onClick: () => answer(true) },
          { label: cancel, kind: "btn-ghost", onClick: () => answer(false) },
        ],
      });
    });
  }

  function chooseExisting(onPick) {
    const grid = h("div", { class: "pick-grid" }, h("div", { class: "pick-loading" }, h("span", { class: "spinner" }), "Načítám fotky…"));
    const s = sheet({ title: "Vyberte fotku", text: "Fotky, které už jsou na webu nahrané.", content: grid, actions: [{ label: "Zavřít" }] });
    const pendingPaths = [...state.pending.keys()];
    mediaList().then(list => {
      const base = CFG.mediaUrl.replace(/\/+$/, "") + "/";
      const paths = [...new Set([...pendingPaths, ...list.filter(e => /\.(jpe?g|png|webp|avif|gif)$/i.test(e.path)).map(e => base + e.path)])];
      grid.replaceChildren(...paths.map(p => h("button", { class: "pick-item", type: "button", onClick: () => { s.close(); onPick(p); } }, imgEl(p))));
    }).catch(() => grid.replaceChildren(h("p", { class: "sheet-text" }, "Fotky se nepodařilo načíst.")));
  }

  function autosize(t) { t.style.height = "auto"; t.style.height = t.scrollHeight + 2 + "px"; }

  // ------------------------------------------------------------------ vazba obsahu na stránku (atributy data-cms-*)

  const PLACEHOLDER_IMG = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><rect width="100%" height="100%" fill="#e7e1d8"/>' +
    '<text x="50%" y="50%" font-family="sans-serif" font-size="38" fill="#8a7f73" text-anchor="middle" dominant-baseline="middle">Klepněte a vyberte fotku</text></svg>');

  let editing = false;

  const getAt = path => path.split(".").reduce((o, k) => (o == null ? undefined : o[k]), state.data);
  function setAt(path, value) {
    const keys = path.split(".");
    const last = keys.pop();
    const parent = getAt(keys.join("."));
    if (parent != null) parent[last] = value;
  }
  const absPath = (attr, base) => attr === "." ? base : attr.startsWith(".") ? base + attr : attr;
  const ownedBy = (el, scopeItem) => el.closest("[data-cms-item]") === scopeItem;
  function within(scope, sel) {
    const list = [...scope.querySelectorAll(sel)];
    if (scope.matches && scope.matches(sel)) list.unshift(scope);
    return list;
  }
  const digits = v => String(v || "").replace(/\D/g, "");

  // Přestaví seznamy (fotky, služby, odstavce…) podle dat a přiřadí každému prvku cestu v datech.
  function renderScope(scope, base, scopeItem) {
    for (const list of within(scope, "[data-cms-list]").filter(el => ownedBy(el, scopeItem))) {
      const path = absPath(list.dataset.cmsList, base);
      list.dataset.cmsPath = path;
      const arr = Array.isArray(getAt(path)) ? getAt(path) : [];
      const proto = list.querySelector(":scope > template[data-cms-proto]");
      if (!proto) continue;
      list.querySelectorAll(":scope > [data-cms-item]").forEach(n => n.remove());
      arr.forEach((_, i) => {
        const node = proto.content.firstElementChild.cloneNode(true);
        node.dataset.cmsItemPath = path + "." + i;
        node.dataset.index = String(i);
        list.insertBefore(node, proto);
        renderScope(node, path + "." + i, node);
      });
    }
    const bind = (sel, attr, key = "cmsPath") => {
      for (const el of within(scope, sel).filter(el => ownedBy(el, scopeItem))) el.dataset[key] = absPath(el.dataset[attr], base);
    };
    bind("[data-cms-text]", "cmsText");
    bind("[data-cms-img]", "cmsImg");
    bind("[data-cms-tel]", "cmsTel", "cmsLink");
    bind("[data-cms-wa]", "cmsWa", "cmsLink");
    bind("[data-cms-mailto]", "cmsMailto", "cmsLink");
  }

  function setImg(img, path) {
    if (!path) {
      img.onerror = null;
      img.src = PLACEHOLDER_IMG;
      img.dataset.empty = "1";
      return;
    }
    delete img.dataset.empty;
    const src = imageSrc(path);
    if (img.getAttribute("src") !== src) {
      img.onerror = () => { img.onerror = null; imageFallback(img, path); };
      img.src = src;
    }
  }

  function paintValues(filterPath) {
    const match = el => !filterPath || el.dataset.cmsPath === filterPath || el.dataset.cmsLink === filterPath;
    for (const el of document.querySelectorAll("[data-cms-text][data-cms-path]")) {
      if (!match(el)) continue;
      const v = getAt(el.dataset.cmsPath);
      el.textContent = v == null ? "" : String(v);
    }
    for (const img of document.querySelectorAll("img[data-cms-img][data-cms-path]")) {
      if (match(img)) setImg(img, getAt(img.dataset.cmsPath));
    }
    for (const a of document.querySelectorAll("[data-cms-link]")) {
      if (!match(a)) continue;
      const v = getAt(a.dataset.cmsLink);
      if (a.hasAttribute("data-cms-tel")) a.href = "tel:" + String(v || "").replace(/[^+\d]/g, "");
      else if (a.hasAttribute("data-cms-wa")) a.href = "https://wa.me/" + digits(v);
      else if (a.hasAttribute("data-cms-mailto")) a.href = "mailto:" + String(v || "").trim();
    }
    if (!filterPath || filterPath === "home.seo_title") document.title = "Správa webu · " + (state.data.home.brand || CFG.siteName);
  }

  function fullRender() {
    renderScope(document.body, "", null);
    paintValues();
    decorate();
  }

  // Tlačítka a štítky správy webu vložené přímo do stránky.
  function decorate() {
    document.querySelectorAll(".cms-inline").forEach(n => n.remove());
    if (!editing) return;

    for (const area of document.querySelectorAll("[data-cms-img-area]")) {
      const img = area.querySelector("img[data-cms-img][data-cms-path]");
      if (!img) continue;
      const item = area.closest("[data-cms-gallery] > [data-cms-item]");
      if (item) {
        const i = Number(item.dataset.index);
        const isNew = state.pending.has(getAt(img.dataset.cmsPath));
        item.classList.toggle("cms-new", isNew);
        area.append(h("span", { class: "cms-inline cms-num" }, String(i + 1)));
        if (isNew) area.append(h("span", { class: "cms-inline cms-new-tag" }, "Nová"));
        area.append(h("button", { class: "cms-inline cms-photo-badge is-small", type: "button", "aria-label": "Upravit fotku " + (i + 1), onClick: () => editImage(img) }, icon("pencil")));
      } else {
        area.append(h("button", { class: "cms-inline cms-photo-badge", type: "button", onClick: () => editImage(img) }, icon("camera"), "Změnit fotku"));
      }
    }

    for (const list of document.querySelectorAll("[data-cms-list][data-cms-path]")) {
      const path = list.dataset.cmsPath;
      if (list.hasAttribute("data-cms-gallery")) {
        const picker = filePicker({ multiple: true, onFiles: addGalleryPhotos });
        list.before(h("div", { class: "cms-inline cms-gallery-add" },
          h("button", { class: "btn btn-primary btn-big", type: "button", onClick: () => picker.click() }, icon("camera"), "Přidat fotky z realizace"),
          h("p", null, "Na fotku klepněte, když ji chcete posunout nebo odebrat."),
          picker));
        continue;
      }
      if (list.dataset.cmsAdd) {
        list.after(h("div", { class: "cms-inline cms-add-wrap" },
          h("button", { class: "cms-add", type: "button", onClick: () => addListItem(list) }, icon("plus"), list.dataset.cmsAdd)));
      }
    }

    for (const card of document.querySelectorAll('[data-cms-list="services.items"] > [data-cms-item]')) {
      const i = Number(card.dataset.index);
      const items = state.data.services.items;
      const move = to => { const [x] = items.splice(i, 1); items.splice(to, 0, x); changed(); fullRender(); };
      const body = card.querySelector(".p-8") || card;
      body.append(h("div", { class: "cms-inline cms-item-tools" },
        h("button", { class: "icon-btn", type: "button", "aria-label": "Posunout dopředu", disabled: i === 0, onClick: () => move(i - 1) }, icon("left")),
        h("button", { class: "icon-btn", type: "button", "aria-label": "Posunout dozadu", disabled: i === items.length - 1, onClick: () => move(i + 1) }, icon("right")),
        h("button", { class: "btn btn-danger-soft btn-small", type: "button", onClick: async () => {
          const name = items[i].title || "služba " + (i + 1);
          if (await ask({ title: "Smazat službu „" + name + "“?", text: "Služba zmizí z webu, až změny uložíte.", ok: "Smazat službu", danger: true })) {
            items.splice(i, 1); changed(); fullRender();
          }
        } }, icon("trash"), "Smazat službu")));
    }

    document.querySelectorAll("#kontakt form").forEach(f => {
      f.setAttribute("inert", "");
      f.parentElement.classList.add("cms-form-demo");
    });
  }

  function addListItem(list) {
    const path = list.dataset.cmsPath;
    let arr = getAt(path);
    if (!Array.isArray(arr)) { arr = []; setAt(path, arr); }
    const blank = list.dataset.cmsNew ? JSON.parse(list.dataset.cmsNew) : "";
    arr.push(blank);
    changed();
    fullRender();
    // Seznam mohl být při překreslení nahrazen (např. body uvnitř karty služby) – najdeme ten aktuální.
    const fresh = [...document.querySelectorAll("[data-cms-list][data-cms-path]")].find(el => el.dataset.cmsPath === path) || list;
    const items = fresh.querySelectorAll(":scope > [data-cms-item]");
    const node = items[items.length - 1];
    if (!node) return;
    node.scrollIntoView({ behavior: "smooth", block: "center" });
    const text = node.matches("[data-cms-text]") ? node : node.querySelector("[data-cms-text][data-cms-path]");
    if (text) setTimeout(() => editText(text, { isNew: true }), 350);
  }

  // ------------------------------------------------------------------ úpravy po klepnutí

  function stop(e) { e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation(); }

  document.addEventListener("click", e => {
    if (!editing) return;
    const t = e.target;
    if (!(t instanceof Element)) return;
    if (t.closest(".cms-ui, .cms-inline")) return;
    const text = t.closest("[data-cms-text][data-cms-path]");
    if (text) { stop(e); editText(text); return; }
    const area = t.closest("[data-cms-img-area]");
    const img = area && area.querySelector("img[data-cms-img][data-cms-path]");
    if (img) { stop(e); editImage(img); return; }
    const link = t.closest("a[href]");
    if (link && !link.getAttribute("href").startsWith("#")) {
      stop(e);
      toast("Ve správě webu se odkazy neotevírají.");
    }
  }, true);

  function markEditing(el) {
    document.querySelectorAll(".cms-editing").forEach(n => n.classList.remove("cms-editing"));
    if (el) el.classList.add("cms-editing");
  }

  function keepVisibleBelow(box, el) {
    requestAnimationFrame(() => {
      const limit = box.getBoundingClientRect().bottom + 16;
      const r = el.getBoundingClientRect();
      if (r.top < limit || r.bottom > window.innerHeight - 40) window.scrollBy({ top: r.top - limit - 8, behavior: "smooth" });
    });
  }

  function listInfo(path) {
    const m = path.match(/^(.*)\.(\d+)$/);
    if (!m || !Array.isArray(getAt(m[1]))) return null;
    return { listPath: m[1], index: Number(m[2]) };
  }

  function editText(el, { isNew = false } = {}) {
    const path = el.dataset.cmsPath;
    const label = el.dataset.cmsLabel || "Text";
    const value = getAt(path) == null ? "" : String(getAt(path));
    const multiline = el.hasAttribute("data-cms-multiline") || value.length > 70;
    const type = el.dataset.cmsType;
    const input = multiline
      ? h("textarea", { rows: 3, class: "cms-input" })
      : h("input", { type: type === "email" ? "email" : type === "tel" ? "tel" : "text", class: "cms-input", inputmode: type === "tel" ? "tel" : null, autocomplete: "off" });
    input.value = value;
    input.addEventListener("input", () => {
      setAt(path, input.value);
      paintValues(path);
      if (multiline) autosize(input);
      changed();
    });
    input.addEventListener("keydown", e => { if (e.key === "Enter" && !multiline) { e.preventDefault(); s.close(); } });
    const deletable = el.dataset.cmsText === "." && listInfo(path);
    const hint = type === "tel" ? "Tlačítka Zavolat a WhatsApp se nastaví podle tohoto čísla."
      : type === "email" ? "Na tento e-mail chodí i poptávky z formuláře." : null;
    markEditing(el);
    const actions = [{ label: "Hotovo", kind: "btn-primary" }];
    if (deletable) {
      actions.push({ label: "Smazat " + label.toLowerCase(), kind: "btn-danger-soft", onClick: () => {
        const { listPath, index } = listInfo(path);
        getAt(listPath).splice(index, 1);
        changed();
        fullRender();
        toast("Smazáno.");
      } });
    }
    const s = sheet({
      top: true,
      title: (isNew ? "Nový text: " : "") + label,
      content: h("div", { class: "cms-field" }, hint && h("p", { class: "cms-hint" }, hint), input),
      actions,
      onClose: () => {
        markEditing(null);
        if (deletable && !String(getAt(path) || "").trim() && listInfo(path)) {
          const { listPath, index } = listInfo(path);
          getAt(listPath).splice(index, 1);
          changed();
          fullRender();
        }
      },
    });
    keepVisibleBelow(s.box, el);
    setTimeout(() => {
      input.focus();
      if (multiline) autosize(input);
      try { input.setSelectionRange(input.value.length, input.value.length); } catch {}
    }, 60);
  }

  function editImage(img) {
    const path = img.dataset.cmsPath;
    const label = img.dataset.cmsLabel || "Fotka";
    const galleryItem = img.closest("[data-cms-gallery] > [data-cms-item]");
    const preview = h("div", { class: "cms-photo-preview" });
    const paintPreview = () => preview.replaceChildren(getAt(path) ? imgEl(getAt(path), label) : h("div", { class: "cms-photo-empty" }, icon("camera"), "Zatím bez fotky"));
    paintPreview();
    let s = null;
    const setPhoto = newPath => {
      setAt(path, newPath);
      changed();
      paintValues(path);
      decorate();
      paintPreview();
      toast("Fotka vyměněna. Nezapomeňte uložit.");
    };
    const picker = filePicker({
      onFiles: async ([file]) => {
        preview.classList.add("is-busy");
        try { setPhoto(await addImageFile(file)); s.close(); }
        catch (e) { toast(e.message, "err"); }
        preview.classList.remove("is-busy");
      },
    });
    const buttons = [
      h("button", { class: "btn btn-primary", type: "button", onClick: () => picker.click() }, icon("camera"), galleryItem ? "Vyměnit za jinou fotku" : "Nahrát novou fotku"),
      h("button", { class: "btn btn-soft", type: "button", onClick: () => chooseExisting(p => { setPhoto(p); s.close(); }) }, icon("gallerypick"), "Vybrat z fotek na webu"),
    ];
    let extra = null;
    if (galleryItem) {
      const list = state.data.gallery.images;
      const i = Number(galleryItem.dataset.index);
      const move = to => { const [x] = list.splice(i, 1); list.splice(to, 0, x); changed(); fullRender(); s.close(); toast(to === 0 ? "Fotka je teď první." : "Fotka posunuta."); };
      extra = h("div", { class: "cms-photo-tools" },
        h("p", { class: "cms-hint" }, "Fotka " + (i + 1) + " z " + list.length + (i === 0 ? " – na webu je úplně první." : ".")),
        h("div", { class: "cms-row" },
          h("button", { class: "btn btn-ghost", type: "button", disabled: i === 0, onClick: () => move(i - 1) }, icon("left"), "Dopředu"),
          h("button", { class: "btn btn-ghost", type: "button", disabled: i === list.length - 1, onClick: () => move(i + 1) }, "Dozadu", icon("right"))),
        i > 1 && h("button", { class: "btn btn-ghost", type: "button", onClick: () => move(0) }, icon("star"), "Dát na první místo"),
        h("button", { class: "btn btn-danger-soft", type: "button", onClick: async () => {
          s.close();
          if (await ask({ title: "Odebrat fotku z webu?", text: "Fotka zmizí z galerie, až změny uložíte.", ok: "Odebrat fotku", danger: true })) {
            list.splice(i, 1); changed(); fullRender(); toast("Fotka odebrána. Nezapomeňte uložit.");
          }
        } }, icon("trash"), "Odebrat z galerie"));
    }
    markEditing(img.closest("[data-cms-img-area]"));
    s = sheet({
      title: galleryItem ? "Fotka z realizací" : label,
      content: h("div", { class: "cms-photo-sheet" }, preview, h("div", { class: "cms-stack" }, buttons, picker), extra),
      actions: [{ label: "Zavřít" }],
      onClose: () => markEditing(null),
    });
  }

  async function addGalleryPhotos(files) {
    const list = state.data.gallery.images;
    const busy = toastBusy(files.length > 1 ? "Připravuji fotky…" : "Připravuji fotku…");
    let added = 0;
    for (const [n, file] of files.entries()) {
      if (files.length > 1) busy.set("Připravuji fotky (" + (n + 1) + " z " + files.length + ")…");
      try {
        list.splice(added, 0, await addImageFile(file));
        added++;
      } catch (e) { toast(e.message, "err"); }
    }
    busy.done();
    if (!added) return;
    changed();
    fullRender();
    document.getElementById("realizace").scrollIntoView({ behavior: "smooth" });
    sheet({
      title: added === 1 ? "Fotka je přidaná" : added + " " + plural(added, "fotka přidána", "fotky přidány", "fotek přidáno"),
      text: "Nové fotky jsou v galerii označené jako „Nová“. Aby je viděli i ostatní, klepněte dole na Uložit na web.",
      actions: [
        { label: "Uložit na web", kind: "btn-primary", onClick: () => setTimeout(onSave, 250) },
        { label: "Ještě něco upravím" },
      ],
    });
  }

  function toastBusy(text) {
    const label = h("span", null, text);
    const t = h("div", { class: "cms-ui toast is-busy is-in", role: "status" }, h("span", { class: "spinner light" }), label);
    document.body.append(t);
    return { set: v => { label.textContent = v; }, done: () => t.remove() };
  }

  // ------------------------------------------------------------------ menu, formuláře bez místa na stránce

  function formField({ label, path, multiline = false, type = "text", hint }) {
    const input = multiline
      ? h("textarea", { rows: 3, class: "cms-input" })
      : h("input", { type, class: "cms-input", autocomplete: "off", inputmode: type === "tel" ? "tel" : null });
    input.value = getAt(path) == null ? "" : getAt(path);
    input.addEventListener("input", () => { setAt(path, input.value); paintValues(path); if (multiline) autosize(input); changed(); });
    if (multiline) setTimeout(() => autosize(input), 30);
    return h("label", { class: "cms-field" }, h("span", { class: "cms-label" }, label), hint && h("span", { class: "cms-hint" }, hint), input);
  }

  function openContactForm() {
    sheet({
      title: "Kontaktní údaje",
      content: h("div", { class: "cms-form" },
        formField({ label: "Telefon", path: "contact.phone_display", type: "tel", hint: "Podle něj se nastaví i tlačítka Zavolat a WhatsApp." }),
        formField({ label: "E-mail", path: "contact.email", type: "email", hint: "Sem chodí poptávky z formuláře." }),
        formField({ label: "Adresa", path: "contact.address" }),
        formField({ label: "IČO", path: "contact.ico" })),
      actions: [{ label: "Hotovo", kind: "btn-primary" }],
    });
  }

  function openSeoForm() {
    sheet({
      title: "Jak se web zobrazí v Googlu",
      text: "Titulek a krátký popis, které lidé uvidí ve výsledcích vyhledávání.",
      content: h("div", { class: "cms-form" },
        formField({ label: "Titulek", path: "home.seo_title" }),
        formField({ label: "Popis", path: "home.seo_description", multiline: true })),
      actions: [{ label: "Hotovo", kind: "btn-primary" }],
    });
  }

  function openHelp() {
    sheet({
      title: "Takhle upravíte svůj web",
      content: h("ol", { class: "cms-help" },
        h("li", null, h("span", { class: "cms-help-ico" }, icon("camera")), h("span", null, h("b", null, "Nové fotky"), " přidáte tlačítkem ", h("b", null, "Přidat fotky"), " dole.")),
        h("li", null, h("span", { class: "cms-help-ico" }, icon("pencil")), h("span", null, h("b", null, "Text nebo fotku"), " změníte tak, že na ni klepnete. Co jde upravit, má kolem sebe čárkovaný rámeček.")),
        h("li", null, h("span", { class: "cms-help-ico" }, icon("check")), h("span", null, "Nakonec klepněte na ", h("b", null, "Uložit na web"), ". Za 1–2 minuty to uvidí všichni."))),
      actions: [{ label: "Jdeme na to", kind: "btn-primary" }],
    });
  }

  function openMenu() {
    const dirty = dirtyFiles().length > 0;
    let s = null;
    const row = (ic, label, onClick, cls = "") => h("button", { class: "cms-menu-row " + cls, type: "button", onClick: () => { s.close(); onClick(); } }, icon(ic), h("span", null, label));
    s = sheet({
      title: "Možnosti",
      content: h("div", { class: "cms-menu" },
        row("phone", "Kontaktní údaje (telefon, e-mail)", openContactForm),
        row("search", "Jak se web zobrazí v Googlu", openSeoForm),
        row("help", "Jak upravovat web", openHelp),
        row("ext", "Otevřít web, jak ho vidí ostatní", () => window.open(SITE_ROOT.href, "_blank", "noopener")),
        dirty && row("undo", "Zahodit neuložené změny", onDiscard, "is-danger"),
        row("logout", "Odhlásit se", logout),
        h("p", { class: "cms-menu-user" }, CFG.isTest ? "Testovací verze · " : "", state.user ? (state.user.email || state.user.name) : "")),
      actions: [{ label: "Zavřít" }],
    });
  }

  // ------------------------------------------------------------------ spodní lišta a stav nasazení

  let bar = null, statusBar = null;

  function buildChrome() {
    document.querySelectorAll(".cms-chrome").forEach(n => n.remove());
    statusBar = h("div", { class: "cms-ui cms-chrome status-bar" });
    bar = h("div", { class: "cms-ui cms-chrome cms-bar" });
    document.body.append(statusBar, bar);
    document.body.classList.add("cms-on");
    renderSaveBar();
    renderStatus();
  }

  function changed() {
    saveDraftSoon();
    renderSaveBar();
  }

  function renderSaveBar() {
    if (!bar) return;
    const dirty = dirtyFiles();
    document.body.classList.toggle("has-changes", dirty.length > 0);
    const picker = filePicker({ multiple: true, onFiles: addGalleryPhotos });
    const menuBtn = h("button", { class: "icon-btn cms-bar-menu", type: "button", "aria-label": "Možnosti", onClick: openMenu }, icon("menu"));
    if (!dirty.length) {
      bar.replaceChildren(h("div", { class: "cms-bar-inner" },
        menuBtn,
        h("button", { class: "btn btn-primary cms-bar-main", type: "button", onClick: () => picker.click() }, icon("camera"), "Přidat fotky"),
        picker));
      return;
    }
    bar.replaceChildren(h("div", { class: "cms-bar-inner" },
      h("div", { class: "cms-bar-note" },
        h("span", null, h("span", { class: "dot" }), "Neuloženo: ", dirty.map(n => SECTION[n]).join(", ")),
        h("button", { class: "cms-link", type: "button", onClick: onDiscard }, "Zahodit")),
      menuBtn,
      h("button", { class: "icon-btn cms-bar-photo", type: "button", "aria-label": "Přidat fotky", onClick: () => picker.click() }, icon("camera")),
      h("button", { class: "btn btn-primary cms-bar-main", type: "button", onClick: onSave, disabled: state.saving }, icon("check"), "Uložit na web"),
      picker));
  }

  function renderStatus() {
    if (!statusBar) return;
    const p = state.publish;
    statusBar.className = "cms-ui cms-chrome status-bar";
    document.body.classList.toggle("has-status", !!p);
    if (!p) { statusBar.replaceChildren(); return; }
    statusBar.classList.add("is-in", "is-" + p.status);
    const close = h("button", { class: "status-close", type: "button", "aria-label": "Zavřít", onClick: () => { state.publish = null; renderStatus(); } }, "×");
    if (p.status === "building") {
      statusBar.replaceChildren(icon("check"), h("span", null, h("b", null, "Uloženo. "), "Na webu se to samo objeví do 1–2 minut. Nemusíte čekat, stránku můžete klidně zavřít."), close);
    } else if (p.status === "done") {
      statusBar.replaceChildren(icon("check"), h("span", null, "Hotovo, změny vidí všichni. ", h("a", { href: SITE_ROOT.href, target: "_blank", rel: "noopener" }, "Otevřít web")), close);
    } else {
      statusBar.replaceChildren(icon("clock"), h("span", null, "Uloženo, ale aktualizace webu trvá déle než obvykle. Zkontrolujte web za pár minut."), close);
    }
  }

  async function onDiscard() {
    const ok = await ask({ title: "Zahodit neuložené změny?", text: "Web se vrátí do stavu, v jakém je teď pro návštěvníky.", ok: "Zahodit změny", danger: true });
    if (!ok) return;
    discardAll();
    fullRender();
    renderSaveBar();
    toast("Změny jsou zahozené.");
  }

  async function onSave() {
    if (state.saving) return;
    const problems = validate();
    if (problems.length) {
      let s = null;
      const content = h("ul", { class: "problems" }, problems.map(([name, msg]) =>
        h("li", null, h("a", { href: ANCHOR[name], onClick: () => s && s.close() }, msg))));
      s = sheet({ title: "Ještě je potřeba doplnit", content, actions: [{ label: "Rozumím", kind: "btn-primary" }] });
      return;
    }
    state.saving = true;
    renderSaveBar();
    const label = h("p", { class: "sheet-text" }, "Ukládám…");
    const progressSheet = sheet({ title: "Ukládám změny", content: h("div", { class: "saving" }, h("span", { class: "spinner big" }), label), dismissable: false });
    try {
      const sha = await saveAll(msg => { label.textContent = msg; });
      progressSheet.close();
      state.saving = false;
      fullRender();
      renderSaveBar();
      if (sha) watchDeploy(sha);
    } catch (e) {
      progressSheet.close();
      state.saving = false;
      renderSaveBar();
      saveDraft();
      if (e instanceof AuthError) {
        sheet({
          title: "Přihlášení vypršelo",
          text: "Vaše změny zůstaly uložené v tomto zařízení. Po přihlášení je najdete zpátky a stačí znovu klepnout na Uložit.",
          actions: [{ label: "Přihlásit se znovu", kind: "btn-primary", onClick: () => auth.login() }],
          dismissable: false,
        });
      } else if (e instanceof ConflictError) {
        sheet({
          title: "Web mezitím upravil někdo jiný",
          text: "Aby se nic nepřepsalo, je potřeba načíst aktuální verzi. Vaše neuložené změny se tím zahodí.",
          actions: [
            { label: "Načíst aktuální verzi", kind: "btn-primary", onClick: () => { clearDraft(); location.reload(); } },
            { label: "Zatím ne" },
          ],
        });
      } else {
        sheet({
          title: "Uložení se nepovedlo",
          text: (e instanceof NetError ? e.message : "Něco se pokazilo: " + e.message) + " Změny zůstaly v tomto zařízení, zkuste to prosím znovu.",
          actions: [{ label: "Zkusit znovu", kind: "btn-primary", onClick: onSave }, { label: "Zavřít" }],
        });
      }
    }
  }

  async function logout() {
    if (dirtyFiles().length) {
      const ok = await ask({ title: "Odhlásit se?", text: "Máte neuložené změny. Zůstanou v tomto zařízení, dokud je neuložíte nebo nezahodíte.", ok: "Odhlásit se" });
      if (!ok) return;
    }
    auth.clear();
    editing = false;
    decorate();
    document.querySelectorAll(".cms-chrome").forEach(n => n.remove());
    bar = statusBar = null;
    document.body.classList.remove("cms-on", "has-changes", "has-status");
    renderLogin();
  }

  // ------------------------------------------------------------------ přihlášení, načítání, chyby (přes stránku)

  let overlay = null;
  function showOverlay(...children) {
    if (overlay) overlay.remove();
    overlay = h("div", { class: "cms-ui cms-overlay" }, h("div", { class: "cms-overlay-card" }, children));
    document.body.append(overlay);
    document.documentElement.classList.add("cms-locked");
  }
  function hideOverlay() {
    if (overlay) overlay.remove();
    overlay = null;
    document.documentElement.classList.remove("cms-locked");
  }
  const brand = () => h("div", { class: "brand" }, h("span", { class: "brand-mark" }, "W"), h("span", { class: "brand-name" }, "Webyss", h("b", null, " Admin")));

  function renderLogin(message = "") {
    showOverlay(
      brand(),
      CFG.isTest && h("span", { class: "tag" }, "Testovací verze"),
      h("h1", null, "Správa webu"),
      h("p", { class: "login-site" }, CFG.siteName),
      message && h("p", { class: "login-msg" }, icon("alert"), message),
      h("button", { class: "btn btn-primary btn-big", type: "button", onClick: e => { e.currentTarget.disabled = true; e.currentTarget.textContent = "Přesměrovávám…"; auth.login(); } }, "Přihlásit se"),
      h("p", { class: "login-help" }, "Přihlásíte se svým účtem Google nebo e-mailem, na který vám přišla pozvánka."));
  }
  function renderLoading(text) {
    showOverlay(h("span", { class: "spinner big" }), h("p", { class: "login-help" }, text));
  }
  function renderFatal(e) {
    const noAccess = e && (e.status === 403 || e.status === 404);
    showOverlay(
      icon("alert", "fatal-ico"),
      h("h1", null, noAccess ? "K tomuto webu nemáte přístup" : "Obsah webu se nepodařilo načíst"),
      h("p", { class: "login-help" }, noAccess
        ? "Požádejte správce webu o pozvánku na e-mail, kterým se přihlašujete."
        : (e instanceof NetError ? e.message : "Zkuste to prosím za chvíli znovu.")),
      e && e.message && !(e instanceof NetError) && h("p", { class: "login-detail" }, e.message),
      h("button", { class: "btn btn-primary btn-big", type: "button", onClick: () => location.reload() }, "Zkusit znovu"),
      h("button", { class: "btn btn-link", type: "button", onClick: () => { auth.clear(); renderLogin(); } }, "Přihlásit se jiným účtem"));
  }

  // ------------------------------------------------------------------ start

  window.addEventListener("beforeunload", e => {
    if (editing && dirtyFiles().length) { saveDraft(); e.preventDefault(); e.returnValue = ""; }
  });

  async function boot() {
    renderLoading("Načítám…");
    try {
      if (await auth.completeIfReturning()) renderLoading("Přihlášení proběhlo, načítám obsah webu…");
    } catch (e) {
      return renderLogin(e.message);
    }
    if (!auth.load()) return renderLogin();
    try {
      await loadAll();
      state.user = auth.user();
      const restored = await restoreDraft();
      editing = true;
      hideOverlay();
      fullRender();
      buildChrome();
      if (restored) toast("Obnovili jsme vaše neuložené změny.");
      let seen = false;
      try { seen = localStorage.getItem("webyss-help-seen") === "1"; localStorage.setItem("webyss-help-seen", "1"); } catch {}
      if (!seen) openHelp();
    } catch (e) {
      if (e instanceof AuthError) return renderLogin(e.message === "expired" ? "Přihlášení vypršelo. Přihlaste se prosím znovu." : "");
      console.error(e);
      renderFatal(e);
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot, { once: true });
  else boot();
})();
