import React, { useEffect, useState } from "react";
import { MeContext } from "./context.js";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, NavLink, Route, Routes, useLocation, useNavigate } from "react-router-dom";
import { BarChart3, BriefcaseBusiness, ClipboardList, ExternalLink, FileText, Gauge, HelpCircle, Image as ImageIcon, Inbox, LayoutGrid, LogOut, Menu, Search, Settings, ShieldAlert, X } from "lucide-react";
import { CALLBACK_PATH, AuthError, completeLogin, loadConfig, logout, readSession, startLogin } from "./auth.js";
import { api } from "./api.js";
import { Button, Notice, Spinner, UiProvider, useConfirm } from "./ui.jsx";
import Dashboard from "./pages/Dashboard.jsx";
import { PagesList, PageEditor } from "./pages/Pages.jsx";
import Catalog from "./pages/Catalog.jsx";
import Media from "./pages/Media.jsx";
import Requests from "./pages/Requests.jsx";
import Seo from "./pages/Seo.jsx";
import Forms from "./pages/Forms.jsx";
import Analytics from "./pages/Analytics.jsx";
import "./admin.css";

const NAV = [
  { to: "/", label: "Tableau de bord", icon: Gauge, end: true },
  { to: "/statistiques", label: "Statistiques", icon: BarChart3, need: "cms.read" },
  { to: "/pages", label: "Pages et contenus", icon: FileText, need: "cms.read" },
  { to: "/prestations", label: "Prestations", icon: LayoutGrid, need: "cms.read" },
  { to: "/contenus/realisations", label: "Réalisations", icon: BriefcaseBusiness, need: "cms.read" },
  { to: "/contenus/faq", label: "FAQ", icon: HelpCircle, need: "cms.read" },
  { to: "/medias", label: "Médiathèque", icon: ImageIcon, need: "cms.read" },
  { to: "/formulaires", label: "Formulaires", icon: ClipboardList, need: "cms.read" },
  { to: "/demandes", label: "Demandes de contact", icon: Inbox, need: "requests.read" },
  { to: "/referencement", label: "Référencement", icon: Search, need: "cms.read" },
  { to: "/parametres", label: "Paramètres du site", icon: Settings, need: "cms.read" },
];

function Brand() {
  return (
    <a className="a-brand" href="/admin">
      <img src="/assets/brand/prodigital-connexion.svg" alt="" />
      <span>ProDigital<small>Administration du site</small></span>
    </a>
  );
}

