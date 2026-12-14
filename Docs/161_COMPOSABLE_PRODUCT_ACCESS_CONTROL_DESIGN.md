# Contrat de conception — Autorisations composables, produits et établissements

**Statut : préparation d’architecture — aucun code ni droit runtime modifié.**
**Référence analysée :** Core main 57b32e1061c6386454931d5969282768cbe6a7fb, Frontend main b838f574116181f73a879ce62bc13a01d315f85a, ZAMUREK main 280093bf7d2e1e621afe0d4041deb51e49f424b4.
**Portée :** préparer une évolution additive du contrôle d’accès Connect afin qu’une personne puisse cumuler plusieurs fonctions, dans une organisation partagée par CONNECT et ZAMUREK.

## 1. Décision d’architecture

Conserver le Core transactionnel, User, Organization, Membership, les sessions, les entitlements et les resolvers de produit existants. Faire évoluer seulement l’attribution des permissions métier vers des profils composables, avec portée organisationnelle ou produit et portée par établissement.

Le modèle cible est hybride :
- RBAC composable : des profils lisibles regroupent des permissions d’action contrôlées par le Core.
- Scopes serveur : organisation, produit, établissement et ressource.
- Règles métier contextuelles : état de la ressource, terminal/session, propriété et contraintes opérationnelles.
- Entitlements : l’abonnement et la politique d’activation autorisent la capacité commerciale, jamais l’utilisateur à eux seuls.

Une personne conserve un seul User.id et une seule Membership par organisation. Elle peut recevoir plusieurs profils d’accès sans créer un second compte.

## 2. Constat du système actuel

- Membership porte un seul TenantRole et un scope d’établissement commun à tous les accès du membre. UpdateMembershipDto et CreateInvitationDto acceptent un rôle unique.
- AuthorizationService maintient une matrice statique rolePermissions. Les actions sont déjà assez fines pour former des profils, mais les affectations ne sont ni cumulables ni configurables par produit.
- requireModule est conservé pour les routes historiques Connect et résout uniquement l’entitlement MONARQUE_CONNECT. requireModuleForProduct valide le produit puis applique la même matrice globale de rôles avant de vérifier l’entitlement de ce produit.
- ProductCatalog, ProductModule, subscriptions, activations, entitlements et quotas sont scoppés par produit. Cette séparation commerciale est solide, mais elle ne représente pas encore le périmètre produit des permissions individuelles.
- Le frontend Équipe propose un seul rôle et un scope d’établissement de Membership; il ne propose pas de profils cumulés ou propres à un produit.
- OWNER et ADMIN ont les mêmes listes dans rolePermissions, même si des contrôles spéciaux distincts existent ailleurs.
- Le contrôle du dernier OWNER compte les propriétaires avant la transaction de mise à jour. Deux rétrogradations concurrentes peuvent donc passer le même contrôle. Aucun parcours applicatif d’ajout ou de transfert d’OWNER n’a été trouvé dans les DTO inspectés.
- Pour le remboursement POS, la commande vérifie request et approve sur le même principal. La validation à deux personnes est explicitement exclue de la V1 C4.5.

Ces constats sont des limites de modèle ou de flux identifiées dans le code. Ils ne prouvent pas, à eux seuls, une exploitation observée.

## 3. Invariants normatifs

Chaque décision d’accès doit appliquer l’intersection suivante :

    session vérifiée
    ET utilisateur actif
    ET organisation et membership actifs
    ET entitlement effectif pour le produit demandé
    ET module actif pour ce produit
    ET permission accordée par un profil compatible
    ET établissement dans le scope de l’attribution
    ET ressource appartenant au bon tenant et autorisée par sa policy métier

Règles obligatoires :
- Le client peut sélectionner un contexte; il ne peut jamais prouver un droit en envoyant organizationId, establishmentId, productCode, actorType, rôle ou identifiant de ressource.
- Aucun fallback entre produits. Une attribution CONNECT ne donne aucun droit ZAMUREK et inversement.
- Une souscription ou un entitlement ne donne aucun droit individuel.
- Une suspension globale de l’organisation reste prioritaire; une suspension produit ne suspend pas automatiquement l’autre produit.
- Les profils ne peuvent contenir que les permissions du registre serveur. Aucun code de permission arbitraire fourni par un tenant n’est exécuté.
- Les profils attribués sont cumulatifs par union de grants. Il n’existe pas de DENY par profil : pour retirer un accès, on retire l’attribution ou on suspend le principal. Entitlements, suspension et policies obligatoires restent des refus prioritaires.
- Une personne ne peut déléguer que des profils et permissions autorisés par sa propre capacité de gestion. Un administrateur ne peut pas s’accorder silencieusement un droit qu’il ne peut pas déléguer; les capacités d’OWNER restent distinctes et auditées.
- Chaque mutation d’accès est auditée et revalidée dans sa transaction. L’autorisation est lue depuis l’état serveur actuel, pas depuis un claim de rôle embarqué dans le JWT.

