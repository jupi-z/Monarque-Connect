# C2 — Manifeste des routes et des preuves de policy

**État :** `IN_PROGRESS — INVENTAIRE AUTOMATISÉ COMPLET; REVUE SÉMANTIQUE ET TESTS D’ISOLATION À COMPLÉTER`
**Générateur :** `scripts/generate-access-policy-manifest.mjs`
**Artefact généré :** `Docs/164_C2_ACCESS_POLICY_MANIFEST.json`
**Base auditée :** `main@67ac3b30838c92d055397617406e9efa0d550ed8`

**Complément de preuve en cours :** une tranche E2E HTTP dédiée aux organisations est ajoutée dans `tests/e2e/phase1-http.e2e.test.ts` sur une branche basée sur `main@18fd26bfdc8189af8a769c872f6ab43960421168`. Elle vérifie l’accès anonyme refusé, l’index vide pour un utilisateur sans membership, l’impossibilité de choisir le propriétaire depuis le DTO et l’attribution du membership OWNER au principal authentifié. La preuve reste `NOT_RUN` jusqu’au résultat CI du SHA de PR; elle ne reclassifie pas les autres routes.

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
