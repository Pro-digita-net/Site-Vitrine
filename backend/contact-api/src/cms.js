// CMS du site vitrine, servi par le backend Vitrine depuis sa base dédiée.
//
// Public (sans authentification, même contrat que Core) :
//   GET /api/v1/public/cms/{org}/{collection}   → { data: [{ id, slug, sort_order, content, published_at }] }
//   GET /api/v1/public/cms/{org}/media/{id}     → octets d'un média PUBLIÉ (404 sinon)
// Administration (jeton OIDC + permission métier, tenant contrôlé au serveur, exclue de l'index) :
//   /api/v1/admin/cms/...  voir ADMIN_ROUTES plus bas.
// Brouillons, entrées archivées et fichiers non publiés n'apparaissent jamais en public.

import { createHash } from "node:crypto";
import { config } from "./config.js";
import { features, getPool, withTransaction } from "./db.js";
import { authenticate, requirePermission } from "./auth.js";
import { HttpError, correlationOf, isUuid, readJson, readRaw, send } from "./http.js";
import { openStored, sniffType, storeBytes } from "./media.js";

export const COLLECTIONS = ["pages", "realisations", "services", "saas", "formations", "forms", "media", "faq"];
const PUBLIC_COLLECTIONS = COLLECTIONS.filter((c) => c !== "media");
const ORG_RE = /^[a-z0-9][a-z0-9-]{1,62}$/;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,119}$/;
const ENTRY = `e.id, e.collection, e.slug, e.sort_order, e.draft, e.file_id, e.published_revision_id, e.published_at,
  e.published_by, e.archived_at, e.version::text AS version, e.created_at, e.updated_at,
  r.content AS published, r.number AS published_revision`;
const ADMIN_HEADERS = { "X-Robots-Tag": "noindex, nofollow, noarchive" };

