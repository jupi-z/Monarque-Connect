# C4.4 — Confirmation atomique d'une vente POS cash

**État au 15/11/2026 : IMPLEMENTED — CI non encore verte.** Branche PR #200 issue de `main@4c0caad1c1317fdcc71122b691c7eed98627ff8d` (C4.3 PR #199). Le premier run [43711207229](https://github.com/jupi-z/Monarque-Connect/actions/runs/43711207229) a échoué au lint (import E2E absent et assertions non nécessaires). Le second run [43711399339](https://github.com/jupi-z/Monarque-Connect/actions/runs/43711399339) a confirmé le lint vert puis échoué au typecheck (`exactOptionalPropertyTypes`). Le troisième run [43711832821](https://github.com/jupi-z/Monarque-Connect/actions/runs/43711832821) a passé lint, typecheck, Prisma et les autres E2E, puis a révélé un champ interne illégal dans une ligne Sales et une suppression de fixture incompatible avec l'immutabilité C3. Le quatrième run [43712953969](https://github.com/jupi-z/Monarque-Connect/actions/runs/43712953969), sur `d889213554395d68a893251a7972bdb82d3030e9`, a passé les tests unitaires (220 tests) et d'intégration (220 tests) et 12 des 13 fichiers E2E, mais a échoué au rejeu idempotent : la route renvoyait `201` au lieu du `200` contractuel. Le cinquième run [43713614405](https://github.com/jupi-z/Monarque-Connect/actions/runs/43713614405), sur `d7eac8e1bded9185142bf6a1610d89e521c8f0a4`, a échoué au lint car le changement vers une réponse Express explicite avait laissé l'annotation `@HttpCode(201)` dont l'import venait d'être retiré. Le sixième run [43713846035](https://github.com/jupi-z/Monarque-Connect/actions/runs/43713846035), sur `5dc07abf35344d6e90f7d91cc70a1d7de76d7995`, a passé lint, typecheck, tests unitaires (220), intégration (220) et 12 des 13 fichiers E2E, mais l'E2E POS a encore reçu `201` au rejeu. L'analyse a établi que le contrôleur envoyait bien le code conditionnel, mais `PosSaleService.confirm` classait à tort comme `replayed: false` les branches qui avaient trouvé une vente existante dans la transaction. Le résultat de la transaction transporte maintenant explicitement `replayed: true` ou `false`; le nouveau SHA et sa CI complète restent à vérifier. Les six runs échoués ne sont pas présentés comme des validations.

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

## Scénarios ajoutés, exécution en attente

Le test E2E cible vérifie le parcours HTTP, l'immuabilité des quotes, les liens canoniques Invoice/Payment/Cash/Inventory, l'absence de doublons après replay, le conflit d'idempotence divergente, la prévention d'un sous-paiement, l'isolation tenant, la concurrence sur une même clé et le rollback après échec de stock.

Tous ces scénarios restent non validés sur le dernier SHA tant qu'une CI GitHub-hosted complète n'est pas terminée avec succès. Le run #43711832821 avait exécuté les autres E2E avec succès mais détecté le défaut de projection Sales; le run #43712953969 a ensuite détecté le statut HTTP incorrect au rejeu idempotent. Le poste local n'est pas utilisé pour le build, Prisma, Docker ou les tests lourds.

## Limites connues

- C4.5 (retours/remboursements/réconciliation) n'est pas inclus dans cette tranche.
- Aucun PSP ou paiement électronique n'est configuré; C4.6 demeure `EXTERNAL_PENDING` / `NOT_CONFIGURED`.
- Cette vente produit une facture commerciale interne; elle ne représente pas un document fiscal homologué.
- L'acceptation dépend des résultats CI de la PR, de la revue du diff et de la CI post-fusion sur `main`.
