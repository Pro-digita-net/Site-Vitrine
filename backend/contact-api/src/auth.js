// Vérification locale des jetons OIDC de l'administration du CMS (/api/v1/admin).
// Signature contre les clés JWKS de l'émetteur (cache borné), issuer, audience, algorithme,
// expiration et organisation contrôlés. Un jeton valide ne donne aucun droit à lui seul :
// la permission métier (cms.read / cms.write / cms.publish, requests.read / requests.retry) est exigée route par route.
// Aucun mode « identité locale » : sans émetteur configuré, l'administration est fermée.

import { createPublicKey, verify as verifySignature } from "node:crypto";
import { config } from "./config.js";
import { HttpError } from "./http.js";
import { features, getPool } from "./db.js";

// Nom affiché des auteurs : mémorisé au plus une fois toutes les 10 minutes par compte (migration 004).
const seen = new Map();
async function rememberActor(actor, profile) {
  if (Date.now() - (seen.get(actor) ?? 0) < 600000) return;
  seen.set(actor, Date.now());
  if (!(await features()).actors) return;
  await getPool().query(
    `INSERT INTO cms.actors (actor, name, email) VALUES ($1, NULLIF($2, ''), NULLIF($3, ''))
     ON CONFLICT (actor) DO UPDATE SET name = EXCLUDED.name, email = EXCLUDED.email, last_seen_at = clock_timestamp()`,
    [actor, profile.name, profile.email],
  );
}

export const PERMISSIONS = ["cms.read", "cms.write", "cms.publish", "requests.read", "requests.retry"];
const SIGNATURE = {
  RS256: { hash: "sha256", kty: "RSA" },
  RS384: { hash: "sha384", kty: "RSA" },
  RS512: { hash: "sha512", kty: "RSA" },
  PS256: { hash: "sha256", kty: "RSA", pss: true },
  ES256: { hash: "sha256", kty: "EC", crv: "P-256" },
  ES384: { hash: "sha384", kty: "EC", crv: "P-384" },
};

let cache = { keys: null, at: 0, jwksUri: "" };
let lastForcedRefresh = 0;

const b64json = (part) => JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
const unauthorized = (why) => new HttpError(401, "invalid_token", `Jeton refusé : ${why}.`, {
  "WWW-Authenticate": `Bearer error="invalid_token"`,
});

export const adminEnabled = () => Boolean(config.oidc.issuer && config.oidc.audience);

async function jwksUri() {
  if (config.oidc.jwksUrl) return config.oidc.jwksUrl;
  if (cache.jwksUri) return cache.jwksUri;
  const res = await fetch(`${config.oidc.issuer}/.well-known/openid-configuration`, { signal: AbortSignal.timeout(5000), redirect: "error" });
  if (!res.ok) throw new HttpError(503, "idp_unavailable", "Fournisseur d'identité indisponible (découverte OIDC).");
  const doc = await res.json();
  if (doc.issuer?.replace(/\/$/, "") !== config.oidc.issuer || typeof doc.jwks_uri !== "string") {
    throw new HttpError(503, "idp_misconfigured", "Découverte OIDC incohérente avec ADMIN_OIDC_ISSUER.");
  }
  cache.jwksUri = doc.jwks_uri;
  return doc.jwks_uri;
}

