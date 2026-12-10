# Mise en production de la Vitrine (Coolify)

Rien de ce document n'a été exécuté : chaque étape attend ton autorisation. Les ressources existantes suffisent ;
aucune nouvelle ressource Coolify n'est nécessaire.

## Ressources

| Ressource | Rôle | Compose | État actuel |
|---|---|---|---|
| **App 7** (`ybndwsrr2vzxkiuwinfpdm8d`) | site public actuel (`pro-digital.net`, `www`) | `docker-compose.yml` (historique) | commit `74c75d9`, **à figer** (pas de redéploiement automatique) ; sert de retour arrière |
| **App 12** « Vitrine backend » (`ilujj0qv1mrcorc311v8ul2y`) | API : formulaire → Atlas, CMS, `/admin` API, rendu serveur, statistiques, audits SEO, sitemap | `docker-compose.backend.yml` | `0225635`, sans domaine, base `prodigital_vitrine` |
| **App 20** « Vitrine frontend » (`qy4zddl3rke27r8oq7w4rern`) | nginx : site, `/admin`, SSI du rendu serveur, relais `/api` | `docker-compose.frontend.yml` | `0225635`, sans domaine |
| `vitrine-postgres` (`fdalwwxjrvzi6k2fb8vnxelf`) | base `prodigital_vitrine` (réseau interne `pd-vitrine-db`) | — | migrations 001→003, sauvegarde quotidienne |

Réseaux (inchangés) : `pd-vitrine-app` (frontend ↔ backend, alias `pd-vitrine-backend`), `pd-vitrine-db`,
`pd-vitrine-sortie`, et le réseau du proxy (`coolify`) pour le frontend seulement. Volume médias : `…_media` (app 12).

## 1. Migration 004 (avant ou après le déploiement : compatible dans les deux sens)

- **Contenu** : élargit la contrainte des collections (`faq`), crée `cms.actors`, les schémas `analytics` et `seo`.
  Aucune donnée modifiée ni supprimée, aucune colonne retirée.
- **Compatibilité avec la version déployée (`0225635`)** : elle n'écrit que des collections déjà autorisées, ignore les
  nouvelles tables, et son contrôle de démarrage (`schemaReady`) porte sur `site.contact_operations`, intact.
  La nouvelle version fonctionne aussi **sans** 004 (modules concernés affichés « migration 004 requise »).
- **Droits** : appliquée par `vitrine_owner` ; le script réapplique `sql/site-role-grants.sql` (lecture/écriture du rôle
  runtime `site_vitrine` sur les nouvelles tables, **aucun DELETE**).
- **Verrou** : `ALTER TABLE cms.entries` (quelques dizaines de lignes) : verrou de quelques millisecondes.

Commande définitive (depuis ton poste, clé SSH du VPS) :

```bash
npm run db:migrate:prod -- --dry-run     # contrôle : « En attente : 004-admin-analytics-seo.sql »
npm run db:migrate:prod -- --confirm     # sauvegarde → vérification → 004 → droits
```

Le script : lit l'URL propriétaire **sur le VPS** (jamais copiée), fait `pg_dump -Fc` dans
`/opt/prodigital/prod-prep/vitrine-backups-AAAA-MM-JJ/avant-004-admin-analytics-seo-<horodatage>.dump` (droits 600),
vérifie qu'il est non vide et lisible (`pg_restore --list`), puis applique 004 dans une transaction tracée dans
`site.schema_migrations`. Recette : `npm --prefix backend/contact-api run test:migrate` (7/7 sur base jetable, restauration comprise).

**Après application** : `/admin › Statistiques` et `Audit SEO` ne demandent plus la migration ; `FAQ` accepte la création.

**Restauration** (seulement en cas de problème de données ; 004 n'a pas besoin d'être annulée pour revenir au code
précédent) :

```bash
ssh root@2.24.50.8
# Coolify › app 12 › Stop (aucune écriture pendant la restauration)
OWNER="$(sed -E 's#@[^/]+/#@127.0.0.1:5432/#' /opt/prodigital/prod/secrets/vitrine/database-url-owner)"
# 1) objets créés par 004 (absents de la sauvegarde ; leurs données — statistiques, audits, FAQ — sont perdues)
docker exec -i fdalwwxjrvzi6k2fb8vnxelf psql "$OWNER" -v ON_ERROR_STOP=1 -c "DROP TABLE IF EXISTS cms.actors; DROP SCHEMA IF EXISTS analytics, seo CASCADE;"
# 2) restauration de l'état sauvegardé
docker exec -i fdalwwxjrvzi6k2fb8vnxelf pg_restore --clean --if-exists --no-owner --exit-on-error -d "$OWNER" < <fichier .dump>
# Coolify › app 12 › Start
```

