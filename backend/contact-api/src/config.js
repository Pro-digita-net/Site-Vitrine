// Configuration lue une fois au démarrage. Aucun secret n'a de valeur par défaut.
// Chaque secret peut être fourni directement (NOM) ou par fichier monté (NOM_FILE, prioritaire).

import { readFileSync } from "node:fs";

const env = process.env;
const text = (name, fallback = "") => (env[name] ?? fallback).trim();
const int = (name, fallback) => {
  const value = Number.parseInt(env[name] ?? "", 10);
  return Number.isFinite(value) ? value : fallback;
};
const list = (name, fallback = "") => text(name, fallback).split(",").map((v) => v.trim()).filter(Boolean);

/** Secret relu à chaque appel : une rotation du fichier monté est prise en compte sans redémarrage. */
export function readSecret(name) {
  const file = text(`${name}_FILE`);
  if (file) {
    try {
      return readFileSync(file, "utf8").trim();
    } catch {
      return "";
    }
  }
  return text(name);
}

const crmTarget = text("CRM_TARGET", "atlas").toLowerCase();

export const config = {
  port: int("PORT", 8788),
  databaseUrl: readSecret("DATABASE_URL"),
  databaseSsl: text("DATABASE_SSL"),
  // Origines autorisées à poster le formulaire (séparées par des virgules).
  allowedOrigins: list("ALLOWED_ORIGINS", "https://pro-digital.net,https://www.pro-digital.net"),
  trustProxy: text("TRUST_PROXY", "true") !== "false",
  // Origines autorisées à appeler l'administration (/api/v1/admin) depuis un navigateur : Studio (Site Manager).
  // Jeton Bearer uniquement (aucun cookie) : CORS sans identifiants, origine contrôlée exactement.
  adminAllowedOrigins: list("ADMIN_ALLOWED_ORIGINS", "https://studio.pro-digital.net"),

  // Destinataire CRM des nouvelles demandes : Atlas uniquement (décision du 27/11/2026).
  // Genesis n'est plus un destinataire : aucune demande ne lui est envoyée.
  // Tant qu'Atlas n'est pas raccordé (ATLAS_URL + ATLAS_SERVICE_TOKEN), les demandes restent en file.
  crmTarget: "atlas",
  crmTargetRaw: crmTarget,

  atlas: {
    // Origine du backend Atlas, ex. https://crm.pro-digital.net ou http://atlas-api:8080 (réseau dédié).
    url: text("ATLAS_URL").replace(/\/$/, ""),
    // Clé API Atlas de portée requests.ingest (désigne l'organisation côté Atlas).
    get serviceToken() { return readSecret("ATLAS_SERVICE_TOKEN"); },
    timeoutMs: int("ATLAS_TIMEOUT_MS", 12000),
    // HTTP en clair toléré uniquement vers ces hôtes du réseau privé dédié (alias Docker, boucle locale).
    plainHttpHosts: list("ATLAS_PLAIN_HTTP_HOSTS"),
  },

  smtp: {
    host: text("SMTP_HOST"),
    port: int("SMTP_PORT", 465),
    // "ssl" (465), "starttls" (587) ou "off" (relais local de test uniquement).
    security: text("SMTP_SECURITY", "ssl"),
    user: text("SMTP_USER"),
    password: readSecret("SMTP_PASSWORD"),
    from: text("SMTP_FROM"),
    to: text("CONTACT_NOTIFY_TO", "contact@pro-digital.net"),
  },

  publicSiteUrl: text("PUBLIC_SITE_URL", "https://pro-digital.net").replace(/\/$/, ""),

  cms: {
    // Organisation servie par ce backend (slug public, identique à VITE_CMS_ORG).
    organization: text("CMS_ORGANIZATION", "prodigital"),
    // Fichiers des médias (volume persistant). Vide : médias indisponibles, catalogue servi quand même.
    mediaDir: text("MEDIA_DIR"),
    mediaMaxBytes: int("MEDIA_MAX_BYTES", 10 * 1024 * 1024),
  },

  // Administration du CMS (/api/v1/admin) : jetons OIDC vérifiés localement. Sans émetteur, l'admin est fermée.
  oidc: {
    issuer: text("ADMIN_OIDC_ISSUER").replace(/\/$/, ""),
    audience: text("ADMIN_OIDC_AUDIENCE"),
    jwksUrl: text("ADMIN_OIDC_JWKS_URL"),
    // Revendication portant l'organisation ; doit être égale à CMS_ORGANIZATION.
    organizationClaim: text("ADMIN_OIDC_ORG_CLAIM", "organization"),
    // Client OIDC public (PKCE) de l'interface /admin du site ; publié par GET /api/v1/admin/config.
    clientId: text("ADMIN_OIDC_CLIENT_ID"),
    algorithms: list("ADMIN_OIDC_ALGORITHMS", "RS256,ES256"),
    jwksCacheMs: int("ADMIN_OIDC_JWKS_CACHE_MS", 10 * 60 * 1000),
    clockSkewSec: int("ADMIN_OIDC_CLOCK_SKEW_SEC", 30),
  },

  worker: {
    // false : ce processus ne traite pas la file (poste de développement branché sur la base réelle :
    // c'est le worker de production qui envoie e-mails et transmissions Atlas, une seule fois).
    enabled: text("WORKER_ENABLED", "true") !== "false",
    pollMs: int("WORKER_POLL_MS", 15000),
    leaseMs: int("WORKER_LEASE_MS", 120000),
    // Délais entre tentatives (± 20 % d'aléa) ; au-delà, l'opération passe en `failed`
    // (aucune perte : relance manuelle avec `npm run ops -- retry <id>`).
    backoffSeconds: text("WORKER_BACKOFF_SECONDS")
      ? text("WORKER_BACKOFF_SECONDS").split(",").map(Number).filter((n) => n > 0)
      : [30, 120, 600, 1800, 3600, 3 * 3600, 6 * 3600, 12 * 3600],
    jitter: text("WORKER_JITTER", "0.2") === "" ? 0.2 : Number(text("WORKER_JITTER", "0.2")),
    // Plafond appliqué à Retry-After (une valeur aberrante ne gèle pas la file).
    maxRetryAfterSec: int("WORKER_MAX_RETRY_AFTER_SEC", 6 * 3600),
  },

  // Statistiques : false sur les postes de développement branchés sur la base réelle (rien n'est enregistré).
  analytics: { collect: text("ANALYTICS_COLLECT", "true") !== "false" },

  // Audit SEO : site analysé (par défaut le site public) ; origines supplémentaires autorisées (ex. http://site:8080).
  seo: {
    baseUrl: text("SEO_AUDIT_BASE_URL") || text("PUBLIC_SITE_URL", "https://pro-digital.net"),
    maxPages: int("SEO_AUDIT_MAX_PAGES", 150),
  },

  rateLimit: {
    windowMs: int("RATE_LIMIT_WINDOW_MS", 10 * 60 * 1000),
    max: int("RATE_LIMIT_MAX", 8),
  },
};

