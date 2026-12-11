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
- **Tarifs Connect acceptés : 0/25/55/150 USD/mois** pour CONNECT/OPERATIONS/BUSINESS/ENTERPRISE, annuel x12, sans remises/promotions ; checkout payant non activé. Voir l'ADR Core du 05/12/2026.
- **Cible ZAMUREK ADR-0029 : 19/39/79 USD/mois**, commissions numériques 3/2/1 %, statut `PENDING` et commercialisation interdite jusqu'aux gates. Ces tarifs remplacent les historiques 7 et 9/19/39.
- Le forfait ZAMUREK Croissance à 79 USD n'est pas le pack Connect+ZAMUREK. Aucun bundle ou `ALL_ACCESS` actif n'est approuvé par cette cible tarifaire ; ne pas donner accès aux futurs produits ou à l'IA illimitée.

## Ordre des lots (PR indépendantes, revue à chaque transition)

| Ordre | Dépôt | Travail minimal et issue | Dépendance/gate |
|---|---|---|---|
| **G0 / état réel** | Deux dépôts | Relire HEAD, PR #253, Z #11/#12/#14 et tests, identifier contrats/permissions, consigner les écarts sans marquer de progrès non prouvé | Aucun changement métier avant inventaire ; ne pas fusionner sans CI |
| **G1 / quotas tenancy** | **Core — IMPLEMENTED, vérifier sur SHA courant avant reprise** | La PR #303 implémente les plafonds partagés depuis les capacités effectives par produit, sans addition ; verrou PostgreSQL pour créations d'établissement, invitations, réactivations et changements d'abonnement. Ne pas reprendre l'ancien diagnostic comme une lacune actuelle. Refaire les tests uniquement si le SHA, le schéma ou la politique ont changé. | Les références actuelles sont les capacités de l'ADR du 05/12/2026 ; la règle est le maximum configuré, jamais la somme. Voir [Docs/158](158_CONNECT_COMMERCIAL_TARIFF_V2_PROGRESS.md) et [CI PR #303](https://github.com/jupi-z/Monarque-Connect/actions/runs/47724018694). |
| **G2 / provisioning et droits** | **Core + ZAMUREK** | Garantir `MONARQUE_CONNECT/CONNECT` gratuit et `ZAMUREK` pour **même organizationId/userId** en onboarding depuis n'importe quelle app ; valider l'idempotence, les comptes existants, l'absence de fusion automatique d'identités et l'absence de droits payants implicites. L'intégration SSO et l'onboarding cross-app restent à prouver séparément. | Contrats C1/C2 et ADR-0029 ; résolutions produit indépendantes. |
| **G3 / façade réseau contractuelle** | **Core** | Vérifier/documenter routes actuelles profil/discovery/connection/inquiry/messaging et leur mapping autorisation ; ajouter une façade strictement nécessaire uniquement si client ZAMUREK ne peut consommer les routes existantes ; versionner OpenAPI/SDK, tests STAFF/cross-tenant/trust/blocklist/opt-in | Ne pas créer un second service Network dans Z ; [Z #18](https://github.com/jupi-z/ZAMUREK/issues/18) |
| **G4 / expérience réseau** | **ZAMUREK** | Écrans intégrés dans app marchand : profil opt-in, découverte, connexions, demandes, conversations existantes et erreurs/états de confiance ; consommateur de Core par SDK versionné et session STAFF. **Aucun lien imposant l'interface Connect** | Revue PR Z #11/#12, contrat G3 |
| **G5 / accès facultatif app Connect** | **Core + applications** | Concevoir et tester sélection d'organisation et activation de préférence d'interface Connect ; sessions sécurisées/SSO futur, `issuer+subject` si IdP intégré ; pas de compte ou org dupliqués et retour possible à ZAMUREK | SSO `NOT_DELIVERED` tant que flux réel et tests device non prouvés |
| **G6 / commerce online+POS** | **Core + ZAMUREK** | Réparer droits de consommation stock POS [Core #254](https://github.com/jupi-z/Monarque-Connect/issues/254). Conserver checkout BUYER et paiements tiers comme gates distincts [Core #228](https://github.com/jupi-z/Monarque-Connect/issues/228). Assurer catalog/stock/commande communs, tests cash POS réel et checkout acheteur quand disponible | ZAMUREK e-commerce comme produit principal, POS n'est pas preuve d'achats en ligne |
| **G7 / tarification ZAMUREK** | **ZAMUREK + Core selon responsabilités** | L'ADR-0029 approuve une cible 19/39/79 USD/mois et commissions numériques 3 %/2 %/1 %, mais marque la mise en œuvre `PENDING` et la commercialisation non autorisée. Implémenter seulement dans une tranche autorisée, avec coûts, contrats, quotas, calculs, rapprochement et gates validés ; aucun PSP live dans ce handoff. | **Ne pas seed, activer, facturer ou annoncer** ces plans/commissions tant que l'ADR-0029 et ses gates ne sont pas satisfaits. |
| **G8 / bundle multi-produit** | **Étude uniquement** | Le forfait ZAMUREK Croissance à 79 USD est un plan ZAMUREK, pas un bundle. Tout bundle Connect × ZAMUREK ou accès `ALL_ACCESS` reste distinct et non approuvé ; conserver [Core #258](https://github.com/jupi-z/Monarque-Connect/issues/258) comme étude si elle reste ouverte. | **AUCUNE offre groupée ou extension `ALL_ACCESS`** sans décision écrite séparée ; ne pas confondre avec les 79 USD du plan ZAMUREK. |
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

> Lis AGENTS.md et Docs/CODEX_ZAMUREK_CONNECT_EXECUTION_HANDOFF.md. Inspecte HEAD, les PR Core #253, ZAMUREK #11/#12/#14, #21 et issues Core #254/#258/#259. G1 quotas partagés a été livré par Core PR #303 : vérifie sa présence sur le main courant au lieu de le réimplémenter. Commence par auditer les écarts non livrés de l'ADR-0029 ZAMUREK (cible 19/39/79 USD, commissions 3/2/1 %, statut PENDING), les contrats et les permissions. Ne seed/active aucun plan ni commission, ne configure pas de PSP, et ne déploie rien. Propose une tranche nouvelle uniquement après inventaire des coûts et preuves requises. Si CI ne lance pas de jobs, signale `CI_BLOCKED` et ne présente pas les tests locaux comme un PASS CI.
