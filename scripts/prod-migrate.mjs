#!/usr/bin/env node
// Migration de la base RÉELLE prodigital_vitrine (VPS), exécutée depuis ce poste par SSH.
//
//   npm run db:migrate:prod -- --dry-run     lecture seule : migrations déjà appliquées et migrations en attente
//   npm run db:migrate:prod -- --confirm     sauvegarde (pg_dump vérifié) PUIS migrations en attente PUIS droits runtime
//
// Garanties :
//   - l'identifiant propriétaire ne quitte jamais le VPS (lu dans /opt/prodigital/prod/secrets/vitrine/database-url-owner) ;
//   - aucune migration sans sauvegarde préalable réussie et non vide ;
//   - chaque migration est appliquée dans une transaction et tracée dans site.schema_migrations (comme `npm run migrate`) ;
//   - les migrations du dépôt sont additives ; rien n'est lancé automatiquement au démarrage d'un poste ou du service.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MIGRATIONS = path.join(ROOT, "backend", "contact-api", "migrations");
const GRANTS = path.join(ROOT, "backend", "contact-api", "sql", "site-role-grants.sql");
const settings = Object.fromEntries((existsSync(path.join(ROOT, ".local", "dev.env")) ? readFileSync(path.join(ROOT, ".local", "dev.env"), "utf8") : "")
  .split(/\r?\n/).map((l) => /^([A-Z0-9_]+)=(.*)$/.exec(l.trim())).filter(Boolean).map((m) => [m[1], m[2]]));
const HOST = settings.PD_VPS_HOST || "2.24.50.8";
const USER = settings.PD_VPS_USER || "root";
const KEY = settings.PD_SSH_KEY || path.join(homedir(), ".ssh", "id_ed25519_prodigital_vps");
const DB_CONTAINER = process.env.PD_DB_CONTAINER || "fdalwwxjrvzi6k2fb8vnxelf";
// Tests uniquement : exécution locale (bash) contre une base jetable, secrets et sauvegardes dans des dossiers donnés.
const LOCAL = process.env.PD_MIGRATE_LOCAL === "1";
const OWNER_FILE = process.env.PD_OWNER_URL_FILE || "/opt/prodigital/prod/secrets/vitrine/database-url-owner";
const BACKUP_ROOT = process.env.PD_BACKUP_ROOT || "/opt/prodigital/prod-prep";
const mode = process.argv.includes("--confirm") ? "apply" : process.argv.includes("--dry-run") ? "dry" : null;
if (!mode) { console.error("Préciser --dry-run (lecture seule) ou --confirm (sauvegarde puis migration)."); process.exit(2); }

// Sur le VPS : URL propriétaire lue sur place, hôte remplacé par la boucle locale du conteneur de la base.
const PRELUDE = `set -euo pipefail
OWNER="$(sed -E 's#@[^/]+/#@127.0.0.1:5432/#' '${OWNER_FILE}')"
psql_owner() { docker exec -i ${DB_CONTAINER} psql "$OWNER" -v ON_ERROR_STOP=1 -qAt "$@"; }`;
const remote = (script) => execFileSync(LOCAL ? "bash" : "ssh", LOCAL ? ["-s"] : ["-i", KEY, "-o", "BatchMode=yes", `${USER}@${HOST}`, "bash -s"], { input: `${PRELUDE}\n${script}\n`, encoding: "utf8", stdio: ["pipe", "pipe", "inherit"] });

const files = readdirSync(MIGRATIONS).filter((f) => f.endsWith(".sql")).sort();
const applied = remote(`psql_owner -c "SELECT name FROM site.schema_migrations ORDER BY name"`).trim().split("\n").filter(Boolean);
const pending = files.filter((f) => !applied.includes(f));
console.log(`Appliquées : ${applied.join(", ") || "aucune"}`);
console.log(`En attente : ${pending.join(", ") || "aucune"}`);
if (mode === "dry" || !pending.length) process.exit(0);

const stamp = new Date().toISOString().replace(/[:T]/g, "-").slice(0, 16);
const dir = `${BACKUP_ROOT}/vitrine-backups-${stamp.slice(0, 10)}`;
const dump = `${dir}/avant-${pending[0].replace(/\.sql$/, "")}-${stamp}.dump`;
console.log(`Sauvegarde : ${dump}`);
remote(`mkdir -p ${dir} && chmod 700 ${dir}
docker exec ${DB_CONTAINER} pg_dump "$OWNER" -Fc > ${dump}
test -s ${dump}
docker exec -i ${DB_CONTAINER} pg_restore --list < ${dump} > /dev/null
chmod 600 ${dump}
ls -l ${dump}`);

for (const file of pending) {
  const sql = readFileSync(path.join(MIGRATIONS, file), "utf8");
  const b64 = Buffer.from(`BEGIN;\nSELECT pg_advisory_xact_lock(hashtext('site.migrations'));\n${sql}\nINSERT INTO site.schema_migrations (name) VALUES ('${file}');\nCOMMIT;\n`).toString("base64");
  remote(`echo '${b64}' | base64 -d | psql_owner`);
  console.log(`Migration appliquée : ${file}`);
}
remote(`echo '${Buffer.from(readFileSync(GRANTS, "utf8")).toString("base64")}' | base64 -d | psql_owner`);
console.log("Droits du rôle runtime (site_vitrine) appliqués.");
console.log(`Retour arrière : pg_restore de ${dump} (base arrêtée côté application).`);
