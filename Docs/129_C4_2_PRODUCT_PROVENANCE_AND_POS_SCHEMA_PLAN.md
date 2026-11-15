# C4.2 — Provenance produit et schéma POS : plan et preuves de tranche

## Addendum d'état runtime — 15/11/2026

Après la fusion C4.3 PR #199, le cycle de vie runtime des terminaux et sessions est livré sur `main@4c0caad1c1317fdcc71122b691c7eed98627ff8d`; CI post-fusion [run 43673480492](https://github.com/jupi-z/Monarque-Connect/actions/runs/43673480492) réussie. La table « État runtime » plus bas est historique. La commande `ConfirmPosSale` est en cours dans la PR #200. Les premiers runs ont trouvé des problèmes de lint, typage et projection Prisma E2E; ceux-ci sont corrigés, mais leur validation sur le SHA actuel reste `NOT_RUN`. Aucune vente POS n'est déclarée acceptée avant une nouvelle CI verte.

**Statut au 15/11/2026 : C4.2a — provenance des ledgers livrée par PR #193; C4.2b.1 — terminaux, sessions et lien CashMovement livrés par PR #195; C4.2b.2 — schéma POS livré par PR #196.** PR #193 : CI [run 43650452436](https://github.com/jupi-z/Monarque-Connect/actions/runs/43650452436) réussie sur `bc773121087a205a0644e3c40bd39f0e91a76493`; CI post-fusion [run 43651147283](https://github.com/jupi-z/Monarque-Connect/actions/runs/43651147283) réussie sur `main@e6aa2a253cd3fbeebbb4e3e6ca3d21d43f0fe12a`. PR #195 : CI finale [run 43654864054](https://github.com/jupi-z/Monarque-Connect/actions/runs/43654864054) réussie sur `3b45a0b001c9b0c6855426edeb83b526d2db157e`; CI post-fusion [run 43655664637](https://github.com/jupi-z/Monarque-Connect/actions/runs/43655664637) réussie sur `main@e1eb152fed9dec28add0a6aa0e511e46c1f7c4e2`. PR #196 : code migration proof et CI complète réussis sur le SHA `79fc8f4cf81963424578fc97feb3f5d315cf4552` (run [43661999712](https://github.com/jupi-z/Monarque-Connect/actions/runs/43661999712)); CI finale PR sur `74eac1d3c6d874d46d2c4148722aa4a88b23ffe2` (run [43663263092](https://github.com/jupi-z/Monarque-Connect/actions/runs/43663263092)); fusion squash `main@965a67c0ab7b4d2e2ed4d292ab6a0b9f2ef9be4e`; CI post-fusion [run 43664061935](https://github.com/jupi-z/Monarque-Connect/actions/runs/43664061935) réussie. Les échecs antérieurs sur #196 ont révélé des fixtures qui réutilisaient ou modifiaient des écritures de ledgers; elles ont été isolées ou remplacées par des insertions invalides, sans changer les gardes métier.
**Contrat parent :** C4.1 fusionné par PR #191 au `main@dc41dd3eaa8e11ead45502ac9752b5e78c948c43`; CI post-fusion [run 43643293201](https://github.com/jupi-z/Monarque-Connect/actions/runs/43643293201) réussie.  
**Suivi :** [issue #190](https://github.com/jupi-z/Monarque-Connect/issues/190).  
**Normes :** [Docs/128](128_C4_POS_TRANSACTION_CONTRACT.md), [Docs/114](114_PHASE_10A5_BOUNDARY_INVARIANTS.md), D-02 et D-04.

Ce document précise l'ordre expand/backfill/validation de C4.2. La première tranche, C4.2a, ajoute la provenance produit aux ledgers canoniques; les modèles d'orchestration POS restent à livrer dans une tranche distincte. Il n'autorise ni une réécriture des ledgers existants, ni l'ouverture d'un second moteur de caisse, de vente ou de stock. Les structures sont additives et sont vérifiées sur CI GitHub-hosted depuis base vide et les états historiques supportés.

## 1. Propriété des données

| Donnée | Source de vérité conservée | Extension C4.2 |
|---|---|---|
| Commande et lignes | `SalesOrder`, `SalesOrderLine` | `productCode` sur l'en-tête; le détail hérite du scope par FK composite |
| Facture et lignes | `Invoice`, `InvoiceLine` | `productCode` sur l'en-tête, égal au produit de la commande lorsqu'elle en dérive |
| Paiement et reversals | `PaymentRecord` | `productCode`; `invoiceId` reste obligatoire et même produit que la facture |
| Écritures de caisse | `CashMovement` | `productCode`, session POS et vente POS optionnelles; le solde reste partagé et dérivé |
| Mouvements de stock | `InventoryMovement` | `productCode` et référence POS optionnelle; Inventory demeure l'unique ledger |
| Compte de caisse / entrepôt | `CashAccount` / `Warehouse` | Ressources physiques partagées par organisation/établissement; aucun solde par produit |
| Tiroir / poste POS | nouveaux modèles d'orchestration | terminal, session, reçu POS et correspondance des lignes; aucun nouveau ledger financier |

Les lignes Sales/Invoice héritent du `productCode` de leur agrégat parent. Les lignes POS relient chaque ligne de vente à la `PricingQuote` C3 et aux lignes canoniques Sales/Invoice; elles ne recopient pas une seconde vérité de prix. Les ventes walk-in ne créent pas de principal BUYER.

## 2. C4.2a — Attribution produit des ledgers canoniques

Ajouter un `productCode` non nul référencé à `product_catalog.code` sur :

- `sales_orders` ;
- `invoices` ;
- `payment_records` ;
- `cash_movements` ;
- `inventory_movements`.

Valeur historique et défaut de compatibilité : `MONARQUE_CONNECT`. Cette valeur correspond au seul produit qui écrivait ces agrégats jusque-là. L'`Organization.defaultCurrency`, les IDs, les montants, les numéros, les statuts, les dates et les relations historiques restent inchangés. Les nouvelles commandes doivent toujours fixer le produit explicitement côté serveur; le défaut SQL protège seulement les écrivains legacy pendant la migration.

Pour ce backfill, la migration introduit directement une colonne `NOT NULL DEFAULT 'MONARQUE_CONNECT'`. Le défaut constant attribue les lignes historiques de façon déterministe et préserve le comportement des anciens écrivains qui omettent encore ce champ. PostgreSQL 11+ applique un défaut constant sans réécrire les tuples existants; le runner CI utilise PostgreSQL 17. La compatibilité du moteur PostgreSQL d'un éventuel déploiement devra être vérifiée avant exécution. La preuve de migration crée des écritures historiques sous le schéma antérieur, applique la migration, puis vérifie leur attribution et le maintien du défaut legacy.

Après ajout des colonnes de provenance en C4.2a :

1. vérifier qu'aucun `productCode` n'est nul ou absent du registre produit ;
2. ajouter les index composites de lecture `(organization_id, product_code, establishment_id, created_at, id)` adaptés aux listes canoniques ;
3. ajouter les clés uniques composites nécessaires aux relations tenant + produit ;
4. imposer les relations de même produit `Invoice → SalesOrder`, `PaymentRecord → Invoice` et `PaymentRecord reversal → PaymentRecord` par FK composite `(id, organization_id, product_code)` ;
5. Les références POS de caisse/vente et de stock sont ajoutées dans les sous-tranches C4.2b.1/C4.2b.2, sans modifier les anciens `sourceType`, `sourceId`, `sourceLineId` ou leurs clés de déduplication.

Les noms physiques de contraintes doivent être stables et explicites. Les contraintes de clé étrangère sur des tables volumineuses doivent être ajoutées `NOT VALID`, vérifiées par requêtes anti-join, puis validées séparément. La migration ne doit pas créer d'index unique si les contrôles préalables trouvent des doublons : elle s'arrête et rapporte les lignes fautives.

## 3. C4.2b — Tables d'orchestration POS

### `PosTerminal`

Poste configuré pour une organisation, un établissement et un produit. Champs minimaux : UUID, `organizationId`, `establishmentId`, `productCode`, code/nombre descriptif, état `ACTIVE | INACTIVE`, auteur et horodatages. Unicité `(organizationId, productCode, code)`. L'identifiant du terminal n'est pas une preuve d'authentification ou de permission.

### `CashSession`

Session associant une organisation, un établissement, un produit, un terminal, un `CashAccount` partagé et un seul opérateur STAFF. Elle conserve le montant et la devise du comptage d'ouverture, l'heure d'ouverture, l'état `OPEN | CLOSED`, puis au terme le montant attendu, le comptage réel, l'écart, l'auteur et l'heure de clôture. L'ouverture ne crée aucun `CashMovement`. Les champs de clôture sont absents tant que la session est ouverte et complets lors de sa fermeture.

La base impose au plus une session ouverte à la fois par compte physique, par terminal configuré et par opérateur au sein de l'organisation. Les index uniques partiels PostgreSQL (`WHERE status = 'OPEN'`) sont créés en SQL explicite; Prisma ne prétend pas les représenter dans son schéma déclaratif. La session référence un compte de caisse du même tenant et établissement, et un terminal du même tenant, établissement et produit.

**C4.2b.1** livre `PosTerminal`, `CashSession` et `CashMovement.cashSessionId`. La session est liée au compte par tenant, établissement et devise; un mouvement rattaché doit correspondre à la même session, au même tenant, établissement, produit et compte. Les contraintes d'ouverture unique s'appliquent au tiroir, terminal et opérateur physiques, sans partition par produit. Ce sous-lot n'ajoute aucun endpoint ni commande d'ouverture/fermeture.

### `PosSale`, `PosSaleLine`, `PosSaleTender`

- `PosSale` est le reçu technique immuable d'une commande POS acceptée : tenant, établissement, produit, session, terminal, auteur, hash/clé idempotents, références uniques aux `SalesOrder`, `Invoice` et `PaymentRecord` canoniques, devise, montants tendered/appliqué/rendu et horodatage. La référence au `CashMovement` est portée par la relation nullable inverse `CashMovement.posSaleId`, afin d'éviter une FK circulaire.
- `PosSaleLine` relie une `PricingQuote` non expirée/non révoquée et son offre/article, la ligne `SalesOrderLine`, la ligne `InvoiceLine` et, si l'article est suivi, le mouvement de stock correspondant. Les références sont contraintes à partager tenant et produit. Les valeurs financières acceptées sont déjà snapshottées dans Sales/Invoice et restent expliquées par la quote C3 immuable.
- `PosSaleTender` conserve le moyen et les montants du tender. La première tranche n'accepte que `CASH`, un tender par vente et une seule devise; le modèle reste extensible sans autoriser des paiements mixtes dans le runtime V1.

**C4.2b.2** ajoute les tables de reçu POS, lignes et tender, puis `CashMovement.posSaleId` lié au même tenant/produit/session/devise et au `PaymentRecord` source exact. Des gardes PostgreSQL imposent l'égalité entre le montant appliqué et le paiement canonique, entre le tender et le reçu, puis entre le mouvement net de caisse et le montant appliqué. `InventoryMovement.posSaleLineId` est lié à une ligne du même tenant/produit, avec une écriture `SALE_OUT` négative. Ces références ne remplacent pas les sources canoniques existantes.

Les tables POS sont append-only après la confirmation transactionnelle. Les corrections et remboursements ultérieurs sont des écritures compensatoires des domaines Payment/Cash/Inventory, sans modification ou suppression du reçu POS confirmé. Les triggers d'immuabilité éventuels seront ajoutés avec la commande métier qui définit précisément quelles colonnes peuvent évoluer pendant les transitions de session; aucune transition métier ne sera cachée dans cette migration.

## 4. Contraintes relationnelles et concurrence

Les clés étrangères composites vérifient au minimum :

- chaque commande, facture, paiement et mouvement référence un produit existant ;
- la facture et le paiement correspondent au même `productCode` ;
- les `PosTerminal`, `CashSession`, `PosSale` et `PosSaleLine` sont dans le même tenant, établissement et produit ;
- la session utilise un `CashAccount` de son organisation/établissement ;
- une ligne POS référence une quote et les lignes commerciales du même tenant/produit ;
- un mouvement POS ne peut pas référencer une vente/session/ligne d'un autre tenant ou produit.

Les états et montants reçoivent des `CHECK` PostgreSQL pour interdire états inconnus, montants négatifs là où ils sont impossibles, devise différente du compte, et combinaisons incomplètes de champs d'ouverture/clôture. Les expressions décimales restent dans la précision `Decimal` existante; aucune colonne `FLOAT` n'est ajoutée.

Les index partiels sont réservés aux ressources actives et à l'unicité idempotente lorsqu'un champ nullable est en jeu. Les clés d'idempotence divergent en payload restent un conflit `409` à appliquer par les services; une contrainte seule ne remplace pas le calcul et la comparaison du hash canonique.

## 5. Séquence de migration et de récupération

Les migrations déjà fusionnées ne sont jamais modifiées.

1. **Expand + attribution historique** : ajouter les colonnes avec un défaut constant et `NOT NULL`, puis les relations Prisma; les valeurs existantes sont attribuées à `MONARQUE_CONNECT` sans changement d'identifiant ni de contenu financier.
2. **Compatibilité** : conserver les réponses et filtres des API actuelles; le défaut SQL protège les écrivains legacy. Toute nouvelle commande produit devra prendre le produit d'un contexte serveur autorisé.
3. **Contraintes** : ajouter les FKs `NOT VALID`, index et clés uniques composites; vérifier les anti-joins sur les lignes historiques puis valider chaque contrainte.
4. **Contract différé** : ne retirer aucun défaut ni chemin historique dans C4.2a. Toute évolution future supprimant ce défaut devra prouver que les écrivains legacy sont retirés et être livrée dans une migration additive séparée.

Les tables d'orchestration vides peuvent être créées dans une migration distincte de l'attribution des ledgers afin de réduire le risque et de faciliter le rollback applicatif. Si un backfill ou une validation échoue, la migration s'arrête avant l'étape destructive (aucune étape destructive n'est prévue). Les corrections se font par reprise idempotente ou forward-fix; il n'y a pas de rollback de données.

## 6. Preuves exigées pour les tranches C4.2

- **C4.2a, PR #193 :** `prisma validate` et génération ; migration depuis une base vide ; upgrade de la baseline historique supportée ;
- test PostgreSQL prouvant le backfill `MONARQUE_CONNECT` sur des ordres, factures, paiements, cash et mouvements de stock existants ;
- insertion de produit inconnu rejetée par FK ; divergence produit facture/commande et paiement/facture rejetée ; IDs, montants, devise et réponses legacy inchangés ;
- **C4.2b.1, PR #195 :** refus PostgreSQL des sessions ouvertes en doublon par compte/terminal/opérateur, des liens session/terminal/produit/devise incompatibles et du rattachement CashMovement invalide; CI PR et post-fusion réussies (runs #43654864054 et #43655664637) ;
- **C4.2b.2, PR #196 :** insertion PostgreSQL d'un graphe POS valide, puis refus des liens inter-tenant/inter-produit, des montants tender/paiement/caisse divergents, des doublons de tender, des liens CashMovement session/devise/source hors scope et des liens InventoryMovement vers une autre ligne/produit ; migrations depuis base vide et upgrades historiques vérifiés par CI #43661999712 sur le SHA `79fc8f4cf81963424578fc97feb3f5d315cf4552` ;
- tests de reprise des backfills, index et contraintes, plus intégrité Outbox/audit historiques ;
- contrats OpenAPI historiques, tests Sales/Cash/Inventory/Billing et tests de scope C1/C2 ;
- CI GitHub-hosted complète sur chaque PR puis sur le commit fusionné. Pour C4.2a, la CI PR et la CI post-fusion sont vertes (runs #43650452436 et #43651147283).

Les migrations C4.2 ne prouvent ni une transaction POS de bout en bout ni la clôture de caisse fonctionnelle. Celles-ci restent C4.3/C4.4. Aucun résultat de migration de production n'est déclaré.

## 7. État de preuve

| Élément | État |
|---|---|
| C4.1 contrat et OpenAPI proposée | FROZEN; PR #191 et CI post-fusion vérifiées |
| C4.2a — provenance produit des cinq ledgers | LIVRÉ par PR #193, merge `e6aa2a253cd3fbeebbb4e3e6ca3d21d43f0fe12a`; CI PR et post-merge réussies |
| Plan des modèles/contraintes POS C4.2b | DÉFINI dans ce document |
| C4.2b.1 — Terminaux, sessions et scope CashMovement | LIVRÉ par PR #195; head `3b45a0b001c9b0c6855426edeb83b526d2db157e`; merge `e1eb152fed9dec28add0a6aa0e511e46c1f7c4e2`; CI PR #43654864054 et post-fusion #43655664637 réussies |
| C4.2b.2 — Reçu POS, lignes, tenders et scope Inventory | LIVRÉ par PR #196; head `74eac1d3c6d874d46d2c4148722aa4a88b23ffe2`; merge `965a67c0ab7b4d2e2ed4d292ab6a0b9f2ef9be4e`; CI PR #43663263092 et post-fusion #43664061935 réussies |
| Services runtime POS | NOT STARTED |
| Tests PostgreSQL POS C4.2b | Réussis sur PR et main via les runs #43663263092 et #43664061935; la migration proof détaillée et le graphe POS synthétique ont également réussi dans #43661999712 |
| Paiement PSP réel, fiscalité officielle, production | NON CONFIGURÉS / GATES EXTERNES |
