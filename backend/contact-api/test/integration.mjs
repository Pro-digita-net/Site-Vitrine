// LOT 07 — intégration locale du backend Vitrine, sans simulation du code métier :
//   PostgreSQL réel (conteneur jetable) : base dédiée prodigital_vitrine + fausse base Core (source de copie)
//   rôle runtime site_vitrine avec les droits de sql/site-role-grants.sql
//   faux Atlas fidèle au contrat atlas-inbound-v1 (idempotence, empreinte, reçus, pannes pilotées)
//   SMTP local (notification + accusé de réception), jetons OIDC RS256 signés + JWKS local
//
//   node test/integration.mjs        (prérequis : Docker)
// La recette croisée avec le VRAI Atlas est dans test/atlas-cross.test.ts.

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { SMTPServer } from "smtp-server";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const CONTAINER = "site-vitrine-lot07-pg";
const PG_PORT = Number(process.env.LOT07_PG_PORT || 55434);
const pw = { admin: randomBytes(12).toString("hex"), owner: randomBytes(12).toString("hex"), app: randomBytes(12).toString("hex") };
const dbUrl = (user, password, db) => `postgresql://${user}:${password}@127.0.0.1:${PG_PORT}/${db}`;
const ADMIN = (db = "postgres") => dbUrl("postgres", pw.admin, db);
const OWNER = dbUrl("vitrine_owner", pw.owner, "prodigital_vitrine");
const APP = dbUrl("site_vitrine", pw.app, "prodigital_vitrine");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const work = mkdtempSync(path.join(tmpdir(), "vitrine-it-"));

let passed = 0;
const ok = (label) => { passed += 1; console.log(`  ✔ ${label}`); };
const step = (label) => console.log(`\n▶ ${label}`);
async function sql(url, text, params) {
  const c = new pg.Client({ connectionString: url });
  await c.connect();
  try { return await c.query(text, params); } finally { await c.end(); }
}
const servers = [];
async function listen(handler) {
  const s = http.createServer(handler);
  await new Promise((r) => s.listen(0, "127.0.0.1", r));
  servers.push(s);
  return `http://127.0.0.1:${s.address().port}`;
}
const readBody = (req) => new Promise((r) => { const c = []; req.on("data", (x) => c.push(x)); req.on("end", () => r(Buffer.concat(c))); });

// ───────────── faux Atlas (contrat atlas-inbound-v1) ─────────────
const atlas = { mode: "ok", token: "atlas-cle-requests-ingest", posts: [], records: new Map(), retryAfter: "5" };
const canonical = (v) => Array.isArray(v) ? `[${v.map(canonical).join(",")}]`
  : v && typeof v === "object" ? `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(",")}}` : JSON.stringify(v);
async function fakeAtlas(req, res) {
  const raw = await readBody(req);
  const json = (status, body, headers = {}) => { res.writeHead(status, { "content-type": "application/json", ...headers }); res.end(JSON.stringify(body)); };
  const err = (status, code, headers) => json(status, { code, correlationId: randomUUID() }, headers);
  if (req.method !== "POST" || req.url !== "/api/v1/inbound/requests") return err(404, "not_found");
  let body;
  try { body = JSON.parse(raw.toString()); } catch { return err(400, "invalid_json"); }
  atlas.posts.push({ headers: req.headers, body });
  if (atlas.mode === "down") return req.socket.destroy();
  if (atlas.mode === "503") return err(503, "unavailable", { "retry-after": atlas.retryAfter });
  if (req.headers.authorization !== `Bearer ${atlas.token}`) return err(401, "unauthorized");
  if (req.headers["idempotency-key"] !== `site-vitrine:${body.requestId}`) return err(400, "idempotency_key");
  if (!/^[0-9a-f-]{36}$/i.test(req.headers["x-request-id"] ?? "")) return err(400, "request_id");
  const allowed = ["requestId", "source", "submittedAt", "person", "subject", "message", "answers"];
  if (Object.keys(body).some((k) => !allowed.includes(k)) || allowed.some((k) => !(k in body))) return err(400, "schema");
  const hash = createHash("sha256").update(canonical(body)).digest("hex");
  const known = atlas.records.get(body.requestId);
  if (known && known.hash !== hash) return err(409, "idempotency_conflict");
  const receipt = known?.receipt ?? { requestId: body.requestId, receiptId: randomUUID(), receivedAt: new Date().toISOString() };
  if (!known) atlas.records.set(body.requestId, { hash, receipt, body });
  if (atlas.mode === "lost") return req.socket.destroy(); // enregistré côté Atlas, réponse perdue
  return json(known ? 200 : 201, receipt);
}

