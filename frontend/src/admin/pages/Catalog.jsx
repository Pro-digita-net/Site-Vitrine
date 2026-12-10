import React, { useEffect, useMemo, useState } from "react";
import { Link, NavLink, useNavigate, useParams } from "react-router-dom";
import { ArrowDown, ArrowLeft, ArrowUp, Eye, History, Import, LayoutGrid, Plus, Power, PowerOff, RotateCcw, Save, Send, Trash2 } from "lucide-react";
import { services as staticServices } from "../../../../shared/data.js";
import { api, cms, entryState, formatDate, slugify } from "../api.js";
import { useMe } from "../context.js";
import { FieldEditor } from "../fields.jsx";
import { Badge, Button, Empty, Field, Notice, PageHeader, Spinner, StateBadge, TextInput, Toggle, useAction, useConfirm, useLoad, useUnsavedGuard } from "../ui.jsx";
import { EntryHistory, PreviewDialog, RevisionsDialog } from "./Pages.jsx";

const ICONS = ["monitor", "layers", "headphones", "users", "folder", "workflow", "book", "file", "globe", "layout", "table", "mail", "shield", "sparkles", "lock", "graduation"];
const t = (key, label, extra = {}) => ({ key, kind: "text", label, ...extra });
const ta = (key, label, extra = {}) => ({ key, kind: "textarea", label, ...extra });
const tags = (key, label, hint) => ({ key, kind: "tags", label, hint });
const seo = [t("seoTitle", "Titre SEO (vide : nom de la prestation)", { max: 70 }), ta("seoDescription", "Méta-description (vide : description)")];
const image = [{ key: "media_id", kind: "image", label: "Visuel", hint: "Vide : visuel d’origine (ou photo par défaut)." }, t("imageAlt", "Visuel : texte alternatif")];

/** Les trois catalogues pilotés : même éditeur, champs propres à chacun. */
export const CATALOGS = {
  services: {
    label: "Expertises", singular: "expertise", path: "/expertises", keepOne: true,
    groups: [
      { title: "Présentation", fields: [t("name", "Nom"), t("category", "Catégorie (surtitre, vide : « Notre expertise »)", { list: true }), t("price", "Tarif affiché (facultatif)", { hint: "Ex. « À partir de 490 € HT ». Vide : aucun tarif affiché." }), t("short", "Accroche"), ta("teaser", "Résumé (carte)"), ta("description", "Description"), tags("tags", "Mots-clés (carte et bandeau)")] },
      { title: "Contenu de la fiche", fields: [{ key: "deliverables", kind: "list", label: "Prestations comprises", itemFields: [t("title", "Titre"), ta("description", "Description")] }, tags("questions", "Questions « Ça vous parle ? »")] },
      { title: "Visuel et affichage", fields: [...image, { key: "icon", kind: "icon", label: "Icône" }, t("number", "Numéro affiché (vide : position)")] },
      { title: "Référencement", fields: seo },
    ],
  },
  formations: {
    label: "Formations", singular: "formation", path: "/formations",
    groups: [
      { title: "Présentation", fields: [t("name", "Nom"), t("category", "Thème (catégorie)", { list: true }), t("price", "Tarif"), t("status", "Pastille (ex. Petit prix)"), t("tagline", "Accroche"), ta("description", "Description"), ta("audience", "Public concerné")] },
      { title: "Modalités", fields: [t("duration", "Durée"), t("format", "Modalité (ex. En ligne · à votre rythme)"), t("level", "Niveau (facultatif)")] },
      { title: "Programme et pédagogie", fields: [tags("features", "Points clés (liste de la fiche et de l’aperçu)"), tags("objectives", "Objectifs pédagogiques"), tags("prerequisites", "Prérequis"), { key: "program", kind: "list", label: "Programme détaillé (modules)", itemFields: [t("title", "Module"), ta("description", "Contenu")] }] },
      { title: "Visuel et affichage", fields: [...image, { key: "icon", kind: "icon", label: "Icône" }, { key: "featured", kind: "bool", label: "Mise en avant", checkLabel: "Afficher sur la page d’accueil" }] },
      { title: "Référencement", fields: seo },
    ],
  },
  saas: {
    label: "Logiciels", singular: "logiciel", path: "/solutions",
    groups: [
      { title: "Présentation", fields: [t("name", "Nom"), t("category", "Usage (catégorie)", { list: true }), t("status", "Pastille (ex. À venir)"), t("price", "Tarif (facultatif)"), t("tagline", "Accroche"), ta("description", "Description"), ta("audience", "Public concerné")] },
      { title: "Fonctionnalités", fields: [tags("features", "Fonctionnalités envisagées")] },
      { title: "Disponibilité et liens", fields: [{ key: "available", kind: "bool", label: "Disponibilité", checkLabel: "Application disponible (masque l’avertissement « pas encore disponible »)" }, { key: "appUrl", kind: "link", label: "Lien vers l’application (https://…)" }, { key: "links", kind: "list", label: "Autres liens (documentation, démonstration…)", itemFields: [t("label", "Libellé"), { key: "url", kind: "link", label: "Adresse" }] }] },
      { title: "Affichage", fields: [...image, { key: "type", kind: "select", label: "Aperçu illustré", options: [["crm", "Relation client"], ["itsm", "Assistance informatique"], ["knowledge", "Connaissances"], ["invoice", "Facturation"], ["portal", "Portail client"], ["flow", "Automatisation"]] }, { key: "icon", kind: "icon", label: "Icône" }, { key: "featured", kind: "bool", label: "Mise en avant", checkLabel: "Afficher sur la page d’accueil" }] },
      { title: "Référencement", fields: seo },
    ],
  },
};

