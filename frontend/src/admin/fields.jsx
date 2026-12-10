// Éditeurs de champs communs aux pages, aux paramètres et aux prestations.
import React, { useState } from "react";
import { ArrowDown, ArrowUp, ImagePlus, Plus, RotateCcw, Trash2 } from "lucide-react";
import { Button, Field, TextInput } from "./ui.jsx";
import { MediaPicker, MediaThumb } from "./pages/Media.jsx";

export const RICH_HINT = "Mise en forme : *italique d’accent*, **gras**, retour à la ligne = saut de ligne, [br-mobile] / [br-desktop] saut sur mobile ou ordinateur seulement, [texte](/lien) pour un lien.";

/** Un champ selon sa nature (text, textarea, rich, link, image, list, tags). */
export function FieldEditor({ field, value, onChange, id, disabled }) {
  const isDefault = field.default !== undefined && JSON.stringify(value) === JSON.stringify(field.default);
  const reset = field.default !== undefined && !isDefault && field.kind !== "image" ? (
    <button type="button" className="a-reset" onClick={() => onChange(field.default)} disabled={disabled} title="Rétablir le texte d’origine">
      <RotateCcw size={13} aria-hidden="true" /> Texte d’origine
    </button>
  ) : null;
  const label = <>{field.label}{reset}</>;
  switch (field.kind) {
    case "list":
      return <Field label={label}><ListEditor field={field} value={Array.isArray(value) ? value : []} onChange={onChange} disabled={disabled} /></Field>;
    case "tags":
      return (
        <Field label={label} hint="Une valeur par ligne." htmlFor={id}>
          <TextInput id={id} multiline rows={3} value={(value || []).join("\n")} onChange={(v) => onChange(v.split("\n"))} disabled={disabled} />
        </Field>
      );
    case "image":
      return <Field label={label} hint={field.hint ?? "Laisser vide pour conserver le visuel d’origine."}><ImageField value={value} onChange={onChange} disabled={disabled} /></Field>;
    case "rich":
      return (
        <Field label={label} hint={RICH_HINT} htmlFor={id}>
          <TextInput id={id} multiline rows={Math.min(8, Math.max(2, String(value ?? "").split("\n").length + 1))} value={value} onChange={onChange} disabled={disabled} />
        </Field>
      );
    case "textarea":
      return <Field label={label} hint={field.hint} htmlFor={id}><TextInput id={id} multiline rows={4} value={value} onChange={onChange} disabled={disabled} /></Field>;
    case "link":
      return <Field label={label} hint={field.hint ?? "Chemin du site (/contact) ou adresse complète (https://…)."} htmlFor={id}><TextInput id={id} value={value} onChange={onChange} placeholder="/contact" disabled={disabled} /></Field>;
    case "choice":
      return (
        <Field label={label} htmlFor={id}>
          <select id={id} className="a-input" value={value ?? field.default} onChange={(e) => onChange(e.target.value)} disabled={disabled}>
            {field.options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select>
        </Field>
      );
    case "bool":
      return (
        <Field label={field.label}>
          <label className="a-check"><input type="checkbox" checked={Boolean(value)} onChange={(e) => onChange(e.target.checked)} disabled={disabled} /> {field.checkLabel ?? "Oui"}</label>
        </Field>
      );
    default:
      return <Field label={label} hint={field.hint} htmlFor={id}><TextInput id={id} value={value} onChange={onChange} disabled={disabled} maxLength={field.max} /></Field>;
  }
}

function ListEditor({ field, value, onChange, disabled }) {
  const update = (i, key, v) => onChange(value.map((item, j) => (j === i ? { ...item, [key]: v } : item)));
  const move = (i, d) => {
    const next = [...value];
    [next[i], next[i + d]] = [next[i + d], next[i]];
    onChange(next);
  };
  const blank = Object.fromEntries((field.itemFields ?? []).map((f) => [f.key, ""]));
  return (
    <div className="a-list-editor">
      {value.length === 0 && <p className="a-hint">Aucun élément : rien ne sera affiché.</p>}
      {value.map((item, i) => (
        <div className="a-list-item" key={i}>
          <div className="a-list-item-head">
            <span>N° {i + 1}</span>
            <div>
              <button type="button" className="a-icon-btn" onClick={() => move(i, -1)} disabled={disabled || i === 0} aria-label="Monter"><ArrowUp size={15} /></button>
              <button type="button" className="a-icon-btn" onClick={() => move(i, 1)} disabled={disabled || i === value.length - 1} aria-label="Descendre"><ArrowDown size={15} /></button>
              <button type="button" className="a-icon-btn is-danger" onClick={() => onChange(value.filter((_, j) => j !== i))} disabled={disabled} aria-label="Retirer"><Trash2 size={15} /></button>
            </div>
          </div>
          <div className={`a-list-item-fields${(field.itemFields ?? []).length > 1 ? " is-grid" : ""}`}>
            {(field.itemFields ?? []).map((sub) => (
              <Field key={sub.key} label={sub.label}>
                <TextInput multiline={sub.kind === "textarea" || sub.kind === "rich"} rows={2} value={item?.[sub.key]} onChange={(v) => update(i, sub.key, v)} disabled={disabled} />
              </Field>
            ))}
          </div>
        </div>
      ))}
      <Button variant="ghost" size="sm" icon={Plus} onClick={() => onChange([...value, blank])} disabled={disabled || value.length >= 40}>Ajouter</Button>
    </div>
  );
}

function ImageField({ value, onChange, disabled }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="a-image-field">
      {value ? <MediaThumb id={value} /> : <div className="a-image-empty"><ImagePlus size={20} aria-hidden="true" /> Visuel d’origine</div>}
      <div className="a-image-actions">
        <Button variant="ghost" size="sm" onClick={() => setOpen(true)} disabled={disabled}>{value ? "Changer" : "Choisir dans la médiathèque"}</Button>
        {value && <Button variant="ghost" size="sm" onClick={() => onChange("")} disabled={disabled}>Retirer</Button>}
      </div>
      <MediaPicker open={open} onClose={() => setOpen(false)} onPick={(id) => { onChange(id); setOpen(false); }} />
    </div>
  );
}
