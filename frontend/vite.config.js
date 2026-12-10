import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { loadCatalog } from "../shared/cmsCatalog.js";
import { formations, products, services } from "../shared/data.js";

// Mêmes adresses et même rendu qu'avec nginx + backend (frontend/nginx/default.conf) en développement :
//   /healthz ; /admin (application distincte) ; pages du site rendues côté serveur avec les contenus PUBLIÉS
//   (même code entry-server.jsx que le backend) ; adresse inconnue → 404 ; backend indisponible → application seule.
function sameRoutesAsNginx() {
  const api = process.env.API_PROXY_TARGET || "http://127.0.0.1:8788";
  const org = process.env.VITE_CMS_ORG || "prodigital";
  let vite;
  const routeStatus = (path) => fetch(`${api}/api/v1/public/route-check?path=${encodeURIComponent(path)}`).then((r) => r.status).catch(() => 0);
  const handler = async (req, res, next) => {
    const path = (req.url || "/").split("?")[0];
    if (path === "/healthz") {
      res.setHeader("Content-Type", "text/plain");
      res.end("ok\n");
      return;
    }
    if (path === "/admin" || path.startsWith("/admin/")) {
      res.setHeader("X-Robots-Tag", "noindex, nofollow, noarchive");
      req.url = `/admin.html${(req.url || "").slice(path.length)}`;
      return next();
    }
    if (req.method !== "GET" || !/^\/[^.@]*$/.test(path) || path.startsWith("/api/") || !vite) return next();
    const status = await routeStatus(path);
    if (status === 403) {
      const writeHead = res.writeHead.bind(res);
      res.writeHead = (code, ...rest) => writeHead(code === 200 ? 404 : code, ...rest);
      return next();
    }
    if (status !== 204) return next();
    try {
      const catalog = await loadCatalog({ base: api, org, staticCatalog: { products, formations, services } });
      const { renderPage } = await vite.ssrLoadModule("/src/entry-server.jsx");
      const { head, html } = renderPage(path, catalog);
      const template = await vite.transformIndexHtml(req.url, await readFile(resolve(import.meta.dirname, "index.html"), "utf8"));
      const page = template.replace(/<title>[\s\S]*?<\/title>/, "").replace(/<meta\s+name="description"[\s\S]*?\/>/, "")
        .replace("</head>", `${head}\n</head>`).replace('<div id="root"></div>', `<div id="root">${html}</div>`);
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-cache" });
      res.end(page);
    } catch (error) {
      vite.ssrFixStacktrace?.(error);
      next();
    }
  };
  return {
    name: "prodigital-same-routes",
    configureServer(server) { vite = server; server.middlewares.use(handler); },
    configurePreviewServer(server) { server.middlewares.use(handler); },
  };
}

export default defineConfig(({ isSsrBuild }) => ({
  plugins: [react(), sameRoutesAsNginx()],
  // Bundle de rendu serveur (npm run build:ssr) : autonome, toutes dépendances incluses, exécuté par le backend.
  ssr: isSsrBuild ? { noExternal: true } : undefined,
  publicDir: isSsrBuild ? false : "public",
  build: isSsrBuild ? { sourcemap: false, outDir: "ssr-dist", emptyOutDir: true, minify: false } : {
    sourcemap: false,
    rollupOptions: {
      // Deux pages : le site public (index.html, pré-rendu) et l'administration (admin.html, jamais indexée).
      input: { main: resolve(import.meta.dirname, "index.html"), admin: resolve(import.meta.dirname, "admin.html") },
    },
  },
  server: {
    // Le contenu et le formulaire partagés avec l'API vivent hors de frontend/ (../shared).
    fs: { allow: [".", "../shared"] },
    // Dossiers montés depuis Windows dans Docker : scrutation (VITE_POLL=1) pour le rechargement à chaud.
    watch: process.env.VITE_POLL ? { usePolling: true, interval: 300 } : undefined,
    // En développement, /api est relayé vers le backend (même relais que nginx en production).
    proxy: { "/api": process.env.API_PROXY_TARGET || "http://127.0.0.1:8788" },
  },
}));