async function loadKeys(force = false) {
  const fresh = cache.keys && Date.now() - cache.at < config.oidc.jwksCacheMs;
  if (fresh && !force) return cache.keys;
  try {
    const res = await fetch(await jwksUri(), { signal: AbortSignal.timeout(5000), redirect: "error" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { keys } = await res.json();
    cache = { ...cache, keys: Array.isArray(keys) ? keys : [], at: Date.now() };
    return cache.keys;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    // Panne IAM : aucune nouvelle vérification possible au-delà du cache encore valide.
    if (fresh) return cache.keys;
    throw new HttpError(503, "idp_unavailable", "Fournisseur d'identité indisponible : administration momentanément fermée.");
  }
}

async function keyFor(header) {
  let keys = await loadKeys();
  let jwk = keys.find((k) => k.kid === header.kid && (!k.use || k.use === "sig"));
  // Clé inconnue (rotation) : un seul rafraîchissement forcé toutes les 30 s.
  if (!jwk && Date.now() - lastForcedRefresh > 30000) {
    lastForcedRefresh = Date.now();
    keys = await loadKeys(true);
    jwk = keys.find((k) => k.kid === header.kid && (!k.use || k.use === "sig"));
  }
  return jwk ?? null;
}

/** Vérifie un jeton compact ; renvoie ses revendications. @throws {HttpError} */
export async function verifyToken(token) {
  const parts = String(token).split(".");
  if (parts.length !== 3) throw unauthorized("format");
  let header;
  let claims;
  try {
    header = b64json(parts[0]);
    claims = b64json(parts[1]);
  } catch {
    throw unauthorized("format");
  }
  const spec = SIGNATURE[header.alg];
  if (!spec || !config.oidc.algorithms.includes(header.alg)) throw unauthorized("algorithme non accepté");
  const jwk = await keyFor(header);
  if (!jwk || jwk.kty !== spec.kty || (jwk.alg && jwk.alg !== header.alg) || (spec.crv && jwk.crv !== spec.crv)) {
    throw unauthorized("clé de signature inconnue");
  }
  let valid = false;
  try {
    const key = createPublicKey({ key: jwk, format: "jwk" });
    const options = spec.kty === "EC" ? { key, dsaEncoding: "ieee-p1363" } : spec.pss ? { key, padding: 6, saltLength: 32 } : key;
    valid = verifySignature(spec.hash, Buffer.from(`${parts[0]}.${parts[1]}`), options, Buffer.from(parts[2], "base64url"));
  } catch {
    valid = false;
  }
  if (!valid) throw unauthorized("signature invalide");

  const now = Math.floor(Date.now() / 1000);
  const skew = config.oidc.clockSkewSec;
  if (String(claims.iss ?? "").replace(/\/$/, "") !== config.oidc.issuer) throw unauthorized("émetteur inattendu");
  const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
  if (!aud.includes(config.oidc.audience)) throw unauthorized("audience inattendue");
  if (typeof claims.exp !== "number" || claims.exp + skew < now) throw unauthorized("expiré");
  if (typeof claims.nbf === "number" && claims.nbf - skew > now) throw unauthorized("pas encore valide");
  if (typeof claims.sub !== "string" || !claims.sub) throw unauthorized("sujet absent");
  return claims;
}

/** Permissions métier portées par le jeton (rôles Keycloak, permissions ou portées). */
export function permissionsOf(claims) {
  const names = new Set([
    ...(claims.realm_access?.roles ?? []),
    ...(claims.resource_access?.[config.oidc.audience]?.roles ?? []),
    ...(Array.isArray(claims.permissions) ? claims.permissions : []),
    ...String(claims.scope ?? "").split(" "),
  ].filter((v) => typeof v === "string"));
  return new Set(PERMISSIONS.filter((p) => names.has(p) || names.has(`vitrine.${p}`)));
}

/**
 * Authentifie une requête d'administration et contrôle le tenant.
 * @returns {{ actor: string, permissions: Set<string> }}
 */
export async function authenticate(req) {
  if (!adminEnabled()) throw new HttpError(503, "admin_disabled", "Administration fermée : aucun fournisseur d'identité configuré.");
  const match = /^Bearer\s+([A-Za-z0-9._~+/=-]+)$/.exec(String(req.headers.authorization ?? ""));
  if (!match) throw new HttpError(401, "missing_token", "Jeton d'accès requis.", { "WWW-Authenticate": "Bearer" });
  const claims = await verifyToken(match[1]);
  const org = claims[config.oidc.organizationClaim];
  const orgs = Array.isArray(org) ? org : [org];
  if (!orgs.includes(config.cms.organization)) throw new HttpError(403, "organization", "Organisation non autorisée pour ce jeton.");
  const label = (v) => (typeof v === "string" ? v.slice(0, 200) : "");
  const actor = `${claims.iss}#${claims.sub}`.slice(0, 300);
  // Affichage seulement (jamais écrit dans l'audit) : nom et e-mail du compte connecté.
  const profile = { name: label(claims.name) || label(claims.preferred_username), email: label(claims.email) };
  rememberActor(actor, profile).catch(() => {});
  return { actor, permissions: permissionsOf(claims), profile };
}

export function requirePermission(identity, ...needed) {
  const missing = needed.filter((p) => !identity.permissions.has(p));
  if (missing.length) throw new HttpError(403, "forbidden", `Permission requise : ${missing.join(", ")}.`);
}

/** Tests : vide le cache des clés. */
export function resetAuthCache() {
  cache = { keys: null, at: 0, jwksUri: "" };
  lastForcedRefresh = 0;
}
