# C4 — Contrat normatif POS et orchestration transactionnelle

## Addendum d'implémentation — 15/11/2026

L'état historique de l'en-tête ci-dessous précède les PR #199 et le travail C4.4. C4.3 est livré par PR #199 et validé sur `main@4c0caad1c1317fdcc71122b691c7eed98627ff8d` (CI post-fusion [run 43673480492](https://github.com/jupi-z/Monarque-Connect/actions/runs/43673480492)). C4.4 a été livré par PR #200, fusionnée au commit `e93e971ba66e0bf601b77c0c9d55f23a20447b17`; CI PR [run 43715965285](https://github.com/jupi-z/Monarque-Connect/actions/runs/43715965285) et post-fusion [run 43716644341](https://github.com/jupi-z/Monarque-Connect/actions/runs/43716644341) réussies. Le présent addendum C4.5 fixe les remboursements POS V1 et n'altère pas les contrats des ventes existantes. C4.5 demeure en cours jusqu'à CI et preuve post-fusion; PSP runtime C4.6 reste `EXTERNAL_PENDING` / `NOT_CONFIGURED`.

**Statut au 15/11/2026 : C4.1 CONTRACT FROZEN; C4.2a provenance produit des ledgers livrée par PR #193. Aucun modèle POS ni parcours runtime POS n'est livré.** CI post-fusion C4.2a verte sur `main@e6aa2a253cd3fbeebbb4e3e6ca3d21d43f0fe12a` ([run 43651147283](https://github.com/jupi-z/Monarque-Connect/actions/runs/43651147283)).
**Baseline initiale de cadrage :** `main@5620b41e43f15b0b2553ba7b470f4f335c757ed9`.
**Contrat C4.1 fusionné :** PR #191, merge commit `dc41dd3eaa8e11ead45502ac9752b5e78c948c43`; CI post-fusion réussie [run 43643293201](https://github.com/jupi-z/Monarque-Connect/actions/runs/43643293201).
**Suivi GitHub :** [issue #190](https://github.com/jupi-z/Monarque-Connect/issues/190).
**Décisions applicables :** Docs/104 ADR-039, Docs/114 B-00 à B-09 et décisions D-01 à D-10. Ce contrat les précise pour C4; il ne les remplace pas.

## 1. But et limites

C4 ajoute une commande de vente POS au Core transactionnel Monarque Connect. Le Core reste le propriétaire unique des ordres, factures, paiements, caisse et stocks. Il n'y aura ni ledger ZAMUREK, ni deuxième moteur de vente, ni accès direct d'un produit consommateur à Prisma.

La première tranche fonctionnelle vise une vente locale, synchrone, réglée en espèces par un opérateur STAFF. Le contrat prépare les paiements externes, mais aucun PSP réel, webhook de production, parcours BUYER, mode hors ligne, impression ou document fiscal officiel n'est réputé livré par C4. Les documents imprimables et l'intégration fiscale sont les gates C5; l'application client ZAMUREK reste hors périmètre.

## 2. État du Core constaté à la baseline

- Les modèles canoniques existent : `SalesOrder`/`SalesOrderLine`, `Invoice`/`InvoiceLine`, `PaymentRecord`, `CashMovement`, `InventoryMovement`/`InventoryBalance`, `PricingQuote`/`PricingQuoteLine`/`PricingQuoteRevocation`, et `OutboxEvent` (`prisma/schema.prisma`, autour des lignes 638, 1840, 2071–2170, 2302–2440 et 2623–2770).
- `SalesOrder`, `Invoice` et `PaymentRecord` sont tenant/établissement-scoped, mais n'ont pas encore de modèle POS, de `CashSession` ni de `PosTerminal`. `PaymentRecord.invoiceId` est obligatoire.
- `OrderService.create()` prend des montants et snapshots fournis par le client; il est une API historique de vente, pas une autorité utilisable par le POS pour déterminer le prix (`src/sales/order.dto.ts`, `src/sales/order.service.ts`). Les appels C4 doivent dériver toutes les données financières des snapshots C3 côté serveur.
- Les services Payment, Cash et Inventory écrivent déjà audit/Outbox et utilisent des transactions/idempotence propres à leurs commandes (`src/sales/payment.service.ts`, `src/cash/cash-movement.service.ts`, `src/inventory/inventory-movement.service.ts`). C4 doit leur fournir des opérations internes composables sur un même `Prisma.TransactionClient`; leurs endpoints publics génériques ne doivent pas être appelés de l'intérieur de la transaction POS.
- Le registre de mouvement de caisse accepte `PAYMENT_RECORD` comme source. Le solde de caisse reste dérivé des écritures, il n'est pas saisi par le POS.
- Le catalogue de produits C1 fournit les identifiants produit côté serveur; Pricing C3 fournit `PricingQuote` et snapshots versionnés. Les modèles Sales et Cash historiques n'ont pas encore un scope produit explicite partout; les contrôles de visibilité existants doivent être testés avant d'exposer des ventes POS multi-produits.

## 3. Commande canonique et contrat HTTP

### 3.1 Finalisation POS

Commande publique unique :

`POST /api/v1/organizations/{organizationId}/pos/sales/confirm`

En-tête obligatoire : `Idempotency-Key` (opaque, bornée, non sensible).

Corps V1 :

```json
{
  "productCode": "MONARQUE_CONNECT",
  "establishmentId": "uuid",
  "terminalId": "uuid",
  "cashSessionId": "uuid",
  "partyId": null,
  "lines": [
    { "pricingQuoteId": "uuid", "warehouseId": "uuid" }
  ],
  "tender": {
    "cashAccountId": "uuid",
    "amountTendered": "10000.0000"
  }
}
```

`partyId` est facultatif pour une vente walk-in. Le walk-in reste une action de STAFF authentifié; aucun principal BUYER factice n'est créé. Chaque ligne référence une cotation C3 immuable pour la quantité et l'offre exactes. Si l'article n'est pas suivi en stock, `warehouseId` peut être omis; s'il l'est, le dépôt doit être fourni et appartenir au même tenant et établissement. La réponse fournit les identifiants canoniques SalesOrder, Invoice, PaymentRecord, CashMovement, les identifiants de vente et les totaux décimaux sous forme de chaînes.

Le corps ne contient **aucun** prix, taux FX, remise, taxe, sous-total, total ni devise faisant autorité. `productCode` et IDs sont des sélecteurs, pas des preuves d'autorisation. Le serveur résout le produit enregistré, son abonnement/entitlement, la permission, l'organisation, l'établissement, la session, le terminal, les quotes, les comptes de caisse et les ressources Inventory.

Toutes les quotes d'une vente doivent être non expirées et non révoquées à l'instant de confirmation, du même tenant, produit et établissement, dans la devise de la vente et compatibles avec l'offre active. Leur snapshot, et non un recalcul avec le tarif courant, fournit le montant accepté. La quote est réutilisable avant expiration dans les limites de son snapshot; son rejeu n'est pas un encaissement et ne consomme pas de quota de commande.

### 3.2 Résultat et codes

- `201`: vente créée et transaction confirmée.
- `200`: rejeu idempotent strictement identique; renvoie la même vente et les mêmes écritures.
- `400`: commande mal formée, quantité/currency incompatible ou montantTendered inférieur au montant dû.
- `401`: session d'authentification absente ou invalide.
- `403`: acteur, permission POS, entitlement produit, abonnement, établissement ou session non autorisé.
- `404`: objet absent ou hors tenant/scope, sans divulgation d'existence.
- `409`: idempotency key réutilisée avec payload divergent, quote invalide/expirée/révoquée, session modifiée/fermée, stock insuffisant ou transition concurrente.
- `422`: politique C3 manquante/inapplicable ou devise/politique non prise en charge.

Les erreurs utilisent Problem Details. Une vente refusée ne laisse aucune commande, facture, paiement, mouvement de caisse/stock, audit de succès ni événement de succès partiellement écrit. L'audit du refus suit les règles de sécurité existantes, sans stocker de secrets ni de payload client superflu.

## 4. Matrice d'autorisation et scopes

Le principal autorisé est `STAFF`; la source de rôle/permissions est le membership actif, pas le DTO. Le Core appelle `AuthorizationService` et les résolveurs produit C1; chaque commande revalide en transaction organisation, produit, établissement, permission, entitlements, suspension globale/produit, propriétaire des ressources et état opérationnel.

| Action | Permission normative | Contrainte |
|---|---|---|
| Lire terminal/session POS | `pos:session:read` | même tenant et établissement; scope staff |
| Créer ou configurer un terminal | `pos:terminal:manage` | OWNER/ADMIN ou rôle POS explicitement habilité |
| Ouvrir une session | `pos:session:open` | STAFF affecté à l'établissement et terminal actif |
| Finaliser vente cash | `pos:sale:create` + `pos:tender:cash` | session ouverte, compte cash actif, entitlement du produit |
| Fermer sa session | `pos:session:close` | opérateur de session; approbation distincte si un seuil de politique est configuré |

**État runtime C4.3 (branche de travail, CI non exécutée à ce stade).** Le cadrage des commandes locales ajoute les routes de gestion des terminaux, d'ouverture/consultation/clôture des sessions et leurs ports transactionnels. La clôture calcule le solde attendu depuis le comptage d'ouverture et les mouvements `CashMovement` liés à la session, puis conserve le comptage réel, l'écart, le code de raison et la note explicative. Un écart non nul exige `CASH_VARIANCE` et une note. Aucun seuil d'approbation ni politique de double validation n'existe actuellement dans le Core; aucun montant arbitraire n'est donc introduit. Cette tranche journalise l'écart et ne crée ni ajustement de caisse, ni validation superviseur. Toute exigence d'approbation conditionnelle reste non livrée jusqu'à l'existence d'une politique autorisée et versionnée.
| Lire rapport/clôture | `pos:reports:read` | scope d'établissement; données agrégées minimales |
| Demander/autoriser remboursement | `pos:refund:request` / `pos:refund:approve` | séparation demandeur/approbateur quand la politique l'exige; compensation append-only |

Les codes précis seront ajoutés à la matrice centrale de permissions avec tests de compatibilité. Aucun `cash:write`, `FINANCE`, `ADMIN` ou rôle plateforme générique n'est ajouté comme raccourci. `BUYER`, `AGENT` et `PLATFORM` ne peuvent pas exécuter cette route. Le contexte produit est validé côté serveur; un produit ZAMUREK ne confère aucun droit CRM, Purchases ou finance générique.

## 5. Modèles et frontières de propriété

Les nouveaux modèles d'orchestration peuvent inclure `PosTerminal`, `CashSession`, `PosSale` et `PosSaleTender`. Ils conservent terminal/session/opérateur, produit, clé et empreinte idempotentes, références aux agrégats canoniques, montant remis et rendu. Ils ne portent pas de solde maître et ne remplacent aucun ledger.

`PosSale` référence de manière univoque le `SalesOrder`, l'`Invoice`, le `PaymentRecord` et, pour espèces, le `CashMovement` produits par la commande. `PosSaleTender` conserve l'instrument et les montants de tender nécessaires à la preuve opérationnelle; le registre des obligations réglées reste `PaymentRecord`. La ligne de vente persiste les références `PricingQuote` et les valeurs de quote nécessaires à l'audit, sans éditer les snapshots C3.

Pour isoler les produits sans casser les consommateurs historiques, C4 ajoute `productCode` aux écritures canoniques SalesOrder, Invoice, PaymentRecord, CashMovement et InventoryMovement; le registre POS ne doit pas être le seul endroit où le produit est connu, car les API legacy lisent directement ces ledgers. Le backfill des lignes historiques sera `MONARQUE_CONNECT`, à IDs et montants inchangés. Les anciennes commandes écrivent explicitement ce produit et conservent leurs réponses publiques. Les filtres legacy incluent uniquement `MONARQUE_CONNECT`; les nouveaux parcours sont product-scoped. Les relations doivent refuser une divergence produit entre ordre, facture et paiement par FK composite/check trigger ou contrainte SQL équivalente. Le stock et les comptes de caisse restent des soldes partagés; les mouvements restent attribués au produit source. La stratégie exacte de FK/index/trigger et la migration expand/backfill/validation seront spécifiées dans C4.2 avant toute migration.

L'Inventory reste un stock maître partagé par tenant/établissement/article. Les mouvements issus d'une vente POS référencent la vente et la ligne comme source, avec une révision stable; ils sont débités une seule fois. Le cash account peut rester partagé, et son solde est la somme de ses mouvements toutes sources confondues; les droits/rapports produit filtrent les écritures POS par leur relation source sans inventer un second compte comptable. Chaque mouvement cash émis pendant une session POS porte une relation à cette session. Tant qu'une session est ouverte sur un compte, les commandes cash non rattachées doivent être refusées ou passer par un contrat explicitement session-aware; aucune variation physique du tiroir ne peut être omise de la clôture.

## 6. Invariants transactionnels

Une seule transaction PostgreSQL possédée par `ConfirmPosSale` écrit, selon le cas :

1. Le reçu de commande et le hash canonique d'idempotence.
2. `SalesOrder` + lignes issues des quotes C3 et statut confirmé.
3. `Invoice` + lignes/snapshots issus du même ordre, puis émission interne selon le cycle Sales existant.
4. `PaymentRecord` avec `invoiceId` obligatoire et montant égal au montant dû (tender espèces V1).
5. `CashMovement` entrant net, source `PAYMENT_RECORD`, montant égal au montant dû.
6. Les `InventoryMovement` négatifs requis pour les lignes suivies, et mise à jour transactionnelle des balances via les règles Inventory existantes.
7. Les transitions de session/provenance nécessaires, l'audit et les événements Outbox versionnés.

Toute erreur annule l'ensemble. Aucune orchestration réseau, PSP, impression, filesystem, stockage de document ni appel HTTP n'a lieu dans cette transaction. Les opérations internes Sales/Invoice/Payment/Cash/Inventory doivent accepter la transaction existante et ne pas démarrer de transaction imbriquée.

### Sessions de caisse

Une session est ouverte pour un seul opérateur STAFF, établissement, terminal, compte et produit. Le comptage d'ouverture est un snapshot de rapprochement; il n'ajoute aucun mouvement au ledger. À la fermeture, le solde attendu est calculé à partir du comptage d'ouverture et des mouvements nets rattachés à la session; le comptage réel et l'écart sont stockés, sans mouvement comptable automatique. Un écart n'est jamais corrigé par écriture arbitraire; il requiert une commande corrective distincte, permissionnée et auditée. La fermeture est terminale; le rejeu identique retourne la même clôture. Le transfert de session entre opérateurs est exclu de V1.

### Espèces

Tous les montants sont `Decimal`/chaînes décimales. Pour `amountDue = 5900` et `amountTendered = 10000`, `changeDue = 4100`, `PaymentRecord.amount = 5900`, et le seul mouvement entrant POS vaut 5900. Le cash reçu et le rendu sont conservés dans le tender/audit; ils ne sont jamais interprétés comme deux recettes. Le montant tendered et le montant dû ont la même devise; les paiements mixtes et multi-devises sont exclus de la première tranche.

### Stock et concurrence

Les locks des ressources sont pris dans un ordre déterministe (établissement, dépôt, article, puis agrégats financiers). Pour chaque article tracké, le Core vérifie le stock et applique le mouvement dans la même transaction. Une vente concurrente qui rendrait le stock négatif échoue en `409`; aucun état partiel n'est permis. Pas de réservation hors transaction ou de décrément client.

### Idempotence

La clé est limitée à l'organisation, l'acteur et l'opération. Le hash canonique inclut produit, établissement, terminal/session, quotes et ordre des lignes, dépôt, compte cash, devise et montant remis. Même clé + payload identique = même résultat sans nouvelles écritures ni nouveaux événements; payload divergent = `409`. Un rejeu réauthentifie et revalide le scope avant de restituer le résultat; il ne révèle pas une vente d'un autre acteur/établissement si le demandeur ne peut pas la lire.

## 7. Événements, audit, annulation et paiement externe

Les mutations de domaine et Outbox sont atomiques. Types versionnés minimaux : `pos.sale.confirmed.v1`, `sales.order.confirmed.v1`, `sales.invoice.issued.v1`, `sales.payment.recorded.v1`, `cash.movement.created.v1`, `inventory.movement.created.v1`, `pos.session.opened.v1` et `pos.session.closed.v1`. Le contrat d'événement minimise les données : IDs, tenant, établissement, produit, actor, corrélation et hashes/versions; pas de données personnelles ou contenu complet des lignes/tender dans l'Outbox.

Une annulation après confirmation n'efface jamais les écritures. Les remboursements et retours sont des commandes compensatoires autorisées et idempotentes : reversal `PaymentRecord`, mouvement cash sortant/correction, mouvement Inventory compensatoire si les biens sont acceptés au retour, audits et événements atomiques. Les règles de remboursement partiel, approbation, stock revendable et clôture de session sont figées dans le sous-contrat C4.4 avant implémentation.

Un paiement PSP suit une voie séparée : intention durable, interaction externe hors transaction, validation signature/issuer/audience/timestamp/référence/idempotence du webhook, puis commande interne de finalisation. Un succès annoncé par le client ne fait jamais foi. Aucun PSP réel n'est choisi/configuré en C4 sans gate opérationnel/commercial distinct. `CapturePosTender` demeure interne; aucun endpoint public n'expose une capture isolée.

## 8. Compatibilité API et données

- Les routes Sales existantes restent compatibles et leurs règles de montant historiques restent distinctes; elles ne deviennent pas implicitement des routes POS.
- Le nouveau POS n'accepte que des identifiants de quotes et paramètres opérationnels, jamais un total client.
- `PaymentRecord.invoiceId` reste non-null; aucune nouvelle table de paiement/remplacement de facture.
- Les IDs et historiques existants, devises et snapshots ne changent pas. Les anciennes opérations sont interprétées `MONARQUE_CONNECT` lors d'une migration additive uniquement après preuve de comptage et contrôle de collisions.
- Les routes internes POS sont produit-scoped et establishment-scoped. Les API legacy continuent d'appliquer le résolveur Monarque Connect historique; elles doivent exclure explicitement les opérations POS d'autres produits.
- Aucune nomenclature fiscale officielle ni document `TAX_INVOICE` n'est généré sans politiques et preuves externes C5.

## 9. Plan d'exécution C4

Chaque tranche aura une PR dédiée, CI GitHub-hosted verte, fusion contrôlée et CI post-merge verte avant la suivante.

| Tranche | Livrable | Dépendance / gates |
|---|---|---|
| C4.1 | Contrat normatif, matrice d'autorisations, OpenAPI proposé, issue de suivi | DONE; PR #191 fusionnée, CI PR et post-fusion vertes; aucune migration |
| C4.2a | Additif de product provenance sur ventes, paiements, mouvements de caisse et de stock | DONE; PR #193 fusionnée, CI PR #43650452436 et post-fusion #43651147283 vertes |
| C4.2b.1 | Modèles terminal/session, contraintes de sessions ouvertes et provenance cash de session | C4.2a; base vide + upgrade, scopes composites et preuves PostgreSQL |
| C4.2b.2 | Modèles sale/lines/tenders et relations Cash/Inventory | C4.2b.1; base vide + upgrade, contraintes inter-agrégats et stratégie forward-fix |
| C4.3 | Ports transactionnels internes Sales/Invoice/Payment/Cash/Inventory; création/ouverture/fermeture de sessions | C4.2; tests PostgreSQL, scopes, concurrence, idempotence |
| C4.4 | `ConfirmPosSale` cash synchrone alimenté par quotes C3; écriture atomique complète | C4.3; tests HTTP E2E, isolation, stock/caisse, audit/Outbox et doubles concurrents |
| C4.5 | Remboursement total CASH append-only depuis une session ouverte courante; disposition ligne par ligne; réconciliation via les ledgers canoniques | C4.4; tests HTTP/PostgreSQL, idempotence, concurrence et rollback |
| C4.6 | Intention/webhook PSP générique si le contrat et les preuves de configuration le permettent | C4.4; fournisseur sandbox/configuration validée; jamais de PSP réel présumé |
| C4.7 | Compatibilité, migrations historiques, hardening et preuves de clôture | Toutes les tranches techniques; gates externes distingués |

## Addendum C4.5 — politique V1 de remboursement POS

La V1 rembourse intégralement une vente POS réglée en espèces par un `PaymentRecord` CASH encore enregistré et non reversé. Les remboursements partiels et les ventes avec autres moyens de règlement sont hors périmètre. Le Core écrit un PaymentRecord de reversal lié à l'original, bascule l'Invoice selon les paiements encore encaissés, ajoute un mouvement `OUT` de caisse dans une session ouverte autorisée et conserve une ligne de disposition immuable par ligne de vente. Ces écritures, la provenance POS, l'audit et l'Outbox partagent la même transaction PostgreSQL.

Le remboursement utilise une session distincte ouverte, un terminal actif et un compte de caisse du même tenant, produit, établissement et devise. Une session fermée n'est jamais rouverte. Le mouvement sortant est refusé si le comptage d'ouverture plus les mouvements nets de la session ne couvre pas le montant remboursé; le rollback doit alors conserver le paiement original et aucune autre écriture.

Pour chaque ligne issue d'un mouvement de stock `SALE_OUT`, la commande conserve `RESTOCKED` ou `NOT_RESTOCKED`. Seules les lignes explicitement choisies sont réintégrées, par un mouvement `RECEIPT_IN` strictement égal et lié à la consommation d'origine. Les lignes non suivies sont `NOT_APPLICABLE`. Un dépôt d'origine inactif interdit sa réintégration et la commande doit être refaite avec disposition `NOT_RESTOCKED`.

La clé d'idempotence est scoped tenant/produit/acteur/opération et liée au hash canonique du payload. Un rejeu strict est autorisé après revalidation des permissions et scopes; un payload divergent ou un second remboursement de la même vente est en conflit. Les deux permissions `pos:refund:request` et `pos:refund:approve` sont vérifiées sur l'opérateur exécutant. Un workflow de demande/approbation à deux acteurs n'est pas livré en V1.

Chaque migration est expand/contract, ne modifie aucune migration fusionnée, et suit : base vide → upgrade des états historiques → fixture multi-produit → vérification d'intégrité → tests de reprise/backfill. Rollback applicatif/forward-fix explicite; aucune suppression de données historiques.

## 10. Tests et critères d'acceptation

Tests obligatoires à livrer par tranche :

- Legacy API/order/quote/invoice/payment inchangées; toutes transactions historiques conservent IDs/montants/devise et sont scoped `MONARQUE_CONNECT`.
- Une organisation peut vendre via un produit autorisé; ZAMUREK seul ne donne pas accès aux API legacy Monarque Connect. Suspension d'un produit bloque seulement ce produit; suspension globale bloque tous.
- Accès inter-tenant, inter-établissement, terminal/session d'un autre opérateur, produit forgé, party étrangère, cash account étrangère et quote étrangère renvoient refus/404 sans fuite.
- Quotes expirées, révoquées, devises mélangées et offre désactivée ne créent aucune écriture.
- `ConfirmPosSale` produit exactement une SalesOrder, Invoice, PaymentRecord, CashMovement net, stock movement applicable, audit et événements Outbox dans une transaction.
- Échec forcé à chaque étape laisse zéro écriture partielle.
- Tender insuffisant refusé; rendu exact; limites Decimal, taxes/remises quote snapshot inchangé.
- Rejeu identique sous concurrence produit un résultat unique; payload divergent `409`; acteur hors scope n'obtient pas le résultat par rejeu.
- Stock limite/concurrence, deux caissiers, session clôturée, terminal désactivé, compte inactif, changement d'entitlement en concurrence.
- Reversal/remboursement append-only sans perte du paiement reçu; aucun double cash/stock; clôture de session réconciliable.
- Outbox rejouable et sans données client sensibles; retry d'event ne répète aucun ledger.
- Migrations PostgreSQL base vide et toutes baselines historiques officiellement supportées, plus preuve de backfill `MONARQUE_CONNECT` et des FK/checks composites.
- OpenAPI générée, tests de contrat et build; tests C1/C2/C3, FairScale, Sales, Cash, Inventory et Intelligence complets sur runner GitHub-hosted.

## 11. Décisions de cadrage retenues et risques ouverts

1. **Le POS consomme une quote C3 par ligne.** Cela réutilise un calcul exact, un snapshot immuable et une provenance déjà livrés. Alternative (recalcul dans `ConfirmPosSale`) rejetée pour éviter de fixer un prix différent de celui accepté.
2. **Le premier flux POS est cash local seulement.** Cela valide la transaction end-to-end sans prétendre intégrer un PSP absent. Paiements électroniques restent en lot séparé et fail-closed.
3. **Les données financières restent canoniques; la table POS n'est qu'une provenance.** Cela prévient la duplication de ledger et permet les commandes non-POS existantes.
4. **Le produit est fixé sur chaque vente et propagé aux accès canoniques.** Une relation POS seule ne suffit pas si les endpoints legacy lisent directement les commandes; la stratégie exacte d'additif/backfill doit être approuvée par tests avant migration.

Risques qui ne sont pas résolus par le contrat : validation des règles légales par pays, choix et rapprochement PSP, périphériques hors ligne, stockage réel de reçus, objectifs de performance chiffrés et contrôle de branche GitHub natif. Aucun de ces points ne doit être étiqueté livré sans preuve.

## 12. État de preuve et décision

| Gate | État |
|---|---|
| Baseline C4.1 et CI `main` | `dc41dd3eaa8e11ead45502ac9752b5e78c948c43`; post-fusion verte, détails dans Docs/108 |
| Spécification transactionnelle POS | FROZEN pour C4.1 dans PR #191; évolutions additives seulement |
| OpenAPI POS runtime | NOT PRESENT; le contrat proposé C4.1 existe, son implémentation HTTP viendra avec les services C4 |
| Provenance produit des ledgers Sales/Invoice/Payment/Cash/Inventory | LIVRÉE par PR #193; migration et CI post-fusion prouvées |
| Migrations et modèles POS (terminal/session/sale/tender) | NOT STARTED; plan dans Docs/129 |
| Tests PostgreSQL/E2E POS | NOT RUN |
| Paiement PSP réel | NOT CONFIGURED |
| Production / fiscalité | NOT AUTHORIZED / EXTERNAL GATES |

**Décision :** C4.1 est terminé. Le plan détaillé des modèles, contraintes SQL et migrations expand/backfill/validation de C4.2 est consigné dans [Docs/129](129_C4_2_PRODUCT_PROVENANCE_AND_POS_SCHEMA_PLAN.md). Aucune clôture fonctionnelle de C4 n'est revendiquée ici.
