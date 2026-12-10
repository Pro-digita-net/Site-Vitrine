import React from "react";
import { Link, NavLink, useParams } from "react-router-dom";
import SeoAudit from "./SeoAudit.jsx";
import { definitionFor, readContent, SITE_PAGES } from "../../../../shared/siteContent.js";
import { metadata } from "../../seo.js";
import { cms, entryState } from "../api.js";
import { Badge, Notice, PageHeader, Spinner, StateBadge, useLoad } from "../ui.jsx";
import { ALL_CATALOGS, baseOf } from "./Catalog.jsx";

const Length = ({ value, max }) => <Badge tone={value.length > max ? "warning" : value.length < max / 3 ? "neutral" : "success"}>{value.length}/{max}</Badge>;

/** Référencement : synthèse des titres et descriptions, et audit SEO interne. */
export default function Seo() {
  const { tab = "titres" } = useParams();
  return (
    <>
      <PageHeader eyebrow="Référencement et paramètres" title="Référencement" subtitle="Titres et méta-descriptions de chaque page, et audit technique du site." />
      <nav className="a-tabs" aria-label="Référencement">
        <NavLink to="/referencement" end className={() => (tab === "titres" ? "is-active" : "")}>Titres et descriptions</NavLink>
        <NavLink to="/referencement/audit" className={() => (tab === "audit" ? "is-active" : "")}>Audit SEO</NavLink>
      </nav>
      {tab === "audit" ? <SeoAudit /> : <SeoTitles />}
    </>
  );
}

function SeoTitles() {
  const { data, loading, error } = useLoad(() => Promise.all(["pages", "services", "formations", "saas", "realisations"].map((c) => cms.entries(c))), []);
  const rows = [];
  if (data) {
    const [pages, ...catalogs] = data;
    for (const page of SITE_PAGES.filter((p) => !p.slug.endsWith("-detail") && p.slug !== "page-introuvable")) {
      const entry = pages.find((e) => e.slug === page.slug);
      const c = readContent(definitionFor(page.slug), entry?.draft);
      const base = metadata(page.path);
      rows.push({ key: page.slug, label: page.label, path: page.path, title: c.seoTitle || base.title, description: c.seoDescription || base.description, custom: Boolean(c.seoTitle || c.seoDescription), state: entry?.draft?.schema ? entryState(entry) : { key: "default", label: "Texte d’origine" }, edit: `/pages/${page.slug}` });
    }
    ["services", "formations", "saas", "realisations"].forEach((collection, i) => {
      const cat = ALL_CATALOGS[collection];
      for (const entry of catalogs[i]) {
        const d = entry.draft ?? {};
        const path = `${cat.path}/${entry.slug}`;
        const suffix = { formations: " — Formation", saas: " — Logiciel en préparation", realisations: " — Réalisation" }[collection] ?? "";
        rows.push({ key: entry.id, label: `${cat.label} › ${d.name ?? entry.slug}`, path, title: d.seoTitle || `${d.name ?? entry.slug}${suffix} — ProDigital`, description: d.seoDescription || d.description || "", custom: Boolean(d.seoTitle || d.seoDescription), state: entryState(entry), edit: `${baseOf(collection)}/${collection}/${entry.id}` });
      }
    });
  }
  return (
    <>
      <Notice tone="info">Repères : titre de 50 à 60 caractères, description de 120 à 160 caractères, uniques pour chaque page.</Notice>
      {error && <Notice tone="error">{error.message}</Notice>}
      {loading && <Spinner />}
      {data && (
        <div className="a-card">
          <div className="a-table-wrap">
            <table className="a-table">
              <thead><tr><th>Page</th><th>Titre SEO</th><th>Méta-description</th><th>État</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.key}>
                    <td><Link className="a-strong-link" to={r.edit}>{r.label}</Link><small className="a-sub">{r.path}{r.custom ? " · personnalisé" : ""}</small></td>
                    <td>{r.title} <Length value={r.title} max={60} /></td>
                    <td className="a-cell-wrap">{r.description} <Length value={r.description} max={160} /></td>
                    <td><StateBadge state={r.state} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}
