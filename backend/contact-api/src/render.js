// Rendu serveur des pages du site avec les contenus PUBLIÉS (lecture seule), pour les robots et le premier affichage.
//
//   GET /api/v1/public/render?part=head|body&path=/realisations/x   → fragment HTML (text/html)
//
// nginx insère ces deux fragments (SSI) dans la coquille du build (frontend/dist/_ssr.html) : titre, méta, canonique,
// Open Graph, contenus publiés (JSON) d'une part ; contenu de #root (H1, textes, FAQ, liens…) d'autre part.
// Le rendu utilise le même code React que le site (bundle SSR construit dans l'image : npm run build:ssr).
// Une publication est visible au plus tard après RENDER_CACHE_MS (10 s), sans build ni redéploiement.

import { existsSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { config } from "./config.js";
import { features } from "./db.js";
import { publicEntries } from "./cms.js";
import { publishedPaths, resetPublicRoutesCache } from "./public-routes.js";
import { resetSiteContentCache } from "./site-content.js";
import { assembleCatalog, mapEntry, mapFaqEntry, mapFormEntry, mapPageEntry } from "../../../shared/cmsCatalog.js";
import { formations, products, services } from "../../../shared/data.js";

const BUNDLE = process.env.SSR_BUNDLE || new URL("../ssr/entry-server.js", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const TTL = Number(process.env.RENDER_CACHE_MS || 10000);
let renderer = null;
let catalogCache = { at: 0, value: null };
const pages = new Map();

export const ssrAvailable = () => existsSync(BUNDLE);

async function loadRenderer() {
  renderer ??= import(pathToFileURL(BUNDLE).href);
  return renderer;
}

/** Catalogue publié, assemblé avec les mêmes règles de repli que le navigateur (shared/cmsCatalog.js). */
export async function publishedCatalogForRender() {
  if (catalogCache.value && Date.now() - catalogCache.at < TTL) return catalogCache.value;
  const org = config.cms.organization;
  const faqReady = (await features()).faq;
  const of = async (collection, map) => ({ ok: true, items: (await publicEntries(org, collection)).map((row) => map(row, { base: "", org })).filter(Boolean) });
  const [saas, f, forms, s, pagesRows, realisations, faq] = await Promise.all([
    of("saas", mapEntry), of("formations", mapEntry), of("forms", (row) => mapFormEntry(row)), of("services", mapEntry),
    of("pages", mapPageEntry), of("realisations", mapEntry), faqReady ? of("faq", mapFaqEntry) : { ok: true, items: [] },
  ]);
  const value = assembleCatalog({ saas, formations: f, forms, services: s, pages: pagesRows, realisations, faq }, { products, formations, services });
  catalogCache = { at: Date.now(), value };
  return value;
}

/** Rendu (mis en cache quelques secondes) d'une page publiée ; null si l'adresse n'existe pas. */
export async function renderPublished(rawPath) {
  const path = (String(rawPath ?? "/").split("?")[0].replace(/\/$/, "") || "/").slice(0, 300);
  if (!(await publishedPaths()).has(decodeURIComponent(path))) return null;
  const hit = pages.get(path);
  if (hit && Date.now() - hit.at < TTL) return hit.value;
  const { renderPage } = await loadRenderer();
  const value = renderPage(decodeURIComponent(path), await publishedCatalogForRender());
  pages.set(path, { at: Date.now(), value });
  if (pages.size > 500) pages.delete(pages.keys().next().value);
  return value;
}

/** @returns {Promise<boolean>} true si la route a été traitée. */
export async function handleRender(req, res, url) {
  if (url.pathname !== "/api/v1/public/render") return false;
  const part = url.searchParams.get("part");
  const fail = (status) => { res.writeHead(status, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" }); res.end(); };
  if (!["head", "body"].includes(part)) { fail(400); return true; }
  if (!ssrAvailable()) { fail(503); return true; }
  const page = await renderPublished(url.searchParams.get("path"));
  if (!page) { fail(404); return true; }
  res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": page.noindex ? "noindex" : "all" });
  res.end(part === "head" ? page.head : page.html);
  return true;
}

/** Vide les caches de rendu, des adresses publiées et des réglages (appelé après chaque écriture du CMS). */
export function invalidatePublicCaches() {
  catalogCache = { at: 0, value: null };
  pages.clear();
  resetPublicRoutesCache();
  resetSiteContentCache();
}
export const resetRenderCache = invalidatePublicCaches;
