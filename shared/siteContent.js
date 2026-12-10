/**
 * Contenus éditables du site vitrine (administration /admin) — une seule définition pour le site et l'administration.
 *
 * Stockage : collection CMS `pages` du backend Vitrine, une entrée par page (slug ci-dessous) + l'entrée `site`
 * (paramètres généraux). Format repris du Site Manager de Studio, pour rester lisible des deux côtés :
 *   { schema, title, seoTitle, seoDescription,
 *     sections: [{ id, type, label, visible, fields: [{ key, kind, label, value }] }] }
 *
 * Règles :
 *   - valeur vide ("" ou absente) = texte d'origine ci-dessous : le site reste identique tant que rien n'est publié ;
 *   - liste absente (null) = liste d'origine ; liste vide [] = rien à afficher ;
 *   - section `visible: false` = section masquée sur le site ;
 *   - un brouillon sans `schema` (gabarits vides créés par Studio) est ignoré : textes d'origine.
 *
 * Mise en forme des textes « riches » (titres, paragraphes) :
 *   *mot* italique d'accent · **mot** gras · {mot} mot animé (titre d'accueil) · retour à la ligne = saut de ligne ·
 *   [br-mobile] / [br-desktop] saut sur mobile / ordinateur seulement · [libellé](/chemin ou https://…) lien ·
 *   %email% adresse de contact des paramètres · ligne vide = nouveau paragraphe (paragraphes multiples).
 */
import { contactEmail, expertiseSituations } from "./data.js";

export const PAGE_SCHEMA = "vitrine-page/1";
export const SITE_SCHEMA = "vitrine-site/1";
export const SITE_SLUG = "site";

const f = (key, kind, label, value, extra = {}) => ({ key, kind, label, default: value, ...extra });
const sec = (id, label, fields, extra = {}) => ({ id, label, fields, ...extra });
const steps = (value) => f("steps", "list", "Étapes", value, { itemFields: [f("title", "text", "Titre", ""), f("description", "textarea", "Description", "")] });

const METHOD_TITLE = "Un projet clair,\n*étape par étape.*";
const METHOD_STEPS = [
  { title: "Écouter", description: "Clarifier votre besoin, vos contraintes et vos priorités." },
  { title: "Concevoir", description: "Définir la structure du projet et les choix à valider ensemble." },
  { title: "Réaliser", description: "Construire la solution, la tester et préparer son lancement." },
  { title: "Accompagner", description: "Faciliter la prise en main et définir les évolutions utiles." },
];
const band = (d) => sec("contact", "Bandeau de contact", [
  f("eyebrowNumber", "text", "Surtitre (gauche)", d.eyebrowNumber),
  f("eyebrow", "text", "Surtitre", d.eyebrow),
  f("title", "rich", "Titre", d.title),
  f("text", "rich", "Texte", d.text),
  f("buttonLabel", "text", "Bouton : libellé", d.buttonLabel),
  f("buttonLink", "link", "Bouton : lien", d.buttonLink),
]);
export const DEFAULT_BAND = {
  eyebrowNumber: "ET APRÈS ?",
  eyebrow: "UNE CONVERSATION, POUR COMMENCER",
  title: "La suite s’écrit\n*ensemble.*",
  text: "Un site à créer, un outil à choisir, un problème à résoudre ?\nDécrivez votre situation pour que nous puissions étudier la demande.",
  buttonLabel: "Parlons de votre projet",
  buttonLink: "/contact",
};

