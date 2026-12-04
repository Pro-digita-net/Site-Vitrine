// LOT 07 — recette croisée du contrat Vitrine → Atlas avec le VRAI récepteur Atlas
// (POST /api/v1/inbound/requests, migration 0045, base de test Atlas), et le vrai client/file du backend Vitrine.
//
//   npm run test:atlas      (prérequis : Docker, dépôt Atlas installé ; ATLAS_REPO, défaut C:/Atlas)
//
// Scénarios de la recette du LOT 02 : demande initiale, rejeu après réponse perdue, deux envois simultanés,
// conflit de contenu, deux demandes d'une même personne, compte sans portée, tentative de changer le tenant,
// panne avant commit. Comparaison des reçus et des nombres de dossiers, d'historique et de notifications.
import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';

const ATLAS = (process.env.ATLAS_REPO || 'C:/Atlas').replace(/\\/g, '/');
const VITRINE = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const vitrine = (rel: string) => import(pathToFileURL(path.join(VITRINE, rel)).href);

let atlasApi: any, server: http.Server, atlasUrl = '', camille: any, key = '', superAtlas: pg.Client;
let V: { store: any; worker: any; atlas: any; submission: any; db: any; config: any };
const tokenFile = path.join(mkdtempSync(path.join(tmpdir(), 'vitrine-cross-')), 'atlas-token');

beforeAll(async () => {
  const helpers = await import(pathToFileURL(`${ATLAS}/tests/helpers.ts`).href);
  atlasApi = await helpers.startApi();
  server = http.createServer(atlasApi.app);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  atlasUrl = `http://127.0.0.1:${(server.address() as any).port}`;
  const demo = await helpers.newDemo();
  camille = await helpers.login(atlasApi.app, demo.emails.camille);
  key = (await camille.post('/api/api-keys').send({ name: 'Vitrine ProDigital', scope: 'requests.ingest' })).body.key;
  expect(key).toBeTruthy();
  writeFileSync(tokenFile, key);

  // Base Vitrine jetable sur la même instance PostgreSQL que la base de test Atlas (bases logiques séparées).
  const superuser = inject('db').superuser as string;
  const admin = new pg.Client({ connectionString: superuser.replace(/\/[^/]*$/, '/postgres') });
  await admin.connect();
  await admin.query('DROP DATABASE IF EXISTS vitrine_cross WITH (FORCE)');
  await admin.query('CREATE DATABASE vitrine_cross');
  await admin.end();
  superAtlas = new pg.Client({ connectionString: superuser });
  await superAtlas.connect();
  Object.assign(process.env, {
    DATABASE_URL: superuser.replace(/\/[^/]*$/, '/vitrine_cross'), CRM_TARGET: 'atlas', ATLAS_URL: atlasUrl,
    ATLAS_PLAIN_HTTP_HOSTS: '127.0.0.1', ATLAS_SERVICE_TOKEN_FILE: tokenFile, WORKER_BACKOFF_SECONDS: '1,1,1', WORKER_JITTER: '0',
  });
  V = {
    config: (await vitrine('src/config.js')).config, db: await vitrine('src/db.js'), store: await vitrine('src/store.js'),
    worker: await vitrine('src/worker.js'), atlas: await vitrine('src/atlas.js'), submission: await vitrine('src/submission.js'),
  };
  await V.db.migrate(() => {});
});
afterAll(async () => {
  await V?.db.closePool();
  await superAtlas?.end();
  server?.close();
  await atlasApi?.close();
});

const quiet = { info() {}, warn() {}, error() {} };
const input = (email: string, message: string) => ({
  given_name: 'Inès', family_name: 'Morel', email, company: 'Atelier Morel', subject: 'Création web', message,
  answers: { projectType: 'Créer un site vitrine', goal: 'Présenter l’atelier', budget: 'De 1 000 à 3 000 €', deadline: 'Dès que possible' },
});
async function record(email: string, message: string) {
  const { row } = await V.store.createSubmission(V.submission.parseSubmission(input(email, message)), randomUUID());
  return row;
}
const atlasCount = async (sql: string, params: unknown[]) => Number((await superAtlas.query(sql, params)).rows[0].n);
const inbound = (requestId: string) => atlasCount('SELECT count(*) n FROM inbound_requests WHERE request_id = $1', [requestId]);
const op = async (id: string) => (await V.store.operationStatus(id)).find((o: any) => o.kind === 'atlas');

