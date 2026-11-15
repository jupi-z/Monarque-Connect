# C4.4 — Confirmation atomique d'une vente POS cash

**État final — `TESTED` et fusionné.** PR #200 est fusionnée au commit `e93e971ba66e0bf601b77c0c9d55f23a20447b17`; CI PR [run 43715965285](https://github.com/jupi-z/Monarque-Connect/actions/runs/43715965285) et post-fusion [run 43716644341](https://github.com/jupi-z/Monarque-Connect/actions/runs/43716644341) réussies. Le parcours complet de C4.3–C4.7 et ses preuves de clôture sont suivis dans [Docs/132](132_C4_7_POS_HARDENING_STATUS.md). Le statut historique ci-dessous décrit l'état au moment de la préparation de la PR et n'est pas le statut courant.

**État au 15/11/2026 : IMPLEMENTED — validation PR réussie sur `823ed570148e969db5c671780ecd3c7af9845605`; validation du commit documentaire ci-dessous requise avant fusion.** Branche PR #200 issue de `main@4c0caad1c1317fdcc71122b691c7eed98627ff8d` (C4.3 PR #199). Les sept premiers runs sont conservés comme historique, sans être assimilés à une validation : [43711207229](https://github.com/jupi-z/Monarque-Connect/actions/runs/43711207229) a échoué au lint (import E2E absent et assertions non nécessaires); [43711399339](https://github.com/jupi-z/Monarque-Connect/actions/runs/43711399339) a passé le lint puis échoué au typecheck (`exactOptionalPropertyTypes`); [43711832821](https://github.com/jupi-z/Monarque-Connect/actions/runs/43711832821) a révélé un champ interne illégal dans une ligne Sales et une suppression de fixture incompatible avec l'immutabilité C3; [43712953969](https://github.com/jupi-z/Monarque-Connect/actions/runs/43712953969) a détecté le statut HTTP `201` au rejeu au lieu du `200` contractuel; [43713614405](https://github.com/jupi-z/Monarque-Connect/actions/runs/43713614405) a détecté une annotation `@HttpCode(201)` résiduelle au lint; [43713846035](https://github.com/jupi-z/Monarque-Connect/actions/runs/43713846035) a encore observé `201` au rejeu, parce que le service classait à tort une branche de lecture de vente existante comme `replayed: false`; [43714536649](https://github.com/jupi-z/Monarque-Connect/actions/runs/43714536649) a reproduit une collision de sérialisation PostgreSQL (`SQLSTATE 40001`, Prisma `P2010 / TransactionWriteConflict`) pendant l'allocation canonique du numéro, renvoyant `500` dans le test de commandes concurrentes. Le run [43715279587](https://github.com/jupi-z/Monarque-Connect/actions/runs/43715279587), sur `823ed570148e969db5c671780ecd3c7af9845605`, est vert : lint, typecheck, validation/génération Prisma, audit runtime des dépendances, preuves de migrations, OpenAPI, contrats, 220 tests unitaires, 220 tests d'intégration, 53 tests E2E, répétitions CRM/Phase 1 dans les deux ordres, build, smoke HTTP et nettoyage des ressources ont réussi. Les preuves de migration incluent 71 migrations depuis une base vide et les chemins historiques Phase 9.6, C1 et pré-C4 avec données synthétiques. Le test concurrent POS a renvoyé les statuts attendus `200` et `201`; la détection du conflit de sérialisation ne relance pas la transaction et ne transforme en rejeu que si la vente gagnante existe et reste autorisée. Les changements documentaires déclenchent une nouvelle validation complète sur le SHA qui les inclut. Aucun run échoué n'est présenté comme une validation.

## Périmètre livré sur la branche

- Ajout de `POST /api/v1/organizations/{organizationId}/pos/sales/confirm`, avec garde d'authentification et permissions `pos:sale:create` et `pos:tender:cash` résolues pour le produit fourni, puis revalidées dans la transaction.
- Le client transmet des identifiants de quotes C3 et paramètres opérationnels; le service rejette les champs financiers supplémentaires et ne prend aucun prix, total, devise ou taxe depuis le client.
- `ConfirmPosSale` possède une transaction PostgreSQL `Serializable`. Les opérations Sales, Payment, Cash, Inventory, Audit et Outbox reçoivent le même client transactionnel. Aucun appel distant n'est effectué.
- Le serveur conserve le graphe financier canonique (`SalesOrder`, `Invoice`, `PaymentRecord.invoiceId`) et le reçu POS comme provenance. Le mouvement de caisse est le montant appliqué dû, jamais les espèces remises. Le stock est consommé par le ledger Inventory canonique.
- Les clés d'idempotence sont hashées et scoped par organisation, produit, acteur et opération; le hash de commande inclut les identifiants de quote et les sélecteurs. Un replay réussit uniquement après autorisation actuelle et comparaison stricte; une payload divergente retourne `409`.
- Les devis sont relus sous verrou partagé dans la transaction et vérifiés pour organisation, produit, établissement, expiration, révocation et état de l'offre/article/variante.
- Les mouvements Inventory sont verrouillés dans un ordre déterministe et refusent un solde insuffisant. Le test E2E cible la conversion 125 g × 20 USD/kg × 2 360 CDF/USD, l'encaissement 10 000 CDF, le rendu 4 100 CDF, et le mouvement net de 5 900 CDF.
- Un événement d'audit POS et `pos.sale.confirmed.v1` sont écrits dans la transaction. Les événements Sales/Cash/Inventory utilisés ici sont versionnés.
- Ajout d'une valeur d'audit PostgreSQL par migration additive `20261115190000_c4_pos_sale_audit_action`.

## Scénarios ajoutés et preuves CI

Le test E2E cible vérifie le parcours HTTP, l'immuabilité des quotes, les liens canoniques Invoice/Payment/Cash/Inventory, l'absence de doublons après replay, le conflit d'idempotence divergente, la prévention d'un sous-paiement, l'isolation tenant, la concurrence sur une même clé et le rollback après échec de stock.

Le run #43715279587 valide ces scénarios sur le SHA `823ed570148e969db5c671780ecd3c7af9845605`. Il a aussi exécuté les autres validations listées ci-dessus. Le poste local n'est pas utilisé pour le build, Prisma, Docker ou les tests lourds.

## Limites connues

- C4.5 (retours/remboursements/réconciliation) n'est pas inclus dans cette tranche.
- Aucun PSP ou paiement électronique n'est configuré; C4.6 demeure `EXTERNAL_PENDING` / `NOT_CONFIGURED`.
- Cette vente produit une facture commerciale interne; elle ne représente pas un document fiscal homologué.
- L'acceptation dépend des résultats CI de la PR, de la revue du diff et de la CI post-fusion sur `main`.

## Vérification post-fusion — 15/11/2026

C4.4 est fusionnée par la PR #200 au commit `e93e971ba66e0bf601b77c0c9d55f23a20447b17`. La CI PR [run 43715965285](https://github.com/jupi-z/Monarque-Connect/actions/runs/43715965285) et la CI post-fusion [run 43716644341](https://github.com/jupi-z/Monarque-Connect/actions/runs/43716644341) ont réussi sur les références concernées. Les exécutions complètes établissent la validation du workflow configuré; aucun traitement lourd n'a été exécuté sur le poste local.
