// Contenus PUBLIÉS utiles au backend (lecture seule, cache court) :
//   - catalogue (expertises, formations, logiciels, questions du formulaire) pour valider une demande avec les mêmes
//     questions que celles affichées par le site ;
//   - réglages du formulaire (paramètres du site › Formulaire de contact) : destinataires de la notification, accusé de réception.
// En cas d'indisponibilité de la base, les valeurs intégrées s'appliquent (le formulaire reste utilisable).

import { config } from "./config.js";
import { getPool } from "./db.js";
import { mapEntry, mapFormEntry } from "../../../shared/cmsCatalog.js";
import { definitionFor, readContent, SITE_SLUG } from "../../../shared/siteContent.js";
import { services as staticServices, formations as staticFormations, products as staticProducts } from "../../../shared/data.js";

const TTL = 30000;
let cache = { at: 0, value: null };

async function published() {
  if (cache.value && Date.now() - cache.at < TTL) return cache.value;
  const { rows } = await getPool().query(
    `SELECT e.collection, e.slug, r.content FROM cms.entries e JOIN cms.revisions r ON r.id = e.published_revision_id
      WHERE e.organization = $1 AND e.archived_at IS NULL AND e.collection IN ('services', 'formations', 'saas', 'forms', 'pages')
      ORDER BY e.sort_order, e.slug`,
    [config.cms.organization],
  );
  const of = (c, map) => rows.filter((r) => r.collection === c).map((r) => map({ slug: r.slug, content: r.content })).filter(Boolean);
  const services = of("services", mapEntry);
  const forms = of("forms", mapFormEntry);
  const value = {
    catalog: {
      services: services.length ? services : staticServices,
      formations: rows.some((r) => r.collection === "formations") ? of("formations", mapEntry) : staticFormations,
      products: rows.some((r) => r.collection === "saas") ? of("saas", mapEntry) : staticProducts,
      forms: forms.length ? forms : null,
    },
    site: rows.find((r) => r.collection === "pages" && r.slug === SITE_SLUG)?.content ?? null,
  };
  cache = { at: Date.now(), value };
  return value;
}

/** Catalogue publié pour la validation des demandes ; null si la base est indisponible (questions intégrées). */
export async function publishedCatalog() {
  try { return (await published()).catalog; } catch { return null; }
}

/** Réglages du formulaire : { notifyTo: string[], acknowledgement: boolean }. */
export async function formSettings() {
  let site = null;
  try { site = (await published()).site; } catch { site = null; }
  const form = readContent(definitionFor(SITE_SLUG), site).sections.form;
  const notifyTo = String(form.notifyTo ?? "").split(/[,;\s]+/).map((s) => s.trim()).filter((s) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s));
  return {
    notifyTo: notifyTo.length ? notifyTo : [config.smtp.to],
    acknowledgement: form.acknowledgement !== "non",
  };
}

/** Tests : vide le cache. */
export const resetSiteContentCache = () => { cache = { at: 0, value: null }; };
