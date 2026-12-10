# Site-Vitrine

Site vitrine de ProDigital (pro-digital.net), séparé en deux parties :

| Dossier | Contenu |
|---|---|
| [`frontend/`](frontend/) | Le site : application React 19 + Vite 7 servie en statique (pages HTML pré-rendues, navigation `BrowserRouter`), configuration Nginx et son `Dockerfile`. |
| [`backend/contact-api/`](backend/contact-api/README.md) | API du formulaire de contact : enregistrement en base, notification e-mail, transmission à Genesis CRM, et son `Dockerfile`. |
| [`backend/core-api/`](backend/core-api/README.md) | API ProDigital Core (référentiel multi-entreprises, IAM, workers) — déployée séparément, avec son propre `docker-compose.yml`. |
| `backend/exports/`, `backend/scripts/` | Exports SQL du socle Core et scripts qui les génèrent (à lancer depuis `backend/`). |
| [`shared/`](shared/) | Seul code commun : contenu du site (`data.js`) et définition du formulaire (`contactQuestions.js`), utilisés par le formulaire *et* par la validation de l'API. |

À la racine ne restent que l'orchestration (`docker-compose*.yml`, `.env.example`) et `scripts/test-docker.ps1`.

## Documents de mise en production

| Document | Contenu |
|---|---|
| [docs/MISE-EN-PRODUCTION.md](docs/MISE-EN-PRODUCTION.md) | Coolify (apps 7, 12, 20), variables, migration 004 (sauvegarde, vérification, restauration), ordre, contrôles, retour arrière |
| [docs/KEYCLOAK.md](docs/KEYCLOAK.md) | clients `vitrine-site` et `vitrine-admin` : paramètres exacts, rôles, mappers, validation |
| [docs/INTEGRATIONS.md](docs/INTEGRATIONS.md) | endpoints exposés, contrats avec Studio, Atlas, Core |

## Rendu serveur (référencement sans JavaScript)

