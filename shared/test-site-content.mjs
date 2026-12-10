import assert from "node:assert/strict";
import { buildDraft, definitionFor, readContent, safeHref, SITE_PAGES, validateContent } from "./siteContent.js";

const home = definitionFor("accueil");
const base = readContent(home, undefined);
assert.equal(base.sections.hero.title, "Le digital\n{prend} *forme.*");
assert.equal(base.sections.vision.visible, true);

// Gabarit vide de Studio (sans schéma) : ignoré, textes d'origine.
const studioDraft = { title: "Le studio", sections: [{ id: "hero", fields: [{ key: "title", value: "Le studio" }], visible: false }] };
assert.equal(readContent(definitionFor("studio"), studioDraft).sections.hero.title, definitionFor("studio").sections[0].fields[1].default);

// Aller-retour : seules les valeurs modifiées sont stockées ; une valeur égale au texte d'origine reste vide.
const state = structuredClone(base);
state.sections.hero.title = "Nouveau titre";
state.sections.vision.visible = false;
const draft = buildDraft(home, state);
assert.equal(draft.schema, "vitrine-page/1");
const hero = draft.sections.find((s) => s.id === "hero");
assert.equal(hero.fields.find((f) => f.key === "title").value, "Nouveau titre");
assert.equal(hero.fields.find((f) => f.key === "eyebrow").value, "");
assert.equal(draft.sections.find((s) => s.id === "method").fields.find((f) => f.key === "steps").value, null);
const back = readContent(home, draft);
assert.equal(back.sections.hero.title, "Nouveau titre");
assert.equal(back.sections.vision.visible, false);
assert.equal(back.sections.hero.eyebrow, "STUDIO DIGITAL & IT");

// Liste vide explicite = rien à afficher.
const settings = definitionFor("site");
const s2 = readContent(settings, undefined);
s2.sections.header.items = [];
assert.deepEqual(readContent(settings, buildDraft(settings, s2)).sections.header.items, []);

// Liens : seuls chemins internes, https, mailto et tel.
assert.equal(safeHref("/contact"), "/contact");
assert.equal(safeHref("https://x.fr"), "https://x.fr");
assert.equal(safeHref("javascript:alert(1)"), "");
assert.equal(safeHref("//evil.example"), "");
s2.sections.header.items = [{ label: "X", to: "javascript:alert(1)", tag: "" }];
assert.equal(validateContent(settings, s2).length, 1);

assert.ok(SITE_PAGES.every((p) => p.slug && p.path.startsWith("/")));
console.log("siteContent : textes d'origine, gabarits Studio ignorés, aller-retour, listes, liens sûrs.");
