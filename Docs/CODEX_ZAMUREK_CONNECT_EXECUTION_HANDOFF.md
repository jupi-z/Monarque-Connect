# Codex — Plan d'exécution contrôlé Connect × ZAMUREK (22/11/2026)

**Destination : dépôt privé Monarque Connect.** Ne pas exécuter la totalité du plan dans une PR. **Statut : consignes de préparation approuvées ; implementation/runtime et lancement commercial toujours à prouver.**

## Début de chaque session (vérification nécessaire)

```sh
git status --short
git branch --show-current
git rev-parse HEAD
git log -1 --oneline
node --version
npm --version
```

1. Confirmer accès aux deux dépôts privés et leurs SHA (aucun clone d'un faux dépôt public). Consulter les PR Core [#253 ADR-040](https://github.com/jupi-z/Monarque-Connect/pull/253), ZAMUREK [#14 ADR-0025/26/27](https://github.com/jupi-z/ZAMUREK/pull/14), [#11 fondations](https://github.com/jupi-z/ZAMUREK/pull/11), [#12 client surface](https://github.com/jupi-z/ZAMUREK/pull/12). **Leur état doit être relu : ouvertes au moment de la préparation, non présumées fusionnées.**
2. Lire [B-01/B-02/B-06](114_PHASE_10A5_BOUNDARY_INVARIANTS.md), [contrat C1](116_C1_PRODUCT_CATALOG_AND_ENTITLEMENTS_CONTRACT.md), [règles Network](11_NETWORK_AND_MESSAGING.md), [spécification Messaging](86_PHASE9_MESSAGING_B2B_EXECUTION_SPEC.md) et [preuve Phase 9](87_PHASE_9_STATUS.md).
3. Lire dans ZAMUREK : [ADR-0026 (accepté pour cadrage)](https://github.com/jupi-z/ZAMUREK/blob/docs/adr0025-commerce-first-gated-pilot-20261122/docs/decisions/0026-zamurek-pricing-unified-identity-connect-network.md), [ADR-0027 (non adopté)](https://github.com/jupi-z/ZAMUREK/blob/docs/adr0025-commerce-first-gated-pilot-20261122/docs/decisions/0027-cross-product-bundle-feasibility-proposal.md) et le [handoff client Codex](https://github.com/jupi-z/ZAMUREK/blob/docs/adr0025-commerce-first-gated-pilot-20261122/docs/v1/CODEX-HANDOFF.md). Utiliser les chemins `main` après fusion vérifiée, jamais comme hypothèse.
4. Cartographier l'OpenAPI effectivement livrée `openapi/openapi.yaml` et les endpoints `/api/v1` ; distinguer « documenté », « backend testé », « bout en bout client testé », « exploitation autorisée ». Historique C7 public catalog ≠ checkout BUYER ; Monarque Auth OIDC non livré ; CI historique ≠ nouvelle CI.

## Décisions immuables à respecter

- **ZAMUREK est une boutique en ligne omnicanale ; le POS est un canal et un levier d'adoption**, jamais un produit séparé. 43 exigences V1/huit verticales conservées ; pilote commerce limité `NOT_AUTHORIZED` tant que gates non satisfaits.
- Une unique identité Core (`userId`), une unique entreprise (`organizationId`) et des établissements Core partagés. Pas de double compte, pas de matching par e-mail, pas de duplication de catalogue/stock/commandes/finance/Billing/agents.
- Le réseau `MONARQUE_CONNECT/CONNECT` à **0 USD** doit être utilisable **dans ZAMUREK sans ouvrir l'interface Connect** : profil PUBLIC uniquement opt-in, découverte, connexion/inquiry/messaging soumis à permission, trust `VERIFIED`, relation `ACCEPTED` et anti-abus selon opération.
- « Activer mon espace Connect » signifie exposer l'UX Connect avec l'identité existante ; cela **n'active pas un compte ni une souscription payante**. Une session inter-application ne devient SSO que si un protocole sûr est implémenté et testé. Ne pas prétendre que l'IdP Monarque Auth est déjà opérationnel.
- **Tarifs de base ZAMUREK approuvés : Départ 9, Activité 19, Croissance 39 USD/mois/organisation** ; tarifs historiques Connect inchangés (CONNECT 0, OPERATIONS 15, BUSINESS 45, ENTERPRISE 180). Quotas finaux, taxes, devises et consentement commercial restent à valider **avant seed de versions commerciales actives/factures**. L'ancien 7 USD est rejeté.
- Le pack **Business+Croissance à 79 USD est une hypothèse NON APPROUVÉE** ([issue #258](https://github.com/jupi-z/Monarque-Connect/issues/258)); aucune API `ALL_ACCESS`, prix de bundle ni remise actives. Ne pas promettre accès à tous les futurs produits ou IA illimitée.

## Ordre des lots (PR indépendantes, revue à chaque transition)

| Ordre | Dépôt | Travail minimal et issue | Dépendance/gate |
|---|---|---|---|
| **G0 / état réel** | Deux dépôts | Relire HEAD, PR #253, Z #11/#12/#14 et tests, identifier contrats/permissions, consigner les écarts sans marquer de progrès non prouvé | Aucun changement métier avant inventaire ; ne pas fusionner sans CI |
| **G1 / quotas tenancy** | **Core** | Corriger [#259](https://github.com/jupi-z/Monarque-Connect/issues/259) : `OrganizationService.createEstablishment`, `InvitationService.accept` et toutes les voies d'incrément/decrément utilisent encore le quota legacy CONNECT ; définir explicitement une **capacité de ressources partagées** couvrant ZAMUREK sans déverrouiller Network/ERP ; tests concurrence, downgrade | Les quotas `CONNECT` seuls (1 établissement / 5 membres) ne doivent plus bloquer des ressources incluses dans ZAMUREK payant |
| **G2 / provisioning et droits** | **Core** | Garantir `MONARQUE_CONNECT/CONNECT` gratuit et `ZAMUREK` pour **même organizationId/userId** en onboarding depuis n'importe quelle app ; migrer/sécuriser organisations existantes ; idempotence, aucune fusion automatique d'identités et aucun droit payé accidentel | [#259](https://github.com/jupi-z/Monarque-Connect/issues/259) et contrats C1 ; produits à résolutions indépendantes |
| **G3 / façade réseau contractuelle** | **Core** | Vérifier/documenter routes actuelles profil/discovery/connection/inquiry/messaging et leur mapping autorisation ; ajouter une façade strictement nécessaire uniquement si client ZAMUREK ne peut consommer les routes existantes ; versionner OpenAPI/SDK, tests STAFF/cross-tenant/trust/blocklist/opt-in | Ne pas créer un second service Network dans Z ; [Z #18](https://github.com/jupi-z/ZAMUREK/issues/18) |
| **G4 / expérience réseau** | **ZAMUREK** | Écrans intégrés dans app marchand : profil opt-in, découverte, connexions, demandes, conversations existantes et erreurs/états de confiance ; consommateur de Core par SDK versionné et session STAFF. **Aucun lien imposant l'interface Connect** | Revue PR Z #11/#12, contrat G3 |
| **G5 / accès facultatif app Connect** | **Core + applications** | Concevoir et tester sélection d'organisation et activation de préférence d'interface Connect ; sessions sécurisées/SSO futur, `issuer+subject` si IdP intégré ; pas de compte ou org dupliqués et retour possible à ZAMUREK | SSO `NOT_DELIVERED` tant que flux réel et tests device non prouvés |
| **G6 / commerce online+POS** | **Core + ZAMUREK** | Réparer droits de consommation stock POS [Core #254](https://github.com/jupi-z/Monarque-Connect/issues/254). Conserver checkout BUYER et paiements tiers comme gates distincts [Core #228](https://github.com/jupi-z/Monarque-Connect/issues/228). Assurer catalog/stock/commande communs, tests cash POS réel et checkout acheteur quand disponible | ZAMUREK e-commerce comme produit principal, POS n'est pas preuve d'achats en ligne |
| **G7 / tarification préparatoire** | **Core** | Préparer contrats, migration/seed **non actifs** uniquement après arbitrage des quotas et politique commerciale ; vérifier `productCode`, versionnement immutable, consentements, paiement en CDF/taxe et séparation FairScale | **Ne pas activer**, même avec 9/19/39 approuvés, sans gates légaux/financiers et go/no-go signé |
| **G8 / pack éventuel** | **Core (étude uniquement)** | Mesurer coût marginal, cannibalisation, support, clients payant déjà les deux produits ; [#258](https://github.com/jupi-z/Monarque-Connect/issues/258), ADR-0027 ; proposer nouvelle décision si justifiée | **AUCUNE IMPLÉMENTATION/SEED** du 79 USD avant nouvelle approbation explicite |
| **G9 / validation release** | Deux dépôts + exploitation | Exécuter la [matrice de tests](CODEX_ZAMUREK_CONNECT_TEST_MATRIX.md) sur bases PostgreSQL distinctes de tests, 2 organisations/2 établissements, devices Android/Windows réels, printer si promis, sauvegarde hors VPS + restauration, légalité/fiscalité RDC, charge ; produire go/no-go | `BLOCKED/NOT_RUN/EXTERNAL_PENDING` ≠ `PASS`. Aucun encaissement sans autorisation |

**Ordre efficace** : le G4 peut préparer des maquettes/SDK sans bloqueur mais pas prétendre une intégration E2E ; G5 (SSO) peut être livrée plus tard que G4. G8 n'est **pas** une dépendance de G4/G6/G7.

## Résolution du blocage G1 : choix technique à évaluer, non imposé

Le Core stocke déjà les quotas par `productCode` ([`src/entitlements/quota.service.ts`](../src/entitlements/quota.service.ts)), mais les mutations de Tenancy consomment la valeur legacy sans produit ([`src/tenancy/organization.service.ts`](../src/tenancy/organization.service.ts), [`src/tenancy/invitation.service.ts`](../src/tenancy/invitation.service.ts)). Ne pas régler cela en attribuant `CONNECT/BUSINESS` ou `ENTERPRISE` automatiquement.

Comparer **capacité globale de ressources partagées = maximum contractuel des capacités autorisées et actives**, **capacité affectée par produit**, et **quota global indépendant** avant de choisir. **Ne pas additionner** deux quotas pour créer artificiellement des sites/membres ; ne pas compter deux fois une même ressource. Un membre Zamurek supplémentaire **ne reçoit pas implicitement un siège de messagerie Network** si CONNECT gratuit conserve un plafond propre de cinq utilisateurs : définir cette sémantique et tester la séparation des droits. En downgrade, préserver historiques, bloquer nouvelles créations excédentaires et documenter les fonctions disponibles ; ne jamais supprimer arbitrairement établissements/membres.

## Commandes et preuves minimales

```sh
npm ci
npm run lint
npm run typecheck
npm run prisma:validate
npm run openapi:validate
npm run contracts:validate
npm run test:unit
npm run test:integration
npm run test:e2e
npm run build
```

Les commandes d'intégration/E2E exigent environnement et PostgreSQL réellement configurés ; renseigner le moteur, variables d'essai sans secrets dans les logs, sortie, SHA, run CI, fixtures et limites. Prendre comme source le `package.json` en cours, pas cette liste si les scripts ont évolué. Modifications Prisma : migrations additives et preuve de base vide+upgrade, jamais édition d'une migration historique.

Une **PR pour un seul lot** ; ouvrir un ticket pour tout blocage imprévu. Avant la fusion, rechercher toute contradiction avec [ADR-040 PR #253](https://github.com/jupi-z/Monarque-Connect/pull/253). Ne pas merger de force et ne jamais rendre les dépôts publics pour débloquer GitHub Actions.

## Première commande de Codex (dans le dépôt Core)

> Lis AGENTS.md et Docs/CODEX_ZAMUREK_CONNECT_EXECUTION_HANDOFF.md. Inspecte HEAD, les PR Core #253, ZAMUREK #11/#12/#14, et issues Core #254/#258/#259, ZAMUREK #18. Cartographie les consommateurs des quotas MAX_USERS/MAX_ESTABLISHMENTS et l'entitlement CONNECT gratuit par produit. Propose d'abord un rapport de différences + tests reproduisant le blocage #259 sur PostgreSQL réel (sans modifier main ni le billing). Ensuite implémente **uniquement G1** dans une branche dédiée, avec migration additive si nécessaire, E2E cross-product, non-régression des plans Connect existants, logs et PR. Ne traite pas le pack à 79 USD, ne seede pas les plans Zamurek commerciaux et ne déploie rien. Si CI ne lance pas de jobs, signale `CI_BLOCKED` et fournis le résultat réel des tests locaux sans les assimiler à un PASS CI.