const canonical = (value) => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(",")}}`;
  return JSON.stringify(value);
};
export const contentHash = (content) => createHash("sha256").update(canonical(content)).digest("hex");

// ───────────────────────────── Lecture publique ─────────────────────────────

export async function publicEntries(org, collection) {
  const { rows } = await getPool().query(
    `SELECT e.id, e.slug, e.sort_order, r.content, e.published_at
       FROM cms.entries e JOIN cms.revisions r ON r.id = e.published_revision_id
      WHERE e.organization = $1 AND e.collection = $2 AND e.archived_at IS NULL
      ORDER BY e.sort_order, e.slug LIMIT 500`,
    [org, collection],
  );
  return rows;
}

async function publicMedia(org, id) {
  const { rows } = await getPool().query(
    `SELECT f.storage_key, f.media_type, f.sha256
       FROM cms.entries e JOIN cms.files f ON f.id = e.file_id AND f.archived_at IS NULL
      WHERE e.organization = $1 AND e.id = $2 AND e.collection = 'media'
        AND e.published_revision_id IS NOT NULL AND e.archived_at IS NULL`,
    [org, id],
  );
  return rows[0] ?? null;
}

async function streamFile(req, res, file, cacheControl, extra = {}) {
  const etag = `"${file.sha256}"`;
  if (req.headers["if-none-match"] === etag) {
    res.writeHead(304, { ETag: etag, "Cache-Control": cacheControl, ...extra });
    return res.end();
  }
  const content = await openStored(file.storage_key);
  if (!content) return send(res, 404, { error: "not_found", message: "Fichier introuvable." }, extra);
  res.writeHead(200, {
    "Content-Type": file.media_type, "Content-Length": content.size, "Cache-Control": cacheControl,
    ETag: etag, "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox", ...extra,
  });
  content.stream.on("error", () => res.destroy()).pipe(res);
}

/** @returns {Promise<boolean>} true si la route a été traitée. */
export async function handlePublic(req, res, url) {
  const m = /^\/api\/v1\/public\/cms\/([^/]+)\/(?:media\/([^/]+)|([^/]+))$/.exec(url.pathname);
  if (!m) return false;
  if (req.method !== "GET" && req.method !== "HEAD") {
    send(res, 405, { error: "method", message: "Lecture seule : GET uniquement." }, { Allow: "GET, HEAD" });
    return true;
  }
  const [, org, mediaId, collection] = m;
  // Lecture publique depuis l'apex ou www : CORS limité aux origines du site (ALLOWED_ORIGINS).
  const origin = req.headers.origin;
  if (origin && config.allowedOrigins.includes(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
  }
  if (!ORG_RE.test(org)) throw new HttpError(400, "organization", "Identifiant d'organisation invalide.");
  // Une seule organisation par backend : une autre organisation n'a, ici, rien de publié.
  const ours = org === config.cms.organization;
  if (mediaId !== undefined) {
    if (!isUuid(mediaId) || !ours) throw new HttpError(404, "not_found", "Média introuvable.");
    const file = await publicMedia(org, mediaId);
    if (!file) throw new HttpError(404, "not_found", "Média introuvable.");
    await streamFile(req, res, file, "public, max-age=300");
    return true;
  }
  if (!PUBLIC_COLLECTIONS.includes(collection)) throw new HttpError(400, "collection", "Collection inconnue.");
  if (collection === "faq" && !(await features()).faq) { send(res, 200, { data: [] }, { "Cache-Control": "public, no-cache" }); return true; }
  // Revalidation à chaque chargement (ETag) : une publication est visible immédiatement, sans corps renvoyé si rien n'a changé.
  const body = { data: ours ? await publicEntries(org, collection) : [] };
  const etag = `"${createHash("sha256").update(JSON.stringify(body)).digest("base64url").slice(0, 32)}"`;
  const headers = { "Cache-Control": "public, no-cache", ETag: etag };
  if (req.headers["if-none-match"] === etag) {
    res.writeHead(304, headers);
    res.end();
    return true;
  }
  send(res, 200, body, headers);
  return true;
}

// ───────────────────────────── Administration ─────────────────────────────

const etagOf = (row) => `"${row.version}"`;
function ifMatch(req) {
  const raw = String(req.headers["if-match"] ?? "").trim();
  if (!raw) throw new HttpError(428, "if_match_required", "En-tête If-Match requis (version lue).");
  const m = /^(?:W\/)?"?(\d+)"?$/.exec(raw);
  if (!m) throw new HttpError(400, "if_match", "En-tête If-Match illisible.");
  return m[1];
}
const stale = () => new HttpError(412, "version_conflict", "L'entrée a été modifiée depuis votre lecture : rechargez-la avant d'enregistrer.");
const notFound = () => new HttpError(404, "not_found", "Entrée introuvable.");

function parseDraft(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new HttpError(422, "draft", "Le contenu doit être un objet JSON.");
  if (Object.keys(value).some((k) => k.length > 80)) throw new HttpError(422, "draft", "Nom de champ trop long (80 caractères max).");
  if (Buffer.byteLength(JSON.stringify(value)) > 262144) throw new HttpError(413, "draft", "Contenu trop volumineux (256 ko).");
  return value;
}
const parseSlug = (value) => {
  if (typeof value !== "string" || !SLUG_RE.test(value)) throw new HttpError(422, "slug", "Identifiant : minuscules, chiffres et tirets (120 max).");
  return value;
};
const parseOrder = (value) => {
  if (!Number.isInteger(value) || value < 0 || value > 100000) throw new HttpError(422, "sort_order", "Ordre : entier de 0 à 100 000.");
  return value;
};
function onlyKeys(body, allowed) {
  const extra = Object.keys(body ?? {}).filter((k) => !allowed.includes(k));
  if (extra.length) throw new HttpError(422, "unknown_field", `Champ non accepté : ${extra.join(", ")}.`);
}

async function audit(client, ctx, action, ids = {}, detail = {}) {
  await client.query(
    `INSERT INTO cms.audit (organization, actor, action, entry_id, revision_id, file_id, correlation_id, detail)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)`,
    [config.cms.organization, ctx.actor, action, ids.entry ?? null, ids.revision ?? null, ids.file ?? null, ctx.correlationId, JSON.stringify(detail)],
  );
}

async function loadEntry(client, id, { lock = false } = {}) {
  if (!isUuid(id)) throw notFound();
  const { rows } = await client.query(
    `SELECT ${ENTRY} FROM cms.entries e LEFT JOIN cms.revisions r ON r.id = e.published_revision_id
      WHERE e.id = $1 AND e.organization = $2 ${lock ? "FOR UPDATE OF e" : ""}`,
    [id, config.cms.organization],
  );
  if (!rows[0]) throw notFound();
  return rows[0];
}

/** Entrées non archivées (hors elle-même) dont le brouillon ou la version publiée cite cet identifiant. */
async function referencesTo(client, id, { publishedOnly = false } = {}) {
  const { rows } = await client.query(
    `SELECT e.id, e.collection, e.slug FROM cms.entries e LEFT JOIN cms.revisions r ON r.id = e.published_revision_id
      WHERE e.organization = $1 AND e.id <> $2 AND e.archived_at IS NULL
        AND (${publishedOnly ? "" : "e.draft::text LIKE '%' || $2::text || '%' OR "}r.content::text LIKE '%' || $2::text || '%')
      ORDER BY e.collection, e.slug LIMIT 20`,
    [config.cms.organization, id],
  );
  return rows;
}
async function assertUnreferenced(client, entry, opts) {
  if (entry.collection !== "media") return;
  const refs = await referencesTo(client, entry.id, opts);
  if (refs.length) {
    throw new HttpError(409, "referenced", `Média encore utilisé par ${refs.map((r) => `${r.collection}/${r.slug}`).join(", ")} : retirez ces références d'abord.`);
  }
}

