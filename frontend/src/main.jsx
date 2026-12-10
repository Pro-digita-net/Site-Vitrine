import React, { useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  BrowserRouter,
  Routes,
  Route,
  Link,
  NavLink,
  useLocation,
  useParams,
  useSearchParams,
} from "react-router-dom";
import {
  ArrowUpRight,
  ArrowRight,
  ArrowDown,
  Menu,
  X,
  Monitor,
  Layers,
  Headphones,
  Users,
  Folder,
  Workflow,
  Search,
  Check,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Mail,
  Download,
  Plus,
  LayoutDashboard,
  Bell,
  FileText,
  MessageSquare,
  CircleHelp,
  Sparkles,
  BookOpen,
  GraduationCap,
  Shield,
  Globe,
  LayoutTemplate,
  Table2,
  Lock,
  Clock3,
} from "lucide-react";
import { ContentProvider, imageSrc, useCatalog, usePage, useSite } from "./cms.jsx";
import { faqFor } from "../../shared/cmsCatalog.js";
import { startTracking, trackPage } from "./tracking.js";
import { rich, paragraphs } from "./rich.jsx";
import { definitionFor, readContent, safeHref, SITE_PAGES } from "../../shared/siteContent.js";
import { usePageMotion } from "./motion";
import { updateMetadata } from "./seo.js";
import ContactForm from "./ContactForm.jsx";
import "./styles.css";

const icons = {
  monitor: Monitor,
  layers: Layers,
  headphones: Headphones,
  users: Users,
  folder: Folder,
  workflow: Workflow,
  book: BookOpen,
  file: FileText,
  globe: Globe,
  layout: LayoutTemplate,
  table: Table2,
  mail: Mail,
  shield: Shield,
  sparkles: Sparkles,
  lock: Lock,
  graduation: GraduationCap,
};
function Icon({ name, ...props }) {
  const Component = icons[name] || Layers;
  return <Component {...props} />;
}
function Arrow() {
  return <ArrowUpRight size={18} aria-hidden="true" />;
}
function Button({
  to = "/contact",
  children = "Parlons de votre projet",
  secondary = false,
  className = "",
}) {
  return (
    <Link
      className={`button ${secondary ? "secondary" : ""} ${className}`}
      to={to}
    >
      {children}
      <Arrow />
    </Link>
  );
}
function Eyebrow({ number, children }) {
  return (
    <p className="eyebrow">
      <span>{number}</span>
      <i />
      {children}
    </p>
  );
}
function Brand() {
  return (
    <Link to="/" className="brand" aria-label="ProDigital, accueil">
      <img src="/assets/brand/prodigital-connexion.svg" alt="" />
      <span>
        ProDigital<span className="brand-dot">®</span>
      </span>
    </Link>
  );
}

