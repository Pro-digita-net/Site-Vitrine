import assert from "node:assert/strict";
import {
  formQuestionsFor,
  loadCatalog,
  mapEntry,
  mapFormEntry,
  parseContent,
} from "./cmsCatalog.js";

assert.deepEqual(parseContent({ name: "B" }), { name: "B" });
assert.equal(mapEntry({ slug: "x", content: { name: "X" } }).id, "x");

const form = mapFormEntry({
  slug: "creation-web",
  content: {
    title: "Projet CMS",
    fields: [
      { id: "goal", label: "Objectif", type: "text", required: true },
      { id: "kind", label: "Type", type: "select", options: ["A", "B"] },
    ],
  },
});
assert.equal(formQuestionsFor("Création web", [form], {
  services: [{ id: "creation-web", name: "Création web" }],
  formations: [],
  products: [],
}).title, "Projet CMS");

const staticCatalog = {
  products: [{ id: "static-p", name: "Static P" }],
  formations: [{ id: "static-f", name: "Static F" }],
  services: [{ id: "static-s", name: "Static S" }],
};

const originalFetch = globalThis.fetch;
globalThis.fetch = async (url) => {
  const path = String(url);
  if (path.endsWith("/saas")) return { ok: true, json: async () => ({ data: [] }) };
  if (path.endsWith("/formations")) {
    return { ok: true, json: async () => ({ data: [{ slug: "cms-f", content: { name: "Formation CMS", category: "Web" } }] }) };
  }
  if (path.endsWith("/forms")) return { ok: true, json: async () => ({ data: [] }) };
  if (path.endsWith("/services")) return { ok: true, json: async () => ({ data: [] }) };
  if (path.endsWith("/pages")) return { ok: true, json: async () => ({ data: [{ slug: "accueil", content: { schema: "vitrine-page/1", sections: [] } }] }) };
  if (path.endsWith("/realisations") || path.endsWith("/faq")) return { ok: true, json: async () => ({ data: [] }) };
  throw new Error(`unexpected ${path}`);
};

const loaded = await loadCatalog({ base: "https://core.test", org: "prodigital", staticCatalog });
assert.equal(loaded.source, "cms");
assert.deepEqual(loaded.products, []);
assert.equal(loaded.formations[0].name, "Formation CMS");
// Aucune expertise publiée : expertises intégrées (le site n'est jamais sans expertise).
assert.equal(loaded.services[0].name, "Static S");
assert.equal(loaded.pages.accueil.schema, "vitrine-page/1");
assert.equal(loaded.forms, null);
assert.equal(loaded.projects, undefined);

const offline = await loadCatalog({ base: "", org: "", staticCatalog });
assert.equal(offline.source, "static");
assert.equal(offline.forms, null);
assert.deepEqual(offline.pages, {});

// Même origine (base vide) : adresses relatives /api/v1/…, relayées par nginx ou Vite.
const seen = [];
globalThis.fetch = async (url) => { seen.push(String(url)); return { ok: true, json: async () => ({ data: String(url).endsWith("/services") ? [{ slug: "cms-s", content: { name: "Expertise CMS" } }] : [] }) }; };
const same = await loadCatalog({ base: "", org: "prodigital", staticCatalog });
assert.ok(seen.every((u) => u.startsWith("/api/v1/public/cms/prodigital/")), seen.join(","));
assert.equal(same.services[0].name, "Expertise CMS");
assert.equal(mapEntry({ slug: "m", content: { title: "Titre Studio", summary: "Résumé", mediaId: "123e4567-e89b-12d3-a456-426614174000" } }, { base: "", org: "prodigital" }).image, "/api/v1/public/cms/prodigital/media/123e4567-e89b-12d3-a456-426614174000");

globalThis.fetch = originalFetch;
assert.deepEqual(loaded.realisations, []);
import("./cmsCatalog.js").then(({ mapFaqEntry, faqFor }) => {
  const q = mapFaqEntry({ slug: "delai", content: { question: "Quel délai ?", answer: "Deux semaines.", targets: ["page:accueil"] } });
  assert.equal(faqFor([q], "page:accueil").length, 1);
  assert.equal(faqFor([q], "page:contact").length, 0);
  assert.equal(mapFaqEntry({ slug: "x", content: { question: "Sans réponse" } }), null);
  console.log("cmsCatalog : SaaS/formations/forms/expertises/pages/réalisations/FAQ dynamiques, même origine.");
});
