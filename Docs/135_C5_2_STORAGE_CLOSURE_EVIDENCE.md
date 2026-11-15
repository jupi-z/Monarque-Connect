# C5.2 — Preuves de clôture du socle de stockage

**État : `DONE` pour le périmètre technique C5.2.** C5.3 (rendus commerciaux) et C5.4 (durcissement et clôture de la phase) ne sont pas inclus dans cette acceptation.

## Livraison

- PR [#206 — Durable C5 storage foundation](https://github.com/jupi-z/Monarque-Connect/pull/206), fusionnée par squash.
- SHA validé sur la PR : `5295374c2285a8184cb7d86925b48057d89210c9`.
- Commit de fusion sur `main` : `41707a811a732e4832b3834111c41f459822ff76`.
- Branche `main` vérifiée à ce commit après fusion.

## Vérifications GitHub Actions

| Étape | Exécution | SHA | Résultat |
|---|---|---|---|
| CI de la PR #206 | [Run #43749450098](https://github.com/jupi-z/Monarque-Connect/actions/runs/43749450098) | `5295374c2285a8184cb7d86925b48057d89210c9` | `success` |
| CI post-fusion `push` sur `main` | [Run #43750624198](https://github.com/jupi-z/Monarque-Connect/actions/runs/43750624198) | `41707a811a732e4832b3834111c41f459822ff76` | `success` |

Les jobs `validate-pr / validate` et `validate-main / validate`, ainsi que leurs étapes de nettoyage, sont terminés avec succès. Le job non applicable à l'événement opposé est marqué `skipped` par le workflow conditionnel.

## Périmètre validé

- Adaptateur S3-compatible avec clés opaques, transfert binaire, vérification de taille et SHA-256, lecture exacte et révocation.
- Réessai idempotent du même contenu; conflit si une même opération d'upload est réutilisée avec un contenu divergent.
- Métadonnées de rendus commerciaux versionnées et append-only, avec rattachement tenant/établissement et lignage contrôlés par PostgreSQL.
- Exécution d'intégration CI sur un service S3-compatible éphémère SeaweedFS et PostgreSQL; vérification incluse dans le job complet de validation.
- Environnement local non sollicité pour les tests lourds, conteneurs ou builds, compte tenu de la contrainte matérielle signalée.

## Régressions trouvées et corrigées avant fusion

Les précédentes exécutions ont mis au jour et permis de corriger :

1. Des images de service MinIO qui n'étaient plus récupérables anonymement dans le runner. Le workflow utilise désormais l'image SeaweedFS publiée sur GHCR.
2. Une contrainte Prisma un-à-un incompatible avec la clé composée de tenant et d'établissement; le modèle, la migration non fusionnée et le vérificateur ont été alignés sur la clé composée.
3. Une fixture de test de rendu qui référençait un acteur absent de `User`, et une déclaration de taille excessive qui levait synchroniquement au lieu de rejeter la promesse attendue par le contrat.

L'intégration S3 réelle dans la CI PR a réussi pour le contenu, le checksum, le replay identique, le rejeu divergent, la lecture/révocation et le token forgé. La suite complète a ensuite réussi sur le SHA final de la PR, puis sur le commit de fusion.

## Limites qui restent ouvertes

- Le moteur de rendu PDF reçu commercial n'est pas livré (C5.3).
- Aucun fournisseur ou bucket de stockage de production n'est configuré; le backend refuse la configuration de production incomplète.
- Sauvegardes/restauration, politiques de résidence et rétention, fiscalisation officielle, PSP et autorisation commerciale demeurent des gates distincts.
- Cette preuve ne déclare pas G-07T complet ni la Phase C5 terminée.

## Décision

C5.2 est accepté techniquement après CI PR et CI post-fusion vertes. Le travail suivant reste C5.3 — génération des reçus commerciaux depuis les snapshots validés — puis C5.4. Aucun fournisseur de production ou statut réglementaire n'est présumé.
