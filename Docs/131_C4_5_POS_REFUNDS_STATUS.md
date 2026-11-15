# C4.5 — Retours et remboursements POS

**État de la tranche : `IN_PROGRESS` — code, migration et contrats préparés sur une branche dédiée; validation GitHub CI et fusion non encore prouvées.**

## Décisions V1

- Un remboursement POS porte sur la totalité d'une vente réglée par un seul paiement CASH canonique non reversé. Les remboursements partiels et les autres instruments de paiement ne sont pas exposés.
- Le paiement d'origine est conservé avec son statut de reversal; un nouveau `PaymentRecord` `REVERSAL` append-linked porte le même montant et la même facture. L'Invoice est recalculée depuis les paiements encore encaissés.
- Un remboursement requiert une nouvelle session de caisse ouverte, avec opérateur courant, terminal actif, compte, établissement, produit et devise concordants. Le système ne réouvre jamais la session initiale.
- Le mouvement de caisse compensatoire est un `OUT` net égal au montant du remboursement. Un solde physique insuffisant dans la session provoque le rollback de l'ensemble.
- Chaque ligne de vente reçoit une disposition durable. Les articles stockés sont `RESTOCKED` uniquement si leur identifiant est fourni; sinon `NOT_RESTOCKED`. Les lignes non suivies sont `NOT_APPLICABLE`. Un restock ajoute au ledger Inventory l'opposé exact du `SALE_OUT` original.
- La provenance de remboursement et les dispositions sont append-only; des contraintes et triggers PostgreSQL vérifient les relations financières, les scopes, les quantités et le graphe de restock.
- `pos:refund:request` et `pos:refund:approve` sont contrôlées sur l'opérateur exécutant. Une validation à deux acteurs n'est pas incluse dans cette V1 et n'est pas prétendue livrée.
- Idempotence stricte par tenant/produit/acteur/opération, comparaison du payload canonique, revalidation actuelle des droits au replay, un remboursement maximum par vente.

## Fichiers préparés

- `prisma/schema.prisma` : provenance POS Refund et dispositions ligne.
- `prisma/migrations/20261115193000_c4_pos_refunds/migration.sql` : migration additive, contraintes de scopes et immutabilité.
- `src/pos/pos-sale.service.ts`, `src/pos/pos-sale.controller.ts`, `src/pos/refund-pos-sale.dto.ts` : commande et endpoint.
- Ports transactionnels internes dans Sales, Cash et Inventory, sans nouveau ledger.
- `openapi/openapi.yaml`, `contracts/phase10a5-c4-pos-proposed.openapi.yaml` et tests de contrat : route et payload de remboursement.
- `tests/e2e/phase10a5-c4-sessions.e2e.test.ts` : scénarios HTTP/PostgreSQL attendus de rollback insuffisant, reversal, caisse sortante, restock, rejeu, divergence, double remboursement et refus inter-tenant.

## Gates de preuve

À ce stade, aucune validation locale lourde n'a été exécutée en raison de la contrainte thermique du poste. La CI GitHub-hosted [run 43719346730](https://github.com/jupi-z/Monarque-Connect/actions/runs/43719346730) a détecté deux cardinalités Prisma invalides; [run 43719527638](https://github.com/jupi-z/Monarque-Connect/actions/runs/43719527638) a ensuite révélé deux erreurs lint, puis a exécuté l'E2E et détecté dans le trigger SQL une référence erronée à `pos_sales.pos_sale_id` au lieu de sa clé `id`. Ces problèmes ont été corrigés sans modifier les contraintes uniques métier. La run GitHub-hosted [43720512733](https://github.com/jupi-z/Monarque-Connect/actions/runs/43720512733) a ensuite terminé Prisma, lint, typecheck, migrations, intégrations et 52 tests E2E sur 53; l'unique échec était une assertion de stock incohérente dans le test : il attendait le retour à 1 kg après remboursement d'une vente alors qu'une seconde vente concurrente de 0,125 kg avait également réussi. Le scénario vérifie maintenant explicitement 0,750 kg après les deux ventes et 0,875 kg après le remboursement de la première seule. Ce changement reste à valider par une nouvelle CI; aucun de ces runs échoués ne compte comme validation. C4.5 ne sera marqué `TESTED` qu'après CI verte sur le SHA final de PR, puis validation post-fusion sur `main`.

À vérifier avant fusion : génération/validation Prisma, lint, typecheck, preuves de migration depuis zéro et historiques, OpenAPI/contrats, tests PostgreSQL/E2E, build, smoke HTTP et cleanup des ressources. Réparer tout échec à sa cause, sans affaiblir les assertions.

## Hors périmètre et dépendances

- PSP externe C4.6 : `EXTERNAL_PENDING` / `NOT_CONFIGURED`; aucun fournisseur live n'est déclaré.
- Fiscalisation officielle, impression, workflow d'approbation à deux acteurs et remboursement partiel : non livrés.
- C5–C8, ZAMUREK applicatif et déploiement production : non commencés dans cette tranche.
