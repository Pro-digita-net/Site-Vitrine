import React, { useEffect, useMemo, useRef, useState } from "react";
import { Copy, FileText, Image as ImageIcon, Send, Trash2, Upload } from "lucide-react";
import { api, cms, entryState, formatBytes, formatDate, publicMediaUrl, slugify } from "../api.js";
import { useMe } from "../context.js";
import { Badge, Button, Dialog, Empty, Field, Notice, PageHeader, Spinner, StateBadge, TextInput, Toggle, useAction, useConfirm, useLoad, useToast } from "../ui.jsx";

const ACCEPT = "image/png,image/jpeg,image/gif,image/webp,image/avif,application/pdf";

// Médias connus (entrées « media » + fichiers), partagés entre la médiathèque, le sélecteur et les vignettes.
let mediaCache = null;
export function loadMedia(force = false) {
  if (force || !mediaCache) {
    mediaCache = Promise.all([
      api("/api/v1/admin/cms/entries?collection=media&include_archived=1").then((r) => r.data),
      cms.files(),
    ]).then(([entries, files]) => {
      const byFile = Object.fromEntries(files.map((f) => [f.id, f]));
      return { entries: entries.map((e) => ({ ...e, file: byFile[e.file_id] ?? null })), files };
    }).catch((error) => { mediaCache = null; throw error; });
  }
  return mediaCache;
}

const isImage = (entry) => String(entry?.file?.media_type ?? "").startsWith("image/");

/** Vignette d'un média : adresse publique s'il est publié, sinon lecture authentifiée du fichier. */
export function MediaThumb({ id, entry: given, className = "" }) {
  const [entry, setEntry] = useState(given ?? null);
  const [src, setSrc] = useState("");
  useEffect(() => {
    let alive = true;
    if (given) setEntry(given);
    else loadMedia().then(({ entries }) => { if (alive) setEntry(entries.find((e) => e.id === id) ?? null); }).catch(() => {});
    return () => { alive = false; };
  }, [id, given]);
  useEffect(() => {
    if (!entry || !isImage(entry)) return undefined;
    if (entry.published_revision_id && !entry.archived_at) { setSrc(publicMediaUrl(entry.id)); return undefined; }
    let url = "";
    cms.fileContent(entry.file_id).then((blob) => { url = URL.createObjectURL(blob); setSrc(url); }).catch(() => setSrc(""));
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [entry]);
  if (!entry) return <div className={`a-thumb is-missing ${className}`}><ImageIcon size={20} aria-hidden="true" /><small>Média introuvable</small></div>;
  if (!isImage(entry)) return <div className={`a-thumb is-doc ${className}`}><FileText size={22} aria-hidden="true" /><small>{entry.file?.name ?? entry.slug}</small></div>;
  return <div className={`a-thumb ${className}`}>{src ? <img src={src} alt={entry.draft?.alt ?? ""} loading="lazy" /> : <ImageIcon size={20} aria-hidden="true" />}</div>;
}

/** Import d'un fichier : dépôt (type contrôlé par le serveur), entrée de médiathèque, publication si autorisée. */
async function uploadOne(file, canPublish) {
  const stored = await cms.upload(file);
  const base = slugify(file.name.replace(/\.[^.]+$/, "")).slice(0, 80);
  const draft = { name: file.name, alt: "", folder: "" };
  let entry = null;
  for (let attempt = 0; attempt < 3 && !entry; attempt += 1) {
    const slug = attempt === 0 ? base : `${base}-${Math.random().toString(36).slice(2, 6)}`;
    try { entry = await cms.create({ collection: "media", slug, draft, file_id: stored.id }); } catch (error) { if (error.status !== 409) throw error; }
  }
  if (!entry) throw new Error("Impossible de créer l’entrée de médiathèque.");
  return canPublish ? cms.action(entry, "publish") : entry;
}

function UploadZone({ onDone, compact = false }) {
  const me = useMe();
  const toast = useToast();
  const input = useRef(null);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const handle = async (files) => {
    if (!files?.length) return;
    setBusy(true);
    let ok = 0;
    const created = [];
    for (const file of files) {
      try { created.push(await uploadOne(file, me.can("cms.publish"))); ok += 1; } catch (error) { toast(`${file.name} : ${error.message}`, "error"); }
    }
    setBusy(false);
    if (ok) toast(`${ok} fichier${ok > 1 ? "s" : ""} importé${ok > 1 ? "s" : ""}.`);
    await loadMedia(true).catch(() => {});
    onDone?.(created);
  };
  if (!me.can("cms.write")) return null;
  return (
    <div
      className={`a-dropzone${over ? " is-over" : ""}${compact ? " is-compact" : ""}`}
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); handle([...e.dataTransfer.files]); }}
    >
      <Upload size={20} aria-hidden="true" />
      <div>
        <strong>Déposez vos fichiers ici</strong>
        <small>Images PNG, JPEG, GIF, WebP, AVIF ou documents PDF · 10 Mo maximum chacun</small>
      </div>
      <Button variant="secondary" onClick={() => input.current?.click()} busy={busy}>Choisir des fichiers</Button>
      <input ref={input} type="file" accept={ACCEPT} multiple hidden onChange={(e) => { handle([...e.target.files]); e.target.value = ""; }} />
    </div>
  );
}

