import { createApp, log } from "./app.js";
import { atlasConfigured, config, invalidConfig, missingConfig } from "./config.js";
import { closePool, migrate, schemaReady } from "./db.js";
import { startWorker } from "./worker.js";

const invalid = invalidConfig();
if (invalid.length) {
  log.error({ invalid }, "Configuration invalide, arrêt.");
  process.exit(1);
}
const missing = missingConfig();
if (missing.includes("DATABASE_URL")) {
  log.error({ missing }, "Configuration incomplète : DATABASE_URL est obligatoire, arrêt.");
  process.exit(1);
}
if (missing.length && config.worker.enabled) {
  // Les demandes restent enregistrées ; les opérations concernées attendront la configuration.
  log.warn({ missing }, "Configuration incomplète : les opérations concernées resteront en attente");
}
if (!atlasConfigured() && config.worker.enabled) {
  log.warn({ crmTarget: "atlas" }, "Atlas non raccordé (ATLAS_URL, ATLAS_SERVICE_TOKEN) : les demandes sont enregistrées et restent en file, aucune transmission CRM");
}

if (process.env.MIGRATE_ON_START === "true") await migrate((msg) => log.info({}, msg));
// Base non migrée (ex. ancienne ressource restée en 001) : arrêt explicite plutôt qu'un formulaire en erreur.
const ready = await schemaReady().catch(() => null);
if (ready === null) log.warn({}, "Base injoignable au démarrage : compatibilité du schéma non vérifiée, les demandes répondront 503 en attendant");
if (ready === false) {
  log.error({ required: "002-atlas-delivery.sql" }, "Base non migrée : la file n'accepte pas encore l'opération atlas. Appliquer les migrations (npm run migrate) avant de démarrer cette version.");
  process.exit(1);
}

// Worker désactivé (WORKER_ENABLED=false) : les demandes sont enregistrées dans la même base et
// traitées par l'instance de production ; rien n'est envoyé deux fois.
const worker = config.worker.enabled ? startWorker(log) : { kick() {}, async stop() {} };
if (!config.worker.enabled) log.warn({}, "Worker désactivé (WORKER_ENABLED=false) : e-mails et transmissions Atlas laissés à l'instance de production");
const server = createApp({ worker });
server.listen(config.port, "0.0.0.0", () => log.info({ port: config.port, crmTarget: config.crmTarget, atlas: atlasConfigured() ? "raccordé" : "en attente", admin: Boolean(config.oidc.issuer), worker: config.worker.enabled, media: Boolean(config.cms.mediaDir) }, "Backend Vitrine démarré"));

async function shutdown(signal) {
  log.info({ signal }, "Arrêt en cours");
  server.close();
  await worker.stop();
  await closePool();
  process.exit(0);
}
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));
