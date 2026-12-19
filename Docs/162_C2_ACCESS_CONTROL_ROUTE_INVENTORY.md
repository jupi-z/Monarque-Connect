# C2 — Inventaire des routes et contrôles d’accès

**État : `IN_PROGRESS — 249 ROUTES INVENTORIÉES; COUVERTURE AUTHENTIFICATION HTTP GÉNÉRIQUE EN PR #348 (CI EN ATTENTE); REVUE SÉMANTIQUE ROUTE/POLICY/OWNERSHIP EN COURS`**
**Audit initial du code :** `main@4f4d384765711aba24f7141d5827b080b52f2daa`
**Base de cette mise à jour :** `main@82d5465b61c01bcb2330cd3de187108bbd28cb50`
**Date de l’inspection :** 14 décembre 2026
**Portée :** inventaire de préparation C2/A1; aucun changement d’autorisation n’est activé par ce document.

## 1. Résultat vérifiable

L’audit initial a extrait **244 routes** NestJS des contrôleurs `src/**/**.controller.ts`; l’OpenAPI déclarait **254 opérations**. La PR #331 ajoute les deux opérations runtime manquantes au contrat et marque les douze opérations sans route `x-runtime-status: not-implemented`. La PR #333 ajoute cinq routes documentées et contrôlées par le serveur. Sur la base auditée `main@67ac3b30838c92d055397617406e9efa0d550ed8`, le contrat représente **249 routes runtime et 261 opérations documentées**, dont 12 explicitement non implémentées.

