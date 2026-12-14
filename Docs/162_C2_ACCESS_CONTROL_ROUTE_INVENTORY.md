# C2 — Inventaire des routes et contrôles d’accès

**État : `IN_PROGRESS — CONTRAT RÉCONCILIÉ; MUTATIONS GÉNÉRIQUES OWNER BLOQUÉES; TRANSFERT EXPLICITE ET MANIFESTE DE POLICIES EN COURS`**
**Audit initial du code :** `main@4f4d384765711aba24f7141d5827b080b52f2daa`
**Base de cette mise à jour :** `main@894b828241a1652866e6bb53c07c4a65872687fb`
**Date de l’inspection :** 14 décembre 2026
**Portée :** inventaire de préparation C2/A1; aucun changement d’autorisation n’est activé par ce document.

## 1. Résultat vérifiable

L’audit initial a extrait **244 routes** NestJS des contrôleurs `src/**/**.controller.ts`; l’OpenAPI déclarait **254 opérations**. Après normalisation des paramètres (`:id` / `{id}`), il y avait **12 opérations sans route runtime** et **2 routes présentes dans le code mais absentes d’OpenAPI**. La PR de réconciliation C2 ajoute les deux opérations runtime manquantes au contrat et marque les douze opérations sans implémentation `x-runtime-status: not-implemented`, sans les présenter comme disponibles. Le contrat contient alors **256 opérations** : 244 correspondent aux routes détectées et 12 sont explicitement non implémentées.

Le contrôle `scripts/validate-route-contract.mjs`, lancé par `npm run openapi:validate`, compare désormais les méthodes et chemins des décorateurs NestJS avec OpenAPI. Il échoue si une route runtime manque au contrat, si une opération sans route n’est pas explicitement marquée non implémentée, ou si une opération runtime est marquée non implémentée. Cette extraction statique ne certifie pas à elle seule les politiques indirectes dans les services.

L’écart de représentation route/contrat est traité par le contrôle ci-dessus; les douze opérations annotées restent des contrats historiques/réservés, pas des fonctions runtime. L’extraction statique compte les routes, mais ne résout pas à elle seule les appels indirects de toutes les politiques de service. Les résultats ci-dessous sont donc un inventaire de contrôle et de lacunes, pas une certification de sécurité complète.

### Opérations déclarées dans OpenAPI sans route NestJS correspondante

| Méthode et route | `operationId` | État observé |
|---|---|---|
| `GET /network/organizations/{organizationId}/catalog` | `getPublicNetworkOrganizationCatalog` | Route publique déclarée; aucun contrôleur correspondant trouvé. Une nouvelle route publique ne doit pas être inventée pour résoudre cet écart. |
| `POST /organizations/{organizationId}/exports` | `requestOrganizationExport` | Aucun contrôleur d’export trouvé dans `src`. |
| `GET /organizations/{organizationId}/exports/{exportId}` | `getOrganizationExport` | Aucun contrôleur d’export trouvé dans `src`. |
| `GET /organizations/{organizationId}/insights/overview` | `getInsightsOverview` | Marquée dépréciée dans OpenAPI; aucun contrôleur trouvé. |
| `GET /organizations/{organizationId}/insights/alerts` | `listInsightAlerts` | Marquée dépréciée dans OpenAPI; aucun contrôleur trouvé. |
| `GET /platform/users` | `platformListUsers` | Aucun contrôleur correspondant trouvé. |
| `GET /platform/module-catalog` | `platformListModuleCatalog` | Aucun contrôleur correspondant trouvé. |
| `GET /platform/plans` | `platformListPlans` | Aucun contrôleur correspondant trouvé. |
| `POST /platform/plans` | `platformCreatePlanVersion` | Aucun contrôleur correspondant trouvé. |
| `PATCH /platform/organizations/{organizationId}/status` | `platformSetOrganizationStatus` | Aucun contrôleur correspondant trouvé. |
| `PATCH /platform/organizations/{organizationId}/subscription` | `platformSetOrganizationSubscription` | Aucun contrôleur correspondant trouvé. |
| `PATCH /platform/organizations/{organizationId}/verification` | `platformSetOrganizationVerification` | Aucun contrôleur correspondant trouvé. |

La recherche confirme que le contrôle de confiance Network actuellement livré est `PUT /platform/organizations/{organizationId}/network-trust`, protégé par `AuthGuard` puis `PlatformAuthorizationService.assertPlatformAdmin`. Il ne faut pas le confondre avec l’ancienne opération OpenAPI de vérification générique, qui n’existe pas dans les contrôleurs.

### Routes runtime ajoutées au contrat dans la PR de réconciliation