/**
 * Atlas est raccordé quand son URL et sa clé de service sont présentes (clé relue à chaque appel :
 * un fichier monté plus tard est pris en compte sans redémarrage). Sinon, les transmissions attendent.
 */
export const atlasConfigured = () => Boolean(config.atlas.url && config.atlas.serviceToken);

export function missingConfig() {
  const missing = [];
  if (!config.databaseUrl) missing.push("DATABASE_URL");
  if (!config.atlas.url) missing.push("ATLAS_URL");
  if (!config.atlas.serviceToken) missing.push("ATLAS_SERVICE_TOKEN");
  if (!config.smtp.host) missing.push("SMTP_HOST");
  if (!config.smtp.from) missing.push("SMTP_FROM");
  if (config.smtp.security !== "off" && !config.smtp.user) missing.push("SMTP_USER");
  if (config.smtp.security !== "off" && !config.smtp.password) missing.push("SMTP_PASSWORD");
  return missing;
}

/** Erreurs de configuration qui empêchent le démarrage (valeur présente mais dangereuse ou invalide). */
export function invalidConfig() {
  const problems = [];
  if (config.crmTargetRaw !== "atlas") {
    problems.push(`CRM_TARGET « ${config.crmTargetRaw} » refusé : Atlas est le seul destinataire CRM (Genesis n'est plus utilisé). Retirez la variable ou indiquez « atlas ».`);
  }
  if (config.atlas.url) {
    try {
      const u = new URL(config.atlas.url);
      if (u.protocol !== "https:" && !(u.protocol === "http:" && config.atlas.plainHttpHosts.includes(u.hostname))) {
        problems.push("ATLAS_URL doit être en https (http seulement vers un hôte listé dans ATLAS_PLAIN_HTTP_HOSTS)");
      }
      if (u.username || u.password || u.search) problems.push("ATLAS_URL ne doit contenir ni identifiants ni paramètres");
    } catch {
      problems.push("ATLAS_URL n'est pas une URL valide");
    }
  }
  if (config.oidc.issuer && !config.oidc.audience) problems.push("ADMIN_OIDC_AUDIENCE est requis avec ADMIN_OIDC_ISSUER");
  if (config.oidc.issuer && !/^https:\/\//.test(config.oidc.issuer) && !/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(config.oidc.issuer)) {
    problems.push("ADMIN_OIDC_ISSUER doit être en https");
  }
  if (config.oidc.clientId && !/^[A-Za-z0-9._-]{1,100}$/.test(config.oidc.clientId)) problems.push("ADMIN_OIDC_CLIENT_ID invalide");
  if (!/^[a-z0-9][a-z0-9-]{1,62}$/.test(config.cms.organization)) problems.push("CMS_ORGANIZATION invalide");
  for (const origin of config.adminAllowedOrigins) {
    if (!/^https:\/\/[a-z0-9.-]+(:\d{1,5})?$/.test(origin) && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d{1,5})?$/.test(origin)) {
      problems.push(`ADMIN_ALLOWED_ORIGINS : « ${origin} » n'est pas une origine https exacte`);
    }
  }
  return problems;
}
