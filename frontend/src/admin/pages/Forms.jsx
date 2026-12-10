import React, { useMemo, useState } from "react";
import { Link, NavLink, useParams } from "react-router-dom";
import { ArrowDown, ArrowUp, Plus, RefreshCw, RotateCcw, Save, Send, Trash2, Undo2 } from "lucide-react";
import { services as staticServices } from "../../../../shared/data.js";
import { getContactQuestions } from "../../../../shared/contactQuestions.js";
import { formQuestionsFor, mapFormEntry } from "../../../../shared/cmsCatalog.js";
import { api, cms, entryState, formatDate, slugify } from "../api.js";
import { useMe } from "../context.js";
import { Badge, Button, Dialog, Empty, Field, Notice, PageHeader, Spinner, StateBadge, TextInput, useAction, useConfirm, useLoad, useToast } from "../ui.jsx";
import { PageEditor } from "./Pages.jsx";
import { AtlasBadge } from "./Requests.jsx";

const TABS = [["questions", "Questions par sujet"], ["messages", "Messages et notifications"], ["transmissions", "Transmissions vers Atlas"]];
const TYPES = [["text", "Texte court"], ["select", "Liste de choix"], ["tel", "Téléphone"]];
const OTHER = { id: "autre-besoin", name: "Autre besoin" };

export default function Forms() {
  const { tab = "questions" } = useParams();
  return (
    <>
      <PageHeader eyebrow="Formulaires" title="Formulaire de contact" subtitle="Questions posées selon le sujet choisi, messages affichés, notifications, et supervision de la transmission des demandes vers Atlas CRM — où elles sont traitées." />
      <nav className="a-tabs" aria-label="Sections du formulaire">
        {TABS.map(([key, label]) => <NavLink key={key} to={`/formulaires/${key}`} className={() => (tab === key ? "is-active" : "")}>{label}</NavLink>)}
      </nav>
      {tab === "questions" && <Questions />}
      {tab === "messages" && <PageEditor slug="site" only={["form"]} embedded />}
      {tab === "transmissions" && <Transmissions />}
    </>
  );
}

/** Sujets proposés par le formulaire : expertises, formations et logiciels publiés, plus « Autre besoin ». */
function useSubjects() {
  return useLoad(async () => {
    const [services, formations, saas, forms] = await Promise.all(["services", "formations", "saas", "forms"].map((c) => cms.entries(c)));
    const live = (rows) => rows.filter((e) => e.published_revision_id).map((e) => ({ id: e.slug, name: e.published?.name ?? e.draft?.name ?? e.slug }));
    const catalog = { services: live(services).length ? live(services) : staticServices, formations: live(formations), products: live(saas) };
    const groups = [
      { label: "Expertises", items: catalog.services },
      { label: "Formations", items: catalog.formations },
      { label: "Logiciels", items: catalog.products },
      { label: "Autre", items: [OTHER] },
    ];
    return { groups, catalog, forms };
  }, []);
}