describe('recette croisée Vitrine → Atlas (contrat atlas-inbound-v1)', () => {
  it('panne avant commit, puis demande initiale livrée une seule fois avec reçu durable', async () => {
    const row = await record('ines.morel@client.example', 'Bonjour, nous souhaitons refondre notre site vitrine.');
    V.config.atlas.url = 'http://127.0.0.1:1'; // Atlas injoignable : rien n'est créé côté Atlas
    await V.worker.drain(quiet);
    expect((await op(row.id)).status).toBe('pending');
    expect(await inbound(row.id)).toBe(0);
    V.config.atlas.url = atlasUrl;
    await new Promise((r) => setTimeout(r, 1100));
    await V.worker.drain(quiet);
    const done = await op(row.id);
    expect(done.status).toBe('succeeded');
    expect(await inbound(row.id)).toBe(1);
    const atlasReceipt = (await superAtlas.query('SELECT id::text FROM inbound_requests WHERE request_id = $1', [row.id])).rows[0].id;
    const ours = (await V.db.getPool().query('SELECT receipt_id::text, http_status FROM site.delivery_receipts WHERE submission_id = $1', [row.id])).rows[0];
    expect(ours).toEqual({ receipt_id: done.external_id, http_status: 201 });
    expect(typeof atlasReceipt).toBe('string');
    const leads = (await camille.get('/api/leads?q=ines.morel')).body.items;
    expect(leads).toHaveLength(1);
    expect(leads[0].source).toBe('Site vitrine');
    const detail = (await camille.get(`/api/leads/${leads[0].id}`)).body;
    expect(detail.inboundRequests).toHaveLength(1);
    expect(detail.history.filter((h: any) => h.body.startsWith('Demande du site vitrine'))).toHaveLength(1);
  });

  it('rejeu après réponse perdue : 200 et reçu original, aucun nouveau dossier', async () => {
    const row = await record('paul@client.example', 'Demande dont la réponse d’Atlas sera perdue.');
    const first = await V.atlas.deliverToAtlas(row); // Atlas a validé ; on « perd » la réponse côté Vitrine
    expect(first.status).toBe(201);
    await V.worker.drain(quiet); // la file, qui n'a rien reçu, rejoue
    const done = await op(row.id);
    expect(done.status).toBe('succeeded');
    expect(done.external_id).toBe(first.receiptId);
    const ours = (await V.db.getPool().query('SELECT http_status FROM site.delivery_receipts WHERE submission_id = $1', [row.id])).rows[0];
    expect(ours.http_status).toBe(200);
    expect(await inbound(row.id)).toBe(1);
  });

  it('deux envois simultanés : un seul dossier, même reçu', async () => {
    const row = await record('lea@client.example', 'Demande envoyée deux fois en parallèle.');
    const [a, b] = await Promise.all([V.atlas.deliverToAtlas(row), V.atlas.deliverToAtlas(row)]);
    expect(a.receiptId).toBe(b.receiptId);
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    expect(await inbound(row.id)).toBe(1);
  });

  it('conflit de contenu (même clé, contenu différent) : 409, demande isolée', async () => {
    const row = await record('noe@client.example', 'Contenu initial de la demande.');
    await V.atlas.deliverToAtlas(row);
    const error = await V.atlas.deliverToAtlas({ ...row, message: 'Contenu modifié après coup.' }).catch((e: any) => e);
    expect(error.status).toBe(409);
    expect(error.disposition).toBe('quarantine');
    expect(await inbound(row.id)).toBe(1);
  });

  it('deux demandes différentes d’une même personne : deux reçus, une piste', async () => {
    const one = await record('jade@client.example', 'Première demande : un site vitrine.');
    const two = await record('jade@client.example', 'Seconde demande : une boutique en ligne.');
    await V.worker.drain(quiet);
    expect((await op(one.id)).status).toBe('succeeded');
    expect((await op(two.id)).status).toBe('succeeded');
    expect((await op(one.id)).external_id).not.toBe((await op(two.id)).external_id);
    const leads = (await camille.get('/api/leads?q=jade@client')).body.items;
    expect(leads).toHaveLength(1);
    expect((await camille.get(`/api/leads/${leads[0].id}`)).body.inboundRequests).toHaveLength(2);
  });

  it('compte sans portée requests.ingest : refus, demande isolée', async () => {
    const readKey = (await camille.post('/api/api-keys').send({ name: 'Lecture', scope: 'lecture' })).body.key;
    const row = await record('hugo@client.example', 'Demande envoyée avec une clé sans portée.');
    const error = await V.atlas.deliverToAtlas(row, { readToken: () => readKey }).catch((e: any) => e);
    expect([401, 403]).toContain(error.status);
    expect(error.disposition).toBe('quarantine');
    expect(await inbound(row.id)).toBe(0);
  });

  it('tentative de changer le tenant dans le corps : refusée (400), le client Vitrine n’envoie jamais de tenant', async () => {
    const row = await record('zoe@client.example', 'Demande avec un tenant injecté.');
    const body = { ...V.atlas.atlasPayload(row), organizationId: randomUUID() };
    const res = await fetch(`${atlasUrl}/api/v1/inbound/requests`, {
      method: 'POST', body: JSON.stringify(body),
      headers: { 'content-type': 'application/json', authorization: `Bearer ${key}`, 'idempotency-key': `site-vitrine:${row.id}`, 'x-request-id': randomUUID() },
    });
    expect(res.status).toBe(400);
    expect(Object.keys(await res.json()).sort()).toEqual(['code', 'correlationId']);
    expect(Object.keys(V.atlas.atlasPayload(row))).not.toContain('organizationId');
    expect(await inbound(row.id)).toBe(0);
  });

  it('bilan : chaque demande enregistrée a exactement un reçu Vitrine et un dossier Atlas', async () => {
    // La file livre aussi ce qui a été envoyé hors file (rejeu → 200) et ce qui avait été refusé avec une mauvaise clé.
    await V.worker.drain(quiet);
    const q = async (sql: string) => Number((await V.db.getPool().query(sql)).rows[0].n);
    const submissions = await q('SELECT count(*) n FROM site.contact_submissions');
    const receipts = await q('SELECT count(*) n FROM site.delivery_receipts');
    const pendingOrIsolated = await q("SELECT count(*) n FROM site.contact_operations WHERE kind = 'atlas' AND status <> 'succeeded'");
    expect(pendingOrIsolated).toBe(0);
    expect(receipts).toBe(submissions);
    const org = (await superAtlas.query('SELECT organization_id FROM api_keys WHERE scope = $1 ORDER BY created_at DESC LIMIT 1', ['requests.ingest'])).rows[0].organization_id;
    expect(await atlasCount('SELECT count(*) n FROM inbound_requests WHERE organization_id = $1', [org])).toBe(submissions);
    const mismatched = await atlasCount(
      'SELECT count(*) n FROM inbound_requests i WHERE i.organization_id = $1 AND NOT (i.id = ANY($2::uuid[]))',
      [org, (await V.db.getPool().query('SELECT receipt_id FROM site.delivery_receipts')).rows.map((r: any) => r.receipt_id)],
    );
    expect(mismatched).toBe(0);
    const notes = (await camille.get('/api/notifications')).body.items.filter((n: any) => n.title === 'Nouvelle demande du site');
    expect(notes.length).toBeGreaterThanOrEqual(1);
    for (const n of notes) expect(n.body).not.toMatch(/@client\.example/);
  });
});
