// Audit SEO interne : analyse réelle des pages servies par le site (HTML tel que reçu par un moteur), sans service externe.
//
//   POST /api/v1/admin/seo/audits            { scope: "site" | "page", path? }   cms.write   → lance une analyse
//   GET  /api/v1/admin/seo/audits                                                cms.read    → historique
//   GET  /api/v1/admin/seo/audits/{id}                                           cms.read    → résultats par page
//
// Score interne (documenté, ce n'est PAS une note de Google) : chaque page part de 100 et perd 20 points par anomalie
// critique, 6 par avertissement et 1 par recommandation (minimum 0). Score global = moyenne des pages, diminuée de
// 5 points par anomalie critique et 2 par avertissement propres au site (robots.txt, sitemap), minimum 0.

import { createHash } from "node:crypto";
import { config } from "./config.js";
import { features, getPool } from "./db.js";
import { HttpError, readJson } from "./http.js";

const UA = "ProDigital-SEO-Audit/1.0 (+audit interne du site)";
const PENALTY = { critical: 20, warning: 6, info: 1 };
let running = null;

const decode = (s) => String(s ?? "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&#39;|&apos;/g, "'")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)));
const strip = (s) => decode(String(s ?? "").replace(/<[^>]*>/g, " ")).replace(/\s+/g, " ").trim();
function attrs(tag) {
  const out = {};
  for (const m of tag.matchAll(/([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) out[m[1].toLowerCase()] = decode(m[2] ?? m[3] ?? m[4] ?? "");
  return out;
}

/** Extraction des éléments utiles au référencement depuis le HTML brut. */
export function parseHtml(html) {
  const head = (/<head\b[\s\S]*?<\/head>/i.exec(html) ?? [""])[0];
  const body = html.replace(/<script\b[\s\S]*?<\/script>/gi, " ").replace(/<style\b[\s\S]*?<\/style>/gi, " ");
  const metas = [...html.matchAll(/<meta\b([^>]*)>/gi)].map((m) => attrs(m[1]));
  const meta = (key) => metas.find((m) => (m.name ?? m.property ?? "").toLowerCase() === key)?.content;
  const links = [...html.matchAll(/<link\b([^>]*)>/gi)].map((m) => attrs(m[1]));
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)].map((m) => ({ ...attrs(m[1]), content: m[2] }));
  return {
    lang: attrs((/<html\b([^>]*)>/i.exec(html) ?? ["", ""])[1]).lang ?? "",
    title: strip((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html) ?? [])[1] ?? ""),
    titles: (html.match(/<title[^>]*>/gi) ?? []).length,
    description: meta("description"),
    robots: meta("robots") ?? "",
    viewport: meta("viewport"),
    og: Object.fromEntries(["og:title", "og:description", "og:image", "og:url", "og:type"].map((k) => [k, meta(k)])),
    twitter: Object.fromEntries(["twitter:card", "twitter:title", "twitter:description", "twitter:image"].map((k) => [k, meta(k)])),
    canonical: links.find((l) => (l.rel ?? "").toLowerCase() === "canonical")?.href,
    headings: [...body.matchAll(/<h([1-6])\b[^>]*>([\s\S]*?)<\/h\1>/gi)].map((m) => ({ level: Number(m[1]), text: strip(m[2]) })),
    anchors: [...body.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)].map((m) => { const a = attrs(m[1]); return { href: a.href, text: strip(m[2]), label: a["aria-label"] ?? "", hasImgAlt: /<img\b[^>]*\balt="[^"]+"/i.test(m[2]), hasSvg: /<svg/i.test(m[2]) }; }),
    images: [...body.matchAll(/<img\b([^>]*)>/gi)].map((m) => attrs(m[1])),
    buttons: [...body.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/gi)].map((m) => ({ ...attrs(m[1]), text: strip(m[2]) })),
    jsonLd: scripts.filter((s) => (s.type ?? "").toLowerCase() === "application/ld+json").map((s) => s.content),
    microdata: /\bitemscope\b/i.test(html),
    headScripts: (head.match(/<script\b[^>]*\bsrc=/gi) ?? []).length,
    stylesheets: links.filter((l) => (l.rel ?? "").toLowerCase() === "stylesheet").length,
    text: strip(body.replace(/<(header|footer|nav)\b[\s\S]*?<\/\1>/gi, " ")),
  };
}

async function fetchTraced(url, { method = "GET", timeout = 15000 } = {}) {
  const chain = [];
  let current = url;
  const started = Date.now();
  for (let hop = 0; hop < 6; hop += 1) {
    const t0 = Date.now();
    const res = await fetch(current, { method, redirect: "manual", signal: AbortSignal.timeout(timeout), headers: { "User-Agent": UA, "Accept-Encoding": "gzip, br", Accept: method === "GET" ? "text/html,application/xhtml+xml,*/*" : "*/*" } });
    const ttfb = Date.now() - t0;
    if (res.status >= 300 && res.status < 400 && res.headers.get("location")) {
      chain.push({ url: current, status: res.status });
      current = new URL(res.headers.get("location"), current).toString();
      await res.body?.cancel().catch(() => {});
      continue;
    }
    const buf = method === "GET" ? Buffer.from(await res.arrayBuffer()) : Buffer.alloc(0);
    return { url: current, status: res.status, headers: res.headers, body: buf, chain, ttfb, total: Date.now() - started };
  }
  throw Object.assign(new Error("Trop de redirections"), { code: "redirect_loop", chain });
}

function robotsRules(text) {
  const rules = [];
  let applies = false;
  for (const line of String(text).split(/\r?\n/)) {
    const [k, ...v] = line.split(":");
    const key = k.trim().toLowerCase();
    const value = v.join(":").trim();
    if (key === "user-agent") applies = value === "*";
    else if (applies && (key === "disallow" || key === "allow") && value) rules.push({ allow: key === "allow", path: value });
  }
  return (path) => {
    const hit = rules.filter((r) => path.startsWith(r.path)).sort((a, b) => b.path.length - a.path.length)[0];
    return hit ? !hit.allow : false;
  };
}

const issue = (severity, category, code, message, recommendation, detail) => ({ severity, category, code, message, recommendation, ...(detail ? { detail } : {}) });
const pass = (category, code, message) => ({ category, code, message });

/** Contrôles d'une page à partir de sa réponse HTTP et de son HTML. */
export function checkPage(page, ctx) {
  const issues = [];
  const passed = [];
  const { res, html } = page;
  const p = html ? parseHtml(html) : null;
  const ok = (cond, okArgs, koArgs) => (cond ? passed.push(pass(...okArgs)) : issues.push(issue(...koArgs)));

  // HTTP et redirections
  ok(res.status === 200, ["technique", "http", `Réponse HTTP ${res.status}`], ["critical", "technique", "http", `Réponse HTTP ${res.status}`, "Une page publiée doit répondre 200. Vérifiez qu'elle existe et qu'elle est publiée."]);
  if (res.chain.length) issues.push(issue(res.chain.length > 1 ? "warning" : "info", "technique", "redirect", `${res.chain.length} redirection(s) avant la page (${res.chain.map((c) => c.status).join(" → ")})`, "Faites pointer les liens directement vers l'adresse finale.", res.chain.map((c) => c.url).join(" → ")));
  const metrics = { ttfb_ms: res.ttfb, total_ms: res.total, bytes: res.body.length, compressed: Boolean(res.headers.get("content-encoding")), redirects: res.chain.length };
  if (!p) return { issues, passed, metrics };
  Object.assign(metrics, { scripts: p.headScripts, stylesheets: p.stylesheets, images: p.images.length, links: p.anchors.length, words: p.text ? p.text.split(" ").length : 0 });

  // Indexation
  const noindex = /noindex/i.test(p.robots) || /noindex/i.test(res.headers.get("x-robots-tag") ?? "");
  if (noindex && ctx.inSitemap) issues.push(issue("critical", "indexation", "noindex", "Page déclarée au sitemap mais exclue de l'index (noindex)", "Retirez la directive noindex ou retirez la page du sitemap."));
  else if (noindex) issues.push(issue("info", "indexation", "noindex", "Page exclue de l'index (noindex)", "Normal pour une page d'erreur ou privée ; sinon retirez la directive."));
  else passed.push(pass("indexation", "noindex", "Page indexable"));
  if (ctx.disallowed) issues.push(issue("critical", "indexation", "robots", "Page bloquée par robots.txt", "Autorisez l'adresse dans robots.txt si elle doit être référencée."));
  if (!ctx.inSitemap && res.status === 200 && !noindex) issues.push(issue("info", "indexation", "sitemap_missing", "Page absente du sitemap XML", "Ajoutez-la au sitemap pour faciliter sa découverte (le sitemap est régénéré au build)."));

  // Page servie sans pré-rendu (créée depuis l'administration) : le contenu n'existe qu'après exécution de JavaScript.
  if (/<div id="root"><\/div>/.test(html)) issues.push(issue("warning", "technique", "client_rendered", "Page sans pré-rendu : contenu affiché par JavaScript", "Google exécute JavaScript et lit la page ; les autres robots ne voient que la coquille. Un rendu serveur des pages créées depuis l'administration est prévu (voir documentation)."));

  // Titre et description
  const t = p.title;
  if (!t) issues.push(issue("critical", "contenu", "title", "Titre (<title>) absent", "Renseignez un titre SEO unique pour la page."));
  else if (t.length < 25 || t.length > 65) issues.push(issue("warning", "contenu", "title_length", `Titre de ${t.length} caractères`, "Visez 25 à 65 caractères, mots-clés importants en premier.", t));
  else passed.push(pass("contenu", "title", `Titre de ${t.length} caractères`));
  if (t && ctx.duplicates.title.get(t) > 1) issues.push(issue("warning", "contenu", "title_duplicate", "Titre identique à celui d'une autre page", "Chaque page doit avoir un titre unique.", t));
  const d = p.description ?? "";
  if (!d) issues.push(issue("critical", "contenu", "description", "Méta-description absente", "Rédigez une description de 120 à 160 caractères."));
  else if (d.length < 70 || d.length > 170) issues.push(issue("warning", "contenu", "description_length", `Méta-description de ${d.length} caractères`, "Visez 120 à 160 caractères.", d));
  else passed.push(pass("contenu", "description", `Méta-description de ${d.length} caractères`));
  if (d && ctx.duplicates.description.get(d) > 1) issues.push(issue("warning", "contenu", "description_duplicate", "Méta-description identique à celle d'une autre page", "Rédigez une description propre à chaque page."));

  // Titres H1-H6
  const h1 = p.headings.filter((h) => h.level === 1);
  if (!h1.length) issues.push(issue("critical", "contenu", "h1", "Aucun titre H1", "Chaque page doit avoir un titre principal H1."));
  else if (h1.length > 1) issues.push(issue("warning", "contenu", "h1_multiple", `${h1.length} titres H1`, "Gardez un seul H1 par page."));
  else passed.push(pass("contenu", "h1", "Un seul H1"));
  const skips = [];
  for (let i = 1; i < p.headings.length; i += 1) if (p.headings[i].level > p.headings[i - 1].level + 1) skips.push(`H${p.headings[i - 1].level} → H${p.headings[i].level} (« ${p.headings[i].text.slice(0, 40)} »)`);
  if (skips.length) issues.push(issue("info", "contenu", "heading_order", `Niveaux de titres sautés (${skips.length})`, "Enchaînez les niveaux sans saut (H2 puis H3…).", skips.slice(0, 5).join(" ; ")));
  else if (p.headings.length) passed.push(pass("contenu", "heading_order", "Hiérarchie des titres continue"));
  if (metrics.words < 150 && res.status === 200 && !noindex) issues.push(issue("info", "contenu", "thin", `Contenu court (${metrics.words} mots)`, "Développez le contenu utile de la page."));
  if (p.text && ctx.duplicates.text.get(createHash("sha256").update(p.text).digest("hex")) > 1) issues.push(issue("warning", "contenu", "duplicate_content", "Contenu identique à une autre page", "Différenciez le contenu ou indiquez une URL canonique."));

  // Canonique
  if (!p.canonical) issues.push(issue("warning", "technique", "canonical", "URL canonique absente", "Déclarez <link rel=\"canonical\"> vers l'adresse officielle."));
  else {
    let canon;
    try { canon = new URL(p.canonical, page.url); } catch { canon = null; }
    const self = new URL(page.url);
    if (!canon) issues.push(issue("warning", "technique", "canonical_invalid", "URL canonique invalide", "Corrigez l'adresse canonique.", p.canonical));
    else if (canon.pathname.replace(/\/$/, "") !== self.pathname.replace(/\/$/, "")) issues.push(issue("warning", "technique", "canonical_other", "La canonique désigne une autre page", "Vérifiez que c'est voulu.", canon.href));
    else passed.push(pass("technique", "canonical", "URL canonique cohérente"));
  }

  // Partage (Open Graph, réseaux sociaux)
  const ogMissing = Object.entries(p.og).filter(([k, v]) => !v && k !== "og:type").map(([k]) => k);
  if (ogMissing.length) issues.push(issue("warning", "partage", "open_graph", `Open Graph incomplet (${ogMissing.join(", ")})`, "Renseignez titre, description, image et URL de partage."));
  else passed.push(pass("partage", "open_graph", "Métadonnées Open Graph complètes"));
  if (!p.twitter["twitter:card"]) issues.push(issue("info", "partage", "twitter", "Carte de partage X/Twitter absente", "Ajoutez twitter:card (summary_large_image)."));
  else passed.push(pass("partage", "twitter", "Carte de partage présente"));

  // Données structurées
  const invalidLd = p.jsonLd.filter((j) => { try { JSON.parse(j); return false; } catch { return true; } });
  if (invalidLd.length) issues.push(issue("critical", "donnees", "jsonld_invalid", "Données structurées JSON-LD invalides", "Corrigez la syntaxe JSON des données structurées."));
  else if (p.jsonLd.length || p.microdata) passed.push(pass("donnees", "structured", p.jsonLd.length ? `${p.jsonLd.length} bloc(s) JSON-LD valides` : "Microdonnées schema.org présentes"));
  else issues.push(issue("info", "donnees", "structured", "Aucune donnée structurée détectée", "Ajoutez des données schema.org (Organisation, Service, FAQ…)."));

  // Images
  const noAlt = p.images.filter((i) => i.alt === undefined);
  if (noAlt.length) issues.push(issue("warning", "accessibilite", "img_alt", `${noAlt.length} image(s) sans attribut alt`, "Renseignez un texte alternatif (ou alt=\"\" pour une image décorative).", noAlt.slice(0, 5).map((i) => i.src).join(" ; ")));
  else if (p.images.length) passed.push(pass("accessibilite", "img_alt", `${p.images.length} image(s) avec attribut alt`));
  const noSize = p.images.filter((i) => !i.width && !i.height);
  if (noSize.length > 3) issues.push(issue("info", "performance", "img_dimensions", `${noSize.length} images sans dimensions déclarées`, "Indiquez largeur/hauteur pour limiter les décalages de mise en page."));

  // Accessibilité
  ok(Boolean(p.lang), ["accessibilite", "lang", `Langue déclarée (${p.lang})`], ["warning", "accessibilite", "lang", "Langue de la page non déclarée", "Ajoutez lang=\"fr\" sur la balise html."]);
  const emptyLinks = p.anchors.filter((a) => a.href && !a.text && !a.label && !a.hasImgAlt);
  if (emptyLinks.length) issues.push(issue("warning", "accessibilite", "link_name", `${emptyLinks.length} lien(s) sans intitulé accessible`, "Ajoutez un texte ou un aria-label.", emptyLinks.slice(0, 5).map((a) => a.href).join(" ; ")));
  const emptyButtons = p.buttons.filter((b) => !b.text && !b["aria-label"] && !b.title);
  if (emptyButtons.length) issues.push(issue("warning", "accessibilite", "button_name", `${emptyButtons.length} bouton(s) sans intitulé accessible`, "Ajoutez un texte ou un aria-label."));
  if (!emptyLinks.length && !emptyButtons.length) passed.push(pass("accessibilite", "names", "Liens et boutons nommés"));

  // Mobile
  if (!p.viewport) issues.push(issue("critical", "mobile", "viewport", "Balise viewport absente", "Ajoutez <meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">."));
  else if (/user-scalable\s*=\s*no|maximum-scale\s*=\s*1(\.0)?\b/i.test(p.viewport)) issues.push(issue("warning", "mobile", "zoom", "Zoom bloqué sur mobile", "Autorisez le zoom (retirez user-scalable=no / maximum-scale=1)."));
  else passed.push(pass("mobile", "viewport", "Affichage adapté au mobile (viewport)"));

  // Performance mesurable
  if (res.ttfb > 1800) issues.push(issue("critical", "performance", "ttfb", `Temps de réponse serveur de ${res.ttfb} ms`, "Visez moins de 800 ms (cache, hébergement)."));
  else if (res.ttfb > 800) issues.push(issue("warning", "performance", "ttfb", `Temps de réponse serveur de ${res.ttfb} ms`, "Visez moins de 800 ms."));
  else passed.push(pass("performance", "ttfb", `Réponse serveur en ${res.ttfb} ms`));
  if (!metrics.compressed && metrics.bytes > 2048) issues.push(issue("warning", "performance", "compression", "HTML servi sans compression", "Activez gzip ou brotli."));
  else passed.push(pass("performance", "compression", "HTML compressé"));
  if (metrics.bytes > 300 * 1024) issues.push(issue("warning", "performance", "weight", `HTML de ${Math.round(metrics.bytes / 1024)} Ko`, "Allégez le HTML initial."));

  // Liens de la page
  const broken = page.links.filter((l) => l.status >= 400 || l.status === 0);
  const brokenInternal = broken.filter((l) => l.internal);
  const brokenExternal = broken.filter((l) => !l.internal);
  if (brokenInternal.length) issues.push(issue("critical", "liens", "broken_internal", `${brokenInternal.length} lien(s) interne(s) cassé(s)`, "Corrigez ou retirez ces liens.", brokenInternal.slice(0, 8).map((l) => `${l.href} (${l.status || "injoignable"})`).join(" ; ")));
  if (brokenExternal.length) issues.push(issue("warning", "liens", "broken_external", `${brokenExternal.length} lien(s) externe(s) en erreur`, "Vérifiez ces liens.", brokenExternal.slice(0, 8).map((l) => `${l.href} (${l.status || "injoignable"})`).join(" ; ")));
  const redirected = page.links.filter((l) => l.internal && l.redirected);
  if (redirected.length) issues.push(issue("info", "liens", "internal_redirect", `${redirected.length} lien(s) interne(s) redirigé(s)`, "Pointez directement vers l'adresse finale.", redirected.slice(0, 5).map((l) => l.href).join(" ; ")));
  if (!broken.length) passed.push(pass("liens", "links", `${page.links.length} lien(s) vérifié(s), aucun cassé`));
  return { issues, passed, metrics };
}

export const scoreOf = (issues) => Math.max(0, 100 - issues.reduce((n, i) => n + (PENALTY[i.severity] ?? 0), 0));

async function pool(items, size, fn) {
  const out = [];
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } }));
  return out;
}