Toutes les pages du site sont servies avec les **contenus publiés** dans le HTML initial (titre, description, canonique,
Open Graph, H1, textes, FAQ et données structurées) : nginx insère par SSI dans la coquille du build
(`dist/_ssr.html`) les fragments rendus par le backend (`/api/v1/public/render`), qui exécute le même code React que
le site (`frontend/src/entry-server.jsx`, compilé dans l'image du backend par `npm run build:ssr`). Une publication est
prise en compte immédiatement (caches vidés à chaque écriture du CMS), sans build ni redéploiement. Adresse inconnue :
404. Backend indisponible : pages pré-rendues du build (ou 503 + `Retry-After` pour une page sans pré-rendu). En
développement, Vite fait le même rendu (`vite.config.js`).

## Environnement local (données réelles)

Prérequis : Docker Desktop démarré, Node 22+, la clé SSH du VPS (`~/.ssh/id_ed25519_prodigital_vps`).

```bash
npm run dev          # code monté, rechargement à chaud du site (Vite) et du backend (Node)
npm run dev:prod     # mêmes données, mais images de PRODUCTION (build Vite + nginx, backend) construites localement
npm run dev:down     # arrêt          npm run dev:logs   # journaux
npm run smoke        # contrôle en lecture seule : 27 pages dans Chrome, erreurs JS, CSP, statuts
npm test             # tests unitaires (backend + contenu partagé)
```

- Site : <http://localhost:8088> · administration : <http://localhost:8088/admin> (port réglable : `PD_LOCAL_PORT` dans `.local/dev.env`).
- **Mêmes fichiers Compose que Coolify** (`docker-compose.backend.yml` + `docker-compose.frontend.yml`), complétés par
  `docker-compose.vps-link.yml` (tunnel, secret, port) et, en développement, `docker-compose.dev.yml` (code monté).
- **Base réelle** `prodigital_vitrine` du VPS : le conteneur `vps-link` ouvre un tunnel SSH vers la base (aucun port public)
  et porte le **même alias réseau** qu'en production ; la `DATABASE_URL` runtime est lue une fois sur le VPS
  (`npm run dev:secrets`) dans `.local/secrets/` (non versionné). Les médias sont synchronisés dans les deux sens, de façon
  additive (jamais de suppression).
- **Rien d'automatique sur la base** : aucune migration, aucune réinitialisation, aucun test. Ce que vous faites dans
  l'interface locale (formulaire, administration) écrit dans les vraies données.
- **Worker désactivé en local** (`WORKER_ENABLED=false`) : les demandes envoyées depuis le poste sont enregistrées dans la
  base réelle et traitées par le service de production (e-mail, Atlas) une seule fois.
- Tests de bout en bout de l'administration sur une base **jetable** : `npm --prefix backend/contact-api run test:admin`
  (après `npm run build` ; captures d'écran avec `ADMIN_E2E_SHOTS=<dossier>`).
- **Statistiques** : `ANALYTICS_COLLECT=false` en local — vos consultations locales, les tests et l'administration ne sont
  jamais comptés (le site exclut aussi aperçus, robots, navigateurs automatisés et DNT/GPC).

## Administration du site (`/admin`)

Application distincte du site public (`frontend/admin.html`, `frontend/src/admin/`), non indexée, servie par nginx sous `/admin`.
Elle s'appuie sur l'API du backend Vitrine (CMS, demandes) — aucun autre stockage, aucun CRM concurrent d'Atlas.

| Module | Rôle |
|---|---|
| Tableau de bord | demandes (7 / 30 jours), transmissions Atlas à surveiller, contenus publiés / à publier, médias, dernières demandes et modifications, raccourcis |
| Pages et contenus | textes, titres, sections (affichées / masquées), boutons et liens de chaque page ; brouillon → aperçu réel (ordinateur / tablette / mobile) → publication ; versions et restauration |
| Prestations | expertises, formations, logiciels : création, modification, catégorie, tarif, visuel, ordre, activation / désactivation, suppression restaurable |
| Médiathèque | import (glisser-déposer), recherche, texte alternatif, publication, réutilisation dans les pages, suppression refusée si le média est utilisé |
| Demandes de contact | recherche, filtres (état Atlas, période), détail, historique, relance des envois non aboutis |
| Référencement / Paramètres | titres et méta-descriptions ; coordonnées, réseaux sociaux, navigation, pied de page, bandeau de contact |
| Réalisations | projets : description, catégorie, technologies, visuel, ordre, mise en avant (accueil), prestations associées, publication (`/realisations`) |
| FAQ | questions/réponses par catégorie, affichées en accordéon (+ données FAQPage) sur les pages et fiches choisies |
| Catalogue SaaS / formations | en plus : liens, lien d'application, disponibilité, tarifs, visuels ; objectifs, prérequis, programme, modalités, niveau |
| Formulaires | questions par sujet (type, obligatoire, choix, ordre — validées par le serveur), messages de confirmation, destinataires de la notification, accusé de réception, supervision des transmissions vers Atlas (erreurs, historique, relance sans doublon) |
| Statistiques | visites, visiteurs estimés, pages vues, durée, rebond, entrées/sorties, sources et campagnes UTM, appareils, interactions, conversions, filtres, comparaison de périodes, exports CSV/JSON — collecte interne sans cookie |
| Audit SEO | analyse réelle du site servi (HTTP, indexation, titres, H1–H6, liens cassés, canonique, sitemap, robots, Open Graph, données structurées, accessibilité, mobile, performance), score documenté, historique, comparaison, liens de correction |

Fiches, réalisations et FAQ publiées depuis l'administration sont visibles **sans rebuild** : les pages sans pré-rendu
sont servies avec un statut 200 dès qu'elles sont publiées (nginx `auth_request` → `/api/v1/public/route-check`), et
`/sitemap.xml` est généré par le backend (repli sur celui du build). Contrats et dépendances : [docs/INTEGRATIONS.md](docs/INTEGRATIONS.md).

### Migration 004 (FAQ, statistiques, audits SEO, auteurs)

Additive et sans perte. Sans elle, ces modules s'affichent « migration 004 requise » ; tout le reste fonctionne.

```bash
npm run db:migrate:prod -- --dry-run    # lecture seule : migrations appliquées / en attente
npm run db:migrate:prod -- --confirm    # sauvegarde pg_dump vérifiée sur le VPS, PUIS 004, PUIS droits runtime
```

Procédure testée sur base jetable reproduisant la production : `npm --prefix backend/contact-api run test:migrate`.

Les contenus sont stockés dans la collection `pages` (format du Site Manager de Studio, défini dans `shared/siteContent.js`).
Tant que rien n'est publié, le site affiche ses textes d'origine (rendu strictement identique).

**Connexion** : Keycloak (realm `prodigital`), code d'autorisation + PKCE, même mécanisme que Studio. Le backend vérifie le
jeton (émetteur, audience `vitrine-admin`, revendication `organization`, rôles `cms.read|write|publish`,
`requests.read|retry`). Configuration Keycloak requise :

1. Client **`vitrine-admin`** (aucun flux de connexion) portant les rôles client `cms.read`, `cms.write`, `cms.publish`,
   `requests.read`, `requests.retry`.
2. Client public **`vitrine-site`** : *Standard flow* activé, PKCE `S256`, *Valid redirect URIs*
   `https://pro-digital.net/admin/callback` et `http://localhost:8088/admin/callback`, *Valid post logout redirect URIs*
   `https://pro-digital.net/admin` et `http://localhost:8088/admin`, *Web origins* `https://pro-digital.net` et `http://localhost:8088`.
3. Sur `vitrine-site` (portée dédiée) : mapper **Audience** → `vitrine-admin` (jeton d'accès) ; mapper **organization** = `prodigital`
   (attribut ou valeur fixe, jeton d'accès) ; rôles de `vitrine-admin` inclus dans la portée.
4. Attribuer les rôles de `vitrine-admin` aux comptes autorisés (ex. contact@pro-digital.net).

Backend (Coolify et `.local/dev.env`, déjà prérempli en local) : `ADMIN_OIDC_ISSUER=https://auth.pro-digital.net/realms/prodigital`,
`ADMIN_OIDC_AUDIENCE=vitrine-admin`, `ADMIN_OIDC_CLIENT_ID=vitrine-site`. Sans ces valeurs, `/admin` affiche « non configurée ».
La CSP de `/admin` autorise `https://auth.pro-digital.net` (`frontend/nginx/admin-security-headers.conf`).

## Développement du site seul (sans Docker)

```bash
cd frontend
npm ci
npm run dev      # http://127.0.0.1:5173
npm run build    # génère frontend/dist/
```

Le formulaire de contact appelle `/api`, relayé par Vite vers l'API locale (port 8788,
`API_PROXY_TARGET` pour changer). Sans API, le formulaire propose l'envoi par e-mail.
Voir [backend/contact-api/README.md](backend/contact-api/README.md) pour la lancer et la tester.

## Image Docker

Les deux images se construisent avec la racine du dépôt comme contexte (elles copient `shared/`).

| Fichier | Rôle |
|---|---|
| `frontend/Dockerfile` | Build multi-étapes : `node:22-alpine` (npm ci + vite build) → `nginxinc/nginx-unprivileged:1.28-alpine` (non-root, port 8080) |
| `backend/contact-api/Dockerfile` | Image de l'API du formulaire : `node:22-alpine`, non-root, port 8788 |
| `frontend/nginx/default.conf` | Relais `/api/` vers le service `api`, service des fichiers, gzip, cache (hash Vite = 1 an, images/polices = 7 j, `index.html` = no-cache), `/healthz`, fichiers cachés bloqués |
| `frontend/nginx/security-headers.conf` | HSTS, CSP stricte, nosniff, X-Frame-Options, Referrer-Policy, Permissions-Policy |
| `docker-compose.yml` | Fichier utilisé par Coolify (aucun port publié, conteneur en lecture seule, sans privilèges, healthcheck) |
| `docker-compose.local.yml` | Ajoute un port local pour les tests, ignoré par Coolify |
| `scripts/test-docker.ps1` | Test complet de l'image sous Windows (Docker Desktop) |

Test local :

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\test-docker.ps1   # résultat dans docker-test.log
# ou manuellement :
docker compose -f docker-compose.yml -f docker-compose.local.yml up --build   # http://localhost:8080
```

## Déploiement sur Coolify

1. **+ New Resource → Private Repository (GitHub App)** → dépôt `Pro-digita-net/Site-Vitrine`, branche `main`.
2. **Build Pack : Docker Compose**, *Docker Compose Location* : `/docker-compose.yml`.
3. Service `site` → **Domains** : `https://pro-digital.net:8080,https://www.pro-digital.net:8080`
   (`:8080` = port interne du conteneur ; le public accède en HTTPS 443, certificat Let's Encrypt généré par Coolify,
   redirection HTTP → HTTPS assurée par le proxy de Coolify).
4. Les DNS `pro-digital.net` et `www` doivent pointer (enregistrements A/AAAA) vers le serveur Coolify **avant** le déploiement, sinon le certificat ne peut pas être émis.
5. **Deploy**. Les déploiements suivants sont automatiques à chaque push sur `main` (option *Auto Deploy*, activée par défaut avec la GitHub App).

Variables d'environnement : le service `site` n'en demande aucune ; le service `api` exige
`DATABASE_URL`, et `GENESIS_SERVICE_TOKEN` + `SMTP_*` pour transmettre les demandes (voir `.env.example`).
Le service `api` doit pouvoir joindre PostgreSQL et Genesis (dans Coolify : « Connect To Predefined Network »
ou une URL joignable). Avant le premier déploiement, préparer la base : [backend/contact-api/README.md](backend/contact-api/README.md#mise-en-service).
Volumes : aucun, les demandes sont stockées dans PostgreSQL (schéma `site`).

Le site reste servi même si l'API, la base, Genesis ou la messagerie sont indisponibles : seule la
transmission des demandes en dépend, et elle reprend automatiquement.

Référencement : voir [frontend/SEO.md](frontend/SEO.md). Vérification après build : `npm run test:seo` (dans `frontend/`).
