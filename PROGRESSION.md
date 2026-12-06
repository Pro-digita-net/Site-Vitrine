# Progression — Site Vitrine ↔ CMS Core

## Périmètre contenu

**Statique (`shared/data.js`) — aucun appel CMS**

- Accueil
- Le Studio
- Expertises

**Dynamique — API publique Core (publié uniquement, pas de brouillons)**

| Page | Collection Core |
| --- | --- |
| Nos logiciels | `saas` |
| Formations | `formations` |
| Contact (sujets / questions) | `forms` (+ sujets issus de `saas` / `formations` / expertises statiques) |

**Retiré** : page Projets (`/projets`) et lien navbar.

Route : `GET /api/v1/public/cms/{organization}/{collection}` (+ médias).

**Repli**

- CMS absent ou erreur sur une collection → repli `shared/data.js` pour cette collection.
- `200` + `data: []` → liste vide conservée (rien de publié = rien affiché).
- `forms` vide → questions intégrées (`shared/contactQuestions.js`) : les demandes restent possibles.
- Expertises toujours statiques.

**Conservé** : design, animations, responsive, envoi des demandes et e-mails.

### 17/11 — Retour des pages statiques à l'affichage du 16/11

- **Cause des cards manquantes en ligne** : le CMS de production répond `200 {"data":[]}` pour toutes les collections, et le bundle déployé lisait encore le CMS pour Accueil / Studio / Expertises. Ce n'était pas un problème d'animation.
- `frontend/src/motion.js` restauré à l'identique du 16/11 (`aeff3a5`) : les révélations au scroll d'Accueil / Studio / Expertises, retirées par les correctifs du 17/11 au matin, sont de retour.
- `shared/cmsCatalog.js` : retrait du repli statique sur liste vide ajouté le 17/11 (`bc2feb4`). Les pages dynamiques n'affichent que le publié.
- Vérifié sur le build de production (PC 1440 px, mobile 390 px), avec un CMS simulé vide puis avec une entrée publiée par collection :
  - pages statiques complètes et identiques dans les deux cas (30 / 10 / 39 éléments) ;
  - entrées publiées affichées sur Logiciels, Formations et Projets ; sujets Formations / Logiciels du formulaire alimentés par le CMS ;
  - questions intégrées toujours présentes.