/** Pages du site, dans l'ordre de l'administration. `path` sert à l'aperçu et au référencement. */
export const SITE_PAGES = [
  {
    slug: "accueil", path: "/", label: "Accueil",
    sections: [
      sec("hero", "Bannière principale", [
        f("eyebrow", "text", "Surtitre", "STUDIO DIGITAL & IT"),
        f("title", "rich", "Titre", "Le digital\n{prend} *forme.*"),
        f("italic", "text", "Accroche", "Création web et accompagnement informatique."),
        f("text", "rich", "Description", "Indépendants, TPE, PME et groupes : nous créons vos sites web, vous conseillons sur vos outils et accompagnons vos équipes dans leur quotidien informatique."),
        f("ctaLabel", "text", "Bouton principal : libellé", "Parlons de votre projet"),
        f("ctaLink", "link", "Bouton principal : lien", "/contact"),
        f("linkLabel", "text", "Lien secondaire : libellé", "Découvrir nos expertises"),
        f("linkTo", "link", "Lien secondaire : lien", "/expertises"),
        f("mobileText", "rich", "Texte bas de bannière (mobile)", "Création de sites web.\nConseil et assistance informatique."),
        f("image", "image", "Visuel", ""),
        f("imageAlt", "text", "Visuel : texte alternatif", "Sculpture ProDigital en métal bleu sur un bureau, dans un atelier lumineux"),
        f("note", "rich", "Note sur le visuel", "Relier les idées.\n**Créer l’essentiel.**"),
        f("captionLeft", "text", "Légende gauche", "DU CONCEPT AU CONCRET"),
        f("captionRight", "text", "Légende droite", "ProDigital — Studio"),
      ]),
      sec("offers", "Bandeau des domaines", [f("label", "rich", "Libellé", "À VOS CÔTÉS,\n**À CHAQUE ÉTAPE.**")]),
      sec("vision", "Notre vision", [
        f("eyebrow", "text", "Surtitre", "NOTRE VISION"),
        f("title", "rich", "Titre", "Partir de vos usages.[br-mobile] Choisir *l’essentiel.*"),
        f("text", "rich", "Texte", "Avant de choisir une solution, nous cherchons à comprendre ce qui fonctionne déjà et ce qui vous freine.\nCes observations guident les fonctionnalités, les contenus et les priorités du projet."),
      ]),
      sec("expertises", "Nos expertises", [
        f("eyebrow", "text", "Surtitre", "NOS EXPERTISES"),
        f("title", "rich", "Titre", "Trois expertises.\n*Une même exigence.*"),
        f("text", "rich", "Texte", "Créer votre site, choisir vos outils\nou obtenir une assistance informatique."),
      ]),
      sec("solutions", "Nos futurs outils", [
        f("eyebrow", "text", "Surtitre", "NOS FUTURS OUTILS"),
        f("title", "rich", "Titre", "Des usages concrets.\n*Des logiciels à venir.*"),
        f("text", "rich", "Texte", "Suivi des clients, assistance informatique, procédures et facturation : découvrez les usages envisagés pour nos futurs logiciels et partagez les difficultés que vous aimeriez résoudre."),
        f("linkLabel", "text", "Lien : libellé", "Tous les logiciels à venir"),
        f("footerText", "text", "Texte de bas de section", "Quel outil serait utile à votre équipe ? Découvrez les projets envisagés."),
        f("buttonLabel", "text", "Bouton : libellé", "Explorer nos futurs logiciels"),
      ]),
      sec("method", "Notre méthode", [f("eyebrow", "text", "Surtitre", "NOTRE MÉTHODE"), f("title", "rich", "Titre", METHOD_TITLE), steps(METHOD_STEPS)]),
      sec("realisations", "Réalisations à la une (affichée s’il existe des réalisations mises en avant)", [
        f("eyebrow", "text", "Surtitre", "NOS RÉALISATIONS"),
        f("title", "rich", "Titre", "Des projets concrets,\n*des choix expliqués.*"),
        f("linkLabel", "text", "Lien : libellé", "Toutes les réalisations"),
      ]),
      sec("formations", "Nos formations", [
        f("eyebrow", "text", "Surtitre", "NOS FORMATIONS"),
        f("title", "rich", "Titre", "Apprendre vite.\n*Payer peu.*"),
        f("text", "rich", "Texte", "Web, bureautique, sécurité, IA et assistance IT : des formations courtes conçues avec l’assistance de l’IA, proposées à tarif accessible."),
        f("linkLabel", "text", "Lien : libellé", "Tout le catalogue"),
        f("footerText", "text", "Texte de bas de section", "Des contenus clairs, créés avec l’IA, pour monter en compétence sans budget élevé."),
        f("buttonLabel", "text", "Bouton : libellé", "Explorer les formations"),
      ]),
    ],
  },
  {
    slug: "studio", path: "/studio", label: "Le studio",
    sections: [
      sec("hero", "Bannière", [
        f("eyebrow", "text", "Surtitre", "STUDIO DIGITAL & IT"),
        f("title", "rich", "Titre", "Le web et l’informatique,\n*au service\nde vos usages.*"),
        f("text", "rich", "Texte", "ProDigital réunit une équipe d’agents et de développeurs spécialisés dans les interfaces web et les fonctionnalités côté serveur. Nous nous appuyons sur plus de 8 ans d’expérience en développement web et 5 ans en support informatique pour accompagner les indépendants, les TPE, les PME et les groupes."),
        f("ctaLabel", "text", "Bouton : libellé", "Faisons connaissance"),
        f("ctaLink", "link", "Bouton : lien", "/contact"),
        f("image", "image", "Visuel", ""),
        f("imageAlt", "text", "Visuel : texte alternatif", "Photo d’illustration : collaboration autour de plusieurs ordinateurs portables"),
      ]),
      sec("method", "Notre méthode", [f("eyebrow", "text", "Surtitre", "NOTRE MÉTHODE"), f("title", "rich", "Titre", METHOD_TITLE), steps(METHOD_STEPS)]),
      sec("values", "Notre expérience", [
        f("eyebrow", "text", "Surtitre", "AU CONTACT DES UTILISATEURS"),
        f("title", "rich", "Titre", "L’expérience du terrain.\n*Le savoir à partager.*"),
        f("text", "rich", "Texte", "Notre expérience au sein de différentes directions des systèmes d’information (DSI) nous a appris à comprendre les contraintes des équipes et les difficultés des utilisateurs. Formés, diplômés et certifiés, nous associons ces compétences à une approche pratique. Nos formations sur mesure permettent d’acquérir des bases solides et d’approfondir les sujets de notre catalogue, selon votre niveau et vos objectifs."),
      ]),
    ],
  },
  {
    slug: "expertises", path: "/expertises", label: "Expertises",
    sections: [
      sec("intro", "Introduction", [
        f("eyebrow", "text", "Surtitre", "WEB & IT"),
        f("title", "rich", "Titre", "De l’idée\n*au quotidien.*"),
        f("text", "rich", "Texte (ligne vide = nouveau paragraphe)", "De la création de votre site internet à l’accompagnement de votre environnement informatique, ProDigital vous aide à construire, optimiser et maintenir des solutions adaptées à vos besoins.\n\nTrois domaines d’expertise, un même objectif : simplifier votre quotidien et accompagner le développement de votre activité."),
      ]),
      sec("domains", "Les domaines", [
        f("eyebrow", "text", "Surtitre", "TROIS DOMAINES"),
        f("title", "rich", "Titre", "Des expertises concrètes.\n*Des prestations claires.*"),
        f("text", "rich", "Texte", "Choisissez le domaine qui correspond à votre besoin,[br-desktop] puis découvrez le détail des prestations."),
      ]),
      sec("cards", "Cartes des expertises", [
        f("cardLabel", "text", "Lien de chaque carte", "Explorer cette expertise"),
      ]),
      sec("panels", "Détail des expertises", [
        f("eyebrow", "text", "Surtitre de chaque expertise", "NOTRE EXPERTISE"),
        f("ctaLabel", "text", "Bouton : libellé", "Voir le détail"),
        f("formationsLabel", "text", "Lien vers les formations (Conseil IT)", "Catalogue de formations"),
      ]),
      sec("situations", "Votre situation", [
        f("eyebrow", "text", "Surtitre", "VOTRE SITUATION"),
        f("title", "rich", "Titre", "Des solutions adaptées\n*à votre réalité.*"),
        f("items", "list", "Situations", expertiseSituations.map(({ title, description }) => ({ title, description })), {
          itemFields: [f("title", "text", "Titre", ""), f("description", "textarea", "Description", "")],
        }),
      ]),
      sec("method", "Méthode", [
        f("eyebrow", "text", "Surtitre", "NOTRE MÉTHODE"),
        f("title", "rich", "Titre", METHOD_TITLE),
        steps([
          { title: "Comprendre", description: "Identifier les objectifs, les contraintes et les besoins." },
          { title: "Proposer", description: "Définir une solution adaptée avec un périmètre clair." },
          { title: "Réaliser", description: "Mettre en œuvre, vérifier et livrer la prestation." },
          { title: "Accompagner", description: "Assurer le suivi convenu et les évolutions nécessaires." },
        ]),
      ]),
      band({
        eyebrowNumber: "ET MAINTENANT ?",
        eyebrow: "PRENONS CONTACT",
        title: "Parlons de votre\n*prochain projet.*",
        text: "Un site à créer, une question informatique ou un besoin d’accompagnement ? Présentez-nous votre situation et échangeons sur les solutions envisageables.",
        buttonLabel: "Parlons de votre projet",
        buttonLink: "/contact",
      }),
    ],
  },
  {
    slug: "expertise-detail", path: "/expertises/creation-web", label: "Fiche d’une expertise (modèle)",
    sections: [
      sec("hero", "En-tête", [
        f("eyebrow", "text", "Surtitre", "NOTRE EXPERTISE"),
        f("ctaLabel", "text", "Bouton : libellé", "Parlons de votre besoin"),
      ]),
      sec("included", "Ce que comprend l’accompagnement", [
        f("eyebrowNumber", "text", "Surtitre (gauche)", "L’ACCOMPAGNEMENT"),
        f("eyebrow", "text", "Surtitre", "DU CADRAGE À L’ACTION"),
        f("title", "rich", "Titre", "Ce que comprend\n*l’accompagnement.*"),
      ]),
      sec("questions", "Passer à l’action", [
        f("eyebrow", "text", "Surtitre", "PASSER À L’ACTION"),
        f("title", "rich", "Titre", "Ça vous\n*parle ?*"),
        f("ctaLabel", "text", "Bouton : libellé", "Discutons-en"),
        f("formationsLabel", "text", "Lien vers les formations (Conseil IT)", "Voir le catalogue de formations"),
        f("backLabel", "text", "Lien retour", "Toutes nos expertises"),
      ]),
    ],
  },
  {
    slug: "solution-detail", path: "/solutions/genesis-crm", label: "Fiche d’un logiciel (modèle)",
    sections: [
      sec("hero", "En-tête", [
        f("ctaLabel", "text", "Bouton : libellé", "Partager mon besoin"),
        f("appLinkLabel", "text", "Lien vers l’application (si renseigné) : libellé", "Accéder à l’application"),
        f("previewLabel", "text", "Légende de l’illustration", "Interface illustrative · données de démonstration"),
      ]),
      sec("features", "Fonctionnalités", [
        f("eyebrow", "text", "Surtitre", "FONCTIONNALITÉS ENVISAGÉES"),
        f("title", "rich", "Titre", "Pour quels usages,\n*pour quelles équipes ?*"),
      ]),
      sec("disclaimer", "Avertissement (logiciels non disponibles)", [
        f("text", "rich", "Texte", "Ce logiciel n’est pas encore disponible. Les interfaces et les données sont illustratives ; les fonctionnalités envisagées peuvent évoluer. Vous pouvez nous contacter pour expliquer vos usages et contribuer à la réflexion."),
      ]),
      sec("related", "À découvrir aussi", [
        f("title", "rich", "Titre", "À découvrir *aussi.*"),
        f("linkLabel", "text", "Lien : libellé", "Tous les logiciels à venir"),
      ]),
    ],
  },
  {
    slug: "formation-detail", path: "/formations/bases-du-web", label: "Fiche d’une formation (modèle)",
    sections: [
      sec("hero", "En-tête", [
        f("ctaLabel", "text", "Bouton : libellé", "Demander cette formation"),
        f("previewLabel", "text", "Légende de l’illustration", "Parcours illustratif · contenu assisté par IA"),
      ]),
      sec("program", "Au programme", [
        f("eyebrow", "text", "Surtitre", "AU PROGRAMME"),
        f("title", "rich", "Titre", "Ce que vous\n*allez apprendre.*"),
      ]),
      sec("details", "Objectifs, prérequis et programme détaillé (affichés s’ils sont renseignés)", [
        f("objectivesTitle", "text", "Titre : objectifs pédagogiques", "Objectifs pédagogiques"),
        f("prerequisitesTitle", "text", "Titre : prérequis", "Prérequis"),
        f("modulesTitle", "text", "Titre : programme détaillé", "Programme détaillé"),
      ]),
      sec("disclaimer", "Avertissement", [
        f("text", "rich", "Texte", "Cette formation est conçue avec l’assistance de l’IA pour rester claire et accessible. Le contenu peut évoluer. Contactez-nous pour confirmer le tarif, le format et l’accès."),
      ]),
      sec("related", "À découvrir aussi", [
        f("title", "rich", "Titre", "À découvrir *aussi.*"),
        f("linkLabel", "text", "Lien : libellé", "Toutes les formations"),
      ]),
    ],
  },
  {
    slug: "page-introuvable", path: "/page-introuvable", label: "Page introuvable (404)",
    sections: [
      sec("content", "Contenu", [
        f("eyebrow", "text", "Surtitre", "PAGE INTROUVABLE"),
        f("title", "rich", "Titre", "Reprenons\n*le bon chemin.*"),
        f("text", "rich", "Texte", "Cette page n’existe pas ou a changé d’adresse."),
        f("buttonLabel", "text", "Bouton : libellé", "Revenir à l’accueil"),
        f("buttonLink", "link", "Bouton : lien", "/"),
      ]),
    ],
  },
  {
    slug: "realisations", path: "/realisations", label: "Réalisations",
    sections: [
      sec("heading", "En-tête", [
        f("eyebrowNumber", "text", "Surtitre (gauche)", "NOS RÉALISATIONS"),
        f("eyebrow", "text", "Surtitre", "PROJETS & ÉTUDES DE CAS"),
        f("title", "rich", "Titre", "Donner forme\n*aux idées.*"),
        f("text", "rich", "Texte", "Quelques projets, leurs enjeux et les choix qui les ont guidés."),
        f("cardLabel", "text", "Lien de chaque réalisation", "Découvrir le projet"),
      ]),
      sec("detail", "Fiche d’une réalisation", [
        f("choicesTitle", "rich", "Titre des choix clés", "Chaque choix\n*a son rôle.*"),
        f("technologiesLabel", "text", "Libellé des technologies", "Technologies"),
        f("servicesLabel", "text", "Libellé des prestations associées", "Prestations associées"),
        f("linkLabel", "text", "Lien vers le projet en ligne", "Voir le projet en ligne"),
      ]),
    ],
  },
  {
    slug: "formations", path: "/formations", label: "Formations (catalogue)",
    sections: [
      sec("heading", "En-tête du catalogue", [
        f("eyebrow", "text", "Surtitre", "FORMATIONS"),
        f("title", "rich", "Titre", "Monter en compétence,\n*sans se ruiner.*"),
        f("text", "rich", "Texte", "Web, bureautique, sécurité, IA et assistance IT.[br-desktop] Des formations courtes, conçues avec l’assistance de l’IA, proposées à petit prix."),
        f("badge", "text", "Pastille", "À partir de 19 €"),
        f("notice", "text", "Mention", "Contenus créés avec l’assistance de l’IA pour rester clairs, à jour et accessibles. Format en ligne, à votre rythme."),
      ]),
      sec("search", "Recherche et filtres", [
        f("placeholder", "text", "Champ de recherche : texte indicatif", "Rechercher une formation, un thème…"),
        f("allLabel", "text", "Filtre « tout »", "Tous les thèmes"),
        f("countOne", "text", "Compteur (1 résultat, {n} = nombre)", "{n} formation"),
        f("countMany", "text", "Compteur (plusieurs résultats)", "{n} formations"),
        f("emptyTitle", "text", "Aucun résultat : titre", "Aucune formation ne correspond à votre recherche."),
        f("emptyText", "text", "Aucun résultat : texte", "Essayez un autre mot-clé ou élargissez les filtres."),
        f("resetLabel", "text", "Bouton de réinitialisation", "Réinitialiser la recherche"),
        f("cardLabel", "text", "Lien de chaque carte", "Découvrir la formation"),
      ]),
      sec("help", "Encadré « formation sur mesure »", [
        f("title", "text", "Titre", "Besoin d’une formation sur mesure ?"),
        f("text", "rich", "Texte", "Nous pouvons adapter un parcours à votre niveau, votre outil ou votre équipe."),
        f("buttonLabel", "text", "Bouton : libellé", "Échangeons"),
      ]),
    ],
  },
  {
    slug: "solutions", path: "/solutions", label: "Nos logiciels (catalogue)",
    sections: [
      sec("heading", "En-tête du catalogue", [
        f("eyebrow", "text", "Surtitre", "LOGICIELS À VENIR"),
        f("title", "rich", "Titre", "Nos futurs logiciels,\n*vos usages en tête.*"),
        f("text", "rich", "Texte", "Relation client, assistance informatique, partage des connaissances et facturation.[br-desktop] Ces logiciels sont en préparation et ne sont pas encore disponibles."),
        f("badge", "text", "Pastille", "Logiciels à venir"),
        f("notice", "text", "Mention", "Les aperçus illustrent des fonctionnalités envisagées. Aucune date de lancement n’est annoncée pour le moment."),
      ]),
      sec("search", "Recherche et filtres", [
        f("placeholder", "text", "Champ de recherche : texte indicatif", "Rechercher un logiciel, un usage…"),
        f("allLabel", "text", "Filtre « tout »", "Tous les usages"),
        f("countOne", "text", "Compteur (1 résultat, {n} = nombre)", "{n} logiciel à venir"),
        f("countMany", "text", "Compteur (plusieurs résultats)", "{n} logiciels à venir"),
        f("emptyTitle", "text", "Aucun résultat : titre", "Aucun logiciel ne correspond à votre recherche."),
        f("emptyText", "text", "Aucun résultat : texte", "Essayez un autre mot-clé ou élargissez les filtres."),
        f("resetLabel", "text", "Bouton de réinitialisation", "Réinitialiser la recherche"),
        f("cardLabel", "text", "Lien de chaque carte", "Découvrir le logiciel à venir"),
      ]),
      sec("help", "Encadré « besoin hors cadre »", [
        f("title", "text", "Titre", "Votre besoin sort du cadre ?"),
        f("text", "rich", "Texte", "Parlons de vos outils, de vos usages et de ce que vous souhaitez simplifier."),
        f("buttonLabel", "text", "Bouton : libellé", "Échangeons"),
      ]),
    ],
  },
  {
    slug: "contact", path: "/contact", label: "Contact",
    sections: [
      sec("hero", "Présentation", [
        f("eyebrow", "text", "Surtitre", "FAISONS CONNAISSANCE"),
        f("title", "rich", "Titre", "Présentez-nous\n*votre projet.*"),
        f("text", "rich", "Texte", "Décrivez ce que vous souhaitez créer ou améliorer, les outils déjà utilisés et votre échéance si vous en avez une. Ces éléments nous aideront à comprendre votre demande avant le premier échange."),
      ]),
      sec("next", "Et ensuite ?", [
        f("title", "text", "Titre", "Et ensuite ?"),
        f("items", "list", "Étapes", [
          { text: "Nous lisons votre message pour comprendre la demande." },
          { text: "Nous précisons ensemble les objectifs et les contraintes." },
          { text: "Nous déterminons si nous pouvons intervenir et dans quel périmètre." },
        ], { itemFields: [f("text", "text", "Texte", "")] }),
      ]),
    ],
  },
  {
    slug: "confidentialite", path: "/confidentialite", label: "Confidentialité",
    sections: [
      sec("content", "Contenu", [
        f("title", "rich", "Titre", "Confidentialité\n*et données personnelles.*"),
        f("blocks", "list", "Paragraphes", [
          { title: "Formulaire de contact", text: "Lorsque vous envoyez le formulaire, les informations saisies (identité, e-mail, entreprise, sujet, précisions et message) sont transmises à ProDigital, enregistrées sur nos serveurs et dans notre outil de suivi des demandes, puis signalées à notre équipe par e-mail. Elles servent uniquement à traiter votre demande et à vous répondre. Rien n’est transmis tant que vous n’avez pas cliqué sur « Envoyer ma demande »." },
          { title: "Mesure d’audience", text: "Cette version du site n’intègre pas d’outil publicitaire ni de mesure d’audience ajouté par ProDigital. L’hébergement et les services de messagerie peuvent traiter les données techniques nécessaires à leur fonctionnement." },
          { title: "Nous contacter", text: "Pour toute question relative à vos échanges ou à vos données, écrivez à [%email%](mailto:%email%)." },
        ], { itemFields: [f("title", "text", "Intertitre", ""), f("text", "rich", "Texte", "")] }),
      ]),
    ],
  },
];

