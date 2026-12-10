#!/usr/bin/env node
// Environnement local ProDigital Vitrine, branché sur les vraies données du VPS (aucune base locale).
//
//   npm run dev          code source monté, rechargement à chaud (Vite + Node)      http://localhost:8088
//   npm run dev:prod     images de PRODUCTION (nginx + backend) construites localement  http://localhost:8088
//   npm run dev:down     arrêt (les volumes locaux sont conservés)
//   npm run dev:logs     journaux
//   npm run dev:secrets  (re)lit la DATABASE_URL runtime sur le VPS → .local/secrets/database-url
//
// Mêmes fichiers Compose que Coolify (docker-compose.backend.yml + docker-compose.frontend.yml), complétés
// par docker-compose.vps-link.yml (tunnel SSH, mêmes alias réseau) et, en développement, docker-compose.dev.yml.
// Aucune migration, aucune réinitialisation, aucun test n'est lancé sur la base réelle par ce script.

import { execFileSync, spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LOCAL = path.join(ROOT, ".local");
const SECRET = path.join(LOCAL, "secrets", "database-url");
const SETTINGS = path.join(LOCAL, "dev.env");
const PROJECT = "pd-vitrine-local";
const mode = process.argv[2] ?? "dev";

// Réglages non secrets, modifiables dans .local/dev.env (créé au premier lancement).
const DEFAULTS = {
  PD_VPS_HOST: "2.24.50.8",
  PD_VPS_USER: "root",
  PD_SSH_KEY: path.join(homedir(), ".ssh", "id_ed25519_prodigital_vps"),
  PD_SSH_KNOWN_HOSTS: path.join(homedir(), ".ssh", "known_hosts"),
  PD_REMOTE_DATABASE_URL_FILE: "/opt/prodigital/prod/secrets/vitrine/database-url-runtime",
  PD_LOCAL_PORT: "8088",
  PD_MEDIA_SYNC: "on",
  // Administration /admin : mêmes valeurs qu'en production (Keycloak, realm prodigital).
  ADMIN_OIDC_ISSUER: "https://auth.pro-digital.net/realms/prodigital",
  ADMIN_OIDC_AUDIENCE: "vitrine-admin",
  ADMIN_OIDC_CLIENT_ID: "vitrine-site",
};

const fail = (msg) => { console.error(`\n✖ ${msg}\n`); process.exit(1); };
const info = (msg) => console.log(`• ${msg}`);

function readSettings() {
  mkdirSync(LOCAL, { recursive: true });
  if (!existsSync(SETTINGS)) {
    writeFileSync(SETTINGS, `# Réglages locaux (non versionnés, aucun secret). Modifiez puis relancez npm run dev.\n${Object.entries(DEFAULTS).map(([k, v]) => `${k}=${v}`).join("\n")}\n`);
    info(`réglages créés : ${path.relative(ROOT, SETTINGS)}`);
  }
  const values = { ...DEFAULTS };
  for (const line of readFileSync(SETTINGS, "utf8").split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m) values[m[1]] = m[2].trim();
  }
  return values;
}

