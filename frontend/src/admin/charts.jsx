// Graphiques de l'administration : une seule série par graphique (jamais deux échelles), couleur de série unique
// (bleu ProDigital, contraste ≥ 3:1 vérifié), textes en encre de texte, info-bulle au survol et au clavier,
// tableau de données toujours disponible à côté.
import React, { useMemo, useRef, useState } from "react";
import { Download } from "lucide-react";

const nf = new Intl.NumberFormat("fr-FR");
export const fmt = (n) => (n === null || n === undefined || Number.isNaN(n) ? "—" : nf.format(n));
export const fmtDuration = (ms) => {
  if (ms === null || ms === undefined) return "—";
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, "0")} s`;
};

/** Série quotidienne complète (jours sans donnée = 0) entre deux dates AAAA-MM-JJ incluses. */
export function fillDays(rows, from, to, key) {
  const byDay = Object.fromEntries((rows ?? []).map((r) => [r.day, r[key] ?? 0]));
  const out = [];
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 86400000) {
    const day = new Date(t).toISOString().slice(0, 10);
    out.push({ x: day, y: byDay[day] ?? 0 });
  }
  return out;
}

const dayLabel = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString("fr-FR", { day: "2-digit", month: "short" });

/** Courbe d'une série dans le temps, réticule et info-bulle (souris, toucher, clavier). */
export function LineChart({ points, label, height = 220 }) {
  const ref = useRef(null);
  const [hover, setHover] = useState(null);
  const W = 720;
  const H = height;
  const pad = { l: 44, r: 12, t: 14, b: 28 };
  const max = Math.max(1, ...points.map((p) => p.y));
  const nice = (() => { const step = 10 ** Math.floor(Math.log10(max)); return Math.ceil(max / step) * step; })();
  const x = (i) => pad.l + (points.length <= 1 ? 0 : (i / (points.length - 1)) * (W - pad.l - pad.r));
  const y = (v) => pad.t + (1 - v / nice) * (H - pad.t - pad.b);
  const path = points.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.y).toFixed(1)}`).join("");
  const area = `${path}L${x(points.length - 1).toFixed(1)},${y(0)}L${x(0).toFixed(1)},${y(0)}Z`;
  const ticks = [0, nice / 2, nice];
  const every = Math.max(1, Math.ceil(points.length / 7));
  const pick = (clientX) => {
    const box = ref.current?.getBoundingClientRect();
    if (!box || !points.length) return;
    const rel = ((clientX - box.left) / box.width) * W;
    const i = Math.round(((rel - pad.l) / (W - pad.l - pad.r)) * (points.length - 1));
    setHover(Math.max(0, Math.min(points.length - 1, i)));
  };
  const h = hover !== null ? points[hover] : null;
  return (
    <div className="a-chart">
      <svg ref={ref} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${label}, ${points.length} jours`} tabIndex={0}
        onPointerMove={(e) => pick(e.clientX)} onPointerLeave={() => setHover(null)}
        onKeyDown={(e) => { if (e.key === "ArrowRight") setHover((v) => Math.min(points.length - 1, (v ?? -1) + 1)); if (e.key === "ArrowLeft") setHover((v) => Math.max(0, (v ?? points.length) - 1)); }}
        onBlur={() => setHover(null)}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} className="a-chart-grid" />
            <text x={pad.l - 8} y={y(t) + 4} className="a-chart-axis" textAnchor="end">{fmt(t)}</text>
          </g>
        ))}
        {points.map((p, i) => (i % every === 0 || i === points.length - 1) && (
          <text key={p.x} x={x(i)} y={H - 8} className="a-chart-axis" textAnchor={i === 0 ? "start" : i === points.length - 1 ? "end" : "middle"}>{dayLabel(p.x)}</text>
        ))}
        <path d={area} className="a-chart-area" />
        <path d={path} className="a-chart-line" />
        {points.length <= 31 && points.map((p, i) => <circle key={p.x} cx={x(i)} cy={y(p.y)} r={hover === i ? 5 : 3} className="a-chart-dot" />)}
        {h && <line x1={x(hover)} x2={x(hover)} y1={pad.t} y2={y(0)} className="a-chart-cross" />}
      </svg>
      {h && (
        <div className="a-chart-tip" style={{ left: `${(x(hover) / W) * 100}%` }} role="status">
          <strong>{fmt(h.y)}</strong>
          <span><i className="a-chart-key" aria-hidden="true" />{label}</span>
          <small>{new Date(`${h.x}T12:00:00Z`).toLocaleDateString("fr-FR", { weekday: "short", day: "numeric", month: "long" })}</small>
        </div>
      )}
    </div>
  );
}

/** Barres horizontales étiquetées (part d'un total) ; valeur et part toujours écrites. */
export function BarList({ rows, valueLabel = "visites", empty = "Aucune donnée sur la période." }) {
  const total = rows.reduce((n, r) => n + (r.value || 0), 0);
  const max = Math.max(1, ...rows.map((r) => r.value || 0));
  if (!rows.length) return <p className="a-hint">{empty}</p>;
  return (
    <ul className="a-bars">
      {rows.map((r) => (
        <li key={r.label} title={`${r.label} : ${fmt(r.value)} ${valueLabel}`}>
          <span className="a-bars-label">{r.label}</span>
          <span className="a-bars-track"><span className="a-bars-fill" style={{ width: `${Math.max(2, (r.value / max) * 100)}%` }} /></span>
          <span className="a-bars-value">{fmt(r.value)} <small>{total ? `${Math.round((r.value / total) * 100)} %` : ""}</small></span>
        </li>
      ))}
    </ul>
  );
}

/** Variation en pourcentage par rapport à la période précédente (affichée seulement si la comparaison est active). */
export function Delta({ now, before, inverse = false }) {
  if (before === null || before === undefined || now === null || now === undefined) return null;
  if (!before) return <span className="a-delta is-flat">{now ? "nouveau" : "="}</span>;
  const pct = Math.round(((now - before) / before) * 1000) / 10;
  const good = inverse ? pct < 0 : pct > 0;
  return <span className={`a-delta ${pct === 0 ? "is-flat" : good ? "is-up" : "is-down"}`}>{pct > 0 ? "+" : ""}{String(pct).replace(".", ",")} %</span>;
}

/** Téléchargement CSV (séparateur « ; », UTF-8 avec BOM pour Excel). */
export function downloadCsv(name, columns, rows) {
  const cell = (v) => { const s = v === null || v === undefined ? "" : String(v); return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const csv = [columns.map(([, l]) => cell(l)).join(";"), ...rows.map((r) => columns.map(([k]) => cell(typeof k === "function" ? k(r) : r[k])).join(";"))].join("\r\n");
  const url = URL.createObjectURL(new Blob([`﻿${csv}`], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `${name}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Tableau de données avec export CSV. */
export function DataTable({ title, columns, rows, csv, empty = "Aucune donnée sur la période." }) {
  const shown = useMemo(() => rows ?? [], [rows]);
  return (
    <section className="a-card">
      <header className="a-card-head">
        <h2>{title}</h2>
        {shown.length > 0 && <button type="button" className="a-link" onClick={() => downloadCsv(csv, columns.map(([k, l, , exportKey]) => [exportKey ?? k, l]), shown)}><Download size={14} aria-hidden="true" /> CSV</button>}
      </header>
      {shown.length === 0 ? <p className="a-hint">{empty}</p> : (
        <div className="a-table-wrap">
          <table className="a-table">
            <thead><tr>{columns.map(([k, l, align]) => <th key={String(l)} className={align === "num" ? "is-num" : ""}>{l}</th>)}</tr></thead>
            <tbody>{shown.map((r, i) => <tr key={i}>{columns.map(([k, l, align, , render]) => <td key={String(l)} className={align === "num" ? "is-num" : ""}>{render ? render(r) : typeof k === "function" ? k(r) : r[k]}</td>)}</tr>)}</tbody>
          </table>
        </div>
      )}
    </section>
  );
}
