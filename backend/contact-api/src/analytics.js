// Statistiques du site public, sans service externe ni cookie.
//
//   POST /api/v1/collect                    public (même origine) : lot d'événements envoyés par le site (sendBeacon)
//   GET  /api/v1/admin/analytics?…          jeton + cms.read : indicateurs, séries, tableaux (période + comparaison)
//
// Données personnelles évitées : ni adresse IP, ni agent utilisateur complet, ni identifiant persistant.
//   - session_id : aléatoire, propre à l'onglet (sessionStorage), choisi par le navigateur ;
//   - visitor_day : HMAC(jour, IP + catégorie d'appareil) avec une clé dérivée du secret de la base : permet d'estimer les
//     visiteurs uniques d'une journée, non réversible, sans lien d'un jour à l'autre ;
//   - returning : le navigateur indique seulement s'il a déjà visité le site (indicateur local, sans identifiant).
// Exclusions : collecte coupée hors production (ANALYTICS_COLLECT=false sur les postes locaux), robots identifiables,
// navigateurs automatisés (signalés par le site), routes /admin et /api, aperçus, doublons (identifiant d'événement).

import { createHash, createHmac } from "node:crypto";
import { config } from "./config.js";
import { features, getPool } from "./db.js";
import { HttpError, readRaw, send } from "./http.js";