Commande vérifiée telle quelle par `test:migrate` (7/7) : sans l'étape 1, `pg_restore` échoue (le schéma `cms` contient
`cms.actors`, créé par 004).

## 2. Variables Coolify

**App 12 (backend)** — à ajouter :

| Variable | Valeur |
|---|---|
| `ADMIN_OIDC_ISSUER` | `https://auth.pro-digital.net/realms/prodigital` |
| `ADMIN_OIDC_AUDIENCE` | `vitrine-admin` |
| `ADMIN_OIDC_CLIENT_ID` | `vitrine-site` |
| `SEO_AUDIT_ORIGINS` | `http://site:8080` (permet d'auditer le candidat avant la bascule ; facultatif ensuite) |

Inchangées (vérifier) : `DATABASE_URL` (secret), `CRM_TARGET=atlas`, `ATLAS_URL`, `ATLAS_SERVICE_TOKEN` (secret),
`SMTP_*`, `PUBLIC_SITE_URL=https://pro-digital.net`, `CMS_ORGANIZATION=prodigital`, `ADMIN_ALLOWED_ORIGINS`.
Valeurs par défaut correctes en production : `WORKER_ENABLED=true`, `ANALYTICS_COLLECT=true`, `SEO_AUDIT_MAX_PAGES=150`.
Ne **jamais** mettre `WORKER_ENABLED=false` ni `ANALYTICS_COLLECT=false` sur l'app 12.

**App 20 (frontend)** — variables de build : `VITE_CMS_URL` **vide** (même origine ; aujourd'hui `https://pro-digital.net`,
qui pointe encore vers l'app 7), `VITE_CMS_ORG=prodigital`. `PD_PROXY_NETWORK` inchangé (`coolify`).

## 3. Ordre de déploiement

1. Clients Keycloak créés et validés en local (docs/KEYCLOAK.md).
2. Commit + push sur `main` (vérifier que l'app 7 ne se redéploie pas automatiquement : *Auto Deploy* désactivé).
3. Migration 004 (§ 1).
4. **App 12** : variables (§ 2), commit épinglé sur le nouveau SHA, *Redeploy*. Le build compile aussi le rendu serveur
   du site (étape `ssr` du Dockerfile : `npm ci` du frontend, ~1 min de plus).
5. **App 20** : variables de build (§ 2), même SHA, *Redeploy*.
6. Contrôles (§ 4) sur le candidat, depuis le VPS (`docker exec` dans le conteneur frontend, ou domaine temporaire).
7. **GO de bascule** : retirer `https://pro-digital.net:8080,https://www.pro-digital.net:8080` de l'app 7 et les ajouter à
   l'app 20 (« both » pour www → apex), puis contrôles publics.

## 4. Contrôles après déploiement

| Contrôle | Attendu |
|---|---|
| Healthchecks Coolify | app 12 `GET /api/health` → 200 ; app 20 `GET /healthz` → 200 ; 0 redémarrage |
| Journal app 12 | « Backend Vitrine démarré » avec `atlas: raccordé`, `admin: true`, `worker: true` |
| `GET /`, `/expertises/creation-web` | 200, `<title>` et `<h1>` présents dans le HTML (rendu serveur) |
| `GET /page-inconnue` | 404 |
| `GET /sitemap.xml` | XML listant les pages publiées |
| `GET /api/v1/admin/config` | `{"enabled":true,…}` |
| `/admin` | connexion Keycloak, tableau de bord, statistiques, audit (après 004) |
| Formulaire | une demande de recette (autorisée par toi) → 201, e-mail, reçu Atlas ; Formulaires › Transmissions |
| Statistiques | après quelques visites publiques : visites > 0 (aucune visite locale ni de test comptée) |
| Audit SEO | lancer une analyse : aucune page sans H1 ni dépendante de JavaScript |

## 5. Retour arrière

- **Avant bascule** : rien de public n'a changé (l'app 7 sert toujours le site).
- **Après bascule** : réattribuer les domaines à l'app 7 (`74c75d9`, inchangée) — retour immédiat à l'ancien site.
- **Code** : redéployer les apps 12 et 20 sur `0225635` (compatible avec la base migrée en 004).
- **Données** : restauration de la sauvegarde (§ 1) seulement en cas d'altération des données.
