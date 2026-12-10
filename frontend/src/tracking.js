// Mesure d'audience du site public, sans cookie ni service externe (voir backend/contact-api/src/analytics.js).
// Envoyé : type d'événement, page, source d'arrivée (référent, paramètres UTM), indicateur « déjà venu ».
// Jamais envoyé : nom, e-mail, contenu des champs, adresse des liens de contact.
// Aucun envoi : aperçu de l'administration, navigateur automatisé, « Do Not Track » / « Global Privacy Control ».

const ENDPOINT = "/api/v1/collect";
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16)));
const store = (area, key, value) => { try { if (value === undefined) return window[area].getItem(key); window[area].setItem(key, value); } catch { /* stockage indisponible */ } return null; };

let enabled = false;
let session = null;
let queue = [];
let timer = null;
let current = null; // { path, since }

function disabled() {
  if (typeof window === "undefined") return true;
  if (navigator.webdriver) return true;
  if (navigator.doNotTrack === "1" || window.doNotTrack === "1" || navigator.globalPrivacyControl === true) return true;
  if (new URLSearchParams(location.search).get("apercu") === "1" || location.pathname.startsWith("/admin")) return true;
  return false;
}

function startSession() {
  let id = store("sessionStorage", "pdv.sid");
  let meta = null;
  try { meta = JSON.parse(store("sessionStorage", "pdv.src") ?? "null"); } catch { meta = null; }
  if (!id || !meta) {
    id = uuid();
    const q = new URLSearchParams(location.search);
    const utm = Object.fromEntries(["source", "medium", "campaign", "term", "content"].map((k) => [k, q.get(`utm_${k}`) || undefined]).filter(([, v]) => v));
    meta = { referrer: document.referrer || "", utm, returning: store("localStorage", "pdv.seen") === "1" };
    store("sessionStorage", "pdv.sid", id);
    store("sessionStorage", "pdv.src", JSON.stringify(meta));
    store("localStorage", "pdv.seen", "1");
  }
  return { id, ...meta };
}

function flush(useBeacon = false) {
  clearTimeout(timer);
  timer = null;
  if (!queue.length) return;
  const body = JSON.stringify({ session: session.id, referrer: session.referrer, utm: session.utm, returning: session.returning, events: queue.splice(0, 25) });
  try {
    const blob = new Blob([body], { type: "text/plain" });
    if (!(useBeacon && navigator.sendBeacon && navigator.sendBeacon(ENDPOINT, blob))) {
      fetch(ENDPOINT, { method: "POST", body, keepalive: true, headers: { "Content-Type": "text/plain" } }).catch(() => {});
    }
  } catch { /* la mesure ne doit jamais gêner la navigation */ }
  if (queue.length) flush(useBeacon);
}

/** Enregistre un événement (sans effet si la mesure est désactivée). */
export function track(type, data = {}) {
  if (!enabled) return;
  queue.push({ id: uuid(), type, at: Date.now(), path: data.path ?? location.pathname, ...data });
  if (!timer) timer = setTimeout(() => flush(false), type === "page_view" ? 1500 : 4000);
}

function endPage() {
  if (!current) return;
  const duration = Date.now() - current.since;
  if (duration > 500) track("engagement", { path: current.path, duration: Math.min(duration, 3600000) });
  current = null;
}

/** Page affichée (appelée à chaque navigation) ; la page d'erreur est signalée comme telle. */
export function trackPage(path) {
  if (!enabled) return;
  endPage();
  current = { path, since: Date.now() };
  setTimeout(() => track("page_view", { path, notFound: Boolean(document.querySelector(".not-found")) }), 800);
}

function onClick(event) {
  const el = event.target?.closest?.("a, button");
  if (!el) return;
  const label = (el.getAttribute("aria-label") || el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 80);
  const href = el.tagName === "A" ? el.getAttribute("href") || "" : "";
  if (/^mailto:/i.test(href)) return track("contact_click", { target: "email", label });
  if (/^tel:/i.test(href)) return track("contact_click", { target: "telephone", label });
  if (href) {
    let url;
    try { url = new URL(href, location.href); } catch { return undefined; }
    if (/\.pdf($|\?)/i.test(url.pathname) || el.hasAttribute("download")) return track("download", { target: url.pathname.slice(0, 200), label });
    if (url.host !== location.host) return track("outbound_click", { target: url.host, label });
  }
  if (el.classList.contains("button") || el.classList.contains("quiet-link") || el.classList.contains("text-link")) {
    return track("cta_click", { target: href ? new URL(href, location.href).pathname : "", label });
  }
  return undefined;
}

/** Démarre la mesure côté navigateur (une seule fois). */
export function startTracking() {
  if (enabled || disabled()) return;
  enabled = true;
  session = startSession();
  document.addEventListener("click", onClick, { capture: true, passive: true });
  const leave = () => { endPage(); flush(true); };
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") leave();
    else if (!current) current = { path: location.pathname, since: Date.now() };
  });
  window.addEventListener("pagehide", leave);
}