La PR d’inventaire génère [le manifeste route/handler/policy](164_C2_ACCESS_POLICY_MANIFEST.json) à partir des décorateurs NestJS, des signatures de handlers, des délégations de contrôleurs et d’OpenAPI. Il couvre les 249 routes runtime et garde les 12 opérations réservées à part. Il rapporte 237 routes avec `AuthGuard` local, 12 sans garde locale (les surfaces publiques et tokenisées documentées dans la section 2), 235 handlers recevant `CurrentPrincipal`, 229 routes avec des appels de policy statiquement détectés dans la chaîne liée et 20 routes sans appel détecté dont la base est recensée manuellement. Ces indicateurs localisent les zones à revoir; ils ne prouvent ni l’autorisation complète ni une vulnérabilité.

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
| Bloquant avant A2 | L’inventaire généré relie chaque route à son handler, à ses délégations détectables et aux appels directs de policy observables; il ne prouve pas encore pour chaque opération la policy effective, le produit, la portée établissement et l’ownership de la ressource. | Tracer les 249 opérations à travers les services/helpers et consigner leurs conditions effectives. Les 20 routes sans appel statiquement détecté portent désormais une base de revue individuelle; les tests négatifs correspondants et les autres cas où portée ou ownership restent implicites sont encore à compléter sur les frontières tenant/produit/établissement/ressource. |
| OWNER guard et workflow de transfert livrés | `PATCH /organizations/{organizationId}/members/{membershipId}` refuse les changements génériques de rôle/statut d’un OWNER. Le flux dédié exige l’initiation par le propriétaire actif et l’acceptation authentifiée du membre destinataire. | PR #333 fusionnée dans `main@8c1ac67481a74c2d25a08a09061bbc341ec57a53`; CI PR #49363181329 et CI post-fusion #49365855322 réussies sur leurs SHA exacts. Le workflow ne fournit pas de notifications ni de récupération si le propriétaire est inaccessible. |
| Validé dans l’implémentation existante — intégrité et scope du curseur public du catalogue | `PublicCatalogService` signe le payload par HMAC-SHA-256 et lie le curseur à l’organisation, au produit et à l’établissement; la vérification de signature est en temps constant. Le secret doit être configuré et faire au moins 32 octets; sans secret, la pagination échoue en `503`. | `tests/e2e/phase10a5-c7-public-catalog.e2e.test.ts` vérifie le rejet d’un payload modifié (`400`), d’un curseur réutilisé sur un autre tenant (`400`) et l’échec fermé sans secret (`503`). Cette protection d’intégrité n’est pas une autorisation d’accès. La CI C7 historique est documentée dans [Docs/142](142_C7_CLOSURE_EVIDENCE.md); la suite complète sur le `main` courant, incluant ce test, a réussi dans [CI post-fusion #49409243463](https://github.com/jupi-z/Monarque-Connect/actions/runs/49409243463) sur `899dcba488095425e9992bcda41a151a14082029`. |
| À suivre | Aucun runtime OIDC, principal BUYER complet, runtime AGENT ou fournisseur PSP live n’est prouvé par cet inventaire. | Laisser ces capacités `PLANNED`, `NOT_CONFIGURED` ou `EXTERNAL_PENDING`; les exclure des accès réellement livrés. |

## 5. Décision de séquencement

La réconciliation route/contrat, le refus des mutations génériques `OWNER`, le workflow explicite de transfert et la couverture automatisée route → handler sont livrés. **A2 ne doit pas commencer** tant que la revue sémantique route → policy effective → produit → établissement → ownership de ressource et ses tests négatifs ne sont pas complets.

Les prochaines PR doivent séparer :

1. la réconciliation OpenAPI/runtime avec contrôle reproductible (PR #331 fusionnée dans `main@2ee5f2557aa8a6940a39ce02448f8bc3e341964b`, CI post-fusion #49348361584 verte);
2. le refus des mutations génériques OWNER (PR #332 fusionnée dans `main@05045dbdabd87c692936d59cef903ab29255b6c5`, CI post-fusion #49352639203 verte);
3. le workflow explicite de transfert OWNER, avec persistance additive et tests PostgreSQL concurrents (PR #333 fusionnée dans `main@8c1ac67481a74c2d25a08a09061bbc341ec57a53`; CI PR #49363181329 et post-fusion #49365855322 réussies);
4. la revue sémantique et les tests d’isolation du manifeste généré (249 routes, dont 20 bases manuelles explicitées); le manifeste est un index de preuve et non un moteur d’autorisation;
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

## 7. Première preuve sémantique ajoutée après l’inventaire

La suite HTTP E2E `tests/e2e/phase1-http.e2e.test.ts` renforce le cas de l’index des organisations et de leur création : une requête anonyme ne peut ni créer ni lister des organisations; un utilisateur authentifié ne peut pas fournir `ownerUserId`; la création valide rattache le rôle `OWNER` actif et la portée `ALL_ESTABLISHMENTS` au `User.id` du principal authentifié; un utilisateur extérieur ne voit aucune organisation dans l’index et reçoit `403` en consultant une organisation étrangère. Les assertions portent aussi sur l’absence de création après les requêtes anonymes et falsifiées.

Cette preuve couvre ces scénarios précis dans l’E2E HTTP exécuté par CI. Elle ne clôt pas la revue sémantique des 249 routes ni les tests d’isolation des autres domaines; l’état C2 demeure `IN_PROGRESS`.

La PR #337 a ajouté les assertions E2E sur le refus d’acceptation anonyme ou par une autre adresse que celle invitée, en vérifiant que l’invitation reste en attente et qu’aucun membership n’est créé. Les tests Network vérifient aussi le masquage immédiat d’un profil et de sa confiance lorsque l’organisation est suspendue, ainsi que le rejet d’un filtre `verified` mal formé. La CI PR [#49397152063](https://github.com/jupi-z/Monarque-Connect/actions/runs/49397152063) a réussi sur le head `4ab65f58f3edd0db97926a15053f6c4cbcb8da14`; la CI post-fusion [#49399489173](https://github.com/jupi-z/Monarque-Connect/actions/runs/49399489173) a réussi sur `main@81a7430a7163349886b528f24a36ab45c9931f91`.

La première exécution de la PR #338, [CI #49401538360](https://github.com/jupi-z/Monarque-Connect/actions/runs/49401538360), a exposé un défaut réel sous concurrence : deux acceptations simultanées avec la même clé pouvaient toutes deux lire l’invitation `PENDING`; la seconde, après attente sur le verrou de capacité partagée, échouait sur le quota au lieu de rejouer le résultat créé par la première. Le service verrouille désormais la ligne de l’invitation (`SELECT ... FOR UPDATE`) avant la lecture du rejeu et les contrôles de capacité. Le test PostgreSQL couvre les deux requêtes concurrentes et exige le même membership; la CI PR [#49403903773](https://github.com/jupi-z/Monarque-Connect/actions/runs/49403903773) a réussi sur le SHA `6d6ebab57a03aeff3580c99250f2f5c9b675d77a`.

La PR #338 vérifie également par E2E HTTP qu’un utilisateur sans membership ne peut pas créer d’invitation dans l’organisation cible. Ces preuves sont limitées aux scénarios décrits et ne reclassifient pas les autres routes.

La PR #339 a corrigé le constat documentaire sur le curseur public : le HMAC et ses contrôles étaient déjà livrés; aucune modification fonctionnelle C7 n’a été apportée. La validation complète post-fusion [#49416324551](https://github.com/jupi-z/Monarque-Connect/actions/runs/49416324551) a réussi sur `main@b95831009295233c35525a0ead8ed513411d6530`.

La PR #340 renforce le renouvellement des sessions : `AuthService.refresh` verrouille la ligne de `refresh_sessions` par hash avant lecture et rotation. Son test PostgreSQL exécute deux renouvellements simultanés avec le même jeton, vérifie qu’une seule rotation est créée, que la seconde tentative est refusée selon la politique existante de détection de rejeu et que toute la famille est révoquée avec un audit correspondant. Cette politique stricte signifie qu’un rejeu réellement simultané peut invalider la session issue de la première réponse; le client doit éviter les renouvellements concurrents. La CI PR [#49421022003](https://github.com/jupi-z/Monarque-Connect/actions/runs/49421022003) a réussi sur le SHA `2788fd2fb0a3bdd9c9ac733cf1fc7539f49c8aa0`; la CI post-fusion [#49422676701](https://github.com/jupi-z/Monarque-Connect/actions/runs/49422676701) a réussi sur `main@417431e85a488011191eea938e5f8d4e23cbadca`. Aucun format de jeton ni schéma n’a changé.

La PR #341 ajoute les preuves PostgreSQL des limites de session : la déconnexion ne révoque que la session et l’utilisateur du principal; un changement de mot de passe révoque les autres sessions du même utilisateur et conserve la session courante; un mot de passe courant invalide ne modifie ni les identifiants ni les sessions. La CI PR [#49425781355](https://github.com/jupi-z/Monarque-Connect/actions/runs/49425781355) a réussi sur le SHA `757ef12c6eca0e70a33c31af2d34cbaa7db79505`; la CI post-fusion [#49427585734](https://github.com/jupi-z/Monarque-Connect/actions/runs/49427585734) a réussi sur `main@4a5e38150e8376370c1f287891d08d77d29794da`.

La PR #343 ajoute une preuve HTTP de la frontière plateforme de `PUT /platform/organizations/{organizationId}/network-trust` : requêtes anonymes, propriétaires tenant (y compris le tenant cible) et acteur falsifié sont refusés sans écriture; le principal explicitement listé dans `PLATFORM_ADMIN_USER_IDS` peut appliquer la commande et son rejeu idempotent ne double ni audit ni Outbox. La CI PR [#49599385055, tentative 3](https://github.com/jupi-z/Monarque-Connect/actions/runs/49599385055) a réussi sur `736d332076babfad47c55bb3697e2664da24bf1`. Les deux tentatives antérieures ont échoué avant exécution des étapes pour le blocage de facturation GitHub; elles ne sont pas des échecs de test.

La PR #344 ajoute une preuve HTTP sur les routes globales de facturation plateforme : les appels anonymes reçoivent `401`, les principaux tenant `403`, et l'administrateur plateforme explicitement configuré peut lire les rapports et lancer les jobs. Ces jobs utilisent la date synthétique `2000-01-01` et le fournisseur `TEST`; le test vérifie que les nombres de factures Billing et tentatives de paiement ne changent pas. La CI PR [#49611047253](https://github.com/jupi-z/Monarque-Connect/actions/runs/49611047253) a réussi sur `5e4e06f937830eee576206992173bff323f706a7`; la CI post-fusion [#49614132081](https://github.com/jupi-z/Monarque-Connect/actions/runs/49614132081) a réussi sur `main@8fc7994986322a7838fd48148207de9839027dcb`. Cette preuve ne couvre pas la revue sémantique restante des 249 routes et ne modifie pas l’état global `IN_PROGRESS`.

La PR #346 ajoute une preuve HTTP pour `GET /catalog/currencies` et `GET /catalog/measure-units` : l’accès anonyme reçoit `401`, un principal authentifié reçoit les registres versionnés, et les champs retournés sont limités au schéma de référence sans identifiants d’organisation ou d’établissement. La CI PR [#49621808925](https://github.com/jupi-z/Monarque-Connect/actions/runs/49621808925) a réussi sur `0e7266980c3cfa1dd10aee1b2e660ed44fabe627`; la CI post-fusion [#49624145857](https://github.com/jupi-z/Monarque-Connect/actions/runs/49624145857) a réussi sur `main@3d84190a111eaf9298ac57c105477bd962a56268`. Cette preuve couvre ces deux lectures partagées et ne clôt pas la revue sémantique des 249 routes.


## 8. Revue de consolidation — 19 décembre 2026

Inspection du dernier `main@ba931974b08dd9726ba96f30b80525f404a63400` et du manifeste courant `Docs/164_C2_ACCESS_POLICY_MANIFEST.json` (blob `b27dd1d5aacda66591488db223eb79f0fe862c15`).

Les décomptes du manifeste ont été rapprochés des contrôleurs et des services délégués :

| Contrôle statique de route | Résultat |
|---|---:|
| Routes NestJS runtime | 249 |
| Routes dont le chemin porte `organizationId` hors control-plane | 208 |
| Routes tenant de ce groupe avec `AuthGuard`, principal courant et appel d’autorisation détecté | 206 |
| Routes publiques Network dans ce groupe, limitées par profil explicitement public | 2 |
| Routes avec `requireModule` historique Connect | 141 |
| Routes avec `requireModuleForProduct` | 36 |
| Routes avec contrôle d’établissement détecté | 139 |
| Routes sans garde local, recensées dans la section 2 | 12 |
| Opérations OpenAPI sans route runtime, marquées `not-implemented` | 12 |

Les catégories module, produit et établissement se chevauchent; elles ne s'additionnent pas pour former un total. Les routes de gouvernance d'organisation, de facturation SaaS et de control-plane utilisent leurs politiques spécialisées, pas une permission ERP artificielle. Les deux lectures Network sans garde sont les profils publics et la confiance publiée; les requêtes filtrent un profil `isPublic` et une organisation active et utilisent des projections publiques séparées.

La PR [#348](https://github.com/jupi-z/Monarque-Connect/pull/348) ajoute une boucle E2E HTTP dérivée du manifeste courant : chaque route runtime portant `AuthGuard` est appelée sans jeton et doit répondre `401`. Elle verrouille la frontière d'authentification et l'alignement méthode/chemin; elle ne teste pas à elle seule l'autorisation d'un STAFF authentifié, le rôle, l'entitlement, la portée d'établissement ou l'ownership BOLA. Le test n'envoie aucune donnée de mutation valide, attend le refus avant le handler et réutilise le serveur E2E existant; la CI vérifiera que cette hypothèse tient sur toutes les routes protégées.

État CI observé pour le head `d4595a181b175e583cdd1d433fba5c36a5ba8725` : run Backend CI [#50494205999](https://github.com/jupi-z/Monarque-Connect/actions/runs/50494205999) terminé en échec avant qu'une étape du job ne soit créée; le job n'expose aucune étape et l'API de journaux retourne `BlobNotFound`. Ce résultat ne prouve ni un échec ni une réussite du test ajouté. La CI GitHub-hosted complète reste à exécuter sur le SHA exact.

### Traces manuelles des routes Owner Transfer

Les cinq routes dédiées de transfert d’OWNER sont volontairement hors des permissions ERP génériques. La lecture de `src/tenancy/organization.service.ts` confirme des politiques de membership et de participant spécifiques :

| Route / opération | Contrôle effectif observé |
|---|---|
| `GET /organizations/{organizationId}/owner-transfer` — `getPendingOwnerTransfer` | Membership actif obligatoire; accès réservé à OWNER ou au membre désigné comme destinataire. La requête est limitée à la même organisation, à l’état `PENDING` et à une expiration future. |
| `POST /organizations/{organizationId}/owner-transfer` — `requestOwnerTransfer` | OWNER actif obligatoire, revalidé sous verrou de l’organisation; la cible doit être un membership actif non-OWNER de la même organisation et son utilisateur actif. Motif obligatoire; audit et Outbox. |
| `POST .../{transferId}/accept` — `acceptOwnerTransfer` | Membership actif revalidé sous verrou; seul le membership destinataire peut accepter. La ligne de transfert est recherchée par `transferId + organizationId`; l’expiration et l’éligibilité de l’OWNER source sont revérifiées dans la transaction. |
| `POST .../{transferId}/cancel` — `cancelOwnerTransfer` | Seul le membership OWNER source peut annuler; transfert limité par `transferId + organizationId`, verrouillé et encore `PENDING`. |
| `POST .../{transferId}/reject` — `rejectOwnerTransfer` | Seul le membership destinataire peut rejeter; transfert limité par `transferId + organizationId`, verrouillé et encore `PENDING`. |

Les transitions concurrentes sont sérialisées par verrouillage de l’organisation et du transfert; audit et événements sont écrits avec la mutation. La couverture HTTP de la PR #333 et les refus d’acteur/destinataire consignés avec la PR #337 sont des preuves limitées à ce workflow, pas une preuve des autres routes.

### Verdict provisoire

La revue source confirme pour les routes tenant recensées la présence du garde/principal et d'une policy détectée, ou identifie explicitement les deux lectures publiques Network. Les routes sans garde local et les douze opérations contractuelles sans runtime restent séparées des routes métier protégées. Aucune permission ni route n'a été modifiée.

**C2 route review reste `IN_PROGRESS`.** La CI de la PR #348 doit réussir. La matrice sémantique route → permission effective → produit → établissement → ressource et ses preuves négatives dédiées par domaine ne sont pas encore entièrement démontrées; ce document ne les requalifie pas comme acquises. Aucun lot d'autorisation configurable/A2 ne doit commencer sur la seule base du nouveau test 401.