/** Lien d'un contenu éditable : interne (React Router) ou externe. */
function SmartLink({ to, children, ...props }) {
  const href = safeHref(to) || "/";
  if (href.startsWith("/")) return <Link to={href} {...props}>{children}</Link>;
  return <a href={href} {...props}>{children}</a>;
}
function Header() {
  const header = useSite().sections.header;
  const [open, setOpen] = useState(false);
  const { pathname } = useLocation();
  useEffect(() => {
    setOpen(false);
  }, [pathname]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  return (
    <header className="header">
      <div className="header-inner">
        <Brand />
        <nav
          id="main-nav"
          className={open ? "nav open" : "nav"}
          aria-label="Navigation principale"
        >
          {header.visible && header.items.map((item, i) => (safeHref(item.to).startsWith("/") ? (
            <NavLink key={`${item.to}-${i}`} to={safeHref(item.to)}>
              {item.label}{item.tag ? <>{" "}<span className="nav-tag">{item.tag}</span></> : null}
            </NavLink>
          ) : (
            <a key={`${item.to}-${i}`} href={safeHref(item.to)}>{item.label}{item.tag ? <>{" "}<span className="nav-tag">{item.tag}</span></> : null}</a>
          )))}
          <Link className="mobile-contact" to="/contact">
            {header.mobileContactLabel}
          </Link>
        </nav>
        <SmartLink className="button" to={header.ctaLink}>
          {header.ctaLabel} <Arrow />
        </SmartLink>
        <button
          className="menu-button"
          aria-expanded={open}
          aria-controls="main-nav"
          aria-label={open ? "Fermer le menu" : "Ouvrir le menu"}
          onClick={() => setOpen(!open)}
        >
          {open ? <X /> : <Menu />}
        </button>
      </div>
    </header>
  );
}
function Footer() {
  const { company, footer, social } = useSite().sections;
  const socialLinks = social.visible ? social.links.filter((l) => l.label && safeHref(l.url)) : [];
  const hasCoordinates = company.phone || company.address;
  return (
    <footer className="footer" itemScope itemType="https://schema.org/Organization">
      <meta itemProp="name" content={company.name} />
      <meta itemProp="url" content="https://pro-digital.net" />
      <meta itemProp="email" content={company.email} />
      <div className="container footer-top">
        <Brand />
        <p>{rich(footer.tagline, company.email)}</p>
        <div>
          {footer.links.map((link, i) => <SmartLink key={`${link.to}-${i}`} to={link.to}>{link.label}</SmartLink>)}
        </div>
        <a href={`mailto:${company.email}`}>
          {company.email}
          <Arrow />
        </a>
      </div>
      {(hasCoordinates || socialLinks.length > 0) && (
        <div className="container footer-extra">
          {hasCoordinates && (
            <address>
              {company.phone && <a href={`tel:${company.phone.replace(/[^+\d]/g, "")}`} itemProp="telephone">{company.phone}</a>}
              {company.address && <span itemProp="address">{rich(company.address)}</span>}
            </address>
          )}
          {socialLinks.length > 0 && (
            <nav aria-label="Réseaux sociaux">
              {socialLinks.map((l, i) => <a key={`${l.url}-${i}`} href={safeHref(l.url)} target="_blank" rel="noopener noreferrer" itemProp="sameAs">{l.label} <ArrowUpRight size={14} aria-hidden="true" /></a>)}
            </nav>
          )}
        </div>
      )}
      <div className="container footer-bottom">
        <span>© {new Date().getFullYear()} {company.name}</span>
        <span>{footer.bottomText}</span>
        <Link to="/confidentialite">{footer.privacyLabel}</Link>
      </div>
    </footer>
  );
}
/** Bandeau de contact : contenu de la page s'il est fourni, sinon bandeau commun des paramètres du site. */
function ContactBand({ content }) {
  const site = useSite();
  const band = content ?? site.sections.contact;
  if (!band.visible) return null;
  return (
    <section className="contact-band">
      <div className="container contact-inner">
        <div>
          <Eyebrow number={band.eyebrowNumber}>{band.eyebrow}</Eyebrow>
          <h2>{rich(band.title)}</h2>
        </div>
        <div className="contact-side">
          <p>{rich(band.text, site.sections.company.email)}</p>
          <Button to={safeHref(band.buttonLink) || "/contact"}>{band.buttonLabel}</Button>
        </div>
      </div>
    </section>
  );
}
function Breadcrumb({ items }) {
  const labels = useSite().sections.labels;
  const text = (label) => (label && typeof label === "object" ? labels[label.crumb] : label);
  return (
    <nav className="breadcrumb container" aria-label="Fil d’Ariane">
      <Link to="/">{labels.home}</Link>
      {items.map((raw, i) => ({ ...raw, label: text(raw.label) })).map((item, i) => (
        <React.Fragment key={i}>
          <span aria-hidden="true">/</span>
          {item.to ? (
            <Link to={item.to}>{item.label}</Link>
          ) : (
            <span aria-current="page">{item.label}</span>
          )}
        </React.Fragment>
      ))}
    </nav>
  );
}

function ProductPreview({ type = "crm", large = false }) {
  return (
    <div
      className={`product-preview ${type} ${large ? "large" : ""}`}
      aria-label="Aperçu illustratif de l’interface"
    >
      <div className="preview-sidebar">
        <div className="preview-mark">
          <Layers size={18} />
        </div>
        <LayoutDashboard />
        <Users />
        <Folder />
        <MessageSquare />
        <div className="sidebar-bottom">
          <CircleHelp />
        </div>
      </div>
      <div className="preview-app">
        <div className="preview-top">
          <span>
            {type === "crm"
              ? "Genesis"
              : type === "itsm"
                ? "Orbit"
                : type === "portal"
                  ? "Votre espace"
                  : type === "knowledge"
                    ? "Connaissances"
                    : type === "invoice"
                      ? "Facturation"
                      : "Automatisations"}
            <small> / Vue d’ensemble</small>
          </span>
          <Bell size={12} />
          <span className="avatar">PD</span>
        </div>
        {type === "crm" && (
          <div className="preview-body">
            <div className="preview-heading">
              Votre activité, en un regard.<span>↗</span>
            </div>
            <div className="mini-stats">
              <div>
                <small>Prospects</small>
                <strong>24</strong>
                <span>À suivre</span>
              </div>
              <div>
                <small>Opportunités</small>
                <strong>12</strong>
                <span>En cours</span>
              </div>
              <div>
                <small>Clients</small>
                <strong>86</strong>
                <span>Relations actives</span>
              </div>
            </div>
            <div className="chart-panel">
              <span>Activité commerciale</span>
              <svg viewBox="0 0 300 80" aria-hidden="true">
                <path
                  d="M0 65H300M0 40H300M0 15H300"
                  stroke="#e9edf4"
                  fill="none"
                />
                <path
                  d="M0 70L35 60L70 63L105 38L140 47L175 22L210 30L245 12L280 18L300 3"
                  stroke="#345cff"
                  strokeWidth="3"
                  fill="none"
                />
                <path
                  d="M0 70L35 60L70 63L105 38L140 47L175 22L210 30L245 12L280 18L300 3V80H0Z"
                  fill="#345cff"
                  opacity=".07"
                />
              </svg>
            </div>
          </div>
        )}
        {type === "itsm" && (
          <div className="preview-body">
            <div className="preview-heading">
              Centre de services<span className="mini-pill">Tickets</span>
            </div>
            <div className="ticket-head">
              <span>Demande</span>
              <span>Statut</span>
            </div>
            {[
              "Accès à une application",
              "Configuration du poste",
              "Connexion réseau",
              "Mise à jour du logiciel",
            ].map((x, i) => (
              <div className="ticket-row" key={x}>
                <span>
                  <span className="checkbox" />
                  {x}
                </span>
                <b className={`status status-${i % 3}`}>
                  {["Ouvert", "En cours", "Résolu"][i % 3]}
                </b>
              </div>
            ))}
            <div className="ticket-footer">
              Toutes vos demandes, au même endroit.
            </div>
          </div>
        )}
        {type === "knowledge" && (
          <div className="preview-body knowledge-body">
            <div className="preview-heading">Une réponse à portée de main.<BookOpen size={13} /></div>
            <div className="knowledge-search"><Search size={11} /> Rechercher un article, une procédure…</div>
            <div className="knowledge-topics"><span>Premiers pas</span><span>Outils & accès</span><span>Procédures</span></div>
            {["Bien démarrer avec vos outils", "Configurer votre espace de travail", "Les réponses aux questions fréquentes"].map((title) => (
              <div className="knowledge-row" key={title}><FileText size={12} /><span>{title}</span><ChevronRight size={12} /></div>
            ))}
          </div>
        )}
        {type === "invoice" && (
          <div className="preview-body invoice-body">
            <div className="preview-heading">Chaque facture, au bon endroit.<span className="mini-pill">Ce mois-ci</span></div>
            <div className="invoice-summary"><span>Montant facturé<strong>3 050,00 €</strong></span><span className="invoice-stamp"><Check size={12} /> À jour</span></div>
            {[["FAC-001", "1 800,00 €", "Réglée"], ["FAC-002", "1 250,00 €", "Envoyée"], ["FAC-003", "1 200,00 €", "Brouillon"]].map(([ref, amount, status], i) => (
              <div className="invoice-row" key={ref}><span>{ref}</span><strong>{amount}</strong><span className={`status status-${[2, 0, 1][i]}`}>{status}</span></div>
            ))}
          </div>
        )}
        {type === "portal" && (
          <div className="preview-body">
            <div className="preview-heading">Bienvenue dans votre espace.</div>
            <p className="preview-sub">Retrouvez l’essentiel, simplement.</p>
            <div className="portal-grid">
              {[
                [MessageSquare, "Demandes"],
                [Folder, "Documents"],
                [Users, "Échanges"],
              ].map(([I, label]) => (
                <div key={label}>
                  <I />
                  <span>{label}</span>
                  <ArrowRight size={13} />
                </div>
              ))}
            </div>
            <div className="portal-note">
              <span className="small-dot" /> Votre espace de collaboration
            </div>
          </div>
        )}
        {type === "flow" && (
          <div className="preview-body">
            <div className="preview-heading">
              Des tâches qui s’enchaînent.
            </div>
            <p className="preview-sub">Vos outils travaillent ensemble.</p>
            <div className="workflow">
              {[
                [Bell, "Déclencheur"],
                [Sparkles, "Assistant IA"],
                [Check, "Action"],
              ].map(([I, label], i) => (
                <React.Fragment key={label}>
                  {i > 0 && <ArrowRight className="workflow-arrow" />}
                  <div>
                    <I />
                    <span>{label}</span>
                  </div>
                </React.Fragment>
              ))}
            </div>
            <div className="flow-note">
              <span className="small-dot" /> Exemple de parcours automatisé
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
function ProductCard({ product }) {
  const { cardLabel } = usePage("solutions").sections.search;
  return (
    <Link className="product-card" to={`/solutions/${product.id}`}>
      <div className="product-art">
        <ProductPreview type={product.type} />
        <span className="preview-label">Aperçu illustratif</span>
      </div>
      <div className="product-info">
        <div className="product-meta"><span className="category-label">{product.category}</span><span className="availability"><i />{product.status}</span></div>
        <div className="product-title">
          <h3>{product.name}</h3>
          <span className="round-arrow">
            <Arrow />
          </span>
        </div>
        <p>{product.description}</p>
        <span className="text-link">
          {cardLabel} <ArrowRight size={16} />
        </span>
      </div>
    </Link>
  );
}
function FormationPreview({ formation, large = false }) {
  const modules = formation.features.slice(0, large ? 3 : 3);
  return (
    <div
      className={`product-preview formation ${large ? "large" : ""}`}
      aria-label="Aperçu illustratif de la formation"
    >
      <div className="preview-sidebar">
        <div className="preview-mark">
          <GraduationCap size={18} />
        </div>
        <BookOpen />
        <Monitor />
        <Sparkles />
        <Check />
        <div className="sidebar-bottom">
          <CircleHelp />
        </div>
      </div>
      <div className="preview-app">
        <div className="preview-top">
          <span>
            Formation
            <small> / {formation.category}</small>
          </span>
          <span className="avatar">PD</span>
        </div>
        <div className="preview-body formation-body">
          <div className="preview-heading">
            {formation.name}
            <span className="mini-pill">{formation.price}</span>
          </div>
          <p className="preview-sub">{formation.tagline}</p>
          <div className="formation-meta">
            <span>
              <Clock3 size={11} /> {formation.duration}
            </span>
            <span>{formation.format}</span>
          </div>
          {modules.map((module, i) => (
            <div className="formation-row" key={module}>
              <span>0{i + 1}</span>
              <span>{module}</span>
              <Check size={12} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
function FormationCard({ formation }) {
  const { cardLabel } = usePage("formations").sections.search;
  return (
    <Link className="product-card" to={`/formations/${formation.id}`}>
      <div className="product-art">
        <FormationPreview formation={formation} />
        <span className="preview-label">Aperçu illustratif</span>
      </div>
      <div className="product-info">
        <div className="product-meta">
          <span className="category-label">{formation.category}</span>
          <span className="availability price">
            <i />
            {formation.price}
          </span>
        </div>
        <div className="product-title">
          <h3>{formation.name}</h3>
          <span className="round-arrow">
            <Arrow />
          </span>
        </div>
        <p>{formation.description}</p>
        <span className="text-link">
          {cardLabel} <ArrowRight size={16} />
        </span>
      </div>
    </Link>
  );
}
/** Numéro affiché d'une expertise : saisi, sinon position (01, 02…). */
const serviceNumber = (service, i) => service.number || String(i + 1).padStart(2, "0");
function ServiceCards() {
  const { services } = useCatalog();
  const { cardLabel } = usePage("expertises").sections.cards;
  return (
    <div className="services-grid">
      {services.map((service, i) => (
        <Link
          className="service-card"
          to={`/expertises/${service.id}`}
          key={service.id}
        >
          <div className="service-card-top">
            <Icon name={service.icon} />
            <span>{serviceNumber(service, i)}</span>
          </div>
          <h3>{service.name}</h3>
          <p>{service.teaser || service.short}</p>
          <div className="service-tags">{(service.tags || []).map((tag) => <span key={tag}>{tag}</span>)}</div>
          <span className="text-link">
            {cardLabel} <Arrow />
          </span>
        </Link>
      ))}
    </div>
  );
}
function FeatureList({ items }) {
  const [open, setOpen] = useState(null);
  return (
    <div className="feature-list">
      {items.map((item, i) => {
        const title = typeof item === "string" ? item : item.title;
        const description = typeof item === "string" ? "" : item.description;
        const detailId = `feature-detail-${i}`;
        const isOpen = open === i;
        const canToggle = Boolean(description);
        return (
          <div
            key={title}
            className={`feature-item${isOpen ? " is-open" : ""}${canToggle ? " is-toggle" : ""}`}
          >
            <span>0{i + 1}</span>
            <div className="feature-copy">
              <h3>{title}</h3>
              {canToggle && (
                <div
                  className="feature-detail"
                  hidden={!isOpen}
                  id={detailId}
                >
                  <p>{description}</p>
                </div>
              )}
            </div>
            {canToggle ? (
              <button
                type="button"
                className="feature-toggle"
                aria-expanded={isOpen}
                aria-controls={detailId}
                aria-label={
                  isOpen
                    ? `Masquer le détail de ${title}`
                    : `Afficher le détail de ${title}`
                }
                onClick={() => setOpen(isOpen ? null : i)}
              >
                <ChevronDown size={18} />
              </button>
            ) : (
              <Check size={20} />
            )}
          </div>
        );
      })}
    </div>
  );
}
/** Questions fréquentes rattachées à une page ou une fiche (affichées seulement s'il y en a de publiées). */
function FaqSection({ target }) {
  const { faq } = useCatalog();
  const { faq: head } = useSite().sections;
  const items = faqFor(faq, target);
  if (!head.visible || !items.length) return null;
  const jsonLd = JSON.stringify({
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: items.map((q) => ({ "@type": "Question", name: q.question, acceptedAnswer: { "@type": "Answer", text: q.answer } })),
  }).replace(/</g, () => String.fromCharCode(92) + "u003c");
  return (
    <section className="container section detail-grid faq-section">
      <div>
        <Eyebrow number="FAQ">{head.eyebrow}</Eyebrow>
        <h2>{rich(head.title)}</h2>
      </div>
      <FeatureList items={items.map((q) => ({ title: q.question, description: q.answer }))} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd }} />
    </section>
  );
}
/** Méthode en étapes ; `content` : { visible, eyebrow, title, steps: [{ title, description }] }. */
function Method({ number = "05", content }) {
  const [hoveredStep, setHoveredStep] = useState(null);
  if (!content.visible) return null;
  const steps = content.steps.filter((step) => step.title);
  const last = Math.max(1, steps.length - 1);
  return (
    <section className="method section">
      <div className="container">
        <div className="section-heading">
          <Eyebrow number={number}>{content.eyebrow}</Eyebrow>
          <h2>{rich(content.title)}</h2>
        </div>
        <div
          className="method-grid"
          onPointerLeave={() => setHoveredStep(null)}
          style={{ "--method-hover": hoveredStep === null ? undefined : hoveredStep / last }}
        >
          <div className="method-path" aria-hidden="true"><span className="method-path-fill" /></div>
          {steps.map(({ title, description }, i) => (
            <div
              key={`${title}-${i}`}
              className={`method-step${hoveredStep === i ? " is-active" : ""}`}
              onPointerEnter={(event) => { if (event.pointerType !== "touch") setHoveredStep(i); }}
              style={{ "--hover-reached": hoveredStep === null ? undefined : Number(i <= hoveredStep) }}
            >
              <span className="method-node" aria-hidden="true" />
              <div className="method-step-copy">
              <span className="step-index">{String(i + 1).padStart(2, "0")}</span>
              <h3>{title}</h3>
              <p>{description}</p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
function Home() {
  const { hero, offers, vision, expertises, solutions, method, realisations: work, formations: training } = usePage("accueil").sections;
  const { services, products, formations, realisations = [] } = useCatalog();
  const featuredWork = realisations.filter((r) => r.featured).slice(0, 2);
  const workPage = usePage("realisations").sections;
  return (
    <>
      {hero.visible && <section className="hero container">
        <div className="hero-copy">
          <Eyebrow number="01">{hero.eyebrow}</Eyebrow>
          <h1>{rich(hero.title)}</h1>
          <p className="hero-italic">{hero.italic}</p>
          <p className="hero-description">{rich(hero.text)}</p>
          <div className="hero-actions">
            <Button to={safeHref(hero.ctaLink) || "/contact"}>{hero.ctaLabel}</Button>
            <SmartLink className="quiet-link" to={hero.linkTo}>
              {hero.linkLabel} <ArrowUpRight size={16} />
            </SmartLink>
          </div>
        </div>
        <div className="hero-mobile-foot"><p>{rich(hero.mobileText)}</p><button type="button" onClick={() => document.getElementById("home-offers")?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" })}><span>Faites<br />défiler</span><ArrowDown size={18} /></button></div><div className="hero-art">
          <div className="hero-frame">
            {hero.image ? (
              <img src={imageSrc(hero.image)} alt={hero.imageAlt} fetchPriority="high" />
            ) : (
              <img
                src="/assets/brand/connexion-office.webp"
                srcSet="/assets/brand/connexion-office-640.webp 640w, /assets/brand/connexion-office.webp 1254w"
                sizes="(max-width: 680px) calc(100vw - 40px), (max-width: 1400px) 46vw, 600px"
                alt={hero.imageAlt}
                fetchPriority="high"
              />
            )}
          </div>
          <div className="art-note"><span className="art-note-symbol"><ArrowUpRight size={20} /></span><div>{rich(hero.note)}</div></div>
          <div className="art-caption">
            <span>{hero.captionLeft}</span>
            <span>{hero.captionRight}</span>
          </div>
        </div>
      </section>}
      {offers.visible && <div id="home-offers" className="offer-strip container" aria-label="Nos domaines d’intervention">
        <span>{rich(offers.label)}</span>
        {services.map((service) => <Link key={service.id} to={`/expertises/${service.id}`}><Icon name={service.icon} /><span>{service.name}<small>{(service.tags || []).join(" · ")}</small></span><Arrow /></Link>)}
      </div>}
      {vision.visible && <section className="vision container">
        <Eyebrow number="02">{vision.eyebrow}</Eyebrow>
        <div>
          <h2>{rich(vision.title)}</h2>
          <p>{rich(vision.text)}</p>
        </div>
      </section>}
      {expertises.visible && <section className="expertises section dark">
        <div className="container">
          <div className="section-heading split">
            <div>
              <Eyebrow number="03">{expertises.eyebrow}</Eyebrow>
              <h2>{rich(expertises.title)}</h2>
            </div>
            <p>{rich(expertises.text)}</p>
          </div>
          <ServiceCards />
        </div>
      </section>}
      {solutions.visible && <section className="section container home-solutions">
        <div className="section-heading split">
          <div>
            <Eyebrow number="04">{solutions.eyebrow}</Eyebrow>
            <h2>{rich(solutions.title)}</h2>
          </div>
          <div className="section-intro">
            <p>{rich(solutions.text)}</p>
            <Link className="quiet-link" to="/solutions">
              {solutions.linkLabel} <Arrow />
            </Link>
          </div>
        </div>
        <div className="products-grid">
          {products
            .filter((p) => p.featured)
            .slice(0, 4)
            .map((product) => (
              <ProductCard product={product} key={product.id} />
            ))}
        </div>
        <div className="catalog-footer">
          <span>{solutions.footerText}</span>
          <Button to="/solutions" secondary>
            {solutions.buttonLabel}
          </Button>
        </div>
      </section>}
      <Method content={method} />
      {work.visible && featuredWork.length > 0 && <section className="section container home-realisations">
        <div className="section-heading split">
          <div>
            <Eyebrow number="★">{work.eyebrow}</Eyebrow>
            <h2>{rich(work.title)}</h2>
          </div>
          <div className="section-intro">
            <Link className="quiet-link" to="/realisations">
              {work.linkLabel} <Arrow />
            </Link>
          </div>
        </div>
        <RealisationList items={featuredWork} cardLabel={workPage.heading.cardLabel} />
      </section>}
      {training.visible && <section className="section container home-formations">
        <div className="section-heading split">
          <div>
            <Eyebrow number="06">{training.eyebrow}</Eyebrow>
            <h2>{rich(training.title)}</h2>
          </div>
          <div className="section-intro">
            <p>{rich(training.text)}</p>
            <Link className="quiet-link" to="/formations">
              {training.linkLabel} <Arrow />
            </Link>
          </div>
        </div>
        <div className="products-grid">
          {formations
            .filter((f) => f.featured)
            .slice(0, 4)
            .map((formation) => (
              <FormationCard formation={formation} key={formation.id} />
            ))}
        </div>
        <div className="catalog-footer">
          <span>{training.footerText}</span>
          <Button to="/formations" secondary>
            {training.buttonLabel}
          </Button>
        </div>
      </section>}
      <FaqSection target="page:accueil" />
      <ContactBand />
    </>
  );
}

function Catalog() {
  const { products } = useCatalog();
  const { heading, help, search } = usePage("solutions").sections;
  const [params, setParams] = useSearchParams();
  const query = params.get("q") || "";
  const category = params.get("categorie") || search.allLabel;
  const categories = [
    search.allLabel,
    ...new Set(products.map((p) => p.category)),
  ];
  const normalize = (value) =>
    value
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();
  const filtered = products.filter(
    (p) =>
      (category === search.allLabel || p.category === category) &&
      normalize(`${p.name} ${p.category} ${p.description}`).includes(
        normalize(query),
      ),
  );
  const pageSize = 6,
    pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const page = Math.min(
    pages,
    Math.max(1, Number.parseInt(params.get("page"), 10) || 1),
  );
  function change(key, value) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    next.delete("page");
    setParams(next, { replace: true });
  }
  return (
    <>
      <Breadcrumb items={[{ label: crumb("solutions") }]} />
      <section className="container page-heading catalog-heading">
        <Eyebrow number="LE CATALOGUE">{heading.eyebrow}</Eyebrow>
        <h1>{rich(heading.title)}</h1>
        <p>{rich(heading.text)}</p>
        <div className="catalog-notice"><span className="availability"><i />{heading.badge}</span><span>{heading.notice}</span></div>
      </section>
      <section className="container catalog-content">
        <div className="catalog-controls">
          <label className="search-field">
            <Search size={20} />
            <input
              type="search"
              aria-label="Rechercher un logiciel"
              placeholder={search.placeholder}
              value={query}
              onChange={(e) => change("q", e.target.value)}
            />
          </label>
          <span className="result-count" aria-live="polite">
            {(filtered.length === 1 ? search.countOne : search.countMany).replace("{n}", filtered.length)}
          </span>
        </div>
        <div className="filter-list" aria-label="Filtrer par usage">
          {categories.map((c) => (
            <button
              key={c}
              className={category === c ? "filter active" : "filter"}
              aria-pressed={category === c}
              onClick={() =>
                change("categorie", c === search.allLabel ? "" : c)
              }
            >
              {c}
            </button>
          ))}
        </div>
        {filtered.length ? (
          <div className="products-grid">
            {filtered.slice((page - 1) * pageSize, page * pageSize).map((p) => (
              <ProductCard product={p} key={p.id} />
            ))}
          </div>
        ) : (
          <div className="empty-state">
            <Search />
            <h2>{search.emptyTitle}</h2>
            <p>{search.emptyText}</p>
            <button className="button" onClick={() => setParams({})}>
              {search.resetLabel} <ArrowRight size={18} />
            </button>
          </div>
        )}
        {pages > 1 && (
          <nav className="pagination" aria-label="Pages du catalogue">
            <button
              disabled={page === 1}
              onClick={() => {
                const next = new URLSearchParams(params);
                next.set("page", String(page - 1));
                setParams(next);
              }}
              aria-label="Page précédente"
            >
              <ChevronLeft />
            </button>
            <span>
              Page {page} sur {pages}
            </span>
            <button
              disabled={page === pages}
              onClick={() => {
                const next = new URLSearchParams(params);
                next.set("page", String(page + 1));
                setParams(next);
              }}
              aria-label="Page suivante"
            >
              <ChevronRight />
            </button>
          </nav>
        )}
        {help.visible && <div className="catalog-help">
          <Icon name="workflow" />
          <div>
            <h2>{help.title}</h2>
            <p>{rich(help.text)}</p>
          </div>
          <Button secondary>{help.buttonLabel}</Button>
        </div>}
      </section>
      <FaqSection target="page:solutions" />
      <ContactBand />
    </>
  );
}
function ProductDetail() {
  const { products } = useCatalog();
  const { hero, features, disclaimer, related } = usePage("solution-detail").sections;
  const { id } = useParams();
  const product = products.find((p) => p.id === id);
  if (!product) return <NotFound />;
  const links = (product.links || []).filter((l) => l && l.label && safeHref(l.url));
  return (
    <>
      <Breadcrumb
        items={[
          { label: crumb("solutions"), to: "/solutions" },
          { label: product.name },
        ]}
      />
      <section className="container product-detail-hero">
        <div>
          <div className="product-meta detail-meta"><span className="category-label">{product.category}</span><span className="availability"><i />{product.status}</span></div>
          <h1>{product.name}</h1>
          <h2>
            <em>{product.tagline}</em>
          </h2>
          <p>{product.description}</p>
          {product.price && <p className="expertise-price">{product.price}</p>}
          <Button to={`/contact?solution=${encodeURIComponent(product.name)}`}>
            {hero.ctaLabel}
          </Button>
          {safeHref(product.appUrl) && <a className="quiet-link product-app-link" href={safeHref(product.appUrl)} target="_blank" rel="noopener noreferrer">{hero.appLinkLabel} <ArrowUpRight size={16} /></a>}
        </div>
        <div className="detail-preview">
          {product.image ? <img className="detail-visual" src={product.image} alt={product.imageAlt || ""} /> : <ProductPreview type={product.type} large />}
          {!product.available && <span className="preview-label">
            {hero.previewLabel}
          </span>}
        </div>
      </section>
      {features.visible && <section className="container detail-grid section">
        <div>
          <Eyebrow number="01">{features.eyebrow}</Eyebrow>
          <h2>{rich(features.title)}</h2>
          <p>{product.audience}</p>
        </div>
        <div className="feature-list">
          {(product.features || []).map((feature, i) => (
            <div key={feature}>
              <span>{String(i + 1).padStart(2, "0")}</span>
              <h3>{feature}</h3>
              <Check size={20} />
            </div>
          ))}
        </div>
      </section>}
      {links.length > 0 && <section className="container product-links">
        {links.map((l, i) => <a key={`${l.url}-${i}`} className="quiet-link" href={safeHref(l.url)} {...(/^https?:/i.test(l.url) ? { target: "_blank", rel: "noopener noreferrer" } : {})}>{l.label} <ArrowUpRight size={16} /></a>)}
      </section>}
      {disclaimer.visible && !product.available && <section className="container product-disclaimer">
        <CircleHelp />
        <p>{rich(disclaimer.text)}</p>
      </section>}
      {related.visible && <section className="container section">
        <div className="section-heading split">
          <h2>{rich(related.title)}</h2>
          <Link to="/solutions" className="quiet-link">
            {related.linkLabel} <Arrow />
          </Link>
        </div>
        <div className="related-grid">
          {products
            .filter((p) => p.id !== id)
            .slice(0, 3)
            .map((p) => (
              <Link
                to={`/solutions/${p.id}`}
                className="related-card"
                key={p.id}
              >
                <Icon name={p.icon} />
                <span>{p.category}</span>
                <h3>{p.name}</h3>
                <Arrow />
              </Link>
            ))}
        </div>
      </section>}
      <FaqSection target={`saas:${product.id}`} />
      <ContactBand />
    </>
  );
}
function FormationsCatalog() {
  const { formations } = useCatalog();
  const { heading, help, search } = usePage("formations").sections;
  const [params, setParams] = useSearchParams();
  const query = params.get("q") || "";
  const category = params.get("categorie") || search.allLabel;
  const categories = [
    search.allLabel,
    ...new Set(formations.map((f) => f.category)),
  ];
  const normalize = (value) =>
    value
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();
  const filtered = formations.filter(
    (f) =>
      (category === search.allLabel || f.category === category) &&
      normalize(`${f.name} ${f.category} ${f.description}`).includes(
        normalize(query),
      ),
  );
  const pageSize = 6,
    pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const page = Math.min(
    pages,
    Math.max(1, Number.parseInt(params.get("page"), 10) || 1),
  );
  function change(key, value) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    next.delete("page");
    setParams(next, { replace: true });
  }
  return (
    <>
      <Breadcrumb items={[{ label: crumb("formations") }]} />
      <section className="container page-heading catalog-heading">
        <Eyebrow number="LE CATALOGUE">{heading.eyebrow}</Eyebrow>
        <h1>{rich(heading.title)}</h1>
        <p>{rich(heading.text)}</p>
        <div className="catalog-notice">
          <span className="availability price">
            <i />
            {heading.badge}
          </span>
          <span>{heading.notice}</span>
        </div>
      </section>
      <section className="container catalog-content">
        <div className="catalog-controls">
          <label className="search-field">
            <Search size={20} />
            <input
              type="search"
              aria-label="Rechercher une formation"
              placeholder={search.placeholder}
              value={query}
              onChange={(e) => change("q", e.target.value)}
            />
          </label>
          <span className="result-count" aria-live="polite">
            {(filtered.length === 1 ? search.countOne : search.countMany).replace("{n}", filtered.length)}
          </span>
        </div>
        <div className="filter-list" aria-label="Filtrer par thème">
          {categories.map((c) => (
            <button
              key={c}
              className={category === c ? "filter active" : "filter"}
              aria-pressed={category === c}
              onClick={() =>
                change("categorie", c === search.allLabel ? "" : c)
              }
            >
              {c}
            </button>
          ))}
        </div>
        {filtered.length ? (
          <div className="products-grid">
            {filtered.slice((page - 1) * pageSize, page * pageSize).map((f) => (
              <FormationCard formation={f} key={f.id} />
            ))}
          </div>
        ) : (
          <div className="empty-state">
            <Search />
            <h2>{search.emptyTitle}</h2>
            <p>{search.emptyText}</p>
            <button className="button" onClick={() => setParams({})}>
              {search.resetLabel} <ArrowRight size={18} />
            </button>
          </div>
        )}
        {pages > 1 && (
          <nav className="pagination" aria-label="Pages du catalogue">
            <button
              disabled={page === 1}
              onClick={() => {
                const next = new URLSearchParams(params);
                next.set("page", String(page - 1));
                setParams(next);
              }}
              aria-label="Page précédente"
            >
              <ChevronLeft />
            </button>
            <span>
              Page {page} sur {pages}
            </span>
            <button
              disabled={page === pages}
              onClick={() => {
                const next = new URLSearchParams(params);
                next.set("page", String(page + 1));
                setParams(next);
              }}
              aria-label="Page suivante"
            >
              <ChevronRight />
            </button>
          </nav>
        )}
        {help.visible && <div className="catalog-help">
          <Icon name="graduation" />
          <div>
            <h2>{help.title}</h2>
            <p>{rich(help.text)}</p>
          </div>
          <Button secondary>{help.buttonLabel}</Button>
        </div>}
      </section>
      <FaqSection target="page:formations" />
      <ContactBand />
    </>
  );
}
/** Liste simple (objectifs, prérequis) : texte par ligne ou tableau. */
const asList = (value) => (Array.isArray(value) ? value : String(value ?? "").split("\n")).map((x) => (typeof x === "string" ? x.trim() : x)).filter(Boolean);
function FormationDetail() {
  const { formations } = useCatalog();
  const { hero, program, details, disclaimer, related } = usePage("formation-detail").sections;
  const { id } = useParams();
  const formation = formations.find((f) => f.id === id);
  if (!formation) return <NotFound />;
  const objectives = asList(formation.objectives);
  const prerequisites = asList(formation.prerequisites);
  // Programme détaillé : modules { title, description } ou intitulés simples.
  const modules = (Array.isArray(formation.program) ? formation.program : []).map((m) => (typeof m === "string" ? m : m && m.title ? { title: String(m.title), description: String(m.description ?? "") } : null)).filter(Boolean);
  return (
    <>
      <Breadcrumb
        items={[
          { label: crumb("formations"), to: "/formations" },
          { label: formation.name },
        ]}
      />
      <section className="container product-detail-hero">
        <div>
          <div className="product-meta detail-meta">
            <span className="category-label">{formation.category}</span>
            <span className="availability price">
              <i />
              {formation.price}
            </span>
          </div>
          <h1>{formation.name}</h1>
          <h2>
            <em>{formation.tagline}</em>
          </h2>
          <p>{formation.description}</p>
          <p className="formation-detail-meta">
            <span>
              <Clock3 size={16} /> {formation.duration}
            </span>
            <span>{formation.format}</span>
            {formation.level && <span>{formation.level}</span>}
          </p>
          <Button
            to={`/contact?formation=${encodeURIComponent(formation.name)}`}
          >
            {hero.ctaLabel}
          </Button>
        </div>
        <div className="detail-preview">
          {formation.image ? <img className="detail-visual" src={formation.image} alt={formation.imageAlt || ""} /> : <FormationPreview formation={formation} large />}
          <span className="preview-label">
            {hero.previewLabel}
          </span>
        </div>
      </section>
      {program.visible && <section className="container detail-grid section">
        <div>
          <Eyebrow number="01">{program.eyebrow}</Eyebrow>
          <h2>{rich(program.title)}</h2>
          <p>{formation.audience}</p>
        </div>
        <div className="feature-list">
          {(formation.features || []).map((feature, i) => (
            <div key={feature}>
              <span>{String(i + 1).padStart(2, "0")}</span>
              <h3>{feature}</h3>
              <Check size={20} />
            </div>
          ))}
        </div>
      </section>}
      {details.visible && (objectives.length > 0 || prerequisites.length > 0) && <section className="container detail-grid section formation-goals">
        {objectives.length > 0 && <div>
          <Eyebrow number="02">{details.objectivesTitle}</Eyebrow>
          <ul className="questions-list">{objectives.map((o) => <li key={o}><Check aria-hidden="true" /><span>{o}</span></li>)}</ul>
        </div>}
        {prerequisites.length > 0 && <div>
          <Eyebrow number="03">{details.prerequisitesTitle}</Eyebrow>
          <ul className="questions-list">{prerequisites.map((o) => <li key={o}><Check aria-hidden="true" /><span>{o}</span></li>)}</ul>
        </div>}
      </section>}
      {details.visible && modules.length > 0 && <section className="section dark">
        <div className="container detail-grid">
          <div>
            <Eyebrow number="04">{details.modulesTitle}</Eyebrow>
            <h2>{formation.name}</h2>
          </div>
          <FeatureList items={modules} />
        </div>
      </section>}
      {disclaimer.visible && <section className="container product-disclaimer">
        <CircleHelp />
        <p>{rich(disclaimer.text)}</p>
      </section>}
      {related.visible && <section className="container section">
        <div className="section-heading split">
          <h2>{rich(related.title)}</h2>
          <Link to="/formations" className="quiet-link">
            {related.linkLabel} <Arrow />
          </Link>
        </div>
        <div className="related-grid">
          {formations
            .filter((f) => f.id !== id)
            .slice(0, 3)
            .map((f) => (
              <Link
                to={`/formations/${f.id}`}
                className="related-card"
                key={f.id}
              >
                <Icon name={f.icon} />
                <span>{f.category}</span>
                <h3>{f.name}</h3>
                <Arrow />
              </Link>
            ))}
        </div>
      </section>}
      <FaqSection target={`formations:${formation.id}`} />
      <ContactBand />
    </>
  );
}
function ExpertiseIndex() {
  const { intro, domains, panels, situations, method, contact } = usePage("expertises").sections;
  const { services } = useCatalog();
  return (
    <>
      <Breadcrumb items={[{ label: crumb("expertises") }]} />
      {intro.visible && <section className="container page-heading expertise-intro">
        <Eyebrow number="LE SAVOIR-FAIRE">{intro.eyebrow}</Eyebrow>
        <h1>{rich(intro.title)}</h1>
        {paragraphs(intro.text).map((p, i) => <p key={i}>{rich(p)}</p>)}
      </section>}
      {domains.visible && <section className="dark section">
        <div className="container">
          <div className="section-heading split">
            <div>
              <Eyebrow number="01">{domains.eyebrow}</Eyebrow>
              <h2>{rich(domains.title)}</h2>
            </div>
            <p>{rich(domains.text)}</p>
          </div>
          <ServiceCards />
        </div>
      </section>}
      {panels.visible && <section className="section container expertise-panels">
        {services.map((service, i) => (
          <article className="expertise-panel" key={service.id}>
            <div className="expertise-panel-copy">
              <Eyebrow number={serviceNumber(service, i)}>{service.category || panels.eyebrow}</Eyebrow>
              <h2>{service.name}</h2>
              <p className="expertise-panel-lead">
                <em>{service.short}</em>
              </p>
              <p>{service.description}</p>
              {service.price && <p className="expertise-price">{service.price}</p>}
              <div className="expertise-panel-actions">
                <Button
                  to={`/expertises/${service.id}`}
                  secondary
                  className="expertise-panel-cta"
                >
                  {panels.ctaLabel}
                </Button>
                {service.id === "conseil-it" && (
                  <Link className="quiet-link" to="/formations">
                    {panels.formationsLabel} <Arrow />
                  </Link>
                )}
              </div>
            </div>
            <FeatureList items={service.deliverables || []} />
          </article>
        ))}
      </section>}
      {situations.visible && <section className="section container expertise-situations">
        <div className="section-heading">
          <Eyebrow number="02">{situations.eyebrow}</Eyebrow>
          <h2>{rich(situations.title)}</h2>
        </div>
        <div className="situations-grid">
          {situations.items.map((situation, i) => (
            <div className="situation-item" key={`${situation.title}-${i}`}>
              <span className="step-index">{String(i + 1).padStart(2, "0")}</span>
              <h3>{situation.title}</h3>
              <p>{situation.description}</p>
            </div>
          ))}
        </div>
      </section>}
      <Method number="03" content={method} />
      <FaqSection target="page:expertises" />
      <ContactBand content={contact} />
    </>
  );
}
function ServiceDetail() {
  const { id } = useParams();
  const { services, realisations = [] } = useCatalog();
  const { hero, included, questions } = usePage("expertise-detail").sections;
  const workPage = usePage("realisations").sections;
  const workHome = usePage("accueil").sections.realisations;
  const relatedWork = realisations.filter((r) => (r.services || []).includes(id));
  const index = services.findIndex((s) => s.id === id);
  const service = services[index];
  if (!service) return <NotFound />;
  const contactLink = `/contact?service=${encodeURIComponent(service.name)}`;
  return (
    <>
      <Breadcrumb
        items={[
          { label: crumb("expertisesParent"), to: "/expertises" },
          { label: service.name },
        ]}
      />
      <section className="container service-hero">
        <div>
          <Eyebrow number={serviceNumber(service, index)}>{service.category || hero.eyebrow}</Eyebrow>
          <h1>{service.name}</h1>
          <h2>
            <em>{service.short}</em>
          </h2>
          <p>{service.description}</p>
          {service.price && <p className="expertise-price">{service.price}</p>}
          <Button to={contactLink}>
            {hero.ctaLabel}
          </Button>
        </div>
        <div className="service-photo">
          {service.image ? (
            <img src={service.image} sizes="(max-width: 760px) 90vw, 45vw" alt={service.imageAlt || ""} />
          ) : (
            <img
              src={service.photo || "/assets/photos/collaboration.jpg"}
              srcSet={service.photo ? service.photoSrcSet : "/assets/photos/collaboration-640.jpg 640w, /assets/photos/collaboration.jpg 1600w"}
              sizes="(max-width: 760px) 90vw, 45vw"
              alt={service.imageAlt || ""}
            />
          )}
          <span>
            <Icon name={service.icon} /> {service.name}
          </span>
        </div>
      </section>
      {included.visible && <section className="section dark">
        <div className="container detail-grid">
          <div>
            <Eyebrow number={included.eyebrowNumber}>{included.eyebrow}</Eyebrow>
            <h2>{rich(included.title)}</h2>
          </div>
          <FeatureList items={service.deliverables || []} />
        </div>
      </section>}
      {questions.visible && <section className="container section detail-grid questions-section">
        <div className="questions-heading">
          <Eyebrow number="03">{questions.eyebrow}</Eyebrow>
          <h2>{rich(questions.title)}</h2>
        </div>
        <div className="questions">
          <ul className="questions-list">
            {(service.questions || []).map((q) => (
              <li key={q}>
                <Check aria-hidden="true" />
                <span>{q}</span>
              </li>
            ))}
          </ul>
          <div className="questions-actions">
            <Button to={contactLink}>
              {questions.ctaLabel}
            </Button>
            {service.id === "conseil-it" ? (
              <Link className="quiet-link" to="/formations">
                {questions.formationsLabel} <Arrow />
              </Link>
            ) : (
              <Link className="quiet-link" to="/expertises">
                {questions.backLabel} <Arrow />
              </Link>
            )}
          </div>
        </div>
      </section>}
      {relatedWork.length > 0 && <section className="container section">
        <div className="section-heading split">
          <div>
            <Eyebrow number="★">{workPage.heading.eyebrowNumber}</Eyebrow>
            <h2>{service.name}</h2>
          </div>
          <Link to="/realisations" className="quiet-link">{workHome.linkLabel} <Arrow /></Link>
        </div>
        <RealisationList items={relatedWork} cardLabel={workPage.heading.cardLabel} />
      </section>}
      <FaqSection target={`services:${service.id}`} />
      <ContactBand />
    </>
  );
}
/** Liste de réalisations (mise en page de l'ancienne page Projets). */
function RealisationList({ items, cardLabel }) {
  return (
    <div className="project-list">
      {items.map((p, i) => (
        <Link key={p.id} className="project-list-item" to={`/realisations/${p.id}`}>
          <div>
            <Eyebrow number={String(i + 1).padStart(2, "0")}>{p.category || "RÉALISATION"}</Eyebrow>
            <h2>{p.name}</h2>
            <p>{p.description}</p>
            <span className="text-link">
              {cardLabel} <Arrow />
            </span>
          </div>
          {p.image && <img src={p.image} alt={p.imageAlt || ""} decoding="async" loading="lazy" />}
        </Link>
      ))}
    </div>
  );
}
function Realisations() {
  const { realisations = [] } = useCatalog();
  const { heading } = usePage("realisations").sections;
  // Mises en avant d'abord, puis l'ordre d'affichage.
  const items = [...realisations.filter((r) => r.featured), ...realisations.filter((r) => !r.featured)];
  if (!items.length) return <NotFound />;
  return (
    <>
      <Breadcrumb items={[{ label: crumb("realisations") }]} />
      {heading.visible && <section className="container page-heading">
        <Eyebrow number={heading.eyebrowNumber}>{heading.eyebrow}</Eyebrow>
        <h1>{rich(heading.title)}</h1>
        <p>{rich(heading.text)}</p>
      </section>}
      <section className="container">
        <RealisationList items={items} cardLabel={heading.cardLabel} />
      </section>
      <FaqSection target="page:realisations" />
      <ContactBand />
    </>
  );
}
function RealisationDetail() {
  const { realisations = [], services } = useCatalog();
  const { detail } = usePage("realisations").sections;
  const { id } = useParams();
  const project = realisations.find((p) => p.id === id);
  if (!project) return <NotFound />;
  const related = services.filter((s) => (project.services || []).includes(s.id));
  const technologies = project.technologies || [];
  const choices = project.choices || [];
  return (
    <>
      <Breadcrumb items={[{ label: crumb("realisations"), to: "/realisations" }, { label: project.name }]} />
      <section className="container page-heading">
        <Eyebrow number={project.client || "RÉALISATION"}>{project.category}</Eyebrow>
        <h1>{project.name}</h1>
        <p>{project.description}</p>
        {safeHref(project.url) && <a className="quiet-link" href={safeHref(project.url)} target="_blank" rel="noopener noreferrer">{detail.linkLabel} <ArrowUpRight size={16} /></a>}
      </section>
      {project.image && (
        <div className="container case-image">
          <img src={project.image} alt={project.imageAlt || ""} />
        </div>
      )}
      {(project.challenge || choices.length > 0) && <section className="container section detail-grid">
        <div>
          {project.title && <Eyebrow number="L’INTENTION">{project.title}</Eyebrow>}
          <h2>{rich(detail.choicesTitle)}</h2>
          {project.challenge && <p>{project.challenge}</p>}
        </div>
        <FeatureList items={choices} />
      </section>}
      {(technologies.length > 0 || related.length > 0) && <section className="container section detail-grid">
        {technologies.length > 0 && <div>
          <Eyebrow number="01">{detail.technologiesLabel}</Eyebrow>
          <div className="service-tags">{technologies.map((t) => <span key={t}>{t}</span>)}</div>
        </div>}
        {related.length > 0 && <div>
          <Eyebrow number="02">{detail.servicesLabel}</Eyebrow>
          <ul className="questions-list">
            {related.map((s) => <li key={s.id}><Check aria-hidden="true" /><Link to={`/expertises/${s.id}`}>{s.name}</Link></li>)}
          </ul>
        </div>}
      </section>}
      <FaqSection target={`realisations:${project.id}`} />
      <ContactBand />
    </>
  );
}
function Studio() {
  const { hero, method, values } = usePage("studio").sections;
  return (
    <>
      <Breadcrumb items={[{ label: crumb("studio") }]} />
      {hero.visible && <section className="container studio-hero">
        <div>
          <Eyebrow number="PRODIGITAL">{hero.eyebrow}</Eyebrow>
          <h1>{rich(hero.title)}</h1>
          <p>{rich(hero.text)}</p>
          <Button to={safeHref(hero.ctaLink) || "/contact"} secondary>{hero.ctaLabel}</Button>
        </div>
        {hero.image ? (
          <img src={imageSrc(hero.image)} alt={hero.imageAlt} />
        ) : (
          <img
            src="/assets/photos/collaboration.jpg"
            srcSet="/assets/photos/collaboration-640.jpg 640w, /assets/photos/collaboration.jpg 1600w"
            sizes="(max-width: 760px) 90vw, 45vw"
            alt={hero.imageAlt}
          />
        )}
      </section>}
      <Method content={method} />
      {values.visible && <section className="container section studio-values">
        <Eyebrow number="NOTRE EXPÉRIENCE">{values.eyebrow}</Eyebrow>
        <h2>{rich(values.title)}</h2>
        <p>{rich(values.text)}</p>
      </section>}
      <FaqSection target="page:studio" />
      <ContactBand />
    </>
  );
}

function Contact() {
  const [params] = useSearchParams();
  const { hero, next } = usePage("contact").sections;
  const { company } = useSite().sections;
  const initial =
    params.get("formation") ||
    params.get("solution") ||
    params.get("service") ||
    "";
  return (
    <>
      <Breadcrumb items={[{ label: crumb("contact") }]} />
      <section className="container contact-page">
        <div className="contact-copy">
          {hero.visible && <>
            <Eyebrow number="PREMIER ÉCHANGE">{hero.eyebrow}</Eyebrow>
            <h1>{rich(hero.title)}</h1>
            <p>{rich(hero.text, company.email)}</p>
          </>}
          <a className="contact-mail" href={`mailto:${company.email}`}>
            <Mail />
            {company.email}
            <Arrow />
          </a>
          {next.visible && <div className="contact-next">
            <h3>{next.title}</h3>
            {next.items.map((item, i) => (
              <p key={i}>
                <span>{String(i + 1).padStart(2, "0")}</span> {item.text}
              </p>
            ))}
          </div>}
        </div>
        <ContactForm initialSubject={initial} />
      </section>
      <FaqSection target="page:contact" />
    </>
  );
}
function Privacy() {
  const { content } = usePage("confidentialite").sections;
  const { company } = useSite().sections;
  return (
    <>
      <Breadcrumb items={[{ label: crumb("privacy") }]} />
      <article className="container legal-page">
        <Eyebrow number="VOS DONNÉES">CONFIDENTIALITÉ</Eyebrow>
        <h1>{rich(content.title)}</h1>
        {content.visible && content.blocks.map((block, i) => (
          <React.Fragment key={i}>
            {block.title && <h2>{block.title}</h2>}
            {paragraphs(block.text).map((p, j) => <p key={j}>{rich(p, company.email)}</p>)}
          </React.Fragment>
        ))}
      </article>
    </>
  );
}
function NotFound() {
  const { content } = usePage("page-introuvable").sections;
  return (
    <section className="container not-found">
      <Eyebrow number="404">{content.eyebrow}</Eyebrow>
      <h1>{rich(content.title)}</h1>
      <p>{rich(content.text)}</p>
      <Button to={safeHref(content.buttonLink) || "/"}>{content.buttonLabel}</Button>
    </section>
  );
}
/** Référence à un libellé du fil d'Ariane (Paramètres du site › Fil d'Ariane), résolue par Breadcrumb. */
const crumb = (key) => ({ crumb: key });
/** Titre et description publiés : page éditable, ou fiche (expertise, formation, logiciel) du catalogue. */
export function seoOverride(pathname, catalog) {
  const path = pathname.replace(/\/$/, "") || "/";
  const page = SITE_PAGES.find((p) => p.path === path && !p.slug.endsWith("-detail"));
  if (page && page.slug === "realisations") {
    // Page sans pré-rendu : indexable dès qu'au moins une réalisation est publiée.
    const c = readContent(definitionFor("realisations"), catalog.pages?.realisations);
    if (!(catalog.realisations ?? []).length) return {};
    return { title: c.seoTitle || "Réalisations — ProDigital", description: c.seoDescription || c.sections.heading.text.replace(/[*{}]/g, ""), found: true };
  }
  if (page) {
    const c = readContent(definitionFor(page.slug), catalog.pages?.[page.slug]);
    return { title: c.seoTitle, description: c.seoDescription };
  }
  const m = /^\/(expertises|formations|solutions|realisations)\/([^/]+)$/.exec(path);
  if (!m) return {};
  const list = { expertises: catalog.services, formations: catalog.formations, solutions: catalog.products, realisations: catalog.realisations }[m[1]] || [];
  const item = list.find((x) => x.id === m[2]);
  if (!item) return {};
  const suffix = { formations: " — Formation", solutions: " — Logiciel en préparation", realisations: " — Réalisation" }[m[1]] ?? "";
  return { title: item.seoTitle || `${item.name}${suffix} — ProDigital`, description: item.seoDescription || item.description || "", found: true };
}
function RouteEffects() {
  const { pathname } = useLocation();
  const catalog = useCatalog();
  const override = useMemo(() => seoOverride(pathname, catalog), [pathname, catalog]);
  useEffect(() => {
    updateMetadata(pathname, override);
  }, [pathname, override]);
  useEffect(() => {
    startTracking();
    trackPage(pathname);
  }, [pathname]);
  return null;
}
/** Aperçu des brouillons depuis /admin : bandeau permanent, jamais affiché sur le site publié. */
function PreviewBanner() {
  const { preview } = useCatalog();
  if (!preview.active) return null;
  return (
    <div className={`preview-banner${preview.error ? " is-error" : ""}`} role="status">
      {preview.error ? `Aperçu indisponible : ${preview.error} Contenu publié affiché.` : "Aperçu — brouillons enregistrés, non publiés"}
    </div>
  );
}
export function Shell() {
  const location = useLocation();
  usePageMotion(location.pathname);
  return (
    <>
      <RouteEffects />
      <PreviewBanner />
      <a
        className="skip-link"
        href="#main"
        onClick={(e) => {
          e.preventDefault();
          document.getElementById("main").focus();
        }}
      >
        Aller au contenu
      </a>
      <Header />
      <main id="main" tabIndex={-1}>
        {/* La clé remonte la page à chaque navigation : les animations repartent d’un DOM neuf. */}
        <Routes location={location} key={location.pathname}>
          <Route path="/" element={<Home />} />
          <Route path="/solutions" element={<Catalog />} />
          <Route path="/solutions/:id" element={<ProductDetail />} />
          <Route path="/formations" element={<FormationsCatalog />} />
          <Route path="/formations/:id" element={<FormationDetail />} />
          <Route path="/expertises" element={<ExpertiseIndex />} />
          <Route path="/expertises/:id" element={<ServiceDetail />} />
          <Route path="/studio" element={<Studio />} />
          <Route path="/contact" element={<Contact />} />
          <Route path="/realisations" element={<Realisations />} />
          <Route path="/realisations/:id" element={<RealisationDetail />} />
          <Route path="/confidentialite" element={<Privacy />} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </main>
      <Footer />
    </>
  );
}
function App() {
  return (
    <ContentProvider>
      <BrowserRouter>
        <Shell />
      </BrowserRouter>
    </ContentProvider>
  );
}
if (typeof document !== "undefined") {
if (location.hash.startsWith("#/")) history.replaceState(null, "", location.hash.slice(1));
createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

}
