import React from 'react';
import { renderToString } from 'react-dom/server';
import { StaticRouter } from 'react-router-dom';
import { ContentProvider } from './cms.jsx';
import { Shell, seoOverride } from './main.jsx';
import { origin, resolveMetadata, tags } from './seo.js';

const escapeAttr = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** Contenu de la page (pré-rendu au build sans catalogue, ou rendu serveur avec les contenus publiés). */
export function render(path, catalog) {
  return renderToString(
    <ContentProvider initial={catalog}>
      <StaticRouter location={path}><Shell /></StaticRouter>
    </ContentProvider>,
  );
}

/**
 * Rendu serveur d'une page avec les contenus publiés : { head, html }.
 * head : titre, description, canonique, robots, Open Graph / partage, et les contenus publiés (JSON, lus par le navigateur
 * au démarrage pour afficher la même chose sans attendre l'API). html : le contenu de #root (H1, textes, FAQ, liens…).
 */
export function renderPage(path, catalog) {
  const clean = path.split('?')[0].replace(/\/$/, '') || '/';
  const html = render(clean, catalog);
  const meta = resolveMetadata(clean, seoOverride(clean, catalog));
  const content = JSON.stringify(catalog).replace(/</g, '\\u003c');
  const head = [
    `<title>${escapeAttr(meta.title)}</title>`,
    `<meta name="description" content="${escapeAttr(meta.description)}">`,
    `<link rel="canonical" href="${origin}${clean}">`,
    ...Object.entries(tags(clean, meta)).filter(([k]) => k !== 'description').map(([k, v]) => `<meta ${k.startsWith('og:') ? 'property' : 'name'}="${k}" content="${escapeAttr(v)}">`),
    `<script type="application/json" id="pd-content">${content}</script>`,
  ].join('\n');
  return { head, html, noindex: Boolean(meta.noindex) };
}
