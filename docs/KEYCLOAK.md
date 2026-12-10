# Keycloak — clients de la Vitrine (realm `prodigital`)

Émetteur : `https://auth.pro-digital.net/realms/prodigital`. Aucun autre système d'authentification n'existe dans la
Vitrine : `/admin` se connecte à Keycloak (code d'autorisation + PKCE), le backend vérifie chaque jeton localement
(signature JWKS, émetteur, audience, expiration, organisation, rôles).

## Pourquoi deux clients

| Client | Responsabilité | Utilisé par |
|---|---|---|
| `vitrine-admin` | **Ressource** : définit les rôles de l'API d'administration de la Vitrine et l'audience attendue par le backend (`aud = vitrine-admin`). Aucun flux de connexion. | le backend Vitrine (vérification), Studio et `/admin` (jetons qui le ciblent) |
| `vitrine-site` | **Connexion** de l'interface `/admin` : client public de navigateur (PKCE, sans secret), adresses de retour du site. | l'interface `/admin` |

Un seul client suffirait si seule `/admin` appelait l'API. Mais Studio (Site Manager) appelle la même API avec ses propres
jetons : séparer la ressource (`vitrine-admin`) des clients de connexion (`vitrine-site`, client Studio) permet aux deux
interfaces de partager **les mêmes rôles et la même audience**, sans donner à Studio les adresses de retour du site ni
l'inverse. Chaque rôle est ainsi attribué une seule fois à une personne, quelle que soit l'interface utilisée.

## 1. Client `vitrine-admin` (ressource)

| Paramètre | Valeur |
|---|---|
| Client type | OpenID Connect |
| Client ID | `vitrine-admin` |
| Client authentication | Off |
| Authentication flows | **tout décoché** (Standard flow, Direct access grants, Implicit, Service accounts, Device) |
| Rôles du client (onglet *Roles*) | `cms.read`, `cms.write`, `cms.publish`, `requests.read`, `requests.retry` |

Permissions correspondantes :

| Rôle | Autorise |
|---|---|
| `cms.read` | consulter contenus, médias, versions, statistiques, audits SEO, tableau de bord |
| `cms.write` | enregistrer brouillons, créer, ordonner, archiver, importer des médias, lancer un audit SEO |
| `cms.publish` | publier, retirer du site, restaurer une version |
| `requests.read` | consulter les demandes de contact et la supervision des transmissions |
| `requests.retry` | relancer une transmission en échec (sans doublon côté Atlas) |

## 2. Client `vitrine-site` (connexion de /admin)

| Paramètre | Valeur |
|---|---|
| Client type | OpenID Connect |
| Client ID | `vitrine-site` |
| Client authentication | **Off** (client public) |
| Standard flow | **On** ; Direct access grants, Implicit, Service accounts, Device : Off |
| PKCE (*Advanced › Proof Key for Code Exchange Code Challenge Method*) | **S256** |
| Root URL / Home URL | `https://pro-digital.net/admin` |
| Valid redirect URIs | `https://pro-digital.net/admin/callback` · `http://localhost:8088/admin/callback` |
| Valid post logout redirect URIs | `https://pro-digital.net/admin` · `http://localhost:8088/admin` |
| Web origins | `https://pro-digital.net` · `http://localhost:8088` |
| Front channel logout | On (valeur par défaut) |

`www.pro-digital.net` redirige vers `pro-digital.net` (nginx) : aucune adresse `www` n'est nécessaire.
Les adresses `localhost:8088` servent au poste de développement (`npm run dev`) ; elles ne donnent aucun accès sans un
compte du realm portant les rôles.

**Portée dédiée** (*Client scopes › vitrine-site-dedicated › Add mapper › By configuration*) :

| Mapper | Paramètres |
|---|---|
| **Audience** | Included Client Audience : `vitrine-admin` · Add to access token : On · Add to ID token : Off |
| **Hardcoded claim** | Token Claim Name : `organization` · Claim value : `prodigital` · JSON type : String · Add to access token : On |

Rôles dans le jeton : laisser la portée par défaut `roles` (mapper *client roles* → `resource_access`). Recommandé :
*Client scopes › vitrine-site-dedicated › Scope* : **Full scope allowed : Off**, puis ajouter les 5 rôles du client
`vitrine-admin` (le jeton ne porte alors que les rôles utiles à la Vitrine).

Si le Site Manager de Studio appelle aussi la Vitrine : mêmes mappers (Audience `vitrine-admin`, `organization`) sur la
portée dédiée du client de Studio. Vérifier ensuite que Core accepte toujours les jetons de Studio (audience multiple).

## 3. Attribution des rôles

Créer un groupe par usage (recommandé) et y ajouter les comptes :

| Groupe | Rôles du client `vitrine-admin` |
|---|---|
| Vitrine — Administration | les 5 rôles |
| Vitrine — Rédaction | `cms.read`, `cms.write` |
| Vitrine — Relation client | `requests.read`, `requests.retry` |

Compte initial : `contact@pro-digital.net` (e-mail vérifié) dans « Vitrine — Administration ».

## 4. Variables du backend Vitrine

```
ADMIN_OIDC_ISSUER=https://auth.pro-digital.net/realms/prodigital
ADMIN_OIDC_AUDIENCE=vitrine-admin
ADMIN_OIDC_CLIENT_ID=vitrine-site
ADMIN_OIDC_ORG_CLAIM=organization          # valeur par défaut
# ADMIN_OIDC_JWKS_URL : facultatif (découverte automatique)
```

En local, ces valeurs sont déjà dans `.local/dev.env`. La CSP de `/admin` autorise `https://auth.pro-digital.net`
(`frontend/nginx/admin-security-headers.conf`) ; un autre émetteur demanderait d'y changer l'adresse.

## 5. Validation

1. Découverte : `curl -s https://auth.pro-digital.net/realms/prodigital/.well-known/openid-configuration` → 200.
2. Poste local : `npm run dev`, ouvrir `http://localhost:8088/admin` → « Se connecter » → page Keycloak → retour sur le
   tableau de bord avec le nom du compte en bas du menu.
3. `http://localhost:8088/admin` › outils du navigateur › `sessionStorage["pdv.admin.session"].access` : le jeton décodé
   contient `"aud"` incluant `vitrine-admin`, `"organization":"prodigital"` et
   `"resource_access":{"vitrine-admin":{"roles":[…]}}`. L'écran « Accès refusé » indique un rôle ou une revendication
   manquants (le message du backend précise lequel).
4. Compte sans rôle : « Accès refusé » ; compte « Rédaction » : pas de bouton « Publier », menu Demandes absent.
5. « Se déconnecter » : retour à l'écran de connexion, session Keycloak fermée.
6. Production (après déploiement) : mêmes étapes sur `https://pro-digital.net/admin`.

Les étapes 2 à 5 sont couvertes automatiquement par le banc `npm --prefix backend/contact-api run test:admin`
(fournisseur OIDC de test conforme) ; seule la configuration réelle du realm reste à valider.
