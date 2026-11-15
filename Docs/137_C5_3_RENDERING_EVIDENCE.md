# C5.3 — Rendu des reçus commerciaux : preuves d'exécution

**État : `IN_PROGRESS` — implémentation et CI de PR validées sur le SHA `1656ca5a27295371ad6f587333b2bfa88d311f75`; fusion et CI post-fusion restent à vérifier. C5.3 n'est pas encore clôturé.**

Cette preuve distingue les contrôles effectivement réussis des gates restant ouverts. Une CI de PR ne prouve ni la fusion ni l'état du `main` après fusion.

## Baseline et livraison

- Baseline `main` avant changement : `8fa2665a88605ae2843a398d7e6ba379ea1b390b`.
- CI de baseline : [Backend CI #43752777625](https://github.com/jupi-z/Monarque-Connect/actions/runs/43752777625), réussite.
- PR de livraison : [#208 — feat(c5): render immutable commercial receipts](https://github.com/jupi-z/Monarque-Connect/pull/208), ouverte, en brouillon au moment de cette mise à jour.
- SHA de tête vérifié : `1656ca5a27295371ad6f587333b2bfa88d311f75`.
- CI PR sur ce SHA : [run #43767808431](https://github.com/jupi-z/Monarque-Connect/actions/runs/43767808431), événement `pull_request`, conclusion `success`; job `validate-pr / validate` réussi en 10m36s. `validate-main` est ignoré comme prévu sur une PR.
- La validation complète inclut Prisma, migration et preuves d'upgrade exécutées par le workflow, lint, typecheck, audit des dépendances, tests, OpenAPI/contrats, build et smoke HTTP. Les logs confirment notamment l'application réussie des migrations, la validation OpenAPI (231 opérations runtime et 18 opérations proposées) et les tests unitaires (53 fichiers, 232 tests réussis). Les tests E2E s'exécutent également dans le job et ont réussi; aucun test local intensif n'a été lancé.
- Cette CI ne constitue pas une preuve de CI post-fusion. Le merge SHA, le run post-fusion et le statut de `main` sont `NOT_RUN` tant que la PR reste ouverte.

## Implémentation présente

- Snapshot de reçu POS construit à partir des données canoniques figées à la confirmation C4. Les ventes historiques sans snapshot vendeur/établissement suffisant échouent en mode fail-closed; aucun backfill depuis les libellés courants n'est fait.
- Renderer PDF déterministe pour A4, 58 mm et 80 mm, avec limites de contenu/sortie et montants décimaux exacts.
- Reçus de remboursement limités au remboursement intégral actuellement livré par C4; les écritures historiques ne sont pas modifiées.
- Jobs PostgreSQL idempotents avec snapshot hashé, bail, tentatives bornées et état `RETRYABLE`; le document ne passe à `AVAILABLE` qu'après vérification du contenu et du SHA-256 par l'adaptateur.
- Génération et appels `StorageAdapter` hors transaction SQL. Demande/Outbox et finalisation Document/Job/Audit/Outbox sont atomiques dans leurs transactions respectives.
- Routes POS protégées par permissions Documents et rapport caisse, entitlement produit et scope établissement. Les refus testés incluent absence d'authentification, tenant différent, établissement hors scope et permission POS de rapport manquante; les refus ne créent pas de job.
- Les lectures et téléchargements réutilisent le cycle d'autorisation Documents existant.
- Aucun document fiscal officiel (`TAX_INVOICE`), PSP, impression matérielle ni stockage de production n'est livré.

## Police embarquée

- Noto Sans variable depuis [Google Fonts — OFL/notosans](https://github.com/google/fonts/tree/main/ofl/notosans); notice SIL OFL fournie avec l'asset et intégrée au build.
- SHA-256 `NotoSans-Variable.ttf` : `bfb7bb691513f12e734dc346c03a03f784912432d7e3fa8e56efcf906fe86b3d`.
- SHA-256 `OFL.txt` : `cee9892f9f0cc8fe882c9e9537ee6a89621d86ee7ceaf70b02e2b2b1c25c061a`.
- Aucun téléchargement de police à l'exécution.

## Couverture testée par la CI de PR

- Rendu unitaire : signature PDF, formats, contenu vente/remboursement, Unicode, limites, empreinte reproductible et validations de snapshots.
- PostgreSQL : job de rendu, immuabilité du snapshot, unicité source/acteur, contraintes de bail/tentatives et Outbox transactionnelle.
- HTTP E2E : vente et remboursement total, restitution binaire/checksum, présentation inchangée après modification des données vivantes, rejeu identique et divergent, concurrence, échec stockage/reprise, 401, isolation tenant, refus établissement et refus de permission POS.
- Contrats : OpenAPI et assertions de routes, permissions, en-têtes d'idempotence et réponses.
- Résultat observé sur le SHA ci-dessus : tous les checks requis du job `validate-pr / validate` sont verts. Les migrations historiques et la base vide couvertes par le workflow ont été validées dans ce run.

## Limites et étapes de clôture

- Fusion PR #208 : `NOT_RUN`.
- CI post-fusion sur le SHA réel de `main` : `NOT_RUN`.
- Impression sur matériel réel, stockage durable/région/rétention de production, sauvegarde/restauration de production et fiscalisation officielle : `NOT_RUN` ou `EXTERNAL_PENDING`.
- C5.4 : `PLANNED`; aucun travail C5.4 n'est inclus ni commencé.

C5.3 ne pourra passer à `DONE` qu'après revue finale du diff, fusion contrôlée, confirmation du SHA `main` et réussite de la CI post-fusion. Les gates commerciaux et réglementaires restent distincts de la clôture technique.