## 4. Modèle de données proposé

### 4.1 Membership

Membership reste l’appartenance à une organisation : User, organizationId, statut et identité métier interne. Les identifiants historiques et les relations existantes sont préservés.

Le rôle historique reste temporairement disponible comme indicateur de compatibilité. Il ne doit plus être la source finale des permissions après la migration contrôlée.

### 4.2 Profils et versions

Ajouter un registre de profils avec versions immuables :

| Entité | Rôle | Contraintes principales |
|---|---|---|
| AccessProfile | Profil système ou profil créé par l’organisation | portée ORGANIZATION ou PRODUCT; productCode obligatoire pour PRODUCT; propriétaire org explicite pour un profil personnalisé |
| AccessProfileVersion | Version publiée d’un profil | versions publiées non modifiables; changement par nouvelle version; état draft/published/retired; auteur, date et empreinte audités |
| AccessProfilePermission | Permission de la version | code présent dans l’allowlist serveur; unicité version + permission; compatibilité portée/module vérifiée côté serveur |
| MembershipAccessAssignment | Attribution d’une version à une Membership | dates et statut; produit hérité du profil; attributaire et motif audités; unicité empêchant les attributions dupliquées actives |
| AccessAssignmentEstablishment | Scope d’établissement de l’attribution | clés étrangères composées Membership/organisation/établissement; ALL ou sélection non vide |

Les profils SYSTEM sont gérés par migration/seed versionné. Un profil tenant peut uniquement choisir parmi les codes permis par le registre serveur et les produits effectivement disponibles pour l’organisation. Aucun profil ne peut éditer les permissions d’un autre tenant.

Pour les permissions transversales de gestion de l’organisation, employer une portée ORGANIZATION explicite. Pour les permissions métier, employer une portée PRODUCT explicite. Une permission ne peut pas être recopiée dans une portée différente par un administrateur.

### 4.3 Sens de composition

Les permissions de plusieurs attributions compatibles s’unissent. Les scopes établissement s’unissent uniquement pour les attributions concernées : l’accès à un établissement par un profil Finance ne donne pas le Stock sur ce site si l’attribution Stock ne couvre pas ce site.

Une opération exige toutes les couches : permission exacte, entitlement du module, scope produit, scope établissement, ownership de la ressource et policy opérationnelle. Une seule couche manquante entraîne un refus.

## 5. Rôles de gouvernance et profils de travail

OWNER demeure un rôle de gouvernance du tenant, notamment pour la continuité de propriété et la gestion des administrateurs. Il n’est pas un profil de métier. L’ajout, la désactivation, le transfert ou la rétrogradation d’un OWNER nécessite une commande dédiée et un audit renforcé.

ADMIN devient progressivement un profil de gestion configurable : gestion d’organisation, établissements et accès délégués. Il ne doit pas recevoir automatiquement toutes les permissions financières, de prix, de caisse ou de stock dans les nouvelles attributions.

Pendant la compatibilité, les anciens rôles sont représentés par des profils LEGACY immuables dont les permissions correspondent exactement à la matrice actuelle. Les profils plus étroits sont ajoutés sans modifier rétroactivement ces versions.

Profils fonctionnels initiaux à produire après inventaire exhaustif des routes :
- Commercial : CRM, offres/devis et commandes explicitement retenus.
- Finance : factures, paiements, dépenses et lectures financières autorisées.
- Stock et approvisionnement : catalogue nécessaire, inventaire et achats.
- Caissier : ouvrir/utiliser une session et encaisser; aucune administration de terminaux ou approbation de remboursement par défaut.
- Supervision de caisse : clôture, rapports et opérations explicitement retenues.
- Gestionnaire de projets : lecture/écriture des projets.
- Réseau B2B : publication, découverte, connexions et demandes selon permissions séparées.

