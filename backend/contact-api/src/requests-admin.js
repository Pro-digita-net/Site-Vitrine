// Consultation des demandes de contact (file de livraison Vitrine), pour Studio et l'administration du site.
//
//   GET  /api/v1/admin/requests?limit=&offset=   → { data: [...], page: { limit, offset, has_more } }   requests.read
//   GET  /api/v1/admin/requests/{id}             → { data: { ..., operations: [...], events: [...], receipts: [...] } }
//   POST /api/v1/admin/requests/{id}/retry       → { data: { requeued: [kind…] } }                      requests.retry
//
// Séparation des responsabilités (V3) : la demande définitive appartient à Atlas. La Vitrine ne garde
// qu'une file temporaire garantissant la livraison ; elle est consultable ici, jamais modifiable ni supprimable.
// Même authentification que le CMS : jeton OIDC vérifié localement + permission métier, tenant contrôlé.

import { atlasConfigured } from "./config.js";
import { getPool } from "./db.js";
import { authenticate, requirePermission } from "./auth.js";
import { HttpError, correlationOf, isUuid, send } from "./http.js";
import { events, operationStatus, requeue } from "./store.js";
import { ADMIN_HEADERS } from "./cms.js";

const PREFIX = "/api/v1/admin/requests";
const COLUMNS = "s.id, s.created_at, s.given_name, s.family_name, s.email, s.company, s.subject, s.subject_group";

const intParam = (url, name, fallback, max) => {
  const raw = url.searchParams.get(name);
  if (raw === null || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0 || n > max) throw new HttpError(400, name, `Paramètre ${name} : entier de 0 à ${max}.`);
  return n;
};

// Filtre « état de transmission vers Atlas » (opération atlas de la demande).
const ATLAS_STATES = {
  pending: ["pending", "running"],
  delivered: ["succeeded"],
  failed: ["failed"],
  quarantined: ["quarantined"],
};
const dateParam = (url, name) => {
  const raw = url.searchParams.get(name);
  if (!raw) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw) || Number.isNaN(Date.parse(raw))) throw new HttpError(400, name, `Paramètre ${name} : date AAAA-MM-JJ.`);
  return raw;
};

/** Recherche (nom, e-mail, entreprise, sujet), état Atlas et période ; total exact pour la pagination. */
export async function list(url) {
  const limit = Math.max(1, intParam(url, "limit", 50, 100));
  const offset = intParam(url, "offset", 0, 1_000_000);
  const q = String(url.searchParams.get("q") ?? "").trim().slice(0, 120);
  const state = url.searchParams.get("atlas") || "";
  if (state && !ATLAS_STATES[state]) throw new HttpError(400, "atlas", "Paramètre atlas : pending, delivered, failed ou quarantined.");
  const from = dateParam(url, "from");
  const to = dateParam(url, "to");
  const pattern = q ? `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%` : null;
  const where = `WHERE ($1::text IS NULL OR concat_ws(' ', s.given_name, s.family_name, s.email, s.company, s.subject) ILIKE $1)
      AND ($2::text[] IS NULL OR EXISTS (SELECT 1 FROM site.contact_operations a WHERE a.submission_id = s.id AND a.kind = 'atlas' AND a.status = ANY($2)))
      AND ($3::date IS NULL OR s.created_at >= $3::date)
      AND ($4::date IS NULL OR s.created_at < $4::date + 1)`;
  const params = [pattern, state ? ATLAS_STATES[state] : null, from, to];
  const [{ rows }, count] = await Promise.all([
    getPool().query(
      `SELECT ${COLUMNS}, COALESCE(jsonb_object_agg(o.kind, o.status) FILTER (WHERE o.kind IS NOT NULL), '{}'::jsonb) AS operations
         FROM site.contact_submissions s LEFT JOIN site.contact_operations o ON o.submission_id = s.id
         ${where}
        GROUP BY s.id ORDER BY s.created_at DESC, s.id DESC LIMIT $5 OFFSET $6`,
      [...params, limit + 1, offset],
    ),
    getPool().query(`SELECT count(*)::int AS total FROM site.contact_submissions s ${where}`, params),
  ]);
  return {
    data: rows.slice(0, limit),
    page: { limit, offset, has_more: rows.length > limit, total: count.rows[0].total },
    atlas: { configured: atlasConfigured() },
  };
}

