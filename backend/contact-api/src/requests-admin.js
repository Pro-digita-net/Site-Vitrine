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

async function list(url) {
  const limit = Math.max(1, intParam(url, "limit", 50, 100));
  const offset = intParam(url, "offset", 0, 1_000_000);
  const { rows } = await getPool().query(
    `SELECT ${COLUMNS}, COALESCE(jsonb_object_agg(o.kind, o.status) FILTER (WHERE o.kind IS NOT NULL), '{}'::jsonb) AS operations
       FROM site.contact_submissions s LEFT JOIN site.contact_operations o ON o.submission_id = s.id
      GROUP BY s.id ORDER BY s.created_at DESC, s.id DESC LIMIT $1 OFFSET $2`,
    [limit + 1, offset],
  );
  return { data: rows.slice(0, limit), page: { limit, offset, has_more: rows.length > limit }, atlas: { configured: atlasConfigured() } };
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

/** @returns {Promise<boolean>} true si la route a été traitée. */
export async function handleRequestsAdmin(req, res, url) {
  if (url.pathname !== PREFIX && !url.pathname.startsWith(`${PREFIX}/`)) return false;
  const sub = url.pathname.slice(PREFIX.length) || "/";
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