Ces noms sont des profils d’accès, pas des catégories d’identité. Le même utilisateur peut en cumuler plusieurs.

## 6. Connect, ZAMUREK et forfait CONNECT

Un seul User et une seule Organization représentent la même entreprise. Monarque Connect reste le Core; ZAMUREK reste un produit spécialisé consommant ses contrats. Le système d’identité n’est pas dupliqué.

CONNECT gratuit est un choix commercial de forfait. Il ne donne aucun accès universel aux modules et ne change pas les permissions des membres. Les limites commerciales, les entitlements et les profils individuels restent trois décisions distinctes.

Pour un membre autorisé à Finance dans CONNECT et au Stock dans ZAMUREK, il faut deux attributions explicites, chacune avec productCode et scope d’établissement appropriés. La création d’un abonnement ZAMUREK ne crée pas automatiquement cette attribution.

À l’activation d’un nouveau produit, l’interface propriétaire doit demander quels membres reçoivent quels profils pour quels établissements. Les profils opérationnels ne sont pas assignés à toute l’organisation par défaut.

Cette règle est cohérente avec ADR-039 et le contrat C1. Elle complète la proposition ADR-040 de séparation PUBLIC/BUYER/MERCHANT-STAFF/OPERATOR sans la remplacer. ADR-040 PR #253 est encore ouverte au moment de la préparation; ses décisions ne sont donc pas réputées fusionnées.

## 7. Contrats API à ajouter de façon additive

Les chemins ci-dessous sont des propositions de contrat, à vérifier contre les conventions et versions OpenAPI avant implémentation :

| Opération | Contrat proposé |
|---|---|
| Lire l’accès effectif | GET /organizations/{organizationId}/members/{membershipId}/access; renvoie profils, produits, établissements et permissions effectives regroupées par domaine |
| Remplacer les attributions | PUT /organizations/{organizationId}/members/{membershipId}/access; payload complet, revision attendue, profils et scopes; réponse avec nouvelle revision |
| Lister les profils assignables | GET /organizations/{organizationId}/access-profiles?productCode=...; ne retourne que les profils visibles et assignables par l’acteur |
| Créer un profil personnalisé | POST /organizations/{organizationId}/access-profiles; sélection de permissions existantes, portée unique, validation de délégation et audit |
| Publier une nouvelle version | POST /organizations/{organizationId}/access-profiles/{profileId}/versions; publication atomique; les attributions existantes restent sur leur version |
| Inviter un membre | Invitation acceptant plusieurs profils par produit et par scope, tout en conservant le contrat historique pendant la période de compatibilité |

Les API historiques role/scope restent lisibles pendant la migration. Les PATCH historiques continuent de produire exactement le comportement actuel et mappent seulement vers le profil de compatibilité défini; ils ne doivent ni créer des permissions personnalisées ni élargir une attribution.

La réponse capabilities existante ne change pas silencieusement de forme. Une projection versionnée ou un endpoint d’accès effectif distinct expose les permissions regroupées. Aucun code secret ou information privée n’est retourné.

## 8. Correctif préalable OWNER et changements d’accès

Traiter l’invariant du dernier OWNER dans une tranche isolée :
1. Entrer dans une transaction PostgreSQL.
2. Verrouiller la ligne Organization, ou un verrou transactionnel équivalent partagé par toutes les opérations OWNER de ce tenant.
3. Relire et verrouiller les memberships ciblées.
4. Calculer le nombre d’OWNER actifs dans la transaction.
5. Refuser la mutation si elle laisserait zéro OWNER actif.
6. Enregistrer mutation, AuditEvent et Outbox dans la même transaction.
7. Tester deux rétrogradations concurrentes sur PostgreSQL réel; exactement une peut réussir si deux owners deviennent un seul.

Ajouter un transfert explicite avec confirmation de l’ancien et du nouvel owner, ou une procédure de récupération sécurisée documentée. Ne pas faire du transfert une simple sélection du rôle dans un formulaire.

Toute mutation d’attribution revalide dans la transaction le membership de l’acteur, sa capacité de délégation, le statut tenant, le produit autorisé, les versions actives de profil et les établissements. Révocation et opération métier concurrentes doivent suivre la policy transactionnelle existante.

## 9. Migration et compatibilité

