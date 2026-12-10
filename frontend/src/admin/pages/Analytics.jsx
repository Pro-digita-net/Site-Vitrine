import React, { useMemo, useState } from "react";
import { BarChart3, Download, Info } from "lucide-react";
import { api } from "../api.js";
import { Badge, Button, Empty, Notice, PageHeader, Spinner, useLoad } from "../ui.jsx";
import { BarList, DataTable, Delta, LineChart, fillDays, fmt, fmtDuration } from "../charts.jsx";

const paris = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(d);
const shift = (iso, days) => new Date(Date.parse(`${iso}T12:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
function preset(key) {
  const today = paris(new Date());
  switch (key) {
    case "today": return [today, today];
    case "yesterday": return [shift(today, -1), shift(today, -1)];
    case "7d": return [shift(today, -6), today];
    case "90d": return [shift(today, -89), today];
    case "month": return [`${today.slice(0, 8)}01`, today];
    case "year": return [`${today.slice(0, 4)}-01-01`, today];
    default: return [shift(today, -29), today];
  }
}
const PRESETS = [["today", "Aujourd’hui"], ["yesterday", "Hier"], ["7d", "7 derniers jours"], ["30d", "30 derniers jours"], ["90d", "90 derniers jours"], ["month", "Mois en cours"], ["year", "Année en cours"], ["custom", "Personnalisée"]];
const SOURCES = { direct: "Accès direct", search: "Moteurs de recherche", social: "Réseaux sociaux", referral: "Sites référents", campaign: "Campagnes (UTM)", unknown: "Source inconnue", internal: "Navigation interne" };
const DEVICES = { desktop: "Ordinateur", mobile: "Mobile", tablet: "Tablette", unknown: "Inconnu" };
const EVENTS = { cta_click: "Clic sur un appel à l’action", contact_click: "Clic sur un lien de contact", outbound_click: "Clic vers un site externe", download: "Téléchargement", form_start: "Début de saisie du formulaire", form_submit: "Demande envoyée (formulaire)", form_error: "Erreur au formulaire" };
const REJECTIONS = { robot: "Robots identifiés", automated: "Navigateurs automatisés", development: "Postes de développement", origin: "Origine non autorisée", invalid: "Événements invalides", rate_limited: "Excès d’envois", storage_error: "Erreur d’enregistrement" };
const METRICS = [["visits", "Visites"], ["pageviews", "Pages vues"], ["conversions", "Visites avec demande"]];

export default function Analytics() {
  const [range, setRange] = useState("30d");
  const [custom, setCustom] = useState(() => preset("30d"));
  const [compare, setCompare] = useState(true);
  const [filters, setFilters] = useState({ page: "", source: "", device: "" });
  const [metric, setMetric] = useState("visits");
  const [from, to] = range === "custom" ? custom : preset(range);
  const query = new URLSearchParams({ from, to, ...Object.fromEntries(Object.entries(filters).filter(([, v]) => v)) }).toString();
  const { data, loading, error, reload } = useLoad(() => api(`/api/v1/admin/analytics?${query}`).then((r) => r.data), [query]);
  const series = useMemo(() => (data?.available ? fillDays(data.series, from, to, metric) : []), [data, from, to, metric]);
  const c = data?.current;
  const p = compare ? data?.previous : null;
  const hasData = Boolean(c && (c.pageviews > 0 || c.visits > 0));

  const exportAll = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `statistiques-${from}-${to}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <>
      <PageHeader
        eyebrow="Audience"
        title="Statistiques du site"
        subtitle="Mesure interne du site public, sans cookie ni service externe. Les indicateurs marqués « estimé » reposent sur une méthode documentée en bas de page."
        actions={data?.available && <Button variant="ghost" icon={Download} onClick={exportAll}>Exporter (JSON)</Button>}
      />
      <div className="a-toolbar" role="group" aria-label="Période et filtres">
        <select className="a-input" value={range} onChange={(e) => { const v = e.target.value; if (v === "custom") setCustom([from, to]); setRange(v); }} aria-label="Période">
          {PRESETS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        {range === "custom" && <>
          <label className="a-inline-field">Du <input className="a-input" type="date" value={custom[0]} max={custom[1]} onChange={(e) => setCustom([e.target.value, custom[1]])} /></label>
          <label className="a-inline-field">au <input className="a-input" type="date" value={custom[1]} min={custom[0]} onChange={(e) => setCustom([custom[0], e.target.value])} /></label>
        </>}
        <select className="a-input" value={filters.source} onChange={(e) => setFilters((f) => ({ ...f, source: e.target.value }))} aria-label="Source de trafic">
          <option value="">Toutes les sources</option>
          {Object.entries(SOURCES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <select className="a-input" value={filters.device} onChange={(e) => setFilters((f) => ({ ...f, device: e.target.value }))} aria-label="Appareil">
          <option value="">Tous les appareils</option>
          {Object.entries(DEVICES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select>
        <select className="a-input" value={filters.page} onChange={(e) => setFilters((f) => ({ ...f, page: e.target.value }))} aria-label="Page">
          <option value="">Toutes les pages</option>
          {filters.page && !(data?.pages ?? []).some((r) => r.path === filters.page) && <option value={filters.page}>{filters.page}</option>}
          {(data?.pages ?? []).map((r) => <option key={r.path} value={r.path}>{r.path}</option>)}
        </select>
        <label className="a-check"><input type="checkbox" checked={compare} onChange={(e) => setCompare(e.target.checked)} /> Comparer à la période précédente</label>
        <Button variant="ghost" size="sm" onClick={reload} busy={loading && Boolean(data)}>Actualiser</Button>
      </div>
      {error && <Notice tone="error" title="Statistiques indisponibles">{error.message}</Notice>}
      {loading && !data && <Spinner />}
      {data && !data.available && <Notice tone="info" title="Migration 004 requise">Les statistiques s’activent dès que la base dispose du schéma « analytics » (migration 004).</Notice>}
      {data?.available && (
        <>
          {!data.collecting && <Notice tone="info">Ce service ne collecte pas (poste de développement) : vos consultations locales ne sont pas comptées. Les statistiques affichées sont celles du site public.</Notice>}
          <p className="a-meta">Du {new Date(`${from}T12:00:00Z`).toLocaleDateString("fr-FR")} au {new Date(`${to}T12:00:00Z`).toLocaleDateString("fr-FR")}{compare ? ` · comparé au ${new Date(`${data.period.prevFrom}T12:00:00Z`).toLocaleDateString("fr-FR")} – ${new Date(`${data.period.prevTo}T12:00:00Z`).toLocaleDateString("fr-FR")}` : ""}{data.first_event_at ? ` · mesure active depuis le ${new Date(data.first_event_at).toLocaleDateString("fr-FR")}` : ""}</p>
          <section className="a-kpis" aria-label="Indicateurs clés">
            <Kpi label="Visites" value={fmt(c.visits)} delta={<Delta now={c.visits} before={p?.visits} />} />
            <Kpi label="Visiteurs uniques" estimate value={fmt(c.visitors)} delta={<Delta now={c.visitors} before={p?.visitors} />} />
            <Kpi label="Pages vues" value={fmt(c.pageviews)} delta={<Delta now={c.pageviews} before={p?.pageviews} />} hint={c.pages_per_visit ? `${String(c.pages_per_visit).replace(".", ",")} pages par visite` : null} />
            <Kpi label="Durée moyenne d’une visite" estimate value={fmtDuration(c.avg_duration_ms)} delta={<Delta now={c.avg_duration_ms} before={p?.avg_duration_ms} />} />
            <Kpi label="Taux de rebond" estimate value={c.bounce_rate === null ? "—" : `${String(c.bounce_rate).replace(".", ",")} %`} delta={<Delta now={c.bounce_rate} before={p?.bounce_rate} inverse />} />
            <Kpi label="Demandes de contact" value={fmt(data.requests.total)} delta={<Delta now={data.requests.total} before={compare ? data.previousRequests.total : null} />} hint="Enregistrées en base (mesuré)" />
            <Kpi label="Taux de conversion" value={c.conversion_rate === null ? "—" : `${String(c.conversion_rate).replace(".", ",")} %`} delta={<Delta now={c.conversion_rate} before={p?.conversion_rate} />} hint="Visites avec une demande envoyée" />
            <Kpi label="Nouveaux / récurrents" estimate value={`${fmt(c.new_visits)} / ${fmt(c.returning_visits)}`} />
          </section>

          {!hasData ? (
            <Empty icon={BarChart3} title="Aucune visite mesurée sur la période">La mesure enregistre les visites du site public dès sa mise en ligne. Les demandes de contact ci-dessous proviennent de la base, indépendamment de la mesure.</Empty>
          ) : (
            <section className="a-card">
              <header className="a-card-head">
                <h2>Évolution</h2>
                <div className="a-segmented" role="group" aria-label="Indicateur affiché">
                  {METRICS.map(([k, l]) => <button key={k} type="button" className={metric === k ? "is-active" : ""} aria-pressed={metric === k} onClick={() => setMetric(k)}>{l}</button>)}
                </div>
              </header>
              <LineChart points={series} label={METRICS.find(([k]) => k === metric)[1]} />
            </section>
          )}

          {hasData && <>
            <DataTable title="Pages les plus consultées" csv={`pages-${from}-${to}`} rows={data.pages}
              columns={[["path", "Page"], ["views", "Vues", "num"], ["visits", "Visites", "num"], ["avg_ms", "Temps moyen (estimé)", "num", "avg_ms", (r) => fmtDuration(r.avg_ms)]]} />
            <div className="a-grid-2">
              <DataTable title="Pages d’entrée" csv={`entrees-${from}-${to}`} rows={data.entries} columns={[["path", "Page"], ["visits", "Visites", "num"]]} />
              <DataTable title="Pages de sortie" csv={`sorties-${from}-${to}`} rows={data.exits} columns={[["path", "Page"], ["visits", "Visites", "num"]]} />
            </div>
            <div className="a-grid-2">
              <section className="a-card">
                <header className="a-card-head"><h2>Sources de trafic</h2></header>
                <BarList rows={groupSum(data.sources, (r) => SOURCES[r.source_type] ?? r.source_type, "visits")} />
              </section>
              <DataTable title="Détail des sources" csv={`sources-${from}-${to}`} rows={data.sources}
                columns={[[(r) => SOURCES[r.source_type] ?? r.source_type, "Type", null, "source_type"], [(r) => r.source_name || (r.source_type === "direct" ? "—" : "Non identifiée"), "Source", null, "source_name"], ["visits", "Visites", "num"], ["conversions", "Demandes", "num"], [(r) => (r.visits ? `${Math.round((r.conversions / r.visits) * 1000) / 10} %` : "—"), "Conversion", "num", "conversions"]]} />
            </div>
            <DataTable title="Campagnes (paramètres UTM)" csv={`campagnes-${from}-${to}`} rows={data.campaigns} empty="Aucune visite issue d’un lien de campagne (utm_source, utm_medium, utm_campaign)."
              columns={[["utm_source", "Source"], ["utm_medium", "Support"], ["utm_campaign", "Campagne"], ["visits", "Visites", "num"], ["conversions", "Demandes", "num"]]} />
            <div className="a-grid-3">
              <section className="a-card"><header className="a-card-head"><h2>Appareils</h2></header><BarList rows={data.devices.map((r) => ({ label: DEVICES[r.name] ?? r.name, value: r.visits }))} /></section>
              <section className="a-card"><header className="a-card-head"><h2>Navigateurs</h2></header><BarList rows={data.browsers.map((r) => ({ label: r.name, value: r.visits }))} /></section>
              <section className="a-card"><header className="a-card-head"><h2>Systèmes</h2></header><BarList rows={data.oses.map((r) => ({ label: r.name, value: r.visits }))} /></section>
            </div>
            <DataTable title="Interactions" csv={`interactions-${from}-${to}`} rows={data.events} empty="Aucune interaction enregistrée."
              columns={[[(r) => EVENTS[r.type] ?? r.type, "Événement", null, "type"], [(r) => r.label || r.target || "—", "Élément", null, "label"], ["page_type", "Type de page"], ["n", "Nombre", "num"]]} />
            <div className="a-grid-2">
              {[["services", "Consultations des expertises"], ["formations", "Consultations des formations"], ["saas", "Consultations des logiciels"], ["realisations", "Consultations des réalisations"]].map(([k, t]) => (
                <DataTable key={k} title={t} csv={`${k}-${from}-${to}`} rows={data.items[k]} columns={[["item", "Fiche"], ["views", "Vues", "num"], ["visits", "Visites", "num"]]} />
              ))}
            </div>
          </>}

          <section className="a-card">
            <header className="a-card-head"><h2>Parcours de conversion</h2></header>
            {hasData ? <BarList valueLabel="visites" rows={[
              { label: "Visites", value: data.funnel.visits },
              { label: "Page contact consultée", value: data.funnel.contact_page },
              { label: "Formulaire commencé", value: data.funnel.form_start },
              { label: "Demande envoyée", value: data.funnel.form_submit },
            ]} /> : <p className="a-hint">Disponible dès que des visites sont mesurées.</p>}
          </section>
          <div className="a-grid-2">
            <DataTable title="Demandes par sujet (mesuré en base)" csv={`demandes-sujets-${from}-${to}`} rows={data.requests.bySubject} empty="Aucune demande sur la période."
              columns={[["subject", "Sujet"], ["subject_group", "Famille"], ["n", "Demandes", "num"]]} />
            <DataTable title="Demandes par page et par source" csv={`conversions-${from}-${to}`} rows={[...data.conversionsByPage.map((r) => ({ kind: "Page", name: r.path, n: r.conversions })), ...data.conversionsBySource.map((r) => ({ kind: "Source", name: SOURCES[r.source_type] ?? r.source_type, n: r.conversions }))]}
              empty="Attribution disponible quand une demande est envoyée pendant une visite mesurée." columns={[["kind", "Par"], ["name", "Valeur"], ["n", "Demandes", "num"]]} />
          </div>
          <div className="a-grid-2">
            <DataTable title="Erreurs de navigation (pages introuvables)" csv={`erreurs-404-${from}-${to}`} rows={data.notFound} empty="Aucune page introuvable consultée." columns={[["path", "Adresse demandée"], ["views", "Vues", "num"]]} />
            <DataTable title="Fiabilité de la collecte (événements écartés)" csv={`ecartes-${from}-${to}`} rows={data.rejections.map((r) => ({ ...r, label: REJECTIONS[r.reason] ?? r.reason }))} empty="Aucun événement écarté."
              columns={[["label", "Motif", null, "reason"], ["n", "Événements", "num"]]} />
          </div>
          <details className="a-card a-method">
            <summary><Info size={16} aria-hidden="true" /> Méthode de calcul</summary>
            <ul>
              <li><strong>Visite</strong> : session d’un onglet (identifiant aléatoire en mémoire de session, sans cookie), comptée si au moins une page est vue. <Badge>mesuré</Badge></li>
              <li><strong>Visiteurs uniques</strong> : somme, jour par jour, des empreintes journalières non réversibles (adresse IP + type d’appareil, clé tournante quotidienne, rien n’est conservé). Une même personne revenue deux jours compte deux fois. <Badge tone="warning">estimé</Badge></li>
              <li><strong>Durée moyenne</strong> : temps entre le premier et le dernier événement de la visite, ou temps de lecture mesuré s’il est plus long. <Badge tone="warning">estimé</Badge></li>
              <li><strong>Rebond</strong> : visite d’une seule page sans interaction. <Badge tone="warning">estimé</Badge></li>
              <li><strong>Nouveaux / récurrents</strong> : indicateur « déjà venu » conservé par le navigateur, sans identifiant. <Badge tone="warning">estimé</Badge></li>
              <li><strong>Demandes de contact</strong> : demandes enregistrées en base sur la période, indépendamment de la mesure. <Badge>mesuré</Badge> <strong>Taux de conversion</strong> : visites mesurées contenant un envoi réussi du formulaire.</li>
              <li><strong>Exclus</strong> : postes de développement, robots identifiés, navigateurs automatisés (tests), aperçus et pages de l’administration, navigateurs demandant de ne pas être suivis (DNT/GPC), doublons (identifiant d’événement unique).</li>
              <li>Aucune donnée de moteur de recherche (positions, impressions, clics) n’est affichée : aucune source n’est raccordée.</li>
            </ul>
          </details>
        </>
      )}
    </>
  );
}

function Kpi({ label, value, delta, hint, estimate = false }) {
  return (
    <div className="a-kpi">
      <span className="a-kpi-value">{value}</span>
      <span className="a-kpi-label">{label} {estimate && <Badge tone="warning">estimé</Badge>}</span>
      <span className="a-kpi-hint">{delta}{hint ? <> {hint}</> : null}</span>
    </div>
  );
}

function groupSum(rows, keyFn, field) {
  const map = new Map();
  for (const r of rows) map.set(keyFn(r), (map.get(keyFn(r)) ?? 0) + r[field]);
  return [...map.entries()].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value);
}
