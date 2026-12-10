// Routes propres à l'interface d'administration du site (/admin), en complément du CMS et des demandes :
//
//   GET /api/v1/admin/config    public  → { enabled, issuer, client_id, organization }  (aucun secret)
//   GET /api/v1/admin/me        jeton   → { actor, permissions[], profile }
//   GET /api/v1/admin/overview  jeton   → indicateurs du tableau de bord (selon les permissions du jeton)
//
// Même authentification que le CMS : jeton OIDC vérifié localement, organisation contrôlée, permissions métier.

import { atlasConfigured, config } from "./config.js";
import { getPool } from "./db.js";
import { adminEnabled, authenticate, requirePermission } from "./auth.js";
import { features } from "./db.js";
import { analyticsReport } from "./analytics.js";
import { getAudit, listAudits, startAudit } from "./seo-audit.js";
import { HttpError, correlationOf, send } from "./http.js";
import { ADMIN_HEADERS } from "./cms.js";

const PREFIX = "/api/v1/admin";

export async function overview(ctx) {
  const can = (p) => ctx.permissions.has(p);
  const pool = getPool();
  const out = { generated_at: new Date().toISOString(), atlas: { configured: atlasConfigured() } };
  const jobs = [];
  if (can("cms.read")) {
    jobs.push(pool.query(
      `SELECT collection,
              count(*) FILTER (WHERE archived_at IS NULL)::int AS active,
              count(*) FILTER (WHERE archived_at IS NULL AND published_revision_id IS NOT NULL)::int AS published,
              count(*) FILTER (WHERE archived_at IS NULL AND published_revision_id IS NULL)::int AS unpublished,
              count(*) FILTER (WHERE archived_at IS NULL AND published_revision_id IS NOT NULL
                               AND draft <> (SELECT content FROM cms.revisions r WHERE r.id = e.published_revision_id))::int AS pending_changes
         FROM cms.entries e WHERE organization = $1 GROUP BY collection ORDER BY collection`,
      [config.cms.organization],
    ).then(({ rows }) => { out.content = rows; }));
    jobs.push(pool.query(
      `SELECT a.at, a.action, a.entry_id, a.file_id, e.collection, e.slug, a.detail
         FROM cms.audit a LEFT JOIN cms.entries e ON e.id = a.entry_id
        WHERE a.organization = $1 ORDER BY a.at DESC, a.id DESC LIMIT 8`,
      [config.cms.organization],
    ).then(({ rows }) => { out.recent_changes = rows; }));
    jobs.push(pool.query("SELECT count(*)::int AS n, COALESCE(sum(size_bytes), 0)::text AS bytes FROM cms.files WHERE organization = $1 AND archived_at IS NULL", [config.cms.organization])
      .then(({ rows }) => { out.files = rows[0]; }));
  }
  if (can("requests.read")) {
    jobs.push(pool.query(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE created_at >= now() - interval '7 days')::int AS last_7_days,
              count(*) FILTER (WHERE created_at >= now() - interval '30 days')::int AS last_30_days
         FROM site.contact_submissions`,
    ).then(({ rows }) => { out.requests = rows[0]; }));
    jobs.push(pool.query("SELECT kind, status, count(*)::int AS n FROM site.contact_operations GROUP BY kind, status ORDER BY kind, status")
      .then(({ rows }) => { out.operations = rows; }));
    jobs.push(pool.query(
      `SELECT s.id, s.created_at, s.given_name, s.family_name, s.company, s.subject,
              COALESCE(jsonb_object_agg(o.kind, o.status) FILTER (WHERE o.kind IS NOT NULL), '{}'::jsonb) AS operations
         FROM site.contact_submissions s LEFT JOIN site.contact_operations o ON o.submission_id = s.id
        GROUP BY s.id ORDER BY s.created_at DESC, s.id DESC LIMIT 5`,
    ).then(({ rows }) => { out.recent_requests = rows; }));
  }
  await Promise.all(jobs);
  return out;
}

/** @returns {Promise<boolean>} true si la route a été traitée. */
const ROUTES = [
  ["GET", /^\/analytics$/, "cms.read", async ({ url }) => ({ data: await analyticsReport(url) })],
  ["GET", /^\/seo\/audits$/, "cms.read", async () => listAudits()],
  ["POST", /^\/seo\/audits$/, "cms.write", async ({ req, ctx }) => ({ status: 202, body: { data: await startAudit(req, ctx) } })],
  ["GET", /^\/seo\/audits\/([0-9a-f-]{36})$/, "cms.read", async ({ params }) => ({ data: await getAudit(params[0]) })],
  ["GET", /^\/actors$/, "cms.read", async () => {
    if (!(await features()).actors) return { data: [] };
    const { rows } = await getPool().query("SELECT actor, name, email FROM cms.actors ORDER BY last_seen_at DESC LIMIT 500");
    return { data: rows };
  }],
];

export async function handleAdminSite(req, res, url) {
  const sub = url.pathname.startsWith(`${PREFIX}/`) ? url.pathname.slice(PREFIX.length) : "";
  const routed = ROUTES.filter(([, re]) => re.test(sub));
  if (routed.length) {
    const route = routed.find(([m]) => m === req.method);
    if (!route) throw new HttpError(405, "method", "Méthode non acceptée.", { ...ADMIN_HEADERS, Allow: routed.map(([m]) => m).join(", ") });
    const ctx = { ...(await authenticate(req)), correlationId: correlationOf(req) };
    requirePermission(ctx, route[2]);
    const result = await route[3]({ req, url, ctx, params: route[1].exec(sub).slice(1) });
    const { status = 200, body = result } = result.body !== undefined ? result : { body: result };
    send(res, status, body, { ...ADMIN_HEADERS, "X-Request-Id": ctx.correlationId });
    return true;
  }
  if (!["/config", "/me", "/overview"].includes(sub)) return false;
  if (req.method !== "GET") throw new HttpError(405, "method", "Méthode non acceptée.", { ...ADMIN_HEADERS, Allow: "GET" });
  if (sub === "/config") {
    // Valeurs publiques par nature (émetteur, identifiant de client public) : l'interface se configure sans rebuild.
    send(res, 200, {
      enabled: adminEnabled() && Boolean(config.oidc.clientId),
      issuer: config.oidc.issuer || null,
      client_id: config.oidc.clientId || null,
      organization: config.cms.organization,
    }, { ...ADMIN_HEADERS, "Cache-Control": "no-store" });
    return true;
  }
  const identity = await authenticate(req);
  const ctx = { ...identity, correlationId: correlationOf(req) };
  const body = sub === "/me"
    ? { data: { actor: ctx.actor, permissions: [...ctx.permissions].sort(), profile: ctx.profile, organization: config.cms.organization, features: await features().catch(() => ({})), worker: config.worker.enabled, analytics_collect: config.analytics.collect, seo_base_url: config.seo.baseUrl } }
    : { data: await overview(ctx) };
  send(res, 200, body, { ...ADMIN_HEADERS, "X-Request-Id": ctx.correlationId });
  return true;
}