Migration expand/compatibility/activate, sans réécrire les anciennes migrations :
1. Ajouter les tables, clés étrangères, index, contraintes et seeds des profils, sans modifier les rôles actuels.
2. Générer une correspondance vérifiable rolePermissions → LEGACY profile version; comparer les sets d’actions permission par permission.
3. Préparer l’attribution des profils historiques pour les produits déjà effectivement accessibles à la date de bascule. Aucun nouveau produit activé ultérieurement ne reçoit des accès individuels automatiquement.
4. Exécuter un mode shadow : calcul ancien et nouveau, comparaison des décisions et métriques de divergence sans changer les refus ni les autorisations.
5. Activer le nouveau resolver par tenant pilote ou feature flag serveur; garder un rollback applicatif vers la lecture du rôle tant que les migrations sont additives.
6. Activer l’administration frontend, mesurer les refus et écarts, puis migrer progressivement les tenants.
7. Ne retirer le rôle legacy qu’après preuve d’une couverture complète et d’une période de compatibilité acceptée.

Les tests couvrent une base vide, la mise à niveau depuis l’état main, la reprise après interruption, l’idempotence du backfill et la conservation exacte des décisions existantes. Aucun changement rétroactif d’entitlement, d’abonnement ou de droits historiques n’est acceptable.

## 10. Tests obligatoires

### Permissions et délégation
- Un membre peut cumuler Finance + Stock sans second User ni Membership.
- Le même code d’action, accordé pour CONNECT, est refusé dans ZAMUREK sans attribution ZAMUREK, et inversement.
- Une permission de gestion d’organisation ne donne pas automatiquement un droit métier.
- Un ADMIN ne peut s’accorder ou déléguer une permission qu’il ne détient pas ou qui n’est pas dans sa délégation.
- Un profil personnalisé ne peut inventer un code permission, changer de portée ni référencer un autre tenant.
- Une modification de profil crée une version; les anciennes attributions restent reproductibles.
- Retirer une attribution retire le droit lors de la prochaine requête; aucun ancien JWT ne conserve une permission.

### Scopes et ressource
- Organisation A contre B, établissement non attribué, produit suspendu, produit absent et module désactivé.
- Identifiants organizationId, establishmentId, productCode, membershipId, actorType et profileId falsifiés.
- BOLA/IDOR sur ressource directe, listes, recherche, export, pièces jointes et commandes.
- Profil Stock sur établissement 1 et Finance sur établissement 2 ne fusionnent pas les scopes.
- Un BUYER, PUBLIC, AGENT non authentifié et PLATFORM n’héritent pas d’une attribution STAFF.

### Concurrence et gouvernance
- Deux changements concurrents de dernier OWNER; au moins un OWNER actif subsiste.
- Révocation d’accès concurrente avec commande sensible; la commande revalide dans sa transaction.
- Deux mises à jour d’attribution sur la même revision; une seule réussit et l’autre reçoit un conflit sans écraser silencieusement.
- Invitations révoquées, expirées, rejouées et acceptées sous concurrence.

### Compatibilité
- Capturer les résultats anciens rôle/permission sur chaque module et comparer au LEGACY profile.
- Rejouer les contrats legacy Connect et les résolveurs C1.
- Vérifier indépendamment le cas CONNECT seul, ZAMUREK seul et double produit.
- Les scénarios suspendu globalement, suspendu sur un seul produit et entitlements distincts restent inchangés.

Les assertions d’autorisation sont exécutées au niveau service/API et PostgreSQL réel lorsque contraintes, verrouillages ou concurrence sont en jeu. Une CI verte seule ne prouve pas que tous les parcours métier sont autorisés correctement.

## 11. Séquencement de livraison

| Lot | Contenu | Gate |
|---|---|---|
| A0 | Correctif concurrence dernier OWNER, test PostgreSQL, parcours de transfert/continuité clarifié | invariant zéro owner impossible sous concurrence |
| A1 | Inventaire route → contrôles; registre Permission typé avec portée, module, risque, sensibilité et contrat OpenAPI | aucune route protégée sans propriétaire et règle identifiée |
| A2 | Schéma additif profils/versions/attributions/scopes et seeds LEGACY | migrations base vide + upgrade + backfill de répétition verts |
| A3 | Resolver effectif, délégation et revalidation transactionnelle, mode shadow | différentiel ancien/nouveau nul pour le périmètre de compatibilité |
| A4 | API additive, invitations multi-profils, audit/outbox et concurrence | tests API/PostgreSQL adversariaux verts |
| A5 | Interface Équipe et activation produit avec sélection par produit/établissement et aperçu d’accès | essais navigateur, responsive et permissions serveur confirmés |
| A6 | Activation contrôlée, suivi des divergences, documentation de récupération et bilan | preuves de production sur tenant pilote avant extension |

