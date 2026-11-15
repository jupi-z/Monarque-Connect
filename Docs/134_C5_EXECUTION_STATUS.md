# C5 — Statut d'exécution

**État : `C5.2_DONE` — la base de stockage persistant et les métadonnées de rendus commerciaux sont fusionnées et validées par CI PR et post-fusion. C5 reste `IN_PROGRESS` jusqu'aux lots C5.3 et C5.4.**

Suivi : issue [#204](https://github.com/jupi-z/Monarque-Connect/issues/204).

Contrat : [Docs/133](133_C5_COMMERCIAL_DOCUMENTS_CONTRACT.md).

## Baseline

- `main@7fda31ce8f0d33d94eb8952bd32ff126cd86b68a` après PR de contrat #205; CI post-fusion exacte [#43742193273](https://github.com/jupi-z/Monarque-Connect/actions/runs/43742193273) réussie.
- C5.2 : PR [#206](https://github.com/jupi-z/Monarque-Connect/pull/206), commit de fusion `41707a811a732e4832b3834111c41f459822ff76`; CI PR [#43749450098](https://github.com/jupi-z/Monarque-Connect/actions/runs/43749450098) réussie sur `5295374c2285a8184cb7d86925b48057d89210c9`, puis CI `push` post-fusion [#43750624198](https://github.com/jupi-z/Monarque-Connect/actions/runs/43750624198) réussie sur le commit de fusion.
- Preuves et limites C5.2 : [Docs/135](135_C5_2_STORAGE_CLOSURE_EVIDENCE.md).
- C4 issue #190 fermée; CI post-fusion C4 [#43726475285](https://github.com/jupi-z/Monarque-Connect/actions/runs/43726475285) réussie.
- Module Documents Phase 8 et `StorageAdapter` existent; l'adaptateur mémoire est réservé au développement/tests.
- C4 émet les snapshots canoniques de vente et remboursement; C3 conserve la provenance des montants.

## Étapes

| Lot | État | Sortie attendue |
|---|---|---|
| C5.1 Contrat/OpenAPI | `DONE` | PR #205 fusionnée, CI PR #43741502527 et post-fusion #43742193273 réussies |
| C5.2 Stockage persistant | `DONE` | Adaptateur S3-compatible, checksum, reprise idempotente, métadonnées append-only et tests PostgreSQL/S3 éphémère; PR #206 et CI PR/post-fusion dans Docs/135 |
| C5.3 Rendus | `IN_PROGRESS` | Renderer PDF, snapshots POS, jobs idempotents, routes et tests; CI PR #208 réussie sur `1656ca5a27295371ad6f587333b2bfa88d311f75` (run #43767808431); fusion et CI post-fusion encore requises |
| C5.4 Durcissement/clôture | `PLANNED` | PostgreSQL/E2E/concurrence, migrations, CI post-fusion et preuves |

## Limites/gates externes

`TAX_INVOICE` officiel, règles fiscales/homologation, hébergeur et région de stockage, résidence/rétention légales, restauration de l'environnement de production, imprimante physique et PSP : `EXTERNAL_PENDING` / `NOT_CONFIGURED`. Le travail technique ne vaut pas autorisation commerciale ni certification.

La migration et l'implémentation ne commencent qu'après gel des contrats/OpenAPI sur PR dédiée. C6–C8, 10B–12, Monarque Auth et l'application ZAMUREK restent hors périmètre.
