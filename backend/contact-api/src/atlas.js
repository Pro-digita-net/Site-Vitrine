// Transmission d'une demande à Atlas CRM — contrat contracts/atlas-inbound-v1.openapi.json (dépôt Atlas).
//   POST {ATLAS_URL}/api/v1/inbound/requests
//   Authorization: Bearer <clé de portée requests.ingest>  (l'organisation est déduite côté Atlas)
//   Idempotency-Key: site-vitrine:<requestId>               X-Request-Id: <uuid de corrélation>
// Le corps est construit uniquement depuis la ligne enregistrée (immuable) : chaque rejeu est identique.

import { randomUUID } from "node:crypto";
import { config } from "./config.js";

export const ATLAS_INBOUND_PATH = "/api/v1/inbound/requests";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export class AtlasError extends Error {
  /**
   * @param {"retry"|"quarantine"} disposition retry : nouvelle tentative planifiée ; quarantine : isolée pour correction.
   */
  constructor(message, { status = null, code = null, disposition = "retry", retryAfterSec = null, correlationId = null } = {}) {
    super(message);
    this.status = status;
    this.code = code ?? (status ? `http_${status}` : "network");
    this.disposition = disposition;
    this.retryable = disposition === "retry";
    this.retryAfterSec = retryAfterSec;
    this.correlationId = correlationId;
  }
}

const cut = (value, max) => String(value ?? "").slice(0, max);

/** Corps de la demande, conforme au schéma `Request` (additionalProperties: false). */
export function atlasPayload(row) {
  const person = {
    givenName: cut(row.given_name, 160),
    familyName: cut(row.family_name, 160),
    email: cut(row.email, 254),
  };
  if (row.company) person.company = cut(row.company, 200);
  const details = Array.isArray(row.details) ? row.details : [];
  return {
    requestId: row.id,
    source: "site-vitrine",
    submittedAt: new Date(row.created_at).toISOString(),
    person,
    subject: cut(row.subject, 200),
    message: cut(row.message, 12000),
    answers: details.slice(0, 100).map((d) => ({ key: cut(d.id, 100), label: cut(d.label, 300), value: cut(d.value, 4000) })),
  };
}

export const atlasIdempotencyKey = (row) => `site-vitrine:${row.id}`;

/** Retry-After en secondes (délai ou date HTTP), borné ; null si absent ou illisible. */
export function parseRetryAfter(value, now = Date.now()) {
  if (value == null || value === "") return null;
  const raw = String(value).trim();
  let seconds = /^\d+$/.test(raw) ? Number(raw) : (Date.parse(raw) - now) / 1000;
  if (!Number.isFinite(seconds)) return null;
  seconds = Math.max(0, Math.ceil(seconds));
  return Math.min(seconds, config.worker.maxRetryAfterSec);
}

/** Vérifie le reçu : seule une réponse conforme et rattachée à CETTE demande vaut livraison. */
export function validReceipt(data, row) {
  return Boolean(
    data && typeof data === "object" &&
    data.requestId === row.id &&
    typeof data.receiptId === "string" && UUID_RE.test(data.receiptId) &&
    typeof data.receivedAt === "string" && Number.isFinite(Date.parse(data.receivedAt)),
  );
}

function targetUrl() {
  const { url, plainHttpHosts } = config.atlas;
  if (!url) return null;
  const u = new URL(url);
  // TLS obligatoire dès que le lien quitte le réseau dédié Vitrine ↔ Atlas.
  if (u.protocol !== "https:" && !(u.protocol === "http:" && plainHttpHosts.includes(u.hostname))) return null;
  return `${url}${ATLAS_INBOUND_PATH}`;
}

async function post(row, token, correlationId) {
  return fetch(targetUrl(), {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      Authorization: `Bearer ${token}`,
      "Idempotency-Key": atlasIdempotencyKey(row),
      "X-Request-Id": correlationId,
    },
    body: JSON.stringify(atlasPayload(row)),
    redirect: "error",
    signal: AbortSignal.timeout(config.atlas.timeoutMs),
  });
}

/**
 * Transmet la demande. Renvoie le reçu validé { receiptId, receivedAt, status, correlationId }.
 * @throws {AtlasError}
 */
export async function deliverToAtlas(row, { readToken = () => config.atlas.serviceToken } = {}) {
  const correlationId = randomUUID();
  if (!config.atlas.url) throw new AtlasError("Transmission Atlas impossible : ATLAS_URL n’est pas configuré.", { code: "config", correlationId });
  if (!targetUrl()) throw new AtlasError("Transmission Atlas refusée : ATLAS_URL doit être en https hors réseau dédié.", { code: "config_tls", correlationId });
  let token = readToken();
  if (!token) throw new AtlasError("Transmission Atlas impossible : ATLAS_SERVICE_TOKEN n’est pas configuré.", { code: "config", correlationId });

  let response;
  for (let attempt = 0; ; attempt += 1) {
    try {
      response = await post(row, token, correlationId);
    } catch (error) {
      const reason = error?.name === "TimeoutError" ? "délai dépassé" : error?.cause?.code || error?.code || error?.name || "erreur réseau";
      throw new AtlasError(`Atlas injoignable (${reason}).`, { code: error?.name === "TimeoutError" ? "timeout" : "network", correlationId });
    }
    // 401 : le jeton est relu une fois (rotation du secret), puis alerte.
    if (response.status === 401 && attempt === 0) {
      const renewed = readToken();
      if (renewed && renewed !== token) {
        token = renewed;
        await response.body?.cancel().catch(() => {});
        continue;
      }
    }
    break;
  }

  const raw = await response.text().catch(() => "");
  let data = null;
  try { data = raw ? JSON.parse(raw) : null; } catch { data = null; }
  const remoteCode = typeof data?.code === "string" ? data.code.slice(0, 80) : null;
  const remote = remoteCode ? ` (${remoteCode})` : "";
  const base = { status: response.status, code: remoteCode ?? `http_${response.status}`, correlationId };

  if (response.status === 200 || response.status === 201) {
    if (!validReceipt(data, row)) {
      throw new AtlasError(`Atlas a répondu HTTP ${response.status} sans reçu valide pour cette demande.`, { ...base, code: "invalid_receipt" });
    }
    return { receiptId: data.receiptId, receivedAt: data.receivedAt, status: response.status, correlationId };
  }
  if ([400, 403, 409, 422].includes(response.status)) {
    const why = { 400: "enveloppe refusée", 403: "portée ou organisation refusée", 409: "même clé avec un contenu différent", 422: "données métier refusées" }[response.status];
    throw new AtlasError(`Atlas a refusé la demande (HTTP ${response.status}, ${why})${remote}. Isolée pour correction.`, { ...base, disposition: "quarantine" });
  }
  if (response.status === 401) {
    throw new AtlasError(`Atlas a refusé le jeton de service (HTTP 401)${remote}. Renouveler ATLAS_SERVICE_TOKEN.`, { ...base, disposition: "quarantine" });
  }
  const retryAfterSec = parseRetryAfter(response.headers.get("retry-after"));
  // 429, 5xx, 404 (déploiement en cours) ou statut inattendu : la demande reste en file.
  throw new AtlasError(`Atlas a répondu HTTP ${response.status}${remote}.`, { ...base, retryAfterSec });
}