/** Avant de quitter un écran contenant des modifications non enregistrées : confirmation (liens internes). */
function useNavigationGuard() {
  const confirm = useConfirm();
  const navigate = useNavigate();
  useEffect(() => {
    const onClick = async (event) => {
      if (!window.__pdvDirty || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey) return;
      const a = event.target.closest?.("a[href]");
      if (!a || a.target === "_blank") return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin || !url.pathname.startsWith("/admin") || url.pathname + url.search === window.location.pathname + window.location.search) return;
      event.preventDefault();
      event.stopPropagation();
      if (await confirm({ title: "Quitter sans enregistrer ?", message: "Des modifications n’ont pas été enregistrées sur cet écran. Elles seront perdues.", confirmLabel: "Quitter sans enregistrer", danger: true })) {
        window.__pdvDirty = false;
        navigate(url.pathname.replace(/^\/admin/, "") + url.search || "/");
      }
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [confirm, navigate]);
}

function Shell({ me }) {
  const [open, setOpen] = useState(false);
  const { pathname } = useLocation();
  useNavigationGuard();
  useEffect(() => { setOpen(false); }, [pathname]);
  const can = (p) => me.permissions.includes(p);
  const name = me.profile?.name || me.profile?.email || "Compte connecté";
  return (
    <MeContext.Provider value={{ ...me, can }}>
      <div className="a-shell">
        <aside className={`a-sidebar${open ? " is-open" : ""}`} aria-label="Navigation de l’administration">
          <div className="a-sidebar-top">
            <Brand />
            <button type="button" className="a-icon-btn a-only-mobile" onClick={() => setOpen(false)} aria-label="Fermer le menu"><X size={20} /></button>
          </div>
          <nav>
            {NAV.filter((n) => !n.need || can(n.need)).map(({ to, label, icon: Icon, end }) => (
              <NavLink key={to} to={to} end={end} className={({ isActive }) => `a-nav-link${isActive ? " is-active" : ""}`}>
                <Icon size={18} aria-hidden="true" /> {label}
              </NavLink>
            ))}
          </nav>
          <div className="a-sidebar-foot">
            <a className="a-nav-link" href="/" target="_blank" rel="noopener"><ExternalLink size={18} aria-hidden="true" /> Voir le site</a>
            <div className="a-user">
              <span className="a-avatar" aria-hidden="true">{name.slice(0, 1).toUpperCase()}</span>
              <div><strong>{name}</strong>{me.profile?.email && me.profile.email !== name && <small>{me.profile.email}</small>}</div>
            </div>
            <Button variant="ghost" icon={LogOut} onClick={() => logout()}>Se déconnecter</Button>
          </div>
        </aside>
        {open && <div className="a-scrim" onClick={() => setOpen(false)} />}
        <div className="a-main">
          <div className="a-topbar a-only-mobile">
            <button type="button" className="a-icon-btn" onClick={() => setOpen(true)} aria-label="Ouvrir le menu"><Menu size={20} /></button>
            <Brand />
          </div>
          <main className="a-content" id="contenu">
            <Routes>
              <Route path="/" element={<Dashboard />} />
              <Route path="/pages" element={<PagesList />} />
              <Route path="/pages/:slug" element={<PageEditor />} />
              <Route path="/prestations" element={<Navigate to="/prestations/services" replace />} />
              <Route path="/prestations/:collection" element={<Catalog />} />
              <Route path="/prestations/:collection/:id" element={<Catalog />} />
              <Route path="/contenus/:collection" element={<Catalog />} />
              <Route path="/contenus/:collection/:id" element={<Catalog />} />
              <Route path="/statistiques" element={<Analytics />} />
              <Route path="/formulaires" element={<Forms />} />
              <Route path="/formulaires/:tab" element={<Forms />} />
              <Route path="/medias" element={<Media />} />
              <Route path="/demandes" element={<Requests />} />
              <Route path="/demandes/:id" element={<Requests />} />
              <Route path="/referencement" element={<Seo />} />
              <Route path="/referencement/:tab" element={<Seo />} />
              <Route path="/parametres" element={<PageEditor slug="site" />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </main>
        </div>
      </div>
    </MeContext.Provider>
  );
}

function Gate({ children, title, message, action }) {
  return (
    <div className="a-gate">
      <div className="a-gate-card">
        <Brand />
        {title && <h1>{title}</h1>}
        {message && <p>{message}</p>}
        {children}
        {action}
      </div>
    </div>
  );
}

function Callback() {
  const navigate = useNavigate();
  const [error, setError] = useState(null);
  useEffect(() => {
    completeLogin(window.location.search)
      .then((returnTo) => navigate(returnTo.replace(/^\/admin/, "") || "/", { replace: true }))
      .catch((e) => setError(e.message));
  }, [navigate]);
  if (!error) return <Gate><Spinner label="Connexion en cours…" /></Gate>;
  return <Gate title="Connexion impossible" message={error} action={<Button onClick={() => startLogin("/admin")}>Recommencer la connexion</Button>} />;
}

function App() {
  const [state, setState] = useState({ phase: "loading" });
  const { pathname } = useLocation();
  const onCallback = `/admin${pathname}` === CALLBACK_PATH;

  useEffect(() => {
    if (onCallback) return;
    let alive = true;
    (async () => {
      const cfg = await loadConfig();
      if (!cfg.enabled) return { phase: "disabled", cfg };
      if (!readSession()) return { phase: "login" };
      try {
        const { data } = await api("/api/v1/admin/me");
        return { phase: "ready", me: data };
      } catch (error) {
        if (error.status === 401) return { phase: "login" };
        if (error.status === 403) return { phase: "forbidden", message: error.message };
        throw error;
      }
    })()
      .then((s) => { if (alive) setState(s); })
      .catch((e) => { if (alive) setState({ phase: "error", message: e instanceof AuthError ? e.message : e?.message || "Erreur inattendue." }); });
    return () => { alive = false; };
  }, [onCallback]);

  if (onCallback) return <Callback />;
  if (state.phase === "loading") return <Gate><Spinner /></Gate>;
  if (state.phase === "disabled") {
    return (
      <Gate title="Administration non configurée" message="Le backend du site n’a pas de fournisseur d’identité configuré : l’accès reste fermé.">
        <Notice tone="info" title="À renseigner sur le service backend">
          ADMIN_OIDC_ISSUER, ADMIN_OIDC_AUDIENCE et ADMIN_OIDC_CLIENT_ID (voir README).
        </Notice>
      </Gate>
    );
  }
  if (state.phase === "login") {
    return (
      <Gate title="Administration du site" message="Connectez-vous avec votre compte ProDigital pour gérer les pages, les prestations, les médias et les demandes de contact.">
        <Button onClick={() => startLogin(`/admin${pathname}`).catch((e) => setState({ phase: "error", message: e.message }))}>Se connecter</Button>
      </Gate>
    );
  }
  if (state.phase === "forbidden") {
    return (
      <Gate title="Accès refusé" message={state.message}>
        <Notice tone="error" title="Compte non autorisé">
          <ShieldAlert size={14} aria-hidden="true" /> Votre compte doit appartenir à l’organisation ProDigital et porter les rôles de l’administration du site (cms.*, requests.*).
        </Notice>
        <Button variant="ghost" icon={LogOut} onClick={() => logout()}>Changer de compte</Button>
      </Gate>
    );
  }
  if (state.phase === "error") {
    return <Gate title="Administration indisponible" message={state.message} action={<Button onClick={() => window.location.reload()}>Réessayer</Button>} />;
  }
  return <Shell me={state.me} />;
}

createRoot(document.getElementById("admin")).render(
  <React.StrictMode>
    <BrowserRouter basename="/admin">
      <UiProvider>
        <App />
      </UiProvider>
    </BrowserRouter>
  </React.StrictMode>,
);
