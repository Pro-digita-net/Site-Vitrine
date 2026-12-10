# Vitrine — contrats d'intégration et dépendances

Répartition retenue : la **Vitrine** présente l'offre, gère ses contenus, ses formulaires, son SEO et ses statistiques ;
**Atlas CRM** traite les demandes ; **Studio** pilote l'écosystème et les identités ; **Core** fournit les services
mutualisés. La Vitrine ne contient ni CRM, ni console de supervision globale, ni second système d'authentification.

## Ce que la Vitrine expose

| Endpoint | Accès | Usage |
|---|---|---|
| `GET /api/v1/public/cms/{org}/{collection}` | public | contenus publiés : `pages`, `services`, `formations`, `saas`, `realisations`, `faq`, `forms` (ETag, `no-cache`) |
| `GET /api/v1/public/cms/{org}/media/{id}` | public | média publié |
| `GET /api/v1/public/route-check?path=` | public (nginx) | 204 si une page sans pré-rendu est publiée, 403 sinon (`auth_request`) |
| `GET /api/v1/public/sitemap.xml` | public | sitemap à jour des contenus publiés (servi à `/sitemap.xml`) |
| `GET /api/v1/public/render?part=head\|body&path=` | public (nginx SSI) | rendu serveur d'une page publiée avec les contenus publiés (titre, méta, canonique, Open Graph, contenu) |
| `POST /api/v1/collect` | même origine | événements de mesure d'audience (anonymes, sans cookie) |
| `POST /api/contact-requests` | même origine | demande de contact (contrat inchangé ; questions validées avec celles publiées) |
| `/api/v1/admin/cms/*` | jeton OIDC + `cms.*` | CMS (contrat existant, inchangé ; collection `faq` ajoutée) |
| `/api/v1/admin/requests`, `/{id}`, `/{id}/retry` | `requests.read` / `requests.retry` | demandes (filtres `q`, `atlas`, `from`, `to` ajoutés ; contrat existant conservé) |
| `GET /api/v1/admin/requests/transmissions?status=`, `/events` | `requests.read` | supervision des transmissions (nouveau) |
| `GET /api/v1/admin/config`, `/me`, `/overview`, `/actors` | public / jeton | configuration de `/admin`, compte, tableau de bord, noms des auteurs |
| `GET /api/v1/admin/analytics?from&to&page&source&device` | `cms.read` | statistiques |
| `GET,POST /api/v1/admin/seo/audits`, `GET /{id}` | `cms.read` / `cms.write` | audits SEO |

Format des pages (collection `pages`) : celui du Site Manager de Studio, versionné `schema: "vitrine-page/1"`
(entrée `site` : `vitrine-site/1`), défini dans `shared/siteContent.js`. Un brouillon sans `schema` est ignoré par le site.

## Dépendances à traiter dans les autres projets

### Keycloak / IAM (piloté depuis Studio) — **requis pour ouvrir `/admin`** — configuration exacte : [KEYCLOAK.md](KEYCLOAK.md)
- **Besoin** : connexion des administrateurs du site.
- **Attendu** : client public `vitrine-site` (code + PKCE S256, redirections `https://pro-digital.net/admin/callback`
  et `http://localhost:8088/admin/callback`, retour de déconnexion `…/admin`) ; client `vitrine-admin` porteur des rôles
  `cms.read`, `cms.write`, `cms.publish`, `requests.read`, `requests.retry` ; mappers audience `vitrine-admin` et
  revendication `organization=prodigital` dans le jeton d'accès ; rôles attribués aux comptes autorisés.
- **Données** : `sub`, `name`/`preferred_username`, `email` (affichage de l'auteur des modifications).
- Statistiques et audit utilisent `cms.read` / `cms.write` : aucun nouveau rôle. Un rôle dédié `analytics.read` pourra
  être ajouté plus tard sans changer le contrat (le backend accepte déjà les rôles préfixés).

### Studio — coordination de l'édition
- **Besoin** : éviter deux éditeurs concurrents des mêmes contenus.
- **Attendu** : dans le Site Manager, l'onglet Pages reste désactivé et renvoie vers `https://pro-digital.net/admin` ;
  s'il est réactivé, il doit conserver le champ `schema` et les sections/champs inconnus d'une page (sinon le site revient
  aux textes d'origine pour cette page). Les nouvelles collections `realisations` et `faq` ne sont pas à éditer dans Studio.
- **Comportement** : aucune rupture pour Studio — l'API `/api/v1/admin/cms` est inchangée (collection `faq` ajoutée).
- Supervision technique des applications SaaS : Studio uniquement ; la Vitrine ne présente que l'offre commerciale.

### Atlas CRM — contrat existant suffisant ; suivi commercial facultatif
- Contrat `atlas-inbound-v1` inchangé (`POST /api/v1/inbound/requests`) ; la relance réutilise la clé d'idempotence
  `site-vitrine:<id>` : Atlas renvoie le même reçu, aucun doublon. La Vitrine affiche l'état de **transmission**
  (en attente, reçue avec n° de reçu, en échec, isolée) — elle ne gère ni le suivi commercial ni la qualification.
- **Évolution facultative** (ne bloque pas la livraison) : afficher, à titre informatif, l'état de traitement commercial
  et un lien vers la fiche Atlas, sans dupliquer de donnée commerciale.

  | Élément | Contrat proposé |
  |---|---|
  | Endpoint | `GET /api/v1/inbound/requests/{requestId}` (`requestId` = identifiant Vitrine déjà transmis) |
  | Authentification | même clé de service que l'envoi, portée supplémentaire `requests.status` (lecture seule) |
  | Réponse 200 | `{ "requestId": uuid, "receiptId": uuid, "receivedAt": iso, "leadId": uuid\|null, "status": "new"\|"in_progress"\|"qualified"\|"won"\|"lost"\|"archived", "updatedAt": iso, "url": "https://atlas.pro-digital.net/…" }` |
  | Erreurs | 401/403 (clé ou portée), 404 (inconnue de l'organisation de la clé), 429 avec `Retry-After` |
  | Données exclues | aucune note, aucun échange, aucun montant : seulement l'état et le lien |
  | Usage Vitrine | lecture à la consultation d'une demande dans `/admin` (aucun stockage, aucune écriture), cache 60 s |

  Côté Vitrine, l'intégration se limiterait à un appel dans `requests-admin.js` (détail d'une demande) et à un badge.

### Core — aucune dépendance nouvelle
- Le CMS de Core n'est plus lu par le site une fois la bascule faite. L'outil `cms:import` garde l'anomalie de curseur
  signalée le 06/12 (horodatages en microsecondes) : à corriger avant tout nouvel import.

### Moteurs de recherche — non raccordés
- Positions, impressions et clics ne sont pas affichés : ils exigeraient Google Search Console (API, compte de service).
  L'audit SEO est une analyse technique interne, documentée, et non une donnée de Google.
