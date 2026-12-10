/**
 * Lecture publique CMS Core → catalogues du Site Vitrine.
 * Contrat : GET /api/v1/public/cms/{org}/{collection} → { data: [{ id, slug, sort_order, content, published_at }] }
 * Une réponse 200 avec data: [] est une collection volontairement vide (pas de repli statique).
 */

// Modulable via CMS (publié uniquement) : SaaS, formations, formulaire, expertises (prestations) et textes des
// pages (collection `pages`, voir siteContent.js). Page Projets retirée.
export const CMS_COLLECTIONS = {
  products: "saas",
  formations: "formations",
  forms: "forms",
  services: "services",
  pages: "pages",
  realisations: "realisations",
  faq: "faq",
};

export function parseContent(raw) {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) return raw;
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
    } catch {
      /* ignore */
    }
  }
  return {};
}

/** base vide = même origine que la page (nginx ou Vite relaient /api vers le backend Vitrine). */
export function mediaUrl(base, org, id) {
  if (!org || !id) return "";
  return `${String(base).replace(/\/$/, "")}/api/v1/public/cms/${org}/media/${encodeURIComponent(id)}`;
}

export function mapEntry(entry, { base = "", org = "" } = {}) {
  const content = parseContent(entry?.content);
  const id = content.id || entry?.slug;
  if (!id) return null;
  const item = { ...content, id, slug: entry?.slug || id };
  // Entrées au format Studio (title / summary) : mêmes informations sous les noms du site.
  if (!item.name && typeof content.title === "string") item.name = content.title;
  if (!item.description && typeof content.summary === "string") item.description = content.summary;
  if (!Array.isArray(item.tags)) item.tags = Array.isArray(content.tags) ? content.tags : [];
  if (!Array.isArray(item.features)) item.features = [];
  if (!Array.isArray(item.deliverables)) item.deliverables = [];
  if (!Array.isArray(item.questions)) item.questions = [];
  const mediaId = content.media_id || content.mediaId;
  if (mediaId && !item.image) {
    const url = mediaUrl(base, org, mediaId);
    if (url) item.image = url;
  }
  return item;
}

/** Normalise une entrée `forms` : questions du sujet (slug = id sujet ou name). */
export function mapFormEntry(entry) {
  const content = parseContent(entry?.content);
  const slug = entry?.slug || content.id || content.subject_id || "";
  const fields = Array.isArray(content.fields) ? content.fields.map(normalizeField).filter(Boolean) : [];
  if (!slug && !fields.length && !content.title) return null;
  return {
    id: content.id || slug,
    slug,
    subject: content.subject || content.name || "",
    title: content.title || "",
    hint: content.hint || "",
    fields,
  };
}

function normalizeField(field) {
  if (!field || typeof field !== "object") return null;
  const id = String(field.id || field.name || "").trim();
  const label = String(field.label || "").trim();
  if (!id || !label) return null;
  const type = ["select", "text", "tel"].includes(field.type) ? field.type : (Array.isArray(field.options) ? "select" : "text");
  const out = {
    id,
    label,
    type,
    required: Boolean(field.required),
  };
  if (type === "select") out.options = (Array.isArray(field.options) ? field.options : []).map(String);
  if (field.placeholder) out.placeholder = String(field.placeholder);
  return out;
}

/**
 * @returns {{ ok: true, items: any[] } | { ok: false, items: null, reason: string }}
 */
export async function fetchCollection(base, org, collection, { signal, map = mapEntry } = {}) {
  const url = `${String(base).replace(/\/$/, "")}/api/v1/public/cms/${encodeURIComponent(org)}/${collection}`;
  try {
    const res = await fetch(url, { signal, headers: { Accept: "application/json" } });
    if (!res.ok) return { ok: false, items: null, reason: `http_${res.status}` };
    const body = await res.json();
    const rows = Array.isArray(body?.data) ? body.data : [];
    const items = rows.map((row) => map(row, { base, org })).filter(Boolean);
    return { ok: true, items };
  } catch (error) {
    if (error?.name === "AbortError") throw error;
    return { ok: false, items: null, reason: "network" };
  }
}

/**
 * Assemble le catalogue des pages dynamiques. Repli statique uniquement si le CMS n'est pas
 * configuré ou si la collection a échoué. Accueil, Studio et Expertises n'utilisent pas ce catalogue.
 */