function Questions() {
  const { data, loading, error, reload } = useSubjects();
  const [editing, setEditing] = useState(null);
  if (error) return <Notice tone="error">{error.message}</Notice>;
  if (loading && !data) return <Spinner />;
  const entryFor = (item) => data.forms.find((e) => e.slug === item.id || e.draft?.subject === item.name) ?? null;
  return (
    <>
      <Notice tone="info">Les sujets du formulaire suivent les expertises, formations et logiciels publiés (module Prestations). Pour chaque sujet, vous pouvez personnaliser les questions complémentaires ; sinon les questions intégrées au site s’appliquent. Le serveur valide les réponses avec les mêmes questions.</Notice>
      {data.groups.map((g) => (
        <section key={g.label} className="a-card">
          <header className="a-card-head"><h2>{g.label}</h2></header>
          {g.items.length === 0 ? <p className="a-hint">Aucun élément publié.</p> : (
            <div className="a-table-wrap">
              <table className="a-table">
                <thead><tr><th>Sujet</th><th>Questions</th><th>État</th><th /></tr></thead>
                <tbody>
                  {g.items.map((item) => {
                    const entry = entryFor(item);
                    const custom = entry && !entry.archived_at;
                    const effective = formQuestionsFor(item.name, data.forms.filter((e) => e.published_revision_id).map((e) => mapFormEntry({ slug: e.slug, content: e.published })).filter(Boolean), data.catalog) ?? getContactQuestions(item.id === OTHER.id ? OTHER.name : item.name, data.catalog);
                    return (
                      <tr key={item.id}>
                        <td><strong>{item.name}</strong></td>
                        <td>{effective.fields.length} question{effective.fields.length > 1 ? "s" : ""} · {effective.fields.filter((f) => f.required).length} obligatoire{effective.fields.filter((f) => f.required).length > 1 ? "s" : ""}</td>
                        <td>{custom ? <StateBadge state={entryState(entry)} /> : <Badge tone="muted">Questions intégrées</Badge>}</td>
                        <td className="a-cell-actions"><Button variant="ghost" size="sm" onClick={() => setEditing({ item, entry, effective })}>Modifier</Button></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ))}
      {editing && <QuestionEditor {...editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); reload(); }} />}
    </>
  );
}

function QuestionEditor({ item, entry, effective, onClose, onSaved }) {
  const me = useMe();
  const confirm = useConfirm();
  const [busy, run] = useAction();
  const initial = useMemo(() => ({
    title: entry?.draft?.title ?? effective.title ?? "",
    hint: entry?.draft?.hint ?? effective.hint ?? "",
    fields: (entry?.draft?.fields ?? effective.fields).map((f) => ({ id: f.id, label: f.label, type: f.type ?? "text", required: Boolean(f.required), options: (f.options ?? []).join("\n"), placeholder: f.placeholder ?? "" })),
  }), [entry, effective]);
  const [state, setState] = useState(initial);
  const [problems, setProblems] = useState([]);
  const dirty = JSON.stringify(state) !== JSON.stringify(initial);
  const canWrite = me.can("cms.write");
  const setField = (i, patch) => setState((s) => ({ ...s, fields: s.fields.map((f, j) => (j === i ? { ...f, ...patch } : f)) }));
  const move = (i, d) => setState((s) => { const f = [...s.fields]; [f[i], f[i + d]] = [f[i + d], f[i]]; return { ...s, fields: f }; });

  const draft = () => ({
    subject: item.name,
    title: state.title.trim(),
    hint: state.hint.trim(),
    fields: state.fields.map((f) => ({
      id: f.id || slugify(f.label).replace(/-/g, "_"),
      label: f.label.trim(),
      type: f.type,
      required: f.required,
      ...(f.type === "select" ? { options: f.options.split("\n").map((o) => o.trim()).filter(Boolean) } : {}),
      ...(f.placeholder.trim() && f.type !== "select" ? { placeholder: f.placeholder.trim() } : {}),
    })),
  });
  const check = (d) => {
    const found = [];
    const ids = new Set();
    d.fields.forEach((f, i) => {
      if (!f.label) found.push(`Question n° ${i + 1} : libellé requis.`);
      if (ids.has(f.id)) found.push(`Question n° ${i + 1} : identifiant « ${f.id} » en double.`);
      ids.add(f.id);
      if (f.type === "select" && (f.options ?? []).length < 2) found.push(`Question n° ${i + 1} : au moins deux choix.`);
    });
    if (d.fields.length > 12) found.push("12 questions au maximum.");
    setProblems(found);
    return !found.length;
  };
  const save = async (publish) => {
    const d = draft();
    if (!check(d)) return;
    const done = await run(publish ? "publish" : "save", async () => {
      let next = entry && !entry.archived_at
        ? await cms.update(entry, { draft: d })
        : entry?.archived_at ? await cms.update(await cms.action(entry, "unarchive"), { draft: d })
          : await cms.create({ collection: "forms", slug: item.id, draft: d });
      if (publish) next = await cms.action(next, "publish");
      return next;
    }, publish ? "Questions publiées : le formulaire et la validation serveur les utilisent." : "Brouillon enregistré.");
    if (done) onSaved();
  };
  const reset = async () => {
    if (!(await confirm({ title: "Revenir aux questions intégrées ?", message: "Les questions personnalisées sont retirées du site (conservées dans l’historique, restaurables).", confirmLabel: "Revenir aux questions intégrées", danger: true }))) return;
    const done = await run("reset", async () => {
      let e = entry;
      if (e.published_revision_id) e = await cms.action(e, "unpublish");
      return cms.action(e, "archive");
    }, "Questions intégrées rétablies.");
    if (done) onSaved();
  };
  return (
    <Dialog open onClose={() => (dirty ? confirm({ title: "Fermer sans enregistrer ?", message: "Les modifications en cours seront perdues.", confirmLabel: "Fermer" }).then((ok) => ok && onClose()) : onClose())} title={`Questions : ${item.name}`} side
      footer={<>
        {entry && !entry.archived_at && me.can("cms.publish") && <Button variant="ghost" icon={Undo2} onClick={reset} busy={busy === "reset"}>Questions intégrées</Button>}
        {canWrite && <Button variant="secondary" icon={Save} onClick={() => save(false)} busy={busy === "save"}>Enregistrer</Button>}
        {canWrite && me.can("cms.publish") && <Button icon={Send} onClick={() => save(true)} busy={busy === "publish"}>Publier</Button>}
      </>}
    >
      {problems.length > 0 && <Notice tone="error" title="À corriger"><ul>{problems.map((p) => <li key={p}>{p}</li>)}</ul></Notice>}
      <div className="a-fields">
        <Field label="Titre du bloc de questions" htmlFor="q-title"><TextInput id="q-title" value={state.title} onChange={(v) => setState((s) => ({ ...s, title: v }))} disabled={!canWrite} /></Field>
        <Field label="Aide affichée sous le titre" htmlFor="q-hint"><TextInput id="q-hint" value={state.hint} onChange={(v) => setState((s) => ({ ...s, hint: v }))} disabled={!canWrite} /></Field>
      </div>
      <div className="a-list-editor">
        {state.fields.map((f, i) => (
          <div className="a-list-item" key={i}>
            <div className="a-list-item-head">
              <span>Question n° {i + 1}</span>
              <div>
                <button type="button" className="a-icon-btn" onClick={() => move(i, -1)} disabled={!canWrite || i === 0} aria-label="Monter"><ArrowUp size={15} /></button>
                <button type="button" className="a-icon-btn" onClick={() => move(i, 1)} disabled={!canWrite || i === state.fields.length - 1} aria-label="Descendre"><ArrowDown size={15} /></button>
                <button type="button" className="a-icon-btn is-danger" onClick={() => setState((s) => ({ ...s, fields: s.fields.filter((_, j) => j !== i) }))} disabled={!canWrite} aria-label="Retirer la question"><Trash2 size={15} /></button>
              </div>
            </div>
            <div className="a-list-item-fields is-grid">
              <Field label="Libellé"><TextInput value={f.label} onChange={(v) => setField(i, { label: v })} disabled={!canWrite} /></Field>
              <Field label="Type de champ">
                <select className="a-input" value={f.type} onChange={(e) => setField(i, { type: e.target.value })} disabled={!canWrite}>
                  {TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </Field>
              {f.type === "select"
                ? <Field label="Choix (un par ligne)"><TextInput multiline rows={4} value={f.options} onChange={(v) => setField(i, { options: v })} disabled={!canWrite} /></Field>
                : <Field label="Texte indicatif (facultatif)"><TextInput value={f.placeholder} onChange={(v) => setField(i, { placeholder: v })} disabled={!canWrite} /></Field>}
              <Field label="Réponse"><label className="a-check"><input type="checkbox" checked={f.required} onChange={(e) => setField(i, { required: e.target.checked })} disabled={!canWrite} /> Obligatoire</label></Field>
            </div>
          </div>
        ))}
        {canWrite && <Button variant="ghost" size="sm" icon={Plus} onClick={() => setState((s) => ({ ...s, fields: [...s.fields, { id: "", label: "", type: "text", required: false, options: "", placeholder: "" }] }))} disabled={state.fields.length >= 12}>Ajouter une question</Button>}
      </div>
      <p className="a-hint">Les champs nom, prénom, e-mail, entreprise et message sont communs à tous les sujets et toujours présents.</p>
    </Dialog>
  );
}

const STATUS_LABEL = { succeeded: "Réussies", pending: "En attente", running: "En cours", failed: "En échec", quarantined: "Isolées" };

function Transmissions() {
  const me = useMe();
  const confirm = useConfirm();
  const [status, setStatus] = useState("problems");
  const [busy, run] = useAction();
  const { data, loading, error, reload } = useLoad(() => api(`/api/v1/admin/requests/transmissions?status=${status}`), [status]);
  const history = useLoad(() => api("/api/v1/admin/requests/events?limit=60"), []);
  const summary = data?.data ? data : null;
  const retry = async (op) => {
    if (!(await confirm({ title: "Relancer cette demande ?", message: "Ses envois non aboutis sont remis en file et repartent depuis le service de production. Atlas reconnaît la demande par sa clé d’idempotence : aucun doublon n’est créé.", confirmLabel: "Relancer" }))) return;
    const ok = await run(op.submission_id, () => api(`/api/v1/admin/requests/${op.submission_id}/retry`, { method: "POST" }), "Envois remis en file.");
    if (ok) { reload(); history.reload(); }
  };
  return (
    <>
      <div className="a-toolbar">
        <select className="a-input" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="État des transmissions">
          <option value="problems">À surveiller (échecs et isolées)</option>
          <option value="pending">En attente</option>
          <option value="failed">En échec</option>
          <option value="quarantined">Isolées</option>
          <option value="succeeded">Réussies</option>
        </select>
        <Button variant="ghost" icon={RefreshCw} onClick={() => { reload(); history.reload(); }}>Actualiser</Button>
        {summary && !summary.atlas.configured && <Badge tone="warning">Atlas non raccordé sur ce service</Badge>}
      </div>
      {error && <Notice tone="error">{error.message}</Notice>}
      {loading && !data && <Spinner />}
      {summary && (
        <>
          <section className="a-kpis" aria-label="Synthèse des transmissions">
            {["atlas", "email"].map((kind) => {
              const rows = (data.raw?.summary ?? []).filter((r) => r.kind === kind);
              const n = (s) => rows.filter((r) => s.includes(r.status)).reduce((t, r) => t + r.n, 0);
              return (
                <div className="a-kpi" key={kind}>
                  <span className="a-kpi-value">{n(["succeeded"])}</span>
                  <span className="a-kpi-label">{kind === "atlas" ? "Demandes reçues par Atlas" : "Notifications envoyées"}</span>
                  <span className="a-kpi-hint">{n(["pending", "running"])} en attente · {n(["failed"])} en échec · {n(["quarantined"])} isolées</span>
                </div>
              );
            })}
          </section>
          <section className="a-card">
            <header className="a-card-head"><h2>{status === "problems" ? "Transmissions à surveiller" : `Transmissions : ${STATUS_LABEL[status].toLowerCase()}`}</h2></header>
            {data.data.length === 0 ? <Empty title="Aucune transmission dans cet état" /> : (
              <div className="a-table-wrap">
                <table className="a-table">
                  <thead><tr><th>Demande</th><th>Canal</th><th>État</th><th>Tentatives</th><th>Dernière erreur</th><th /></tr></thead>
                  <tbody>
                    {data.data.map((op) => (
                      <tr key={`${op.submission_id}-${op.kind}`}>
                        <td><Link className="a-strong-link" to={`/demandes/${op.submission_id}`}>{op.given_name} {op.family_name}</Link><small className="a-sub">{op.subject} · {formatDate(op.created_at)}</small></td>
                        <td>{op.kind === "atlas" ? "Atlas CRM" : "Notification e-mail"}</td>
                        <td>{op.kind === "atlas" ? <AtlasBadge status={op.status} /> : <Badge>{STATUS_LABEL[op.status] ?? op.status}</Badge>}</td>
                        <td>{op.attempts}</td>
                        <td className="a-cell-wrap">{op.last_error ? <span className="a-error-text">{op.last_error_code ? `${op.last_error_code} : ` : ""}{op.last_error}</span> : "—"}</td>
                        <td className="a-cell-actions">{me.can("requests.retry") && ["failed", "quarantined"].includes(op.status) && <Button variant="ghost" size="sm" icon={RotateCcw} onClick={() => retry(op)} busy={busy === op.submission_id}>Relancer</Button>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
      <section className="a-card">
        <header className="a-card-head"><h2>Historique des transmissions</h2></header>
        {history.loading && !history.data && <Spinner />}
        {history.data && (history.data.data.length === 0 ? <Empty title="Aucun évènement" /> : (
          <ol className="a-timeline">
            {history.data.data.map((e, i) => (
              <li key={i}><time>{formatDate(e.at)}</time><span><strong>{e.given_name} {e.family_name}</strong> · {e.kind === "atlas" ? "Atlas" : e.kind === "email" ? "e-mail" : e.kind} · {e.event}{e.detail ? ` — ${String(e.detail).slice(0, 140)}` : ""}</span></li>
            ))}
          </ol>
        ))}
        {history.error && <Notice tone="error">{history.error.message}</Notice>}
        <p className="a-hint">Le traitement commercial des demandes (relances, qualification, réponses) se fait dans Atlas CRM.</p>
      </section>
    </>
  );
}