Chaque lot dispose d’une PR dédiée, d’une revue du diff, de CI sur son SHA final et d’une vérification post-fusion avant le lot suivant. Aucune activation production n’est autorisée sur la seule base d’une migration réussie.

## 12. Critères de préparation production

- Matrice exhaustive route/API → produit → module → permission → établissement → policy de ressource approuvée et générée autant que possible à partir des décorateurs/contrats source.
- Zéro route privée avec un contrôle d’accès implicite ou uniquement frontend.
- Équivalence des accès historiques démontrée par tests différentiels.
- Refus par défaut pour toute combinaison sans attribution explicite.
- Dernier OWNER et mutations d’accès atomiques sous concurrence.
- Endpoints sensibles auditables; révocations effectives immédiatement côté API.
- Migration additive avec procédure de reprise et rollback applicatif vérifiés sur base synthétique représentative.
- Tests multi-tenant, multi-produit, multi-établissement et navigation navigateur réussis.
- Contrat OpenAPI, frontend, documentation C1/C2 et ADR-039/ADR-040 cohérents.
- Aucune intégration OIDC, BUYER ou AGENT n’est déclarée opérationnelle sans authentificateur et tests propres.

## 13. Décisions de mise en œuvre déjà cadrées

- Pas de nouveau backend, compte métier, catalogue, registre de permissions ou système de facturation parallèle.
- Pas de duplication de User/Membership entre Connect et ZAMUREK.
- Pas de permissions globales ajoutées pour contourner un entitlements produit.
- Pas de migration destructive ni d’attribution automatique à tous les membres à l’activation d’un produit.
- Pas d’activation directe en production avant les tests de concurrence, différentiel de compatibilité et tests de refus.
- Le runtime BUYER/AGENT et les gates externes restent hors de ce lot si leurs composants ne sont pas réellement livrés.

## 14. Références sources

- AuthorizationService : https://github.com/jupi-z/Monarque-Connect/blob/57b32e1061c6386454931d5969282768cbe6a7fb/src/tenancy/authorization.service.ts
- Membership DTO : https://github.com/jupi-z/Monarque-Connect/blob/57b32e1061c6386454931d5969282768cbe6a7fb/src/tenancy/membership.dto.ts
- Invitation DTO : https://github.com/jupi-z/Monarque-Connect/blob/57b32e1061c6386454931d5969282768cbe6a7fb/src/tenancy/invitation.dto.ts
- OrganizationService : https://github.com/jupi-z/Monarque-Connect/blob/57b32e1061c6386454931d5969282768cbe6a7fb/src/tenancy/organization.service.ts
- Schéma Prisma : https://github.com/jupi-z/Monarque-Connect/blob/57b32e1061c6386454931d5969282768cbe6a7fb/prisma/schema.prisma
- UI Équipe : https://github.com/jupi-z/Monarque-Connect-Frontend/blob/b838f574116181f73a879ce62bc13a01d315f85a/src/components/OrganizationTeamClient.tsx
- C1 produits et entitlements : https://github.com/jupi-z/Monarque-Connect/blob/57b32e1061c6386454931d5969282768cbe6a7fb/Docs/116_C1_PRODUCT_CATALOG_AND_ENTITLEMENTS_CONTRACT.md
- C2 identité et tenancy : https://github.com/jupi-z/Monarque-Connect/blob/57b32e1061c6386454931d5969282768cbe6a7fb/Docs/119_C2_IDENTITY_TENANCY_CONTRACT.md
- ADR-039 Core × ZAMUREK : https://github.com/jupi-z/Monarque-Connect/blob/57b32e1061c6386454931d5969282768cbe6a7fb/Docs/104_ADR_039_SHARED_COMMERCE_CORE_ZAMUREK.md
- ADR-040 proposé, PR #253 ouverte : https://github.com/jupi-z/Monarque-Connect/pull/253
- ZAMUREK ADR-0029 : https://github.com/jupi-z/ZAMUREK/blob/280093bf7d2e1e621afe0d4041deb51e49f424b4/docs/decisions/0029-sustainable-commerce-pricing-and-transaction-fees.md