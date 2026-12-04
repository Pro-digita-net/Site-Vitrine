# Backend Vitrine (formulaire de contact + CMS)

> **LOT 07 (V3)** — ce service est le backend Vitrine indépendant : base dédiée `prodigital_vitrine`,
> transmission des demandes à **Atlas**, seul destinataire CRM (contrat `atlas-inbound-v1`), CMS servi localement.
> Voir la section [LOT 07](#lot-07--atlas-et-cms) en fin de fichier.
>
> **Décision du 27/11/2026** : Atlas est le CRM cible. `CRM_TARGET` vaut `atlas` par défaut et toute autre valeur
> (dont `genesis`) empêche le démarrage. **Aucun envoi vers Genesis** : l'adaptateur a été retiré et une ancienne
> opération `crm` n'est jamais exécutée. Tant que `ATLAS_URL` et la clé `requests.ingest` ne sont pas renseignées,
> les demandes sont enregistrées, notifiées, et leur transmission Atlas **reste en file** (statut `pending`, aucune
> tentative consommée) ; elle part seule dès que la clé est présente (fichier relu sans redémarrage).
> Le démarrage est refusé si la base n'a pas la migration 002 (sinon chaque demande échouerait).
>
> **Studio (LOT 08)** : `GET /api/v1/admin/cms/files` (métadonnées des fichiers) et
> `GET /api/v1/admin/requests[/{id}]` (`requests.read`), `POST /api/v1/admin/requests/{id}/retry` (`requests.retry`) —
> consultation de la file de livraison, jamais de correction ni de suppression. CORS de `/api/v1/admin` limité à
> `ADMIN_ALLOWED_ORIGINS` (défaut `https://studio.pro-digital.net`), sans identifiants (jeton Bearer).
>
> Les paragraphes ci-dessous décrivent l'historique (Genesis) et ne s'appliquent plus à la transmission CRM.

Service Node (sans framework) appelé par le formulaire du site sur `POST /api/contact-requests`.
Au clic sur « Envoyer ma demande », il :

1. **enregistre** la demande dans PostgreSQL (`site.contact_submissions`) — c'est ce qui déclenche la confirmation affichée au client ;
2. **envoie l'e-mail** de notification (modèle « Une nouvelle demande vous attend »), puis, une fois celui-ci parti, un **accusé de réception au client** (sujet, date, référence — jamais son message ni ses réponses ; envoyé au plus une fois, échec tracé dans `site.contact_events` sans relance) ;
3. **crée la demande dans Genesis CRM** via `POST /api/sales/public/leads`, avec un récapitulatif complet en lecture seule.

Les opérations 2 et 3 sont indépendantes et relancées automatiquement en cas d'échec. Le navigateur ne voit jamais le jeton Genesis ni les identifiants SMTP.

## Fonctionnement

```
Formulaire ──POST──▶ API ──┬─ transaction ─▶ site.contact_submissions   (demande, immuable)
   (Idempotency-Key)       │                 site.contact_operations    (email: pending, crm: pending)
        ◀── 201 + id ──────┘                 site.contact_events        (historique)
                            worker ──▶ SMTP ─────────▶ e-mail à l'équipe
                                   └─▶ Genesis ──────▶ web.contact_requests (lead)
```

- **Source unique** : les trois opérations lisent la ligne enregistrée ; l'e-mail et le récapitulatif Genesis contiennent donc exactement ce que le client a envoyé, y compris à la dixième relance.
- **Sujets et champs complémentaires** : définis une seule fois dans [`shared/contactQuestions.js`](../../shared/contactQuestions.js), utilisés par le formulaire *et* par la validation du serveur.
- **Doublons** : clé `Idempotency-Key` générée par le navigateur (double clic, renvoi réseau), plus rapprochement e-mail + sujet + message sur 24 h (rechargement de page). Côté Genesis, la clé `site-vitrine:<id>` garantit un seul lead par demande.
- **Relances** : après 30 s, 2 min, 10 min, 30 min, 1 h, 3 h, 6 h, 12 h. Au-delà, l'opération passe en `failed` et attend une relance manuelle ; la demande reste en base. Une opération interrompue par un arrêt brutal est reprise à l'expiration de son bail (2 min).
- **Erreurs définitives** : un refus de Genesis sur le contenu (400, 409, 413, 422) n'est pas relancé. Jeton invalide, Genesis ou messagerie injoignable : relance.
- **Limite connue** : l'e-mail est « au moins une fois ». Si le serveur s'arrête entre l'acceptation SMTP et l'écriture du statut, il peut partir deux fois (même `Message-ID`).

## Lecture seule

| Donnée | Garantie |
| --- | --- |
| `site.contact_submissions` | Trigger : aucune modification possible, même par le propriétaire. Le rôle `site_vitrine` n'a ni `UPDATE` ni `DELETE`. |
| Récapitulatif dans Genesis (`web.contact_requests.message`) | Le rôle `genesis` n'a que `SELECT`/`INSERT` (migration Genesis 015). [`sql/core-contact-requests-readonly.sql`](sql/core-contact-requests-readonly.sql) étend l'interdiction à tous les rôles ; le statut de traitement reste modifiable. |

## Mise en service

1. **Base** — créer le rôle, appliquer le schéma, accorder les droits :
   ```bash
   psql "$URL_PROPRIETAIRE" -c "CREATE ROLE site_vitrine LOGIN PASSWORD '…'"
   DATABASE_URL="$URL_PROPRIETAIRE" npm run migrate
   psql "$URL_PROPRIETAIRE" -v ON_ERROR_STOP=1 -f sql/site-role-grants.sql
   psql "$URL_PROPRIETAIRE" -v ON_ERROR_STOP=1 -f sql/core-contact-requests-readonly.sql   # base Core
   ```
2. **Variables** du service `api` : voir [`.env.example`](../../.env.example) (`DATABASE_URL`, `GENESIS_URL`, `GENESIS_SERVICE_TOKEN`, `SMTP_*`).
3. **Réseau** : le conteneur `api` doit joindre PostgreSQL et Genesis.

Si le jeton Genesis ou le SMTP manquent, l'API démarre quand même : les demandes sont enregistrées et les opérations concernées attendent la configuration.

## Exploitation

```bash
npm run ops -- list            # dernières demandes, statut e-mail / CRM
npm run ops -- show <id>       # détail et historique d'une demande
npm run ops -- retry [<id>]    # relance les opérations en échec
```

```sql
-- Demandes dont une opération n'a pas abouti
SELECT s.id, s.created_at, s.email, o.kind, o.status, o.attempts, o.last_error
  FROM site.contact_submissions s JOIN site.contact_operations o ON o.submission_id = s.id
 WHERE o.status <> 'succeeded' ORDER BY s.created_at;
```

## Développement et tests

```bash
npm ci
npm test            # validation, récapitulatif, modèle d'e-mail, relances
npm run test:e2e    # parcours complet (Docker + dépôt Genesis en local)
```

`test:e2e` démarre un PostgreSQL jetable, y applique le schéma `web.contact_requests` et les migrations 015/017 de Genesis, monte le **vrai handler** `server/sales-lead-http.ts` du dépôt Genesis (`GENESIS_REPO`, défaut `C:/GENESIS`), reçoit les e-mails par SMTP authentifié, puis joue : parcours nominal, doubles soumissions, validation, panne Genesis, panne messagerie, jeton invalide, arrêt brutal, relance manuelle, lecture seule, panne de base.

En local avec le site : `node test/e2e.mjs --serve`, puis dans `frontend/` `API_PROXY_TARGET=http://127.0.0.1:58788 npm run dev`.

## LOT 07 — Atlas et CMS

### Demandes → Atlas

- **Contrat** : `POST {ATLAS_URL}/api/v1/inbound/requests`, `Authorization: Bearer <clé requests.ingest>`,
  `Idempotency-Key: site-vitrine:<id de la demande>`, `X-Request-Id` (corrélation, tracée des deux côtés sans donnée personnelle).
  Corps construit depuis la ligne immuable : identique à chaque rejeu. Aucun tenant dans le corps.
- **Livrée** seulement avec un reçu valide (`requestId` identique, `receiptId`, `receivedAt`) enregistré dans
  `site.delivery_receipts` (immuable), dans la même transaction que le statut.
- **Échecs** : délai dépassé, réseau, 404, 429, 5xx → rejeu temporisé avec aléa (± 20 %), jamais avant `Retry-After`.
  400, 403, 409, 422 → `quarantined` (isolée, alerte `crm_delivery_quarantined` dans les journaux).
  401 → jeton relu une fois (`ATLAS_SERVICE_TOKEN_FILE`), puis quarantaine et alerte.
  Relance après correction : `npm run ops -- retry <id>` (la relance globale ne touche pas la quarantaine).
- **Notifications** : e-mail interne et accusé de réception inchangés, opération distincte de la transmission CRM.

### CMS

| Route | Accès |
| --- | --- |
| `GET /api/v1/public/cms/{org}/{collection}`, `…/media/{id}` | Public, même contrat que Core : publié et non archivé uniquement |
| `/api/v1/admin/cms/entries` (liste, création), `/{id}` (lecture, PATCH), `/{id}/preview` | Jeton OIDC + `cms.read` / `cms.write` |
| `/{id}/publish`, `/unpublish`, `/revisions`, `/revisions/{rev}/restore` | `cms.publish` |
| `/{id}/archive`, `/unarchive`, `/entries/reorder`, `POST /files`, `/files/{id}/content`, `/audit` | `cms.write` / `cms.read` |

Toute modification exige `If-Match` (version lue, 428 sinon, 412 si dépassée). Publier crée une révision immuable ;
restaurer crée une nouvelle révision. Un média cité par une entrée n'est ni dépublié ni archivé (409).
Fichiers : type réel contrôlé (PNG, JPEG, GIF, WebP, AVIF, PDF ; SVG refusé), stockés par SHA-256 dans `MEDIA_DIR`.

### Copie depuis Core

```bash
CORE_DATABASE_URL=<lecture seule> CORE_FILES_DIR=<copie du volume> npm run cms:import -- --manifest manifeste.json
npm run cms:import -- --resume      # reprend au dernier lot validé après une interruption
```
Identifiants d'origine conservés, empreintes recalculées et comparées, rapprochement des totaux par collection et
état, références orphelines listées (code 2 s'il reste un écart). Rejouable : copie du delta.

### Mise en service (base dédiée)

```bash
psql "$URL_ADMIN" -v ON_ERROR_STOP=1 -v owner_pw="'…'" -v app_pw="'…'" -f sql/vitrine-database.sql
DATABASE_URL="postgresql://vitrine_owner:…@<alias>:5432/prodigital_vitrine" npm run migrate
psql "postgresql://vitrine_owner:…@<alias>:5432/prodigital_vitrine" -v ON_ERROR_STOP=1 -f sql/site-role-grants.sql
```

### Tests

```bash
npm test                  # unitaires (contrat Atlas, matrice des statuts, jetons OIDC, fichiers)
npm run test:integration  # PostgreSQL jetable, faux Atlas fidèle au contrat, SMTP local, copie Core, CMS, admin
npm run test:atlas        # recette croisée avec le VRAI récepteur Atlas (ATLAS_REPO, défaut C:/Atlas)
```