/** Contenus hors prestations, même éditeur : réalisations et FAQ. */
export const EXTRA_CATALOGS = {
  realisations: {
    label: "Réalisations", singular: "réalisation", path: "/realisations", section: "Contenus",
    groups: [
      { title: "Présentation", fields: [t("name", "Nom du projet"), t("client", "Client ou contexte (facultatif)"), t("category", "Catégorie", { list: true }), ta("description", "Description"), t("title", "Intention (accroche de la fiche)")] },
      { title: "Étude de cas", fields: [ta("challenge", "Enjeu du projet"), tags("choices", "Choix clés"), tags("technologies", "Technologies")] },
      { title: "Associations et liens", fields: [{ key: "services", kind: "relations", label: "Prestations concernées", source: "services" }, { key: "url", kind: "link", label: "Projet en ligne (https://…, facultatif)" }] },
      { title: "Visuel et affichage", fields: [...image, { key: "featured", kind: "bool", label: "Mise en avant", checkLabel: "Afficher en tête de liste et sur la page d’accueil" }] },
      { title: "Référencement", fields: seo },
    ],
  },
  faq: {
    label: "FAQ", singular: "question", path: null, section: "Contenus", nameKey: "question",
    groups: [
      { title: "Question", fields: [t("question", "Question"), ta("answer", "Réponse"), t("category", "Catégorie", { list: true })] },
      { title: "Affichage", fields: [{ key: "targets", kind: "relations", label: "Afficher sur", source: "targets" }] },
    ],
  },
};
export const ALL_CATALOGS = { ...CATALOGS, ...EXTRA_CATALOGS };
/** Adresse de la liste dans l’administration : /prestations (expertises, formations, logiciels) ou /contenus. */
export const baseOf = (collection) => (EXTRA_CATALOGS[collection] ? "/contenus" : "/prestations");

const allFields = (cat) => cat.groups.flatMap((g) => g.fields);
const nameOf = (entry) => entry?.draft?.name || entry?.draft?.question || entry?.draft?.title || entry?.slug;

/** Brouillon nettoyé : listes sans lignes vides, champs inconnus conservés (formats importés de Core/Studio). */
function cleanDraft(cat, state, slug) {
  const out = { ...state, id: state.id || slug };
  for (const field of allFields(cat)) {
    const v = out[field.key];
    if (field.kind === "tags") out[field.key] = (Array.isArray(v) ? v : []).map((x) => String(x).trim()).filter(Boolean);
    else if (field.kind === "list") out[field.key] = (Array.isArray(v) ? v : []).filter((item) => Object.values(item ?? {}).some((x) => String(x).trim()));
    else if (field.kind === "bool") out[field.key] = Boolean(v);
    else if (field.kind === "relations") out[field.key] = Array.isArray(v) ? v.filter(Boolean) : [];
    else if (typeof v === "string") out[field.key] = v.trim();
  }
  if (!out.media_id) delete out.media_id;
  return out;
}

