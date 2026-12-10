// Client de l'API d'administration du backend Vitrine (même origine) : jeton OIDC, renouvellement, messages d'erreur.
import { accessToken, AuthError } from "./auth.js";

export const ORG = "prodigital";

export class ApiError extends Error {
  constructor(message, status, code) { super(message); this.status = status; this.code = code; }
}

const MESSAGES = {
  0: "Le service du site est injoignable. Vérifiez la connexion puis réessayez.",
  401: "Votre session a expiré : reconnectez-vous.",
  403: "Votre compte n’a pas la permission nécessaire pour cette action.",
  412: "Ce contenu a été modifié entre-temps (autre onglet ou autre personne). Rechargez-le avant d’enregistrer.",
  503: "Service momentanément indisponible. Réessayez dans un instant.",
};

/**
 * Appel authentifié. `body` objet → JSON ; Blob/ArrayBuffer → octets bruts.
 * @returns {Promise<{ data: any, etag: string|null, status: number }>}
 */
export async function api(path, { method = "GET", body, headers = {}, ifMatch, raw = false } = {}) {
  const send = async (force) => {
    const token = await accessToken(force);
    const h = { Accept: "application/json", Authorization: `Bearer ${token}`, ...headers };
    if (ifMatch !== undefined) h["If-Match"] = `"${ifMatch}"`;
    let payload = body;
    if (body !== undefined && !(body instanceof Blob) && !(body instanceof ArrayBuffer)) {
      h["Content-Type"] = "application/json";
      payload = JSON.stringify(body);
    }
    return fetch(path, { method, headers: h, body: payload }).catch(() => null);
  };
  let res;
  try {
    res = await send(false);
    if (res?.status === 401) res = await send(true);
  } catch (error) {
    if (error instanceof AuthError) throw new ApiError(error.message, 401, "reauth");
    throw error;
  }
  if (!res) throw new ApiError(MESSAGES[0], 0, "network");
  if (raw && res.ok) return { data: await res.blob(), etag: res.headers.get("ETag"), status: res.status };
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    const message = (res.status === 412 || res.status === 401 ? MESSAGES[res.status] : json?.message) || MESSAGES[res.status] || `Erreur ${res.status}.`;
    throw new ApiError(message, res.status, json?.error);
  }
  const etag = res.headers.get("ETag");
  return { data: json?.data ?? json, etag: etag ? etag.replace(/"/g, "") : null, status: res.status, page: json?.page, atlas: json?.atlas, raw: json };
}

export const cms = {
  entries: (collection) => api(`/api/v1/admin/cms/entries${collection ? `?collection=${collection}` : ""}`).then((r) => r.data),
  entry: (id) => api(`/api/v1/admin/cms/entries/${id}`).then((r) => r.data),
  create: (body) => api("/api/v1/admin/cms/entries", { method: "POST", body }).then((r) => r.data),
  update: (entry, changes) => api(`/api/v1/admin/cms/entries/${entry.id}`, { method: "PATCH", body: changes, ifMatch: entry.version }).then((r) => r.data),
  action: (entry, action) => api(`/api/v1/admin/cms/entries/${entry.id}/${action}`, { method: "POST", ifMatch: entry.version }).then((r) => r.data),
  reorder: (collection, ids) => api("/api/v1/admin/cms/entries/reorder", { method: "POST", body: { collection, ids } }).then((r) => r.data),
  revisions: (entry) => api(`/api/v1/admin/cms/entries/${entry.id}/revisions`).then((r) => r.data),
  restore: (entry, revisionId) => api(`/api/v1/admin/cms/entries/${entry.id}/revisions/${revisionId}/restore`, { method: "POST", ifMatch: entry.version }).then((r) => r.data),
  files: () => api("/api/v1/admin/cms/files").then((r) => r.data),
  upload: (file) => api("/api/v1/admin/cms/files", { method: "POST", body: file, headers: { "Content-Type": file.type || "application/octet-stream", "X-File-Name": encodeURIComponent(file.name) } }).then((r) => r.data),
  fileContent: (id) => api(`/api/v1/admin/cms/files/${id}/content`, { raw: true }).then((r) => r.data),
  audit: () => api("/api/v1/admin/cms/audit").then((r) => r.data),
};

export const publicMediaUrl = (entryId) => `/api/v1/public/cms/${ORG}/media/${entryId}`;

/** Identifiant d'URL : minuscules, chiffres, tirets. */
export function slugify(text) {
  return String(text ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 100) || "element";
}

/** Le brouillon diffère-t-il de la version publiée ? */
export const hasPendingChanges = (entry) => Boolean(entry.published_revision_id) && JSON.stringify(sortKeys(entry.draft)) !== JSON.stringify(sortKeys(entry.published));
function sortKeys(v) {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object") return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])]));
  return v;
}

/** État lisible d'une entrée du CMS. */
export function entryState(entry) {
  if (!entry) return { key: "default", label: "Texte d’origine" };
  if (entry.archived_at) return { key: "archived", label: "Archivé" };
  if (!entry.published_revision_id) return { key: "draft", label: "Non publié" };
  if (hasPendingChanges(entry)) return { key: "pending", label: "Modifications à publier" };
  return { key: "published", label: "Publié" };
}

export const formatDate = (value, withTime = true) => {
  if (!value) return "—";
  const d = new Date(value);
  return withTime
    ? d.toLocaleString("fr-FR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" })
    : d.toLocaleDateString("fr-FR", { day: "2-digit", month: "short", year: "numeric" });
};
export const formatBytes = (n) => {
  const v = Number(n) || 0;
  if (v < 1024) return `${v} o`;
  if (v < 1024 * 1024) return `${(v / 1024).toFixed(0)} Ko`;
  return `${(v / 1024 / 1024).toFixed(1)} Mo`;
};
