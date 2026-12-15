# C2 — Manifeste des routes et des preuves de policy

**État :** `IN_PROGRESS — INVENTAIRE AUTOMATISÉ COMPLET; REVUE SÉMANTIQUE ET TESTS D’ISOLATION À COMPLÉTER`
**Générateur :** `scripts/generate-access-policy-manifest.mjs`
**Artefact généré :** `Docs/164_C2_ACCESS_POLICY_MANIFEST.json`
**Base auditée :** `main@67ac3b30838c92d055397617406e9efa0d550ed8` (inventaire initial)

**Compléments de preuve :** PR #336 a ajouté la preuve HTTP des refus anonymes, de l’index sans membership, du propriétaire déterminé par le principal et du refus d’un propriétaire falsifié; son CI PR [#49392016771](https://github.com/jupi-z/Monarque-Connect/actions/runs/49392016771) et sa CI post-fusion [#49394263063](https://github.com/jupi-z/Monarque-Connect/actions/runs/49394263063) ont réussi. PR #337 a vérifié les refus anonymes/mauvais destinataires d’invitation, l’absence d’adhésion créée, le masquage des profils Network pour organisation suspendue et le rejet d’un filtre booléen invalide; sa CI PR [#49397152063](https://github.com/jupi-z/Monarque-Connect/actions/runs/49397152063) a réussi sur head `4ab65f58f3edd0db97926a15053f6c4cbcb8da14`, et sa CI post-fusion [#49399489173](https://github.com/jupi-z/Monarque-Connect/actions/runs/49399489173) sur `main@81a7430a7163349886b528f24a36ab45c9931f91`. PR #338 vérifie par HTTP le refus d’une invitation cross-tenant et par PostgreSQL l’idempotence de deux acceptations simultanées; sa CI [#49403903773](https://github.com/jupi-z/Monarque-Connect/actions/runs/49403903773) a réussi sur le SHA `6d6ebab57a03aeff3580c99250f2f5c9b675d77a`. La première CI [#49401538360](https://github.com/jupi-z/Monarque-Connect/actions/runs/49401538360) a révélé puis permis de corriger une course avec le quota de membres. Ces preuves n’étendent pas la classification des autres routes.

PR #340 ajoute une preuve PostgreSQL pour `POST /auth/refresh` : deux utilisations simultanées du même jeton ne créent pas deux remplacements; le rejeu concurrent est refusé et révoque la famille selon la policy existante. La CI PR [#49421022003](https://github.com/jupi-z/Monarque-Connect/actions/runs/49421022003) a réussi sur le head `2788fd2fb0a3bdd9c9ac733cf1fc7539f49c8aa0`; sa CI post-fusion [#49422676701](https://github.com/jupi-z/Monarque-Connect/actions/runs/49422676701) a réussi sur `main@417431e85a488011191eea938e5f8d4e23cbadca`.

PR #341 ajoute les preuves PostgreSQL de portée de la déconnexion, de révocation des autres sessions après changement de mot de passe et d’absence de mutation si la réauthentification échoue. Sa CI PR [#49425781355](https://github.com/jupi-z/Monarque-Connect/actions/runs/49425781355) a réussi sur `757ef12c6eca0e70a33c31af2d34cbaa7db79505`; sa CI post-fusion [#49427585734](https://github.com/jupi-z/Monarque-Connect/actions/runs/49427585734) a réussi sur `main@4a5e38150e8376370c1f287891d08d77d29794da`. Ces contrôles ponctuels n’achèvent pas la revue des autres routes.

PR #343 ajoute un E2E HTTP PostgreSQL au contrôle plateforme de confiance réseau : les requêtes anonymes et les propriétaires tenant sont refusés, les champs d’acteur forgés sont rejetés et aucune écriture n’a lieu avant une autorisation plateforme configurée. La commande autorisée est idempotente et produit un seul audit et un seul événement Outbox. La CI [#49599385055, tentative 3](https://github.com/jupi-z/Monarque-Connect/actions/runs/49599385055) a réussi sur `736d332076babfad47c55bb3697e2664da24bf1`; cette preuve couvre cette opération uniquement et ne clôt pas la revue sémantique des routes.

## Objet

Ce manifeste est un index auditable des routes HTTP découvertes dans les contrôleurs NestJS. Il relie une route à son `operationId` OpenAPI, au fichier/classe/handler, aux gardes Nest locales, à la présence d’un paramètre `CurrentPrincipal`, aux délégations vers les services injectés et aux appels d’autorisation directement traçables dans ces services.

