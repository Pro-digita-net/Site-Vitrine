import React, { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { AlertOctagon, AlertTriangle, CheckCircle2, ChevronDown, ChevronRight, Info, Play, RefreshCw, Search } from "lucide-react";
import { SITE_PAGES } from "../../../../shared/siteContent.js";
import { api, cms, formatDate } from "../api.js";
import { useMe } from "../context.js";
import { Badge, Button, Empty, Notice, Spinner, useAction, useLoad } from "../ui.jsx";
import { baseOf } from "./Catalog.jsx";

const SEVERITY = { critical: ["danger", "Critique", AlertOctagon], warning: ["warning", "Avertissement", AlertTriangle], info: ["neutral", "Recommandation", Info] };
const CATEGORIES = { indexation: "Indexation", contenu: "Contenu et titres", technique: "Technique", liens: "Liens", partage: "Partage social", donnees: "Données structurées", accessibilite: "Accessibilité", mobile: "Mobile", performance: "Performance" };
const issueKey = (path, i) => `${path}|${i.code}`;
const plural = (n, one, many) => `${n} ${n > 1 ? many : one}`;
const scoreTone = (s) => (s === null || s === undefined ? "muted" : s >= 85 ? "success" : s >= 60 ? "warning" : "danger");

/** Lien vers l'écran qui corrige l'anomalie (page, fiche, médiathèque), quand il existe. */
function fixLink(path, issue, entries) {
  const page = SITE_PAGES.find((p) => p.path === path && !p.slug.endsWith("-detail"));
  const m = /^\/(expertises|formations|solutions|realisations)\/([^/]+)$/.exec(path);
  const collection = m ? { expertises: "services", formations: "formations", solutions: "saas", realisations: "realisations" }[m[1]] : null;
  const entry = collection ? entries?.[collection]?.find((e) => e.slug === m[2]) : null;
  const editable = ["title", "title_length", "title_duplicate", "description", "description_length", "description_duplicate", "thin", "h1", "open_graph", "duplicate_content"];
  if (issue.code === "img_alt") return { to: "/medias", label: "Médiathèque" };
  if (issue.code === "sitemap_missing" || issue.code === "http") return entry ? { to: `${baseOf(collection)}/${collection}/${entry.id}`, label: "Fiche" } : null;
  if (!editable.includes(issue.code)) return null;
  if (page) return { to: `/pages/${page.slug}`, label: "Page" };
  if (entry) return { to: `${baseOf(collection)}/${collection}/${entry.id}`, label: "Fiche" };
  return null;
}

export default function SeoAudit() {
  const me = useMe();
  const [busy, run] = useAction();
  const list = useLoad(() => api("/api/v1/admin/seo/audits").then((r) => r.raw), []);
  const entries = useLoad(() => Promise.all(["services", "formations", "saas", "realisations"].map((c) => cms.entries(c))).then(([services, formations, saas, realisations]) => ({ services, formations, saas, realisations })), []);
  const [selected, setSelected] = useState(null);
  const [compareWith, setCompareWith] = useState("");
  const [scope, setScope] = useState("site");
  const [path, setPath] = useState("/");
  const [baseUrl, setBaseUrl] = useState("");
  const audits = list.data?.data ?? [];
  const running = audits.find((a) => a.status === "running");

  // Suivi d'une analyse en cours (actualisation toutes les 2 s).
  useEffect(() => {
    if (!running) return undefined;
    const t = setInterval(() => list.reload(), 2000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running?.id]);
  useEffect(() => {
    if (!selected && audits.length) setSelected(audits.find((a) => a.status === "done")?.id ?? null);
  }, [audits, selected]);

  const paths = useMemo(() => {
    const out = SITE_PAGES.filter((p) => !p.slug.endsWith("-detail") && p.slug !== "page-introuvable").map((p) => p.path);
    const e = entries.data;
    if (e) for (const [c, prefix] of [["services", "/expertises"], ["formations", "/formations"], ["saas", "/solutions"], ["realisations", "/realisations"]]) for (const x of e[c]) if (x.published_revision_id) out.push(`${prefix}/${x.slug}`);
    return [...new Set(out)];
  }, [entries.data]);

  const launch = async (s = scope, p = path) => {
    const res = await run("launch", () => api("/api/v1/admin/seo/audits", { method: "POST", body: { scope: s, ...(s === "page" ? { path: p } : {}), ...(baseUrl ? { base_url: baseUrl } : {}) } }), "Analyse lancée.");
    if (res) { setSelected(res.data.id); list.reload(); }
  };

  if (list.error) return <Notice tone="error" title="Audit indisponible">{list.error.message}</Notice>;
  if (list.loading && !list.data) return <Spinner />;
  if (!list.data.available) return <Notice tone="info" title="Migration 004 requise">L’historique des audits est conservé en base : l’audit s’active dès que la base dispose du schéma « seo » (migration 004).</Notice>;

  return (
    <>
      <section className="a-card">
        <header className="a-card-head"><h2>Lancer une analyse</h2>{running && <Badge tone="warning">Analyse en cours…</Badge>}</header>
        <div className="a-toolbar">
          <select className="a-input" value={scope} onChange={(e) => setScope(e.target.value)} aria-label="Portée de l’analyse">
            <option value="site">Tout le site (sitemap + liens internes)</option>
            <option value="page">Une page</option>
          </select>
          {scope === "page" && <select className="a-input" value={path} onChange={(e) => setPath(e.target.value)} aria-label="Page à analyser">{paths.map((p) => <option key={p}>{p}</option>)}</select>}
          {(list.data.base_urls ?? []).length > 1 && <select className="a-input" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} aria-label="Site analysé">{list.data.base_urls.map((u, i) => <option key={u} value={i ? u : ""}>{u}</option>)}</select>}
          {me.can("cms.write") && <Button icon={Play} onClick={() => launch()} busy={busy === "launch" || Boolean(running)} disabled={Boolean(running)}>Analyser</Button>}
        </div>
        <p className="a-hint">Analyse réelle des pages telles que servies à un moteur de recherche (site : {list.data.base_urls?.[0]}). Score interne documenté ci-dessous : ce n’est pas une note de Google, et aucune donnée de positionnement n’est affichée.</p>
      </section>

      {audits.length === 0 ? <Empty icon={Search} title="Aucune analyse pour le moment">Lancez une première analyse du site.</Empty> : (
        <section className="a-card">
          <header className="a-card-head"><h2>Historique des analyses</h2><Button variant="ghost" size="sm" icon={RefreshCw} onClick={list.reload}>Actualiser</Button></header>
          <div className="a-table-wrap">
            <table className="a-table is-clickable">
              <thead><tr><th>Date</th><th>Portée</th><th className="is-num">Score</th><th className="is-num">Pages</th><th className="is-num">Critiques</th><th className="is-num">Avertissements</th><th>État</th></tr></thead>
              <tbody>
                {audits.map((a) => (
                  <tr key={a.id} className={selected === a.id ? "is-selected" : ""} onClick={() => a.status === "done" && setSelected(a.id)}>
                    <td>{formatDate(a.started_at)}</td>
                    <td>{a.scope === "site" ? "Site complet" : a.target}<small className="a-sub">{a.base_url}</small></td>
                    <td className="is-num">{a.score !== null ? <Badge tone={scoreTone(a.score)}>{a.score}/100</Badge> : "—"}</td>
                    <td className="is-num">{a.pages ?? "—"}</td>
                    <td className="is-num">{a.counts?.critical ?? "—"}</td>
                    <td className="is-num">{a.counts?.warning ?? "—"}</td>
                    <td>{a.status === "done" ? <Badge tone="success">Terminée</Badge> : a.status === "running" ? <Badge tone="warning">En cours</Badge> : <Badge tone="danger" title={a.error}>Échec</Badge>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {selected && <AuditResult key={`${selected}-${audits.find((a) => a.id === selected)?.status ?? ""}`} id={selected} audits={audits} compareWith={compareWith} setCompareWith={setCompareWith} entries={entries.data} onRelaunch={(p) => launch(p ? "page" : "site", p)} canRun={me.can("cms.write") && !running} />}

      <details className="a-card a-method">
        <summary><Info size={16} aria-hidden="true" /> Méthode et score</summary>
        <ul>
          <li>Chaque page analysée part de 100 points : <strong>−20</strong> par anomalie critique, <strong>−6</strong> par avertissement, <strong>−1</strong> par recommandation (minimum 0).</li>
          <li>Score global : moyenne des pages, diminuée de 5 points par anomalie critique et 2 par avertissement propres au site (robots.txt, sitemap).</li>
          <li>Contrôles : statut HTTP et redirections, indexation (robots.txt, noindex, sitemap), titre, méta-description, hiérarchie H1–H6, contenu court ou dupliqué, URL canonique, Open Graph et carte de partage, données structurées, liens internes et externes cassés, textes alternatifs, langue, intitulés des liens et boutons, balise viewport et zoom mobile, temps de réponse serveur, compression et poids du HTML.</li>
          <li>Limites : le HTML est analysé tel que servi (sans exécuter JavaScript) ; les liens externes refusant les robots (401, 403, 429) sont considérés comme non vérifiables, pas cassés.</li>
        </ul>
      </details>
    </>
  );
}

function AuditResult({ id, audits, compareWith, setCompareWith, entries, onRelaunch, canRun }) {
  const { data, loading, error } = useLoad(() => api(`/api/v1/admin/seo/audits/${id}`).then((r) => r.data), [id]);
  const other = useLoad(() => (compareWith ? api(`/api/v1/admin/seo/audits/${compareWith}`).then((r) => r.data) : Promise.resolve(null)), [compareWith]);
  const [filters, setFilters] = useState({ page: "", category: "", severity: "", status: "issues" });
  const [open, setOpen] = useState({});
  if (error) return <Notice tone="error">{error.message}</Notice>;
  if (loading || !data) return <Spinner />;
  if (data.status === "running") return <Notice tone="info" title="Analyse en cours">Les résultats s’afficheront automatiquement à la fin de l’analyse.</Notice>;
  if (data.status === "failed") return <Notice tone="error" title="Analyse en échec">{data.error}</Notice>;
  const site = data.site_issues ?? { issues: [], passed: [] };
  const pages = data.results.filter((r) => !filters.page || r.path === filters.page);
  const keep = (i) => (!filters.category || i.category === filters.category) && (!filters.severity || i.severity === filters.severity);
  const previous = other.data;
  const prevPages = Object.fromEntries((previous?.results ?? []).map((r) => [r.path, r]));
  const prevKeys = new Set((previous?.results ?? []).flatMap((r) => r.issues.map((i) => issueKey(r.path, i))));
  const curKeys = new Set(data.results.flatMap((r) => r.issues.map((i) => issueKey(r.path, i))));
  const resolved = previous ? previous.results.flatMap((r) => r.issues.filter((i) => !curKeys.has(issueKey(r.path, i)) && data.results.some((x) => x.path === r.path)).map((i) => ({ ...i, path: r.path }))) : [];
  const fresh = previous ? data.results.flatMap((r) => r.issues.filter((i) => !prevKeys.has(issueKey(r.path, i)) && prevPages[r.path]).map((i) => ({ ...i, path: r.path }))) : [];
  const candidates = audits.filter((a) => a.id !== id && a.status === "done");
  const duration = data.finished_at ? Math.round((Date.parse(data.finished_at) - Date.parse(data.started_at)) / 1000) : null;

  return (
    <>
      <section className="a-card a-audit-summary">
        <div className={`a-score is-${scoreTone(data.score)}`}><strong>{data.score ?? "—"}</strong><span>/ 100</span></div>
        <dl className="a-dl is-compact">
          <dt>Analyse</dt><dd>{formatDate(data.started_at)}{duration !== null ? ` · ${duration} s` : ""} · {data.scope === "site" ? "site complet" : data.target}</dd>
          <dt>Pages analysées</dt><dd>{data.pages}</dd>
          <dt>Anomalies</dt><dd><Badge tone="danger">{plural(data.counts?.critical ?? 0, "critique", "critiques")}</Badge> <Badge tone="warning">{plural(data.counts?.warning ?? 0, "avertissement", "avertissements")}</Badge> <Badge>{plural(data.counts?.info ?? 0, "recommandation", "recommandations")}</Badge></dd>
          <dt>Conformes</dt><dd><Badge tone="success">{plural(data.counts?.passed ?? 0, "contrôle réussi", "contrôles réussis")}</Badge></dd>
        </dl>
        <div className="a-audit-actions">
          <label className="a-inline-field">Comparer avec
            <select className="a-input" value={compareWith} onChange={(e) => setCompareWith(e.target.value)}>
              <option value="">—</option>
              {candidates.map((a) => <option key={a.id} value={a.id}>{formatDate(a.started_at)} ({a.score}/100)</option>)}
            </select>
          </label>
          {canRun && <Button variant="ghost" icon={RefreshCw} onClick={() => onRelaunch(data.scope === "page" ? data.target : null)}>Relancer</Button>}
        </div>
      </section>

      {previous && (
        <section className="a-card">
          <header className="a-card-head"><h2>Évolution depuis le {formatDate(previous.started_at)}</h2><Badge tone={data.score >= previous.score ? "success" : "danger"}>{data.score - previous.score >= 0 ? "+" : ""}{data.score - previous.score} points</Badge></header>
          <div className="a-grid-2">
            <div><h3 className="a-subhead">Corrigées ({resolved.length})</h3>{resolved.length ? <ul className="a-issue-list">{resolved.slice(0, 50).map((i, k) => <li key={k}><CheckCircle2 size={14} className="a-ok" /> <code>{i.path}</code> {i.message}</li>)}</ul> : <p className="a-hint">Aucune.</p>}</div>
            <div><h3 className="a-subhead">Nouvelles ({fresh.length})</h3>{fresh.length ? <ul className="a-issue-list">{fresh.slice(0, 50).map((i, k) => <li key={k}><AlertTriangle size={14} className="a-warn" /> <code>{i.path}</code> {i.message}</li>)}</ul> : <p className="a-hint">Aucune.</p>}</div>
          </div>
        </section>
      )}

      {(site.issues.length > 0 || site.passed.length > 0) && (
        <section className="a-card">
          <header className="a-card-head"><h2>Contrôles du site (robots.txt, sitemap)</h2></header>
          <IssueList issues={site.issues.filter(keep)} passed={filters.status === "passed" ? site.passed : []} />
        </section>
      )}

      <div className="a-toolbar" role="group" aria-label="Filtres des résultats">
        <select className="a-input" value={filters.page} onChange={(e) => setFilters((f) => ({ ...f, page: e.target.value }))} aria-label="Page"><option value="">Toutes les pages</option>{data.results.map((r) => <option key={r.path}>{r.path}</option>)}</select>
        <select className="a-input" value={filters.category} onChange={(e) => setFilters((f) => ({ ...f, category: e.target.value }))} aria-label="Catégorie"><option value="">Toutes les catégories</option>{Object.entries(CATEGORIES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
        <select className="a-input" value={filters.severity} onChange={(e) => setFilters((f) => ({ ...f, severity: e.target.value }))} aria-label="Gravité"><option value="">Toutes les gravités</option>{Object.entries(SEVERITY).map(([k, [, l]]) => <option key={k} value={k}>{l}</option>)}</select>
        <select className="a-input" value={filters.status} onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value }))} aria-label="Statut"><option value="issues">Anomalies</option><option value="passed">Éléments conformes</option><option value="all">Tout</option></select>
      </div>

      <section className="a-card">
        <header className="a-card-head"><h2>Résultats par page</h2></header>
        <ul className="a-audit-pages">
          {pages.map((r) => {
            const issues = r.issues.filter(keep);
            const count = (s) => r.issues.filter((i) => i.severity === s).length;
            const isOpen = open[r.path] ?? (filters.page === r.path);
            const prev = prevPages[r.path];
            return (
              <li key={r.path}>
                <button type="button" className="a-audit-row" aria-expanded={isOpen} onClick={() => setOpen((o) => ({ ...o, [r.path]: !isOpen }))}>
                  {isOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                  <Badge tone={scoreTone(r.score)}>{r.score}</Badge>
                  <span className="a-audit-path"><strong>{r.path}</strong><small>{r.metrics?.title || `HTTP ${r.status_code}`}</small></span>
                  {prev && prev.score !== r.score && <span className={`a-delta ${r.score > prev.score ? "is-up" : "is-down"}`}>{r.score > prev.score ? "+" : ""}{r.score - prev.score}</span>}
                  <span className="a-audit-counts">{count("critical") > 0 && <Badge tone="danger">{count("critical")}</Badge>}{count("warning") > 0 && <Badge tone="warning">{count("warning")}</Badge>}{count("info") > 0 && <Badge>{count("info")}</Badge>}</span>
                </button>
                {isOpen && (
                  <div className="a-audit-detail">
                    <p className="a-meta">HTTP {r.status_code} · réponse {r.metrics?.ttfb_ms ?? "—"} ms · {Math.round((r.metrics?.bytes ?? 0) / 1024)} Ko{r.metrics?.compressed ? " compressés" : ""} · {r.metrics?.links ?? 0} liens · {r.metrics?.images ?? 0} images · {r.metrics?.words ?? 0} mots{canRun ? " · " : ""}{canRun && <button type="button" className="a-link" onClick={() => onRelaunch(r.path)}>Analyser à nouveau cette page</button>}</p>
                    <IssueList issues={filters.status === "passed" ? [] : issues} passed={filters.status === "issues" ? [] : r.passed.filter((p) => !filters.category || p.category === filters.category)} fix={(i) => fixLink(r.path, i, entries)} />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </section>
    </>
  );
}

function IssueList({ issues, passed = [], fix = () => null }) {
  if (!issues.length && !passed.length) return <p className="a-hint">Rien à afficher avec ces filtres.</p>;
  return (
    <ul className="a-issue-list">
      {issues.map((i, k) => {
        const [tone, label, Icon] = SEVERITY[i.severity];
        const link = fix(i);
        return (
          <li key={`i${k}`} className={`is-${tone}`}>
            <Icon size={16} aria-hidden="true" />
            <div>
              <strong>{i.message}</strong> <Badge tone={tone}>{label}</Badge> <small className="a-meta">{CATEGORIES[i.category] ?? i.category}</small>
              {i.detail && <p className="a-issue-detail">{i.detail}</p>}
              <p className="a-hint">À faire : {i.recommendation}{link?.to && <> · <Link to={link.to}>Corriger ({link.label})</Link></>}</p>
            </div>
          </li>
        );
      })}
      {passed.map((p, k) => (
        <li key={`p${k}`} className="is-success"><CheckCircle2 size={16} aria-hidden="true" /><div><strong>{p.message}</strong> <small className="a-meta">{CATEGORIES[p.category] ?? p.category}</small></div></li>
      ))}
    </ul>
  );
}