| Méthode et route | Contrôle de plateforme constaté |
|---|---|
| `PUT /platform/billing/customers/{customerId}/verification` | `platformSetBillingCustomerVerification`; `AuthGuard` et `assertPlatformAdmin` dans `PlatformBillingController`. |
| `POST /platform/billing/customers/{customerId}/organizations/{organizationId}` | `platformLinkBillingCustomerOrganization`; `AuthGuard` et `assertPlatformAdmin` dans `PlatformBillingController`. |

Ces deux routes sont des opérations de contrôle plateforme, pas des permissions de membre de tenant. Leur contrat explicite le bearer auth global, les paramètres et charges validés, les résultats et les refus usuels. Le lien de facturation ne modifie aucun membership ni droit métier.

## 2. Surfaces sans `AuthGuard` local dans le code

L’extraction a trouvé douze routes sans garde locale ou au niveau classe. Cela ne signifie pas qu’elles sont toutes vulnérables : elles se répartissent en protocoles volontairement publics et surfaces explicitement publiées.

| Surface | Comportement et vérification observés |
|---|---|
| `POST /auth/register`, `/auth/login`, `/auth/refresh` | Parcours d’authentification publics. Les opérations de compte authentifiées (`logout`, changement de mot de passe, `me`) ont un garde local. |
| `GET /health/live`, `/health/ready` | Sondes techniques publiques; `ready` vérifie la connexion DB et ne retourne qu’un état minimal. |
| `GET /billing/catalog` | Catalogue commercial public en lecture. |
| `POST /billing/providers/:provider/webhook` | Le service refuse tout fournisseur sauf `TEST` et exige `NODE_ENV=test`; aucun PSP live n’est activé par cette route. La vérification de signature actuelle est une signature de fixture de test. |
| `GET /network/organizations`, `/network/organizations/:organizationId`, `/network/organizations/:organizationId/trust` | Lecture publique conditionnée par un profil réseau `isPublic` et une organisation active. Les sérialiseurs exposent les champs explicitement publics; le trust public expose les justificatifs que le tenant a publiés. |
| `GET /public/v1/products/:productCode/organizations/:organizationId/establishments/:establishmentId/catalog/offers` et `/:offerId` | Lecture publique uniquement des publications `PUBLISHED`, établissements actifs, offres/articles/unités actifs et prix actuellement valides. `productCode` sert au choix de ressource, jamais de preuve de droit; les mutations de publication vérifient l’autorisation produit côté serveur. |

Le contrat OpenAPI a **13 opérations déclarées publiques** parce qu’il contient également le catalogue Network public non implémenté ci-dessus. Il faut distinguer ce décompte documentaire des douze routes publiques réellement trouvées dans les contrôleurs.

## 3. Contrôles de membre actuellement constatés

Les contrôles métier sont majoritairement exécutés dans les services, après `AuthGuard` au contrôleur. La règle héritée est : membership actif de l’utilisateur dans une organisation active, permission de rôle, entitlement du module, puis vérification de l’établissement et de la ressource selon l’opération.

| Famille de routes | Service propriétaire / contrôle représentatif |
|---|---|
| Organisation, établissements, membres | `OrganizationService`; autorisations `organization:*`, `establishments:*`, `memberships:write`; vérification de la relation établissement/organisation. |
| Parties, catalogue et tarification | `PartyService`, `ItemService`, `CommercialCatalogService`, services Pricing; permissions CRM/Catalog/Pricing et entitlements. Les routes utilisant `requireModule` restent Connect-only par compatibilité; les routes produit utilisent `requireModuleForProduct`. |
| CRM et ventes | Services CRM/Sales; permissions distinctes de lecture/écriture, ownership tenant des ressources et scope établissement lorsque présent. |
| Achats, stock, caisse et POS | Services propriétaires; permissions dédiées, entitlements, établissement, session/terminal et contrôles transactionnels pour les commandes POS. |
| Documents | `DocumentService`; appartenance organisationnelle, lien/ownership objet, accès au stockage et révocation. |
| Réseau | `ConnectionRequestService`, `NetworkInquiryService`, `NetworkProfileService`; permissions de domaine et appartenance tenant. La lecture publique passe par un sérialiseur séparé. |
| Messagerie | Contrôle participant utilisateur/conversation, état des deux organisations, connexion Network acceptée, entitlement des deux côtés, confiance valide de l’émetteur, blocs et limites d’abus. |
| Billing tenant | Membership et `billing:read` / `billing:write`; le produit concerne la souscription SaaS et ne confère aucun accès aux modules métier. |
| Control Plane et économie plateforme | `AuthGuard` plus `PlatformAuthorizationService.assertPlatformAdmin`, fondé sur `PLATFORM_ADMIN_USER_IDS`; ce n’est pas une permission de tenant. |

