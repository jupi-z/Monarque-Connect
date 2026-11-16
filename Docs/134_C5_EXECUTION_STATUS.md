# C5 — Statut d'exécution

**État : `C5_TECHNICAL_CLOSED` sur `main@478120546efb31a0f1051f9472b40ce3dbebce9b`; C5.1–C5.4 sont livrés, testés sur CI PR et post-fusion. Les gates externes de production restent non validés.**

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
| C5.3 Rendus | `DONE` | PR #208 fusionnée au merge commit `d0cb1a7703ab4c53cc659fcfda5154081c116f64`; CI PR #43769148634 verte sur le SHA final de PR `2158ab42975d7db7cc09364012cd5d0a01b2a900`; CI post-fusion #43770074907 verte sur le merge commit. Preuves : Docs/137 |
| C5.4 Durcissement/clôture | `DONE` | PR [#210](https://github.com/jupi-z/Monarque-Connect/pull/210), merge `478120546efb31a0f1051f9472b40ce3dbebce9b`; CI PR [#43841719745](https://github.com/jupi-z/Monarque-Connect/actions/runs/43841719745) verte sur `3a76868c604827c040f02b4656ddce6afbf2843e`; CI post-fusion [#43843194439](https://github.com/jupi-z/Monarque-Connect/actions/runs/43843194439) verte sur le merge SHA. Preuves : [Docs/138](138_C5_4_HARDENING_CLOSURE_EVIDENCE.md) |

Le téléchargement vérifie maintenant la taille et le SHA-256 persistés, puis contrôle le flux lu. Le rapprochement S3 est paginé, en dry-run par défaut, exige un âge minimal de 24 heures, conserve tout objet référencé ou de date inconnue et revérifie la référence en base avant suppression. Les échecs de suppression sont comptabilisés et réessayables. Aucune migration C5.4 ni réécriture historique n'a été nécessaire.

## Limites/gates externes

`TAX_INVOICE` officiel, règles fiscales/homologation, hébergeur et région de stockage, résidence/rétention légales, restauration de l'environnement de production, imprimante physique et PSP : `EXTERNAL_PENDING` / `NOT_CONFIGURED`. Le travail technique ne vaut pas autorisation commerciale ni certification.

La migration et l'implémentation ne commencent qu'après gel des contrats/OpenAPI sur PR dédiée. C6–C8, 10B–12, Monarque Auth et l'application ZAMUREK restent hors périmètre.