export const EVENT_TYPES = ["page_view", "engagement", "cta_click", "contact_click", "outbound_click", "download", "form_start", "form_submit", "form_error"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BOT = /bot|crawl|spider|slurp|bingpreview|facebookexternalhit|embedly|quora link|whatsapp|telegram|headless|phantom|puppeteer|playwright|selenium|lighthouse|pagespeed|gtmetrix|pingdom|uptime|monitor|curl|wget|python|httpclient|java\/|go-http|node-fetch|axios|okhttp|prodigital-seo/i;
const SEARCH = [["google", "Google"], ["bing", "Bing"], ["duckduckgo", "DuckDuckGo"], ["qwant", "Qwant"], ["yahoo", "Yahoo"], ["ecosia", "Ecosia"], ["yandex", "Yandex"], ["baidu", "Baidu"], ["startpage", "Startpage"], ["brave", "Brave Search"], ["lilo", "Lilo"]];
const SOCIAL = [["linkedin", "LinkedIn"], ["lnkd.in", "LinkedIn"], ["facebook", "Facebook"], ["fb.com", "Facebook"], ["instagram", "Instagram"], ["t.co", "X"], ["twitter", "X"], ["x.com", "X"], ["youtube", "YouTube"], ["tiktok", "TikTok"], ["pinterest", "Pinterest"], ["reddit", "Reddit"], ["whatsapp", "WhatsApp"], ["malt", "Malt"]];
const clip = (v, n = 200) => (typeof v === "string" ? v.replace(/[\u0000-\u001f]+/g, " ").trim().slice(0, n) : null) || null;

/** Catégories d'appareil, de navigateur et de système : seules ces catégories sont conservées. */
export function classifyAgent(ua = "") {
  const tablet = /ipad|tablet|(android(?!.*mobile))|kindle|silk/i.test(ua);
  const mobile = !tablet && /mobi|iphone|ipod|android.*mobile|windows phone/i.test(ua);
  const device = !ua ? "unknown" : tablet ? "tablet" : mobile ? "mobile" : "desktop";
  const browser = /edg\//i.test(ua) ? "Edge" : /opr\/|opera/i.test(ua) ? "Opera" : /samsungbrowser/i.test(ua) ? "Samsung Internet"
    : /firefox|fxios/i.test(ua) ? "Firefox" : /chrome|crios|chromium/i.test(ua) ? "Chrome" : /safari/i.test(ua) ? "Safari" : "Autre";
  const os = /windows/i.test(ua) ? "Windows" : /iphone|ipad|ipod/i.test(ua) ? "iOS" : /android/i.test(ua) ? "Android"
    : /mac os x|macintosh/i.test(ua) ? "macOS" : /cros/i.test(ua) ? "ChromeOS" : /linux/i.test(ua) ? "Linux" : "Autre";
  return { device, browser, os };
}

/** Source d'une visite : campagne (UTM), moteur, réseau social, site référent, accès direct, inconnue. */
export function classifySource({ referrer, utm = {} }, siteHosts = []) {
  if (utm.source || utm.medium || utm.campaign) return { type: "campaign", name: clip(utm.source, 80) || clip(utm.campaign, 80) || "Campagne" };
  if (!referrer) return { type: "direct", name: null };
  let host;
  try { host = new URL(referrer).hostname.replace(/^www\./, "").toLowerCase(); } catch { return { type: "unknown", name: null }; }
  if (siteHosts.includes(host)) return { type: "internal", name: null };
  const search = SEARCH.find(([k]) => host.includes(k));
  if (search) return { type: "search", name: search[1] };
  const social = SOCIAL.find(([k]) => host === k || host.endsWith(`.${k}`) || host.startsWith(`${k}.`) || host.includes(`${k}.`));
  if (social) return { type: "social", name: social[1] };
  return { type: "referral", name: host.slice(0, 120) };
}

/** Nature d'une page à partir de son adresse (fiches de prestations, réalisations, logiciels, formations). */
export function pageTypeOf(path) {
  const m = /^\/(expertises|formations|solutions|realisations)(?:\/([a-z0-9-]+))?$/.exec(path);
  if (path === "/") return { pageType: "home", item: null };
  if (m) return { pageType: m[2] ? { expertises: "service", formations: "formation", solutions: "saas", realisations: "realisation" }[m[1]] : `${m[1]}_index`, item: m[2] ?? null };
  if (["/contact", "/studio", "/confidentialite", "/faq"].includes(path)) return { pageType: path.slice(1), item: null };
  return { pageType: "other", item: null };
}

const dayKey = (date) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(date);
const hmacKey = () => createHash("sha256").update(`analytics:${config.databaseUrl}`).digest();

async function reject(reason, n = 1) {
  if (!(await features()).analytics) return;
  await getPool().query(
    `INSERT INTO analytics.rejections (day, reason, count) VALUES ((now() AT TIME ZONE 'Europe/Paris')::date, $1, $2)
     ON CONFLICT (day, reason) DO UPDATE SET count = analytics.rejections.count + EXCLUDED.count`,
    [reason, n],
  );
}

const hits = new Map();
function rateLimited(key) {
  const now = Date.now();
  const list = (hits.get(key) ?? []).filter((t) => now - t < 60000);
  list.push(now);
  hits.set(key, list);
  if (hits.size > 10000) hits.clear();
  return list.length > 120;
}

/** Collecte : toujours 204 pour le navigateur (jamais d'erreur visible), les refus sont comptés. */
export async function handleCollect(req, res, clientIp) {
  if (req.method !== "POST") throw new HttpError(405, "method", "POST uniquement.", { Allow: "POST" });
  const done = () => { res.writeHead(204, { "Cache-Control": "no-store" }); res.end(); };
  const raw = await readRaw(req, 16 * 1024).catch(() => null);
  if (!config.analytics.collect) { done(); return reject("development").catch(() => {}); }
  const origin = req.headers.origin;
  if (origin && !config.allowedOrigins.includes(origin)) { done(); return reject("origin").catch(() => {}); }
  const ua = String(req.headers["user-agent"] ?? "");
  if (!ua || BOT.test(ua)) { done(); return reject("robot").catch(() => {}); }
  if (!(await features()).analytics) { done(); return; }
  let body;
  try { body = JSON.parse(raw?.toString("utf8") || "{}"); } catch { done(); return reject("invalid").catch(() => {}); }
  if (body.automated === true) { done(); return reject("automated").catch(() => {}); }
  const ip = clientIp(req);
  if (rateLimited(ip)) { done(); return reject("rate_limited").catch(() => {}); }
  const events = Array.isArray(body.events) ? body.events.slice(0, 25) : [];
  if (!UUID.test(String(body.session ?? "")) || !events.length) { done(); return reject("invalid").catch(() => {}); }

  const agent = classifyAgent(ua);
  const siteHosts = config.allowedOrigins.map((o) => { try { return new URL(o).hostname.replace(/^www\./, ""); } catch { return ""; } });
  const utm = body.utm && typeof body.utm === "object" ? body.utm : {};
  const source = classifySource({ referrer: clip(body.referrer, 500), utm }, siteHosts);
  const now = Date.now();
  const rows = [];
  let invalid = 0;
  for (const e of events) {
    const path = clip(e?.path, 300);
    const at = Number(e?.at);
    if (!UUID.test(String(e?.id ?? "")) || !EVENT_TYPES.includes(e?.type) || !path || !path.startsWith("/") || !Number.isFinite(at) || Math.abs(now - at) > 24 * 3600 * 1000) { invalid += 1; continue; }
    if (path.startsWith("/admin") || path.startsWith("/api")) { invalid += 1; continue; }
    const { pageType, item } = pageTypeOf(path.split("?")[0].replace(/\/$/, "") || "/");
    const when = new Date(Math.min(at, now));
    const visitor = createHmac("sha256", hmacKey()).update(`${dayKey(when)}|${ip}|${agent.device}|${agent.os}`).digest("hex").slice(0, 32);
    rows.push([e.id, when.toISOString(), body.session, visitor, e.type, path.split("?")[0], e.notFound === true ? "not_found" : pageType, item,
      source.type, source.name, clip(utm.source, 120), clip(utm.medium, 120), clip(utm.campaign, 120), clip(utm.term, 120), clip(utm.content, 120),
      agent.device, agent.browser, agent.os, typeof body.returning === "boolean" ? body.returning : null,
      Number.isInteger(e.duration) && e.duration >= 0 && e.duration <= 86400000 ? e.duration : null, clip(e.target, 300), clip(e.label, 200)]);
  }
  if (rows.length) {
    const cols = 22;
    const values = rows.map((_, i) => `(${Array.from({ length: cols }, (__, j) => `$${i * cols + j + 1}`).join(",")})`).join(",");
    await getPool().query(
      `INSERT INTO analytics.events (id, occurred_at, session_id, visitor_day, type, path, page_type, item, source_type, source_name,
         utm_source, utm_medium, utm_campaign, utm_term, utm_content, device, browser, os, is_returning, duration_ms, target, label)
       VALUES ${values} ON CONFLICT (id) DO NOTHING`,
      rows.flat(),
    ).catch(async (error) => { await reject("storage_error", rows.length).catch(() => {}); throw error; });
  }
  if (invalid) await reject("invalid", invalid).catch(() => {});
  done();
}

// ───────────────────────────── Statistiques ─────────────────────────────

const DAY = 86400000;
/** Période [from, to) en dates locales Europe/Paris (AAAA-MM-JJ), bornes incluses côté utilisateur. */
export function parsePeriod(url) {
  const re = /^\d{4}-\d{2}-\d{2}$/;
  const today = dayKey(new Date());
  const from = url.searchParams.get("from") || today;
  const to = url.searchParams.get("to") || today;
  if (!re.test(from) || !re.test(to) || from > to) throw new HttpError(400, "period", "Période invalide (AAAA-MM-JJ, début ≤ fin).");
  const days = Math.round((Date.parse(to) - Date.parse(from)) / DAY) + 1;
  if (days > 731) throw new HttpError(400, "period", "Période limitée à deux ans.");
  const prevTo = new Date(Date.parse(from) - DAY).toISOString().slice(0, 10);
  const prevFrom = new Date(Date.parse(from) - days * DAY).toISOString().slice(0, 10);
  return { from, to, days, prevFrom, prevTo };
}

/**
 * Filtres communs (page, type de source, appareil) appliqués aux sessions : une session est retenue si l'un de ses
 * événements correspond (page) / si sa source ou son appareil correspond.
 */
function filterSql(f, p) {
  const where = [];
  if (f.page) { p.push(f.page); where.push(`session_id IN (SELECT session_id FROM analytics.events WHERE path = $${p.length})`); }
  if (f.source) { p.push(f.source); where.push(`source_type = $${p.length}`); }
  if (f.device) { p.push(f.device); where.push(`device = $${p.length}`); }
  return where.length ? `AND ${where.join(" AND ")}` : "";
}

async function kpis(from, to, f) {
  const p = [from, to];
  const extra = filterSql(f, p);
  const { rows } = await getPool().query(
    `WITH e AS (
       SELECT * FROM analytics.events
        WHERE occurred_at >= ($1::date AT TIME ZONE 'Europe/Paris') AND occurred_at < (($2::date + 1) AT TIME ZONE 'Europe/Paris') ${extra}
     ), s AS (
       SELECT session_id,
              count(*) FILTER (WHERE type = 'page_view') AS views,
              count(*) FILTER (WHERE type NOT IN ('page_view', 'engagement')) AS interactions,
              bool_or(type = 'form_submit') AS converted,
              bool_or(is_returning) AS was_returning,
              GREATEST(EXTRACT(EPOCH FROM max(occurred_at) - min(occurred_at)) * 1000, COALESCE(sum(duration_ms), 0)) AS span_ms
         FROM e GROUP BY session_id
     )
     SELECT (SELECT count(*) FROM s WHERE views > 0)::int AS visits,
            (SELECT count(DISTINCT (occurred_at AT TIME ZONE 'Europe/Paris')::date || visitor_day) FROM e)::int AS visitors,
            (SELECT count(*) FROM e WHERE type = 'page_view')::int AS pageviews,
            (SELECT count(*) FROM s WHERE views = 1 AND interactions = 0)::int AS bounces,
            (SELECT round(avg(span_ms))::int FROM s WHERE views > 0) AS avg_duration_ms,
            (SELECT count(*) FROM s WHERE converted)::int AS converted_visits,
            (SELECT count(*) FROM s WHERE was_returning IS TRUE)::int AS returning_visits,
            (SELECT count(*) FROM s WHERE was_returning IS FALSE)::int AS new_visits,
            (SELECT count(*) FROM e WHERE type = 'form_submit')::int AS form_submits`,
    p,
  );
  const k = rows[0];
  return {
    ...k,
    pages_per_visit: k.visits ? Math.round((k.pageviews / k.visits) * 100) / 100 : null,
    bounce_rate: k.visits ? Math.round((k.bounces / k.visits) * 1000) / 10 : null,
    conversion_rate: k.visits ? Math.round((k.converted_visits / k.visits) * 1000) / 10 : null,
  };
}

async function details(from, to, f) {
  const p = [from, to];
  const extra = filterSql(f, p);
  const base = `occurred_at >= ($1::date AT TIME ZONE 'Europe/Paris') AND occurred_at < (($2::date + 1) AT TIME ZONE 'Europe/Paris') ${extra}`;
  const q = (sql) => getPool().query(sql, p).then((r) => r.rows);
  const [series, pages, entries, exits, sources, campaigns, devices, browsers, oses, events, conversionsByPage, conversionsBySource, notFound, funnel] = await Promise.all([
    q(`SELECT (occurred_at AT TIME ZONE 'Europe/Paris')::date::text AS day, count(DISTINCT session_id) FILTER (WHERE type = 'page_view')::int AS visits,
              count(*) FILTER (WHERE type = 'page_view')::int AS pageviews, count(DISTINCT session_id) FILTER (WHERE type = 'form_submit')::int AS conversions
         FROM analytics.events WHERE ${base} GROUP BY 1 ORDER BY 1`),
    q(`SELECT path, page_type, count(*)::int AS views, count(DISTINCT session_id)::int AS visits,
              round(avg(duration_ms) FILTER (WHERE duration_ms IS NOT NULL))::int AS avg_ms
         FROM analytics.events WHERE ${base} AND type IN ('page_view', 'engagement') GROUP BY path, page_type ORDER BY views DESC LIMIT 50`),
    q(`SELECT path, count(*)::int AS visits FROM (SELECT DISTINCT ON (session_id) session_id, path FROM analytics.events WHERE ${base} AND type = 'page_view' ORDER BY session_id, occurred_at) x GROUP BY path ORDER BY visits DESC LIMIT 20`),
    q(`SELECT path, count(*)::int AS visits FROM (SELECT DISTINCT ON (session_id) session_id, path FROM analytics.events WHERE ${base} AND type = 'page_view' ORDER BY session_id, occurred_at DESC) x GROUP BY path ORDER BY visits DESC LIMIT 20`),
    q(`SELECT source_type, COALESCE(source_name, '') AS source_name, count(DISTINCT session_id)::int AS visits,
              count(DISTINCT session_id) FILTER (WHERE type = 'form_submit')::int AS conversions, count(*) FILTER (WHERE type = 'page_view')::int AS pageviews
         FROM analytics.events WHERE ${base} GROUP BY 1, 2 ORDER BY visits DESC LIMIT 50`),
    q(`SELECT COALESCE(utm_source, '') AS utm_source, COALESCE(utm_medium, '') AS utm_medium, COALESCE(utm_campaign, '') AS utm_campaign,
              count(DISTINCT session_id)::int AS visits, count(DISTINCT session_id) FILTER (WHERE type = 'form_submit')::int AS conversions
         FROM analytics.events WHERE ${base} AND source_type = 'campaign' GROUP BY 1, 2, 3 ORDER BY visits DESC LIMIT 50`),
    q(`SELECT device AS name, count(DISTINCT session_id)::int AS visits FROM analytics.events WHERE ${base} GROUP BY 1 ORDER BY 2 DESC`),
    q(`SELECT browser AS name, count(DISTINCT session_id)::int AS visits FROM analytics.events WHERE ${base} GROUP BY 1 ORDER BY 2 DESC`),
    q(`SELECT os AS name, count(DISTINCT session_id)::int AS visits FROM analytics.events WHERE ${base} GROUP BY 1 ORDER BY 2 DESC`),
    q(`SELECT type, COALESCE(page_type, '') AS page_type, COALESCE(item, '') AS item, COALESCE(label, '') AS label, COALESCE(target, '') AS target, count(*)::int AS n
         FROM analytics.events WHERE ${base} AND type NOT IN ('page_view', 'engagement') GROUP BY 1, 2, 3, 4, 5 ORDER BY n DESC LIMIT 100`),
    q(`SELECT path, count(*)::int AS conversions FROM analytics.events WHERE ${base} AND type = 'form_submit' GROUP BY 1 ORDER BY 2 DESC LIMIT 20`),
    q(`SELECT s.source_type, count(*)::int AS conversions FROM (SELECT DISTINCT session_id, source_type FROM analytics.events WHERE ${base} AND type = 'form_submit') s GROUP BY 1 ORDER BY 2 DESC`),
    q(`SELECT path, count(*)::int AS views FROM analytics.events WHERE ${base} AND page_type = 'not_found' AND type = 'page_view' GROUP BY 1 ORDER BY 2 DESC LIMIT 20`),
    q(`SELECT count(DISTINCT session_id) FILTER (WHERE type = 'page_view')::int AS visits,
              count(DISTINCT session_id) FILTER (WHERE type = 'page_view' AND path = '/contact')::int AS contact_page,
              count(DISTINCT session_id) FILTER (WHERE type = 'form_start')::int AS form_start,
              count(DISTINCT session_id) FILTER (WHERE type = 'form_submit')::int AS form_submit
         FROM analytics.events WHERE ${base}`),
  ]);
  const views = (type) => getPool().query(`SELECT item, count(*)::int AS views, count(DISTINCT session_id)::int AS visits FROM analytics.events WHERE ${base} AND type = 'page_view' AND page_type = '${type}' AND item IS NOT NULL GROUP BY 1 ORDER BY 2 DESC LIMIT 30`, p).then((r) => r.rows);
  const [services, saas, formations, realisations] = await Promise.all(["service", "saas", "formation", "realisation"].map(views));
  return { series, pages, entries, exits, sources, campaigns, devices, browsers, oses, events, conversionsByPage, conversionsBySource, notFound, funnel: funnel[0], items: { services, saas, formations, realisations } };
}

/** Demandes réellement enregistrées sur la période (source de vérité des conversions), par sujet. */
async function requests(from, to) {
  const { rows } = await getPool().query(
    `SELECT subject, COALESCE(subject_group, '') AS subject_group, count(*)::int AS n FROM site.contact_submissions
      WHERE created_at >= ($1::date AT TIME ZONE 'Europe/Paris') AND created_at < (($2::date + 1) AT TIME ZONE 'Europe/Paris')
      GROUP BY 1, 2 ORDER BY n DESC`,
    [from, to],
  );
  return { total: rows.reduce((n, r) => n + r.n, 0), bySubject: rows };
}

export async function analyticsReport(url) {
  const f = { page: url.searchParams.get("page") || null, source: url.searchParams.get("source") || null, device: url.searchParams.get("device") || null };
  if (f.source && !["direct", "search", "social", "referral", "campaign", "unknown", "internal"].includes(f.source)) throw new HttpError(400, "source", "Source inconnue.");
  if (f.device && !["desktop", "mobile", "tablet", "unknown"].includes(f.device)) throw new HttpError(400, "device", "Appareil inconnu.");
  const period = parsePeriod(url);
  const feats = await features();
  if (!feats.analytics) return { available: false, period };
  const [current, previous, detail, req, req0, rejections, first] = await Promise.all([
    kpis(period.from, period.to, f), kpis(period.prevFrom, period.prevTo, f), details(period.from, period.to, f),
    requests(period.from, period.to), requests(period.prevFrom, period.prevTo),
    getPool().query("SELECT reason, sum(count)::int AS n FROM analytics.rejections WHERE day BETWEEN $1 AND $2 GROUP BY 1 ORDER BY 2 DESC", [period.from, period.to]).then((r) => r.rows),
    getPool().query("SELECT min(occurred_at) AS first FROM analytics.events").then((r) => r.rows[0].first),
  ]);
  return { available: true, period, filters: f, current, previous, ...detail, requests: req, previousRequests: req0, rejections, collecting: config.analytics.collect, first_event_at: first };
}

export async function handleAnalyticsAdmin(req, res, url, ctx) {
  const body = await analyticsReport(url);
  send(res, 200, { data: body }, { "X-Robots-Tag": "noindex", "X-Request-Id": ctx.correlationId });
}
