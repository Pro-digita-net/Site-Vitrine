import React from "react";
import { Link } from "react-router-dom";
import { ArrowRight, BarChart3, ClipboardList, FileText, Image as ImageIcon, Inbox, LayoutGrid, RefreshCw, Search, Settings } from "lucide-react";
import { api, formatBytes, formatDate } from "../api.js";
import { useMe } from "../context.js";
import { Badge, Button, Empty, Notice, PageHeader, Spinner, useLoad } from "../ui.jsx";
import { AtlasBadge } from "./Requests.jsx";

const COLLECTION_LABELS = { pages: "Pages", services: "Expertises", formations: "Formations", saas: "Logiciels", forms: "Questions du formulaire", media: "Médias", realisations: "Réalisations", faq: "FAQ" };
const ACTION_LABELS = {
  "entry.create": "Création", "entry.update": "Brouillon enregistré", "entry.publish": "Publication", "entry.unpublish": "Retrait du site",
  "entry.archive": "Suppression (archivée)", "entry.unarchive": "Restauration", "entry.restore": "Version restaurée", "entry.reorder": "Ordre modifié", "file.upload": "Fichier importé",
};

function Kpi({ label, value, hint, to }) {
  const body = <><span className="a-kpi-value">{value}</span><span className="a-kpi-label">{label}</span>{hint && <span className="a-kpi-hint">{hint}</span>}</>;
  return to ? <Link className="a-kpi" to={to}>{body}</Link> : <div className="a-kpi">{body}</div>;
}

export default function Dashboard() {
  const me = useMe();
  const { data, loading, error, reload } = useLoad(() => api("/api/v1/admin/overview").then((r) => r.data), []);
  const content = data?.content ?? [];
  const sum = (key) => content.reduce((n, c) => n + (c[key] || 0), 0);
  const atlas = Object.fromEntries((data?.operations ?? []).filter((o) => o.kind === "atlas").map((o) => [o.status, o.n]));
  const firstName = (me.profile?.name || "").split(" ")[0];

  return (
    <>
      <PageHeader
        eyebrow="Vue d’ensemble"
        title={firstName ? `Bonjour ${firstName}` : "Tableau de bord"}
        subtitle="État du site pro-digital.net : contenus, médias et demandes reçues."
        actions={<Button variant="ghost" icon={RefreshCw} onClick={reload} busy={loading && Boolean(data)}>Actualiser</Button>}
      />
      {error && <Notice tone="error" title="Tableau de bord indisponible">{error.message}</Notice>}
      {loading && !data && <Spinner />}
      {data && (
        <>
          <section className="a-kpis" aria-label="Indicateurs clés">
            {data.requests && <Kpi label="Demandes sur 7 jours" value={data.requests.last_7_days} hint={`${data.requests.last_30_days} sur 30 jours · ${data.requests.total} au total`} to="/demandes" />}
            {data.requests && <Kpi label="Transmissions Atlas à surveiller" value={(atlas.failed || 0) + (atlas.quarantined || 0)} hint={`${atlas.succeeded || 0} livrées · ${(atlas.pending || 0) + (atlas.running || 0)} en attente`} to="/demandes?atlas=quarantined" />}
            {data.content && <Kpi label="Contenus publiés" value={sum("published")} hint={`${sum("unpublished")} non publiés`} to="/pages" />}
            {data.content && <Kpi label="Modifications à publier" value={sum("pending_changes")} hint="Brouillons enregistrés, pas encore en ligne" to="/pages" />}
            {data.files && <Kpi label="Fichiers dans la médiathèque" value={data.files.n} hint={formatBytes(data.files.bytes)} to="/medias" />}
          </section>

          {data.requests && !data.atlas.configured && (
            <Notice tone="info" title="Atlas CRM non raccordé sur ce service">
              Les demandes sont enregistrées et restent en file ; elles partiront vers Atlas dès que le raccordement sera configuré sur le backend de production.
            </Notice>
          )}

          <div className="a-grid-2">
            {data.recent_requests && (
              <section className="a-card">
                <header className="a-card-head"><h2>Dernières demandes</h2><Link to="/demandes" className="a-link">Toutes <ArrowRight size={14} /></Link></header>
                {data.recent_requests.length ? (
                  <ul className="a-list">
                    {data.recent_requests.map((r) => (
                      <li key={r.id}>
                        <Link to={`/demandes/${r.id}`} className="a-list-row">
                          <div><strong>{r.given_name} {r.family_name}</strong><small>{r.subject}{r.company ? ` · ${r.company}` : ""}</small></div>
                          <div className="a-list-meta"><AtlasBadge status={r.operations?.atlas} /><small>{formatDate(r.created_at)}</small></div>
                        </Link>
                      </li>
                    ))}
                  </ul>
                ) : <Empty icon={Inbox} title="Aucune demande pour le moment" />}
              </section>
            )}
            {data.recent_changes && (
              <section className="a-card">
                <header className="a-card-head"><h2>Dernières modifications de contenu</h2></header>
                {data.recent_changes.length ? (
                  <ul className="a-list">
                    {data.recent_changes.map((c, i) => (
                      <li key={i} className="a-list-row is-static">
                        <div><strong>{ACTION_LABELS[c.action] ?? c.action}</strong><small>{c.collection ? `${COLLECTION_LABELS[c.collection] ?? c.collection} › ${c.slug}` : c.detail?.collection ? COLLECTION_LABELS[c.detail.collection] : "Médiathèque"}</small></div>
                        <small>{formatDate(c.at)}</small>
                      </li>
                    ))}
                  </ul>
                ) : <Empty icon={FileText} title="Aucune modification enregistrée depuis l’administration" />}
              </section>
            )}
          </div>

          {data.content && (
            <section className="a-card">
              <header className="a-card-head"><h2>Contenus par type</h2></header>
              <div className="a-table-wrap">
                <table className="a-table">
                  <thead><tr><th>Type</th><th>Publiés</th><th>Non publiés</th><th>À publier</th></tr></thead>
                  <tbody>
                    {content.map((c) => (
                      <tr key={c.collection}>
                        <td>{COLLECTION_LABELS[c.collection] ?? c.collection}</td>
                        <td>{c.published}</td><td>{c.unpublished}</td>
                        <td>{c.pending_changes ? <Badge tone="warning">{c.pending_changes}</Badge> : "0"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          <section className="a-shortcuts" aria-label="Raccourcis">
            {me.can("cms.read") && <Link to="/pages/accueil" className="a-shortcut"><FileText size={20} /><span>Modifier la page d’accueil</span></Link>}
            {me.can("cms.read") && <Link to="/prestations/services" className="a-shortcut"><LayoutGrid size={20} /><span>Gérer les prestations</span></Link>}
            {me.can("cms.read") && <Link to="/medias" className="a-shortcut"><ImageIcon size={20} /><span>Importer un média</span></Link>}
            {me.can("cms.read") && <Link to="/statistiques" className="a-shortcut"><BarChart3 size={20} /><span>Statistiques du site</span></Link>}
            {me.can("cms.read") && <Link to="/referencement/audit" className="a-shortcut"><Search size={20} /><span>Audit SEO</span></Link>}
            {me.can("cms.read") && <Link to="/formulaires/transmissions" className="a-shortcut"><ClipboardList size={20} /><span>Transmissions vers Atlas</span></Link>}
            {me.can("cms.read") && <Link to="/parametres" className="a-shortcut"><Settings size={20} /><span>Coordonnées et navigation</span></Link>}
          </section>
        </>
      )}
    </>
  );
}