async function detail(id) {
  if (!isUuid(id)) throw new HttpError(404, "not_found", "Demande introuvable.");
  const { rows } = await getPool().query(`SELECT ${COLUMNS}, s.message, s.details, s.source FROM site.contact_submissions s WHERE s.id = $1`, [id]);
  if (!rows[0]) throw new HttpError(404, "not_found", "Demande introuvable.");
  const [operations, history, receipts] = await Promise.all([
    operationStatus(id),
    events(id),
    getPool().query("SELECT target, receipt_id, received_at, http_status, correlation_id FROM site.delivery_receipts WHERE submission_id = $1 ORDER BY target", [id]).then((r) => r.rows),
  ]);
  return { data: { ...rows[0], operations, events: history, receipts }, atlas: { configured: atlasConfigured() } };
}

/** Supervision des transmissions : synthèse par canal et état, opérations à surveiller avec leur dernière erreur. */
export async function transmissions(url) {
  const state = url.searchParams.get("status") || "problems";
  const statuses = state === "problems" ? ["failed", "quarantined"] : ["pending", "running", "failed", "quarantined", "succeeded"].includes(state) ? [state] : null;
  if (!statuses) throw new HttpError(400, "status", "Paramètre status inconnu.");
  const [summary, ops] = await Promise.all([
    getPool().query("SELECT kind, status, count(*)::int AS n, max(updated_at) AS last_at FROM site.contact_operations GROUP BY kind, status ORDER BY kind, status").then((r) => r.rows),
    getPool().query(
      `SELECT o.submission_id, o.kind, o.status, o.attempts, o.last_error, o.last_error_code, o.next_attempt_at, o.updated_at, o.external_id,
              s.created_at, s.given_name, s.family_name, s.subject
         FROM site.contact_operations o JOIN site.contact_submissions s ON s.id = o.submission_id
        WHERE o.status = ANY($1) ORDER BY o.updated_at DESC LIMIT 100`,
      [statuses],
    ).then((r) => r.rows),
  ]);
  return { data: ops, summary, atlas: { configured: atlasConfigured() } };
}

/** Historique global des transmissions (derniers évènements de la file). */
export async function transmissionEvents(url) {
  const limit = Math.max(1, intParam(url, "limit", 100, 300));
  const { rows } = await getPool().query(
    `SELECT e.at, e.kind, e.event, e.detail, e.submission_id, s.given_name, s.family_name, s.subject
       FROM site.contact_events e JOIN site.contact_submissions s ON s.id = e.submission_id
      ORDER BY e.at DESC, e.id DESC LIMIT $1`,
    [limit],
  );
  return { data: rows };
}

/** @returns {Promise<boolean>} true si la route a été traitée. */
export async function handleRequestsAdmin(req, res, url) {
  if (url.pathname !== PREFIX && !url.pathname.startsWith(`${PREFIX}/`)) return false;
  const sub = url.pathname.slice(PREFIX.length) || "/";
  if (sub === "/transmissions" || sub === "/events") {
    if (req.method !== "GET") throw new HttpError(405, "method", "Méthode non acceptée.", { ...ADMIN_HEADERS, Allow: "GET" });
    const ctx = { ...(await authenticate(req)), correlationId: correlationOf(req) };
    requirePermission(ctx, "requests.read");
    send(res, 200, sub === "/events" ? await transmissionEvents(url) : await transmissions(url), { ...ADMIN_HEADERS, "X-Request-Id": ctx.correlationId });
    return true;
  }
  const route = sub === "/" ? { GET: "list" }
    : /^\/[^/]+$/.test(sub) ? { GET: "detail" }
    : /^\/[^/]+\/retry$/.test(sub) ? { POST: "retry" } : null;
  if (!route) throw new HttpError(404, "not_found", "Route d'administration inconnue.", ADMIN_HEADERS);
  const action = route[req.method];
  if (!action) throw new HttpError(405, "method", "Méthode non acceptée.", { ...ADMIN_HEADERS, Allow: Object.keys(route).join(", ") });
  // Authentification avant toute lecture.
  const ctx = { ...(await authenticate(req)), correlationId: correlationOf(req) };
  const id = sub.split("/")[1];
  let body;
  if (action === "list") {
    requirePermission(ctx, "requests.read");
    body = await list(url);
  } else if (action === "detail") {
    requirePermission(ctx, "requests.read");
    body = await detail(id);
  } else {
    requirePermission(ctx, "requests.read", "requests.retry");
    await detail(id);
    // Relance des seules opérations non abouties de cette demande (y compris une quarantaine, après correction).
    // Sans raccordement Atlas, la transmission reste en file : la relance ne fait rien partir.
    const rows = await requeue(id);
    body = { data: { requeued: rows.map((r) => r.kind) }, atlas: { configured: atlasConfigured() } };
  }
  send(res, 200, body, { ...ADMIN_HEADERS, "X-Request-Id": ctx.correlationId });
  return true;
}
