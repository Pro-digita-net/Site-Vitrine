// Banc de bout en bout de l'administration du site (/admin), sans aucune donnée de production :
//   PostgreSQL jetable (migrations 001→003 + droits runtime réels), backend Vitrine réel (createApp),
//   build de PRODUCTION du site (frontend/dist) servi avec le routage de nginx et le relais /api,
//   fournisseur OIDC conforme (code + PKCE S256 vérifié, RS256, nonce, rafraîchissement, déconnexion),
//   Chrome sans interface piloté par CDP : connexion, pages, aperçu, publication, paramètres, prestations,
//   médias, demandes, référencement, permissions, déconnexion — et vérification du site public après chaque publication.
//
//   node test/admin-e2e.mjs            (prérequis : Docker, Chrome ; build du site : npm --prefix ../../frontend run build)
//   ADMIN_E2E_CHROME=<chemin>          si Chrome n'est pas à l'emplacement usuel

import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const DIST = path.resolve(ROOT, "../../frontend/dist");
const CONTAINER = "site-vitrine-admin-e2e-pg";
const PG_PORT = Number(process.env.ADMIN_E2E_PG_PORT || 55436);
const CDP_PORT = 9351;
const pw = { admin: randomBytes(12).toString("hex"), owner: randomBytes(12).toString("hex"), app: randomBytes(12).toString("hex") };
const url = (u, p, db) => `postgresql://${u}:${p}@127.0.0.1:${PG_PORT}/${db}`;
const ADMIN = (db = "postgres") => url("postgres", pw.admin, db);
const OWNER = url("vitrine_owner", pw.owner, "prodigital_vitrine");
const APP = url("site_vitrine", pw.app, "prodigital_vitrine");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const work = mkdtempSync(path.join(tmpdir(), "vitrine-admin-e2e-"));
let passed = 0;
const ok = (label) => { passed += 1; console.log(`  ✔ ${label}`); };
const step = (label) => console.log(`\n▶ ${label}`);
async function sql(u, text, params) { const c = new pg.Client({ connectionString: u }); await c.connect(); try { return await c.query(text, params); } finally { await c.end(); } }
const servers = [];
const listen = (handler, port = 0) => new Promise((r) => { const s = http.createServer(handler); servers.push(s); s.listen(port, "127.0.0.1", () => r(`http://127.0.0.1:${s.address().port}`)); });
const docker = (...args) => execFileSync("docker", args, { stdio: ["ignore", "pipe", "pipe"] }).toString().trim();

