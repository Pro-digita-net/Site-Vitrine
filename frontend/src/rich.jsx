// Mise en forme légère des textes éditables (voir shared/siteContent.js) : rendu React, jamais de HTML brut.
import React from "react";
import { Link } from "react-router-dom";
import { safeHref } from "../../shared/siteContent.js";

const TOKEN = /\[br-mobile\]|\[br-desktop\]|\n|\*\*([\s\S]+?)\*\*|\*([\s\S]+?)\*|\{([^{}\n]+?)\}|\[([^\]\n]+)\]\(([^)\s]+)\)/g;

function inline(src, prefix) {
  const out = [];
  const re = new RegExp(TOKEN.source, "g");
  let last = 0;
  let m;
  while ((m = re.exec(src))) {
    if (m.index > last) out.push(src.slice(last, m.index));
    const key = `${prefix}.${m.index}`;
    if (m[0] === "[br-mobile]") out.push(<br key={key} className="mobile-break" />);
    else if (m[0] === "[br-desktop]") out.push(<br key={key} className="desktop-break" />);
    else if (m[0] === "\n") out.push(<br key={key} />);
    else if (m[1] !== undefined) out.push(<strong key={key}>{inline(m[1], key)}</strong>);
    else if (m[2] !== undefined) out.push(<em key={key}>{inline(m[2], key)}</em>);
    else if (m[3] !== undefined) out.push(<span key={key} className="hero-verb">{m[3]}</span>);
    else {
      const href = safeHref(m[5]);
      if (!href) out.push(m[4]);
      else if (href.startsWith("/")) out.push(<Link key={key} to={href}>{m[4]}</Link>);
      else out.push(<a key={key} href={href} {...(/^https?:/i.test(href) ? { target: "_blank", rel: "noopener noreferrer" } : {})}>{m[4]}</a>);
    }
    last = re.lastIndex;
  }
  if (last < src.length) out.push(src.slice(last));
  return out;
}

/** Texte riche sur une ligne logique (titres, paragraphes) ; %email% = e-mail de contact. */
export function rich(text, email = "") {
  return inline(String(text ?? "").replaceAll("%email%", email), "r");
}

/** Paragraphes séparés par une ligne vide. */
export function paragraphs(text) {
  return String(text ?? "").split(/\n[ \t]*\n/).map((p) => p.trim()).filter(Boolean);
}
