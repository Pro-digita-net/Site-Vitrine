// Adresses publiques créées depuis l'administration (sans pré-rendu au build) :
//
//   GET /api/v1/public/route-check?path=/realisations/x   → 204 si la page existe (contenu publié), 403 sinon
//       Utilisé par nginx (auth_request) et par Vite : une page publiée répond 200 sans nouveau build, une adresse
//       inconnue garde sa vraie réponse 404.
//   GET /api/v1/public/sitemap.xml                         → sitemap complet : pages du site + fiches publiées
//       Servi à /sitemap.xml par nginx, avec repli sur le sitemap généré au build si le backend est indisponible.

import { config } from "./config.js";
import { getPool } from "./db.js";
import { HttpError, send } from "./http.js";
import { SITE_PAGES } from "../../../shared/siteContent.js";
import { services as staticServices } from "../../../shared/data.js";

const PREFIX = { services: "/expertises", formations: "/formations", saas: "/solutions", realisations: "/realisations" };
let cache = { at: 0, value: null };

/** Adresses publiées : pages fixes, fiches publiées (et intégrées tant que leur catalogue n'est pas repris). */
export async function publishedPaths() {
  if (cache.value && Date.now() - cache.at < 10000) return cache.value;
  const { rows } = await getPool().query(
    `SELECT collection, slug, published_at FROM cms.entries
      WHERE organization = $1 AND archived_at IS NULL AND published_revision_id IS NOT NULL AND collection IN ('services', 'formations', 'saas', 'realisations')
      ORDER BY sort_order, slug`,
    [config.cms.organization],
  );
  const paths = new Map(SITE_PAGES.filter((p) => !p.slug.endsWith("-detail") && !["realisations", "page-introuvable"].includes(p.slug)).map((p) => [p.path, null]));
  const by = (c) => rows.filter((r) => r.collection === c);
  // Mêmes règles que le site (shared/cmsCatalog.js › assembleCatalog) : expertises intégrées si aucune n'est publiée ;
  // formations, logiciels et réalisations : la liste publiée fait foi, même vide.
  for (const c of ["services", "formations", "saas", "realisations"]) {
    const list = by(c).length || c !== "services" ? by(c) : staticServices.map((i) => ({ slug: i.id, published_at: null }));
    if (c === "realisations" && list.length) paths.set("/realisations", list[0].published_at);
    for (const r of list) paths.set(`${PREFIX[c]}/${r.slug}`, r.published_at);
  }
  cache = { at: Date.now(), value: paths };
  return paths;
}

const xml = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;");

/** @returns {Promise<boolean>} true si la route a été traitée. */
export async function handlePublicRoutes(req, res, url) {
  if (url.pathname === "/api/v1/public/route-check") {
    const path = String(url.searchParams.get("path") ?? "").split("?")[0].replace(/\/$/, "") || "/";
    let exists = false;
    try { exists = (await publishedPaths()).has(decodeURIComponent(path)); } catch { exists = false; }
    res.writeHead(exists ? 204 : 403, { "Cache-Control": "no-store" });
    res.end();
    return true;
  }
  if (url.pathname === "/api/v1/public/sitemap.xml") {
    if (req.method !== "GET" && req.method !== "HEAD") throw new HttpError(405, "method", "GET uniquement.", { Allow: "GET" });
    const origin = config.publicSiteUrl;
    const paths = await publishedPaths();
    const body = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${[...paths].map(([p, at]) => `<url><loc>${xml(origin + p)}</loc>${at ? `<lastmod>${new Date(at).toISOString().slice(0, 10)}</lastmod>` : ""}</url>`).join("")}</urlset>\n`;
    res.writeHead(200, { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=300" });
    res.end(req.method === "HEAD" ? undefined : body);
    return true;
  }
  return false;
}

/** Tests : vide le cache. */
export const resetPublicRoutesCache = () => { cache = { at: 0, value: null }; };
export { send };
