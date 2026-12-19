# ADR-040 — Frontières évolutives Connect × ZAMUREK

**Statut : PROPOSÉ — revue et décision requises avant fusion.**  
**Date : 22/11/2026.**  
**Portée : architecture et contrats, aucun déploiement, migration ni activation produit.**

## Contexte et décision

Cette proposition **complète** [ADR-039](104_ADR_039_SHARED_COMMERCE_CORE_ZAMUREK.md) et [les invariants B-00–B-09](114_PHASE_10A5_BOUNDARY_INVARIANTS.md), sans les remplacer. Le Core transactionnel NestJS/Prisma/PostgreSQL demeure l'unique source canonique pour `SalesOrder`, `Invoice`, `PaymentRecord`, `CashMovement`, `InventoryMovement`, catalogue commercial, prix, tenancy, entitlement et Outbox. ZAMUREK conserve ses canaux, expériences, profils et règles métiers spécialisés. **Aucune seconde comptabilité ni seconde base maîtresse de commandes.**

Adopter **un monolithe modulaire à ports métier explicites**, des façades HTTP par acteur et des traitements de lecture/asynchrones séparables, plutôt qu'un deuxième ERP ou des microservices anticipés.

### Responsabilités et règles d'accès

| Frontière | Propriétaire logique | Règle |
|---|---|---|
| Identité métier, tenants, établissements, membership, droits et entitlements | Core | `organizationId`, `establishmentId`, `productCode`, acteur, propriété objet : tous validés serveur ; session authentifiée ≠ permission |
| Catalogue de référence, offre, prix accepté, FX, taxes et quote | Core | Snapshots de prix déterministes ; un seul catalogue canonique, sans montant client faisant autorité |
| Commande, facture interne, paiement, caisse, stock, remboursement, audit et Outbox | Core | Command handler propriétaire de la transaction ; aucune écriture directe depuis une verticale dans les tables d'un autre domaine |
| Restaurant/cuisine, réservation, salon, réparation, venue | Modules sectoriels dans le runtime Core pour invariants transactionnels | Tables et services spécialisés avec ports typés ; pas d'accès Prisma cross-domain, ni ledger secondaire |
| Apps Android/Windows, impression appareil, ergonomie et marque | Dépôt ZAMUREK | API versionnées, aucune clé serveur dans l'installeur ; impression après commit |
| Discovery, index, cache public, notifications et IA | Projections/workers découplables | Événements Outbox versionnés, consommateurs idempotents ; données dérivées uniquement, désactivation indépendante |

### Quatre surfaces HTTP explicitement distinctes

- **PUBLIC** : lectures allowlistées opt-in, pagination et filtrage bornés ; pas de jeton STAFF ni d'accès à une ressource acheteur.
- **BUYER** : identité vérifiée, panier et commandes propres, quotes d'achat côté serveur et propriété objet ; **non livré** actuellement, aucune route BUYER inventée.
- **MERCHANT/STAFF** : commandes de commerce/POS autorisées sur le tenant, produit, établissement, rôle, terminal et session. Utiliser la façade merchant C7 canonique, pas un deuxième moteur métier.
- **OPERATOR/PLATFORM** : opérations administratives explicitement autorisées, MFA/VPN et audit, distinctes des sessions de commerçant.

Une information de canal, un `productCode` passé par le client, un nom d'hôte, une signature d'APK ou un en-tête `X-Zamurek-Channel` ne créent jamais de droits. Éviter toute valeur implicite privilégiée dans les SDK clients. Le SDK doit déclarer la surface utilisée et bloquer BUYER tant que le Core n'a pas livré et validé son autorisation.

### Ports et contrats

