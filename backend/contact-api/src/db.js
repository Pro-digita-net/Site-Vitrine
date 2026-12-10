import pg from "pg";
import { readdir, readFile } from "node:fs/promises";
import { config } from "./config.js";

let pool;

export function getPool() {
  if (!config.databaseUrl) throw new Error("DATABASE_URL non configuré");
  if (!pool) {
    pool = new pg.Pool({
      connectionString: config.databaseUrl,
      max: 5,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 5000,
      ssl: config.databaseSsl === "require" ? { rejectUnauthorized: true } : undefined,
    });
    // Une connexion au repos coupée (redémarrage de la base) ne doit pas arrêter l'API :
    // le pool en rouvre une à la requête suivante. Écouteur posé une seule fois.
    pool.on("error", () => {});
  }
  return pool;
}

export async function withTransaction(fn) {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

/** Applique les fichiers de contact-api/migrations dans l'ordre, une seule fois chacun. */
export async function migrate(log = console.log) {
  const dir = new URL("../migrations/", import.meta.url);
  const files = (await readdir(dir)).filter((name) => name.endsWith(".sql")).sort();
  await withTransaction(async (client) => {
    await client.query("SELECT pg_advisory_xact_lock(hashtext('site.migrations'))");
    await client.query("CREATE SCHEMA IF NOT EXISTS site");
    await client.query(
      "CREATE TABLE IF NOT EXISTS site.schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT clock_timestamp())",
    );
    const { rows } = await client.query("SELECT name FROM site.schema_migrations");
    const applied = new Set(rows.map((row) => row.name));
    for (const name of files) {
      if (applied.has(name)) continue;
      await client.query(await readFile(new URL(name, dir), "utf8"));
      await client.query("INSERT INTO site.schema_migrations (name) VALUES ($1)", [name]);
      log(`Migration appliquée : ${name}`);
    }
  });
}

/**
 * Schéma compatible avec ce code : la file doit accepter l'opération `atlas` (migration 002).
 * Lecture du catalogue seulement (aucun droit particulier requis). Sans elle, chaque demande serait refusée.
 */
export async function schemaReady() {
  const { rows } = await getPool().query(
    `SELECT pg_get_constraintdef(c.oid) AS def FROM pg_constraint c
      WHERE c.conrelid = to_regclass('site.contact_operations') AND c.contype = 'c'`,
  );
  return rows.some((r) => r.def.includes("'atlas'"));
}

let featureCache = { at: 0, value: null };
/**
 * Fonctions disponibles selon le schéma (migration 004 : FAQ, statistiques, audits SEO, auteurs).
 * Lecture du catalogue seulement ; mise en cache 60 s. Sans 004, les modules concernés restent fermés proprement.
 */
export async function features() {
  if (featureCache.value && Date.now() - featureCache.at < 60000) return featureCache.value;
  const { rows } = await getPool().query(
    `SELECT to_regclass('analytics.events') IS NOT NULL AS analytics, to_regclass('seo.audits') IS NOT NULL AS seo,
            to_regclass('cms.actors') IS NOT NULL AS actors,
            EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'entries_collection_v2') AS faq`,
  );
  featureCache = { at: Date.now(), value: rows[0] };
  return rows[0];
}

export async function closePool() {
  await pool?.end();
  pool = undefined;
}