/** Paramètres généraux : coordonnées, réseaux, navigation, pied de page, bandeau de contact commun. */
export const SITE_SETTINGS = {
  slug: SITE_SLUG, path: "/", label: "Paramètres du site",
  sections: [
    sec("company", "Coordonnées de l’entreprise", [
      f("name", "text", "Nom", "ProDigital"),
      f("email", "text", "E-mail de contact", contactEmail),
      f("phone", "text", "Téléphone (affiché dans le pied de page s’il est renseigné)", ""),
      f("address", "textarea", "Adresse (affichée dans le pied de page si elle est renseignée)", ""),
    ]),
    sec("social", "Réseaux sociaux", [
      f("links", "list", "Liens (affichés dans le pied de page)", [], { itemFields: [f("label", "text", "Réseau", ""), f("url", "link", "Adresse https://", "")] }),
    ]),
    sec("header", "Navigation principale", [
      f("items", "list", "Liens du menu", [
        { label: "Le studio", to: "/studio", tag: "" },
        { label: "Expertises", to: "/expertises", tag: "" },
        { label: "Formations", to: "/formations", tag: "Petit prix" },
        { label: "Nos logiciels", to: "/solutions", tag: "À venir" },
      ], { itemFields: [f("label", "text", "Libellé", ""), f("to", "link", "Lien", ""), f("tag", "text", "Pastille (facultatif)", "")] }),
      f("ctaLabel", "text", "Bouton : libellé", "Parlons de votre projet"),
      f("ctaLink", "link", "Bouton : lien", "/contact"),
      f("mobileContactLabel", "text", "Lien contact (menu mobile)", "Contact"),
    ]),
    sec("footer", "Pied de page", [
      f("tagline", "rich", "Accroche", "Création web.\nConseil et assistance informatique."),
      f("links", "list", "Liens", [
        { label: "Nos expertises", to: "/expertises" },
        { label: "Formations", to: "/formations" },
        { label: "Nos logiciels", to: "/solutions" },
        { label: "Contact", to: "/contact" },
      ], { itemFields: [f("label", "text", "Libellé", ""), f("to", "link", "Lien", "")] }),
      f("bottomText", "text", "Mention centrale", "Web · Conseil · Formations · Futurs logiciels"),
      f("privacyLabel", "text", "Lien confidentialité", "Confidentialité"),
    ]),
    { ...band(DEFAULT_BAND), label: "Bandeau de contact (commun aux pages)" },
    sec("labels", "Fil d’Ariane", [
      f("home", "text", "Accueil", "Accueil"),
      f("studio", "text", "Le studio", "Le studio"),
      f("expertises", "text", "Page Expertises", "Nos expertises"),
      f("expertisesParent", "text", "Expertises (depuis une fiche)", "Expertises"),
      f("formations", "text", "Formations", "Formations"),
      f("solutions", "text", "Logiciels", "Nos logiciels"),
      f("realisations", "text", "Réalisations", "Réalisations"),
      f("contact", "text", "Contact", "Contact"),
      f("privacy", "text", "Confidentialité", "Confidentialité"),
    ]),
    sec("form", "Formulaire de contact", [
      f("title", "text", "Titre du formulaire", "Parlons de votre projet."),
      f("intro", "text", "Introduction", "Choisissez un sujet : les questions s’adaptent à votre demande. Les champs marqués * sont obligatoires."),
      f("successTitle", "text", "Confirmation : titre", "Votre demande est bien enregistrée."),
      f("successMessage", "text", "Confirmation : message ({prenom} et {email} sont remplacés)", "Merci {prenom}. Nous l’avons reçue et nous vous répondrons à l’adresse {email}."),
      f("notifyTo", "text", "Notification interne : destinataires (séparés par des virgules ; vide = adresse configurée sur le serveur)", ""),
      f("acknowledgement", "choice", "Accusé de réception envoyé au client", "oui", { options: [["oui", "Oui"], ["non", "Non"]] }),
      f("stepContact", "text", "Étape 1 : titre", "Vos coordonnées"),
      f("stepSubject", "text", "Étape 2 : titre", "Votre sujet"),
      f("stepMessage", "text", "Étape « message » : titre", "Votre message"),
      f("messageHelp", "text", "Conseil sous le message", "Ne communiquez pas de mot de passe, de code d’accès ni de données confidentielles."),
      f("privacyNote", "rich", "Mention de confidentialité", "En envoyant ce formulaire, vous acceptez que ProDigital enregistre ces informations pour traiter votre demande et vous répondre. [En savoir plus](/confidentialite)."),
      f("submitLabel", "text", "Bouton d’envoi", "Envoyer ma demande"),
      f("anotherLabel", "text", "Après envoi : nouvelle demande", "Envoyer une autre demande"),
      f("referenceLabel", "text", "Après envoi : libellé de la référence", "Référence de votre demande"),
      f("errorTitle", "text", "Demande refusée : titre", "Votre demande n’a pas été envoyée."),
      f("unavailableTitle", "text", "Service indisponible : titre", "Votre demande n’a pas pu être enregistrée."),
      f("unavailableText", "rich", "Service indisponible : texte (%email% = e-mail de contact)", "Rien n’a été envoyé. Vos réponses sont conservées sur cette page : vous pouvez réessayer, ou nous écrire directement à %email%."),
      f("retryLabel", "text", "Service indisponible : bouton", "Réessayer l’envoi"),
    ]),
    sec("faq", "Questions fréquentes (FAQ)", [
      f("eyebrow", "text", "Surtitre des blocs FAQ", "QUESTIONS FRÉQUENTES"),
      f("title", "rich", "Titre des blocs FAQ", "Vos questions,\n*nos réponses.*"),
    ]),
  ],
};