function Tabs() {
  return (
    <nav className="a-tabs" aria-label="Catalogues">
      {Object.entries(CATALOGS).map(([key, cat]) => (
        <NavLink key={key} to={`/prestations/${key}`} className={({ isActive }) => (isActive ? "is-active" : "")}>{cat.label}</NavLink>
      ))}
    </nav>
  );
}

export default function Catalog() {
  const { collection = "services", id } = useParams();
  const cat = ALL_CATALOGS[collection];
  if (!cat) return <Notice tone="error">Catalogue inconnu.</Notice>;
  return id ? <ItemEditor key={`${collection}/${id}`} collection={collection} cat={cat} id={id} /> : <CatalogList key={collection} collection={collection} cat={cat} />;
}

function CatalogList({ collection, cat }) {
  const me = useMe();
  const confirm = useConfirm();
  const [busy, run] = useAction();
  const [showArchived, setShowArchived] = useState(false);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const { data, loading, error, reload } = useLoad(() => cms.entries(collection).then((rows) => rows), [collection]);
  const { data: archived, reload: reloadArchived } = useLoad(() => (showArchived ? api(`/api/v1/admin/cms/entries?collection=${collection}&include_archived=1`).then((r) => r.data.filter((e) => e.archived_at)) : Promise.resolve([])), [collection, showArchived]);
  const rows = useMemo(() => [...(data ?? [])].sort((a, b) => a.sort_order - b.sort_order || a.slug.localeCompare(b.slug)), [data]);
  const categories = [...new Set(rows.map((r) => r.draft?.category).filter(Boolean))].sort();
  const norm = (v) => String(v ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  const visible = rows.filter((r) => (!category || r.draft?.category === category) && norm(`${nameOf(r)} ${r.draft?.category} ${r.draft?.description}`).includes(norm(query)));
  const published = rows.filter((r) => r.published_revision_id);
  const canWrite = me.can("cms.write");
  const canPublish = me.can("cms.publish");

  const refresh = () => { reload(); reloadArchived(); };
  const move = async (index, delta) => {
    const ids = rows.map((r) => r.id);
    [ids[index], ids[index + delta]] = [ids[index + delta], ids[index]];
    if (await run(`move-${index}`, () => cms.reorder(collection, ids), "Ordre d’affichage mis à jour.")) reload();
  };
  const lastActive = (entry) => cat.keepOne && entry.published_revision_id && published.length <= 1;
  const toggle = async (entry) => {
    if (entry.published_revision_id) {
      if (lastActive(entry)) return void (await confirm({ title: "Dernière expertise active", message: "Le site doit présenter au moins une expertise : activez-en une autre avant de désactiver celle-ci.", confirmLabel: "Compris" }));
      if (!(await confirm({ title: `Désactiver « ${nameOf(entry)} » ?`, message: "Elle disparaît du site public. Son contenu et son historique sont conservés ; vous pourrez la réactiver.", confirmLabel: "Désactiver", danger: true }))) return;
      if (await run(entry.id, () => cms.action(entry, "unpublish"), "Désactivée : retirée du site.")) reload();
    } else if (await run(entry.id, () => cms.action(entry, "publish"), "Activée : visible sur le site.")) reload();
  };
  const remove = async (entry) => {
    if (lastActive(entry)) return void (await confirm({ title: "Dernière expertise active", message: "Le site doit présenter au moins une expertise.", confirmLabel: "Compris" }));
    if (!(await confirm({ title: `Supprimer « ${nameOf(entry)} » ?`, message: "Elle est retirée du site et de la liste. Rien n’est effacé définitivement : elle reste restaurable depuis « Éléments supprimés ».", confirmLabel: "Supprimer", danger: true }))) return;
    if (await run(entry.id, () => cms.action(entry, "archive"), "Supprimée (restaurable).")) refresh();
  };
  const restore = async (entry) => {
    if (await run(entry.id, () => cms.action(entry, "unarchive"), "Restaurée (non publiée : activez-la pour l’afficher).")) refresh();
  };
  const importStatic = async () => {
    if (!(await confirm({ title: "Reprendre les expertises actuelles du site ?", message: `Les ${staticServices.length} expertises affichées aujourd’hui sont copiées dans l’administration et publiées à l’identique : le site ne change pas, mais elles deviennent modifiables ici.`, confirmLabel: "Reprendre et publier" }))) return;
    await run("import", async () => {
      const all = (await api("/api/v1/admin/cms/entries?collection=services&include_archived=1")).data;
      for (const [index, item] of staticServices.entries()) {
        if (all.some((e) => e.slug === item.id)) continue;
        const created = await cms.create({ collection: "services", slug: item.id, sort_order: index, draft: { ...item } });
        await cms.action(created, "publish");
      }
    }, "Expertises reprises et publiées.");
    refresh();
  };

  return (
    <>
      <PageHeader
        eyebrow={cat.section ?? "Prestations"}
        title={cat.label}
        subtitle={cat.path ? `Création, ordre d’affichage, publication et contenu des ${cat.label.toLowerCase()} présentées sur le site (${cat.path}).` : "Questions et réponses affichées sous forme d’accordéon sur les pages et fiches choisies, dans l’ordre défini ici."}
        actions={canWrite && <Link className="a-btn a-btn-primary" to={`${baseOf(collection)}/${collection}/nouveau`}><Plus size={16} /> <span>Ajouter</span></Link>}
      />
      {!cat.section && <Tabs />}
      {error && <Notice tone="error" title="Liste indisponible">{error.message}</Notice>}
      {loading && !data && <Spinner />}
      {data && (
        <>
          {collection === "services" && rows.length === 0 && (
            <Notice tone="info" title="Les expertises sont encore celles intégrées au site" action={canWrite && canPublish && <Button icon={Import} onClick={importStatic} busy={busy === "import"}>Reprendre les {staticServices.length} expertises</Button>}>
              Reprenez-les pour pouvoir les modifier, les réordonner ou en ajouter. Le site reste identique.
            </Notice>
          )}
          <div className="a-toolbar">
            <TextInput type="search" value={query} onChange={setQuery} placeholder={`Rechercher une ${cat.singular}…`} aria-label="Rechercher" />
            <select className="a-input" value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Filtrer par catégorie">
              <option value="">Toutes les catégories</option>
              {categories.map((c) => <option key={c}>{c}</option>)}
            </select>
            <Toggle checked={showArchived} onChange={setShowArchived} label="Éléments supprimés" />
          </div>
          {visible.length === 0 ? (
            <Empty icon={LayoutGrid} title={rows.length ? "Aucun résultat" : `Aucune ${cat.singular} dans l’administration`}>{rows.length ? "Modifiez la recherche ou le filtre." : null}</Empty>
          ) : (
            <div className="a-card">
              <div className="a-table-wrap">
                <table className="a-table">
                  <thead><tr><th className="a-col-order">Ordre</th><th>Nom</th><th>Catégorie</th><th>Tarif</th><th>État</th><th /></tr></thead>
                  <tbody>
                    {visible.map((entry) => {
                      const index = rows.indexOf(entry);
                      const state = entryState(entry);
                      return (
                        <tr key={entry.id}>
                          <td className="a-col-order">
                            <button type="button" className="a-icon-btn" onClick={() => move(index, -1)} disabled={!canWrite || index === 0 || Boolean(query || category) || busy} aria-label="Monter"><ArrowUp size={15} /></button>
                            <button type="button" className="a-icon-btn" onClick={() => move(index, 1)} disabled={!canWrite || index === rows.length - 1 || Boolean(query || category) || busy} aria-label="Descendre"><ArrowDown size={15} /></button>
                          </td>
                          <td><Link className="a-strong-link" to={`${baseOf(collection)}/${collection}/${entry.id}`}>{nameOf(entry)}</Link><small className="a-sub">{cat.path ? `${cat.path}/${entry.slug}` : (entry.draft?.category || "Sans catégorie")}</small></td>
                          <td>{entry.draft?.category || "—"}</td>
                          <td>{entry.draft?.price || "—"}</td>
                          <td><StateBadge state={state.key === "published" ? { key: "published", label: "Active" } : state.key === "draft" ? { key: "draft", label: "Inactive" } : state} /></td>
                          <td className="a-cell-actions">
                            {canPublish && (
                              <Button variant="ghost" size="sm" icon={entry.published_revision_id ? PowerOff : Power} onClick={() => toggle(entry)} busy={busy === entry.id}>
                                {entry.published_revision_id ? "Désactiver" : "Activer"}
                              </Button>
                            )}
                            {canWrite && (canPublish || !entry.published_revision_id) && <Button variant="ghost" size="sm" icon={Trash2} onClick={() => remove(entry)} aria-label={`Supprimer ${nameOf(entry)}`} />}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
          {(query || category) && <p className="a-hint">L’ordre se modifie sans recherche ni filtre actifs.</p>}
          {showArchived && (
            <section className="a-card">
              <header className="a-card-head"><h2>Éléments supprimés</h2></header>
              {(archived ?? []).length === 0 ? <p className="a-hint">Aucun élément supprimé.</p> : (
                <ul className="a-list">
                  {archived.map((e) => (
                    <li key={e.id} className="a-list-row is-static">
                      <div><strong>{nameOf(e)}</strong><small>Supprimée le {formatDate(e.archived_at)}</small></div>
                      {canWrite && <Button variant="ghost" size="sm" icon={RotateCcw} onClick={() => restore(e)} busy={busy === e.id}>Restaurer</Button>}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
        </>
      )}
    </>
  );
}

/** Cibles d'affichage d'une question FAQ et liens vers les prestations : cases à cocher sur les contenus du site. */
const TARGET_PAGES = [["page:accueil", "Accueil"], ["page:studio", "Le studio"], ["page:expertises", "Expertises"], ["page:formations", "Formations (catalogue)"], ["page:solutions", "Logiciels (catalogue)"], ["page:realisations", "Réalisations"], ["page:contact", "Contact"]];
const TARGET_PATHS = { accueil: "/", studio: "/studio", expertises: "/expertises", formations: "/formations", solutions: "/solutions", realisations: "/realisations", contact: "/contact" };
function targetPath(target) {
  if (!target) return null;
  const [kind, id] = target.split(":");
  if (kind === "page") return TARGET_PATHS[id] ?? null;
  return { services: "/expertises", formations: "/formations", saas: "/solutions", realisations: "/realisations" }[kind] ? `${{ services: "/expertises", formations: "/formations", saas: "/solutions", realisations: "/realisations" }[kind]}/${id}` : null;
}
function RelationPicker({ source, value, onChange, disabled }) {
  const collections = source === "services" ? ["services"] : ["services", "formations", "saas", "realisations"];
  const { data, loading } = useLoad(() => Promise.all(collections.map((c) => cms.entries(c))), [source]);
  if (loading || !data) return <Spinner />;
  const groups = source === "services"
    ? [{ label: "Expertises", options: data[0].map((e) => [e.slug, nameOf(e)]) }]
    : [{ label: "Pages", options: TARGET_PAGES }, ...collections.map((c, i) => ({ label: ALL_CATALOGS[c].label, options: data[i].map((e) => [`${c}:${e.slug}`, nameOf(e)]) }))];
  const toggle = (key) => onChange(value.includes(key) ? value.filter((v) => v !== key) : [...value, key]);
  return (
    <div className="a-relations">
      {groups.map((g) => (
        <fieldset key={g.label}>
          <legend>{g.label}</legend>
          {g.options.length === 0 && <p className="a-hint">Aucun élément.</p>}
          {g.options.map(([key, label]) => (
            <label key={key} className="a-check"><input type="checkbox" checked={value.includes(key)} onChange={() => toggle(key)} disabled={disabled} /> {label}</label>
          ))}
        </fieldset>
      ))}
    </div>
  );
}

function IconPicker({ value, onChange, disabled }) {
  return (
    <select className="a-input" value={value || ""} onChange={(e) => onChange(e.target.value)} disabled={disabled}>
      <option value="">Par défaut</option>
      {ICONS.map((i) => <option key={i} value={i}>{i}</option>)}
    </select>
  );
}

function ItemEditor({ collection, cat, id }) {
  const isNew = id === "nouveau";
  const me = useMe();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const [busy, run] = useAction();
  const { data, loading, error, setData } = useLoad(() => (isNew ? cms.entries(collection).then((rows) => ({ rows, entry: null })) : Promise.all([cms.entries(collection), cms.entry(id)]).then(([rows, entry]) => ({ rows, entry }))), [collection, id]);
  const entry = data?.entry ?? null;
  const [state, setState] = useState(null);
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [baseline, setBaseline] = useState("");
  const [preview, setPreview] = useState(false);
  const [versions, setVersions] = useState(false);
  const canWrite = me.can("cms.write");
  const canPublish = me.can("cms.publish");

  useEffect(() => {
    if (!data) return;
    const initial = entry ? { ...entry.draft } : { name: "", featured: false };
    setState(initial);
    setSlug(entry?.slug ?? "");
    setBaseline(JSON.stringify(initial));
  }, [data, entry]);

  const categories = useMemo(() => [...new Set((data?.rows ?? []).map((r) => r.draft?.category).filter(Boolean))].sort(), [data]);
  const dirty = state ? JSON.stringify(state) !== baseline || Boolean(isNew && slug) : false;
  useUnsavedGuard(dirty);
  if (error) return <Notice tone="error" title="Élément indisponible">{error.message}</Notice>;
  if (loading || !state) return <Spinner />;

  const nameKey = cat.nameKey ?? "name";
  const effectiveSlug = isNew ? (slugTouched ? slug : slugify(state[nameKey])) : entry.slug;
  // Aperçu : la fiche publique, ou pour une question de FAQ la première page où elle s'affiche.
  const previewPath = cat.path ? `${cat.path}/${entry?.slug}` : targetPath((state.targets ?? [])[0]);
  const set = (key, v) => setState((s) => ({ ...s, [key]: v }));
  const accept = (next) => { setData((d) => ({ ...d, entry: next })); };

  const save = async () => {
    if (!String(state[nameKey] ?? "").trim() || (collection === "faq" && !String(state.answer ?? "").trim())) { await confirm({ title: collection === "faq" ? "Question et réponse requises" : "Nom requis", message: "Complétez ce champ avant d’enregistrer.", confirmLabel: "Compris" }); return null; }
    const draft = cleanDraft(cat, state, effectiveSlug);
    if (isNew) {
      const created = await run("save", () => cms.create({ collection, slug: effectiveSlug, sort_order: (data.rows ?? []).length, draft }), "Brouillon créé (inactif tant qu’il n’est pas publié).");
      if (created) navigate(`${baseOf(collection)}/${collection}/${created.id}`, { replace: true });
      return created ?? null;
    }
    const next = await run("save", () => cms.update(entry, { draft }), "Brouillon enregistré.");
    if (next) { accept(next); setState({ ...next.draft }); setBaseline(JSON.stringify({ ...next.draft })); }
    return next ?? null;
  };
  const publish = async () => {
    const current = dirty ? await save() : entry;
    if (!current || isNew) return;
    const next = await run("publish", () => cms.action(current, "publish"), entry.published_revision_id ? "Modifications publiées sur le site." : "Publiée : visible sur le site.");
    if (next) accept(next);
  };
  const openPreview = async () => {
    if (dirty) { const saved = await save(); if (!saved || isNew) return; }
    setPreview(true);
  };
  const state_ = entryState(entry);

  return (
    <>
      <PageHeader
        eyebrow={<Link to={`${baseOf(collection)}/${collection}`} className="a-back"><ArrowLeft size={14} /> {cat.label}</Link>}
        title={isNew ? `Nouvelle ${cat.singular}` : nameOf(entry)}
        subtitle={<>
          {!isNew && <StateBadge state={state_.key === "published" ? { key: "published", label: "Active" } : state_.key === "draft" ? { key: "draft", label: "Inactive (non publiée)" } : state_} />}
          {dirty && <Badge tone="warning">Modifications non enregistrées</Badge>}
          {!isNew && <span className="a-meta">Modifiée le {formatDate(entry.updated_at)}</span>}
        </>}
        actions={<>
          {entry?.published_revision_id && <Button variant="ghost" icon={History} onClick={() => setVersions(true)}>Versions</Button>}
          {!isNew && previewPath && <Button variant="ghost" icon={Eye} onClick={openPreview}>Aperçu</Button>}
          {canWrite && <Button variant="secondary" icon={Save} onClick={save} busy={busy === "save"} disabled={!dirty}>Enregistrer le brouillon</Button>}
          {canPublish && !isNew && <Button icon={Send} onClick={publish} busy={busy === "publish"} disabled={state_.key === "published" && !dirty}>{entry.published_revision_id ? "Publier" : "Publier (activer)"}</Button>}
        </>}
      />
      {entry?.archived_at && <Notice tone="info">Élément supprimé : restaurez-le depuis la liste pour le modifier.</Notice>}
      <div className="a-editor">
        <div className="a-editor-main">
          {isNew && (
            <section className="a-card">
              <header className="a-card-head"><h2>Adresse</h2></header>
              <Field label="Identifiant" hint={cat.path ? `Adresse sur le site : ${cat.path}/${effectiveSlug || "…"} (non modifiable après publication).` : "Identifiant technique de la question."} htmlFor="slug">
                <TextInput id="slug" value={effectiveSlug} onChange={(v) => { setSlugTouched(true); setSlug(slugify(v)); }} />
              </Field>
            </section>
          )}
          {cat.groups.map((group) => (
            <section key={group.title} className="a-card">
              <header className="a-card-head"><h2>{group.title}</h2></header>
              <div className="a-fields">
                {group.fields.map((field) => {
                  if (field.kind === "icon") return <Field key={field.key} label={field.label}><IconPicker value={state.icon} onChange={(v) => set("icon", v)} disabled={!canWrite} /></Field>;
                  if (field.kind === "relations") return <Field key={field.key} label={field.label}><RelationPicker source={field.source} value={state[field.key] ?? []} onChange={(v) => set(field.key, v)} disabled={!canWrite} /></Field>;
                  if (field.kind === "select") {
                    return (
                      <Field key={field.key} label={field.label}>
                        <select className="a-input" value={state[field.key] || ""} onChange={(e) => set(field.key, e.target.value)} disabled={!canWrite}>
                          <option value="">—</option>
                          {field.options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                        </select>
                      </Field>
                    );
                  }
                  if (field.list) {
                    return (
                      <Field key={field.key} label={field.label} htmlFor={`f-${field.key}`}>
                        <TextInput id={`f-${field.key}`} list={`dl-${field.key}`} value={state[field.key]} onChange={(v) => set(field.key, v)} disabled={!canWrite} />
                        <datalist id={`dl-${field.key}`}>{categories.map((c) => <option key={c} value={c} />)}</datalist>
                      </Field>
                    );
                  }
                  return <FieldEditor key={field.key} id={`f-${field.key}`} field={field} value={field.kind === "image" ? state.media_id || state.mediaId || "" : state[field.key]} onChange={(v) => set(field.key, v)} disabled={!canWrite} />;
                })}
              </div>
            </section>
          ))}
        </div>
        <aside className="a-editor-side">
          <section className="a-card">
            <header className="a-card-head"><h2>Historique</h2></header>
            <EntryHistory entry={entry} />
          </section>
          <section className="a-card a-help">
            <p><strong>Inactive</strong> : enregistrée mais absente du site.</p>
            <p><strong>Publier</strong> : visible immédiatement sur {cat.path}.</p>
            <p>L’ordre, l’activation et la suppression se gèrent depuis la liste.</p>
            {!isNew && previewPath && <Button variant="ghost" size="sm" onClick={() => window.open(previewPath, "_blank", "noopener")}>Voir la page publique</Button>}
          </section>
        </aside>
      </div>
      {!isNew && previewPath && <PreviewDialog open={preview} onClose={() => setPreview(false)} path={previewPath} />}
      {!isNew && <RevisionsDialog open={versions} onClose={() => setVersions(false)} entry={entry} onRestored={(next) => { accept(next); setState({ ...next.draft }); setBaseline(JSON.stringify({ ...next.draft })); }} describe={(c) => c?.name ?? ""} />}
    </>
  );
}