// ───────────── OIDC (JWKS local) ─────────────
const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 });
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
let ISSUER = "";
function token(roles, claims = {}) {
  const now = Math.floor(Date.now() / 1000);
  const data = `${b64({ alg: "RS256", kid: "it", typ: "JWT" })}.${b64({ iss: ISSUER, aud: "vitrine-admin", sub: `user-${roles.join("+") || "aucun"}`, exp: now + 600, organization: "prodigital", realm_access: { roles }, ...claims })}`;
  return `${data}.${sign("sha256", Buffer.from(data), rsa.privateKey).toString("base64url")}`;
}

// ───────────── SMTP local ─────────────
const inbox = [];
const smtp = new SMTPServer({
  disabledCommands: ["STARTTLS", "AUTH"], authOptional: true, logger: false,
  onData: (stream, session, done) => { const c = []; stream.on("data", (x) => c.push(x)); stream.on("end", () => { inbox.push({ to: session.envelope.rcptTo.map((r) => r.address), raw: Buffer.concat(c).toString() }); done(); }); },
});
smtp.on("error", () => {});

// ───────────── PostgreSQL ─────────────
const docker = (...args) => execFileSync("docker", args, { stdio: ["ignore", "pipe", "pipe"] }).toString().trim();
async function startPostgres() {
  try { docker("rm", "-f", CONTAINER); } catch {}
  docker("run", "-d", "--rm", "--name", CONTAINER, "-e", `POSTGRES_PASSWORD=${pw.admin}`, "-p", `127.0.0.1:${PG_PORT}:5432`, "--tmpfs", "/var/lib/postgresql/data", "postgres:16-alpine");
  for (let i = 0; i < 80; i++) { try { await sql(ADMIN(), "SELECT 1"); return; } catch { await sleep(500); } }
  throw new Error("PostgreSQL indisponible");
}

