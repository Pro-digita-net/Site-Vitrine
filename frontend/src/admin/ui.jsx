// Composants communs de l'administration : boutons, champs, pastilles, dialogues, notifications.
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, Info, Loader2, X } from "lucide-react";

export function Button({ variant = "primary", size, icon: IconCmp, busy = false, children, className = "", ...props }) {
  return (
    <button type="button" className={`a-btn a-btn-${variant}${size ? ` a-btn-${size}` : ""} ${className}`} disabled={busy || props.disabled} {...props}>
      {busy ? <Loader2 size={16} className="a-spin" aria-hidden="true" /> : IconCmp ? <IconCmp size={16} aria-hidden="true" /> : null}
      {children && <span>{children}</span>}
    </button>
  );
}

export function Badge({ tone = "neutral", children }) {
  return <span className={`a-badge a-badge-${tone}`}>{children}</span>;
}
const STATE_TONE = { published: "success", pending: "warning", draft: "neutral", archived: "muted", default: "muted" };
export const StateBadge = ({ state }) => <Badge tone={STATE_TONE[state.key] ?? "neutral"}>{state.label}</Badge>;

export function Field({ label, hint, error, children, htmlFor }) {
  return (
    <div className={`a-field${error ? " has-error" : ""}`}>
      {label && <label htmlFor={htmlFor}>{label}</label>}
      {children}
      {hint && !error && <p className="a-hint">{hint}</p>}
      {error && <p className="a-error-text">{error}</p>}
    </div>
  );
}

export function TextInput({ value, onChange, multiline = false, rows = 3, ...props }) {
  const Tag = multiline ? "textarea" : "input";
  return <Tag className="a-input" value={value ?? ""} onChange={(e) => onChange(e.target.value)} rows={multiline ? rows : undefined} {...props} />;
}

export function Toggle({ checked, onChange, label, disabled }) {
  return (
    <label className={`a-toggle${disabled ? " is-disabled" : ""}`}>
      <input type="checkbox" checked={Boolean(checked)} onChange={(e) => onChange(e.target.checked)} disabled={disabled} />
      <span className="a-toggle-track" aria-hidden="true"><span /></span>
      <span>{label}</span>
    </label>
  );
}

export function Spinner({ label = "Chargement…" }) {
  return <div className="a-loading" role="status"><Loader2 size={20} className="a-spin" aria-hidden="true" /> {label}</div>;
}

export function Notice({ tone = "info", title, children, action }) {
  const Icon = tone === "error" ? AlertTriangle : tone === "success" ? CheckCircle2 : Info;
  return (
    <div className={`a-notice a-notice-${tone}`} role={tone === "error" ? "alert" : "status"}>
      <Icon size={18} aria-hidden="true" />
      <div>{title && <strong>{title}</strong>}{children && <div>{children}</div>}</div>
      {action}
    </div>
  );
}

export function Empty({ icon: IconCmp, title, children, action }) {
  return (
    <div className="a-empty">
      {IconCmp && <IconCmp size={28} aria-hidden="true" />}
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}

export function PageHeader({ title, subtitle, actions, eyebrow }) {
  return (
    <header className="a-page-header">
      <div>
        {eyebrow && <p className="a-eyebrow">{eyebrow}</p>}
        <h1>{title}</h1>
        {subtitle && <p className="a-subtitle">{subtitle}</p>}
      </div>
      {actions && <div className="a-page-actions">{actions}</div>}
    </header>
  );
}

/** Panneau latéral ou boîte de dialogue modale, fermeture par Échap. */
export function Dialog({ open, onClose, title, children, footer, wide = false, side = false }) {
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    ref.current?.focus();
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className={`a-overlay${side ? " is-side" : ""}`} onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`a-dialog${wide ? " is-wide" : ""}${side ? " is-side" : ""}`} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={ref}>
        <header>
          <h2>{title}</h2>
          <button type="button" className="a-icon-btn" onClick={onClose} aria-label="Fermer"><X size={18} /></button>
        </header>
        <div className="a-dialog-body">{children}</div>
        {footer && <footer>{footer}</footer>}
      </div>
    </div>
  );
}

const ConfirmContext = createContext(null);
const ToastContext = createContext(null);

