# Maintenance post-C7 et hygiène des branches

**Périmètre :** correction de contrat et durcissement ciblé après la clôture de C7. C7 reste `DONE`; le rapport historique [Docs/142](142_C7_CLOSURE_EVIDENCE.md) et ses critères de clôture ne sont pas réécrits. C8 n'est pas commencé.

## Curseur du catalogue public

### Constat et risque

Avant cette maintenance, le curseur était du JSON Base64URL non signé. Le service vérifiait que son organisation, produit et établissement correspondaient à la route, puis utilisait sa date et son identifiant comme borne de pagination. Les requêtes SQL continuaient à imposer côté serveur l'organisation, le produit, l'établissement actif, le statut publié, l'offre active et les références publiques actives. Un curseur modifié ne permettait donc pas de lire une offre privée ou un autre tenant; il permettait toutefois de sauter/revisiter des entrées déjà publiées et contredisait le critère C7 documenté de rejet d'un curseur falsifié.

### Correction

Les curseurs sont désormais signés en HMAC-SHA-256 avec comparaison en temps constant. La vérification de signature précède le décodage et l'utilisation de la borne. Le scope reste vérifié et les dates/UUID sont validés strictement. L'identité d'autorisation demeure entièrement fournie par les filtres serveur; le curseur ne constitue jamais un justificatif d'accès.

La clé dédiée `PUBLIC_CATALOG_CURSOR_SECRET` doit contenir au moins 32 octets aléatoires et ne doit pas réutiliser les secrets JWT, Billing ou Documents. Sans clé valide, l'API de catalogue public échoue fermée (503). La rotation invalide les curseurs déjà distribués; les clients recommencent alors la pagination depuis la première page. Les curseurs ne sont pas des ressources durables.

Le test E2E C7 déforme le timestamp du payload tout en conservant la signature d'origine et exige un `400`. Les tests de scope inter-tenant existants restent en place. Les filtres publics existants demeurent la protection d'accès aux données.

### Compatibilité et limites

La forme des curseurs reste opaque au contrat HTTP, mais les anciens curseurs Base64 non signés ne sont plus acceptés après cette correction. Ils ne persistent aucune donnée et peuvent être remplacés en redémarrant la pagination. Aucun changement de schéma ou de route n'est requis. Les gates de production de C7 restent inchangés : identité Buyer/OIDC, réservations, limitation distribuée, PSP, fiscalisation officielle, déploiement et supervision ne sont pas livrés ou validés.

## Statuts documentaires

`Docs/141` indique maintenant C7 `DONE`; les snapshots anciens de `Docs/105` sont explicitement étiquetés historiques et les en-têtes courants de `Docs/105`, `Docs/108`, `Docs/21` et du README reflètent C0–C7 clôturés et C8 non commencé. `Docs/142` reste intact comme preuve historique de clôture C7.

## Politique permanente de branches

Une branche est créée pour une tâche, liée à une PR et supprimée après confirmation de la fusion et de la CI post-fusion, si elle n'est ni utilisée par un worktree ni porteuse d'un travail unique. GitHub `delete_branch_on_merge` est activé; les références locales obsolètes sont ensuite supprimées par `git fetch --prune`. Les branches incertaines, protégées, utilisées ou non intégrées sont conservées. Aucun historique n'est réécrit et aucune branche `main` n'est supprimée.

Les nombres de branches supprimées/conservées et la configuration GitHub effectivement observés pendant cette intervention sont consignés dans le rapport de livraison associé; ils ne sont pas codés comme valeurs permanentes dans cette politique.