Le registre typé livré avec cet inventaire associe chaque code `Permission` historique à son code `ProductModule` lorsqu’il s’agit d’un droit métier produit, à une portée cible (`ORGANIZATION` ou `PRODUCT`), à un risque et à une sensibilité. Les permissions de gouvernance organisationnelle et de facturation SaaS n’ont pas de `ProductModule` dédié et portent donc `moduleCode: null`; elles ne sont pas artificiellement ajoutées au catalogue des modules. Le registre ne change pas le resolver, les rôles, les réponses API, les entitlements ni les autorisations à l’exécution. Les endpoints plateforme demeurent dans une frontière distincte et ne sont pas convertis en permissions tenant.

### Sémantique multi-produit actuelle

- `AuthorizationService.requireModule(...)` conserve le resolver historique Monarque Connect uniquement.
- `requireModuleForProduct(...)` valide un code produit contrôlé par le serveur et résout l’entitlement du produit demandé; le rôle historique et la portée d’établissement restent également requis.
- Les entitlements, plans et suspensions produits ne créent pas de permission membre.
- L’activation ZAMUREK n’accorde donc pas implicitement CRM, finance ou administration Monarque Connect.
- Les catégories `BUYER`, `AGENT` et `PLATFORM` ne sont pas interchangeables avec un membre `STAFF`; aucune identité publique anonyme n’est transformée en permission métier.

Ces constats ne préjugent pas du futur resolver composable : le lot A3 devra démontrer par différentiel l’équivalence des comportements historiques et le refus des combinaisons de produit/établissement non attribuées.

## 4. Écarts et conditions avant A2

| Priorité | Écart | Condition de sortie |
|---|---|---|
| Résolu dans la PR de réconciliation | 12 opérations OpenAPI sans route et 2 routes runtime absentes du contrat. | Douze opérations sont explicitement marquées `x-runtime-status: not-implemented`; les deux opérations plateforme existantes sont décrites dans OpenAPI; `openapi:validate` compare maintenant routes et opérations. Les opérations réservées ne sont pas implémentées dans cette tranche. |
| Bloquant avant A2 | Aucun mapping exhaustif et généré route → permission/service policy → produit → établissement → ownership de ressource. | Compléter le manifeste par contrôleur/opération après réconciliation OpenAPI; prouver qu’aucune route privée ne dépend uniquement du frontend ou d’un identifiant client. |
| Durci dans la PR OWNER guard; transfert toujours bloquant avant A2 | `PATCH /organizations/{organizationId}/members/{membershipId}` ne peut plus modifier le rôle ou le statut d’un membre `OWNER`, même lorsqu’un autre OWNER actif existe. | Une commande explicite de transfert/continuité OWNER, avec action explicite du propriétaire sortant et du membre destinataire, reste à définir et livrer. Le verrouillage organisationnel protège la concurrence, mais ne remplace pas le consentement au transfert. |
| À suivre | Le curseur public Network est encodé en Base64 sans MAC. | La manipulation du curseur ne change pas le filtre `isPublic` ni l’ownership; elle permet de choisir la position de pagination. Ajouter une signature comme durcissement d’intégrité si le contrat le permet, sans présenter le curseur comme un contrôle d’accès. |
| À suivre | Aucun runtime OIDC, principal BUYER complet, runtime AGENT ou fournisseur PSP live n’est prouvé par cet inventaire. | Laisser ces capacités `PLANNED`, `NOT_CONFIGURED` ou `EXTERNAL_PENDING`; les exclure des accès réellement livrés. |

## 5. Décision de séquencement

La réconciliation route/contrat est couverte par une PR C2 dédiée. La modification générique du rôle/statut `OWNER` est maintenant refusée; elle ne réalise pas un transfert. **A2 ne doit pas commencer** tant que le flux explicite de transfert `OWNER` n’a pas été livré/testé et tant que le manifeste route → policy → produit → établissement → ownership de ressource n’est pas complet.

Les prochaines PR doivent séparer :

1. la réconciliation OpenAPI/runtime avec un test d’alignement reproductible (fusionnée dans `main@2ee5f2557aa8a6940a39ce02448f8bc3e341964b`);
2. le refus des mutations génériques de rôle/statut OWNER avec test PostgreSQL concurrent (en cours dans la PR dédiée);
3. la commande et les contrôles de continuité/transfert OWNER avec tests PostgreSQL concurrents;
4. le manifeste complet des politiques d’accès et la validation des routes publiques;
5. le schéma additif des profils seulement après acceptation de ces preuves.

## 6. Références de code consultées

- `src/tenancy/authorization.service.ts`
- `src/tenancy/organization.service.ts`
- `src/tenancy/membership.dto.ts`
- `src/entitlements/platform-authorization.service.ts`
- `src/billing/billing.controller.ts` et `src/billing/billing-provider.service.ts`
- `src/network/profile.controller.ts`, `profile.service.ts`, `discovery.service.ts`, `trust.service.ts`, `messaging-policy.service.ts`
- `src/referentials/public-catalog.controller.ts` et `public-catalog.service.ts`
- `openapi/openapi.yaml`