export const ALL_DEFINITIONS = [...SITE_PAGES, SITE_SETTINGS];
export const definitionFor = (slug) => ALL_DEFINITIONS.find((d) => d.slug === slug) ?? null;

const isText = (v) => typeof v === "string" && v.trim() !== "";

/** Valeurs effectives d'une page : brouillon/publié fusionné avec les textes d'origine. */
export function readContent(def, stored) {
  const valid = stored && typeof stored === "object" && (stored.schema === PAGE_SCHEMA || stored.schema === SITE_SCHEMA);
  const out = { title: def.label, seoTitle: "", seoDescription: "", sections: {} };
  if (valid) {
    if (isText(stored.seoTitle)) out.seoTitle = stored.seoTitle.trim();
    if (isText(stored.seoDescription)) out.seoDescription = stored.seoDescription.trim();
  }
  for (const section of def.sections) {
    const saved = valid && Array.isArray(stored.sections) ? stored.sections.find((s) => s && s.id === section.id) : null;
    const values = { visible: saved ? saved.visible !== false : true };
    for (const field of section.fields) {
      const raw = Array.isArray(saved?.fields) ? saved.fields.find((x) => x && x.key === field.key)?.value : undefined;
      if (field.kind === "list") values[field.key] = Array.isArray(raw) ? raw.filter((item) => item && typeof item === "object") : field.default;
      else values[field.key] = isText(raw) ? raw : field.default;
    }
    out.sections[section.id] = values;
  }
  return out;
}

