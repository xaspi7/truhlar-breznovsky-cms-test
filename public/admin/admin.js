/*
 * Webyss Admin – jednoduchá správa obsahu webu.
 *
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
  const ROUTE = { gallery: "#/fotky", home: "#/uvod", about: "#/o-mne", services: "#/sluzby", contact: "#/kontakt" };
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

  const app = document.getElementById("app");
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
    const t = h("div", { class: "toast " + kind, role: "status" }, kind === "ok" ? icon("check") : null, message);
    document.body.append(t);
    requestAnimationFrame(() => t.classList.add("is-in"));
    setTimeout(() => { t.classList.remove("is-in"); setTimeout(() => t.remove(), 300); }, 3600);
  }

  // Spodní panel (sheet). Vrací { close, box }.
  function sheet({ title, text, content, actions = [], dismissable = true, onClose }) {
    const backdrop = h("div", { class: "sheet-backdrop" });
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
      h("div", { class: "sheet-grip" }),
      title && h("h2", { class: "sheet-title" }, title),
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

  function autosize(t) { t.style.height = "auto"; t.style.height = t.scrollHeight + 2 + "px"; }

  function field({ label, hint, obj, key, multiline = false, rows = 3, type = "text", inputmode, placeholder }) {
    const id = uid();
    const input = multiline
      ? h("textarea", { id, rows, placeholder })
      : h("input", { id, type, inputmode, placeholder, autocomplete: "off", autocapitalize: type === "email" ? "off" : null, spellcheck: type === "text" ? "true" : "false" });
    input.value = obj[key] == null ? "" : obj[key];
    input.addEventListener("input", () => {
      obj[key] = input.value;
      if (multiline) autosize(input);
      changed();
    });
    if (multiline) requestAnimationFrame(() => autosize(input));
    return h("div", { class: "field" }, h("label", { for: id }, label), hint && h("p", { class: "hint" }, hint), input);
  }

  function imageField({ label, hint, obj, key }) {
    const preview = h("div", { class: "image-field-preview" });
    const paint = () => {
      preview.replaceChildren(obj[key] ? imgEl(obj[key], label) : h("div", { class: "image-empty" }, icon("camera"), "Bez fotky"));
    };
    paint();
    const picker = filePicker({
      onFiles: async ([file]) => {
        preview.classList.add("is-busy");
        try {
          obj[key] = await addImageFile(file);
          changed();
          paint();
        } catch (e) { toast(e.message, "err"); }
        preview.classList.remove("is-busy");
      },
    });
    return h("div", { class: "field" },
      h("label", null, label),
      hint && h("p", { class: "hint" }, hint),
      h("div", { class: "image-field" },
        preview,
        h("div", { class: "image-field-actions" },
          h("button", { class: "btn btn-soft", type: "button", onClick: () => picker.click() }, icon("camera"), "Nahrát novou"),
          h("button", { class: "btn btn-soft", type: "button", onClick: () => chooseExisting(path => { obj[key] = path; changed(); paint(); }) }, icon("gallerypick"), "Vybrat z webu"),
          picker)));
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

  function listEditor({ items, label, addLabel, placeholder, multiline = false }) {
    const wrap = h("div", { class: "list-editor" });
    const paint = () => {
      wrap.replaceChildren(
        ...items.map((_, i) => {
          const id = uid();
          const input = multiline ? h("textarea", { id, rows: 3, placeholder }) : h("input", { id, type: "text", placeholder });
          input.value = items[i];
          input.setAttribute("aria-label", label + " " + (i + 1));
          input.addEventListener("input", () => { items[i] = input.value; if (multiline) autosize(input); changed(); });
          if (multiline) requestAnimationFrame(() => autosize(input));
          return h("div", { class: "list-row" },
            input,
            h("button", { class: "icon-btn", type: "button", "aria-label": "Smazat", onClick: () => { items.splice(i, 1); changed(); paint(); } }, icon("trash")));
        }),
        h("button", { class: "btn btn-soft btn-small", type: "button", onClick: () => { items.push(""); changed(); paint(); wrap.querySelectorAll("input,textarea")[items.length - 1]?.focus(); } }, icon("plus"), addLabel));
    };
    paint();
    return h("div", { class: "field" }, h("label", null, label), wrap);
  }

  function more(title, ...children) {
    return h("details", { class: "more" }, h("summary", null, title), h("div", { class: "more-body" }, children));
  }

  // ------------------------------------------------------------------ obrazovky

  function topbar(title, back = true) {
    return h("header", { class: "topbar" },
      back ? h("a", { class: "topbar-back", href: "#/" }, icon("back"), "Přehled")
        : h("div", { class: "brand" }, h("span", { class: "brand-mark" }, "W"), h("span", { class: "brand-name" }, "Webyss", h("b", null, " Admin"))),
      back && h("h1", { class: "topbar-title" }, title),
      h("a", { class: "topbar-site", href: SITE_ROOT.href, target: "_blank", rel: "noopener" }, "Web", icon("ext")));
  }

  function screenHome() {
    const d = state.data;
    const imgs = d.gallery.images || [];
    const rows = [
      ["home", "type", "Úvod webu", "Hlavní nadpis a úvodní fotka"],
      ["services", "tools", "Služby", (d.services.items || []).length + " " + plural((d.services.items || []).length, "služba", "služby", "služeb")],
      ["about", "user", "O mně", "Představení a fotka"],
      ["contact", "phone", "Kontakt", d.contact.phone_display || "Telefon, e-mail, adresa"],
    ];
    const quickPicker = filePicker({ multiple: true, onFiles: files => { location.hash = ROUTE.gallery; render(); uploadToGallery(files); } });
    return h("div", { class: "screen" },
      topbar("", false),
      h("section", { class: "hello" },
        CFG.isTest && h("span", { class: "tag" }, "Testovací verze"),
        h("h1", null, "Dobrý den" + (state.user && state.user.first ? ", " + state.user.first : "") + "!"),
        h("p", null, "Co chcete na webu ", h("b", null, CFG.siteName), " upravit?")),
      h("section", { class: "gallery-card" },
        h("a", { class: "gallery-card-link", href: ROUTE.gallery },
          h("div", { class: "gallery-card-photos" }, imgs.slice(0, 3).map(p => imgEl(p))),
          h("div", { class: "gallery-card-body" },
            h("h2", null, "Fotky realizací", isDirty("gallery") && h("span", { class: "dot", title: "Neuloženo" })),
            h("p", null, imgs.length + " " + plural(imgs.length, "fotka", "fotky", "fotek") + " na webu · řazení a mazání"))),
        h("button", { class: "btn btn-primary btn-big", type: "button", onClick: () => quickPicker.click() }, icon("camera"), "Přidat fotky z realizace"),
        quickPicker),
      h("nav", { class: "menu" }, rows.map(([name, ic, title, sub]) =>
        h("a", { class: "menu-row", href: ROUTE[name] },
          h("span", { class: "menu-ico" }, icon(ic)),
          h("span", { class: "menu-text" }, h("b", null, title, isDirty(name) && h("span", { class: "dot", title: "Neuloženo" })), h("small", null, sub)),
          icon("right", "menu-arrow")))),
      h("footer", { class: "foot" },
        h("p", null, "Přihlášen(a): ", h("b", null, state.user ? (state.user.email || state.user.name) : "")),
        h("button", { class: "btn btn-link", type: "button", onClick: logout }, icon("logout"), "Odhlásit se")));
  }

  // --- fotky
  let galleryGrid = null;
  function paintGalleryGrid() {
    if (!galleryGrid) return;
    const list = state.data.gallery.images;
    galleryGrid.replaceChildren(...list.map((path, i) => {
      const isNew = state.pending.has(path);
      const move = (to) => { const [x] = list.splice(i, 1); list.splice(to, 0, x); changed(); paintGalleryGrid(); };
      return h("figure", { class: "tile" + (isNew ? " is-new" : "") },
        h("button", { class: "tile-img", type: "button", "aria-label": "Zvětšit fotku " + (i + 1), onClick: () => showPhoto(i) }, imgEl(path, "Fotka " + (i + 1))),
        h("span", { class: "tile-no" }, i === 0 ? icon("star") : null, String(i + 1)),
        isNew && h("span", { class: "tile-new" }, "Nová"),
        h("figcaption", { class: "tile-bar" },
          h("button", { class: "icon-btn", type: "button", "aria-label": "Posunout dopředu", disabled: i === 0, onClick: () => move(i - 1) }, icon("left")),
          h("button", { class: "icon-btn icon-btn-danger", type: "button", "aria-label": "Odebrat fotku", onClick: () => removePhoto(i) }, icon("trash")),
          h("button", { class: "icon-btn", type: "button", "aria-label": "Posunout dozadu", disabled: i === list.length - 1, onClick: () => move(i + 1) }, icon("right"))));
    }));
    if (!list.length) galleryGrid.append(h("p", { class: "empty" }, "Zatím tu nejsou žádné fotky. Přidejte první tlačítkem nahoře."));
    const count = document.getElementById("gallery-count");
    if (count) count.textContent = list.length + " " + plural(list.length, "fotka", "fotky", "fotek");
  }
  async function removePhoto(i) {
    const ok = await ask({ title: "Odebrat fotku z webu?", text: "Fotka zmizí z galerie po uložení. Dokud neuložíte, můžete to vrátit.", ok: "Odebrat", danger: true });
    if (!ok) return;
    state.data.gallery.images.splice(i, 1);
    changed();
    paintGalleryGrid();
  }
  function showPhoto(i) {
    const list = state.data.gallery.images;
    const s = sheet({
      title: "Fotka " + (i + 1) + " z " + list.length,
      content: h("div", { class: "photo-view" }, imgEl(list[i])),
      actions: [
        i > 0 && { label: "Dát na první místo", kind: "btn-soft", onClick: () => { const [x] = list.splice(i, 1); list.unshift(x); changed(); paintGalleryGrid(); toast("Fotka je teď první."); } },
        { label: "Zavřít" },
      ].filter(Boolean),
    });
    return s;
  }
  async function uploadToGallery(files) {
    const list = state.data.gallery.images;
    const busy = h("div", { class: "upload-busy" }, h("span", { class: "spinner" }), "Připravuji fotky…");
    const holder = document.getElementById("upload-status");
    if (holder) holder.replaceChildren(busy);
    let added = 0;
    for (const [n, file] of files.entries()) {
      busy.lastChild.textContent = files.length > 1 ? "Připravuji fotky (" + (n + 1) + " z " + files.length + ")…" : "Připravuji fotku…";
      try {
        const path = await addImageFile(file);
        list.splice(added, 0, path);
        added++;
        changed();
        paintGalleryGrid();
      } catch (e) { toast(e.message, "err"); }
    }
    busy.remove();
    if (added) toast(added === 1 ? "Fotka je přidaná. Nezapomeňte uložit." : added + " " + plural(added, "fotka", "fotky", "fotek") + " přidáno. Nezapomeňte uložit.");
  }
  function screenGallery() {
    const g = state.data.gallery;
    const picker = filePicker({ multiple: true, onFiles: uploadToGallery });
    galleryGrid = h("div", { class: "tiles" });
    const view = h("div", { class: "screen" },
      topbar("Fotky realizací"),
      h("section", { class: "intro" },
        h("p", null, "Nové fotky se přidají na začátek. První fotka je na webu nahoře vlevo. Pořadí měníte šipkami."),
        h("button", { class: "btn btn-primary btn-big", type: "button", onClick: () => picker.click() }, icon("camera"), "Přidat fotky"),
        picker,
        h("div", { id: "upload-status" }),
        h("p", { class: "count", id: "gallery-count" })),
      galleryGrid,
      h("section", { class: "card" },
        more("Nadpis a text nad galerií",
          field({ label: "Nadpis", obj: g, key: "title" }),
          field({ label: "Text pod nadpisem", obj: g, key: "description", multiline: true }),
          field({ label: "Malý popisek nad nadpisem", obj: g, key: "eyebrow" }))));
    requestAnimationFrame(paintGalleryGrid);
    return view;
  }

  // --- úvod
  function screenIntro() {
    const d = state.data.home;
    return h("div", { class: "screen" },
      topbar("Úvod webu"),
      h("section", { class: "card" },
        field({ label: "Hlavní nadpis – 1. řádek", obj: d, key: "title_line_1" }),
        field({ label: "Hlavní nadpis – 2. řádek", obj: d, key: "title_line_2" }),
        field({ label: "Text pod nadpisem", obj: d, key: "description", multiline: true }),
        imageField({ label: "Hlavní fotka", hint: "Velká fotka hned na začátku webu. Hodí se fotka na výšku.", obj: d, key: "image" })),
      h("section", { class: "card" },
        more("Další nastavení",
          field({ label: "Jméno nad nadpisem", obj: d, key: "eyebrow" }),
          field({ label: "Název v horním menu", obj: d, key: "brand" }),
          field({ label: "Název webu ve vyhledávači (Google)", obj: d, key: "seo_title" }),
          field({ label: "Popis webu ve vyhledávači (Google)", obj: d, key: "seo_description", multiline: true }))));
  }

  // --- o mně
  function screenAbout() {
    const d = state.data.about;
    if (!Array.isArray(d.paragraphs)) d.paragraphs = [];
    return h("div", { class: "screen" },
      topbar("O mně"),
      h("section", { class: "card" },
        field({ label: "Nadpis", obj: d, key: "title" }),
        listEditor({ items: d.paragraphs, label: "Odstavce textu", addLabel: "Přidat odstavec", multiline: true }),
        field({ label: "Podpis pod textem", obj: d, key: "signature" }),
        imageField({ label: "Fotka", obj: d, key: "image" })),
      h("section", { class: "card" },
        more("Další nastavení", field({ label: "Malý popisek nad nadpisem", obj: d, key: "eyebrow" }))));
  }

  // --- služby
  function screenServices() {
    const d = state.data.services;
    if (!Array.isArray(d.items)) d.items = [];
    const list = h("div", { class: "services" });
    const paint = () => {
      list.replaceChildren(...d.items.map((s, i) => {
        if (!Array.isArray(s.highlights)) s.highlights = [];
        const move = to => { const [x] = d.items.splice(i, 1); d.items.splice(to, 0, x); changed(); paint(); };
        return h("section", { class: "card service" },
          h("div", { class: "service-head" },
            h("h2", null, "Služba " + (i + 1)),
            h("div", { class: "service-tools" },
              h("button", { class: "icon-btn", type: "button", "aria-label": "Posunout výš", disabled: i === 0, onClick: () => move(i - 1) }, icon("up")),
              h("button", { class: "icon-btn", type: "button", "aria-label": "Posunout níž", disabled: i === d.items.length - 1, onClick: () => move(i + 1) }, icon("down")),
              h("button", { class: "icon-btn icon-btn-danger", type: "button", "aria-label": "Smazat službu", onClick: async () => {
                if (await ask({ title: "Smazat službu „" + (s.title || i + 1) + "“?", text: "Služba zmizí z webu po uložení.", ok: "Smazat", danger: true })) { d.items.splice(i, 1); changed(); paint(); }
              } }, icon("trash")))),
          field({ label: "Název služby", obj: s, key: "title" }),
          field({ label: "Popis", obj: s, key: "description", multiline: true }),
          listEditor({ items: s.highlights, label: "Krátké body pod popisem", addLabel: "Přidat bod", placeholder: "např. Kvalitní kování Blum" }),
          imageField({ label: "Fotka služby", obj: s, key: "image" }));
      }),
      h("button", { class: "btn btn-soft btn-big", type: "button", onClick: () => {
        d.items.push({ title: "", image: "", description: "", highlights: [] });
        changed(); paint();
        setTimeout(() => list.lastElementChild.previousElementSibling?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
      } }, icon("plus"), "Přidat službu"));
    };
    paint();
    return h("div", { class: "screen" },
      topbar("Služby"),
      list,
      h("section", { class: "card" },
        more("Nadpis a text nad službami",
          field({ label: "Nadpis", obj: d, key: "title" }),
          field({ label: "Text pod nadpisem", obj: d, key: "description", multiline: true }),
          field({ label: "Malý popisek nad nadpisem", obj: d, key: "eyebrow" }))));
  }

  // --- kontakt
  function screenContact() {
    const d = state.data.contact;
    return h("div", { class: "screen" },
      topbar("Kontakt"),
      h("section", { class: "card" },
        field({ label: "Telefon", hint: "Tlačítka Zavolat a WhatsApp se nastaví podle tohoto čísla.", obj: d, key: "phone_display", type: "tel", inputmode: "tel" }),
        field({ label: "E-mail", hint: "Na tento e-mail chodí i poptávky z formuláře na webu.", obj: d, key: "email", type: "email", inputmode: "email" }),
        field({ label: "Adresa", obj: d, key: "address" }),
        field({ label: "IČO", obj: d, key: "ico", inputmode: "numeric" })),
      h("section", { class: "card" },
        more("Texty v sekci Kontakt",
          field({ label: "Nadpis", obj: d, key: "title" }),
          field({ label: "Text pod nadpisem", obj: d, key: "description", multiline: true }),
          field({ label: "Malý popisek nad nadpisem", obj: d, key: "eyebrow" }))));
  }

  const SCREENS = {
    "#/": screenHome, "": screenHome,
    [ROUTE.gallery]: screenGallery, [ROUTE.home]: screenIntro, [ROUTE.about]: screenAbout,
    [ROUTE.services]: screenServices, [ROUTE.contact]: screenContact,
  };

  // ------------------------------------------------------------------ rámec aplikace

  let saveBar = null, statusBar = null, main = null;

  function shell() {
    main = h("main", { class: "main" });
    statusBar = h("div", { class: "status-bar" });
    saveBar = h("div", { class: "save-bar", "aria-live": "polite" });
    app.replaceChildren(statusBar, main, saveBar);
  }

  let currentRoute = null;
  function render(force = true) {
    const route = SCREENS[location.hash] ? location.hash : "#/";
    if (!force && main && route === currentRoute) return;
    currentRoute = route;
    if (!main) shell();
    galleryGrid = null;
    const screen = (SCREENS[location.hash] || screenHome)();
    main.replaceChildren(screen);
    window.scrollTo(0, 0);
    renderSaveBar();
    renderStatus();
  }

  function changed() {
    saveDraftSoon();
    renderSaveBar();
  }

  function renderSaveBar() {
    if (!saveBar) return;
    const dirty = dirtyFiles();
    document.body.classList.toggle("has-changes", dirty.length > 0);
    if (!dirty.length) { saveBar.replaceChildren(); saveBar.classList.remove("is-in"); return; }
    saveBar.classList.add("is-in");
    saveBar.replaceChildren(h("div", { class: "save-inner" },
      h("div", { class: "save-text" }, h("b", null, "Neuloženo"), h("small", null, dirty.map(n => SECTION[n]).join(", "))),
      h("button", { class: "btn btn-ghost", type: "button", onClick: onDiscard }, "Zahodit"),
      h("button", { class: "btn btn-primary", type: "button", onClick: onSave, disabled: state.saving }, icon("check"), "Uložit na web")));
  }

  function renderStatus() {
    if (!statusBar) return;
    const p = state.publish;
    statusBar.className = "status-bar";
    document.body.classList.toggle("has-status", !!p);
    if (!p) { statusBar.replaceChildren(); return; }
    statusBar.classList.add("is-in", "is-" + p.status);
    const close = h("button", { class: "status-close", type: "button", "aria-label": "Zavřít", onClick: () => { state.publish = null; renderStatus(); } }, "×");
    if (p.status === "building") {
      statusBar.replaceChildren(h("span", { class: "spinner" }), h("span", null, "Uloženo. Web se aktualizuje, obvykle 1–2 minuty."));
    } else if (p.status === "done") {
      statusBar.replaceChildren(icon("check"), h("span", null, "Změny jsou na webu. ", h("a", { href: SITE_ROOT.href, target: "_blank", rel: "noopener" }, "Zobrazit web")), close);
    } else {
      statusBar.replaceChildren(icon("clock"), h("span", null, "Uloženo, ale aktualizace webu trvá déle než obvykle. Zkontrolujte web za pár minut."), close);
    }
  }

  async function onDiscard() {
    const ok = await ask({ title: "Zahodit neuložené změny?", text: "Vrátí se poslední uložená verze webu.", ok: "Zahodit změny", danger: true });
    if (!ok) return;
    discardAll();
    render();
    toast("Změny jsou zahozené.");
  }

  async function onSave() {
    if (state.saving) return;
    const problems = validate();
    if (problems.length) {
      let s = null;
      const content = h("ul", { class: "problems" }, problems.map(([name, msg]) =>
        h("li", null, h("a", { href: ROUTE[name], onClick: () => s && s.close() }, msg))));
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
      render();
      if (sha) watchDeploy(sha);
    } catch (e) {
      progressSheet.close();
      state.saving = false;
      renderSaveBar();
      saveDraft();
      if (e instanceof AuthError) {
        sheet({
          title: "Přihlášení vypršelo",
          text: "Vaše změny zůstaly uložené v tomto zařízení. Po přihlášení je najdete zpátky a stačí znovu kliknout na Uložit.",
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
    location.hash = "";
    renderLogin();
  }

  // ------------------------------------------------------------------ přihlašovací a chybové obrazovky

  function renderLogin(message = "") {
    main = null;
    currentRoute = null;
    app.replaceChildren(h("div", { class: "login" },
      h("div", { class: "login-card" },
        h("div", { class: "brand brand-lg" }, h("span", { class: "brand-mark" }, "W"), h("span", { class: "brand-name" }, "Webyss", h("b", null, " Admin"))),
        CFG.isTest && h("span", { class: "tag" }, "Testovací verze"),
        h("h1", null, "Správa webu"),
        h("p", { class: "login-site" }, CFG.siteName),
        message && h("p", { class: "login-msg" }, icon("alert"), message),
        h("button", { class: "btn btn-primary btn-big", type: "button", onClick: e => { e.currentTarget.disabled = true; e.currentTarget.textContent = "Přesměrovávám…"; auth.login(); } }, "Přihlásit se"),
        h("p", { class: "login-help" }, "Přihlásíte se svým účtem Google nebo e-mailem, na který vám přišla pozvánka."))));
  }

  function renderLoading(text) {
    main = null;
    currentRoute = null;
    app.replaceChildren(h("div", { class: "loading" }, h("span", { class: "spinner big" }), h("p", null, text)));
  }

  function renderFatal(e) {
    main = null;
    currentRoute = null;
    const noAccess = e && (e.status === 403 || e.status === 404);
    app.replaceChildren(h("div", { class: "login" },
      h("div", { class: "login-card" },
        icon("alert", "fatal-ico"),
        h("h1", null, noAccess ? "K tomuto webu nemáte přístup" : "Obsah webu se nepodařilo načíst"),
        h("p", { class: "login-help" }, noAccess
          ? "Požádejte správce webu o pozvánku na e-mail, kterým se přihlašujete."
          : (e instanceof NetError ? e.message : "Zkuste to prosím za chvíli znovu.")),
        e && e.message && !(e instanceof NetError) && h("p", { class: "login-detail" }, e.message),
        h("button", { class: "btn btn-primary btn-big", type: "button", onClick: () => location.reload() }, "Zkusit znovu"),
        h("button", { class: "btn btn-link", type: "button", onClick: () => { auth.clear(); renderLogin(); } }, "Přihlásit se jiným účtem"))));
  }

  // ------------------------------------------------------------------ start

  window.addEventListener("beforeunload", e => {
    if (main && dirtyFiles().length) { saveDraft(); e.preventDefault(); e.returnValue = ""; }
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
      window.addEventListener("hashchange", () => render(false));
      render();
      if (restored) toast("Obnovili jsme vaše neuložené změny.");
    } catch (e) {
      if (e instanceof AuthError) return renderLogin(e.message === "expired" ? "Přihlášení vypršelo. Přihlaste se prosím znovu." : "");
      console.error(e);
      renderFatal(e);
    }
  }

  boot();
})();