Il ne change aucun droit à l’exécution. Il ne constitue ni un moteur RBAC, ni une preuve que toute la chaîne d’autorisation est correcte, ni une certification de sécurité. La classification `surfaceClass` est dérivée du chemin et sert au tri; elle ne confère aucun accès.

## Couverture produite

Au commit de base audité, le générateur a produit :

| Mesure | Résultat |
|---|---:|
| Routes runtime NestJS | 249 |
| Opérations OpenAPI sans route, explicitement `not-implemented` | 12 |
| Routes avec `AuthGuard` local ou de classe | 237 |
| Routes sans `AuthGuard` local | 12 |
| Handlers avec paramètre `CurrentPrincipal` | 235 |
| Routes avec appels de policy statiquement détectés dans la chaîne liée | 229 |
| Routes sans appel détecté, avec base d’autorisation examinée manuellement | 20 |

L’absence d’un garde local ou d’un appel de policy direct n’est pas classée automatiquement comme vulnérabilité. Les routes publiques, protocoles d’authentification, webhooks limités, routes tokenisées, guards hérités au niveau classe et helpers inter-services nécessitent une lecture contextuelle. Les 12 routes sans garde local et les 20 routes sans appel statiquement détecté sont consignées individuellement. Pour ces 20 routes, `reviewedPolicyBasis` donne la base examinée et `policyAuditStatus` reste `MANUAL_BASIS_REVIEWED_NEGATIVE_TESTS_REQUIRED`; cela ne remplace pas les tests négatifs ni la revue des implémentations.

## Champs de preuve

- `method`, `path`, `operationId`, `runtimeStatus` : alignement route/OpenAPI.
- `source`, `controller`, `handler` : localisation de l’implémentation.
- `surfaceClass` : catégorie de tri non autorisante (`TENANT_API`, `PLATFORM_CONTROL_PLANE`, `PUBLIC_NETWORK`, etc.).
- `localAuthGuards`, `receivesCurrentPrincipal` : indices d’authentification visibles dans le contrôleur.
- `serviceDelegates` : appels de service résolus depuis les paramètres injectés du contrôleur.
- `observedServiceAuthorizationCalls` : expressions d’appel reconnues dans la chaîne statique de service liée, avec la méthode source. Elles exposent les arguments visibles, mais ne prouvent pas l’effet du helper ni toutes les branches d’exécution.
- `reviewedPolicyBasis` : justification concise et route-spécifique pour les 20 cas où aucun appel n’est statiquement détecté; ce champ n’accorde aucun droit.
- `policyAuditStatus` : `CALLS_OBSERVED_REQUIRES_SEMANTIC_REVIEW`, `MANUAL_BASIS_REVIEWED_NEGATIVE_TESTS_REQUIRED` ou `NO_DIRECT_CALL_FOUND_REQUIRES_TRACE`.

## Contrôle automatisé

- `npm run access-policy:generate` régénère l’artefact après examen du diff.
- `npm run access-policy:validate` échoue si l’artefact n’est pas à jour, si une route runtime manque d’opération OpenAPI, ou si une route Nest est dupliquée.
- `npm run openapi:validate` inclut cette validation afin qu’un changement de route ou handler ne puisse pas laisser silencieusement l’index obsolète.

Le script analyse les décorateurs et les références statiques. Les appels dynamiques, guards globaux non déclarés sur un contrôleur, wrappers complexes, accès par requête et politiques de propriété de ressource ne sont pas déduits automatiquement. Toute modification de chemin, délégation, permission, produit, établissement ou règle d’ownership doit être relue et les tests d’autorisation pertinents mis à jour.

## Travail qui reste bloquant avant une refonte configurable du RBAC

1. Revue service par service des 249 routes; confirmer les refus d’accès au tenant, produit et établissement concernés.
2. Compléter les tests négatifs des 20 cas à `MANUAL_BASIS_REVIEWED_NEGATIVE_TESTS_REQUIRED`, et tracer les wrappers, tokens de capacité et sérialiseurs publics dans leur contexte runtime.
3. Documenter les permissions effectives, les entitlements produits, la provenance des valeurs de scope et l’ownership/BOLA attendu par opération.
4. Ajouter ou relier des tests négatifs réels couvrant tenant A/B, établissements, produits suspendus, ressources étrangères, replays après révocation et principals non-STAFF.
5. Maintenir l’équivalence du resolver et des rôles historiques avant d’introduire des permissions composables ou une interface de gestion.

Les identités OIDC, les principals BUYER/AGENT complets et tout runtime PSP non livré restent hors du statut « opérationnel »; le manifeste ne les active pas.