const sameList = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Brouillon à enregistrer depuis l'état de l'éditeur. Une valeur identique au texte d'origine est stockée vide :
 * elle suivra les évolutions du code. Format compatible avec le Site Manager de Studio.
 */
export function buildDraft(def, state) {
  return {
    schema: def.slug === SITE_SLUG ? SITE_SCHEMA : PAGE_SCHEMA,
    title: def.label,
    seoTitle: String(state.seoTitle ?? "").trim(),
    seoDescription: String(state.seoDescription ?? "").trim(),
    sections: def.sections.map((section) => {
      const values = state.sections?.[section.id] ?? {};
      return {
        id: section.id,
        type: section.id,
        label: section.label,
        visible: values.visible !== false,
        fields: section.fields.map((field) => {
          const v = values[field.key];
          let value;
          if (field.kind === "list") value = Array.isArray(v) && !sameList(v, field.default) ? v.map((item) => cleanItem(field, item)) : null;
          else value = typeof v === "string" && v.trim() !== field.default.trim() ? v.trim() : "";
          return { key: field.key, kind: field.kind, label: field.label, value };
        }),
      };
    }),
  };
}

function cleanItem(field, item) {
  const out = {};
  for (const sub of field.itemFields ?? []) out[sub.key] = String(item?.[sub.key] ?? "").trim();
  return out;
}