/** Analyse complète (ou d'une seule page) ; renvoie les résultats sans les enregistrer. */
export async function analyze(baseUrl, { path = null, maxPages = 150 } = {}) {
  const base = new URL(baseUrl);
  const site = { issues: [], passed: [] };
  const sameSite = (u) => u.host === base.host || u.host === `www.${base.host}` || `www.${u.host}` === base.host;

  // robots.txt et sitemap
  let disallowed = () => false;
  let sitemapUrls = [];
  try {
    const r = await fetchTraced(new URL("/robots.txt", base).toString());
    if (r.status === 200) {
      const txt = r.body.toString("utf8");
      disallowed = robotsRules(txt);
      site.passed.push(pass("indexation", "robots", "robots.txt présent"));
      if (!/sitemap:/i.test(txt)) site.issues.push(issue("warning", "indexation", "robots_sitemap", "robots.txt ne déclare pas le sitemap", "Ajoutez une ligne « Sitemap: https://…/sitemap.xml »."));
      if (/disallow:\s*\/\s*$/im.test(txt)) site.issues.push(issue("critical", "indexation", "robots_block_all", "robots.txt bloque tout le site", "Retirez « Disallow: / »."));
    } else site.issues.push(issue("warning", "indexation", "robots", `robots.txt absent (HTTP ${r.status})`, "Publiez un fichier robots.txt."));
  } catch { site.issues.push(issue("warning", "indexation", "robots", "robots.txt injoignable", "Vérifiez le serveur.")); }
  try {
    const r = await fetchTraced(new URL("/sitemap.xml", base).toString());
    const xml = r.body.toString("utf8");
    sitemapUrls = [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/g)].map((m) => m[1]);
    if (r.status !== 200 || !/<urlset/i.test(xml)) site.issues.push(issue("critical", "indexation", "sitemap", `Sitemap XML invalide ou absent (HTTP ${r.status})`, "Publiez un sitemap XML valide."));
    else site.passed.push(pass("indexation", "sitemap", `Sitemap XML valide (${sitemapUrls.length} adresses)`));
  } catch { site.issues.push(issue("critical", "indexation", "sitemap", "Sitemap XML injoignable", "Vérifiez le serveur.")); }
  const sitemapPaths = new Set(sitemapUrls.map((u) => { try { return new URL(u).pathname.replace(/\/$/, "") || "/"; } catch { return null; } }).filter(Boolean));
  const foreign = sitemapUrls.filter((u) => { try { return !sameSite(new URL(u)); } catch { return true; } });
  if (foreign.length) site.issues.push(issue("info", "indexation", "sitemap_host", `${foreign.length} adresse(s) du sitemap sur un autre domaine`, "Normal si l'analyse vise un environnement de test ; sinon corrigez le domaine.", foreign[0]));

  // Exploration
  const queue = path ? [path] : ["/", ...sitemapPaths];
  const seen = new Set();
  const pages = [];
  const linkStatus = new Map();
  while (queue.length && pages.length < (path ? 1 : maxPages)) {
    const p = queue.shift();
    if (seen.has(p)) continue;
    seen.add(p);
    const url = new URL(p, base).toString();
    let res;
    try { res = await fetchTraced(url); } catch (error) { res = { url, status: 0, headers: new Headers(), body: Buffer.alloc(0), chain: error.chain ?? [], ttfb: 0, total: 0 }; }
    linkStatus.set(p, { status: res.status, redirected: res.chain.length > 0 });
    const isHtml = /text\/html/i.test(res.headers.get("content-type") ?? "");
    const html = isHtml ? res.body.toString("utf8") : null;
    const parsed = html ? parseHtml(html) : null;
    const hrefs = [];
    for (const a of parsed?.anchors ?? []) {
      if (!a.href || /^(mailto:|tel:|javascript:|#)/i.test(a.href)) continue;
      let u;
      try { u = new URL(a.href, url); } catch { continue; }
      if (!/^https?:$/.test(u.protocol)) continue;
      const internal = sameSite(u);
      const key = internal ? (u.pathname.replace(/\/$/, "") || "/") : u.href.split("#")[0];
      hrefs.push({ href: internal ? key : key, internal });
      if (internal && !path && !seen.has(key) && !/\.[a-z0-9]{2,5}$/i.test(key) && !disallowed(key)) queue.push(key);
    }
    pages.push({ path: p, url, res, html, parsed, hrefs });
  }

  // Vérification des liens (internes non explorés, externes)
  const pending = new Set();
  for (const pg of pages) for (const h of pg.hrefs) if (!linkStatus.has(h.href)) pending.add(JSON.stringify(h));
  const toCheck = [...pending].map((s) => JSON.parse(s));
  const external = toCheck.filter((h) => !h.internal).slice(0, 60);
  const internalRest = toCheck.filter((h) => h.internal).slice(0, 200);
  await pool([...internalRest, ...external], 6, async (h) => {
    const target = h.internal ? new URL(h.href, base).toString() : h.href;
    try {
      let r = await fetchTraced(target, { method: "HEAD", timeout: 8000 });
      if ([403, 405, 501].includes(r.status)) r = await fetchTraced(target, { timeout: 8000 });
      // 401/403/429 d'un site tiers : non vérifiable, pas cassé.
      const status = !h.internal && [401, 403, 429].includes(r.status) ? 200 : r.status;
      linkStatus.set(h.href, { status, redirected: r.chain.length > 0 });
    } catch { linkStatus.set(h.href, { status: 0, redirected: false }); }
  });

  // Doublons détectables
  const count = (values) => values.reduce((m, v) => (v ? m.set(v, (m.get(v) ?? 0) + 1) : m), new Map());
  const okPages = pages.filter((pg) => pg.parsed && pg.res.status === 200);
  const duplicates = {
    title: count(okPages.map((pg) => pg.parsed.title)),
    description: count(okPages.map((pg) => pg.parsed.description)),
    text: count(okPages.map((pg) => (pg.parsed.text.length > 200 ? createHash("sha256").update(pg.parsed.text).digest("hex") : null))),
  };

  const results = pages.map((pg) => {
    const links = pg.hrefs.map((h) => ({ ...h, ...(linkStatus.get(h.href) ?? { status: 0 }) }));
    const { issues, passed, metrics } = checkPage({ url: pg.url, res: pg.res, html: pg.html, links }, { inSitemap: sitemapPaths.has(pg.path), disallowed: disallowed(pg.path), duplicates });
    return { url: pg.url, path: pg.path, status_code: pg.res.status, score: scoreOf(issues), issues, passed, metrics, title: pg.parsed?.title ?? "" };
  });
  const missingFromCrawl = [...sitemapPaths].filter((p) => !seen.has(p));
  if (!path && missingFromCrawl.length) site.issues.push(issue("info", "indexation", "sitemap_unreached", `${missingFromCrawl.length} adresse(s) du sitemap non analysées (limite ${maxPages} pages)`, "Augmentez SEO_AUDIT_MAX_PAGES si besoin."));
  const avg = results.length ? results.reduce((n, r) => n + r.score, 0) / results.length : 0;
  const sitePenalty = site.issues.reduce((n, i) => n + (i.severity === "critical" ? 5 : i.severity === "warning" ? 2 : 0), 0);
  const counts = { critical: 0, warning: 0, info: 0, passed: 0 };
  for (const r of results) { for (const i of r.issues) counts[i.severity] += 1; counts.passed += r.passed.length; }
  for (const i of site.issues) counts[i.severity] += 1;
  return { score: Math.max(0, Math.round(avg - sitePenalty)), pages: results, site, counts };
}

// ───────────────────────────── API d'administration ─────────────────────────────

function baseUrlFor(requested) {
  const allowed = [config.seo.baseUrl, ...(process.env.SEO_AUDIT_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean)].map((u) => u.replace(/\/$/, ""));
  const chosen = (requested || allowed[0]).replace(/\/$/, "");
  if (!allowed.includes(chosen)) throw new HttpError(422, "base_url", "Site à analyser non autorisé.");
  return chosen;
}

export async function startAudit(req, ctx) {
  if (!(await features()).seo) throw new HttpError(503, "migration_required", "L'audit SEO nécessite la migration 004 de la base.");
  const body = await readJson(req);
  const scope = body.scope === "page" ? "page" : "site";
  const path = scope === "page" ? String(body.path ?? "") : null;
  if (scope === "page" && !/^\/[a-z0-9/_-]*$/i.test(path)) throw new HttpError(422, "path", "Chemin de page invalide (ex. /expertises).");
  if (running) throw new HttpError(409, "audit_running", "Une analyse est déjà en cours : attendez sa fin.");
  const baseUrl = baseUrlFor(body.base_url);
  const { rows } = await getPool().query(
    "INSERT INTO seo.audits (status, scope, target, base_url, actor) VALUES ('running', $1, $2, $3, $4) RETURNING id, started_at, status, scope, target, base_url",
    [scope, path, baseUrl, ctx.actor],
  );
  const audit = rows[0];
  running = (async () => {
    try {
      const result = await analyze(baseUrl, { path, maxPages: config.seo.maxPages });
      for (const r of result.pages) {
        await getPool().query(
          "INSERT INTO seo.audit_pages (audit_id, url, path, status_code, score, issues, passed, metrics) VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8::jsonb) ON CONFLICT DO NOTHING",
          [audit.id, r.url, r.path, r.status_code, r.score, JSON.stringify(r.issues), JSON.stringify(r.passed), JSON.stringify({ ...r.metrics, title: r.title })],
        );
      }
      await getPool().query(
        "UPDATE seo.audits SET status = 'done', finished_at = clock_timestamp(), score = $2, pages = $3, counts = $4::jsonb, site_issues = $5::jsonb WHERE id = $1",
        [audit.id, result.score, result.pages.length, JSON.stringify(result.counts), JSON.stringify(result.site)],
      );
    } catch (error) {
      await getPool().query("UPDATE seo.audits SET status = 'failed', finished_at = clock_timestamp(), error = $2 WHERE id = $1", [audit.id, String(error?.message ?? error).slice(0, 500)]).catch(() => {});
    } finally {
      running = null;
    }
  })();
  return audit;
}

export async function listAudits() {
  if (!(await features()).seo) return { available: false, data: [] };
  // Une analyse interrompue (redémarrage du service) est close comme échouée.
  if (!running) await getPool().query("UPDATE seo.audits SET status = 'failed', finished_at = clock_timestamp(), error = 'Analyse interrompue (redémarrage du service).' WHERE status = 'running'");
  const { rows } = await getPool().query("SELECT id, started_at, finished_at, status, scope, target, base_url, actor, score, pages, counts, error FROM seo.audits ORDER BY started_at DESC LIMIT 100");
  return { available: true, data: rows, base_urls: [config.seo.baseUrl, ...(process.env.SEO_AUDIT_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean)] };
}

export async function getAudit(id) {
  const { rows } = await getPool().query("SELECT * FROM seo.audits WHERE id = $1", [id]);
  if (!rows[0]) throw new HttpError(404, "not_found", "Analyse introuvable.");
  const pages = await getPool().query("SELECT url, path, status_code, score, issues, passed, metrics FROM seo.audit_pages WHERE audit_id = $1 ORDER BY score, path", [id]);
  return { ...rows[0], results: pages.rows };
}
