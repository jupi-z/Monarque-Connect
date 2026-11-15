# C5 — Statut d'exécution

**État : `C5.2_IN_PROGRESS` — le contrat est gelé; modèle/migration et adaptateur S3-compatible en cours sur PR dédiée, pas encore fusionnés.**

Suivi : issue [#204](https://github.com/jupi-z/Monarque-Connect/issues/204).

Contrat : [Docs/133](133_C5_COMMERCIAL_DOCUMENTS_CONTRACT.md).

## Baseline

- `main@7fda31ce8f0d33d94eb8952bd32ff126cd86b68a` après PR de contrat #205; CI post-fusion exacte [#43742193273](https://github.com/jupi-z/Monarque-Connect/actions/runs/43742193273) réussie.
- C4 issue #190 fermée; CI post-fusion C4 [#43726475285](https://github.com/jupi-z/Monarque-Connect/actions/runs/43726475285) réussie.
- Module Documents Phase 8 et `StorageAdapter` existent; l'adaptateur mémoire est réservé au développement/tests.
- C4 émet les snapshots canoniques de vente et remboursement; C3 conserve la provenance des montants.

## Étapes

| Lot | État | Sortie attendue |
|---|---|---|
| C5.1 Contrat/OpenAPI | `DONE` | PR #205 fusionnée, CI PR #43741502527 et post-fusion #43742193273 réussies |
| C5.2 Stockage persistant | `IN_PROGRESS` | Adaptateur S3-compatible, checksum, reprise, metadata append-only et tests de service objet éphémère |
| C5.3 Rendus | `PLANNED` | Reçus commerciaux PDF A4/58/80 mm depuis snapshots C4 immuables |
| C5.4 Durcissement/clôture | `PLANNED` | PostgreSQL/E2E/concurrence, migrations, CI post-fusion et preuves |

## Limites/gates externes

`TAX_INVOICE` officiel, règles fiscales/homologation, hébergeur et région de stockage, résidence/rétention légales, restauration de l'environnement de production, imprimante physique et PSP : `EXTERNAL_PENDING` / `NOT_CONFIGURED`. Le travail technique ne vaut pas autorisation commerciale ni certification.

La migration et l'implémentation ne commencent qu'après gel des contrats/OpenAPI sur PR dédiée. C6–C8, 10B–12, Monarque Auth et l'application ZAMUREK restent hors périmètre.