/** Lien autorisé dans un contenu : chemin interne, https, http, mailto, tel. Le reste est refusé. */
export function safeHref(value) {
  const v = String(value ?? "").trim();
  if (/^\/(?!\/)/.test(v)) return v;
  if (/^(https?:\/\/|mailto:|tel:)/i.test(v)) return v;
  return "";
}

/** Contrôles avant enregistrement ; renvoie la liste des problèmes (vide = valide). */
export function validateContent(def, state) {
  const problems = [];
  for (const section of def.sections) {
    const values = state.sections?.[section.id] ?? {};
    for (const field of section.fields) {
      const v = values[field.key];
      if (field.kind === "link" && isText(v) && !safeHref(v)) problems.push(`${section.label} › ${field.label} : lien invalide (« /chemin », https://, mailto: ou tel:).`);
      if (field.kind === "list" && Array.isArray(v)) {
        v.forEach((item, i) => {
          for (const sub of field.itemFields ?? []) {
            if (sub.kind === "link" && isText(item?.[sub.key]) && !safeHref(item[sub.key])) problems.push(`${section.label} › ${field.label} n° ${i + 1} : lien invalide.`);
          }
        });
      }
      if (typeof v === "string" && v.length > 4000) problems.push(`${section.label} › ${field.label} : 4 000 caractères maximum.`);
      if (field.kind === "choice" && isText(v) && !field.options.some(([o]) => o === v)) problems.push(`${section.label} › ${field.label} : valeur non proposée.`);
    }
  }
  if (String(state.seoTitle ?? "").length > 70) problems.push("Titre SEO : 70 caractères maximum.");
  if (String(state.seoDescription ?? "").length > 200) problems.push("Méta-description : 200 caractères maximum.");
  return problems;
}
