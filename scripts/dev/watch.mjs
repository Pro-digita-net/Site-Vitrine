// Redémarrage automatique du backend en développement (dossiers montés depuis Windows : les évènements
// de fichiers ne traversent pas le montage, d'où une surveillance par scrutation, sans dépendance).
//   node watch.mjs <dossier>... -- <commande> [arguments]
import { spawn } from "node:child_process";
import { readdirSync, statSync } from "node:fs";
import path from "node:path";

const sep = process.argv.indexOf("--");
const dirs = process.argv.slice(2, sep);
const [cmd, ...args] = process.argv.slice(sep + 1);
if (sep < 0 || !cmd) {
  console.error("usage : node watch.mjs <dossier>... -- <commande>");
  process.exit(2);
}

function snapshot() {
  let sig = "";
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(m?js|json|sql)$/.test(entry.name)) sig += `${full}:${statSync(full).mtimeMs};`;
    }
  };
  for (const dir of dirs) { try { walk(dir); } catch { /* dossier absent */ } }
  return sig;
}

let child = null;
let last = snapshot();
const start = () => {
  child = spawn(cmd, args, { stdio: "inherit" });
  child.on("exit", (code, signal) => { if (signal !== "SIGTERM") console.log(`[watch] processus terminé (code ${code ?? signal}), en attente d'une modification…`); child = null; });
};
start();
setInterval(() => {
  const now = snapshot();
  if (now === last) return;
  last = now;
  console.log("[watch] modification détectée : redémarrage du backend");
  if (child) { child.once("exit", start); child.kill("SIGTERM"); } else start();
}, 700);
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => { child?.kill(sig); process.exit(0); });