export async function loadCatalog({ base = "", org, staticCatalog, signal } = {}) {
  const fallback = {
    products: staticCatalog.products,
    formations: staticCatalog.formations,
    services: staticCatalog.services,
    forms: null,
    pages: {},
    source: "static",
  };
  if (!org) return fallback;

  const [saas, formations, forms, services, pages, realisations, faq] = await Promise.all([
    fetchCollection(base, org, CMS_COLLECTIONS.products, { signal }),
    fetchCollection(base, org, CMS_COLLECTIONS.formations, { signal }),
    fetchCollection(base, org, CMS_COLLECTIONS.forms, { signal, map: (row) => mapFormEntry(row) }),
    fetchCollection(base, org, CMS_COLLECTIONS.services, { signal }),
    fetchCollection(base, org, CMS_COLLECTIONS.pages, { signal, map: mapPageEntry }),
    fetchCollection(base, org, CMS_COLLECTIONS.realisations, { signal }),
    fetchCollection(base, org, CMS_COLLECTIONS.faq, { signal, map: mapFaqEntry }),
  ]);
  return assembleCatalog({ saas, formations, forms, services, pages, realisations, faq }, staticCatalog);
}

/** Entrée `pages` : contenu brut, lu par siteContent.readContent (un brouillon Studio sans schéma est ignoré). */
export function mapPageEntry(entry) {
  const slug = entry?.slug;
  return slug ? { slug, content: parseContent(entry?.content) } : null;
}

/**
 * Règles de repli (communes au site publié et à l'aperçu des brouillons) :
 *   - logiciels et formations : la liste du CMS fait foi, même vide (rien de publié = rien affiché) ;
 *   - expertises : liste du CMS si au moins une est publiée, sinon les expertises intégrées (le site n'est jamais
 *     sans expertise ; l'administration empêche de retirer la dernière) ;
 *   - formulaire : sans question publiée, les questions intégrées restent actives ;
 *   - textes des pages : valeur publiée, sinon texte d'origine (siteContent.js).
 */
/** Entrée `faq` : question, réponse, catégorie, rattachements (« page:accueil », « services:creation-web »…). */
export function mapFaqEntry(entry) {
  const c = parseContent(entry?.content);
  if (!c.question || !c.answer) return null;
  return { id: entry?.slug, question: String(c.question), answer: String(c.answer), category: c.category ? String(c.category) : "", targets: Array.isArray(c.targets) ? c.targets.map(String) : [] };
}

/** Questions FAQ rattachées à une cible (ex. « page:accueil », « services:creation-web »), dans l'ordre d'affichage. */
export const faqFor = (faq, target) => (faq ?? []).filter((q) => q.targets.includes(target));

export function assembleCatalog({ saas, formations, forms, services, pages, realisations, faq }, staticCatalog) {
  const anyOk = [saas, formations, forms, services, pages, realisations, faq].some((r) => r?.ok);
  return {
    products: saas?.ok ? saas.items : staticCatalog.products,
    formations: formations?.ok ? formations.items : staticCatalog.formations,
    services: services?.ok && services.items.length ? services.items : staticCatalog.services,
    forms: forms?.ok && forms.items.length ? forms.items : null,
    pages: pages?.ok ? Object.fromEntries(pages.items.map((p) => [p.slug, p.content])) : {},
    // Réalisations et FAQ : uniquement le publié (rien d'intégré dans le code).
    realisations: realisations?.ok ? realisations.items : [],
    faq: faq?.ok ? faq.items : [],
    source: anyOk ? "cms" : "static",
  };
}

/** Questions CMS pour un sujet, ou null si absentes. */
export function formQuestionsFor(subject, forms, catalog) {
  if (!subject || !Array.isArray(forms) || !forms.length) return null;
  const services = catalog?.services || [];
  const formations = catalog?.formations || [];
  const products = catalog?.products || [];
  const item = [...services, ...formations, ...products].find((x) => x.name === subject);
  const hit = forms.find((f) =>
    f.subject === subject
    || f.name === subject
    || f.slug === subject
    || (item && (f.slug === item.id || f.id === item.id || f.slug === item.slug)),
  );
  if (!hit || !hit.fields?.length) return null;
  return { title: hit.title || "", hint: hit.hint || "", fields: hit.fields };
}
