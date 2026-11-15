# C4.7 — durcissement transactionnel POS

**État : `IN_PROGRESS` — tests PostgreSQL d'injection de pannes et synchronisation documentaire préparés sur une branche dédiée; la CI GitHub-hosted doit les exécuter avant toute clôture.**

## Baseline vérifiée

- C4.5 fusionné par la [PR #201](https://github.com/jupi-z/Monarque-Connect/pull/201), merge SHA `85576e1d2bcfe52e0148dbcfde02f31f3361b6f2`.
- CI PR [run 43721535528](https://github.com/jupi-z/Monarque-Connect/actions/runs/43721535528) et CI post-fusion `main` [run 43722489486](https://github.com/jupi-z/Monarque-Connect/actions/runs/43722489486) réussies.
- Cette branche ne modifie pas les migrations fusionnées ni les règles métier.

## Portée du hardening

Les tests HTTP E2E emploient des triggers PostgreSQL temporaires propres à la base de test, supprimés dans un `finally`, pour faire échouer une vente après les écritures antérieures à chacune de ces frontières : Invoice, PaymentRecord, reçu POS, CashMovement, InventoryMovement, audit POS et événement final `pos.sale.confirmed.v1`.

Pour chaque injection, le test exige l'erreur serveur attendue puis compare avant/après les nombres d'écritures `SalesOrder`, lignes, `Invoice`, lignes, `PaymentRecord`, `PosSale`, lignes/tenders POS, `CashMovement`, `InventoryMovement`, audit et Outbox. La session doit rester ouverte. Ces triggers ne sont ni présents dans le code de production ni installés par migration.

Les tests existants couvrent également : création et fermeture concurrentes des sessions, vente concurrente/idempotente, refus du stock insuffisant avec rollback, exactitude du tender et du rendu, refus multi-tenant, remboursement total CASH depuis une nouvelle session, rollback faute de liquidités, reversal append-linked, mouvement de caisse net OUT, restock exact, replay strict, rejeu divergent et double remboursement.

## C4.6 — paiements externes

`EXTERNAL_PENDING` / `NOT_CONFIGURED`. Aucun PSP, compte marchand, secret, environnement sandbox ou contrat de webhook vérifiable n'a été fourni dans ce périmètre. Le parcours CASH est indépendant et livré; aucune intention PSP ni validation de paiement électronique n'est présentée comme opérationnelle.

## Gates de clôture

- Failpoints PostgreSQL avec absence complète d'écritures partielles : `NOT_RUN` jusqu'à CI verte sur le SHA final de la PR.
- CI PR complète : `NOT_RUN` sur le SHA final de cette tranche.
- CI post-fusion `main` : `NOT_RUN`.
- Compatibilité et migrations : les exécutions complètes configurées dans la CI doivent rester vertes; preuves C4.5 dans [Docs/131](131_C4_5_POS_REFUNDS_STATUS.md).
- PSP réel : `EXTERNAL_PENDING`, non bloquant pour la clôture technique du parcours CASH.

## Critère de suite

Ne pas fermer l'issue #190 tant que C4.7 n'a pas une CI complète verte sur la PR et une CI post-fusion verte sur `main`, que les preuves finales ne sont pas synchronisées et qu'aucune régression des contrats C4.1–C4.5 n'est observée.
