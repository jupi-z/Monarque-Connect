# C4.7 — durcissement transactionnel POS

**État : `TESTED` — PR #202 fusionnée; CI complète PR et CI post-fusion réussies sur les SHAs indiqués ci-dessous.**

## Baseline vérifiée

- C4.5 fusionné par la [PR #201](https://github.com/jupi-z/Monarque-Connect/pull/201), merge SHA `85576e1d2bcfe52e0148dbcfde02f31f3361b6f2`.
- CI PR [run 43721535528](https://github.com/jupi-z/Monarque-Connect/actions/runs/43721535528) et CI post-fusion `main` [run 43722489486](https://github.com/jupi-z/Monarque-Connect/actions/runs/43722489486) réussies.
- PR #202 : [https://github.com/jupi-z/Monarque-Connect/pull/202](https://github.com/jupi-z/Monarque-Connect/pull/202), head `9dabe398289e64f7c492fcdf18efb2f9d6101506`, merge SHA `962fb1fdc09d6f83ae693663d2a826ebc1a8040e`.
- CI PR complète : [run 43723700967](https://github.com/jupi-z/Monarque-Connect/actions/runs/43723700967), `success` sur le head exact.
- CI post-fusion `main` : [run 43724577036](https://github.com/jupi-z/Monarque-Connect/actions/runs/43724577036), `success` sur le merge SHA exact.
- Cette tranche n'ajoute aucune migration et ne modifie aucune règle métier.

## Portée du hardening

Les tests HTTP E2E emploient des triggers PostgreSQL temporaires propres à la base de test, supprimés dans un `finally`, pour faire échouer une vente après les écritures antérieures à chacune de ces frontières : Invoice, PaymentRecord, reçu POS, CashMovement, InventoryMovement, audit POS et événement final `pos.sale.confirmed.v1`.

Pour chaque injection, le test exige l'erreur serveur attendue puis compare avant/après les nombres d'écritures `SalesOrder`, lignes, `Invoice`, lignes, `PaymentRecord`, `PosSale`, lignes/tenders POS, `CashMovement`, `InventoryMovement`, audit et Outbox. La session doit rester ouverte. Ces triggers ne sont ni présents dans le code de production ni installés par migration.

Les tests existants couvrent également : création et fermeture concurrentes des sessions, vente concurrente/idempotente, refus du stock insuffisant avec rollback, exactitude du tender et du rendu, refus multi-tenant, remboursement total CASH depuis une nouvelle session, rollback faute de liquidités, reversal append-linked, mouvement de caisse net OUT, restock exact, replay strict, rejeu divergent et double remboursement.

## C4.6 — paiements externes

`EXTERNAL_PENDING` / `NOT_CONFIGURED`. Aucun PSP, compte marchand, secret, environnement sandbox ou contrat de webhook vérifiable n'a été fourni dans ce périmètre. Le parcours CASH est indépendant et livré; aucune intention PSP ni validation de paiement électronique n'est présentée comme opérationnelle.

## Résultats vérifiés

- Les sept failpoints PostgreSQL ont produit les exceptions attendues et le test E2E a vérifié, pour chaque point, l'absence de toute écriture partielle dans les ledgers, les documents, l'audit et l'Outbox; la session est restée ouverte. Les logs du run PR montrent les exceptions de test `P0001` et la réussite des 3 tests du fichier `phase10a5-c4-sessions.e2e.test.ts`.
- La CI complète PR et la CI post-fusion ont réussi. Le workflow partagé inclut les validations Prisma, lint, typecheck, migrations, suites unitaires/intégration/E2E, OpenAPI/contrats, build, smoke HTTP et nettoyage PostgreSQL; les conclusions sont vérifiables aux runs liés ci-dessus.
- Les preuves cumulatives de remboursements, idempotence, reversal, caisse nette, stock, et refus d'accès sont dans [Docs/131](131_C4_5_POS_REFUNDS_STATUS.md).
- PSP réel : `EXTERNAL_PENDING` / `NOT_CONFIGURED`; aucun paiement externe n'est revendiqué. Cela n'empêche pas la clôture technique du périmètre CASH V1.

## Décision C4.7

Les gates techniques C4.3–C4.5 et C4.7 sont `PASS` pour le parcours POS local CASH V1 couvert par le contrat. La CI complète a validé les migrations historiques prises en charge, les contrats et la non-régression configurée sur la baseline `main@962fb1fdc09d6f83ae693663d2a826ebc1a8040e`.

La limite de C4.6 reste externe : pas de PSP sandbox/live configuré ni de webhook réel validé. Aucune mise en production commerciale, fiscalisation officielle, impression C5 ou intégration ZAMUREK n'est déclarée. L'issue #190 peut être close pour la clôture **technique CASH V1**, avec C4.6 conservé comme dépendance externe non configurée.
