# C5 — Contrat normatif des documents commerciaux et rendus POS

**Statut : CONTRAT GELÉ — C5.1–C5.4 techniquement livrés sur `main@478120546efb31a0f1051f9472b40ce3dbebce9b`; voir les preuves de clôture dans [Docs/138](138_C5_4_HARDENING_CLOSURE_EVIDENCE.md). Les prérequis de production restent externes et non validés.**

**Baseline de C5.1 :** `main@290a8414ecf09c82a6c95404fc718f79611bd73f`; CI PR #205 [run #43741502527](https://github.com/jupi-z/Monarque-Connect/actions/runs/43741502527) et post-fusion `main@7fda31ce8f0d33d94eb8952bd32ff126cd86b68a` [run #43742193273](https://github.com/jupi-z/Monarque-Connect/actions/runs/43742193273) réussies. C4 CASH V1 clôturé, issue #190 fermée.

**Suivi :** issue [#204](https://github.com/jupi-z/Monarque-Connect/issues/204).

## 1. But et frontières

C5 transforme les données canoniques déjà validées par Sales/POS en documents commerciaux consultables et imprimables. Le Core conserve les sources de vérité : `PosSale`, `Invoice`, `PaymentRecord`, `PosRefund`, `CashMovement` et leurs snapshots. Le rendu n'écrit jamais un second ledger et ne modifie aucune transaction source.

C5 fournit un reçu commercial technique (`RECEIPT`) et des représentations imprimables A4 et thermiques 58/80 mm. Il ne fournit ni fiscalisation officielle, ni certification, ni numéro réglementaire, ni QR fiscal, ni déclaration de conformité. `TAX_INVOICE` reste une catégorie distincte et non émissible comme document officiel en l'absence d'une politique juridictionnelle validée et d'une activation séparée.

Le module Documents et son `StorageAdapter` sont réutilisés. `MemoryStorageAdapter` reste réservé au développement et aux tests. C5 ajoute un adaptateur durable S3-compatible sans imposer un fournisseur, une région ou une politique de résidence. Aucun PSP, imprimante physique, fournisseur fiscal ou stockage de production ne doit être configuré par cette livraison.

## 2. Modèle de lecture et contenu canonique

Le rendu s'appuie sur les snapshots immuables de la vente et de la facture. Il ne relit pas les prix ou politiques vivantes de C3 pour reconstruire les montants. Les valeurs minimales du document sont : référence POS et facture interne, date effective de la vente, vendeur/établissement tels que snapshotés, lignes, quantités/unités, devise, montants et taxes tels que validés, paiement CASH, montant reçu et rendu, et référence de remboursement lorsqu'un reçu de remboursement est produit.

**Compatibilité des ventes historiques :** les lignes et montants C4 sont snapshotés, mais le schéma C4 ne conserve pas le nom du vendeur ni celui de l'établissement au moment de la vente. Une migration C5 additive ajoute ces champs aux nouvelles ventes; le service POS les capture dans la transaction de confirmation. Les ventes antérieures gardent ces champs `NULL` et ne sont pas complétées depuis les noms courants, car cette reconstruction ne prouverait pas leur état historique. Tant que ces libellés historiques manquent, la génération d'un reçu qui les exige échoue sans créer de document disponible. Les identifiants d'organisation et d'établissement restent conservés comme provenance; aucun transfert d'adresse ou autre donnée non requise n'est implicite.

Une facture interne et un reçu POS sont deux représentations commerciales liées aux mêmes faits. Le reçu n'est pas une facture fiscale. Les reçus de remboursement sont des documents compensatoires qui référencent le reçu d'origine et le `PosRefund`; ils ne remplacent ni ne réécrivent les écritures d'origine. La V1 n'invente pas de document de remboursement partiel puisque C4 V1 ne livre que le remboursement total CASH.

Chaque document généré conserve un snapshot JSON canonique versionné, le type, le format, la langue explicite ou valeur de politique, la version du template, le hash du snapshot, l'identifiant de l'agrégat source, son tenant/établissement/produit, la date de rendu, le média, la taille et le SHA-256 du binaire. Toute régénération après changement de template crée une nouvelle révision liée; les octets déjà générés ne sont jamais écrasés.

La persistance utilise `Document` comme objet binaire privé et une relation C5 dédiée `CommercialDocumentRender` pour les métadonnées/snapshot de rendu. Cette relation porte `organizationId`, `establishmentId`, `documentId`, le type source (`POS_SALE`/`POS_REFUND`), `sourceId`, `productCode`, `format`, `locale`, `templateVersion`, `snapshotVersion`, `snapshotJson`, `snapshotHash`, `revision`, `renderedAt` et une référence nullable `supersedesRenderId`. Des clés étrangères composites imposent le même tenant et établissement que le document et le même tenant dans la chaîne des révisions. Une contrainte unique couvre le document et une autre couvre la révision dans la portée `(organizationId, sourceType, sourceId, type, format, revision)`; une contrainte de base impose une première révision égale à 1 puis une progression exacte depuis une révision précédente de même source/type/format. Le snapshot et l'identité de source deviennent immuables après insertion; le statut et checksum de l'objet restent dans le `Document` canonique soumis à son cycle de vie existant. Les liens `POS_SALE` et `POS_REFUND` sont ajoutés à `DocumentLinkTargetType`, avec FK tenant-scoped uniquement lorsque la relation Prisma peut garantir les deux côtés; sinon le service valide la cible en transaction et teste l'invariant PostgreSQL correspondant.

Une table additive `CommercialDocumentRenderJob` conserve l'intention durable, le snapshot déjà validé, sa portée et son état reprenable. Elle n'alloue pas de ligne `Document` avant de connaître les octets rendus, car `Document.byteSize` est obligatoire et ne peut pas être fictif. L'événement `render_requested` et le job sont créés atomiquement; le rendu et le stockage s'exécutent hors transaction; `Document`, `CommercialDocumentRender`, le rattachement du job, l'audit et l'événement `available` sont finalisés atomiquement après vérification du binaire. L'état du job n'est pas une seconde source de statut du document : il ne fait que suivre la commande/reprise.

## 3. Formats et génération

- Rendu serveur déterministe PDF pour A4 et reçu thermique 58/80 mm, avec versions de template explicites.
- La mise en page ne fait aucune interprétation fiscale et n'ajoute aucune taxe ou montant absent du snapshot autorisé.
- Le rendu s'exécute après le commit de la vente/remboursement, depuis une commande HTTP dédiée et hors transaction SQL. Une indisponibilité du renderer ou du stockage ne peut donc pas annuler une vente encaissée; elle laisse un travail de rendu durable et reprenable par rejeu autorisé de la commande.
- L'impression physique appartient au client périphérique et intervient hors transaction SQL. C5 peut fournir le fichier à imprimer et ses métadonnées; aucun succès d'impression matérielle n'est revendiqué par une réponse API.
- La génération utilise un moteur sans exécution de HTML arbitraire, sans ressources réseau dans le renderer et avec limites explicites de taille/temps.

## 4. Stockage, reprise et disponibilité

L'adaptateur S3-compatible utilise un bucket privé, des clés opaques générées côté serveur, chiffrement en transit et configuration de chiffrement au repos fournie par l'environnement. Les téléchargements restent soumis à `AuthorizationService`, droits sur la vente/facture, établissement et tenant; aucune URL publique ou durable n'est retournée. Les éventuelles URLs présignées sont courtes, limitées à un objet et ne remplacent pas l'autorisation applicative.

Le flux est : transaction SQL d'enregistrement du job/référence → génération hors transaction → écriture objet et vérification taille/SHA-256 → transaction courte de finalisation, audit et Outbox. Les objets orphelins sont supprimés par une tâche de réconciliation idempotente après délai de sûreté. Une erreur laisse un état reprenable, sans document `AVAILABLE` mensonger. Le téléchargement vérifie l'état, la portée et l'intégrité avant de streamer.

Les tests GitHub Actions utilisent un service S3-compatible éphémère, des buckets/clefs uniques par exécution et un nettoyage garanti. Cette preuve démontre le contrat de l'adaptateur et non la disponibilité, la sauvegarde, la résidence ou la restauration d'un fournisseur de production. La clôture de déploiement exige une configuration réelle ainsi qu'un essai de restauration dans l'environnement cible.

## 5. API et autorisations

Routes normatives C5.1, exposées en runtime par C5.3 :

- `POST /api/v1/organizations/{organizationId}/pos/sales/{posSaleId}/receipt` avec `Idempotency-Key` et `{ format: "A4" | "THERMAL_58" | "THERMAL_80", locale? }`.
- `POST /api/v1/organizations/{organizationId}/pos/refunds/{posRefundId}/receipt` avec la même forme, pour le reçu de remboursement lié.
- `GET /api/v1/organizations/{organizationId}/documents/{documentId}` pour métadonnées/révision.
- `GET /api/v1/organizations/{organizationId}/documents/{documentId}/content` pour le binaire, reprenant l'autorisation de lecture de la source et le contrôle d'intégrité.

La commande de reçu ne crée pas un second document financier et n'altère pas l'agrégat C4. C5.3 attend le rendu et la vérification du stockage puis retourne un `Document` `AVAILABLE` et l'indicateur `replayed`; une indisponibilité retourne `503` et conserve le job en `RETRYABLE`. La commande identique rejouée retourne la même ressource; un job déjà en cours retourne `409` et peut être rejoué avec la même clé. Une correction de template crée explicitement une nouvelle révision; le client ne choisit pas la version du template. Les identifiants fournis par le client ne sont jamais preuve d'accès.

La commande exige `DOCUMENTS/documents:write` pour créer le rendu, `DOCUMENTS/documents:read` pour ne retourner un document que l'acteur peut ensuite consulter, et `CASH/pos:reports:read` pour la source commerciale. Elle vérifie organisation, établissement, produit `MONARQUE_CONNECT`, existence de l'agrégat, statut final, et liaison de tous les objets. Les routes de lecture et téléchargement reprennent la même politique. Les refus hors tenant ou hors scope ne révèlent pas l'existence de l'objet.

La génération est idempotente pour `(tenant, sourceType, sourceId, documentType, format, templateVersion, snapshotHash)`. Une même clé avec commande différente renvoie `409`; un rejeu identique retourne la révision existante sans nouvelle génération ni nouvel événement de création. Les autorisations sont revalidées avant de rendre une réponse de rejeu ou un flux.

## 6. Atomicité, audit et événements

Le fait commercial et ses écritures restent ceux de C4. Le rendu synchrone dans la commande HTTP n'est pas inclus dans la transaction financière. La création d'une demande durable et de son événement Outbox est atomique; la finalisation d'une révision avec checksum, taille, statut et événement est atomique en base après confirmation de l'objet. Un bail PostgreSQL court empêche les uploads concurrents et le nombre de tentatives est plafonné. Les mutations de statut sont idempotentes et auditables. L'Outbox ne transporte ni le contenu binaire ni le texte privé complet du reçu; il publie le type, le format et le hash du snapshot strictement nécessaires.

La concurrence de deux demandes identiques est arbitrée par contrainte d'unicité PostgreSQL et traitement idempotent. Une révision différente exige une nouvelle commande autorisée et conserve la précédente. Une révocation bloque immédiatement les lectures applicatives; la suppression physique objet suit la politique de rétention explicitement configurée et n'efface pas les preuves/audits.

## 7. Fiscalité et politiques

Les règles de taxe présentes dans les snapshots C3 sont restituées telles qu'acceptées; C5 ne choisit pas de taux, juridiction, statut légal ou format d'homologation. Les documents affichent une distinction claire entre reçu commercial et facture interne. Les fonctions `TAX_INVOICE`, numérotation fiscale, signature, transmission publique et QR DGI sont désactivées/non livrées jusqu'à preuve réglementaire, spécification vérifiée et autorisation de mise en œuvre distincte.

## 8. Migrations et compatibilité

Toute migration est additive. Elle ne réécrit ni `Invoice`, ni `PosSale`, ni les snapshots C3/C4, ni les identifiants ou montants historiques. Les documents existants de Phase 8 gardent leurs statuts et cycles. Les rendus C5 sont des objets Documents liés par une référence typée, tenant-scoped, sans dupliquer le registre `Document`.

Le déploiement suit expand → code compatible → backfill/reconciliation reprenable → contraintes, sans migration destructive. Les scripts vérifient base vide et upgrade des baselines supportées. Une erreur de rendu se récupère par reprise/forward-fix; aucune restauration d'une sauvegarde de production n'est prétendue.

## 9. Plan des lots et gates

### C5.1 — Contrat et OpenAPI

Geler modèles/revisions, API, événements, permissions, templates, politiques de rétention, erreurs et compatibilité. Tests contractuels et revue de migration avant tout schéma métier.

### C5.2 — Métadonnées et stockage durable

Ajouter les seules relations/champs nécessaires, adaptateur S3-compatible, vérification binaire/checksum, reprise, révocation, nettoyage et tests PostgreSQL contre un service S3 éphémère. Préserver la configuration fail-closed en production.

### C5.3 — Rendu commercial

Templates/versionnement, reçu de vente et de remboursement A4/thermique depuis snapshots canoniques, API de demande/statut/téléchargement, sécurité et événements atomiques.

### C5.4 — Durcissement et clôture

Concurrence/idempotence, tests de pannes, tests E2E binaires et multi-tenant, migration vide/upgrade, réconciliation, documentation et CI post-fusion.

Chaque lot fait l'objet d'une PR et CI PR + post-fusion verte avant le suivant. C5 n'autorise aucun travail C6–C8.

## 10. Matrice d'acceptation minimale

- Même snapshot/version produit exactement le même document; changement de template produit une nouvelle révision et conserve les anciens octets.
- Aucun contenu de vente/facture d'un autre tenant ou établissement n'est consultable ou devinable.
- Acheteur/agent sans authentificateur et autorisation correspondants n'accède pas aux rendus.
- Octets vides, taille divergente, checksum divergent, objet absent ou corrompu ne peuvent obtenir l'état disponible.
- Les retries, crashs entre objet et base, réconciliation et révocation ne créent ni fichier disponible fantôme ni perte de trace.
- Deux requêtes concurrentes identiques donnent une seule révision; payload divergent est refusé.
- Reçu de vente/restauration indique les montants snapshotés, dont rendu de monnaie exact de C4; aucun recalcul des prix ou FX.
- `TAX_INVOICE` ne peut être émis comme document fiscal officiel et aucune mention d'homologation n'est produite.
- C4 CASH reste valide même si le renderer ou le stockage est indisponible; la demande de document demeure en erreur/reprise explicite.
- Prisma/OpenAPI, lint, typecheck, migrations, unit, PostgreSQL, HTTP E2E, build et smoke passent sur CI PR et post-fusion.

## 11. Limites explicites

Le contrat n'établit pas de fournisseur de stockage de production, de politique de résidence/rétention légale, de restauration réelle, d'imprimante matérielle, de PSP, de règles fiscales validées ou d'homologation. Ces points sont `EXTERNAL_PENDING`; ils ne peuvent être décrits comme résolus par des tests synthétiques. La disponibilité du service de rendu est une capacité technique, distincte de la commercialisation.
