// LOT 07 — tests unitaires sans base : contrat Atlas, matrice des réponses, jetons OIDC, fichiers.
import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID, sign } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";

// La configuration est lue à l'import : l'environnement de test est posé avant.
const dir = mkdtempSync(path.join(tmpdir(), "vitrine-lot07-"));
const tokenFile = path.join(dir, "atlas-token");
writeFileSync(tokenFile, "cle-initiale");
Object.assign(process.env, {
  ATLAS_URL: "http://127.0.0.1:1", ATLAS_PLAIN_HTTP_HOSTS: "127.0.0.1", ATLAS_SERVICE_TOKEN_FILE: tokenFile, ATLAS_TIMEOUT_MS: "800",
  ADMIN_OIDC_ISSUER: "http://127.0.0.1:1/realms/prodigital", ADMIN_OIDC_AUDIENCE: "vitrine-admin", CMS_ORGANIZATION: "prodigital",
  WORKER_JITTER: "0.2",
});

const servers = [];
async function serve(handler) {
  const server = http.createServer(handler);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  servers.push(server);
  return `http://127.0.0.1:${server.address().port}`;
}
after(() => servers.forEach((s) => s.close()));

let atlas, auth, config, media, worker;
const row = {
  id: "8d33e9b7-ed9e-49be-8eb5-cdb6ee8e1d98", created_at: new Date("2026-11-10T10:00:00Z"),
  given_name: "Camille", family_name: "Nova", email: "camille.nova@example.com", company: null,
  subject: "Création web", subject_group: "Expertise", message: "Bonjour, un site vitrine.",
  details: [{ id: "budget", label: "Budget envisagé", value: "De 1 000 à 3 000 €", required: false }],
};

// Fausse instance Atlas : comportement piloté par `mode`, corps et en-têtes reçus conservés.
let mode = "ok";
const received = [];
before(async () => {
  const atlasUrl = await serve((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      received.push({ headers: req.headers, body: JSON.parse(Buffer.concat(chunks).toString() || "null") });
      const json = (status, body, headers = {}) => { res.writeHead(status, { "content-type": "application/json", ...headers }); res.end(JSON.stringify(body)); };
      const err = (status, code, headers) => json(status, { code, correlationId: randomUUID() }, headers);
      if (mode === "ok") return json(201, { requestId: row.id, receiptId: "0b6f2c1e-7a0a-4b51-9f53-3d3c2f0e9a11", receivedAt: "2026-11-10T10:00:01.000Z" });
      if (mode === "wrong-receipt") return json(200, { requestId: randomUUID(), receiptId: randomUUID(), receivedAt: "2026-11-10T10:00:01Z" });
      if (mode === "401-then-ok") {
        if (req.headers.authorization === "Bearer cle-renouvelee") return json(200, { requestId: row.id, receiptId: "0b6f2c1e-7a0a-4b51-9f53-3d3c2f0e9a11", receivedAt: "2026-11-10T10:00:01Z" });
        return err(401, "unauthorized");
      }
      if (mode === "slow") return setTimeout(() => json(201, {}), 2000);
      const [status, ra] = mode.split(":");
      return err(Number(status), `e${status}`, ra ? { "retry-after": ra } : {});
    });
  });
  process.env.ATLAS_URL = atlasUrl;
  config = (await import("../src/config.js")).config;
  atlas = await import("../src/atlas.js");
  auth = await import("../src/auth.js");
  media = await import("../src/media.js");
  worker = await import("../src/worker.js");
});

test("le corps Atlas respecte exactement le schéma Request du contrat", () => {
  const body = atlas.atlasPayload(row);
  const contractFile = path.join(process.env.ATLAS_REPO || "C:/Atlas", "contracts/atlas-inbound-v1.openapi.json");
  // Le contrat du dépôt Atlas fait foi quand il est présent ; sinon, copie des règles ci-dessous.
  const schema = existsSync(contractFile) ? JSON.parse(readFileSync(contractFile, "utf8")).components.schemas.Request : null;
  const props = schema ? Object.keys(schema.properties) : ["requestId", "source", "submittedAt", "person", "subject", "message", "answers"];
  assert.deepEqual(Object.keys(body).sort(), [...props].sort());
  if (schema) {
    for (const key of schema.required) assert.ok(key in body, `requis : ${key}`);
    const person = schema.properties.person;
    for (const key of Object.keys(body.person)) assert.ok(key in person.properties, `person.${key} hors contrat`);
    for (const key of person.required) assert.ok(body.person[key]);
    assert.deepEqual(Object.keys(body.answers[0]).sort(), Object.keys(schema.properties.answers.items.properties).sort());
    assert.equal(body.source, schema.properties.source.enum[0]);
  }
  assert.equal(body.requestId, row.id);
  assert.equal(body.submittedAt, "2026-11-10T10:00:00.000Z");
  assert.equal(body.person.company, undefined, "entreprise absente : champ omis, pas null");
  assert.deepEqual(body.answers, [{ key: "budget", label: "Budget envisagé", value: "De 1 000 à 3 000 €" }]);
  assert.deepEqual(atlas.atlasPayload(row), body, "déterministe : un rejeu envoie le même corps");
  assert.match(atlas.atlasIdempotencyKey(row), /^site-vitrine:[0-9a-fA-F-]{36}$/);
});