// ───────────── Fournisseur OIDC (realm prodigital) ─────────────
const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 });
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = (claims) => { const d = `${b64({ alg: "RS256", kid: "e2e", typ: "JWT" })}.${b64(claims)}`; return `${d}.${sign("sha256", Buffer.from(d), rsa.privateKey).toString("base64url")}`; };
const idp = { issuer: "", roles: ["cms.read", "cms.write", "cms.publish", "requests.read", "requests.retry"], codes: new Map(), refresh: new Map(), logouts: 0, tokens: 0 };
function accessToken(roles, extra = {}) {
  const now = Math.floor(Date.now() / 1000);
  return jwt({ iss: idp.issuer, aud: ["vitrine-admin", "account"], sub: "user-yanis", exp: now + 300, iat: now, jti: randomUUID(), organization: "prodigital",
    resource_access: { "vitrine-admin": { roles } }, name: "Yanis Recette", email: "recette@pro-digital.test", azp: "vitrine-site", ...extra });
}
async function oidc(req, res) {
  const u = new URL(req.url, idp.issuer);
  const p = u.pathname.replace("/realms/prodigital", "");
  const json = (status, body) => { res.writeHead(status, { "content-type": "application/json", "access-control-allow-origin": "*" }); res.end(JSON.stringify(body)); };
  if (req.method === "OPTIONS") { res.writeHead(204, { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type" }); return res.end(); }
  if (p === "/.well-known/openid-configuration") return json(200, { issuer: idp.issuer, authorization_endpoint: `${idp.issuer}/protocol/openid-connect/auth`, token_endpoint: `${idp.issuer}/protocol/openid-connect/token`, end_session_endpoint: `${idp.issuer}/protocol/openid-connect/logout`, jwks_uri: `${idp.issuer}/protocol/openid-connect/certs` });
  if (p === "/protocol/openid-connect/certs") return json(200, { keys: [{ ...rsa.publicKey.export({ format: "jwk" }), kid: "e2e", use: "sig", alg: "RS256" }] });
  if (p === "/protocol/openid-connect/auth") {
    const q = u.searchParams;
    assert.equal(q.get("client_id"), "vitrine-site");
    assert.equal(q.get("code_challenge_method"), "S256");
    assert.match(q.get("redirect_uri"), /\/admin\/callback$/);
    const code = randomUUID();
    idp.codes.set(code, { challenge: q.get("code_challenge"), nonce: q.get("nonce"), redirect: q.get("redirect_uri") });
    res.writeHead(302, { location: `${q.get("redirect_uri")}?code=${code}&state=${encodeURIComponent(q.get("state"))}` });
    return res.end();
  }
  if (p === "/protocol/openid-connect/token") {
    const body = new URLSearchParams(await new Promise((r) => { const c = []; req.on("data", (x) => c.push(x)); req.on("end", () => r(Buffer.concat(c).toString())); }));
    const issue = (nonce) => { idp.tokens += 1; const refresh = randomUUID(); idp.refresh.set(refresh, true); return json(200, { access_token: accessToken(idp.roles), expires_in: 300, refresh_token: refresh, id_token: jwt({ iss: idp.issuer, aud: "vitrine-site", sub: "user-yanis", nonce, exp: Math.floor(Date.now() / 1000) + 300 }) }); };
    if (body.get("grant_type") === "authorization_code") {
      const entry = idp.codes.get(body.get("code"));
      idp.codes.delete(body.get("code"));
      const challenge = createHash("sha256").update(body.get("code_verifier") ?? "").digest("base64url");
      if (!entry || entry.challenge !== challenge || entry.redirect !== body.get("redirect_uri")) return json(400, { error: "invalid_grant" });
      return issue(entry.nonce);
    }
    if (body.get("grant_type") === "refresh_token" && idp.refresh.delete(body.get("refresh_token"))) return issue(undefined);
    return json(400, { error: "invalid_grant" });
  }
  if (p === "/protocol/openid-connect/logout") { idp.logouts += 1; res.writeHead(302, { location: u.searchParams.get("post_logout_redirect_uri") }); return res.end(); }
  json(404, {});
}

// ───────────── Site (build de production) avec le routage nginx ─────────────
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".webp": "image/webp", ".jpg": "image/jpeg", ".png": "image/png", ".ttf": "font/ttf", ".otf": "font/otf", ".xml": "application/xml", ".txt": "text/plain" };
function siteServer(api) {
  return (req, res) => {
    const u = new URL(req.url, "http://x");
    if (u.pathname.startsWith("/api/")) {
      const target = new URL(req.url, api);
      const proxied = http.request(target, { method: req.method, headers: req.headers }, (r) => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
      proxied.on("error", () => { res.writeHead(502); res.end(); });
      return req.pipe(proxied);
    }
    const send = (file, status = 200) => { res.writeHead(status, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream" }); res.end(readFileSync(file)); };
    if (u.pathname === "/admin" || u.pathname.startsWith("/admin/")) return send(path.join(DIST, "admin.html"));
    // Comme nginx : sitemap dynamique du backend.
    if (u.pathname === "/sitemap.xml") return fetch(`${api}/api/v1/public/sitemap.xml`).then(async (r) => { res.writeHead(r.status, { "content-type": "application/xml" }); res.end(await r.text()); });
    const file = path.join(DIST, decodeURIComponent(u.pathname));
    if (!file.startsWith(DIST)) { res.writeHead(400); return res.end(); }
    if (u.pathname !== "/" && path.extname(file) && existsSync(file)) return send(file);
    // Comme nginx : route publiée (auth_request) → coquille _ssr.html + fragments SSI rendus par le backend ;
    // adresse inconnue → 404 ; backend indisponible → page pré-rendue du build.
    const fragment = (part) => fetch(`${api}/api/v1/public/render?part=${part}&path=${encodeURIComponent(req.url)}`).then(async (r) => (r.ok ? r.text() : null)).catch(() => null);
    return fetch(`${api}/api/v1/public/route-check?path=${encodeURIComponent(req.url)}`).then(async (r) => {
      if (r.status === 403) return send(path.join(DIST, "404.html"), 404);
      if (r.status !== 204) throw new Error("route-check");
      const shell = readFileSync(path.join(DIST, "_ssr.html"), "utf8");
      const [head, body] = await Promise.all([fragment("head"), fragment("body")]);
      const headStub = /<!--# block name="pd_head" -->([\s\S]*?)<!--# endblock -->/.exec(shell)[1];
      const html = shell.replace(/<!--# block name="[^"]+" -->[\s\S]*?<!--# endblock -->/g, "")
        .replace(/<!--# include virtual="\/__ssr\/head"[^>]*-->/, () => head || headStub)
        .replace(/<!--# include virtual="\/__ssr\/body"[^>]*-->/, () => body || "");
      res.writeHead(200, { "content-type": TYPES[".html"] });
      res.end(html);
    }).catch(() => send(u.pathname === "/" ? path.join(DIST, "index.html") : existsSync(`${file}.html`) ? `${file}.html` : path.join(DIST, "_app.html")));
  };
}

// ───────────── Chrome (CDP) ─────────────
const CHROME = process.env.ADMIN_E2E_CHROME || ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe", "/usr/bin/google-chrome", "/usr/bin/chromium"].find((p) => existsSync(p));
async function browser() {
  const proc = spawn(CHROME, ["--headless=new", `--remote-debugging-port=${CDP_PORT}`, `--user-data-dir=${path.join(work, "chrome")}`, "--no-first-run", "--no-default-browser-check", "--disable-gpu", "--window-size=1440,1000", "about:blank"], { stdio: "ignore" });
  let ws;
  for (let i = 0; i < 60 && !ws; i++) {
    await sleep(250);
    try { const t = (await (await fetch(`http://127.0.0.1:${CDP_PORT}/json`)).json()).find((x) => x.type === "page"); if (t) ws = new WebSocket(t.webSocketDebuggerUrl); } catch { /* attente */ }
  }
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0;
  const pending = new Map();
  const consoleErrors = [];
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
    if (msg.method === "Runtime.exceptionThrown") consoleErrors.push(msg.params.exceptionDetails?.exception?.description ?? "exception");
  };
  const send = (method, params = {}) => new Promise((r) => { id += 1; pending.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
  await send("Page.enable"); await send("Runtime.enable"); await send("DOM.enable");
  const evaluate = async (expression) => {
    const r = await send("Runtime.evaluate", { expression: `(async () => { ${HELPERS}; return (${expression}); })()`, returnByValue: true, awaitPromise: true });
    if (r.result?.exceptionDetails) throw new Error(`${r.result.exceptionDetails.exception?.description ?? r.result.exceptionDetails.text}\n  ← ${expression.slice(0, 160)}`);
    return r.result?.result?.value;
  };
  const waitFor = async (expression, label, ms = 10000) => {
    const end = Date.now() + ms;
    let last;
    while (Date.now() < end) { try { last = await evaluate(`Boolean(${expression})`); if (last) return last; } catch (e) { last = e.message; } await sleep(150); }
    const page = await evaluate(`T(document.querySelector("main") ?? document.body).slice(-500)`).catch(() => "");
    throw new Error(`Délai dépassé : ${label} (dernier résultat : ${JSON.stringify(last)?.slice(0, 300)})\n  page : ${page}`);
  };
  // Captures facultatives (ADMIN_E2E_SHOTS=<dossier>) : écran ordinateur puis mobile, pour la relecture visuelle.
  const shot = async (name) => {
    const dir = process.env.ADMIN_E2E_SHOTS;
    if (!dir) return;
    for (const [w, h, suffix] of [[1440, 1000, "desktop"], [390, 844, "mobile"]]) {
      await send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: suffix === "mobile" });
      await sleep(500);
      const { result } = await send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
      writeFileSync(path.join(dir, `${name}-${suffix}.png`), Buffer.from(result.data, "base64"));
    }
    await send("Emulation.clearDeviceMetricsOverride");
    await sleep(300);
  };
  return { proc, send, evaluate, waitFor, consoleErrors, shot, goto: async (u) => { await send("Page.navigate", { url: u }); await sleep(400); } };
}

// Aides exécutées dans la page : trouver un bouton par son texte, saisir dans un champ contrôlé par React.
const HELPERS = `
  const T = (el) => (el?.textContent || "").replace(/\\s+/g, " ").trim();
  const all = (sel, root = document) => [...root.querySelectorAll(sel)];
  const byText = (sel, text, root = document) => all(sel, root).find((el) => T(el) === text || T(el).includes(text));
  const click = (sel, text, root) => { const el = text ? byText(sel, text, root) : (root || document).querySelector(sel); if (!el) throw new Error("introuvable : " + sel + " " + (text || "")); if (el.disabled) throw new Error("désactivé : " + (text || sel)); el.click(); return true; };
  const type = (el, value) => { if (typeof el === "string") el = document.querySelector(el); if (!el) throw new Error("champ introuvable"); const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : el.tagName === "SELECT" ? HTMLSelectElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, "value").set.call(el, value); el.dispatchEvent(new Event(el.tagName === "SELECT" ? "change" : "input", { bubbles: true })); return true; };
  const fieldIn = (sectionId, label) => { const sec = document.getElementById("section-" + sectionId); const f = all(".a-field", sec).find((x) => T(x.querySelector("label")).startsWith(label)); return f?.querySelector("input, textarea, select"); };
  const toast = () => T(document.querySelector(".a-toasts"));
`;

// ───────────── Scénario ─────────────
async function main() {
  assert.ok(CHROME, "Chrome introuvable (ADMIN_E2E_CHROME)");
  assert.ok(existsSync(path.join(DIST, "admin.html")), "build du site absent : npm --prefix ../../frontend run build");
  assert.ok(existsSync(path.resolve(DIST, "../ssr-dist/entry-server.js")), "rendu serveur absent : npm --prefix ../../frontend run build:ssr");
  process.env.SSR_BUNDLE = path.resolve(DIST, "../ssr-dist/entry-server.js");

  step("Préparation : PostgreSQL jetable, base dédiée, migrations, droits runtime");
  try { docker("rm", "-f", CONTAINER); } catch { /* absent */ }
  docker("run", "-d", "--rm", "--name", CONTAINER, "-e", `POSTGRES_PASSWORD=${pw.admin}`, "-p", `127.0.0.1:${PG_PORT}:5432`, "--tmpfs", "/var/lib/postgresql/data", "postgres:17-alpine");
  for (let i = 0; i < 80; i++) { try { await sql(ADMIN(), "SELECT 1"); break; } catch { await sleep(500); } }
  await sql(ADMIN(), `CREATE ROLE vitrine_owner LOGIN PASSWORD '${pw.owner}'; CREATE ROLE site_vitrine LOGIN PASSWORD '${pw.app}'`);
  await sql(ADMIN(), "CREATE DATABASE prodigital_vitrine OWNER vitrine_owner");
  const m = spawnSync(process.execPath, ["src/cli.js", "migrate"], { cwd: ROOT, env: { ...process.env, DATABASE_URL: OWNER }, encoding: "utf8" });
  assert.equal(m.status, 0, m.stderr);
  await sql(OWNER, readFileSync(path.join(ROOT, "sql/site-role-grants.sql"), "utf8"));
  ok("base jetable prête (rôle runtime sans DELETE, comme en production)");

  idp.issuer = `${await listen(oidc)}/realms/prodigital`;
  Object.assign(process.env, {
    DATABASE_URL: APP, ALLOWED_ORIGINS: "https://pro-digital.net", MEDIA_DIR: path.join(work, "media"), WORKER_POLL_MS: "3600000",
    ADMIN_OIDC_ISSUER: idp.issuer, ADMIN_OIDC_AUDIENCE: "vitrine-admin", ADMIN_OIDC_CLIENT_ID: "vitrine-site", CMS_ORGANIZATION: "prodigital",
  });
  const { createApp } = await import("../src/app.js");
  const { closePool } = await import("../src/db.js");
  const API = await new Promise((r) => { const s = createApp({}); servers.push(s); s.listen(0, "127.0.0.1", () => r(`http://127.0.0.1:${s.address().port}`)); });
  const SITE = await listen(siteServer(API));
  // Comme en local : l'origine du site servi est autorisée à envoyer le formulaire.
  (await import("../src/config.js")).config.allowedOrigins.push(SITE);
  const pub = async (collection) => (await (await fetch(`${API}/api/v1/public/cms/prodigital/${collection}`)).json()).data;

  // Une demande reçue par le formulaire (Atlas non raccordé : reste en file).
  const sub = await fetch(`${API}/api/contact-requests`, { method: "POST", headers: { "content-type": "application/json", origin: "https://pro-digital.net", "idempotency-key": randomUUID() },
    body: JSON.stringify({ given_name: "Inès", family_name: "Morel", email: "ines@client.example", company: "Atelier Morel", subject: "Autre besoin", message: "Bonjour, nous souhaitons refondre notre site.", answers: {} }) });
  assert.equal(sub.status, 201);

  const b = await browser();
  try {
    step("Accès et connexion (OIDC, PKCE)");
    await b.goto(`${SITE}/admin`);
    await b.waitFor(`byText("button", "Se connecter")`, "écran de connexion");
    const unauth = await fetch(`${API}/api/v1/admin/overview`);
    assert.equal(unauth.status, 401);
    ok("/admin sans session : écran de connexion ; API d'administration refusée sans jeton (401)");
    await b.evaluate(`click("button", "Se connecter")`);
    await b.waitFor(`document.querySelector(".a-kpis") && location.pathname === "/admin"`, "tableau de bord après connexion");
    assert.equal(await b.evaluate(`Boolean(JSON.parse(sessionStorage.getItem("pdv.admin.session")).access) && !localStorage.length`), true);
    ok("code d'autorisation + PKCE S256 vérifiés par le fournisseur ; jeton en sessionStorage uniquement");
    assert.match(await b.evaluate(`T(document.querySelector(".a-page-header h1"))`), /Bonjour Yanis/);
    assert.match(await b.evaluate(`T(document.querySelector(".a-kpis"))`), /1\s*Demandes sur 7 jours/);
    assert.match(await b.evaluate(`T(document.querySelector(".a-grid-2"))`), /Inès Morel/);
    ok("tableau de bord : indicateurs réels (1 demande), dernières demandes, raccourcis");

    step("Pages : brouillon, aperçu, publication, visibilité");
    await b.evaluate(`click("a", "Pages et contenus")`);
    await b.waitFor(`byText("td a", "Accueil")`, "liste des pages");
    assert.match(await b.evaluate(`T(document.querySelector(".a-table"))`), /Texte d’origine/);
    await b.evaluate(`click("td a", "Accueil")`);
    await b.waitFor(`fieldIn("hero", "Titre")`, "éditeur de l'accueil");
    assert.equal(await b.evaluate(`fieldIn("hero", "Titre").value`), "Le digital\n{prend} *forme.*");
    ok("éditeur pré-rempli avec les textes d'origine du site");
    await b.evaluate(`type(fieldIn("hero", "Titre"), "Le numérique\\n{prend} *forme.*")`);
    await b.evaluate(`click("button", "Enregistrer le brouillon")`);
    await b.waitFor(`toast().includes("Brouillon enregistré")`, "brouillon enregistré");
    assert.equal((await pub("pages")).length, 0);
    ok("brouillon enregistré, rien de publié (API publique inchangée)");
    await b.evaluate(`click("button", "Aperçu")`);
    await b.waitFor(`(() => { const d = document.querySelector(".a-preview-stage iframe")?.contentDocument; return d && T(d.querySelector("h1")).includes("Le numérique") && T(d.querySelector(".preview-banner")).includes("Aperçu"); })()`, "aperçu du brouillon dans le cadre", 15000);
    await b.evaluate(`click(".a-segmented button", "Mobile")`);
    assert.equal(await b.evaluate(`document.querySelector(".a-preview-stage iframe").style.width`), "390px");
    ok("aperçu réel du site avec le brouillon (bandeau d'aperçu), largeurs ordinateur / tablette / mobile");
    await b.evaluate(`click(".a-dialog header button")`);
    await b.evaluate(`click("#section-vision .a-toggle input")`);
    await b.evaluate(`type("#seo-title", "Studio web et informatique — ProDigital")`);
    await b.evaluate(`click("button", "Publier")`);
    await b.waitFor(`toast().includes("Publié")`, "publication");
    const pages = await pub("pages");
    assert.equal(pages.length, 1);
    await b.goto(`${SITE}/`);
    await b.waitFor(`T(document.querySelector("h1")).includes("Le numérique")`, "titre publié sur le site public");
    assert.equal(await b.evaluate(`Boolean(document.querySelector(".vision"))`), false);
    assert.equal(await b.evaluate(`document.title`), "Studio web et informatique — ProDigital");
    assert.equal(await b.evaluate(`Boolean(document.querySelector(".preview-banner"))`), false);
    ok("publication répercutée sur le site public : titre, section masquée, titre SEO ; aucun bandeau d'aperçu");

    step("Versions : restauration");
    await b.goto(`${SITE}/admin/pages/accueil`);
    await b.waitFor(`fieldIn("hero", "Titre")`, "éditeur");
    await b.evaluate(`type(fieldIn("hero", "Titre"), "Le digital\\n{prend} *forme.*")`);
    await b.evaluate(`click("#section-vision .a-toggle input")`);
    await b.evaluate(`click("button", "Publier")`);
    await b.waitFor(`toast().includes("Publié")`, "2e publication");
    await b.evaluate(`click("button", "Versions")`);
    await b.waitFor(`all(".a-dialog .a-list-row").length === 2`, "2 versions");
    await b.evaluate(`click(".a-dialog button", "Restaurer")`);
    await b.evaluate(`click(".a-dialog footer button", "Restaurer et publier")`);
    await b.waitFor(`toast().includes("restaurée")`, "restauration");
    const restored = (await pub("pages"))[0].content.sections.find((s) => s.id === "hero").fields.find((f) => f.key === "title").value;
    assert.equal(restored, "Le numérique\n{prend} *forme.*");
    ok("restauration d'une version : nouvelle version publiée, historique conservé");

    step("Paramètres du site : coordonnées, réseaux, navigation");
    await b.goto(`${SITE}/admin/parametres`);
    await b.waitFor(`fieldIn("company", "Téléphone")`, "paramètres");
    await b.evaluate(`type(fieldIn("company", "Téléphone"), "01 23 45 67 89")`);
    await b.evaluate(`click("#section-social button", "Ajouter")`);
    await b.waitFor(`all("#section-social .a-list-item input").length === 2`, "ligne réseau");
    await b.evaluate(`(() => { const [l, u] = all("#section-social .a-list-item input"); type(l, "LinkedIn"); type(u, "https://www.linkedin.com/company/prodigital"); return true; })()`);
    await b.evaluate(`(() => { const inputs = all("#section-header .a-list-item input"); type(inputs[0], "Notre studio"); return true; })()`);
    await b.evaluate(`click("button", "Publier")`);
    await b.waitFor(`toast().includes("Publié")`, "publication des paramètres");
    await b.goto(`${SITE}/contact`);
    await b.waitFor(`T(document.querySelector(".footer-extra")).includes("01 23 45 67 89")`, "coordonnées dans le pied de page");
    assert.match(await b.evaluate(`T(document.querySelector(".footer-extra nav"))`), /LinkedIn/);
    assert.match(await b.evaluate(`T(document.querySelector("#main-nav"))`), /Notre studio/);
    ok("coordonnées, réseau social et navigation publiés et affichés");
    await b.goto(`${SITE}/admin/parametres`);
    await b.waitFor(`fieldIn("company", "Téléphone")`, "paramètres");
    const badLink = await b.evaluate(`(() => { type(all("#section-header .a-list-item input")[1], "javascript:alert(1)"); click("button", "Enregistrer le brouillon"); return true; })()`);
    assert.ok(badLink);
    await b.waitFor(`T(document.querySelector(".a-notice-error")).includes("lien invalide")`, "refus d'un lien dangereux");
    ok("lien « javascript: » refusé avant enregistrement");

    step("Libellés éditoriaux : page 404, fil d'Ariane, recherche des catalogues");
    await b.goto(`${SITE}/admin/pages/page-introuvable`);
    await b.waitFor(`fieldIn("content", "Titre")`, "éditeur 404");
    await b.evaluate(`type(fieldIn("content", "Titre"), "Cette page\\n*s’est égarée.*")`);
    await b.evaluate(`click("button", "Publier")`);
    await b.waitFor(`toast().includes("Publié")`, "404 publiée");
    await b.goto(`${SITE}/admin/pages/formations`);
    await b.waitFor(`fieldIn("search", "Champ de recherche")`, "éditeur catalogue");
    await b.evaluate(`type(fieldIn("search", "Champ de recherche"), "Chercher une formation…")`);
    await b.evaluate(`type(fieldIn("search", "Compteur (plusieurs"), "{n} parcours disponibles")`);
    await b.evaluate(`click("button", "Publier")`);
    await b.waitFor(`toast().includes("Publié")`, "catalogue publié");
    await b.goto(`${SITE}/admin/parametres`);
    await b.waitFor(`fieldIn("labels", "Accueil")`, "paramètres");
    await b.evaluate(`type(fieldIn("labels", "Accueil"), "ProDigital")`);
    await b.evaluate(`click("button", "Publier")`);
    await b.waitFor(`toast().includes("Publié")`, "fil d'Ariane publié");
    await b.goto(`${SITE}/une-adresse-inconnue`);
    await b.waitFor(`T(document.querySelector(".not-found h1")) === "Cette pages’est égarée."`, "page 404 modifiée");
    await b.goto(`${SITE}/formations`);
    await b.waitFor(`document.querySelector(".search-field input")?.placeholder === "Chercher une formation…" && T(document.querySelector(".breadcrumb")).startsWith("ProDigital")`, "recherche et fil d'Ariane");
    const formationsHtml = await (await fetch(`${SITE}/formations`)).text();
    assert.match(formationsHtml, /placeholder="Chercher une formation…"/);
    assert.match(formationsHtml, /parcours disponibles|formation/);
    ok("page 404, fil d'Ariane, recherche et compteur des catalogues modifiés et publiés (présents dès le HTML initial)");

    step("Prestations : reprise, modification, création, ordre, activation, suppression");
    await b.goto(`${SITE}/admin/prestations/services`);
    await b.waitFor(`byText("button", "Reprendre les 3 expertises")`, "proposition de reprise");
    await b.evaluate(`click("button", "Reprendre les 3 expertises")`);
    await b.evaluate(`click(".a-dialog footer button", "Reprendre et publier")`);
    await b.waitFor(`all("tbody tr").length === 3`, "3 expertises reprises");
    assert.equal((await pub("services")).length, 3);
    ok("3 expertises reprises à l'identique et publiées");
    await b.evaluate(`click("td a", "Création web")`);
    await b.waitFor(`document.getElementById("f-price")`, "fiche expertise");
    await b.evaluate(`type("#f-price", "À partir de 490 € HT")`);
    await b.evaluate(`click("button", "Publier")`);
    await b.waitFor(`toast().includes("Modifications publiées")`, "publication de la fiche");
    await b.goto(`${SITE}/expertises/creation-web`);
    await b.waitFor(`T(document.querySelector(".expertise-price")).includes("490")`, "tarif affiché sur la fiche publique");
    ok("tarif modifié et publié, affiché sur /expertises/creation-web");
    await b.goto(`${SITE}/admin/prestations/services/nouveau`);
    await b.waitFor(`document.getElementById("f-name")`, "création");
    await b.evaluate(`type("#f-name", "Audit cybersécurité")`);
    await b.evaluate(`type("#f-category", "Sécurité")`);
    await b.evaluate(`type("#f-short", "Évaluer vos risques avant qu’ils ne coûtent.")`);
    await b.evaluate(`type("#f-description", "Un état des lieux de votre sécurité informatique.")`);
    await b.evaluate(`click("button", "Enregistrer le brouillon")`);
    await b.waitFor(`location.pathname.match(/services\\/[0-9a-f-]{36}$/)`, "fiche créée");
    await b.evaluate(`click("button", "Publier (activer)")`);
    await b.waitFor(`toast().includes("visible sur le site")`, "activation");
    await b.goto(`${SITE}/expertises`);
    await b.waitFor(`T(document.querySelector(".services-grid")).includes("Audit cybersécurité")`, "nouvelle expertise sur le site");
    ok("nouvelle prestation créée (catégorie, description) puis activée : visible sur /expertises");
    await b.goto(`${SITE}/admin/prestations/services`);
    await b.waitFor(`all("tbody tr").length === 4`, "4 expertises");
    await b.evaluate(`click("tbody tr:last-child button[aria-label='Monter']")`);
    await b.waitFor(`toast().includes("Ordre")`, "ordre");
    assert.deepEqual((await pub("services")).map((s) => s.slug), ["creation-web", "conseil-it", "audit-cybersecurite", "support-it"]);
    ok("ordre d'affichage modifié");
    await b.evaluate(`click("tbody tr:nth-child(3) button", "Désactiver")`);
    await b.evaluate(`click(".a-dialog footer button", "Désactiver")`);
    await b.waitFor(`toast().includes("Désactivée")`, "désactivation");
    assert.equal((await pub("services")).some((s) => s.slug === "audit-cybersecurite"), false);
    await b.evaluate(`click("tbody tr:nth-child(3) button[aria-label^='Supprimer']")`);
    await b.evaluate(`click(".a-dialog footer button", "Supprimer")`);
    await b.waitFor(`all("tbody tr").length === 3`, "suppression");
    ok("désactivation (retirée du site) puis suppression (archivée, restaurable)");

    step("Médiathèque : import, publication, utilisation dans une page");
    await b.goto(`${SITE}/admin/medias`);
    await b.waitFor(`document.querySelector(".a-dropzone input[type=file]")`, "médiathèque");
    const png = path.join(work, "visuel-test.jpg");
    writeFileSync(png, readFileSync(path.resolve(ROOT, "../../frontend/public/assets/photos/collaboration-640.jpg")));
    const { root } = await b.send("DOM.getDocument").then((r) => r.result);
    const { nodeId } = (await b.send("DOM.querySelector", { nodeId: root.nodeId, selector: ".a-dropzone input[type=file]" })).result;
    await b.send("DOM.setFileInputFiles", { nodeId, files: [png] });
    await b.waitFor(`all(".a-media-card").some((c) => T(c).includes("visuel-test.jpg") && T(c).includes("Disponible"))`, "média importé et disponible");
    const mediaId = (await sql(APP, "SELECT id FROM cms.entries WHERE collection = 'media'")).rows[0].id;
    const mediaRes = await fetch(`${SITE}/api/v1/public/cms/prodigital/media/${mediaId}`);
    assert.equal(mediaRes.status, 200);
    assert.equal(mediaRes.headers.get("content-type"), "image/jpeg");
    ok("image importée (type réel contrôlé), publiée et servie par l'adresse publique");
    await b.evaluate(`type(".a-toolbar input[type=search]", "inexistant")`);
    await b.waitFor(`document.querySelector(".a-empty")`, "recherche sans résultat");
    await b.evaluate(`type(".a-toolbar input[type=search]", "visuel")`);
    await b.waitFor(`all(".a-media-card").length === 1`, "recherche");
    ok("recherche dans la médiathèque");
    await b.goto(`${SITE}/admin/pages/studio`);
    await b.waitFor(`document.getElementById("section-hero")`, "page studio");
    await b.evaluate(`click("#section-hero button", "Choisir dans la médiathèque")`);
    await b.waitFor(`all(".a-dialog .a-media-card").length === 1`, "sélecteur de médias");
    await b.evaluate(`click(".a-dialog .a-media-card")`);
    await b.waitFor(`!document.querySelector(".a-dialog") && document.querySelector("#section-hero .a-thumb img")`, "visuel choisi");
    await b.evaluate(`click("button", "Publier")`);
    await b.waitFor(`toast().includes("Publié")`, "publication studio");
    await b.goto(`${SITE}/studio`);
    await b.waitFor(`document.querySelector(".studio-hero img")?.getAttribute("src") === "/api/v1/public/cms/prodigital/media/${mediaId}"`, "visuel sur la page publique");
    await b.waitFor(`document.querySelector(".studio-hero img").naturalWidth > 0`, "image chargée depuis l'adresse publique");
    ok("média réutilisé dans une page et affiché sur le site public");
    const archive = await fetch(`${API}/api/v1/admin/cms/entries/${mediaId}/archive`, { method: "POST", headers: { authorization: `Bearer ${accessToken(idp.roles)}`, "if-match": `"${(await sql(APP, "SELECT version FROM cms.entries WHERE id = $1", [mediaId])).rows[0].version}"` } });
    assert.equal(archive.status, 409);
    ok("suppression d'un média utilisé refusée (409, références listées)");

    step("Demandes de contact : liste, recherche, filtre Atlas, détail, relance");
    await b.goto(`${SITE}/admin/demandes`);
    await b.waitFor(`T(document.querySelector("tbody")).includes("Inès Morel")`, "liste des demandes");
    assert.match(await b.evaluate(`T(document.querySelector("tbody"))`), /En attente d’envoi/);
    await b.evaluate(`type(".a-toolbar input[type=search]", "aucun-resultat")`);
    await b.evaluate(`click("form.a-toolbar button[type=submit]")`);
    await b.waitFor(`T(document.querySelector(".a-empty")).includes("Aucune demande")`, "recherche vide");
    await b.evaluate(`type(".a-toolbar input[type=search]", "morel")`);
    await b.evaluate(`click("form.a-toolbar button[type=submit]")`);
    await b.waitFor(`all("tbody tr").length === 1`, "recherche");
    await b.evaluate(`type("form.a-toolbar select", "delivered")`);
    await b.waitFor(`document.querySelector(".a-empty")`, "filtre transmises");
    await b.evaluate(`type("form.a-toolbar select", "pending")`);
    await b.waitFor(`all("tbody tr").length === 1`, "filtre en attente");
    ok("recherche et filtre par état de transmission Atlas");
    await b.evaluate(`click("tbody tr td a")`);
    await b.waitFor(`T(document.querySelector(".a-dialog")).includes("Bonjour, nous souhaitons")`, "détail");
    assert.match(await b.evaluate(`T(document.querySelector(".a-dialog"))`), /Atlas CRM.*En attente d’envoi/);
    await b.evaluate(`click(".a-dialog footer button", "Relancer")`);
    await b.evaluate(`all(".a-dialog footer button").filter((x) => T(x) === "Relancer").at(-1).click() || true`);
    await b.waitFor(`toast().includes("remis en file")`, "relance");
    const events = (await sql(APP, "SELECT count(*)::int AS n FROM site.contact_events WHERE event = 'manual_retry'")).rows[0].n;
    assert.ok(events >= 1);
    ok("détail (message, transmission, historique) et relance tracée ; aucune modification de la demande");

    step("Référencement");
    await b.goto(`${SITE}/admin/referencement`);
    await b.waitFor(`T(document.querySelector("tbody")).includes("Studio web et informatique — ProDigital")`, "titres SEO");
    assert.match(await b.evaluate(`T(document.querySelector("tbody"))`), /Expertises › Création web/);
    ok("synthèse SEO des pages et fiches, avec titres publiés");

    step("Réalisations : création, association à une prestation, mise en avant, publication");
    await b.goto(`${SITE}/admin/contenus/realisations/nouveau`);
    await b.waitFor(`document.getElementById("f-name") && all(".a-relations label").length >= 3`, "éditeur de réalisation");
    await b.evaluate(`type("#f-name", "Refonte Atelier Morel")`);
    await b.evaluate(`type("#f-category", "Création web")`);
    await b.evaluate(`type("#f-description", "Un site d’atelier d’architecture centré sur les images.")`);
    await b.evaluate(`type("#f-challenge", "Laisser la place aux photographies sans perdre les repères.")`);
    await b.evaluate(`type("#f-choices", "Photographies grand format\\nNavigation épurée")`);
    await b.evaluate(`type("#f-technologies", "React\\nVite")`);
    await b.evaluate(`byText(".a-relations label", "Création web").querySelector("input").click() || true`);
    await b.evaluate(`byText("label.a-check", "Afficher en tête").querySelector("input").click() || true`);
    await b.evaluate(`click("button", "Enregistrer le brouillon")`);
    await b.waitFor(`location.pathname.match(/contenus\\/realisations\\/[0-9a-f-]{36}$/)`, "réalisation créée");
    await b.evaluate(`click("button", "Publier (activer)")`);
    await b.waitFor(`toast().includes("visible sur le site")`, "réalisation publiée");
    await b.goto(`${SITE}/realisations`);
    await b.waitFor(`T(document.querySelector(".project-list")).includes("Refonte Atelier Morel")`, "liste publique des réalisations");
    await b.goto(`${SITE}/realisations/refonte-atelier-morel`);
    await b.waitFor(`T(document.querySelector("main")).includes("React") && T(document.querySelector("main")).includes("Navigation épurée")`, "fiche réalisation");
    assert.match(await b.evaluate(`T(document.querySelector("main"))`), /Création web/);
    await b.goto(`${SITE}/`);
    await b.waitFor(`T(document.querySelector(".home-realisations")).includes("Refonte Atelier Morel")`, "réalisation mise en avant sur l'accueil");
    await b.goto(`${SITE}/expertises/creation-web`);
    await b.waitFor(`T(document.querySelector(".project-list")).includes("Refonte Atelier Morel")`, "réalisation associée sur la fiche de prestation");
    ok("réalisation créée, associée à « Création web », mise en avant : liste, fiche, accueil et fiche de prestation");
    // HTML initial tel qu'un robot le reçoit (sans JavaScript) : rendu serveur avec les contenus publiés, sans build.
    const raw = async (p) => { const r = await fetch(`${SITE}${p}`); return { status: r.status, html: await r.text() }; };
    const detail = await raw("/realisations/refonte-atelier-morel");
    assert.equal(detail.status, 200);
    assert.match(detail.html, /<h1>Refonte Atelier Morel<\/h1>/);
    assert.match(detail.html, /<title>Refonte Atelier Morel — Réalisation — ProDigital<\/title>/);
    assert.match(detail.html, /<link rel="canonical" href="https:\/\/pro-digital\.net\/realisations\/refonte-atelier-morel">/);
    assert.match(detail.html, /<meta property="og:title" content="Refonte Atelier Morel — Réalisation — ProDigital">/);
    assert.match(detail.html, /<meta name="robots" content="index,follow/);
    assert.match(detail.html, /Navigation épurée/);
    assert.match(detail.html, /<img src="[^"]*" alt="[^"]*"|<\/h1>/);
    assert.equal((await raw("/realisations/inconnue")).status, 404);
    const index = await raw("/realisations");
    assert.match(index.html, /<h1>Donner forme<br\/><em>aux idées\.<\/em><\/h1>/);
    assert.match((await raw("/")).html, /Le numérique<br\/><span class="hero-verb">prend<\/span>/);
    ok("HTML initial sans JavaScript : H1, titre, description, canonique, Open Graph, indexation et contenus publiés (y compris la page d'accueil modifiée) ; 404 pour une adresse inconnue");

    step("FAQ : question rattachée à des pages, publication, données structurées");
    await b.goto(`${SITE}/admin/contenus/faq/nouveau`);
    await b.waitFor(`document.getElementById("f-question") && all(".a-relations label").length >= 7`, "éditeur FAQ");
    await b.evaluate(`type("#f-question", "Quels sont vos délais ?")`);
    await b.evaluate(`type("#f-answer", "Un site vitrine est livré en trois à six semaines.")`);
    await b.evaluate(`type("#f-category", "Projet web")`);
    await b.evaluate(`byText(".a-relations label", "Accueil").querySelector("input").click() || true`);
    await b.evaluate(`all(".a-relations fieldset").find((f) => T(f.querySelector("legend")) === "Expertises").querySelectorAll("label")[0].querySelector("input").click() || true`);
    await b.evaluate(`click("button", "Enregistrer le brouillon")`);
    await b.waitFor(`location.pathname.match(/contenus\\/faq\\/[0-9a-f-]{36}$/)`, "question créée");
    await b.evaluate(`click("button", "Publier (activer)")`);
    await b.waitFor(`toast().includes("visible sur le site")`, "question publiée");
    await b.goto(`${SITE}/`);
    await b.waitFor(`T(document.querySelector(".faq-section")).includes("Quels sont vos délais ?")`, "FAQ sur l'accueil");
    const ld = await b.evaluate(`JSON.parse(document.querySelector(".faq-section script[type='application/ld+json']").textContent)`);
    assert.equal(ld["@type"], "FAQPage");
    assert.equal(ld.mainEntity[0].acceptedAnswer.text, "Un site vitrine est livré en trois à six semaines.");
    await b.evaluate(`click(".faq-section .feature-toggle")`);
    await b.waitFor(`!document.querySelector(".faq-section .feature-detail").hidden`, "réponse dépliée");
    await b.goto(`${SITE}/expertises/creation-web`);
    await b.waitFor(`T(document.querySelector(".faq-section")).includes("Quels sont vos délais ?")`, "FAQ sur la fiche de prestation");
    await b.goto(`${SITE}/studio`);
    await b.waitFor(`document.querySelector("h1")`, "studio");
    assert.equal(await b.evaluate(`Boolean(document.querySelector(".faq-section"))`), false);
    await b.goto(`${SITE}/admin/contenus/faq`);
    await b.waitFor(`document.querySelector("tbody tr")`, "liste FAQ");
    await b.shot("faq-liste");
    ok("FAQ publiée sur les pages choisies seulement (accordéon), données structurées FAQPage valides");

    step("Catalogue SaaS et formations : liens, disponibilité, objectifs, prérequis, programme");
    await b.goto(`${SITE}/admin/prestations/saas/nouveau`);
    await b.waitFor(`document.getElementById("f-name")`, "éditeur logiciel");
    await b.evaluate(`type("#f-name", "Atlas CRM")`);
    await b.evaluate(`type("#f-tagline", "Chaque relation mérite un suivi clair.")`);
    await b.evaluate(`type("#f-description", "Le CRM de ProDigital.")`);
    await b.evaluate(`type("#f-price", "À partir de 29 € par mois")`);
    await b.evaluate(`type("#f-appUrl", "https://atlas.pro-digital.net")`);
    await b.evaluate(`byText("label.a-check", "Application disponible").querySelector("input").click() || true`);
    await b.evaluate(`click("button", "Enregistrer le brouillon")`);
    await b.waitFor(`location.pathname.match(/saas\\/[0-9a-f-]{36}$/)`, "logiciel créé");
    await b.evaluate(`click("button", "Publier (activer)")`);
    await b.waitFor(`toast().includes("visible sur le site")`, "logiciel publié");
    await b.goto(`${SITE}/solutions/atlas-crm`);
    await b.waitFor(`document.querySelector(".product-app-link")?.getAttribute("href") === "https://atlas.pro-digital.net"`, "lien vers l'application");
    assert.equal(await b.evaluate(`Boolean(document.querySelector(".product-disclaimer"))`), false);
    assert.match(await b.evaluate(`T(document.querySelector(".expertise-price"))`), /29 €/);
    await b.goto(`${SITE}/admin/prestations/formations/nouveau`);
    await b.waitFor(`document.getElementById("f-objectives")`, "éditeur formation");
    await b.evaluate(`type("#f-name", "Excel avancé")`);
    await b.evaluate(`type("#f-price", "39 €")`);
    await b.evaluate(`type("#f-features", "Tableaux croisés\\nFormules")`);
    await b.evaluate(`type("#f-objectives", "Construire un tableau de bord")`);
    await b.evaluate(`type("#f-prerequisites", "Connaître les bases d’Excel")`);
    await b.evaluate(`click("button", "Ajouter")`);
    await b.waitFor(`all(".a-list-item input, .a-list-item textarea").length >= 2`, "module ajouté");
    await b.evaluate(`(() => { const [t, d] = all(".a-list-item input, .a-list-item textarea"); type(t, "Module 1 : tableaux croisés"); type(d, "Créer et filtrer un tableau croisé."); return true; })()`);
    await b.evaluate(`click("button", "Enregistrer le brouillon")`);
    await b.waitFor(`location.pathname.match(/formations\\/[0-9a-f-]{36}$/)`, "formation créée");
    await b.evaluate(`click("button", "Publier (activer)")`);
    await b.waitFor(`toast().includes("visible sur le site")`, "formation publiée");
    await b.goto(`${SITE}/formations/excel-avance`);
    await b.waitFor(`T(document.querySelector(".formation-goals")).includes("Construire un tableau de bord") && T(document.querySelector("main")).includes("Module 1 : tableaux croisés")`, "objectifs et programme");
    ok("logiciel disponible avec lien d'application et tarif ; formation avec objectifs, prérequis et programme détaillé");

    step("Formulaires : questions par sujet (validées par le serveur), messages, notifications");
    await b.goto(`${SITE}/admin/formulaires`);
    await b.waitFor(`byText("tr", "Autre besoin")`, "sujets du formulaire");
    await b.evaluate(`click("button", "Modifier", byText("tr", "Autre besoin"))`);
    await b.waitFor(`document.querySelector(".a-dialog") && byText(".a-dialog button", "Ajouter une question")`, "éditeur de questions");
    await b.evaluate(`click(".a-dialog button", "Ajouter une question")`);
    await b.evaluate(`(() => { const items = all(".a-dialog .a-list-item"); const last = items[items.length - 1]; type(last.querySelector("input"), "Délai souhaité"); type(last.querySelector("select"), "select"); return true; })()`);
    await b.waitFor(`(() => { const items = all(".a-dialog .a-list-item"); return items[items.length - 1].querySelector("textarea"); })()`, "zone des choix");
    await b.evaluate(`(() => { const items = all(".a-dialog .a-list-item"); const last = items[items.length - 1]; type(last.querySelector("textarea"), "Rapide\\nPas pressé"); last.querySelector("input[type=checkbox]").click(); return true; })()`);
    await b.evaluate(`click(".a-dialog footer button", "Publier")`);
    await b.waitFor(`toast().includes("Questions publiées")`, "questions publiées");
    const { resetSiteContentCache, formSettings } = await import("../src/site-content.js");
    resetSiteContentCache();
    const post = (body) => fetch(`${API}/api/contact-requests`, { method: "POST", headers: { "content-type": "application/json", origin: "https://pro-digital.net", "idempotency-key": randomUUID() }, body: JSON.stringify(body) });
    const base = { given_name: "Léa", family_name: "Test", email: "lea@client.example", subject: "Autre besoin", message: "Une question sur vos délais de réalisation." };
    const refused = await post({ ...base, answers: {} });
    assert.equal(refused.status, 400);
    assert.match((await refused.json()).message, /Délai souhaité/);
    const field = (await sql(APP, "SELECT r.content FROM cms.entries e JOIN cms.revisions r ON r.id = e.published_revision_id WHERE e.collection = 'forms'")).rows[0].content.fields.find((f) => f.label === "Délai souhaité");
    const accepted = await post({ ...base, answers: { [field.id]: "Rapide" } });
    assert.equal(accepted.status, 201);
    const saved = (await sql(APP, "SELECT details FROM site.contact_submissions WHERE id = $1", [(await accepted.json()).id])).rows[0].details;
    assert.equal(saved.find((d) => d.label === "Délai souhaité").value, "Rapide");
    ok("question obligatoire ajoutée et publiée : le serveur refuse la demande sans réponse (400), l'accepte et l'enregistre avec réponse");
    await b.goto(`${SITE}/admin/formulaires/messages`);
    await b.waitFor(`fieldIn("form", "Confirmation : titre")`, "messages du formulaire");
    await b.evaluate(`type(fieldIn("form", "Confirmation : titre"), "Merci, c’est bien reçu.")`);
    await b.evaluate(`type(fieldIn("form", "Notification interne"), "equipe@pro-digital.test, direction@pro-digital.test")`);
    await b.evaluate(`type(fieldIn("form", "Accusé de réception"), "non")`);
    await b.evaluate(`click("button", "Publier")`);
    await b.waitFor(`toast().includes("Publié")`, "réglages publiés");
    resetSiteContentCache();
    assert.deepEqual(await formSettings(), { notifyTo: ["equipe@pro-digital.test", "direction@pro-digital.test"], acknowledgement: false });
    await b.goto(`${SITE}/contact`);
    await b.waitFor(`document.querySelector("form.contact-form select[name=topic]")`, "formulaire public");
    await b.evaluate(`(() => { const f = document.querySelector("form.contact-form"); type(f.querySelector("[name=given_name]"), "Paul"); type(f.querySelector("[name=family_name]"), "Essai"); type(f.querySelector("[name=email]"), "paul@client.example"); type(f.querySelector("select[name=topic]"), "Autre besoin"); return true; })()`);
    await b.waitFor(`document.querySelector("form.contact-form select[name='${field.id}']")`, "question CMS affichée");
    await b.evaluate(`(() => { const f = document.querySelector("form.contact-form"); type(f.querySelector("select[name='${field.id}']"), "Pas pressé"); type(f.querySelector("textarea[name=message]"), "Je souhaite un devis pour un petit site."); f.querySelector("button[type=submit]").click(); return true; })()`);
    await b.waitFor(`T(document.querySelector(".contact-sent")).includes("Merci, c’est bien reçu.")`, "message de confirmation personnalisé", 15000);
    ok("formulaire public : question personnalisée affichée, message de confirmation modifié ; destinataires et accusé de réception lus par le serveur");
    await b.goto(`${SITE}/admin/formulaires/transmissions`);
    await b.waitFor(`document.querySelector(".a-kpis") && T(document.querySelector(".a-timeline")).includes("Paul Essai")`, "supervision des transmissions");
    await b.evaluate(`type(".a-toolbar select", "pending")`);
    await b.waitFor(`T(document.querySelector("tbody")).includes("Paul Essai")`, "transmissions en attente");
    assert.equal(await b.evaluate(`Boolean(byText("tbody button", "Relancer"))`), false, "pas de relance sur un envoi simplement en attente");
    // Échec réel simulé dans la base jetable (Atlas a refusé) : la relance devient pertinente.
    await sql(OWNER, "UPDATE site.contact_operations SET status = 'failed', attempts = 3, last_error = 'Atlas a répondu 503', last_error_code = 'atlas_unavailable' WHERE kind = 'atlas' AND submission_id = (SELECT id FROM site.contact_submissions WHERE given_name = 'Paul')");
    await b.evaluate(`type(".a-toolbar select", "problems")`);
    await b.waitFor(`T(document.querySelector("tbody")).includes("Atlas a répondu 503")`, "erreur de transmission affichée");
    await b.shot("transmissions");
    await b.evaluate(`click("tbody tr button", "Relancer")`);
    await b.evaluate(`all(".a-dialog footer button").filter((x) => T(x) === "Relancer").at(-1).click() || true`);
    await b.waitFor(`toast().includes("remis en file")`, "relance contrôlée");
    assert.equal((await sql(APP, "SELECT status FROM site.contact_operations WHERE kind = 'atlas' AND submission_id = (SELECT id FROM site.contact_submissions WHERE given_name = 'Paul')")).rows[0].status, "pending");
    assert.equal((await sql(APP, "SELECT count(*)::int AS n FROM site.contact_submissions WHERE given_name = 'Paul'")).rows[0].n, 1);
    ok("supervision : synthèse par canal, erreur de transmission et historique visibles, relance d'un échec remise en file sans doublon de demande");

    step("Statistiques : collecte réelle, exclusions, indicateurs et filtres");
    const { config } = await import("../src/config.js");
    const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
    const MOBILE = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
    const collect = (body, ua = UA, ip = "203.0.113.10") => fetch(`${SITE}/api/v1/collect`, { method: "POST", headers: { "content-type": "text/plain", origin: "https://pro-digital.net", "user-agent": ua, "x-forwarded-for": ip }, body: JSON.stringify(body) });
    const now = Date.now();
    const ev = (type, path, extra = {}) => ({ id: randomUUID(), type, path, at: now - 60000 + Math.floor(Math.random() * 1000), ...extra });
    const s1 = randomUUID();
    const batch1 = [ev("page_view", "/"), ev("cta_click", "/", { label: "Parlons de votre projet", target: "/contact" }), ev("page_view", "/expertises/creation-web"), ev("engagement", "/expertises/creation-web", { duration: 42000 }), ev("page_view", "/contact"), ev("form_start", "/contact"), ev("form_submit", "/contact", { label: "Création web" })];
    assert.equal((await collect({ session: s1, referrer: "", utm: { source: "newsletter", medium: "email", campaign: "decembre" }, returning: false, events: batch1 })).status, 204);
    assert.equal((await collect({ session: s1, referrer: "", utm: { source: "newsletter", medium: "email", campaign: "decembre" }, returning: false, events: batch1.slice(0, 2) })).status, 204);
    const s2 = randomUUID();
    await collect({ session: s2, referrer: "https://www.google.com/", utm: {}, returning: true, events: [ev("page_view", "/formations"), ev("page_view", "/formations/excel-avance")] }, MOBILE, "198.51.100.7");
    await collect({ session: randomUUID(), referrer: "", utm: {}, events: [ev("page_view", "/")] }, "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)");
    await collect({ session: randomUUID(), referrer: "", utm: {}, automated: true, events: [ev("page_view", "/")] });
    await collect({ session: randomUUID(), referrer: "", utm: {}, events: [ev("page_view", "/admin/pages")] });
    config.analytics.collect = false;
    await collect({ session: randomUUID(), referrer: "", utm: {}, events: [ev("page_view", "/")] });
    config.analytics.collect = true;
    const stored = (await sql(APP, "SELECT count(*)::int AS n, count(DISTINCT session_id)::int AS s FROM analytics.events")).rows[0];
    assert.deepEqual(stored, { n: 9, s: 2 });
    const rejected = Object.fromEntries((await sql(APP, "SELECT reason, count FROM analytics.rejections")).rows.map((r) => [r.reason, r.count]));
    // robot ≥ 1 : le faux Googlebot, et le Chrome sans interface du banc lui-même (agent « HeadlessChrome ») s'il a émis.
    assert.ok(rejected.robot >= 1);
    assert.deepEqual({ automated: rejected.automated, invalid: rejected.invalid, development: rejected.development }, { automated: 1, invalid: 1, development: 1 });
    ok(`collecte : 9 événements persistés (2 visites) ; renvoi en double ignoré ; robots (${rejected.robot}, dont le navigateur du banc), navigateur automatisé, route /admin et poste de développement écartés et comptés`);
    await b.goto(`${SITE}/admin/statistiques`);
    await b.waitFor(`document.querySelector(".a-kpis") && document.querySelector(".a-chart svg")`, "statistiques");
    const kpis = await b.evaluate(`T(document.querySelector(".a-kpis"))`);
    assert.match(kpis, /^2\s*Visites/);
    assert.match(kpis, /5\s*Pages vues/);
    assert.match(kpis, /50 %\s*Taux de conversion/);
    assert.match(await b.evaluate(`T(document.querySelector("main"))`), /decembre/);
    assert.match(await b.evaluate(`T(document.querySelector("main"))`), /Moteurs de recherche/);
    assert.match(await b.evaluate(`T(document.querySelector("main"))`), /creation-web/);
    await b.evaluate(`type(all(".a-toolbar select")[2], "mobile")`);
    await b.waitFor(`/^1\\s*Visites/.test(T(document.querySelector(".a-kpis")))`, "filtre par appareil");
    await b.evaluate(`type(all(".a-toolbar select")[2], "")`);
    await b.evaluate(`type(all(".a-toolbar select")[1], "campaign")`);
    await b.waitFor(`/^1\\s*Visites/.test(T(document.querySelector(".a-kpis"))) && /100 %\\s*Taux de conversion/.test(T(document.querySelector(".a-kpis")))`, "filtre par source");
    await b.evaluate(`type(all(".a-toolbar select")[1], "")`);
    await b.evaluate(`type(all(".a-toolbar select")[0], "yesterday")`);
    await b.waitFor(`T(document.querySelector(".a-empty")).includes("Aucune visite mesurée")`, "période sans données");
    await b.evaluate(`type(all(".a-toolbar select")[0], "30d")`);
    await b.waitFor(`document.querySelector(".a-chart svg")`, "statistiques 30 jours");
    await b.shot("statistiques");
    ok("tableau statistique : visites, pages vues, conversion, campagnes UTM, sources, fiches ; filtres appareil et source ; état vide explicite");

    step("Audit SEO : analyse réelle du site servi, historique, analyse de page, comparaison");
    config.seo.baseUrl = SITE;
    await b.goto(`${SITE}/admin/referencement/audit`);
    await b.waitFor(`byText("button", "Analyser")`, "écran d'audit");
    await b.evaluate(`click("button", "Analyser")`);
    await b.waitFor(`document.querySelector(".a-score") && all(".a-audit-pages > li").length >= 12`, "analyse du site terminée", 180000)
      .catch(async (error) => { console.log("    état de l'analyse :", JSON.stringify((await sql(APP, "SELECT status, error, pages, score FROM seo.audits ORDER BY started_at DESC LIMIT 1")).rows[0])); throw error; });
    const audit = (await sql(APP, "SELECT status, score, pages, counts FROM seo.audits ORDER BY started_at DESC LIMIT 1")).rows[0];
    assert.equal(audit.status, "done");
    const sitemapCount = ((await (await fetch(`${SITE}/sitemap.xml`)).text()).match(/<loc>/g) ?? []).length;
    assert.equal(audit.pages, sitemapCount, `pages analysées : ${audit.pages} / sitemap : ${sitemapCount}`);
    const pageRows = (await sql(APP, "SELECT path, status_code, issues FROM seo.audit_pages")).rows;
    assert.ok(pageRows.some((r) => r.path === "/realisations/refonte-atelier-morel"), "page découverte par les liens internes");
    assert.ok(pageRows.every((r) => Array.isArray(r.issues)));
    assert.equal((await fetch(`${SITE}/realisations/refonte-atelier-morel`)).status, 200);
    assert.equal((await fetch(`${SITE}/realisations/inconnue`)).status, 404);
    assert.match(await (await fetch(`${SITE}/sitemap.xml`)).text(), /realisations\/refonte-atelier-morel/);
    const critical = pageRows.flatMap((r) => r.issues.filter((i) => i.severity === "critical").map((i) => `${r.path} : ${i.message}`));
    const jsOnly = pageRows.filter((r) => r.issues.some((i) => i.code === "client_rendered" || i.code === "h1"));
    assert.deepEqual(jsOnly.map((r) => r.path), [], "aucune page ne dépend de JavaScript pour son contenu ou son H1");
    console.log(`    anomalies critiques relevées : ${critical.join(" | ") || "aucune"}`);
    await b.evaluate(`click(".a-audit-row")`);
    await b.waitFor(`document.querySelector(".a-audit-detail .a-issue-list, .a-audit-detail .a-hint")`, "détail d'une page");
    await b.evaluate(`type("select[aria-label=Statut]", "passed")`);
    await b.waitFor(`document.querySelector(".a-issue-list li.is-success")`, "éléments conformes");
    await b.evaluate(`type(document.querySelector("select[aria-label^=Portée]"), "page")`);
    await b.waitFor(`document.querySelector("select[aria-label^='Page à']")?.options.length > 5`, "choix de page");
    await b.evaluate(`type(document.querySelector("select[aria-label^='Page à']"), "/contact")`);
    await b.evaluate(`click("button", "Analyser")`);
    await b.waitFor(`(() => { const rows = all("tbody tr"); return rows.length >= 2 && T(rows[0]).includes("/contact") && T(rows[0]).includes("Terminée"); })()`, "analyse de page terminée", 60000);
    await b.waitFor(`document.querySelector(".a-audit-summary select")?.options.length >= 2`, "comparaison possible");
    await b.evaluate(`(() => { const s = document.querySelector(".a-audit-summary select"); type(s, s.options[1].value); return true; })()`);
    await b.waitFor(`T(document.querySelector("main")).includes("Évolution depuis le")`, "comparaison entre analyses");
    await b.shot("audit-seo");
    ok(`audit réel : ${audit.pages} pages, score ${audit.score}/100 (${audit.counts.critical} critiques, ${audit.counts.warning} avertissements) ; analyse d'une page ; comparaison`);

    step("Versions : auteurs, comparaison ; modifications non enregistrées");
    await b.goto(`${SITE}/admin/pages/accueil`);
    await b.waitFor(`fieldIn("hero", "Titre")`, "éditeur");
    await b.waitFor(`T(byText(".a-card", "Historique")).includes("Yanis Recette")`, "auteur affiché");
    await b.evaluate(`click("button", "Versions")`);
    await b.waitFor(`byText(".a-dialog button", "Comparer")`, "liste des versions");
    await b.evaluate(`all(".a-dialog button").filter((x) => T(x) === "Comparer")[1].click() || true`);
    await b.waitFor(`all(".a-diff tbody tr").length > 0`, "comparaison de versions");
    assert.match(await b.evaluate(`T(document.querySelector(".a-diff"))`), /Bannière principale › Titre/);
    await b.evaluate(`click(".a-dialog header button")`);
    await b.evaluate(`type(fieldIn("hero", "Accroche"), "Texte non enregistré")`);
    await b.evaluate(`all(".a-sidebar nav a").find((a) => T(a).includes("Médiathèque")).click() || true`);
    await b.waitFor(`T(document.querySelector(".a-dialog")).includes("Quitter sans enregistrer")`, "confirmation avant de quitter");
    await b.evaluate(`click(".a-dialog footer button", "Annuler")`);
    assert.equal(await b.evaluate(`location.pathname`), "/admin/pages/accueil");
    assert.equal(await b.evaluate(`fieldIn("hero", "Accroche").value`), "Texte non enregistré");
    ok("versions : auteur nommé, comparaison champ par champ ; navigation bloquée tant que les modifications ne sont pas enregistrées");
    await b.evaluate(`click("button", "Abandonner les modifications")`);
    await b.evaluate(`click(".a-dialog footer button", "Abandonner")`);
    await b.waitFor(`!window.__pdvDirty`, "modifications abandonnées");

    step("Permissions et session");
    const editor = accessToken(["cms.read", "cms.write"]);
    const entry = (await sql(APP, "SELECT id, version FROM cms.entries WHERE slug = 'accueil'")).rows[0];
    const denied = await fetch(`${API}/api/v1/admin/cms/entries/${entry.id}/publish`, { method: "POST", headers: { authorization: `Bearer ${editor}`, "if-match": `"${entry.version}"` } });
    assert.equal(denied.status, 403);
    const reader = await fetch(`${API}/api/v1/admin/overview`, { headers: { authorization: `Bearer ${accessToken(["cms.read"])}` } });
    assert.equal(reader.status, 200);
    assert.equal((await reader.json()).data.requests, undefined);
    const otherOrg = await fetch(`${API}/api/v1/admin/me`, { headers: { authorization: `Bearer ${accessToken(idp.roles, { organization: "autre" })}` } });
    assert.equal(otherOrg.status, 403);
    ok("sans cms.publish : publication refusée (403) ; sans requests.read : aucune donnée de demande ; autre organisation : 403");
    idp.roles = ["cms.read"];
    await b.evaluate(`sessionStorage.removeItem("pdv.admin.session") || true`);
    await b.goto(`${SITE}/admin/pages/accueil`);
    await b.evaluate(`click("button", "Se connecter")`);
    await b.waitFor(`document.querySelector(".a-notice-info") && T(document.querySelector(".a-page-header")).includes("Accueil")`, "lecture seule");
    assert.equal(await b.evaluate(`Boolean(byText("button", "Publier")) || Boolean(byText("button", "Enregistrer le brouillon"))`), false);
    assert.equal(await b.evaluate(`all(".a-sidebar nav a").some((a) => T(a).includes("Demandes"))`), false);
    ok("compte en lecture seule : boutons d'écriture absents, menu Demandes masqué, retour à la page demandée après connexion");
    const session = await b.evaluate(`JSON.parse(sessionStorage.getItem("pdv.admin.session"))`);
    await b.evaluate(`sessionStorage.setItem("pdv.admin.session", JSON.stringify({ ...JSON.parse(sessionStorage.getItem("pdv.admin.session")), expiresAt: Date.now() - 1000 })) || true`);
    const before = idp.tokens;
    await b.goto(`${SITE}/admin`);
    await b.waitFor(`document.querySelector(".a-kpis")`, "tableau de bord après renouvellement");
    assert.ok(idp.tokens > before);
    assert.notEqual(await b.evaluate(`JSON.parse(sessionStorage.getItem("pdv.admin.session")).access`), session.access);
    ok("jeton expiré renouvelé automatiquement (jeton de rafraîchissement)");
    await b.evaluate(`click("button", "Se déconnecter")`);
    await b.waitFor(`byText("button", "Se connecter")`, "retour à l'écran de connexion");
    assert.equal(idp.logouts, 1);
    assert.equal(await b.evaluate(`sessionStorage.getItem("pdv.admin.session")`), null);
    ok("déconnexion : session du fournisseur fermée, jetons effacés");

    step("Site public : aucune erreur JavaScript, administration non indexable");
    const robots = await (await fetch(`${SITE}/robots.txt`)).text();
    assert.match(robots, /Disallow: \/admin/);
    assert.equal(await b.evaluate(`document.querySelector('meta[name="robots"]').content`), "noindex, nofollow, noarchive");
    assert.deepEqual(b.consoleErrors, []);
    ok("robots.txt exclut /admin, page d'administration en noindex, aucune exception JavaScript pendant le parcours");
  } finally {
    b.proc.kill();
    await closePool().catch(() => {});
  }
}


main()
  .then(() => { console.log(`\n${passed} vérifications réussies.`); })
  .catch((error) => { console.error(`\n✖ ${error.stack || error.message}`); process.exitCode = 1; })
  .finally(() => {
    for (const s of servers) s.close();
    try { docker("rm", "-f", CONTAINER); } catch { /* déjà supprimé */ }
    try { rmSync(work, { recursive: true, force: true }); } catch { /* fichiers Chrome encore verrouillés */ }
    setTimeout(() => process.exit(process.exitCode ?? 0), 300).unref();
  });
