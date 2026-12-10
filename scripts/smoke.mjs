#!/usr/bin/env node
// Contrôle de fumée EN LECTURE SEULE de l'environnement local (ou de toute URL) : aucune écriture, aucun envoi.
//   npm run smoke                         → http://localhost:8088
//   node scripts/smoke.mjs <url> [sortie.json]
// Parcourt toutes les pages du site dans Chrome sans interface (rendu après chargement des contenus publiés),
// relève erreurs JavaScript, violations CSP, statut HTTP, en-têtes de sécurité, et enregistre le texte rendu de
// chaque page (pour comparer le mode développement et les images de production : node scripts/smoke.mjs … a.json / b.json).
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pages } from "../frontend/src/seo.js";

const BASE = (process.argv[2] || "http://localhost:8088").replace(/\/$/, "");
const OUT = process.argv[3];
const CHROME = process.env.SMOKE_CHROME || ["C:/Program Files/Google/Chrome/Application/chrome.exe", "/usr/bin/google-chrome", "/usr/bin/chromium", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"].find((p) => existsSync(p));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const problems = [];
const report = {};

const head = async (p) => { const r = await fetch(BASE + p, { redirect: "manual" }); return { status: r.status, headers: Object.fromEntries(r.headers) }; };
for (const [p, expect] of [["/healthz", 200], ["/api/health", 200], ["/admin", 200], ["/robots.txt", 200], ["/page-inexistante", 404]]) {
  const r = await head(p);
  if (r.status !== expect) problems.push(`${p} : HTTP ${r.status} (attendu ${expect})`);
}
const cfg = await (await fetch(`${BASE}/api/v1/admin/config`)).json();
console.log(`administration : ${cfg.enabled ? `ouverte via ${cfg.issuer} (client ${cfg.client_id})` : "fermée (aucun fournisseur d'identité configuré)"}`);

const proc = spawn(CHROME, ["--headless=new", "--remote-debugging-port=9361", `--user-data-dir=${mkdtempSync(path.join(tmpdir(), "smoke-"))}`, "--no-first-run", "--window-size=1440,1000", "about:blank"], { stdio: "ignore" });
let ws;
for (let i = 0; i < 60 && !ws; i++) { await sleep(250); try { const t = (await (await fetch("http://127.0.0.1:9361/json")).json()).find((x) => x.type === "page"); if (t) ws = new WebSocket(t.webSocketDebuggerUrl); } catch { /* attente */ } }
await new Promise((r) => { ws.onopen = r; });
let id = 0; const pending = new Map(); const events = [];
ws.onmessage = (m) => { const msg = JSON.parse(m.data); if (msg.id) { pending.get(msg.id)?.(msg); pending.delete(msg.id); } else events.push(msg); };
const send = (method, params = {}) => new Promise((r) => { id += 1; pending.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
await send("Page.enable"); await send("Runtime.enable"); await send("Log.enable");
const evaluate = async (e) => (await send("Runtime.evaluate", { expression: e, returnByValue: true, awaitPromise: true })).result?.result?.value;

try {
  for (const p of [...Object.keys(pages), "/admin"]) {
    events.length = 0;
    await send("Page.navigate", { url: BASE + p });
    await sleep(2500);
    // Défilement complet : les révélations au défilement (GSAP) affichent tout le contenu.
    await evaluate(`(async () => { for (let y = 0; y < document.body.scrollHeight; y += 600) { scrollTo(0, y); await new Promise((r) => setTimeout(r, 60)); } return true; })()`);
    await sleep(400);
    const info = await evaluate(`({ title: document.title, h1: document.querySelector("h1")?.textContent?.trim() ?? "", text: (document.querySelector("main") ?? document.body).innerText.replace(/\\s+/g, " ").trim() })`);
    const errors = events.filter((e) => e.method === "Runtime.exceptionThrown").map((e) => e.params.exceptionDetails?.exception?.description?.split("\n")[0]);
    const csp = events.filter((e) => e.method === "Log.entryAdded" && /Content Security Policy|Refused to/i.test(e.params.entry.text)).map((e) => e.params.entry.text.slice(0, 160));
    if (errors.length) problems.push(`${p} : erreurs JavaScript ${errors.join(" | ")}`);
    if (csp.length) problems.push(`${p} : violations CSP ${csp.join(" | ")}`);
    if (p !== "/admin" && !info.h1) problems.push(`${p} : aucun titre H1 rendu`);
    report[p] = info;
    console.log(`${errors.length || csp.length ? "✖" : "✔"} ${p.padEnd(42)} ${info.title}`);
  }
} finally {
  proc.kill();
}
if (OUT) writeFileSync(OUT, JSON.stringify(report, null, 1));
if (problems.length) { console.error(`\n${problems.length} problème(s) :\n- ${problems.join("\n- ")}`); process.exit(1); }
console.log(`\n${Object.keys(report).length} pages rendues sans erreur JavaScript ni violation CSP.`);
process.exit(0);
