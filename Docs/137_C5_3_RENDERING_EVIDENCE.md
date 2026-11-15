# C5.3 — Rendu des reçus commerciaux : preuves d'exécution

**État : `IN_PROGRESS` — implémentation préparée sur la branche `monarque/c5-commercial-rendering`; aucune CI de PR n'a encore validé ce SHA.**

Cette note distingue les changements présents des contrôles qui restent à exécuter. Elle ne déclare pas C5.3 clôturé.

## Baseline

- Baseline `main` vérifiée avant les changements : `8fa2665a88605ae2843a398d7e6ba379ea1b390b`.
- CI post-fusion correspondante : [Backend CI #43752777625](https://github.com/jupi-z/Monarque-Connect/actions/runs/43752777625), succès sur cette baseline.
- La branche de travail n'a pas encore de commit ni de PR au moment de la préparation de cette preuve.

## Implémentation présente

- Snapshot de reçu POS provenant des lignes de facture, paiement CASH, tender et identité d'établissement/seller figés à la confirmation C4. Les ventes antérieures où ces deux derniers libellés sont absents échouent en mode fail-closed; aucun backfill depuis les noms courants n'est prévu.
- Renderer PDF déterministe pour A4, 58 mm et 80 mm, avec limite de 200 lignes, 4 MB de sortie, validation de champs et rapprochement entier des montants à 4 décimales.
- Reçus de remboursement limités au remboursement intégral actuellement livré par C4; les écritures historiques de vente ne sont pas modifiées.
- Jobs PostgreSQL idempotents avec snapshot hashé, bail de traitement, huit tentatives maximum, état `RETRYABLE` et finalisation `AVAILABLE` seulement après vérification des octets et du SHA-256 par l'adaptateur.
- Génération et appels StorageAdapter hors transaction SQL. Demande et Outbox sont transactionnels; finalisation Document/Job/Audit/Outbox est transactionnelle après `completeUpload`.
- Routes POST POS déclarées dans OpenAPI, gardées par `DOCUMENTS/documents:write` et `CASH/pos:reports:read`, avec scope d'établissement et contrôle de la cible POS. Les lectures et téléchargements continuent d'utiliser les autorisations Documents existantes.
- La commande HTTP est synchrone côté rendu, mais son job est durable; un retry autorisé avec la même clé reprend un état non disponible. Une requête concurrente en cours renvoie `409`.
- Aucun document fiscal (`TAX_INVOICE`), PSP, impression matérielle ou stockage de production n'est ajouté.

## Police embarquée

- Police : Noto Sans variable, source [Google Fonts — OFL/notosans](https://github.com/google/fonts/tree/main/ofl/notosans).
- Licence `OFL.txt` copiée avec l'asset et incluse dans le build.
- SHA-256 `NotoSans-Variable.ttf` : `bfb7bb691513f12e734dc346c03a03f784912432d7e3fa8e56efcf906fe86b3d`.
- SHA-256 `OFL.txt` : `cee9892f9f0cc8fe882c9e9537ee6a89621d86ee7ceaf70b02e2b2b1c25c061a`.
- Aucun téléchargement de police à l'exécution.

## Tests ajoutés, exécution non encore prouvée

- Tests unitaires de rendu : signature PDF, dimensions A4/58/80, contenu montant/tender, Unicode, limites, hash reproductible, contenu modifié et reçu de remboursement.
- Tests unitaires de mapping des snapshots depuis sources C4 et refus de snapshots historiques incomplets ou incohérents.
- Extension de l'E2E C4 PostgreSQL : rendu du reçu de vente après remboursement, rendu du reçu de remboursement, téléchargement binaire, checksum, présentation inchangée après renommage des données vivantes, rejeu concurrent et séquentiel, payload divergent, échec de stockage/reprise, refus sans authentification et refus cross-tenant.
- Contrat OpenAPI : chemins, permissions, modules, `Idempotency-Key`, formats, état `AVAILABLE` et réponse `503`.
- Test PostgreSQL des jobs, de l'immuabilité du snapshot, des contraintes de bail/tentatives, de l'Outbox atomique et des pannes Storage : `NOT_RUN` à ce stade et à compléter avant clôture C5.3.

## Contrôles en attente

Tous les résultats ci-dessous sont `NOT_RUN` sur le SHA de cette branche :

- Prisma validate/generate et migration depuis base vide et baseline historique.
- Lint, typecheck, audit dépendances et build production (y compris copie de la police).
- Tests unitaires, PostgreSQL et E2E sur GitHub-hosted.
- Validation OpenAPI/contracts et smoke HTTP.
- Échec contrôlé d'upload, retry, checksum divergente, concurrence de deux requêtes, rejeu après changement de permission et vérification qu'aucun document `AVAILABLE` fantôme n'existe.
- CI complète sur la PR puis CI post-fusion sur le SHA effectif de `main`.

Les CI et tests doivent être liés ici après exécution effective. C5.4, les règles fiscales, l'impression et le stockage durable de production restent hors de cette preuve.
