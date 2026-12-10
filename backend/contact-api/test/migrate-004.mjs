// Recette de la procédure de migration de la base réelle (scripts/prod-migrate.mjs) sur une base JETABLE reproduisant
// l'état de production : rôles vitrine_owner / site_vitrine, migrations 001→003 tracées, droits runtime, données.
// Vérifie : lecture seule (--dry-run), sauvegarde vérifiée avant toute modification, migration 004 additive,
// données conservées, droits runtime (insertion d'un évènement statistique), sauvegarde restaurable, rejeu sans effet.
//   node test/migrate-004.mjs      (prérequis : Docker)
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const REPO = path.resolve(ROOT, "../..");
const NAME = "pd-migrate-004-test";
const PORT = 55437;
const pw = { admin: randomBytes(10).toString("hex"), owner: randomBytes(10).toString("hex"), app: randomBytes(10).toString("hex") };
const url = (u, p, db = "prodigital_vitrine") => `postgresql://${u}:${p}@127.0.0.1:${PORT}/${db}`;
const work = mkdtempSync(path.join(tmpdir(), "migrate-004-"));
const docker = (...a) => execFileSync("docker", a, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
const sql = async (u, text, params) => { const c = new pg.Client({ connectionString: u }); await c.connect(); try { return await c.query(text, params); } finally { await c.end(); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0;
const ok = (m) => { passed += 1; console.log(`  ✔ ${m}`); };
const run = (...args) => spawnSync(process.execPath, [path.join(REPO, "scripts", "prod-migrate.mjs"), ...args], {
  encoding: "utf8",
  env: { ...process.env, PD_MIGRATE_LOCAL: "1", PD_DB_CONTAINER: NAME, PD_OWNER_URL_FILE: path.join(work, "owner-url").replace(/\\/g, "/"), PD_BACKUP_ROOT: path.join(work, "backups").replace(/\\/g, "/") },
});

try {
  try { docker("rm", "-f", NAME); } catch { /* absent */ }
  docker("run", "-d", "--name", NAME, "-e", `POSTGRES_PASSWORD=${pw.admin}`, "-p", `127.0.0.1:${PORT}:5432`, "postgres:17-alpine");
  for (let i = 0; i < 80; i++) { try { await sql(url("postgres", pw.admin, "postgres"), "SELECT 1"); break; } catch { await sleep(500); } }
  // État de production : base dédiée, rôles, 001→003 appliquées par le propriétaire, droits runtime, données réelles simulées.
  await sql(url("postgres", pw.admin, "postgres"), `CREATE ROLE vitrine_owner LOGIN PASSWORD '${pw.owner}'; CREATE ROLE site_vitrine LOGIN PASSWORD '${pw.app}'`);
  await sql(url("postgres", pw.admin, "postgres"), "CREATE DATABASE prodigital_vitrine OWNER vitrine_owner");
  const migrationsDir = path.join(ROOT, "migrations");
  const keep = readdirSync(migrationsDir).filter((f) => f < "004");
  for (const f of keep) {
    await sql(url("vitrine_owner", pw.owner), `CREATE SCHEMA IF NOT EXISTS site; CREATE TABLE IF NOT EXISTS site.schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT clock_timestamp()); ${readFileSync(path.join(migrationsDir, f), "utf8")}; INSERT INTO site.schema_migrations (name) VALUES ('${f}')`);
  }
  await sql(url("vitrine_owner", pw.owner), readFileSync(path.join(ROOT, "sql", "site-role-grants.sql"), "utf8"));
  await sql(url("site_vitrine", pw.app), "INSERT INTO cms.entries (organization, collection, slug, draft) VALUES ('prodigital', 'saas', 'atlas', '{\"name\":\"Atlas\"}'::jsonb)");
  writeFileSync(path.join(work, "owner-url"), `postgresql://vitrine_owner:${pw.owner}@${NAME}:5432/prodigital_vitrine\n`);
  ok("base jetable dans l'état de production (001→003, droits, données)");

  const dry = run("--dry-run");
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /En attente : 004-admin-analytics-seo\.sql/);
  assert.equal((await sql(url("vitrine_owner", pw.owner), "SELECT to_regclass('analytics.events') AS t")).rows[0].t, null);
  ok("--dry-run : liste 004 en attente, aucune modification");

  const apply = run("--confirm");
  assert.equal(apply.status, 0, apply.stderr);
  assert.match(apply.stdout, /Sauvegarde : .*avant-004/);
  assert.match(apply.stdout, /Migration appliquée : 004-admin-analytics-seo\.sql/);
  const dumps = readdirSync(path.join(work, "backups"), { recursive: true }).filter((f) => String(f).endsWith(".dump"));
  assert.equal(dumps.length, 1);
  ok("--confirm : sauvegarde vérifiée (pg_dump + pg_restore --list) AVANT la migration, puis 004 appliquée et tracée");

  const app = url("site_vitrine", pw.app);
  assert.equal((await sql(app, "SELECT draft->>'name' AS n FROM cms.entries WHERE slug = 'atlas'")).rows[0].n, "Atlas");
  await sql(app, "INSERT INTO cms.entries (organization, collection, slug, draft) VALUES ('prodigital', 'faq', 'delais', '{\"question\":\"Q\",\"answer\":\"R\"}'::jsonb)");
  await sql(app, `INSERT INTO analytics.events (id, occurred_at, session_id, visitor_day, type, path, page_type, source_type, device, browser, os) VALUES ($1, now(), $2, '0123456789abcdef0123456789abcdef', 'page_view', '/', 'home', 'direct', 'desktop', 'Chrome', 'Windows')`, [randomUUID(), randomUUID()]);
  await sql(app, "INSERT INTO seo.audits (status, scope, base_url) VALUES ('running', 'site', 'https://pro-digital.net')");
  await assert.rejects(sql(app, "DELETE FROM analytics.events"), /permission denied/);
  ok("données conservées ; le rôle runtime écrit FAQ, statistiques et audits, sans droit de suppression");

  const again = run("--confirm");
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /En attente : aucune/);
  ok("rejeu sans effet (aucune migration en attente, aucune nouvelle sauvegarde)");

  const dumpPath = path.join(work, "backups", String(dumps[0]));
  execFileSync("docker", ["exec", "-i", NAME, "createdb", "-U", "postgres", "restauration"], { stdio: "ignore" });
  execFileSync("docker", ["exec", "-i", NAME, "pg_restore", "-U", "postgres", "--no-owner", "-d", "restauration"], { input: readFileSync(dumpPath), stdio: ["pipe", "ignore", "ignore"] });
  const restored = await sql(url("postgres", pw.admin, "restauration"), "SELECT count(*)::int AS n, (SELECT count(*) FROM site.schema_migrations)::int AS m FROM cms.entries");
  assert.deepEqual(restored.rows[0], { n: 1, m: 3 });
  ok("retour arrière : la sauvegarde se restaure dans l'état d'avant 004 (3 migrations, données d'origine)");

  // Commande de restauration documentée (docs/MISE-EN-PRODUCTION.md), exécutée telle quelle sur la base d'origine.
  const ownerLocal = `postgresql://vitrine_owner:${pw.owner}@127.0.0.1:5432/prodigital_vitrine`;
  // 1) retrait des objets créés par 004 (absents de la sauvegarde), 2) restauration.
  execFileSync("docker", ["exec", "-i", NAME, "psql", ownerLocal, "-v", "ON_ERROR_STOP=1", "-c", "DROP TABLE IF EXISTS cms.actors; DROP SCHEMA IF EXISTS analytics, seo CASCADE;"], { stdio: ["ignore", "ignore", "pipe"] });
  execFileSync("docker", ["exec", "-i", NAME, "pg_restore", "--clean", "--if-exists", "--no-owner", "--exit-on-error", "-d", ownerLocal], { input: readFileSync(dumpPath), stdio: ["pipe", "ignore", "pipe"] });
  const back = await sql(url("vitrine_owner", pw.owner), "SELECT (SELECT count(*) FROM site.schema_migrations)::int AS m, (SELECT count(*) FROM cms.entries)::int AS n");
  assert.deepEqual(back.rows[0], { m: 3, n: 1 });
  await sql(app, "INSERT INTO cms.entries (organization, collection, slug, draft) VALUES ('prodigital', 'saas', 'apres-restauration', '{}'::jsonb)");
  ok("commande de restauration documentée : base revenue à l'état sauvegardé (001→003, données d'origine), rôle runtime fonctionnel");
  console.log(`\n${passed} vérifications réussies.`);
} catch (error) {
  console.error(`\n✖ ${error.stack || error.message}`);
  process.exitCode = 1;
} finally {
  try { docker("rm", "-f", NAME); } catch { /* déjà supprimé */ }
  rmSync(work, { recursive: true, force: true });
}