1. Les verticales appellent des commandes applicatives Core typées : `GetSellableOfferQuote`, `ConfirmPosSale` et, à terme, `PlaceCommercialOrder`/commandes de réservation sectorielles. Les noms futurs restent `PLANNED` jusqu'à preuve runtime. Interdire les appels Prisma directs cross-domain.
2. Une seule transaction PostgreSQL possède les écritures corrélées (argent, stock, audit, Outbox). Aucun appel PSP, impression, LLM ou réseau externe pendant cette transaction. Pour une activité asynchrone, utiliser Outbox + projection avec relecture d'autorisation.
3. Le Core publie l'OpenAPI canonique versionné et les **allowlists** publiques/merchant. ZAMUREK génère ses types clients à partir d'un snapshot avec commit et SHA vérifiés. Promotion via PR, diff contractuel, tests négatifs cross-tenant et tests anciens clients ; pas d'import direct du code Prisma ou de secrets.
4. Le checkout BUYER utilise un contrat séparé avec pricing/FX serveur et ownership object. L'existence d'un catalogue PUBLIC ne prouve pas l'existence d'une cotation ou d'une commande BUYER.
5. Les droits minimaux pour POS doivent permettre la **consommation de stock via la vente autorisée** sans donner automatiquement les capacités de gestion, d'ajustement ou de lecture globale du registre Inventory. Auditer `PosSaleService.confirm()` : sa vérification actuelle de l'entitlement `INVENTORY` bloque les ventes de produits stockés si ZAMUREK n'a pas ce module. Aucun assouplissement d'autorisation sans test POS, product scopes et entitlements.
6. Les traitements publics et IA reçoivent quotas/budgets/limites de concurrence par produit et tenant ; un service IA indisponible ne doit jamais bloquer le POS. Mesurer avant d'extraire un microservice.

### Rollout conditionnel

- **R0 : architecture** — harmoniser ADR-039, ADR-0024 et anciennes spécifications obsolètes ; documenter différences `PLANNED`/`IMPLEMENTED`/`TESTED`.
- **R1 : SDK** — surface explicite, contrats sourcés et générés, intégration synthétique deux tenants/deux établissements, cohérence avec OpenAPI 0.2.0 et les évolutions ultérieures.
- **R2 : POS** — revue du droit stock et de la composition `ZAMUREK` seul versus double abonnement ; tests de vente cash, idempotence, concurrence, remboursement et imprimante physique avant recette.
- **R3 : BUYER** — identité et commande publique, ownership, quotes serveur CDF versionnées, événements et données minimales ; pas de paiement présumé encaissé.
- **R4 : verticales** — restaurant, rendez-vous, réparation et discovery par modules testés et compatibles avec les commandes Core.
- **R5 : opérations** — charge représentative, ressources worker/DB, sauvegardes hors hôte avec restauration vérifiée, contrôle des autorisations et gates fiscaux/juridiques avant usages réglementés.

### Non-objectifs et risques

- Pas de nouvelle base maître par marchand, de second backend financier, de fournisseur PSP fictif, de migrations dans cet ADR ni de déploiement.
- L'état de référence C8 est partiel ; C9 décrit un pilote gratuit limité et **ne certifie pas la commercialisation**. Le checkout BUYER, les règlements électroniques réels, la fiscalisation et le runtime IA ne sont pas livrés par cette proposition.
- La configuration basée sur un unique runtime/shared DB conserve un risque de disponibilité commune ; prévoir limites de charge, SLO mesurés, sauvegarde hors VPS et capacité d'isolation progressive plutôt que promettre une indépendance de déploiement déjà réalisée.
- Un éventuel frontend Web public et la politique de publication d'APK par marchand sont des **décisions de produit distinctes** : ne pas modifier silencieusement la charte ZAMUREK interdisant le Web hébergé.

## Critères de validation de cette ADR

- Deux dépôts alignés sur des responsabilités explicites sans deuxième ledger.
- Toute évolution Core avec contrat consommé déclenche diff/API + tests clients ; aucune mutation de droits par en-tête canal.
- POS tenant ZAMUREK seul + stock suivi : scénario positif ou blocage explicite prouvé, jamais privilège global ajouté comme contournement.
- Parcours BUYER et paiement PSP demeurent `NOT_IMPLEMENTED` tant qu'absence de tests runtime et de gates externes.
- Décision d'approbation, changements de charte éventuels et implémentations ultérieures passent par PR distinctes.
