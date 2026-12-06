# Connect — quota mensuel des documents commerciaux générés

**Statut : intégration runtime conditionnelle; aucun plafond n'est activé par ce document ni ajouté aux forfaits actifs.** Ce contrat s'applique aux reçus PDF commerciaux réellement générés par `CommercialDocumentRenderService`, identifiés côté serveur comme `MONARQUE_CONNECT`.

## Règle comptée

Une unité est réservée pour chaque nouveau travail de génération de reçu commercial. Les reprises du même travail et les requêtes idempotentes réutilisent sa réservation. Une réservation est consommée uniquement lorsque le PDF est vérifié dans le stockage et que le rendu passe à `AVAILABLE`, au sein de la transaction qui finalise le document. Un échec définitif après le nombre maximal de tentatives libère la réservation.

Le quota est `MAX_COMMERCIAL_DOCUMENTS_MONTHLY`, unité `COUNT`, mode `PERIODIC`, période `UTC_CALENDAR_MONTH`. Il ne compte ni les téléchargements génériques, ni les pièces jointes, ni les factures émises par un fournisseur externe. Le stockage total reste hors de cette mesure.

## Atomicité et compatibilité

- Réservation et création du travail sont effectuées dans la même transaction PostgreSQL.
- Le ledger existant garantit l'idempotence et arbitre les générations concurrentes entre instances.
- Réservation, consommation et libération sont journalisées via les mécanismes existants.
- Les quotas sont appliqués uniquement si la version du forfait Connect effective configure explicitement le code ci-dessus avec le mode, l'unité et la période attendus.
- Les forfaits actifs, le mode pilote gratuit, les prix, les documents historiques, les autres produits et les anciennes API ne changent pas dans ce lot.
- Le rejeu d'un travail déjà disponible ne réserve ni ne consomme une unité supplémentaire.

Une réservation restée ouverte après arrêt brutal d'un processus est récupérable par le rejeu du même travail; une réconciliation automatisée des tâches anciennes reste à traiter avant de configurer de faibles plafonds en production. Les documents génériques enregistrent désormais une provenance produit dérivée côté serveur selon [le contrat de provenance des documents](157_DOCUMENT_PRODUCT_PROVENANCE.md); la mesure et l'application du plafond total de stockage restent un lot distinct.

## Preuves requises

La CI doit valider sur PostgreSQL réel : mode/quota absent sans effet; réservation et replay idempotents; refus atomique quand le quota mensuel est épuisé; commit à la finalisation; release des travaux non aboutis; changement de période au mois UTC suivant; aucun changement des plans/produits non configurés. Les tests de ce contrat ne constituent pas une activation tarifaire ou une preuve de coûts réels.