async function nextRevision(client, entry, content, kind, ctx, restoredFrom = null) {
  const { rows } = await client.query(
    `INSERT INTO cms.revisions (entry_id, number, content, content_sha256, kind, restored_from, created_by)
     SELECT $1, COALESCE(max(number), 0) + 1, $2::jsonb, $3, $4, $5, $6 FROM cms.revisions WHERE entry_id = $1
     RETURNING id, number`,
    [entry.id, JSON.stringify(content), contentHash(content), kind, restoredFrom, ctx.actor],
  );
  return rows[0];
}

/** Applique une modification sous verrou, après contrôle de version. */
async function mutate(req, ctx, id, fn) {
  const expected = ifMatch(req);
  return withTransaction(async (client) => {
    const entry = await loadEntry(client, id, { lock: true });
    if (entry.version !== expected) throw stale();
    await fn(client, entry);
    return loadEntry(client, id);
  });
}

const ADMIN_ROUTES = [
  ["GET", /^\/entries$/, async ({ ctx, url }) => {
    requirePermission(ctx, "cms.read");
    const collection = url.searchParams.get("collection");
    if (collection && !COLLECTIONS.includes(collection)) throw new HttpError(400, "collection", "Collection inconnue.");
    const archived = url.searchParams.get("include_archived") === "1";
    const { rows } = await getPool().query(
      `SELECT ${ENTRY} FROM cms.entries e LEFT JOIN cms.revisions r ON r.id = e.published_revision_id
        WHERE e.organization = $1 AND ($2::text IS NULL OR e.collection = $2) AND ($3 OR e.archived_at IS NULL)
        ORDER BY e.collection, e.sort_order, e.slug LIMIT 1000`,
      [config.cms.organization, collection, archived],
    );
    return { data: rows };
  }],
  ["POST", /^\/entries$/, async ({ ctx, req }) => {
    requirePermission(ctx, "cms.read", "cms.write");
    const body = await readJson(req, 300 * 1024);
    onlyKeys(body, ["collection", "slug", "sort_order", "draft", "file_id"]);
    if (!COLLECTIONS.includes(body.collection)) throw new HttpError(422, "collection", "Collection inconnue.");
    if (body.collection === "faq" && !(await features()).faq) throw new HttpError(503, "migration_required", "La FAQ nécessite la migration 004 de la base.");
    const slug = parseSlug(body.slug);
    const draft = parseDraft(body.draft);
    const order = body.sort_order === undefined ? 0 : parseOrder(body.sort_order);
    if ((body.collection === "media") !== isUuid(body.file_id)) throw new HttpError(422, "file_id", "file_id requis pour un média, interdit sinon.");
    const row = await withTransaction(async (client) => {
      if (body.file_id) {
        const f = await client.query("SELECT 1 FROM cms.files WHERE id = $1 AND organization = $2 AND archived_at IS NULL", [body.file_id, config.cms.organization]);
        if (!f.rows[0]) throw new HttpError(422, "file_id", "Fichier inconnu.");
      }
      const { rows } = await client.query(
        `INSERT INTO cms.entries (organization, collection, slug, sort_order, draft, file_id, created_by, updated_by)
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $7) ON CONFLICT (organization, collection, slug) DO NOTHING RETURNING id`,
        [config.cms.organization, body.collection, slug, order, JSON.stringify(draft), body.file_id ?? null, ctx.actor],
      );
      if (!rows[0]) throw new HttpError(409, "slug_taken", "Cet identifiant existe déjà dans la collection.");
      await audit(client, ctx, "entry.create", { entry: rows[0].id, file: body.file_id }, { collection: body.collection, slug });
      return loadEntry(client, rows[0].id);
    });
    return { status: 201, body: { data: row }, headers: { ETag: etagOf(row) } };
  }],
  ["POST", /^\/entries\/reorder$/, async ({ ctx, req }) => {
    requirePermission(ctx, "cms.read", "cms.write");
    const body = await readJson(req);
    onlyKeys(body, ["collection", "ids"]);
    if (!COLLECTIONS.includes(body.collection) || !Array.isArray(body.ids) || !body.ids.length || body.ids.length > 500 || !body.ids.every(isUuid)) {
      throw new HttpError(422, "reorder", "Corps attendu : { collection, ids[] } (1 à 500 identifiants).");
    }
    const updated = await withTransaction(async (client) => {
      const { rowCount } = await client.query(
        `UPDATE cms.entries e SET sort_order = o.ord::int - 1, updated_by = $4 FROM unnest($3::uuid[]) WITH ORDINALITY AS o(id, ord)
          WHERE e.id = o.id AND e.organization = $1 AND e.collection = $2 AND e.sort_order IS DISTINCT FROM o.ord::int - 1`,
        [config.cms.organization, body.collection, body.ids, ctx.actor],
      );
      await audit(client, ctx, "entry.reorder", {}, { collection: body.collection, count: body.ids.length });
      return rowCount ?? 0;
    });
    return { body: { data: { updated } } };
  }],
  ["GET", /^\/entries\/([^/]+)$/, async ({ ctx, params }) => {
    requirePermission(ctx, "cms.read");
    const row = await loadEntry(getPool(), params[0]);
    return { body: { data: row }, headers: { ETag: etagOf(row) } };
  }],
  ["GET", /^\/entries\/([^/]+)\/preview$/, async ({ ctx, params }) => {
    requirePermission(ctx, "cms.read");
    const row = await loadEntry(getPool(), params[0]);
    // Aperçu : le brouillon au format public, jamais mis en cache ni indexé.
    return { body: { data: [{ id: row.id, slug: row.slug, sort_order: row.sort_order, content: row.draft, published_at: row.published_at }], preview: true } };
  }],
  ["PATCH", /^\/entries\/([^/]+)$/, async ({ ctx, req, params }) => {
    requirePermission(ctx, "cms.read", "cms.write");
    const body = await readJson(req, 300 * 1024);
    onlyKeys(body, ["slug", "sort_order", "draft"]);
    const changes = {};
    if (body.slug !== undefined) changes.slug = parseSlug(body.slug);
    if (body.sort_order !== undefined) changes.sort_order = parseOrder(body.sort_order);
    if (body.draft !== undefined) changes.draft = parseDraft(body.draft);
    if (!Object.keys(changes).length) throw new HttpError(422, "empty", "Aucune modification fournie.");
    const row = await mutate(req, ctx, params[0], async (client, entry) => {
      if (entry.archived_at) throw new HttpError(409, "archived", "Entrée archivée : restaurez-la avant de la modifier.");
      // L'URL publique dépend du slug : changer celui d'une entrée publiée doit passer par une dépublication.
      if (changes.slug && changes.slug !== entry.slug && entry.published_revision_id) {
        throw new HttpError(409, "slug_published", "Identifiant d'une entrée publiée non modifiable (URL publique) : dépubliez d'abord.");
      }
      try {
        await client.query(
          `UPDATE cms.entries SET slug = COALESCE($2, slug), sort_order = COALESCE($3, sort_order),
                  draft = COALESCE($4::jsonb, draft), updated_by = $5 WHERE id = $1`,
          [entry.id, changes.slug ?? null, changes.sort_order ?? null, changes.draft ? JSON.stringify(changes.draft) : null, ctx.actor],
        );
      } catch (error) {
        if (error?.code === "23505") throw new HttpError(409, "slug_taken", "Cet identifiant existe déjà dans la collection.");
        throw error;
      }
      await audit(client, ctx, "entry.update", { entry: entry.id }, { fields: Object.keys(changes) });
    });
    return { body: { data: row }, headers: { ETag: etagOf(row) } };
  }],
  ["POST", /^\/entries\/([^/]+)\/publish$/, async ({ ctx, req, params }) => {
    requirePermission(ctx, "cms.read", "cms.publish");
    const row = await mutate(req, ctx, params[0], async (client, entry) => {
      if (entry.archived_at) throw new HttpError(409, "invalid_state", "Entrée archivée : restaurer avant de publier.");
      const rev = await nextRevision(client, entry, entry.draft, "publish", ctx);
      await client.query(
        "UPDATE cms.entries SET published_revision_id = $2, published_at = clock_timestamp(), published_by = $3, updated_by = $3 WHERE id = $1",
        [entry.id, rev.id, ctx.actor],
      );
      await audit(client, ctx, "entry.publish", { entry: entry.id, revision: rev.id }, { number: rev.number });
    });
    return { body: { data: row }, headers: { ETag: etagOf(row) } };
  }],
  ["POST", /^\/entries\/([^/]+)\/unpublish$/, async ({ ctx, req, params }) => {
    requirePermission(ctx, "cms.read", "cms.publish");
    const row = await mutate(req, ctx, params[0], async (client, entry) => {
      if (!entry.published_revision_id) throw new HttpError(409, "not_published", "Entrée déjà retirée du site.");
      await assertUnreferenced(client, entry, { publishedOnly: true });
      await client.query("UPDATE cms.entries SET published_revision_id = NULL, published_at = NULL, published_by = NULL, updated_by = $2 WHERE id = $1", [entry.id, ctx.actor]);
      await audit(client, ctx, "entry.unpublish", { entry: entry.id, revision: entry.published_revision_id });
    });
    return { body: { data: row }, headers: { ETag: etagOf(row) } };
  }],
  ["POST", /^\/entries\/([^/]+)\/archive$/, async ({ ctx, req, params }) => {
    requirePermission(ctx, "cms.read", "cms.write");
    const row = await mutate(req, ctx, params[0], async (client, entry) => {
      if (entry.archived_at) throw new HttpError(409, "archived", "Entrée déjà archivée.");
      if (entry.published_revision_id) requirePermission(ctx, "cms.publish");
      await assertUnreferenced(client, entry);
      await client.query("UPDATE cms.entries SET archived_at = clock_timestamp(), updated_by = $2 WHERE id = $1", [entry.id, ctx.actor]);
      await audit(client, ctx, "entry.archive", { entry: entry.id });
    });
    return { body: { data: row }, headers: { ETag: etagOf(row) } };
  }],
  ["POST", /^\/entries\/([^/]+)\/unarchive$/, async ({ ctx, req, params }) => {
    requirePermission(ctx, "cms.read", "cms.write");
    const row = await mutate(req, ctx, params[0], async (client, entry) => {
      if (!entry.archived_at) throw new HttpError(409, "not_archived", "Entrée non archivée.");
      await client.query("UPDATE cms.entries SET archived_at = NULL, updated_by = $2 WHERE id = $1", [entry.id, ctx.actor]);
      await audit(client, ctx, "entry.unarchive", { entry: entry.id });
    });
    return { body: { data: row }, headers: { ETag: etagOf(row) } };
  }],
  ["GET", /^\/entries\/([^/]+)\/revisions$/, async ({ ctx, params }) => {
    requirePermission(ctx, "cms.read");
    const entry = await loadEntry(getPool(), params[0]);
    const { rows } = await getPool().query(
      "SELECT id, number, kind, content_sha256, restored_from, created_at, created_by, content FROM cms.revisions WHERE entry_id = $1 ORDER BY number DESC LIMIT 200",
      [entry.id],
    );
    return { body: { data: rows.map((r) => ({ ...r, current: r.id === entry.published_revision_id })) } };
  }],
  ["POST", /^\/entries\/([^/]+)\/revisions\/([^/]+)\/restore$/, async ({ ctx, req, params }) => {
    requirePermission(ctx, "cms.read", "cms.write", "cms.publish");
    if (!isUuid(params[1])) throw new HttpError(404, "not_found", "Révision introuvable.");
    const row = await mutate(req, ctx, params[0], async (client, entry) => {
      if (entry.archived_at) throw new HttpError(409, "archived", "Entrée archivée : restaurez-la avant.");
      const { rows } = await client.query("SELECT id, number, content FROM cms.revisions WHERE id = $1 AND entry_id = $2", [params[1], entry.id]);
      if (!rows[0]) throw new HttpError(404, "not_found", "Révision introuvable.");
      // Restaurer = nouvelle révision publiée, copie exacte de l'ancienne ; l'historique reste intact.
      const rev = await nextRevision(client, entry, rows[0].content, "restore", ctx, rows[0].id);
      await client.query(
        `UPDATE cms.entries SET draft = $2::jsonb, published_revision_id = $3, published_at = clock_timestamp(),
                published_by = $4, updated_by = $4 WHERE id = $1`,
        [entry.id, JSON.stringify(rows[0].content), rev.id, ctx.actor],
      );
      await audit(client, ctx, "entry.restore", { entry: entry.id, revision: rev.id }, { from: rows[0].id, from_number: rows[0].number, number: rev.number });
    });
    return { body: { data: row }, headers: { ETag: etagOf(row) } };
  }],
  ["POST", /^\/files$/, async ({ ctx, req }) => {
    requirePermission(ctx, "cms.read", "cms.write");
    if (!config.cms.mediaDir) throw new HttpError(503, "media_unavailable", "Stockage des médias non configuré (MEDIA_DIR).");
    const declared = String(req.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
    let name = "";
    try { name = decodeURIComponent(String(req.headers["x-file-name"] ?? "")).replace(/[\u0000-\u001f\u007f/\\]+/g, " ").trim().slice(0, 255); } catch { name = ""; }
    if (!name) throw new HttpError(422, "file_name", "En-tête X-File-Name requis (nom encodé).");
    const bytes = await readRaw(req, config.cms.mediaMaxBytes);
    if (!bytes.length) throw new HttpError(422, "empty_file", "Fichier vide.");
    const actual = sniffType(bytes);
    if (!actual) throw new HttpError(415, "file_type", "Type de fichier non accepté (PNG, JPEG, GIF, WebP, AVIF ou PDF).");
    if (declared !== actual) throw new HttpError(415, "file_type_mismatch", `Le contenu (${actual}) ne correspond pas au type déclaré (${declared || "absent"}).`);
    const stored = await storeBytes(bytes);
    const row = await withTransaction(async (client) => {
      const { rows } = await client.query(
        `INSERT INTO cms.files (organization, name, media_type, size_bytes, sha256, storage_key, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id, name, media_type, size_bytes, sha256, created_at`,
        [config.cms.organization, name, actual, stored.size, stored.sha256, stored.storageKey, ctx.actor],
      );
      await audit(client, ctx, "file.upload", { file: rows[0].id }, { sha256: stored.sha256, size: stored.size, type: actual });
      return rows[0];
    });
    return { status: 201, body: { data: row } };
  }],
  ["GET", /^\/files$/, async ({ ctx, url }) => {
    requirePermission(ctx, "cms.read");
    const archived = url.searchParams.get("include_archived") === "1";
    const { rows } = await getPool().query(
      `SELECT id, name, media_type, size_bytes::text AS size_bytes, sha256, created_at, archived_at FROM cms.files
        WHERE organization = $1 AND ($2 OR archived_at IS NULL) ORDER BY created_at DESC LIMIT 1000`,
      [config.cms.organization, archived],
    );
    return { body: { data: rows } };
  }],
  ["GET", /^\/files\/([^/]+)\/content$/, async ({ ctx, req, res, params }) => {
    requirePermission(ctx, "cms.read");
    if (!isUuid(params[0])) throw new HttpError(404, "not_found", "Fichier introuvable.");
    const { rows } = await getPool().query("SELECT storage_key, media_type, sha256 FROM cms.files WHERE id = $1 AND organization = $2", [params[0], config.cms.organization]);
    if (!rows[0]) throw new HttpError(404, "not_found", "Fichier introuvable.");
    await streamFile(req, res, rows[0], "private, no-store", ADMIN_HEADERS);
    return null;
  }],
  ["GET", /^\/audit$/, async ({ ctx, url }) => {
    requirePermission(ctx, "cms.read");
    const entry = url.searchParams.get("entry_id");
    if (entry && !isUuid(entry)) throw new HttpError(400, "entry_id", "entry_id invalide.");
    const { rows } = await getPool().query(
      `SELECT at, actor, action, entry_id, revision_id, file_id, correlation_id, detail FROM cms.audit
        WHERE organization = $1 AND ($2::uuid IS NULL OR entry_id = $2) ORDER BY at DESC, id DESC LIMIT 200`,
      [config.cms.organization, entry],
    );
    return { body: { data: rows } };
  }],
];

/** @returns {Promise<boolean>} true si la route a été traitée. */
export async function handleAdmin(req, res, url) {
  const prefix = "/api/v1/admin/cms";
  if (url.pathname !== prefix && !url.pathname.startsWith(`${prefix}/`)) {
    if (url.pathname.startsWith("/api/v1/admin")) throw new HttpError(404, "not_found", "Route d'administration inconnue.", ADMIN_HEADERS);
    return false;
  }
  const sub = url.pathname.slice(prefix.length) || "/";
  const candidates = ADMIN_ROUTES.filter(([, re]) => re.test(sub));
  if (!candidates.length) throw new HttpError(404, "not_found", "Route d'administration inconnue.", ADMIN_HEADERS);
  const route = candidates.find(([method]) => method === req.method);
  if (!route) throw new HttpError(405, "method", "Méthode non acceptée.", { ...ADMIN_HEADERS, Allow: candidates.map(([m]) => m).join(", ") });
  // Authentification avant toute lecture du corps.
  const identity = await authenticate(req);
  const ctx = { ...identity, correlationId: correlationOf(req) };
  const params = route[1].exec(sub).slice(1);
  const result = await route[2]({ ctx, req, res, url, params });
  // Toute écriture (publication, retrait, ordre, brouillon…) : rendu serveur, routes et réglages relus immédiatement.
  if (req.method !== "GET") (await import("./render.js")).invalidatePublicCaches();
  if (result === null) return true;
  const { status = 200, body = result, headers = {} } = result.body !== undefined ? result : { body: result };
  send(res, status, body, { ...ADMIN_HEADERS, "X-Request-Id": ctx.correlationId, ...headers });
  return true;
}

export { ADMIN_HEADERS };