test("réponse 201 : reçu validé, en-têtes du contrat envoyés", async () => {
  mode = "ok";
  received.length = 0;
  const receipt = await atlas.deliverToAtlas(row);
  assert.equal(receipt.receiptId, "0b6f2c1e-7a0a-4b51-9f53-3d3c2f0e9a11");
  assert.equal(receipt.status, 201);
  const h = received[0].headers;
  assert.equal(h.authorization, "Bearer cle-initiale");
  assert.equal(h["idempotency-key"], `site-vitrine:${row.id}`);
  assert.match(h["x-request-id"], /^[0-9a-f-]{36}$/);
  assert.equal(h["x-request-id"], receipt.correlationId);
});

test("matrice des échecs : rejeu temporisé, quarantaine, Retry-After", async () => {
  const outcome = async (m) => { mode = m; try { await atlas.deliverToAtlas(row); return "ok"; } catch (e) { return e; } };
  for (const m of ["400", "403", "409", "422"]) {
    const e = await outcome(m);
    assert.equal(e.disposition, "quarantine", m);
    assert.equal(e.code, `e${m}`);
  }
  for (const m of ["500", "502", "503:120", "429:30", "404"]) assert.equal((await outcome(m)).disposition, "retry", m);
  assert.equal((await outcome("429:30")).retryAfterSec, 30);
  assert.equal((await outcome("wrong-receipt")).code, "invalid_receipt", "reçu d'une autre demande : pas livré");
  assert.equal((await outcome("slow")).code, "timeout");
  // 401 : jeton relu une fois (rotation du fichier) puis succès ; sans nouveau jeton → quarantaine.
  assert.equal((await outcome("401-then-ok")).disposition, "quarantine");
  writeFileSync(tokenFile, "cle-renouvelee");
  assert.equal(await outcome("401-then-ok"), "ok");
});

test("TLS exigé hors réseau dédié ; configuration absente = rejeu", async () => {
  const saved = config.atlas.url;
  config.atlas.url = "http://atlas.example.com";
  const e = await atlas.deliverToAtlas(row).catch((x) => x);
  assert.equal(e.code, "config_tls");
  assert.equal(e.disposition, "retry");
  config.atlas.url = saved;
});

test("temporisation : aléa borné, jamais avant Retry-After", () => {
  const t = (r) => (worker.nextRetryAt(1, true, null, () => r) - Date.now()) / 1000;
  assert.ok(Math.abs(t(0) - 24) < 1 && Math.abs(t(1) - 36) < 1, "30 s ± 20 %");
  assert.ok((worker.nextRetryAt(1, true, 900) - Date.now()) / 1000 >= 899);
  assert.equal(worker.nextRetryAt(1, false, 900), null);
  assert.equal(atlas.parseRetryAfter("120"), 120);
  assert.equal(atlas.parseRetryAfter(new Date(Date.now() + 60000).toUTCString()) > 50, true);
  assert.equal(atlas.parseRetryAfter("99999999"), config.worker.maxRetryAfterSec);
  assert.equal(atlas.parseRetryAfter("n'importe quoi"), null);
});

// ───────────── Jetons OIDC ─────────────
const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 });
const other = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...rsa.publicKey.export({ format: "jwk" }), kid: "k1", use: "sig", alg: "RS256" };
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
function jwt(claims = {}, { key = rsa.privateKey, header = { alg: "RS256", kid: "k1", typ: "JWT" } } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const body = { iss: config.oidc.issuer, aud: "vitrine-admin", sub: "user-1", exp: now + 300, iat: now, organization: "prodigital", realm_access: { roles: ["cms.read"] }, ...claims };
  const data = `${b64(header)}.${b64(body)}`;
  const sig = header.alg === "none" ? "" : sign("sha256", Buffer.from(data), key).toString("base64url");
  return `${data}.${sig}`;
}
const reqWith = (token) => ({ headers: token ? { authorization: `Bearer ${token}` } : {} });

