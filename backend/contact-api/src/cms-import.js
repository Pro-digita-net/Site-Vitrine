// Copie du CMS de Core vers la base Vitrine (LOT 07), par lots, avec marqueur de reprise.
//
//   npm run ops -- cms-import [--resume] [--manifest <fichier.json>] [--batch 100]
//   Source : CORE_DATABASE_URL (rôle en LECTURE SEULE sur cms.entries, core.organizations, documents.files)
//            CORE_FILES_DIR    (copie ou montage en lecture seule du volume des fichiers Core)
//   Cible  : DATABASE_URL + MEDIA_DIR du backend Vitrine.
//
// Garanties : identifiants d'origine conservés (entrées et fichiers), slug, ordre, brouillon, version publiée
// (révision « import » avec sa date), archivage ; empreinte SHA-256 de chaque fichier recalculée et comparée à
// celle de Core (écart = arrêt) ; rejouable : une entrée identique est ignorée, une entrée modifiée dans Core
// depuis la copie précédente est mise à jour (copie du delta). Aucun e-mail, aucune demande de contact touchée.

import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import pg from "pg";
import { contentHash } from "./cms.js";
import { config } from "./config.js";
import { getPool, withTransaction } from "./db.js";
import { sha256, storeBytes } from "./media.js";

const ACTOR = "import:core";
const UUID_G = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

const SOURCE_SQL = `
  SELECT e.id, e.collection, e.slug, e.sort_order, e.draft, e.published, e.published_at, e.published_by::text AS published_by,
         e.file_id, e.archived_at, e.created_at, e.updated_at,
         f.name AS file_name, f.media_type, f.size_bytes, f.sha256 AS file_sha256, f.storage_key, f.archived_at AS file_archived_at,
         f.created_at AS file_created_at, (to_jsonb(f) ->> 'content_stored_at') AS file_stored_at
    FROM cms.entries e
    JOIN core.organizations o ON o.id = e.organization_id AND o.slug = $1
    LEFT JOIN documents.files f ON f.organization_id = e.organization_id AND f.id = e.file_id
   WHERE ($2::timestamptz IS NULL OR (e.created_at, e.id) > ($2::timestamptz, $3::uuid))
   ORDER BY e.created_at, e.id
   LIMIT $4`;