export function UiProvider({ children }) {
  const [confirmState, setConfirmState] = useState(null);
  const [toasts, setToasts] = useState([]);
  const confirm = useCallback((options) => new Promise((resolve) => setConfirmState({ ...options, resolve })), []);
  const toast = useCallback((message, tone = "success") => {
    const id = Math.random().toString(36).slice(2);
    setToasts((t) => [...t, { id, message, tone }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), tone === "error" ? 8000 : 4000);
  }, []);
  const close = (value) => { confirmState?.resolve(value); setConfirmState(null); };
  return (
    <ConfirmContext.Provider value={confirm}>
      <ToastContext.Provider value={toast}>
        {children}
        <Dialog
          open={Boolean(confirmState)}
          onClose={() => close(false)}
          title={confirmState?.title ?? ""}
          footer={<>
            <Button variant="ghost" onClick={() => close(false)}>Annuler</Button>
            <Button variant={confirmState?.danger ? "danger" : "primary"} onClick={() => close(true)}>{confirmState?.confirmLabel ?? "Confirmer"}</Button>
          </>}
        >
          <p>{confirmState?.message}</p>
        </Dialog>
        <div className="a-toasts" aria-live="polite">
          {toasts.map((t) => <div key={t.id} className={`a-toast a-toast-${t.tone}`}>{t.tone === "error" ? <AlertTriangle size={16} /> : <CheckCircle2 size={16} />}<span>{t.message}</span></div>)}
        </div>
      </ToastContext.Provider>
    </ConfirmContext.Provider>
  );
}
export const useConfirm = () => useContext(ConfirmContext);
export const useToast = () => useContext(ToastContext);

/** Exécute une action asynchrone avec indicateur et notification d'erreur. */
export function useAction() {
  const toast = useToast();
  const [busy, setBusy] = useState(null);
  const run = useCallback(async (key, fn, success) => {
    setBusy(key);
    try {
      const result = await fn();
      if (success) toast(success);
      return result;
    } catch (error) {
      toast(error?.message || "Action impossible.", "error");
      return undefined;
    } finally {
      setBusy(null);
    }
  }, [toast]);
  return [busy, run];
}

/** Chargement de données avec rechargement manuel. */
export function useLoad(fn, deps = []) {
  const [state, setState] = useState({ loading: true, error: null, data: null });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let alive = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    fn().then((data) => { if (alive) setState({ loading: false, error: null, data }); })
      .catch((error) => { if (alive) setState({ loading: false, error, data: null }); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick]);
  return { ...state, reload: () => setTick((t) => t + 1), setData: (data) => setState((s) => ({ ...s, data: typeof data === "function" ? data(s.data) : data })) };
}

// ───────────── Auteurs, comparaison, garde des modifications ─────────────
let actorsPromise = null;
/** Noms affichés des auteurs (issuer#sub → nom), chargés une fois. */
export function useActors() {
  const [map, setMap] = useState({});
  useEffect(() => {
    actorsPromise ??= import("./api.js").then(({ api }) => api("/api/v1/admin/actors")).then((r) => Object.fromEntries((r.data ?? []).map((a) => [a.actor, a.name || a.email || null]))).catch(() => ({}));
    let alive = true;
    actorsPromise.then((m) => { if (alive) setMap(m); });
    return () => { alive = false; };
  }, []);
  return (actor) => (!actor ? "—" : map[actor] || (actor.startsWith("import") ? "Reprise de Core" : "Compte " + String(actor).split("#").pop().slice(0, 8)));
}

/** Modifications non enregistrées : alerte à la fermeture de l'onglet et avant toute navigation interne. */
export function useUnsavedGuard(dirty) {
  useEffect(() => {
    window.__pdvDirty = Boolean(dirty);
    if (!dirty) return undefined;
    const warn = (e) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => { window.removeEventListener("beforeunload", warn); window.__pdvDirty = false; };
  }, [dirty]);
}

/** Différences entre deux contenus, aplaties en « chemin → valeur ». `label` traduit un chemin en libellé. */
export function diffContent(before, after, label = (p) => p) {
  const flat = (v, p = "", out = {}) => {
    if (Array.isArray(v) && v.every((x) => typeof x !== "object" || x === null)) out[p] = v.join(" · ");
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { if (k !== "import") flat(x, p ? `${p}.${k}` : k, out); }
    else out[p] = v === undefined || v === null ? "" : String(v);
    return out;
  };
  const a = flat(before ?? {});
  const b = flat(after ?? {});
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => (a[k] ?? "") !== (b[k] ?? "")).map((k) => ({ path: k, label: label(k), before: a[k] ?? "", after: b[k] ?? "" }));
}
