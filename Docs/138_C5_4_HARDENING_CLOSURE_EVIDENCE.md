# C5.4 — Preuves de durcissement et clôture technique

**Statut : `TECHNICALLY_CLOSED`**  
**Main vérifié :** `478120546efb31a0f1051f9472b40ce3dbebce9b`  
**PR :** [#210 — C5.4 harden document storage integrity and recovery](https://github.com/jupi-z/Monarque-Connect/pull/210)  
**Issue :** [#204](https://github.com/jupi-z/Monarque-Connect/issues/204)

## Portée livrée

La C5.4 a renforcé le stockage et la reprise des documents commerciaux, sans modifier les modèles financiers, les snapshots historiques ni les migrations fusionnées.

- Le téléchargement vérifie que les métadonnées d'intégrité existent, transmet la taille et le SHA-256 enregistrés à l'adaptateur, vérifie les métadonnées checksum S3 avant de servir le flux, puis compte et hache les octets réellement lus.
- Les objets remplacés, tronqués, trop longs, incomplets ou portant un checksum différent échouent en mode fermé.
- L'adaptateur S3 expose une liste paginée limitée au préfixe `documents/`.
- Le service `DocumentStorageReconciliationService` et la commande `npm run documents:reconcile-storage` inspectent les objets sans afficher leurs clés. Le mode simulation est le défaut; `--apply` est explicite. L'âge minimum est 24 heures, les dates inconnues et les documents encore référencés sont conservés, et la référence est revérifiée juste avant suppression. Un échec de suppression est rapporté et pourra être réessayé sans effet de bord.
- Les tests couvrent remplacement/troncature d'objet, listing, isolation des objets référencés, objets révoqués, dry-run, échec transitoire et reprise de suppression. Les tests E2E existants couvrent concurrence/idempotence du rendu, contrôle tenant/établissement, checksum du contenu et reprise du rendu après interruption de stockage.

## Historique CI et corrections

| Événement | SHA | Résultat |
|---|---|---|
| Premier passage PR #210, run [#43841327923](https://github.com/jupi-z/Monarque-Connect/actions/runs/43841327923) | `cd007e691b859e2ceb655e85f59fac9f313e8788` | Échec au lint de trois diagnostics du nouveau test; aucune étape de test/build ultérieure n'a été exécutée. |
| PR #210 finale, run [#43841719745](https://github.com/jupi-z/Monarque-Connect/actions/runs/43841719745) | `3a76868c604827c040f02b4656ddce6afbf2843e` | CI complète réussie. |
| Fusion PR #210 | `478120546efb31a0f1051f9472b40ce3dbebce9b` | Commit de fusion réel sur `main`. |
| CI post-fusion, run [#43843194439](https://github.com/jupi-z/Monarque-Connect/actions/runs/43843194439) | `478120546efb31a0f1051f9472b40ce3dbebce9b` | CI complète réussie. |

Les deux exécutions réussies ont utilisé le pipeline Backend CI GitHub-hosted complet, comprenant le lint, le typecheck, Prisma, preuves de migrations, OpenAPI/contrats, tests unitaires, tests PostgreSQL, E2E HTTP, répétitions de régression, build et smoke HTTP, ainsi que le nettoyage des ressources isolées. Aucun test lourd n'a été lancé sur le poste local. C5.4 ne comporte aucune migration.

## Limites et risques résiduels

La validation porte sur les environnements synthétiques et le stockage S3-compatible éphémère en CI. Elle ne démontre pas la disponibilité, la résidence, les politiques de rétention ou la restauration d'un stockage de production. Aucun fournisseur ou bucket de production n'est configuré. La fiscalisation officielle, l'homologation, l'impression physique, le PSP et la conformité réglementaire restent `EXTERNAL_PENDING` / `NOT_CONFIGURED` selon le cas.

La commande de rapprochement est conçue pour un lancement opérateur contrôlé; elle n'est pas planifiée automatiquement. La fréquence d'exécution, les alertes et le processus opérationnel de restauration doivent être établis pour l'environnement de production.

## Verdict

**GO pour commencer C6 au niveau technique**, sous réserve des gates propres à C6. Ce verdict ne vaut ni validation commerciale de C5, ni validation fiscale, ni autorisation de déploiement en production.