- Tests : `test-cms-catalog`, `test-contact`, SEO (29 pages) et contact-api (11/11), tous réussis.
- **À faire côté Studio** : publier les SaaS, formations et réalisations. Sinon, ces trois pages restent vides en ligne.
- **Non vérifiable d'ici** : le filtrage des brouillons par l'API publique, qui est hors de ce dépôt (tous ses retours sont vides aujourd'hui).

### Coolify — service `site` (build)

```
VITE_CMS_URL=https://<origine-publique-core>
VITE_CMS_ORG=<slug-organisation>
```

**Core :** `CORS_ALLOWED_ORIGINS` doit inclure `https://pro-digital.net` et `https://www.pro-digital.net`.


## 2026-11-26T11:11:05+01:00 · Codex (GPT-6) · [V3-02-20261126]

Création docker-compose.frontend.yml et docker-compose.backend.yml. frontend/Dockerfile permet pd-vitrine-backend en Compose séparé et garde api comme valeur historique. Aucune migration, aucun push GitHub ni changement de routage. Recette locale : 10 Compose séparés, 3 Compose historiques et 10 vérifications HTTP. Détails et limites dans Core/docs/LOT-02-verification.md. Reprise : sauvegardes et réseaux au LOT 03.

## 2026-11-26T23:50:00+01:00 · Claude Code (Claude Opus 5.5, claude-opus-5-5) · [V3-07-20261126] Vitrine · backend indépendant, CMS, demandes vers Atlas

- **Lot** : ProDigital V3 · LOT 07, travaux locaux. Le backend est `backend/contact-api` (service `pd-vitrine-backend`, 8788), étendu sans refonte. L'URL du formulaire, le site et la DA sont inchangés.
- **Base dédiée** `prodigital_vitrine` :
  - `sql/vitrine-database.sql` crée la base et deux rôles, `vitrine_owner` pour les migrations et `site_vitrine` pour le runtime. Les droits du runtime sont dans `sql/site-role-grants.sql` et n'autorisent aucune suppression.
  - Migration 002 : opération `atlas`, statut `quarantined`, table `site.delivery_receipts` (reçus immuables).
  - Migration 003 : schéma `cms` (entrées, révisions et audit en ajout seul, fichiers SHA-256, marqueurs d'import). Ces migrations sont non destructives et rejouables.
- **Demandes → Atlas** (`src/atlas.js`), strictement conforme à `atlas-inbound-v1` :
  - En-têtes : `Idempotency-Key: site-vitrine:<id>`, `X-Request-Id`. Le corps est déterministe et ne contient aucun tenant.
  - Le TLS est exigé, sauf vers un alias listé dans `ATLAS_PLAIN_HTTP_HOSTS`.
  - Une demande n'est marquée livrée qu'avec un reçu validé.
  - Timeout, 429 et 5xx : nouvelles tentatives temporisées avec aléa, en respectant `Retry-After`.
  - 400, 403, 409 et 422 : la demande est mise en quarantaine avec une alerte.
  - 401 : le jeton est relu une fois, puis la demande passe en quarantaine.
  - `CRM_TARGET` vaut `genesis` par défaut, pour garder un seul récepteur jusqu'au GO de bascule. La notification interne et l'accusé de réception sont conservés.
- **CMS transféré** (`src/cms.js`) :
  - Lecture publique avec le même contrat que Core : le site le lit sans modification de code.
  - Admin `/api/v1/admin/cms` protégée par un jeton OIDC vérifié localement (JWKS, issuer, audience, algorithme, organisation), puis par les permissions `cms.read`, `cms.write` et `cms.publish`.
  - `If-Match` obligatoire (428 sans l'en-tête, 412 si la version est dépassée). Publication et restauration créent des révisions. Audit complet, `noindex`.
  - Médias : type réel contrôlé (SVG refusé). Les références sont vérifiées avant tout retrait.
  - Sans émetteur OIDC configuré, l'admin est fermée.
- **Copie depuis Core** (`npm run cms:import`) :
  - Copie par lots, avec un marqueur de reprise (`--resume`) et un manifeste SHA-256.
  - Les UUID d'origine sont conservés.
  - Un rapprochement compare les totaux par collection et par état, et signale les références orphelines.
  - Copie du delta. Aucun e-mail n'est envoyé.
- **Config et secrets** :
  - Les secrets peuvent être lus depuis un fichier (`*_FILE`), relu à chaque usage.
  - `docker-compose.backend.yml` reçoit les variables Atlas, CMS et OIDC, plus un volume `pd-vitrine-media`. `.env.example` et le README sont à jour.
  - Une configuration dangereuse empêche le démarrage.
- **Correctif annexe** : `db.js` ajoutait un écouteur d'erreur à chaque appel de `getPool()`.
- **Tests** :
  - `npm test` : 18/18.
  - `npm run test:integration` : 18/18 vérifications. Banc utilisé : PostgreSQL jetable, faux Core, faux Atlas conforme au contrat, SMTP local et jetons RS256.
  - `npm run test:atlas` : 8/8 avec le **vrai** récepteur Atlas (base de test, migration 0045). Scénarios couverts : demande initiale, rejeu après réponse perdue, envois simultanés, conflit, deux demandes d'une même personne, clé sans portée, tenant injecté, panne avant commit. Bilan : autant de reçus que de dossiers.
  - L'image Docker du backend est construite et vérifiée, puis supprimée.
- **Non vérifié** :
  - `test:e2e` historique (Genesis), car `C:/GENESIS` est absent de ce poste. Le chemin Genesis n'a pas été modifié, et le test d'intégration couvre la file.
  - IAM réel (Keycloak) : les rôles et la revendication d'organisation restent à créer.
  - Copie depuis la vraie base Core.
- **Hors périmètre respecté** : aucune action Git/GitHub, Coolify ou Hostinger, aucune base de production. Tout est local et non commité.
- **Reprise (LOT 08 / bascule)** :
  1. Créer la base et les rôles sur l'instance privée, puis migrer.
  2. Créer la clé `requests.ingest` dans Atlas et le client, les rôles et la revendication `organization` dans Keycloak.
  3. Lancer `cms:import` (arrêt de l'édition pour la dernière copie), puis basculer `VITE_CMS_URL` vers l'origine du site.
  4. Passer `CRM_TARGET=atlas` au GO, après avoir drainé l'ancien consommateur.
  5. Rediriger l'édition de Studio vers `/admin`.

## 2026-11-27T02:50:00+01:00 · Claude Code (Claude Opus 5.5, claude-opus-5-5) · [V3-07-20261127] Vitrine · correctif du destinataire CRM (Atlas) et API pour Studio

- **Décision (Yanis, 27/11)** : travaux locaux du LOT 07 validés. Atlas est le CRM cible ; tant qu'il n'est pas raccordé, les demandes restent en file ; **aucun envoi vers Genesis**.
- **Destinataire CRM** :
  - `CRM_TARGET` vaut `atlas` par défaut. Toute autre valeur, dont `genesis`, est une configuration invalide : le démarrage est refusé avec un message explicite.
  - Les nouvelles demandes planifient `email` + `atlas` uniquement.
  - Adaptateur Genesis retiré : `src/genesis.js` et le récapitulatif `genesisComment`, ainsi que leurs tests et `test/e2e.mjs` (parcours Genesis historique, devenu sans objet). Le script `test:e2e` est supprimé.
  - Une ancienne opération `crm` n'est jamais prise en charge par le worker (`claimDueOperations` filtre par type).
  - **File sans raccordement** : sans `ATLAS_URL` ou sans clé (`ATLAS_SERVICE_TOKEN[_FILE]`), la transmission Atlas n'est pas prise en charge. Elle reste `pending`, avec 0 tentative consommée et aucun appel réseau. Elle part seule dès que la clé est déposée (fichier relu à chaque cycle, sans redémarrage). Un avertissement est journalisé au démarrage.
- **Garde-fou de démarrage** : `schemaReady()` vérifie que la file accepte l'opération `atlas` (migration 002). Si ce n'est pas le cas, l'arrêt est explicite, car sinon chaque demande échouerait. Si la base est injoignable, un avertissement est émis et le service démarre quand même.
- **API pour Studio (Site Manager, LOT 08)** :
  - `GET /api/v1/admin/cms/files` : métadonnées des fichiers, sans clé de stockage.
  - `src/requests-admin.js` :
    - `GET /api/v1/admin/requests` (paginé) et `GET /api/v1/admin/requests/{id}` (opérations, reçus, historique), sous `requests.read` ;
    - `POST /api/v1/admin/requests/{id}/retry`, sous `requests.retry` ;
    - aucune suppression (405).
  - Ces deux permissions sont ajoutées au contrôle des jetons.
  - CORS de `/api/v1/admin` limité à `ADMIN_ALLOWED_ORIGINS` (défaut `https://studio.pro-digital.net`, origines https exactes validées), sans identifiants. Le préflight d'une origine inconnue renvoie 403.
- **Fichiers modifiés** :
  - `src/config.js`, `store.js`, `worker.js`, `index.js`, `db.js`, `app.js`, `auth.js`, `cms.js`, `summary.js` ;
  - nouveau : `src/requests-admin.js` ;
  - supprimés : `src/genesis.js`, `test/e2e.mjs` ;
  - `test/unit.test.js`, `test/lot07.test.js`, `test/integration.mjs`, `package.json`, `README.md`, `.env.example`, `docker-compose.backend.yml`.
- **Migrations** : aucune nouvelle (001 → 003 inchangées).
- **Tests** :
  - `npm test` : 17/17 (2 tests Genesis retirés, 1 test ajouté sur le destinataire CRM).
  - `npm run test:integration` : 24/24. Ajouts : Atlas non raccordé (file conservée, puis livrée après dépôt de la clé), ancienne opération `crm` jamais exécutée, CORS Studio, liste des fichiers, consultation et relance des demandes, contrôle de schéma.
  - `npm run test:atlas` : 8/8 contre le vrai Atlas.
  - Image Docker du backend construite, modules chargés, puis image supprimée.
  - Parcours Studio ↔ Vitrine ↔ Core : 26/26 (voir PROGRESSION de Studio).
- **Anomalie à traiter avant tout redéploiement de l'ancienne ressource** :
  - `docker-compose.yml` (ressource Vitrine actuelle) construit ce même backend.
  - Sa base n'a probablement que la migration 001. Ce code y refusera de démarrer tant que 002 n'est pas appliquée : c'est voulu, pour ne pas faire échouer le formulaire.
  - Il ne transmettra plus rien à Genesis.
  - Ne pas pousser sur une branche suivie en déploiement automatique sans avoir décidé de l'ordre : migration 002 puis déploiement.
- **Hors périmètre respecté** : aucune action Git/GitHub, Coolify ou Hostinger, aucune donnée de production.
- **Reprise** : bascule LOT 03 et suivants.
  1. Base et rôles dédiés, migrations.
  2. Clé `requests.ingest` dans Atlas (`ATLAS_URL` et la clé) : la file part alors seule.
  3. Rôles et audience Keycloak.
  4. `cms:import`.
  5. `STUDIO_VITRINE_URL`.

## 2026-11-27T04:10:00+01:00 · Claude Code (Claude Opus 5.5, claude-opus-5-5) · [V3-08-20261127b] Renvoi : clôture LOT 08 (Studio)

- **Inventaire exact de la bascule** : migrations, variables, audiences et rôles Keycloak, ordre de déploiement Atlas → Keycloak → Vitrine → Studio, plus le retour arrière. Le tout est dans `c:\ProDigital-Studio\PROGRESSION.md` [V3-08-20261127b]. Il remplace les listes de reprise ci-dessus.
- **Onglet Pages de Studio** : il reste désactivé. Le site public ne lit pas encore la collection `pages` : seuls `saas`, `formations` et `forms` sont lus, et les pages sont pré-rendues au build. Conditions côté Vitrine avant réactivation :
  - rendu public des pages publiées, avec repli statique ;
  - indexation sans redéploiement ;
  - schéma de contenu commun ;
  - import des pages actuelles en brouillons ;
  - aperçu réel sous `/admin`, non indexé.
- Aucun code modifié dans ce dépôt.

## 2026-12-04T15:50:00+01:00 · Grok Bot (Tech) · [V3-MISSION-20261204] Vitrine §2 — préparation bloquée (accès Coolify)

- **Aucune action sur le serveur**, ni sur Coolify, la base ou le trafic. App 7 (prod, 74c75d9) et app 12 sont inchangées.
- **Blocage** : l'API Coolify répond en HTTP sur 2.24.50.8:8000, sans TLS. Le jeton n'existe que sur le VPS (worker) et n'est accessible qu'en SSH, que la mission exclut. Il n'y a pas d'UI sans navigateur, et coolify.pro-digital.net n'a pas de DNS.
- **Constat local, lecture seule** : `main` local = `origin/main` = 74c75d9. Le travail des LOT 02/07/08 n'est **pas commité** : migrations 002/003, `sql/*.sql`, compose frontend/backend séparés, `src/atlas.js`, `cms*.js` et `requests-admin.js`. Les ressources candidates indépendantes exigent donc le push Vitrine (GO Yanis) avant tout build Coolify.
- **Prérequis Coolify** relevés dans `docker-compose.backend.yml` : réseaux externes `pd-vitrine-app`, `pd-vitrine-db` et `pd-vitrine-sortie` (à créer en Destinations Coolify), et le volume `pd-vitrine-media`.
- **Contrôles publics** : pro-digital.net 200, www 301, /api/health 200, certificat Let's Encrypt valable jusqu'au 07/02/2027.

## 2026-12-04T15:56:00+01:00 · Grok Bot (Tech) · [V3-MISSION-20261204b] Vitrine §2 — base dédiée prête (SSH autorisé par Yanis à 15:44)

- **Coolify (projet Vitrine)** :
  - Destination `localhost-pd-vitrine-db` (id 2), réseau `pd-vitrine-db`.
  - Base `vitrine-postgres` (uuid `fdalwwxjrvzi6k2fb8vnxelf`), PostgreSQL 17, healthy. Elle est uniquement sur le réseau interne `pd-vitrine-db`, sans port publié ni écoute 5432 sur l'hôte.
  - Le proxy Traefik, rattaché automatiquement à la création de la destination, a été détaché sans redémarrage. Le proxy ne joint pas la base.
- **Base `prodigital_vitrine`** :
  - Créée par `sql/vitrine-database.sql`, propriétaire `vitrine_owner`. Le rôle runtime `site_vitrine` n'est ni superuser, ni createdb, ni createrole, ni bypassrls.
  - `REVOKE CONNECT ON DATABASE postgres FROM PUBLIC`.
- **Migrations** :
  - Sauvegarde préalable faite.
  - 001, 002 et 003 appliquées en une seule transaction avec `vitrine_owner`, avec la même logique que `db.js migrate` (tracées dans `site.schema_migrations`).
  - Puis `sql/site-role-grants.sql`. Le runtime n'a aucun droit DELETE ni TRUNCATE (testé : refusé).
- **Sauvegarde Coolify** : quotidienne, `45 3 * * *` (heure du serveur), 14 copies. Première exécution manuelle réussie.
- **Secrets** dans `/opt/prodigital/prod/secrets/vitrine/` (600) :
  - `pg-super.pw`, `pg-owner.pw`, `pg-app.pw` ;
  - `database-url-runtime` et `database-url-owner` (alias d'hôte = uuid de la base).
- **Réseaux** : `pd-vitrine-app`, `pd-vitrine-db` (internes) et `pd-vitrine-sortie` existent depuis le 26/11. Le volume `pd-vitrine-media` sera créé par le compose backend au premier déploiement ; il n'est pas pré-créé, pour éviter un conflit de labels.
- **Preuves** : `/opt/prodigital/prod-prep/evidence/vitrine-prep-20261204.txt`. Sauvegardes dans `/opt/prodigital/prod-prep/vitrine-backups-20261204/`.
- **Demandes historiques** (base Core, lecture seule) :
  - `site.contact_*` = 0 ligne aujourd'hui, et 0 dans toutes les sauvegardes Core du 21/11 au 04/12.
  - Les statistiques PostgreSQL montrent des suppressions.
  - Une demande enregistrée le 18/11 à 13:40 (heure de Paris), dont la notification e-mail est partie, n'est plus en base. Elle est à rapprocher depuis la boîte contact@.
- **CMS Core à importer** (comptes) :
  - formations 11 (10 publiées, 1 archivée) ;
  - forms 20 ;
  - saas 6 ;
  - pages 7 (brouillons) ;
  - media 5 ;
  - `documents.files` 5.
- **Reste à faire** :
  1. Push Vitrine (GO Yanis), puis ressources candidates (backend avec `DATABASE_URL_FILE` = `database-url-runtime`, `CRM_TARGET=atlas`, sans `ATLAS_URL` ni clé : la file reste en attente).
  2. Rôle Core en lecture seule (`cms.entries`, `core.organizations`, `documents.files`), puis `cms:import` avec `CORE_DATABASE_URL_FILE` et `CORE_FILES_DIR`. Cela modifie Core : GO requis.
  3. Clé Atlas `requests.ingest`, plus rôles et audience Keycloak.
  4. GO de bascule.

## 2026-12-04T18:25:00+01:00 · Grok Bot (Tech) · [V3-CANDIDAT-DIAG-20261204] Vitrine candidate (app 12) — cause de la panne, préparation GO

- **Cause exacte** : l'api de l'app 12 n'est que sur son propre réseau Docker (« connect to predefined network » désactivé), alors que sa `DATABASE_URL` vise la base Core (alias sur le réseau `coolify`). Résolution DNS en échec et timeouts de connexion, donc `/api/health` dépasse 5 s puis répond 503, d'où « unhealthy ». Le conteneur `site` est sain.
- **Code déployé** : 74c75d9, identique à l'app 7 (ancien code, compose historique). Le code LOT 07 n'est pas commité.
- **Aucun correctif appliqué** : rattacher l'app 12 au réseau `coolify` ferait tourner un 2ᵉ worker sur la file de Core (double envoi). Le candidat doit passer par `docker-compose.backend.yml` et `docker-compose.frontend.yml` après le push, sur la base dédiée `prodigital_vitrine` (migrations 001-003 faites).
- **À savoir** : `docker-compose.backend.yml` ne monte aucun fichier secret. `DATABASE_URL_FILE` n'est donc pas utilisable sans modifier le compose : la base se configure par une variable Coolify (secret).
- Preuve : `/opt/prodigital/prod-prep/evidence/vitrine-candidat-diagnostic-20261204.txt`.

## 2026-12-04T19:00:00+01:00 · Grok Bot (Tech) · [V3-CANDIDAT-STOP-20261204] Vitrine — push non constaté, arrêt avant déploiement

- Vérification en lecture seule à 18:55 (Paris) : `main` sur GitHub = `74c75d9` (17/11), branche `dev` = `9b89886`, aucune autre branche. Le dépôt local est identique (`main` = `origin/main` = `74c75d9`, aucun nouveau commit). Les 35 fichiers du LOT 07 (16 modifiés, 17 nouveaux, 2 supprimés) sont toujours non commités.
- **Arrêt volontaire** : sans le code LOT 07 sur GitHub, Coolify ne peut construire ni `docker-compose.backend.yml` ni `docker-compose.frontend.yml`. Aucune ressource n'a été créée ou modifiée. App 7, app 12, domaines publics et `vitrine-postgres` sont inchangés.
- Reprise : commit puis push dans GitHub Desktop sur `main` (liste dans le rapport précédent), puis vérification du SHA par Tech.

## [V3-VITRINE-CANDIDAT-20261204-1905] Candidat préparé et testé côté serveur (sans bascule publique)
- 19:05 (Europe/Paris) — GitHub main = b49f7c833ae8d598527284ab7378705067590058 (17:55:24Z), identique au dépôt local ; LOT 07 présent ; dev = 9b89886.
- Coolify : app 12 réaffectée en « Vitrine backend » (Compose docker-compose.backend.yml, commit épinglé b49f7c8, aucun domaine, base dédiée vitrine-postgres / prodigital_vitrine, rôle site_vitrine, DATABASE_URL en variable secrète ; plus aucun lien avec la base Core ni sa file) ; app 20 « Vitrine frontend » créée, aucun domaine.
- Backend : déployé, healthy, 0 redémarrage, aucun port publié, proxy hors de pd-vitrine-db. Migrations 001-003 appliquées. Recette interne OK : /api/health 200, CMS public 200 (vide), admin fermée (503), refus origine 403 / format 415 / clé 400 / honeypot 400 / validation 400, TEST-RECETTE unique : 201, rejeu 200 (doublon évité), e-mail envoyé à contact@pro-digital.net, Atlas = pending (aucune URL, aucune clé).
- BLOQUANT FRONTEND : Coolify 4.7.10 refuse docker-compose.frontend.yml : « Invalid Docker Compose network name field "${PD_PROXY_NETWORK:?Réseau du proxy Coolify requis}" » (seule la forme ${VAR:-défaut} est acceptée). Correctif source à décider/pousser par Yanis (ex. 
ame: ${PD_PROXY_NETWORK:-coolify}), puis redéploiement du frontend. Frontend, en-têtes/CSP et parcours via nginx : non testés.
- Site public, app 7, domaines : inchangés. Preuves : /opt/prodigital/prod-prep/evidence/vitrine-candidat-20261204.txt
## [V3-VITRINE-CANDIDAT-20261206-1610] Frontend candidat déployé et recette (sans bascule publique)
- 16:10 (Europe/Paris) — GitHub main = 0225635cacd1594058d4f51306e05d9300815ef4 (06/12 15:01:35Z) ; docker-compose.frontend.yml contient 
ame: ${PD_PROXY_NETWORK:-coolify} ; le commit ne touche que ce fichier et PROGRESSION.md.
- Coolify : app 20 « Vitrine frontend » déployée sur 0225635 (aucun domaine) ; app 12 « Vitrine backend » repointée sur 0225635 et redéployée (code backend inchangé). App 7 (74c75d9), domaines publics, Core : intacts.
- Recette : frontend et backend healthy, 0 redémarrage, aucun port publié, proxy hors des réseaux pd-*, nginx 1.28.2 OK, /healthz 200, relais /api/ vers le backend 200, CMS public 200 (catalogue vide), média inconnu 404, admin fermée 503, CSP et en-têtes de sécurité présents. HSTS (max-age=31536000) présent sur les pages, absent des réponses /api/.
- Formulaire : un seul envoi TEST-RECETTE via le frontend (201), e-mail de notification réussi (contact@pro-digital.net, 1 tentative), opération Atlas en attente (aucune URL ni clé, 0 tentative). Base prodigital_vitrine : 2 demandes TEST-RECETTE au total (04/12 et 06/12).
- Non testé : affichage navigateur du CMS (aucun navigateur sur le VPS ; vérifié : route CMS et origine dans le bundle, relais OK) ; envoi de média (administration fermée, nécessite Keycloak/OIDC). Import CMS, rôle Core, organisation Atlas, bascule publique : non faits, en attente de GO.
- Preuves : /opt/prodigital/prod-prep/evidence/vitrine-candidat-recette-20261206.txt