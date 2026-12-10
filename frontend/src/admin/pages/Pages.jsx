import React, { useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { ArrowLeft, Eye, EyeOff, History, Monitor, Save, Send, Smartphone, Tablet, Undo2, Upload } from "lucide-react";
import { buildDraft, definitionFor, readContent, SITE_PAGES, SITE_SLUG, validateContent } from "../../../../shared/siteContent.js";
import { metadata } from "../../seo.js";
import { cms, entryState, formatDate } from "../api.js";
import { useMe } from "../context.js";
import { FieldEditor } from "../fields.jsx";
import { Badge, Button, Dialog, Field, Notice, PageHeader, Spinner, StateBadge, TextInput, Toggle, diffContent, useAction, useActors, useConfirm, useLoad, useUnsavedGuard } from "../ui.jsx";

export function PagesList() {
  const { data, loading, error } = useLoad(() => cms.entries("pages"), []);
  const bySlug = Object.fromEntries((data ?? []).map((e) => [e.slug, e]));
  return (
    <>
      <PageHeader eyebrow="Contenus" title="Pages et contenus" subtitle="Textes, sections, boutons et visibilité de chaque page du site. Les modifications sont enregistrées en brouillon, prévisualisées, puis publiées." />
      {error && <Notice tone="error" title="Liste indisponible">{error.message}</Notice>}
      {loading && <Spinner />}
      {data && (
        <div className="a-card">
          <div className="a-table-wrap">
            <table className="a-table">
              <thead><tr><th>Page</th><th>Adresse</th><th>État</th><th>Dernière modification</th><th /></tr></thead>
              <tbody>
                {SITE_PAGES.map((page) => {
                  const entry = bySlug[page.slug];
                  const valid = entry?.draft?.schema;
                  return (
                    <tr key={page.slug}>
                      <td><Link className="a-strong-link" to={`/pages/${page.slug}`}>{page.label}</Link></td>
                      <td><code>{page.slug === "expertise-detail" ? "/expertises/…" : page.path}</code></td>
                      <td><StateBadge state={valid ? entryState(entry) : { key: "default", label: "Texte d’origine" }} /></td>
                      <td>{valid ? formatDate(entry.updated_at) : "—"}</td>
                      <td className="a-cell-actions"><Link className="a-btn a-btn-ghost a-btn-sm" to={`/pages/${page.slug}`}>Modifier</Link></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}

const DEVICES = [
  { key: "desktop", label: "Ordinateur", icon: Monitor, width: "100%" },
  { key: "tablet", label: "Tablette", icon: Tablet, width: "820px" },
  { key: "mobile", label: "Mobile", icon: Smartphone, width: "390px" },
];

/** Aperçu réel du site (brouillons enregistrés) dans un cadre, avec largeurs d'écran. */
export function PreviewDialog({ open, onClose, path }) {
  const [device, setDevice] = useState("desktop");
  const [nonce, setNonce] = useState(0);
  useEffect(() => { if (open) setNonce((n) => n + 1); }, [open]);
  const width = DEVICES.find((d) => d.key === device).width;
  return (
    <Dialog open={open} onClose={onClose} title="Aperçu avant publication" wide>
      <div className="a-preview-bar">
        <div className="a-segmented" role="group" aria-label="Largeur d’écran">
          {DEVICES.map(({ key, label, icon: Icon }) => (
            <button key={key} type="button" className={device === key ? "is-active" : ""} onClick={() => setDevice(key)} aria-pressed={device === key}><Icon size={15} /> {label}</button>
          ))}
        </div>
        <span className="a-hint">Brouillons enregistrés, tels qu’ils apparaîtront après publication.</span>
      </div>
      <div className="a-preview-stage">
        <iframe key={nonce} title="Aperçu du site" src={`${path}${path.includes("?") ? "&" : "?"}apercu=1`} style={{ width }} />
      </div>
    </Dialog>
  );
}

/** Contenu comparable d'une page : valeurs effectives par « Section › Champ » (textes d'origine compris). */
export function pageComparable(def, content) {
  if (!def) return content;
  const c = readContent(def, content);
  const out = { "Référencement › Titre SEO": c.seoTitle, "Référencement › Méta-description": c.seoDescription };
  for (const section of def.sections) {
    const v = c.sections[section.id];
    out[`${section.label} › Affichée`] = v.visible ? "oui" : "non";
    for (const field of section.fields) out[`${section.label} › ${field.label}`] = Array.isArray(v[field.key]) ? v[field.key].map((x) => Object.values(x).join(" — ")).join(" | ") : v[field.key];
  }
  return out;
}

/**
 * Versions publiées : auteur, date, comparaison avec le brouillon en cours ou la version en ligne, restauration tracée.
 * `comparable` transforme un contenu avant comparaison (pages : valeurs effectives par section et champ).
 */
export function RevisionsDialog({ open, onClose, entry, onRestored, describe, comparable = (c) => c }) {
  const confirm = useConfirm();
  const me = useMe();
  const who = useActors();
  const [busy, run] = useAction();
  const [compare, setCompare] = useState(null);
  const [against, setAgainst] = useState("draft");
  const { data, loading, error } = useLoad(() => (open && entry ? cms.revisions(entry) : Promise.resolve([])), [open, entry?.id, entry?.version]);
  const current = data?.find((r) => r.current);
  const base = against === "draft" ? entry?.draft : current?.content;
  const changes = compare ? diffContent(comparable(compare.content), comparable(base)) : [];
  return (
    <Dialog open={open} onClose={() => { setCompare(null); onClose(); }} title={compare ? `Version ${compare.number} comparée` : "Versions publiées"} wide={Boolean(compare)}>
      {error && <Notice tone="error">{error.message}</Notice>}
      {loading && <Spinner />}
      {compare ? (
        <>
          <div className="a-toolbar">
            <Button variant="ghost" size="sm" onClick={() => setCompare(null)}>← Toutes les versions</Button>
            <label className="a-inline-field">Comparer avec
              <select className="a-input" value={against} onChange={(e) => setAgainst(e.target.value)}>
                <option value="draft">le brouillon en cours</option>
                {current && <option value="live">la version en ligne (n° {current.number})</option>}
              </select>
            </label>
          </div>
          {changes.length === 0 ? <p className="a-hint">Aucune différence.</p> : (
            <div className="a-table-wrap">
              <table className="a-table a-diff">
                <thead><tr><th>Champ</th><th>Version {compare.number}</th><th>{against === "draft" ? "Brouillon en cours" : "En ligne"}</th></tr></thead>
                <tbody>{changes.map((c) => <tr key={c.path}><td>{c.label}</td><td className="is-before">{c.before || "—"}</td><td className="is-after">{c.after || "—"}</td></tr>)}</tbody>
              </table>
            </div>
          )}
        </>
      ) : (
        <>
          {data && !data.length && <p className="a-hint">Aucune version publiée pour l’instant.</p>}
          {data && data.length > 0 && (
            <ul className="a-list">
              {data.map((rev) => (
                <li key={rev.id} className="a-list-row is-static">
                  <div>
                    <strong>Version {rev.number} {rev.current && <Badge tone="success">En ligne</Badge>}</strong>
                    <small>{formatDate(rev.created_at)} · {who(rev.created_by)} · {rev.kind === "restore" ? "restauration" : rev.kind === "import" ? "reprise de Core" : "publication"}{describe ? ` · ${describe(rev.content)}` : ""}</small>
                  </div>
                  <div className="a-row-actions">
                    <Button variant="ghost" size="sm" onClick={() => setCompare(rev)}>Comparer</Button>
                    {!rev.current && me.can("cms.publish") && me.can("cms.write") && (
                      <Button
                        variant="ghost" size="sm" icon={Undo2} busy={busy === rev.id}
                        onClick={async () => {
                          if (!(await confirm({ title: `Restaurer la version ${rev.number} ?`, message: "Elle sera republiée immédiatement sur le site (nouvelle version ; l’historique est conservé). Le brouillon en cours est remplacé. L’action est tracée dans le journal.", confirmLabel: "Restaurer et publier" }))) return;
                          const next = await run(rev.id, () => cms.restore(entry, rev.id), `Version ${rev.number} restaurée et publiée.`);
                          if (next) onRestored(next);
                        }}
                      >Restaurer</Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Dialog>
  );
}

/** Dates et auteurs d'une entrée (création, dernière modification, publication). */
export function EntryHistory({ entry }) {
  const who = useActors();
  if (!entry) return <p className="a-hint">Jamais enregistrée : les textes d’origine du site s’appliquent.</p>;
  return (
    <dl className="a-dl is-compact">
      <dt>Créée</dt><dd>{formatDate(entry.created_at)} · {who(entry.created_by)}</dd>
      <dt>Modifiée</dt><dd>{formatDate(entry.updated_at)} · {who(entry.updated_by)}</dd>
      <dt>Publiée</dt><dd>{entry.published_at ? `${formatDate(entry.published_at)} · ${who(entry.published_by)}` : "Non publiée"}</dd>
    </dl>
  );
}

const SEO_LIMITS = { title: 60, description: 160 };

export function PageEditor({ slug: fixedSlug, only = null, embedded = false }) {
  const params = useParams();
  const slug = fixedSlug ?? params.slug;
  const def = definitionFor(slug);
  const isSite = slug === SITE_SLUG;
  const me = useMe();
  const confirm = useConfirm();
  const navigate = useNavigate();
  const [busy, run] = useAction();
  const { data: entries, loading, error, setData } = useLoad(() => cms.entries("pages"), [slug]);
  const entry = entries?.find((e) => e.slug === slug) ?? null;
  const [state, setState] = useState(null);
  const [baseline, setBaseline] = useState("");
  const [problems, setProblems] = useState([]);
  const [preview, setPreview] = useState(false);
  const [versions, setVersions] = useState(false);
  const canWrite = me.can("cms.write");
  const canPublish = me.can("cms.publish");

  useEffect(() => {
    if (!entries || !def) return;
    const initial = readContent(def, entry?.draft);
    setState(initial);
    setBaseline(JSON.stringify(initial));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entries, slug]);

  const dirty = state && JSON.stringify(state) !== baseline;
  useUnsavedGuard(dirty);

  // Référencement propre à la page (le modèle de fiche d'expertise se règle par expertise, dans Prestations).
  const hasSeo = !isSite && !slug.endsWith("-detail");
  const shown = def ? def.sections.filter((s) => !only || only.includes(s.id)) : [];
  const seoDefault = useMemo(() => (def && hasSeo ? metadata(def.path) : null), [def, hasSeo]);
  if (!def) return <Notice tone="error" title="Page inconnue">Cette page n’existe pas dans le site.</Notice>;
  if (error) return <Notice tone="error" title="Page indisponible">{error.message}</Notice>;
  if (loading || !state) return <Spinner />;

  const replaceEntry = (next) => {
    setData((list) => [...(list ?? []).filter((e) => e.id !== next.id), next]);
    const fresh = readContent(def, next.draft);
    setState(fresh);
    setBaseline(JSON.stringify(fresh));
  };
  const setSection = (id, patch) => setState((s) => ({ ...s, sections: { ...s.sections, [id]: { ...s.sections[id], ...patch } } }));

  /** Enregistre le brouillon ; renvoie l'entrée à jour (ou null en cas d'échec). */
  const save = async () => {
    const found = validateContent(def, state);
    setProblems(found);
    if (found.length) return null;
    const draft = buildDraft(def, state);
    const next = await run("save", () => (entry
      ? cms.update(entry, { draft })
      : cms.create({ collection: "pages", slug, sort_order: Math.max(0, SITE_PAGES.findIndex((p) => p.slug === slug)), draft })), "Brouillon enregistré.");
    if (next) replaceEntry(next);
    return next ?? null;
  };
  const publish = async () => {
    const current = dirty || !entry || !entry.draft?.schema ? await save() : entry;
    if (!current) return;
    const next = await run("publish", () => cms.action(current, "publish"), "Publié : la page est à jour sur le site.");
    if (next) replaceEntry(next);
  };
  const unpublish = async () => {
    if (!(await confirm({ title: "Revenir aux textes d’origine sur le site ?", message: "La version publiée est retirée : le site affiche de nouveau les textes d’origine. Le brouillon et l’historique sont conservés.", confirmLabel: "Retirer la version publiée", danger: true }))) return;
    const next = await run("unpublish", () => cms.action(entry, "unpublish"), "Version publiée retirée.");
    if (next) replaceEntry(next);
  };
  const openPreview = async () => {
    if (dirty || !entry) { const saved = await save(); if (!saved) return; }
    setPreview(true);
  };
  const discard = async () => {
    if (!(await confirm({ title: "Abandonner les modifications non enregistrées ?", message: "Les champs reviennent au dernier brouillon enregistré.", confirmLabel: "Abandonner" }))) return;
    setState(JSON.parse(baseline));
    setProblems([]);
  };

  const status = entry?.draft?.schema ? entryState(entry) : { key: "default", label: "Texte d’origine" };
  const previewPath = isSite ? "/" : def.path;

  return (
    <>
      <PageHeader
        eyebrow={isSite ? "Référencement et paramètres" : <Link to="/pages" className="a-back"><ArrowLeft size={14} /> Pages et contenus</Link>}
        title={embedded ? shown.map((s) => s.label).join(" · ") : def.label}
        subtitle={<>
          <StateBadge state={status} />
          {entry?.published_at && <span className="a-meta">Publiée le {formatDate(entry.published_at)}</span>}
          {dirty && <Badge tone="warning">Modifications non enregistrées</Badge>}
        </>}
        actions={<>
          {entry?.published_revision_id && <Button variant="ghost" icon={History} onClick={() => setVersions(true)}>Versions</Button>}
          <Button variant="ghost" icon={Eye} onClick={openPreview} busy={busy === "save" && preview} disabled={!canWrite && !entry}>Aperçu</Button>
          {canWrite && <Button variant="secondary" icon={Save} onClick={save} busy={busy === "save"} disabled={!dirty && Boolean(entry?.draft?.schema)}>Enregistrer le brouillon</Button>}
          {canPublish && <Button icon={Send} onClick={publish} busy={busy === "publish"} disabled={status.key === "published" && !dirty}>Publier</Button>}
        </>}
      />
      {!canWrite && <Notice tone="info">Lecture seule : votre compte n’a pas la permission de modifier les contenus (cms.write).</Notice>}
      {problems.length > 0 && <Notice tone="error" title="Corrigez avant d’enregistrer"><ul>{problems.map((p) => <li key={p}>{p}</li>)}</ul></Notice>}

      <div className="a-editor">
        <div className="a-editor-main">
          {shown.map((section) => {
            const values = state.sections[section.id];
            return (
              <section key={section.id} className={`a-card a-section${values.visible ? "" : " is-hidden"}`} id={`section-${section.id}`}>
                <header className="a-card-head">
                  <h2>{section.label}</h2>
                  <Toggle checked={values.visible} onChange={(v) => setSection(section.id, { visible: v })} label={values.visible ? "Affichée" : "Masquée"} disabled={!canWrite} />
                </header>
                <div className="a-fields">
                  {section.fields.map((field) => (
                    <FieldEditor
                      key={field.key}
                      id={`${section.id}-${field.key}`}
                      field={field}
                      value={values[field.key]}
                      onChange={(v) => setSection(section.id, { [field.key]: v })}
                      disabled={!canWrite}
                    />
                  ))}
                </div>
              </section>
            );
          })}
        </div>
        <aside className="a-editor-side">
          {hasSeo && (
            <section className="a-card">
              <header className="a-card-head"><h2>Référencement</h2></header>
              <div className="a-fields">
                <Field label="Titre SEO" hint={`${(state.seoTitle || seoDefault.title).length} / ${SEO_LIMITS.title} caractères conseillés. Vide : « ${seoDefault.title} ».`} htmlFor="seo-title">
                  <TextInput id="seo-title" value={state.seoTitle} placeholder={seoDefault.title} onChange={(v) => setState((s) => ({ ...s, seoTitle: v }))} maxLength={70} disabled={!canWrite} />
                </Field>
                <Field label="Méta-description" hint={`${(state.seoDescription || seoDefault.description).length} / ${SEO_LIMITS.description} caractères conseillés.`} htmlFor="seo-description">
                  <TextInput id="seo-description" multiline rows={4} value={state.seoDescription} placeholder={seoDefault.description} onChange={(v) => setState((s) => ({ ...s, seoDescription: v }))} maxLength={200} disabled={!canWrite} />
                </Field>
              </div>
            </section>
          )}
          <section className="a-card">
            <header className="a-card-head"><h2>Sections</h2></header>
            <ul className="a-outline">
              {shown.map((s) => (
                <li key={s.id}><a href={`#section-${s.id}`}>{state.sections[s.id].visible ? <Eye size={14} /> : <EyeOff size={14} />} {s.label}</a></li>
              ))}
            </ul>
          </section>
          <section className="a-card">
            <header className="a-card-head"><h2>Historique</h2></header>
            <EntryHistory entry={entry?.draft?.schema ? entry : null} />
          </section>
          <section className="a-card a-help">
            <p><strong>Brouillon</strong> : enregistré, invisible du public.</p>
            <p><strong>Aperçu</strong> : le site réel avec vos brouillons.</p>
            <p><strong>Publier</strong> : mise en ligne immédiate sur pro-digital.net.</p>
            {canPublish && entry?.published_revision_id && <Button variant="ghost" size="sm" icon={Upload} onClick={unpublish} busy={busy === "unpublish"}>Revenir aux textes d’origine</Button>}
            {dirty && <Button variant="ghost" size="sm" icon={Undo2} onClick={discard}>Abandonner les modifications</Button>}
            {!isSite && <Button variant="ghost" size="sm" onClick={() => navigate("/pages")}>Retour à la liste</Button>}
          </section>
        </aside>
      </div>
      <PreviewDialog open={preview} onClose={() => setPreview(false)} path={previewPath} />
      <RevisionsDialog open={versions} onClose={() => setVersions(false)} entry={entry} onRestored={replaceEntry} comparable={(c) => pageComparable(def, c)} />
    </>
  );
}