function useMediaList() {
  const state = useLoad(() => loadMedia(true), []);
  return state;
}

function filterEntries(entries, query, type) {
  const norm = (v) => String(v ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  return entries.filter((e) => (type === "all" || (type === "image" ? isImage(e) : !isImage(e)))
    && norm(`${e.draft?.name} ${e.draft?.alt} ${e.draft?.folder} ${e.slug} ${e.file?.name}`).includes(norm(query)));
}

export default function Media() {
  const me = useMe();
  const { data, loading, error, reload } = useMediaList();
  const [query, setQuery] = useState("");
  const [type, setType] = useState("all");
  const [showArchived, setShowArchived] = useState(false);
  const [selected, setSelected] = useState(null);
  const entries = useMemo(() => (data?.entries ?? []).filter((e) => showArchived || !e.archived_at), [data, showArchived]);
  const list = filterEntries(entries, query, type);
  const orphans = (data?.files ?? []).filter((f) => !(data?.entries ?? []).some((e) => e.file_id === f.id));

  return (
    <>
      <PageHeader eyebrow="Ressources" title="Médiathèque" subtitle="Images et documents utilisables dans les pages et les prestations. Un média publié est accessible sur le site ; il ne peut être supprimé tant qu’un contenu l’utilise." />
      <UploadZone onDone={() => reload()} />
      {error && <Notice tone="error" title="Médiathèque indisponible">{error.message}</Notice>}
      {loading && !data && <Spinner />}
      {data && (
        <>
          <div className="a-toolbar">
            <TextInput type="search" value={query} onChange={setQuery} placeholder="Rechercher (nom, texte alternatif, dossier)…" aria-label="Rechercher un média" />
            <select className="a-input" value={type} onChange={(e) => setType(e.target.value)} aria-label="Type de média">
              <option value="all">Tous les types</option><option value="image">Images</option><option value="doc">Documents</option>
            </select>
            <Toggle checked={showArchived} onChange={setShowArchived} label="Médias supprimés" />
            <span className="a-meta">{list.length} média{list.length > 1 ? "s" : ""}</span>
          </div>
          {list.length === 0 ? <Empty icon={ImageIcon} title="Aucun média">{entries.length ? "Modifiez la recherche." : "Importez une première image."}</Empty> : (
            <div className="a-media-grid">
              {list.map((e) => (
                <button key={e.id} type="button" className={`a-media-card${e.archived_at ? " is-archived" : ""}`} onClick={() => setSelected(e)}>
                  <MediaThumb entry={e} id={e.id} />
                  <span className="a-media-name">{e.draft?.name || e.file?.name || e.slug}</span>
                  <span className="a-media-meta">{e.file ? `${e.file.media_type.split("/")[1].toUpperCase()} · ${formatBytes(e.file.size_bytes)}` : "Fichier absent"}</span>
                  <StateBadge state={e.published_revision_id && !e.archived_at ? { key: "published", label: "Disponible" } : entryState(e)} />
                </button>
              ))}
            </div>
          )}
          {orphans.length > 0 && me.can("cms.write") && <OrphanFiles files={orphans} onDone={reload} />}
        </>
      )}
      <MediaDetail entry={selected} onClose={() => setSelected(null)} onChanged={() => { setSelected(null); reload(); }} />
    </>
  );
}

function OrphanFiles({ files, onDone }) {
  const [busy, run] = useAction();
  const me = useMe();
  const attach = async (file) => {
    await run(file.id, async () => {
      const entry = await cms.create({ collection: "media", slug: `${slugify(file.name.replace(/\.[^.]+$/, ""))}-${file.id.slice(0, 4)}`, draft: { name: file.name, alt: "", folder: "" }, file_id: file.id });
      if (me.can("cms.publish")) await cms.action(entry, "publish");
    }, "Fichier ajouté à la médiathèque.");
    onDone();
  };
  return (
    <section className="a-card">
      <header className="a-card-head"><h2>Fichiers déposés sans fiche</h2></header>
      <ul className="a-list">
        {files.map((f) => (
          <li key={f.id} className="a-list-row is-static">
            <div><strong>{f.name}</strong><small>{f.media_type} · {formatBytes(f.size_bytes)} · {formatDate(f.created_at)}</small></div>
            <Button variant="ghost" size="sm" onClick={() => attach(f)} busy={busy === f.id}>Ajouter à la médiathèque</Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function MediaDetail({ entry, onClose, onChanged }) {
  const me = useMe();
  const toast = useToast();
  const confirm = useConfirm();
  const [busy, run] = useAction();
  const [form, setForm] = useState({ name: "", alt: "", folder: "" });
  useEffect(() => { if (entry) setForm({ name: entry.draft?.name ?? "", alt: entry.draft?.alt ?? "", folder: entry.draft?.folder ?? "" }); }, [entry]);
  if (!entry) return null;
  const published = Boolean(entry.published_revision_id) && !entry.archived_at;
  const url = `${window.location.origin}${publicMediaUrl(entry.id)}`;
  const canWrite = me.can("cms.write") && !entry.archived_at;
  const save = async (andPublish) => {
    const draft = { ...entry.draft, name: form.name.trim(), alt: form.alt.trim(), folder: form.folder.trim() };
    const ok = await run("save", async () => {
      let next = await cms.update(entry, { draft });
      if (andPublish) next = await cms.action(next, "publish");
      return next;
    }, andPublish ? "Média enregistré et disponible." : "Média enregistré.");
    if (ok) { await loadMedia(true).catch(() => {}); onChanged(); }
  };
  const remove = async () => {
    if (!(await confirm({ title: "Supprimer ce média ?", message: "Il ne sera plus disponible sur le site. Refusé s’il est encore utilisé par une page ou une prestation. Le fichier reste conservé (restauration possible).", confirmLabel: "Supprimer", danger: true }))) return;
    const ok = await run("archive", () => cms.action(entry, "archive"), "Média supprimé.");
    if (ok) { await loadMedia(true).catch(() => {}); onChanged(); }
  };
  const restore = async () => {
    const ok = await run("restore", () => cms.action(entry, "unarchive"), "Média restauré.");
    if (ok) { await loadMedia(true).catch(() => {}); onChanged(); }
  };
  return (
    <Dialog open onClose={onClose} title={entry.draft?.name || entry.slug} side
      footer={<>
        {entry.archived_at ? me.can("cms.write") && <Button variant="secondary" onClick={restore} busy={busy === "restore"}>Restaurer</Button> : <>
          {me.can("cms.write") && <Button variant="ghost" icon={Trash2} onClick={remove} busy={busy === "archive"}>Supprimer</Button>}
          {canWrite && <Button variant="secondary" onClick={() => save(false)} busy={busy === "save"}>Enregistrer</Button>}
          {canWrite && me.can("cms.publish") && <Button icon={Send} onClick={() => save(true)} busy={busy === "save"}>{published ? "Enregistrer et publier" : "Rendre disponible"}</Button>}
        </>}
      </>}
    >
      <MediaThumb entry={entry} id={entry.id} className="is-large" />
      <dl className="a-dl">
        <dt>Fichier</dt><dd>{entry.file?.name ?? "—"}</dd>
        <dt>Type</dt><dd>{entry.file?.media_type ?? "—"} · {formatBytes(entry.file?.size_bytes)}</dd>
        <dt>Ajouté le</dt><dd>{formatDate(entry.created_at)}</dd>
        <dt>État</dt><dd>{published ? <Badge tone="success">Disponible sur le site</Badge> : <Badge>{entry.archived_at ? "Supprimé" : "Non publié"}</Badge>}</dd>
      </dl>
      {published && (
        <Field label="Adresse publique">
          <div className="a-copy">
            <code>{url}</code>
            <Button variant="ghost" size="sm" icon={Copy} onClick={() => navigator.clipboard.writeText(url).then(() => toast("Adresse copiée."), () => toast("Copie impossible.", "error"))} aria-label="Copier l’adresse" />
          </div>
        </Field>
      )}
      <div className="a-fields">
        <Field label="Nom" htmlFor="m-name"><TextInput id="m-name" value={form.name} onChange={(v) => setForm((f) => ({ ...f, name: v }))} disabled={!canWrite} /></Field>
        <Field label="Texte alternatif (description pour l’accessibilité)" htmlFor="m-alt"><TextInput id="m-alt" multiline rows={2} value={form.alt} onChange={(v) => setForm((f) => ({ ...f, alt: v }))} disabled={!canWrite} /></Field>
        <Field label="Dossier" htmlFor="m-folder"><TextInput id="m-folder" value={form.folder} onChange={(v) => setForm((f) => ({ ...f, folder: v }))} disabled={!canWrite} /></Field>
      </div>
    </Dialog>
  );
}

/** Sélection d'un média (images uniquement) ; un média non publié est rendu disponible au moment du choix. */
export function MediaPicker({ open, onClose, onPick }) {
  const me = useMe();
  const [busy, run] = useAction();
  const [query, setQuery] = useState("");
  const { data, loading, error, reload } = useLoad(() => (open ? loadMedia() : Promise.resolve(null)), [open]);
  const list = filterEntries((data?.entries ?? []).filter((e) => !e.archived_at && isImage(e)), query, "all");
  const pick = async (entry) => {
    if (entry.published_revision_id) return onPick(entry.id);
    if (!me.can("cms.publish")) return run("x", () => Promise.reject(new Error("Ce média n’est pas publié et votre compte ne peut pas le publier.")));
    const next = await run(entry.id, () => cms.action(entry, "publish"), "Média rendu disponible.");
    if (next) { await loadMedia(true).catch(() => {}); onPick(entry.id); }
  };
  return (
    <Dialog open={open} onClose={onClose} title="Choisir un visuel" wide>
      <UploadZone compact onDone={async (created) => { reload(); if (created.length === 1 && created[0].published_revision_id) onPick(created[0].id); }} />
      <div className="a-toolbar"><TextInput type="search" value={query} onChange={setQuery} placeholder="Rechercher…" aria-label="Rechercher un média" /></div>
      {error && <Notice tone="error">{error.message}</Notice>}
      {loading && <Spinner />}
      {data && (list.length ? (
        <div className="a-media-grid is-picker">
          {list.map((e) => (
            <button key={e.id} type="button" className="a-media-card" onClick={() => pick(e)} disabled={Boolean(busy)}>
              <MediaThumb entry={e} id={e.id} />
              <span className="a-media-name">{e.draft?.name || e.slug}</span>
              {!e.published_revision_id && <Badge>Sera rendu disponible</Badge>}
            </button>
          ))}
        </div>
      ) : <Empty icon={ImageIcon} title="Aucune image disponible">Importez une image ci-dessus.</Empty>)}
    </Dialog>
  );
}