const ssh = (s, command) => execFileSync("ssh", ["-i", s.PD_SSH_KEY, "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", `${s.PD_VPS_USER}@${s.PD_VPS_HOST}`, command], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

function fetchSecret(s) {
  info(`lecture de la DATABASE_URL runtime sur le VPS (${s.PD_VPS_HOST})…`);
  let url;
  try { url = ssh(s, `cat '${s.PD_REMOTE_DATABASE_URL_FILE}'`).trim(); } catch (e) {
    fail(`connexion SSH impossible (${String(e.stderr || e.message).trim().split("\n")[0]}). Vérifiez la clé ${s.PD_SSH_KEY}.`);
  }
  if (!/^postgres(ql)?:\/\//.test(url)) fail("le secret lu sur le VPS n'est pas une URL PostgreSQL.");
  mkdirSync(path.dirname(SECRET), { recursive: true });
  writeFileSync(SECRET, `${url}\n`, { mode: 0o600 });
  info(`secret enregistré dans ${path.relative(ROOT, SECRET)} (non versionné)`);
}

function dbAlias() {
  const url = new URL(readFileSync(SECRET, "utf8").trim());
  return url.hostname;
}

function compose(s, files, args, opts = {}) {
  const envFile = path.join(LOCAL, "compose.env");
  // Chemins Windows en barres obliques : lus tels quels par Docker Desktop.
  const env = Object.fromEntries(Object.entries({ ...s, PD_DB_ALIAS: dbAlias() }).map(([k, v]) => [k, String(v).replace(/\\/g, "/")]));
  writeFileSync(envFile, Object.entries(env).map(([k, v]) => `${k}=${v}`).join("\n") + "\n");
  const full = ["compose", "-p", PROJECT, "--project-directory", ROOT, "--env-file", envFile, ...files.flatMap((f) => ["-f", path.join(ROOT, f)]), ...args];
  return spawn("docker", full, { stdio: "inherit", cwd: ROOT, ...opts });
}

const BASE = ["docker-compose.backend.yml", "docker-compose.frontend.yml", "docker-compose.vps-link.yml"];
const FILES = mode === "prod" ? BASE : [...BASE, "docker-compose.dev.yml"];
const s = readSettings();

if (mode === "secrets") { fetchSecret(s); process.exit(0); }

if (spawnSync("docker", ["info"], { stdio: "ignore" }).status !== 0) fail("Docker ne répond pas : démarrez Docker Desktop puis relancez.");

if (mode === "down" || mode === "logs") {
  if (!existsSync(SECRET)) fail("aucun environnement local configuré.");
  const p = compose(s, FILES, mode === "down" ? ["down", "--remove-orphans"] : ["logs", "-f", "--tail", "100"]);
  p.on("exit", (code) => process.exit(code ?? 0));
} else {
  if (!existsSync(s.PD_SSH_KEY)) fail(`clé SSH introuvable : ${s.PD_SSH_KEY} (modifiez PD_SSH_KEY dans .local/dev.env).`);
  if (!existsSync(s.PD_SSH_KNOWN_HOSTS)) fail(`known_hosts introuvable : ${s.PD_SSH_KNOWN_HOSTS}.`);
  if (!existsSync(SECRET)) fetchSecret(s);
  // Réseaux portant les mêmes noms que sur le VPS (déclarés « external » dans les fichiers Coolify).
  for (const net of ["pd-vitrine-app", "pd-vitrine-db", "pd-vitrine-sortie", "coolify"]) {
    if (spawnSync("docker", ["network", "inspect", net], { stdio: "ignore" }).status !== 0) {
      execFileSync("docker", ["network", "create", net], { stdio: "ignore" });
      info(`réseau local créé : ${net}`);
    }
  }
  info("image du lien VPS (tunnel SSH + médias)…");
  execFileSync("docker", ["build", "-q", "-t", "pd-vitrine-vps-link:local", path.join(ROOT, "scripts", "dev", "vps-link")], { stdio: ["ignore", "ignore", "inherit"] });
  info(mode === "prod" ? "images de production (nginx + backend) construites depuis le code local" : "mode développement : rechargement à chaud du site et du backend");
  info(`base réelle : alias ${dbAlias()} via tunnel SSH ; worker désactivé en local (la production envoie e-mails et Atlas)`);
  info(`site : http://localhost:${s.PD_LOCAL_PORT}   administration : http://localhost:${s.PD_LOCAL_PORT}/admin`);
  if (mode === "prod") {
    // Mêmes Dockerfiles et mêmes arguments que docker-compose.frontend.yml / docker-compose.backend.yml (et que Coolify),
    // construits avec « docker build » ; Compose démarre ensuite ces images sans reconstruire.
    const build = (tag, dockerfile, args = []) => execFileSync("docker", ["build", "-t", tag, "-f", path.join(ROOT, dockerfile), ...args.flatMap((a) => ["--build-arg", a]), ROOT], { stdio: "inherit" });
    info("construction de l'image du backend (backend/contact-api/Dockerfile)…");
    build(`${PROJECT}-pd-vitrine-backend`, "backend/contact-api/Dockerfile", ["NODE_VERSION=22"]);
    info("construction de l'image du site (frontend/Dockerfile : build Vite + nginx)…");
    build(`${PROJECT}-site`, "frontend/Dockerfile", ["CONTACT_BACKEND_HOST=pd-vitrine-backend", "NODE_VERSION=22", "NGINX_VERSION=1.28", "VITE_CMS_URL=", "VITE_CMS_ORG="]);
  }
  const p = compose(s, FILES, ["up", "--no-build", "--remove-orphans"]);
  const stop = () => p.kill("SIGINT");
  process.on("SIGINT", stop);
  p.on("exit", (code) => process.exit(code ?? 0));
}