const CORE_ORG = "11111111-1111-4111-8111-111111111111";
const OTHER_ORG = "22222222-2222-4222-8222-222222222222";
const FILE_ID = "33333333-3333-4333-8333-333333333333";
const PNG = Buffer.concat([Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000", "hex"), randomBytes(64)]);
const ids = { media: randomUUID(), formA: randomUUID(), formB: randomUUID(), saasS: randomUUID(), saasT: randomUUID(), form: randomUUID(), other: randomUUID() };
async function prepareCore() {
  await sql(ADMIN(), "CREATE DATABASE core_src");
  await sql(ADMIN("core_src"), `
    CREATE SCHEMA core; CREATE SCHEMA cms; CREATE SCHEMA documents;
    CREATE TABLE core.organizations (id uuid PRIMARY KEY, slug text UNIQUE NOT NULL, status text NOT NULL);
    CREATE TABLE documents.files (organization_id uuid, id uuid, name text NOT NULL, media_type text NOT NULL, storage_key text NOT NULL,
      size_bytes bigint NOT NULL, sha256 text, archived_at timestamptz, created_at timestamptz NOT NULL DEFAULT now(), content_stored_at timestamptz, PRIMARY KEY (organization_id, id));
    CREATE TABLE cms.entries (organization_id uuid, id uuid, collection text NOT NULL, slug text NOT NULL, sort_order int NOT NULL DEFAULT 0,
      draft jsonb NOT NULL, published jsonb, published_at timestamptz, published_by uuid, file_id uuid, archived_at timestamptz,
      created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (organization_id, id));
    CREATE ROLE core_reader LOGIN PASSWORD '${pw.owner}';
    GRANT USAGE ON SCHEMA core, cms, documents TO core_reader;
    GRANT SELECT ON ALL TABLES IN SCHEMA core, cms, documents TO core_reader;`);
  const t = (n) => new Date(Date.UTC(2026, 10, 1, 8, n)).toISOString();
  const pubA = { name: "Formation A", category: "Web", price: "490 €", media_id: ids.media };
  await sql(ADMIN("core_src"), `
    INSERT INTO core.organizations VALUES ('${CORE_ORG}', 'prodigital', 'active'), ('${OTHER_ORG}', 'autre', 'active');
    INSERT INTO documents.files (organization_id, id, name, media_type, storage_key, size_bytes, sha256, content_stored_at)
      VALUES ('${CORE_ORG}', '${FILE_ID}', 'visuel.png', 'image/png', '${CORE_ORG}/${FILE_ID}', ${PNG.length}, '${createHash("sha256").update(PNG).digest("hex")}', now());`);
  const insert = (id, org, collection, slug, order, draft, published, n, extra = {}) => sql(ADMIN("core_src"),
    `INSERT INTO cms.entries (organization_id, id, collection, slug, sort_order, draft, published, published_at, file_id, archived_at, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
    [org, id, collection, slug, order, draft, published, published ? t(n + 30) : null, extra.file ?? null, extra.archived ?? null, t(n)]);
  await insert(ids.formA, CORE_ORG, "formations", "formation-a", 0, { ...pubA, name: "Formation A (brouillon)" }, pubA, 1);
  await insert(ids.formB, CORE_ORG, "formations", "formation-b", 1, { name: "Formation B" }, null, 2);
  await insert(ids.saasS, CORE_ORG, "saas", "ancien-logiciel", 0, { name: "Ancien" }, { name: "Ancien" }, 3, { archived: t(40) });
  await insert(ids.saasT, CORE_ORG, "saas", "logiciel-t", 1, { name: "Logiciel T" }, { name: "Logiciel T" }, 4);
  await insert(ids.media, CORE_ORG, "media", "visuel", 0, { alt: "Visuel de la formation", name: "visuel.png" }, { alt: "Visuel de la formation", name: "visuel.png" }, 5, { file: FILE_ID });
  await insert(ids.form, CORE_ORG, "forms", "creation-web", 0, { title: "Projet web", fields: [] }, { title: "Projet web", fields: [] }, 6);
  await insert(ids.other, OTHER_ORG, "formations", "pas-a-nous", 0, { name: "Autre tenant" }, { name: "Autre tenant" }, 7);
}

async function main() {
  step("Préparation : PostgreSQL, base dédiée, rôles, migrations, droits");
  await startPostgres();
  await sql(ADMIN(), `CREATE ROLE vitrine_owner LOGIN PASSWORD '${pw.owner}'; CREATE ROLE site_vitrine LOGIN PASSWORD '${pw.app}'`);
  await sql(ADMIN(), "CREATE DATABASE prodigital_vitrine OWNER vitrine_owner");
  await sql(ADMIN("prodigital_vitrine"), "REVOKE ALL ON DATABASE prodigital_vitrine FROM PUBLIC; GRANT CONNECT ON DATABASE prodigital_vitrine TO site_vitrine; REVOKE CREATE ON SCHEMA public FROM PUBLIC");
  const migrate = spawnSync(process.execPath, ["src/cli.js", "migrate"], { cwd: ROOT, env: { ...process.env, DATABASE_URL: OWNER }, encoding: "utf8" });
  assert.equal(migrate.status, 0, migrate.stderr);
  assert.match(migrate.stdout, /001-site-contact\.sql[\s\S]*002-atlas-delivery\.sql[\s\S]*003-cms\.sql/);
  const again = spawnSync(process.execPath, ["src/cli.js", "migrate"], { cwd: ROOT, env: { ...process.env, DATABASE_URL: OWNER }, encoding: "utf8" });
  assert.doesNotMatch(again.stdout, /Migration appliquée/);
  await sql(OWNER, readFileSync(path.join(ROOT, "sql/site-role-grants.sql"), "utf8"));
  ok("migrations 001→003 appliquées par le propriétaire, rejouables sans effet ; droits runtime accordés");
  await prepareCore();
  const coreFiles = path.join(work, "core-files");
  mkdirSync(path.join(coreFiles, CORE_ORG), { recursive: true });

  const atlasUrl = await listen(fakeAtlas);
  const jwksUrl = await listen((req, res) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ keys: [{ ...rsa.publicKey.export({ format: "jwk" }), kid: "it", use: "sig", alg: "RS256" }] })); });
  ISSUER = `${jwksUrl}/realms/prodigital`;
  await new Promise((r) => smtp.listen(0, "127.0.0.1", r));
  const tokenFile = path.join(work, "atlas-token");
  writeFileSync(tokenFile, atlas.token);
  Object.assign(process.env, {
    DATABASE_URL: APP, CRM_TARGET: "atlas", ATLAS_URL: atlasUrl, ATLAS_PLAIN_HTTP_HOSTS: "127.0.0.1", ATLAS_SERVICE_TOKEN_FILE: tokenFile,
    ATLAS_TIMEOUT_MS: "3000", SMTP_HOST: "127.0.0.1", SMTP_PORT: String(smtp.server.address().port), SMTP_SECURITY: "off",
    SMTP_FROM: "contact@pro-digital.net", CONTACT_NOTIFY_TO: "equipe@pro-digital.test", WORKER_POLL_MS: "3600000",
    WORKER_BACKOFF_SECONDS: "1,1,1,1,1", WORKER_JITTER: "0", ALLOWED_ORIGINS: "https://pro-digital.net",
    ADMIN_OIDC_ISSUER: ISSUER, ADMIN_OIDC_AUDIENCE: "vitrine-admin", ADMIN_OIDC_JWKS_URL: jwksUrl, CMS_ORGANIZATION: "prodigital",
    MEDIA_DIR: path.join(work, "media"), CORE_DATABASE_URL: dbUrl("core_reader", pw.owner, "core_src"), CORE_FILES_DIR: coreFiles,
  });
  const { createApp } = await import("../src/app.js");
  const { drain } = await import("../src/worker.js");
  const store = await import("../src/store.js");
  const { runImport } = await import("../src/cms-import.js");
  const { closePool, schemaReady } = await import("../src/db.js");
  assert.equal(await schemaReady(), true, "schéma migré reconnu par le contrôle de démarrage");
  const API = await new Promise((r) => { const s = createApp({}); servers.push(s); s.listen(0, "127.0.0.1", () => r(`http://127.0.0.1:${s.address().port}`)); });
  const quiet = { info() {}, warn() {}, error() {} };

  const submit = (body, key = randomUUID()) => fetch(`${API}/api/contact-requests`, {
    method: "POST", headers: { "content-type": "application/json", origin: "https://pro-digital.net", "idempotency-key": key, "x-forwarded-for": `10.0.0.${Math.floor(Math.random() * 250)}` },
    body: JSON.stringify(body),
  });
  const contact = (over = {}) => ({
    given_name: "Inès", family_name: "Morel", email: "ines.morel@client.example", company: "Atelier Morel", subject: "Création web",
    message: "Bonjour, nous souhaitons refondre notre site vitrine.", answers: { projectType: "Créer un site vitrine", goal: "Présenter l’atelier", budget: "De 1 000 à 3 000 €", deadline: "Dès que possible" }, ...over,
  });
  const op = async (id, kind = "atlas") => (await store.operationStatus(id)).find((o) => o.kind === kind);
  const wait = async () => sleep(1100);

  step("Atlas non raccordé : demandes conservées en file, aucune transmission CRM");
  const { runnableKinds } = await import("../src/worker.js");
  writeFileSync(tokenFile, "");
  assert.deepEqual(runnableKinds(), ["email"]);
  const q1 = await submit(contact({ message: "Demande reçue avant le raccordement d’Atlas." }));
  assert.equal(q1.status, 201);
  const queued = (await q1.json()).id;
  await drain(quiet);
  assert.equal((await op(queued)).status, "pending");
  assert.equal((await op(queued)).attempts, 0, "aucune tentative consommée");
  assert.equal(atlas.posts.length, 0, "aucun appel CRM");
  assert.equal((await op(queued, "email")).status, "succeeded");
  ok("sans clé Atlas : 201, notification envoyée, transmission Atlas en file (0 tentative, 0 appel)");
  writeFileSync(tokenFile, atlas.token);
  assert.deepEqual(runnableKinds(), ["email", "atlas"]);
  await drain(quiet);
  assert.equal((await op(queued)).status, "succeeded");
  assert.equal(atlas.records.size, 1);
  ok("clé Atlas déposée (fichier relu, sans redémarrage) : la file est livrée, reçu durable enregistré");
  const legacy = await sql(OWNER, "INSERT INTO site.contact_operations (submission_id, kind) VALUES ($1, 'crm') RETURNING kind", [queued]).catch((e) => e);
  if (!(legacy instanceof Error)) {
    await drain(quiet);
    assert.equal((await op(queued, "crm")).status, "pending");
    assert.equal((await op(queued, "crm")).attempts, 0);
    await sql(OWNER, "DELETE FROM site.contact_operations WHERE submission_id = $1 AND kind = 'crm'", [queued]);
  }
  ok("ancienne opération Genesis (crm) jamais prise en charge par le worker");
  atlas.records.clear(); atlas.posts.length = 0; inbox.length = 0;

  step("Demandes : enregistrement durable, Atlas en panne, notifications conservées");
  atlas.mode = "down";
  const r1 = await submit(contact());
  assert.equal(r1.status, 201);
  const { id } = await r1.json();
  assert.deepEqual((await store.operationStatus(id)).map((o) => o.kind), ["atlas", "email"]);
  ok("201 au navigateur dès l'enregistrement en base ; opérations email + atlas planifiées (pas de crm Genesis)");
  await drain(quiet);
  assert.equal((await op(id)).status, "pending");
  assert.equal((await op(id)).attempts, 1);
  assert.equal((await op(id, "email")).status, "succeeded");
  assert.equal(inbox.length, 2);
  assert.deepEqual(inbox.map((m) => m.to[0]).sort(), ["equipe@pro-digital.test", "ines.morel@client.example"].sort());
  ok("Atlas injoignable : demande conservée, nouvelle tentative planifiée ; notification interne + accusé client envoyés");

  step("Rejeu après réponse perdue (panne après commit côté Atlas)");
  atlas.mode = "lost";
  await wait();
  await drain(quiet);
  assert.equal((await op(id)).status, "pending");
  assert.equal(atlas.records.size, 1, "Atlas a enregistré la demande");
  atlas.mode = "ok";
  await wait();
  await drain(quiet);
  const delivered = await op(id);
  assert.equal(delivered.status, "succeeded");
  assert.equal(delivered.external_id, atlas.records.get(id).receipt.receiptId);
  const receipt = (await sql(OWNER, "SELECT * FROM site.delivery_receipts WHERE submission_id = $1", [id])).rows[0];
  assert.equal(receipt.http_status, 200, "rejeu : reçu original renvoyé avec 200");
  assert.equal(receipt.receipt_id, atlas.records.get(id).receipt.receiptId);
  const bodies = atlas.posts.filter((p) => p.body.requestId === id).map((p) => canonical(p.body));
  assert.equal(new Set(bodies).size, 1, "corps identique à chaque tentative");
  assert.equal(atlas.records.size, 1);
  ok(`livrée une seule fois (${bodies.length} envois, 1 dossier) ; reçu original durable enregistré`);

  step("Doublon navigateur, deux demandes d'une même personne, envois simultanés");
  const key = randomUUID();
  const d1 = await submit(contact({ message: "Deuxième demande : une boutique en ligne." }), key);
  const d2 = await submit(contact({ message: "Deuxième demande : une boutique en ligne." }), key);
  assert.equal(d1.status, 201);
  assert.equal(d2.status, 200);
  const second = (await d1.json()).id;
  const third = (await (await submit(contact({ message: "Troisième demande : maintenance du site existant." }))).json()).id;
  const before = atlas.posts.length;
  await Promise.all([drain(quiet), drain(quiet), drain(quiet)]);
  assert.equal(atlas.posts.length - before, 2, "un seul envoi par demande malgré trois workers");
  assert.equal((await op(second)).status, "succeeded");
  assert.equal((await op(third)).status, "succeeded");
  assert.equal(atlas.records.size, 3);
  ok("même clé navigateur → 200 sans doublon ; deux demandes de la même personne livrées séparément ; workers concurrents sans double envoi");

  step("Retry-After, conflit (409) isolé, jeton refusé");
  atlas.mode = "503";
  const r503 = (await (await submit(contact({ email: "paul@client.example", message: "Demande pendant une maintenance d’Atlas." }))).json()).id;
  await drain(quiet);
  const pending = await op(r503);
  assert.equal(pending.status, "pending");
  assert.ok(new Date(pending.next_attempt_at) - Date.now() > 3500, "Retry-After: 5 respecté (backoff 1 s)");
  assert.equal(pending.last_error_code, "unavailable");
  ok("503 + Retry-After : tentative suivante pas avant le délai demandé");
  atlas.mode = "ok";
  const conflictId = (await (await submit(contact({ email: "lea@client.example", message: "Demande dont la clé est déjà connue d’Atlas." }))).json()).id;
  atlas.records.set(conflictId, { hash: "autre-contenu", receipt: { requestId: conflictId, receiptId: randomUUID(), receivedAt: new Date().toISOString() } });
  await drain(quiet);
  assert.equal((await op(conflictId)).status, "quarantined");
  assert.equal((await op(conflictId)).last_error_code, "idempotency_conflict");
  const postsFor = (rid) => atlas.posts.filter((p) => p.body.requestId === rid).length;
  const n = postsFor(conflictId);
  await store.requeue();
  await drain(quiet);
  assert.equal(postsFor(conflictId), n, "relance globale : la quarantaine n'est pas rejouée");
  assert.equal((await op(conflictId)).status, "quarantined");
  const events = (await store.events(conflictId)).map((e) => e.event);
  assert.ok(events.includes("quarantined"));
  ok("409 : demande isolée pour correction, jamais rejouée automatiquement ni par la relance globale");
  atlas.token = "nouvelle-cle";
  const authId = (await (await submit(contact({ email: "noe@client.example", message: "Demande envoyée avec une clé révoquée." }))).json()).id;
  await drain(quiet);
  assert.equal((await op(authId)).status, "quarantined");
  assert.equal((await op(authId)).last_error_code, "unauthorized");
  writeFileSync(tokenFile, "nouvelle-cle");
  await store.requeue(authId);
  await drain(quiet);
  assert.equal((await op(authId)).status, "succeeded");
  ok("401 : jeton relu une fois puis alerte et isolement ; après rotation du secret, relance ciblée livrée");

  step("Lecture seule des demandes et des reçus");
  await assert.rejects(sql(OWNER, "UPDATE site.delivery_receipts SET http_status = 201"), /lecture seule/);
  await assert.rejects(sql(APP, "DELETE FROM site.contact_submissions"), /permission denied/);
  await assert.rejects(sql(APP, "DELETE FROM site.delivery_receipts"), /permission denied/);
  ok("reçus immuables (même pour le propriétaire) ; le rôle runtime ne peut rien supprimer");

  step("Copie du CMS depuis Core : lots, marqueur de reprise, empreintes, rapprochement");
  const log = () => {};
  await assert.rejects(runImport({ batch: 2, log }), /absent du volume Core/);
  const interrupted = (await sql(OWNER, "SELECT * FROM cms.import_runs ORDER BY started_at DESC LIMIT 1")).rows[0];
  assert.equal(interrupted.finished_at, null);
  assert.equal(interrupted.copied, 4, "deux lots validés avant la panne");
  writeFileSync(path.join(coreFiles, CORE_ORG, FILE_ID), PNG);
  const manifestFile = path.join(work, "manifest.json");
  const report = await runImport({ batch: 2, resume: true, manifest: manifestFile, log });
  assert.equal(report.run, interrupted.id);
  assert.equal(report.copied, 2, "reprise après le marqueur : seules les entrées restantes");
  assert.deepEqual(report.differences, []);
  assert.deepEqual(report.orphans, []);
  const manifest = JSON.parse(readFileSync(manifestFile, "utf8"));
  assert.equal(manifest.files[0].sha256, createHash("sha256").update(PNG).digest("hex"));
  assert.equal(manifest.files[0].verified, true);
  const copiedIds = (await sql(OWNER, "SELECT id::text FROM cms.entries ORDER BY id")).rows.map((r) => r.id);
  assert.deepEqual(copiedIds.sort(), [ids.formA, ids.formB, ids.saasS, ids.saasT, ids.media, ids.form].sort(), "UUID d'origine conservés, autre tenant exclu");
  ok("panne au 3e lot puis reprise au marqueur ; 6 entrées, UUID d'origine, autre organisation exclue ; totaux identiques, 0 orphelin ; manifeste SHA-256 vérifié");
  const rerun = await runImport({ batch: 50, log });
  assert.equal(rerun.skipped, 6);
  await sql(ADMIN("core_src"), "UPDATE cms.entries SET published = published || '{\"price\": \"590 €\"}', published_at = now() WHERE id = $1", [ids.formA]);
  const delta = await runImport({ batch: 50, log });
  assert.equal(delta.updated, 1);
  assert.equal(delta.skipped, 5);
  ok("nouvelle copie : tout ignoré ; copie du delta : seule l'entrée modifiée dans Core est mise à jour (nouvelle révision)");

  step("Lecture publique : publié uniquement, contrat Core inchangé");
  const pub = async (collection, org = "prodigital") => (await (await fetch(`${API}/api/v1/public/cms/${org}/${collection}`)).json()).data;
  const formations = await pub("formations");
  assert.deepEqual(formations.map((f) => f.slug), ["formation-a"], "brouillon seul absent");
  assert.equal(formations[0].content.name, "Formation A", "version publiée, pas le brouillon");
  assert.equal(formations[0].content.price, "590 €");
  assert.deepEqual(Object.keys(formations[0]).sort(), ["content", "id", "published_at", "slug", "sort_order"]);
  assert.deepEqual((await pub("saas")).map((s) => s.slug), ["logiciel-t"], "archivé absent");
  assert.deepEqual(await pub("formations", "autre"), []);
  const mediaRes = await fetch(`${API}/api/v1/public/cms/prodigital/media/${ids.media}`);
  assert.equal(mediaRes.status, 200);
  assert.equal(mediaRes.headers.get("content-type"), "image/png");
  assert.deepEqual(Buffer.from(await mediaRes.arrayBuffer()), PNG);
  const etag = mediaRes.headers.get("etag");
  assert.equal((await fetch(`${API}/api/v1/public/cms/prodigital/media/${ids.media}`, { headers: { "if-none-match": etag } })).status, 304);
  assert.equal((await fetch(`${API}/api/v1/public/cms/prodigital/media/${ids.formA}`)).status, 404);
  const { loadCatalog } = await import("../../../shared/cmsCatalog.js");
  const catalog = await loadCatalog({ base: API, org: "prodigital", staticCatalog: { products: [], formations: [], services: [{ id: "s", name: "S" }] } });
  assert.equal(catalog.source, "cms");
  assert.equal(catalog.formations[0].name, "Formation A");
  assert.ok(String(catalog.formations[0].image).includes(`/media/${ids.media}`));
  ok("formations/saas : publié non archivé seulement ; média publié servi (ETag = SHA-256, 304) ; le site lit ce backend sans modification (cmsCatalog)");

  step("Administration : IAM, tenant, permissions, If-Match, publication, restauration");
  const admin = (method, p, { roles = ["cms.read"], body, headers = {}, claims } = {}) => fetch(`${API}/api/v1/admin/cms${p}`, {
    method, body: body === undefined ? undefined : Buffer.isBuffer(body) ? body : JSON.stringify(body),
    headers: { ...(roles ? { authorization: `Bearer ${token(roles, claims)}` } : {}), ...(body && !Buffer.isBuffer(body) ? { "content-type": "application/json" } : {}), ...headers },
  });
  const W = ["cms.read", "cms.write"];
  const P = ["cms.read", "cms.write", "cms.publish"];
  assert.equal((await admin("GET", "/entries", { roles: null })).status, 401);
  assert.equal((await admin("GET", "/entries", { claims: { organization: "autre" } })).status, 403);
  const list = await admin("GET", "/entries?collection=formations");
  assert.equal(list.status, 200);
  assert.equal(list.headers.get("x-robots-tag"), "noindex, nofollow, noarchive");
  assert.equal((await list.json()).data.length, 2, "l'admin voit aussi les brouillons");
  assert.equal((await admin("POST", "/entries", { body: { collection: "formations", slug: "x", draft: {} } })).status, 403);
  ok("sans jeton 401 ; autre organisation 403 ; lecteur sans droit d'écriture 403 ; admin exclue de l'index");
  const created = await admin("POST", "/entries", { roles: W, body: { collection: "formations", slug: "formation-c", sort_order: 5, draft: { name: "C v1" } } });
  assert.equal(created.status, 201);
  const c = (await created.json()).data;
  assert.equal(created.headers.get("etag"), '"1"');
  assert.equal((await admin("PATCH", `/entries/${c.id}`, { roles: W, body: { draft: { name: "C v1 bis" } } })).status, 428);
  const p1 = await admin("PATCH", `/entries/${c.id}`, { roles: W, body: { draft: { name: "C v1" } }, headers: { "if-match": '"1"' } });
  assert.equal(p1.headers.get("etag"), '"2"');
  assert.equal((await admin("PATCH", `/entries/${c.id}`, { roles: W, body: { draft: { name: "écrase" } }, headers: { "if-match": '"1"' } })).status, 412);
  assert.equal((await admin("POST", `/entries/${c.id}/publish`, { roles: W, headers: { "if-match": '"2"' } })).status, 403);
  ok("création ; If-Match obligatoire (428) ; révision dépassée refusée (412) ; publier exige cms.publish");
  const pubC = await admin("POST", `/entries/${c.id}/publish`, { roles: P, headers: { "if-match": '"2"' } });
  assert.equal(pubC.status, 200);
  let v = pubC.headers.get("etag");
  const name = async () => (await pub("formations")).find((f) => f.slug === "formation-c")?.content.name;
  assert.equal(await name(), "C v1");
  v = (await admin("PATCH", `/entries/${c.id}`, { roles: W, body: { draft: { name: "C v2" } }, headers: { "if-match": v } })).headers.get("etag");
  assert.equal(await name(), "C v1", "un brouillon modifié ne change pas le site");
  const preview = await (await admin("GET", `/entries/${c.id}/preview`)).json();
  assert.equal(preview.data[0].content.name, "C v2");
  v = (await admin("POST", `/entries/${c.id}/publish`, { roles: P, headers: { "if-match": v } })).headers.get("etag");
  assert.equal(await name(), "C v2");
  const revs = (await (await admin("GET", `/entries/${c.id}/revisions`)).json()).data;
  assert.deepEqual(revs.map((r) => r.number), [2, 1]);
  const restored = await admin("POST", `/entries/${c.id}/revisions/${revs[1].id}/restore`, { roles: P, headers: { "if-match": v } });
  assert.equal(restored.status, 200);
  assert.equal(await name(), "C v1");
  const revs2 = (await (await admin("GET", `/entries/${c.id}/revisions`)).json()).data;
  assert.deepEqual(revs2.map((r) => [r.number, r.kind]), [[3, "restore"], [2, "publish"], [1, "publish"]]);
  assert.equal(revs2[0].restored_from, revs[1].id);
  assert.equal(revs2[0].content_sha256, revs[1].content_sha256);
  ok("publication = révision immuable ; aperçu du brouillon ; restauration = nouvelle révision 3 identique à la 1, historique intact");
  const auditRows = (await (await admin("GET", `/audit?entry_id=${c.id}`)).json()).data;
  assert.deepEqual(auditRows.map((a) => a.action).reverse(), ["entry.create", "entry.update", "entry.publish", "entry.update", "entry.publish", "entry.restore"]);
  assert.ok(auditRows.every((a) => a.actor.startsWith(`${ISSUER}#user-`) && a.correlation_id));
  await assert.rejects(sql(OWNER, "UPDATE cms.revisions SET kind = 'import'"), /ajout seul/);
  await assert.rejects(sql(OWNER, "DELETE FROM cms.audit"), /ajout seul/);
  await assert.rejects(sql(APP, "DELETE FROM cms.entries"), /permission denied/);
  ok("audit complet (identité technique, corrélation) ; révisions et audit en ajout seul ; aucune suppression possible");

  step("Médias : contrôle du type, références vérifiées avant retrait");
  const up = (bytes, type, nameH = "photo.png") => admin("POST", "/files", { roles: W, body: bytes, headers: { "content-type": type, "x-file-name": encodeURIComponent(nameH) } });
  const upRes = await up(PNG, "image/png");
  assert.equal(upRes.status, 201);
  assert.equal((await upRes.json()).data.sha256, createHash("sha256").update(PNG).digest("hex"));
  assert.equal((await up(PNG, "image/jpeg")).status, 415);
  assert.equal((await up(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>"), "image/svg+xml", "x.svg")).status, 415);
  const mediaEntry = await (await admin("GET", `/entries/${ids.media}`)).json();
  const mv = `"${mediaEntry.data.version}"`;
  const archive = await admin("POST", `/entries/${ids.media}/archive`, { roles: P, headers: { "if-match": mv } });
  assert.equal(archive.status, 409);
  assert.match((await archive.json()).message, /formations\/formation-a/);
  assert.equal((await admin("POST", `/entries/${ids.media}/unpublish`, { roles: P, headers: { "if-match": mv } })).status, 409);
  assert.equal((await fetch(`${API}/api/v1/public/cms/prodigital/media/${ids.media}`)).status, 200);
  ok("type réel contrôlé (PNG annoncé JPEG et SVG refusés) ; média utilisé par une formation publiée : retrait refusé");

  step("Studio : CORS de l'administration, fichiers, consultation des demandes");
  const studio = "https://studio.pro-digital.net";
  const pre = await fetch(`${API}/api/v1/admin/cms/entries`, { method: "OPTIONS", headers: { origin: studio, "access-control-request-method": "PATCH", "access-control-request-headers": "authorization, if-match" } });
  assert.equal(pre.status, 204);
  assert.equal(pre.headers.get("access-control-allow-origin"), studio);
  assert.match(pre.headers.get("access-control-allow-headers"), /If-Match/);
  assert.equal(pre.headers.get("access-control-allow-credentials"), null);
  assert.equal((await fetch(`${API}/api/v1/admin/cms/entries`, { method: "OPTIONS", headers: { origin: "https://evil.example" } })).status, 403);
  const fromStudio = await admin("GET", "/entries", { headers: { origin: studio } });
  assert.equal(fromStudio.headers.get("access-control-allow-origin"), studio);
  assert.match(fromStudio.headers.get("access-control-expose-headers"), /ETag/);
  assert.equal((await admin("GET", "/entries", { headers: { origin: "https://evil.example" } })).headers.get("access-control-allow-origin"), null);
  ok("préflight Studio 204 (sans identifiants), origine inconnue 403 ; ETag exposé à Studio seulement");
  const fileList = (await (await admin("GET", "/files")).json()).data;
  assert.ok(fileList.some((f) => f.sha256 === createHash("sha256").update(PNG).digest("hex") && f.media_type === "image/png"));
  assert.ok(fileList.every((f) => !("storage_key" in f)), "clé de stockage jamais exposée");
  ok(`liste des fichiers (${fileList.length}) : type, taille, empreinte ; aucune clé de stockage`);
  const reqs = (method, p, roles = ["requests.read"]) => fetch(`${API}/api/v1/admin/requests${p}`, { method, headers: roles ? { authorization: `Bearer ${token(roles)}` } : {} });
  assert.equal((await reqs("GET", "", null)).status, 401);
  assert.equal((await reqs("GET", "", ["cms.read"])).status, 403);
  const page = await (await reqs("GET", "?limit=2")).json();
  assert.equal(page.data.length, 2);
  assert.equal(page.page.has_more, true);
  assert.equal(page.atlas.configured, true);
  assert.ok(page.data.every((r) => r.operations.atlas && !("idempotency_key" in r) && !("request_hash" in r)));
  const one = await (await reqs("GET", `/${id}`)).json();
  assert.equal(one.data.id, id);
  assert.ok(one.data.operations.some((o) => o.kind === "atlas" && o.status === "succeeded"));
  assert.ok(one.data.receipts.some((r) => r.target === "atlas"));
  assert.ok(one.data.events.length >= 3);
  assert.equal((await reqs("GET", `/${randomUUID()}`)).status, 404);
  assert.equal((await reqs("POST", `/${id}/retry`)).status, 403, "relance : requests.retry requise");
  const retried = await (await reqs("POST", `/${id}/retry`, ["requests.read", "requests.retry"])).json();
  assert.deepEqual(retried.data.requeued, [], "rien à relancer : tout est livré");
  assert.equal((await reqs("DELETE", `/${id}`, ["requests.read", "requests.retry"])).status, 405);
  ok("demandes : lecture paginée et détail (opérations, reçus, historique) sous requests.read ; relance sous requests.retry ; aucune suppression");

  step("Santé");
  assert.equal((await fetch(`${API}/api/health`)).status, 200);
  ok("/api/health 200");

  await closePool();
  console.log(`\n${passed} vérifications réussies.`);
}

try {
  await main();
} catch (error) {
  console.error("\n✖ ÉCHEC :", error);
  process.exitCode = 1;
} finally {
  servers.forEach((s) => s.close());
  smtp.close();
  try { docker("rm", "-f", CONTAINER); } catch {}
  rmSync(work, { recursive: true, force: true });
  setTimeout(() => process.exit(process.exitCode ?? 0), 200).unref();
}
