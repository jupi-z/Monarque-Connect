# Instructions pour Codex — Monarque Connect (Core unique)

Ce dépôt est le **backend canonique privé** de Monarque Connect **et** des transactions ZAMUREK. Lire ceci avant de modifier code, migrations, contrats, tarifs ou abonnements. La présence d'une documentation ne prouve pas qu'une fonctionnalité fonctionne.

## Point d'entrée actuel

1. [Plan de travail multi-dépôts et découpage des PR](Docs/CODEX_ZAMUREK_CONNECT_EXECUTION_HANDOFF.md).
2. [Matrice de preuves et tests bloquants](Docs/CODEX_ZAMUREK_CONNECT_TEST_MATRIX.md).
3. [Invariants Core B-00 à B-09](Docs/114_PHASE_10A5_BOUNDARY_INVARIANTS.md), [contrats multi-produits C1](Docs/116_C1_PRODUCT_CATALOG_AND_ENTITLEMENTS_CONTRACT.md), [règles Network/Messaging](Docs/11_NETWORK_AND_MESSAGING.md), [tarifs Connect FairScale](Docs/89_FAIRSCALE_V1_NORMATIVE_SPEC.md).
4. Côté client : [ZAMUREK PR #14](https://github.com/jupi-z/ZAMUREK/pull/14), [ADR-0026](https://github.com/jupi-z/ZAMUREK/blob/docs/adr0025-commerce-first-gated-pilot-20261122/docs/decisions/0026-zamurek-pricing-unified-identity-connect-network.md), [ADR-0027 — pack non approuvé](https://github.com/jupi-z/ZAMUREK/blob/docs/adr0025-commerce-first-gated-pilot-20261122/docs/decisions/0027-cross-product-bundle-feasibility-proposal.md). Les liens de branche restent non normatifs avant fusion : vérifier leur état GitHub et l'historique réel à chaque session.

## Décisions et frontières

- **ZAMUREK est une plateforme de boutiques en ligne omnicanales.** POS physique intégré pour adoption initiale ; un seul catalogue, stocks/transactions/ledger et identité d'organisation partagés. Aucune seconde API financière, base de données commerciale, moteur SaaS Billing, Event Fabric ou runtime d'agents.
- **Tarifs Monarque Connect en vigueur selon l'ADR du 05/12/2026 : CONNECT 0, OPERATIONS 25, BUSINESS 55, ENTERPRISE 150 USD/mois ; annuel = 12 mensualités ; aucune remise ni promotion.** La politique est publiée, mais le checkout payant et la commercialisation ne sont pas activés. Préserver les tarifs historiques des contrats et écritures existants.
- **Cible ZAMUREK ADR-0029 : Départ 19, Activité 39, Croissance 79 USD/mois/organisation, commissions numériques 3 %/2 %/1 %**. Cette cible remplace les montants historiques 7 puis 9/19/39 USD. Elle est acceptée, mais non implémentée/non commercialisable et ne doit pas être seedée ou activée avant les gates de l'ADR-0029.
- Tout marchand ZAMUREK doit pouvoir utiliser **depuis ZAMUREK** les capacités `MONARQUE_CONNECT/CONNECT` gratuites : profil réseau opt-in, discovery, connexion, inquiry et conversation sous policies. **Même `userId` / `organizationId`** ; aucune seconde inscription pour activer ultérieurement l'interface Connect. Ne jamais transformer un BUYER en STAFF ni apparier deux identités par simple adresse e-mail.
- CONNECT gratuit **n'accorde jamais** CRM, SALES générique, PURCHASES, INVENTORY admin, CASH admin ou ENTERPRISE à un marchand ZAMUREK seul. Les droits doivent rester scopes **produit + action + établissement + acteur**, non un rôle global `ALL_ACCESS`.
- La messagerie B2B demande les relations, le trust, les consentements, les contrôles d'accès et l'anti-abus prévus dans les services Core ; publication publique **désactivée par défaut**.
- Le plan ZAMUREK Croissance à 79 USD n'est pas un bundle. Aucun forfait groupé Connect × ZAMUREK ni droit `ALL_ACCESS` n'est approuvé par les ADR tarifaires actuels ; ne pas en publier ou en activer sans décision distincte.
- Monarque Auth/OIDC/SSO est une **cible non livrée** : ne pas prétendre une fédération opérationnelle. Utiliser uniquement les sessions réellement disponibles, et prouver une future transition sécurisée.
- Pas de fiscalisation DGI fictive, PSP live inventé, checkout BUYER simulé, backup/restauration prod déclarés sans preuve ou ventes offline acceptées sans protocole.
- Respecter la propriété intellectuelle et la confidentialité : **les deux dépôts sont privés**, ne jamais les rendre publics pour contourner des limitations CI ; pas de secrets, tokens ou données clients dans commits/logs.

## Procédure de livraison

- Auditer HEAD/branche/CI et état réel des PR et issues avant une modification ; préserver la compatibilité legacy `resolveEffective(organizationId)` et `/api/v1`.
- Travail par **branche dédiée → PR courte → tests PostgreSQL et E2E réels → CI effectivement exécutée → revue → fusion contrôlée** ; aucun push direct sur `main`. Si GitHub Actions échoue avant d'exécuter ses jobs, indiquer **CI BLOCKED**, sans prétendre PASS ni contourner la facturation.
- Pour un correctif Backend, vérifier `npm run lint`, `npm run typecheck`, `npm run prisma:validate`, `npm run openapi:validate`, `npm run contracts:validate`, tests unit/intégration/E2E pertinents et migrations additives quand applicables ; **consigner commandes, exit codes et logs réels**, ne jamais inventer une exécution.
- Ne pas modifier un périmètre historique clôturé sans tests de non-régression ; ne pas écraser migrations, contrats, prix versionnés ou ids historiques.
- **Sans approbation explicite supplémentaire : pas de prod, VPS/DNS, paiements réels, publication, provisionnement d'abonnements, fusion ou modification juridique/fiscale.** Les spécifications et PR de préparation peuvent être proposées.