async function copyFile(client, runId, row, filesDir) {
  if (!row.storage_key) throw new Error(`Entrée média ${row.id} : fichier Core ${row.file_id} introuvable.`);
  const source = path.join(filesDir, ...row.storage_key.split("/"));
  if (!path.resolve(source).startsWith(path.resolve(filesDir))) throw new Error(`Clé de stockage hors du volume : ${row.file_id}.`);
  const bytes = await readFile(source).catch(() => null);
  if (!bytes) throw new Error(`Fichier ${row.file_id} absent du volume Core (${row.storage_key}).`);
  const hash = sha256(bytes);
  if (row.file_sha256 && row.file_sha256 !== hash) throw new Error(`Empreinte différente pour le fichier ${row.file_id} : copie refusée.`);
  if (Number(row.size_bytes) !== bytes.length) throw new Error(`Taille différente pour le fichier ${row.file_id} : copie refusée.`);
  const stored = await storeBytes(bytes);
  const existing = (await client.query("SELECT sha256 FROM cms.files WHERE id = $1", [row.file_id])).rows[0];
  if (existing && existing.sha256 !== hash) throw new Error(`Fichier ${row.file_id} déjà copié avec une autre empreinte : intervention requise.`);
  if (!existing) {
    await client.query(
      `INSERT INTO cms.files (id, organization, name, media_type, size_bytes, sha256, storage_key, created_at, created_by, archived_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [row.file_id, config.cms.organization, row.file_name, row.media_type, bytes.length, hash, stored.storageKey, row.file_created_at, ACTOR, row.file_archived_at],
    );
  }
  await client.query(
    `INSERT INTO cms.import_files (run_id, file_id, source_key, sha256, size_bytes, verified) VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (run_id, file_id) DO NOTHING`,
    [runId, row.file_id, row.storage_key, hash, bytes.length, Boolean(row.file_sha256)],
  );
}

/** Copie ou met à jour une entrée ; renvoie "copied" | "updated" | "skipped". */
async function copyEntry(client, row) {
  const current = (await client.query(
    `SELECT e.*, r.content AS published FROM cms.entries e LEFT JOIN cms.revisions r ON r.id = e.published_revision_id WHERE e.id = $1 FOR UPDATE OF e`,
    [row.id],
  )).rows[0];
  const publishedBy = row.published_by ? `core:${row.published_by}` : null;
  if (!current) {
    await client.query(
      `INSERT INTO cms.entries (id, organization, collection, slug, sort_order, draft, file_id, archived_at, created_at, updated_at, created_by, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10, $11, $11)`,
      [row.id, config.cms.organization, row.collection, row.slug, row.sort_order, JSON.stringify(row.draft), row.file_id, row.archived_at, row.created_at, row.updated_at, ACTOR],
    );
  } else if (current.collection !== row.collection || current.organization !== config.cms.organization) {
    throw new Error(`Entrée ${row.id} : collection ou organisation différente côté Vitrine, intervention requise.`);
  }
  const samePublished = (current?.published ?? null) === null ? row.published === null
    : row.published !== null && contentHash(current.published) === contentHash(row.published);
  const sameRest = current && current.slug === row.slug && current.sort_order === row.sort_order
    && contentHash(current.draft) === contentHash(row.draft)
    && String(current.archived_at ?? "") === String(row.archived_at ?? "");
  if (current && samePublished && sameRest) return "skipped";

  if (current && !sameRest) {
    await client.query(
      "UPDATE cms.entries SET slug = $2, sort_order = $3, draft = $4::jsonb, archived_at = $5, updated_by = $6 WHERE id = $1",
      [row.id, row.slug, row.sort_order, JSON.stringify(row.draft), row.archived_at, ACTOR],
    );
  }
  if (!samePublished || !current) {
    if (row.published === null) {
      await client.query("UPDATE cms.entries SET published_revision_id = NULL, published_at = NULL, published_by = NULL WHERE id = $1", [row.id]);
    } else {
      const rev = (await client.query(
        `INSERT INTO cms.revisions (entry_id, number, content, content_sha256, kind, created_at, created_by)
         SELECT $1, COALESCE(max(number), 0) + 1, $2::jsonb, $3, 'import', COALESCE($4, clock_timestamp()), $5 FROM cms.revisions WHERE entry_id = $1
         RETURNING id`,
        [row.id, JSON.stringify(row.published), contentHash(row.published), row.published_at, publishedBy ?? ACTOR],
      )).rows[0];
      await client.query("UPDATE cms.entries SET published_revision_id = $2, published_at = $3, published_by = $4 WHERE id = $1", [row.id, rev.id, row.published_at, publishedBy]);
    }
  }
  return current ? "updated" : "copied";
}

/** Rapprochement : totaux par collection et état des deux côtés, références orphelines. */
export async function reconcile(source, org) {
  const totals = async (db, sql, params) => Object.fromEntries((await db.query(sql, params)).rows.map((r) => [`${r.collection}:${r.state}`, Number(r.n)]));
  const STATE = "CASE WHEN archived_at IS NOT NULL THEN 'archived' WHEN %P IS NOT NULL THEN 'published' ELSE 'draft' END";
  const core = await totals(source,
    `SELECT e.collection, ${STATE.replace("%P", "e.published")} AS state, count(*) AS n FROM cms.entries e
       JOIN core.organizations o ON o.id = e.organization_id AND o.slug = $1 GROUP BY 1, 2`, [org]);
  const vitrine = await totals(getPool(),
    `SELECT collection, ${STATE.replace("%P", "published_revision_id")} AS state, count(*) AS n FROM cms.entries WHERE organization = $1 GROUP BY 1, 2`, [org]);
  const keys = [...new Set([...Object.keys(core), ...Object.keys(vitrine)])].sort();
  const differences = keys.filter((k) => (core[k] ?? 0) !== (vitrine[k] ?? 0)).map((k) => ({ key: k, core: core[k] ?? 0, vitrine: vitrine[k] ?? 0 }));

  // Références : identifiants cités dans un contenu (media_id…) sans entrée média active correspondante.
  const { rows } = await getPool().query(
    `SELECT e.id, e.collection, e.slug, e.draft, r.content AS published FROM cms.entries e
       LEFT JOIN cms.revisions r ON r.id = e.published_revision_id WHERE e.organization = $1 AND e.archived_at IS NULL`, [org]);
  const media = new Set((await getPool().query(
    "SELECT id::text FROM cms.entries WHERE organization = $1 AND collection = 'media' AND archived_at IS NULL", [org])).rows.map((r) => r.id));
  const orphans = [];
  const scan = (value, at, keyName = "") => {
    if (Array.isArray(value)) value.forEach((v) => scan(v, at, keyName));
    else if (value && typeof value === "object") for (const [k, v] of Object.entries(value)) scan(v, at, k);
    else if (typeof value === "string" && /media/i.test(keyName)) {
      for (const id of value.match(UUID_G) ?? []) if (!media.has(id.toLowerCase())) orphans.push({ ...at, field: keyName, reference: id });
    }
  };
  for (const r of rows) {
    scan(r.draft, { entry: r.id, where: `${r.collection}/${r.slug}`, version: "brouillon" });
    if (r.published) scan(r.published, { entry: r.id, where: `${r.collection}/${r.slug}`, version: "publiée" });
  }
  return { core, vitrine, differences, orphans };
}

export async function runImport({ resume = false, manifest = "", batch = 100, log = console.log } = {}) {
  const sourceUrl = process.env.CORE_DATABASE_URL_FILE ? (await readFile(process.env.CORE_DATABASE_URL_FILE, "utf8")).trim() : (process.env.CORE_DATABASE_URL ?? "").trim();
  const filesDir = (process.env.CORE_FILES_DIR ?? "").trim();
  if (!sourceUrl) throw new Error("CORE_DATABASE_URL requis (rôle en lecture seule sur la base Core).");
  if (!config.cms.mediaDir) throw new Error("MEDIA_DIR requis (volume des médias Vitrine).");
  const org = config.cms.organization;
  const source = new pg.Client({ connectionString: sourceUrl });
  await source.connect();
  try {
    // La copie ne doit jamais écrire dans Core.
    await source.query("SET SESSION CHARACTERISTICS AS TRANSACTION READ ONLY");
    let run = resume
      ? (await getPool().query("SELECT * FROM cms.import_runs WHERE organization = $1 AND source = 'core' AND finished_at IS NULL ORDER BY started_at DESC LIMIT 1", [org])).rows[0]
      : null;
    if (!run) run = (await getPool().query("INSERT INTO cms.import_runs (source, organization) VALUES ('core', $1) RETURNING *", [org])).rows[0];
    log(`Copie ${run.id} ${resume && run.copied + run.skipped ? "reprise" : "démarrée"} (organisation ${org}).`);
    const counts = { copied: 0, updated: 0, skipped: 0 };
    let cursor = { at: run.cursor_at, id: run.cursor_id };
    for (;;) {
      const { rows } = await source.query(SOURCE_SQL, [org, cursor.at, cursor.id, batch]);
      if (!rows.length) break;
      // Un lot = une transaction : le marqueur n'avance qu'avec les entrées effectivement copiées.
      const batchCounts = await withTransaction(async (client) => {
        const local = { copied: 0, updated: 0, skipped: 0 };
        for (const row of rows) {
          if (row.collection === "media") {
            if (!filesDir) throw new Error("CORE_FILES_DIR requis : la source contient des médias.");
            await copyFile(client, run.id, row, filesDir);
          }
          local[await copyEntry(client, row)] += 1;
        }
        const last = rows.at(-1);
        await client.query(
          "UPDATE cms.import_runs SET cursor_at = $2, cursor_id = $3, copied = copied + $4, skipped = skipped + $5 WHERE id = $1",
          [run.id, last.created_at, last.id, local.copied + local.updated, local.skipped],
        );
        return local;
      });
      for (const k of Object.keys(counts)) counts[k] += batchCounts[k];
      cursor = { at: rows.at(-1).created_at, id: rows.at(-1).id };
      log(`  lot de ${rows.length} entrée(s) copié (marqueur ${cursor.id}).`);
    }
    const report = { ...counts, ...(await reconcile(source, org)) };
    const files = (await getPool().query("SELECT file_id, source_key, sha256, size_bytes, verified FROM cms.import_files WHERE run_id = $1 ORDER BY file_id", [run.id])).rows;
    report.files = files.length;
    await getPool().query("UPDATE cms.import_runs SET finished_at = clock_timestamp(), report = $2::jsonb WHERE id = $1", [run.id, JSON.stringify(report)]);
    if (manifest) {
      await writeFile(manifest, JSON.stringify({ run: run.id, organization: org, generated_at: new Date().toISOString(), files }, null, 2));
      log(`Manifeste SHA-256 : ${manifest} (${files.length} fichier(s)).`);
    }
    return { run: run.id, ...report };
  } finally {
    await source.end();
  }
}
