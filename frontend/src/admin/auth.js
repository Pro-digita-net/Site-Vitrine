/**
 * Connexion de l'administration du site (/admin) — OpenID Connect, code d'autorisation + PKCE S256, client public.
 *
 * Même fournisseur et même mécanisme que ProDigital Studio (Keycloak, realm prodigital) : aucun second système
 * d'authentification. Le jeton d'accès est vérifié par le backend Vitrine (JWKS, émetteur, audience, organisation,
 * permissions cms.* / requests.*). Configuration lue à l'exécution : GET /api/v1/admin/config (aucun rebuild).
 * Jetons conservés en sessionStorage (onglet seulement), effacés à la déconnexion.
 */

export const SESSION_KEY = "pdv.admin.session"; // lu aussi par l'aperçu du site (même origine, même onglet)
const PENDING_KEY = "pdv.admin.pending";
export const CALLBACK_PATH = "/admin/callback";

export class AuthError extends Error {
  constructor(message, code) { super(message); this.code = code; }
}

let configPromise = null;
export function loadConfig() {
  configPromise ??= fetch("/api/v1/admin/config", { headers: { Accept: "application/json" } })
    .then(async (r) => {
      if (!r.ok) throw new AuthError(`Le service du site ne répond pas (HTTP ${r.status}).`, "config");
      return r.json();
    })
    .catch((error) => { configPromise = null; throw error instanceof AuthError ? error : new AuthError("Le service du site est injoignable.", "config"); });
  return configPromise;
}

let discoveryPromise = null;
async function discover() {
  const cfg = await loadConfig();
  discoveryPromise ??= fetch(`${cfg.issuer}/.well-known/openid-configuration`)
    .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
    .then((d) => { if (d.issuer !== cfg.issuer) throw new Error("issuer"); return d; })
    .catch(() => { discoveryPromise = null; throw new AuthError("Le service d’authentification est injoignable. Réessayez dans un instant.", "idp"); });
  return { cfg, d: await discoveryPromise };
}

const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const random = (size = 32) => b64url(crypto.getRandomValues(new Uint8Array(size)));
const redirectUri = () => `${window.location.origin}${CALLBACK_PATH}`;
const claims = (jwt) => {
  try { return JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(jwt.split(".")[1].replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)))); } catch { return {}; }
};

export function readSession() {
  try { return JSON.parse(sessionStorage.getItem(SESSION_KEY) ?? "null"); } catch { return null; }
}
function keep(body, previous = null) {
  const session = {
    access: body.access_token,
    refresh: body.refresh_token ?? previous?.refresh ?? null,
    idToken: body.id_token ?? previous?.idToken ?? null,
    expiresAt: Date.now() + Math.max(30, body.expires_in ?? 300) * 1000,
  };
  sessionStorage.setItem(SESSION_KEY, JSON.stringify(session));
  return session;
}
export const clearSession = () => { try { sessionStorage.removeItem(SESSION_KEY); } catch { /* rien */ } };

/** Redirige vers la page de connexion du fournisseur d'identité. */
export async function startLogin(returnTo = "/admin") {
  const { cfg, d } = await discover();
  const pending = { state: random(), nonce: random(), verifier: random(48), returnTo: returnTo.startsWith("/admin") ? returnTo : "/admin", createdAt: Date.now() };
  sessionStorage.setItem(PENDING_KEY, JSON.stringify(pending));
  const challenge = b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(pending.verifier)));
  const url = new URL(d.authorization_endpoint);
  url.search = new URLSearchParams({
    response_type: "code", client_id: cfg.client_id, redirect_uri: redirectUri(), scope: "openid profile email",
    state: pending.state, nonce: pending.nonce, code_challenge: challenge, code_challenge_method: "S256",
  }).toString();
  window.location.assign(url.toString());
  return new Promise(() => {});
}

/** Retour du fournisseur : contrôle state, échange du code (PKCE), contrôle nonce. */
export async function completeLogin(search) {
  const params = new URLSearchParams(search);
  const raw = sessionStorage.getItem(PENDING_KEY);
  sessionStorage.removeItem(PENDING_KEY);
  const pending = raw ? JSON.parse(raw) : null;
  if (params.get("error")) throw new AuthError(params.get("error") === "access_denied" ? "Connexion annulée." : "Le service d’authentification a refusé la connexion.", "idp_error");
  if (!pending || !params.get("code") || params.get("state") !== pending.state || Date.now() - pending.createdAt > 10 * 60_000) {
    throw new AuthError("Session de connexion expirée ou invalide. Recommencez la connexion.", "state");
  }
  const { cfg, d } = await discover();
  const res = await fetch(d.token_endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "authorization_code", code: params.get("code"), redirect_uri: redirectUri(), client_id: cfg.client_id, code_verifier: pending.verifier }),
  }).catch(() => null);
  const body = await res?.json().catch(() => null);
  if (!res?.ok || !body?.access_token) throw new AuthError("Impossible de finaliser la connexion auprès du service d’authentification.", "token");
  if (body.id_token && claims(body.id_token).nonce !== pending.nonce) throw new AuthError("Réponse d’authentification invalide (nonce).", "nonce");
  keep(body);
  return pending.returnTo;
}

let refreshing = null;
/** Jeton d'accès valide, renouvelé 30 s avant expiration (ou sur demande après un 401). */
export async function accessToken(force = false) {
  const current = readSession();
  if (current?.access && !force && current.expiresAt - Date.now() > 30_000) return current.access;
  const reauth = () => new AuthError("Votre session a expiré : reconnectez-vous.", "reauth");
  if (!current?.refresh) { clearSession(); throw reauth(); }
  refreshing ??= (async () => {
    try {
      const { cfg, d } = await discover();
      const res = await fetch(d.token_endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: current.refresh, client_id: cfg.client_id }),
      }).catch(() => null);
      const body = await res?.json().catch(() => null);
      if (!res?.ok || !body?.access_token) { clearSession(); throw reauth(); }
      return keep(body, current).access;
    } finally { refreshing = null; }
  })();
  return refreshing;
}

/** Déconnexion : ferme aussi la session du fournisseur, puis revient à /admin. */
export async function logout() {
  const session = readSession();
  clearSession();
  const found = await discover().catch(() => null);
  if (!found?.d?.end_session_endpoint) { window.location.assign("/admin"); return; }
  const url = new URL(found.d.end_session_endpoint);
  url.search = new URLSearchParams({
    client_id: found.cfg.client_id,
    post_logout_redirect_uri: `${window.location.origin}/admin`,
    ...(session?.idToken ? { id_token_hint: session.idToken } : {}),
  }).toString();
  window.location.assign(url.toString());
}
