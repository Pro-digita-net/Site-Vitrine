import React, { useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { ChevronLeft, ChevronRight, Inbox, Mail, RefreshCw, RotateCcw } from "lucide-react";
import { api, formatDate } from "../api.js";
import { useMe } from "../context.js";
import { Badge, Button, Dialog, Empty, Notice, PageHeader, Spinner, TextInput, useAction, useConfirm, useLoad } from "../ui.jsx";

const ATLAS = {
  succeeded: ["success", "Transmise à Atlas"],
  pending: ["neutral", "En attente d’envoi"],
  running: ["neutral", "Envoi en cours"],
  failed: ["danger", "Échec de transmission"],
  quarantined: ["warning", "Isolée (à vérifier)"],
};
const EMAIL = { succeeded: ["success", "Notification envoyée"], pending: ["neutral", "Notification en attente"], running: ["neutral", "Envoi en cours"], failed: ["danger", "Notification en échec"], quarantined: ["warning", "Notification isolée"] };
const EVENTS = {
  created: "Demande enregistrée", attempt: "Tentative d’envoi", succeeded: "Réussite", failed: "Échec", retry_scheduled: "Nouvel essai planifié",
  quarantined: "Isolée", manual_retry: "Relance manuelle", confirmation_sent: "Accusé de réception envoyé au client", confirmation_failed: "Accusé de réception non envoyé", delivered: "Livrée (reçu Atlas)",
};

export function AtlasBadge({ status }) {
  if (!status) return <Badge tone="muted">Sans transmission</Badge>;
  const [tone, label] = ATLAS[status] ?? ["neutral", status];
  return <Badge tone={tone}>{label}</Badge>;
}

const PAGE = 25;

export default function Requests() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const q = params.get("q") ?? "";
  const atlas = params.get("atlas") ?? "";
  const from = params.get("du") ?? "";
  const to = params.get("au") ?? "";
  const offset = Math.max(0, Number(params.get("p") ?? 0) || 0) * PAGE;
  const [search, setSearch] = useState(q);
  const query = new URLSearchParams({ limit: String(PAGE), offset: String(offset), ...(q && { q }), ...(atlas && { atlas }), ...(from && { from }), ...(to && { to }) });
  const { data, loading, error, reload } = useLoad(() => api(`/api/v1/admin/requests?${query}`), [query.toString()]);
  const set = (key, value) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value); else next.delete(key);
    if (key !== "p") next.delete("p");
    setParams(next, { replace: true });
  };
  const page = data?.page;
  const pageIndex = offset / PAGE;

  return (
    <>
      <PageHeader
        eyebrow="Relation client"
        title="Demandes de contact"
        subtitle="Demandes reçues par le formulaire du site et leur transmission vers Atlas CRM, où elles sont traitées. Ici : consultation et suivi, sans modification."
        actions={<Button variant="ghost" icon={RefreshCw} onClick={reload} busy={loading && Boolean(data)}>Actualiser</Button>}
      />
      <form className="a-toolbar" onSubmit={(e) => { e.preventDefault(); set("q", search.trim()); }} role="search">
        <TextInput type="search" value={search} onChange={setSearch} placeholder="Nom, e-mail, entreprise, sujet…" aria-label="Rechercher une demande" />
        <select className="a-input" value={atlas} onChange={(e) => set("atlas", e.target.value)} aria-label="État de transmission vers Atlas">
          <option value="">Toutes les transmissions</option>
          <option value="delivered">Transmises à Atlas</option>
          <option value="pending">En attente</option>
          <option value="quarantined">Isolées</option>
          <option value="failed">En échec</option>
        </select>
        <label className="a-inline-field">Du <input className="a-input" type="date" value={from} onChange={(e) => set("du", e.target.value)} /></label>
        <label className="a-inline-field">au <input className="a-input" type="date" value={to} onChange={(e) => set("au", e.target.value)} /></label>
        <Button type="submit" variant="secondary">Rechercher</Button>
        {(q || atlas || from || to) && <Button variant="ghost" onClick={() => { setSearch(""); setParams({}, { replace: true }); }}>Effacer</Button>}
      </form>
      {data?.atlas && !data.atlas.configured && <Notice tone="info">Atlas n’est pas raccordé sur ce service : les transmissions restent en file jusqu’au raccordement.</Notice>}
      {error && <Notice tone="error" title="Demandes indisponibles">{error.message}</Notice>}
      {loading && !data && <Spinner />}
      {data && (data.data.length === 0 ? (
        <Empty icon={Inbox} title={q || atlas || from || to ? "Aucune demande ne correspond" : "Aucune demande reçue"} />
      ) : (
        <div className="a-card">
          <div className="a-table-wrap">
            <table className="a-table is-clickable">
              <thead><tr><th>Reçue le</th><th>Contact</th><th>Sujet</th><th>Notification</th><th>Atlas CRM</th></tr></thead>
              <tbody>
                {data.data.map((r) => (
                  <tr key={r.id} onClick={() => navigate(`/demandes/${r.id}${window.location.search}`)}>
                    <td>{formatDate(r.created_at)}</td>
                    <td><Link className="a-strong-link" to={`/demandes/${r.id}${window.location.search}`} onClick={(e) => e.stopPropagation()}>{r.given_name} {r.family_name}</Link><small className="a-sub">{r.email}{r.company ? ` · ${r.company}` : ""}</small></td>
                    <td>{r.subject}<small className="a-sub">{r.subject_group}</small></td>
                    <td>{r.operations?.email ? <Badge tone={EMAIL[r.operations.email]?.[0]}>{EMAIL[r.operations.email]?.[1] ?? r.operations.email}</Badge> : "—"}</td>
                    <td><AtlasBadge status={r.operations?.atlas} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <footer className="a-pagination">
            <span>{page.total} demande{page.total > 1 ? "s" : ""} · page {pageIndex + 1} sur {Math.max(1, Math.ceil(page.total / PAGE))}</span>
            <div>
              <Button variant="ghost" size="sm" icon={ChevronLeft} disabled={pageIndex === 0} onClick={() => set("p", pageIndex - 1 ? String(pageIndex - 1) : "")} aria-label="Page précédente" />
              <Button variant="ghost" size="sm" icon={ChevronRight} disabled={!page.has_more} onClick={() => set("p", String(pageIndex + 1))} aria-label="Page suivante" />
            </div>
          </footer>
        </div>
      ))}
      {id && <RequestDetail id={id} onClose={() => navigate(`/demandes${window.location.search}`)} onChanged={reload} />}
    </>
  );
}

function RequestDetail({ id, onClose, onChanged }) {
  const me = useMe();
  const confirm = useConfirm();
  const [busy, run] = useAction();
  const { data, loading, error, reload } = useLoad(() => api(`/api/v1/admin/requests/${id}`).then((r) => ({ ...r.data, atlasConfigured: r.atlas?.configured })), [id]);
  const retryable = (data?.operations ?? []).some((o) => ["failed", "quarantined", "pending"].includes(o.status));
  const retry = async () => {
    if (!(await confirm({ title: "Relancer les envois non aboutis ?", message: "Les opérations en échec, isolées ou en attente de cette demande sont remises en file. L’envoi est fait par le service de production ; une demande déjà reçue par Atlas n’est jamais dupliquée.", confirmLabel: "Relancer" }))) return;
    const ok = await run("retry", () => api(`/api/v1/admin/requests/${id}/retry`, { method: "POST" }), "Envois remis en file.");
    if (ok) { reload(); onChanged(); }
  };
  return (
    <Dialog open onClose={onClose} title="Demande de contact" side
      footer={<>
        {data && <a className="a-btn a-btn-ghost" href={`mailto:${data.email}?subject=${encodeURIComponent(`Votre demande — ${data.subject}`)}`}><Mail size={16} /> <span>Répondre par e-mail</span></a>}
        {me.can("requests.retry") && retryable && <Button icon={RotateCcw} onClick={retry} busy={busy === "retry"}>Relancer</Button>}
      </>}
    >
      {error && <Notice tone="error">{error.message}</Notice>}
      {loading && !data && <Spinner />}
      {data && (
        <div className="a-detail">
          <div className="a-detail-head">
            <strong>{data.given_name} {data.family_name}</strong>
            <small>Reçue le {formatDate(data.created_at)}</small>
          </div>
          <dl className="a-dl">
            <dt>E-mail</dt><dd><a href={`mailto:${data.email}`}>{data.email}</a></dd>
            <dt>Entreprise</dt><dd>{data.company || "—"}</dd>
            <dt>Sujet</dt><dd>{data.subject}{data.subject_group ? ` (${data.subject_group})` : ""}</dd>
            {(data.details ?? []).map((d) => <React.Fragment key={d.id}><dt>{d.label}</dt><dd>{d.value}</dd></React.Fragment>)}
          </dl>
          <section><h3>Message</h3><p className="a-message">{data.message}</p></section>
          <section>
            <h3>Transmission</h3>
            <ul className="a-ops">
              {(data.operations ?? []).map((o) => {
                const [tone, label] = (o.kind === "atlas" ? ATLAS : EMAIL)[o.status] ?? ["neutral", o.status];
                return (
                  <li key={o.kind}>
                    <div><strong>{o.kind === "atlas" ? "Atlas CRM" : "Notification e-mail"}</strong><Badge tone={tone}>{label}</Badge></div>
                    <small>{o.attempts} tentative{o.attempts > 1 ? "s" : ""}{o.completed_at ? ` · terminé le ${formatDate(o.completed_at)}` : o.next_attempt_at && o.status !== "succeeded" ? ` · prochain essai ${formatDate(o.next_attempt_at)}` : ""}</small>
                    {o.last_error && o.status !== "succeeded" && <small className="a-error-text">{o.last_error_code ? `${o.last_error_code} : ` : ""}{o.last_error}</small>}
                  </li>
                );
              })}
            </ul>
            {(data.receipts ?? []).map((r) => <p key={r.receipt_id} className="a-hint">Reçu {r.target} : {r.receipt_id} ({formatDate(r.received_at)})</p>)}
            {!data.atlasConfigured && <p className="a-hint">Atlas n’est pas raccordé sur ce service : la transmission attendra le raccordement.</p>}
          </section>
          <section>
            <h3>Historique</h3>
            <ol className="a-timeline">
              {(data.events ?? []).map((e, i) => <li key={i}><time>{formatDate(e.at)}</time><span>{EVENTS[e.event] ?? e.event}{e.kind ? ` · ${e.kind === "atlas" ? "Atlas" : e.kind === "email" ? "e-mail" : e.kind}` : ""}</span></li>)}
            </ol>
          </section>
        </div>
      )}
    </Dialog>
  );
}