test("jetons : signature, émetteur, audience, expiration, algorithme et organisation contrôlés", async () => {
  const jwks = await serve((req, res) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ keys: [jwk] })); });
  config.oidc.jwksUrl = jwks;
  auth.resetAuthCache();
  const ok = await auth.authenticate(reqWith(jwt({ realm_access: { roles: ["cms.read", "cms.write", "autre"] } })));
  assert.equal(ok.actor, `${config.oidc.issuer}#user-1`);
  assert.deepEqual([...ok.permissions].sort(), ["cms.read", "cms.write"]);
  const refused = async (token) => (await auth.authenticate(reqWith(token)).catch((e) => e)).status;
  assert.equal(await refused(null), 401);
  assert.equal(await refused(jwt({}, { key: other.privateKey })), 401, "mauvaise clé");
  assert.equal(await refused(jwt({ iss: "https://autre.example" })), 401, "émetteur");
  assert.equal(await refused(jwt({ aud: "studio" })), 401, "audience");
  assert.equal(await refused(jwt({ exp: Math.floor(Date.now() / 1000) - 120 })), 401, "expiré");
  assert.equal(await refused(jwt({}, { header: { alg: "none", kid: "k1" } })), 401, "alg none");
  assert.equal(await refused(jwt({}, { header: { alg: "HS256", kid: "k1" } })), 401, "HS256 refusé");
  assert.equal(await refused(jwt({ organization: "autre-org" })), 403, "autre tenant");
  assert.equal(await refused(jwt({ organization: undefined })), 403, "tenant absent");
  const reader = await auth.authenticate(reqWith(jwt()));
  assert.equal((() => { try { auth.requirePermission(reader, "cms.publish"); } catch (e) { return e.status; } })(), 403, "un jeton valide ne donne pas le droit de publier");
});

test("fichiers : type réel vérifié, SVG et HTML refusés, stockage par empreinte", async () => {
  const png = Buffer.from("89504e470d0a1a0a0000000d49484452", "hex");
  assert.equal(media.sniffType(png), "image/png");
  assert.equal(media.sniffType(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>")), null);
  assert.equal(media.sniffType(Buffer.from("<html><script>")), null);
  config.cms.mediaDir = path.join(dir, "media");
  const a = await media.storeBytes(png);
  const b = await media.storeBytes(png);
  assert.deepEqual(a, b, "même contenu, même clé : idempotent");
  assert.match(a.storageKey, /^[0-9a-f]{2}\/[0-9a-f]{64}$/);
  assert.equal((await media.openStored(a.storageKey)).size, png.length);
  assert.equal(await media.openStored("../../etc/passwd"), null);
});

test("destinataire CRM : Atlas par défaut, Genesis refusé, file conservée sans raccordement", async () => {
  const { spawnSync } = await import("node:child_process");
  const probe = (env) => {
    const code = `const c = await import("./src/config.js"); const w = await import("./src/worker.js"); const s = await import("./src/store.js");
      console.log(JSON.stringify({ target: c.config.crmTarget, invalid: c.invalidConfig(), configured: c.atlasConfigured(), kinds: w.runnableKinds(), ops: s.operationsFor() }));`;
    const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ATLAS_|CRM_TARGET|GENESIS_)/.test(k)));
    const out = spawnSync(process.execPath, ["--input-type=module", "-e", code], { cwd: path.resolve(import.meta.dirname, ".."), env: { ...clean, ...env }, encoding: "utf8" });
    assert.equal(out.status, 0, out.stderr);
    return JSON.parse(out.stdout.trim().split("\n").pop());
  };
  const none = probe({});
  assert.equal(none.target, "atlas");
  assert.deepEqual(none.invalid, []);
  assert.equal(none.configured, false);
  assert.deepEqual(none.kinds, ["email"], "sans raccordement, la transmission Atlas n'est pas prise en charge");
  assert.deepEqual(none.ops, ["email", "atlas"], "aucune opération Genesis planifiée");
  const genesis = probe({ CRM_TARGET: "genesis", GENESIS_SERVICE_TOKEN: "x" });
  assert.equal(genesis.target, "atlas");
  assert.match(genesis.invalid.join(" "), /CRM_TARGET « genesis » refusé/);
  const ready = probe({ ATLAS_URL: "https://atlas.example", ATLAS_SERVICE_TOKEN: "k" });
  assert.equal(ready.configured, true);
  assert.deepEqual(ready.kinds, ["email", "atlas"]);
});
