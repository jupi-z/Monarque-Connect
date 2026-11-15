# C4.5 — Retours et remboursements POS

**État de la tranche : `TESTED` — PR #201 fusionnée; CI complète PR et CI post-fusion `main` réussies.**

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

Les runs GitHub-hosted échoués sont conservés comme historique : [43719346730](https://github.com/jupi-z/Monarque-Connect/actions/runs/43719346730) a détecté des cardinalités Prisma invalides; [43719527638](https://github.com/jupi-z/Monarque-Connect/actions/runs/43719527638) a révélé les erreurs lint puis une référence SQL erronée à `pos_sales.pos_sale_id`; [43720512733](https://github.com/jupi-z/Monarque-Connect/actions/runs/43720512733) a révélé une assertion E2E incohérente avec une seconde vente concurrente réussie. Les corrections n'ont pas réduit les contraintes métier; le test distingue désormais 0,750 kg après deux ventes de 0,125 kg, puis 0,875 kg après le remboursement d'une seule de ces ventes.

La PR [#201](https://github.com/jupi-z/Monarque-Connect/pull/201) a été fusionnée au commit `85576e1d2bcfe52e0148dbcfde02f31f3361b6f2`. La CI complète de PR [run 43721535528](https://github.com/jupi-z/Monarque-Connect/actions/runs/43721535528) a réussi sur le head `70bc45f4c34867b5450e49fe033ccfed597e3dc9`; la CI post-fusion [run 43722489486](https://github.com/jupi-z/Monarque-Connect/actions/runs/43722489486) a réussi sur le merge SHA. L'E2E PostgreSQL confirme le rollback si la nouvelle session manque de liquidités, le reversal, le mouvement net cash OUT, le restock exact, les dispositions ligne par ligne, l'idempotence, le conflit divergent, le refus inter-tenant et le refus du second remboursement. Aucun test lourd local n'a été lancé.

La CI PR et post-fusion établissent les contrôles configurés sur leurs commits respectifs. Le gate C4.7 reste séparé et doit encore prouver la matrice élargie de pannes/compatibilité avant clôture globale C4.

## Hors périmètre et dépendances

- PSP externe C4.6 : `EXTERNAL_PENDING` / `NOT_CONFIGURED`; aucun fournisseur live n'est déclaré.
- Fiscalisation officielle, impression, workflow d'approbation à deux acteurs et remboursement partiel : non livrés.
- C5–C8, ZAMUREK applicatif et déploiement production : non commencés dans cette tranche.
