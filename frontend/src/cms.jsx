import React, { createContext, useContext, useEffect, useMemo, useState } from "react";
import {
  products as staticProducts,
  formations as staticFormations,
  services as staticServices,
} from "../../shared/data.js";
import { assembleCatalog, loadCatalog, mapEntry, mapFaqEntry, mapFormEntry, mapPageEntry, mediaUrl } from "../../shared/cmsCatalog.js";
import { definitionFor, readContent, SITE_SLUG } from "../../shared/siteContent.js";

const STATIC = {
  products: staticProducts,
  formations: staticFormations,
  services: staticServices,
  forms: null,
  pages: {},
  realisations: [],
  faq: [],
  source: "static",
};

// Même origine par défaut : nginx (production) et Vite (développement) relaient /api vers le backend Vitrine.
const CMS_BASE = String(import.meta.env.VITE_CMS_URL ?? "").replace(/\/$/, "");
const CMS_ORG = String(import.meta.env.VITE_CMS_ORG ?? "").trim() || "prodigital";

// Aperçu des brouillons (/admin › Aperçu) : page chargée avec ?apercu=1 dans l'administration, jeton de la session
// d'administration (même origine, même onglet). Le mode reste actif pendant la navigation interne de l'aperçu.
const ADMIN_SESSION_KEY = "pdv.admin.session";
export const PREVIEW = typeof window !== "undefined" && new URLSearchParams(window.location.search).get("apercu") === "1";

export function cmsMediaUrl(id) {
  return mediaUrl(CMS_BASE, CMS_ORG, id);
}

export async function loadPublishedCatalog(signal) {
  return loadCatalog({ base: CMS_BASE, org: CMS_ORG, staticCatalog: STATIC, signal });
}

/** Brouillons de toutes les collections (administration, jeton requis), au format des contenus publiés. */
async function loadDraftCatalog(signal) {
  let session = null;
  try { session = JSON.parse(sessionStorage.getItem(ADMIN_SESSION_KEY) ?? "null"); } catch { session = null; }
  if (!session?.access) throw new Error("Session d’administration absente : ouvrez l’aperçu depuis /admin.");
  const res = await fetch(`${CMS_BASE}/api/v1/admin/cms/entries`, { signal, headers: { Authorization: `Bearer ${session.access}`, Accept: "application/json" } });
  if (!res.ok) throw new Error(res.status === 401 ? "Session d’administration expirée : reconnectez-vous dans /admin." : `Aperçu indisponible (HTTP ${res.status}).`);
  const rows = (await res.json()).data ?? [];
  const of = (collection, map) => ({ ok: true, items: rows.filter((r) => r.collection === collection).map((r) => map({ id: r.id, slug: r.slug, content: r.draft }, { base: CMS_BASE, org: CMS_ORG })).filter(Boolean) });
  return assembleCatalog({
    saas: of("saas", mapEntry),
    formations: of("formations", mapEntry),
    forms: of("forms", mapFormEntry),
    services: of("services", mapEntry),
    pages: of("pages", mapPageEntry),
    realisations: of("realisations", mapEntry),
    faq: of("faq", mapFaqEntry),
  }, STATIC);
}

const CatalogContext = createContext({ ...STATIC, preview: { active: false, error: "" } });

// Contenus publiés fournis par le rendu serveur (même données que l'API) : affichage identique dès le démarrage.
function embeddedCatalog() {
  if (typeof document === "undefined" || PREVIEW) return null;
  try { return JSON.parse(document.getElementById("pd-content")?.textContent ?? "null"); } catch { return null; }
}

export function ContentProvider({ children, initial = null }) {
  const [catalog, setCatalog] = useState(() => initial ?? embeddedCatalog() ?? STATIC);
  const [previewError, setPreviewError] = useState("");
  useEffect(() => {
    const ac = new AbortController();
    const load = PREVIEW
      ? loadDraftCatalog(ac.signal).catch((error) => {
        if (error?.name === "AbortError") throw error;
        setPreviewError(error.message);
        return loadPublishedCatalog(ac.signal);
      })
      : loadPublishedCatalog(ac.signal);
    load
      .then((next) => { if (!ac.signal.aborted) setCatalog(next); })
      .catch(() => { /* conserve le contenu intégré */ });
    return () => ac.abort();
  }, []);
  const value = useMemo(() => ({ ...catalog, preview: { active: PREVIEW, error: previewError } }), [catalog, previewError]);
  return <CatalogContext.Provider value={value}>{children}</CatalogContext.Provider>;
}

export function useCatalog() {
  return useContext(CatalogContext);
}

/** Contenu effectif d'une page (publié ou brouillon en aperçu, sinon textes d'origine). */
export function usePage(slug) {
  const { pages } = useCatalog();
  return useMemo(() => readContent(definitionFor(slug), pages?.[slug]), [pages, slug]);
}

/** Paramètres généraux du site (coordonnées, navigation, pied de page, bandeau de contact). */
export function useSite() {
  return usePage(SITE_SLUG);
}

/** Adresse d'un visuel : média du CMS (identifiant) ou fichier du site (chemin). */
export function imageSrc(value) {
  if (!value) return "";
  return String(value).startsWith("/") ? value : cmsMediaUrl(value);
}
