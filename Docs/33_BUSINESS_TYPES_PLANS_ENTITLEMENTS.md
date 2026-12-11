# 33 — Business Types, Plans et Entitlements

## 1. Principe

Monarque Connect ne crée pas une application différente pour chaque secteur.

Le secteur influence l'onboarding et les modules recommandés, mais l'autorisation réelle vient du plan et des entitlements.

## 2. Business types initiaux

Les codes sont des données seedées, pas un enum DB fermé.

| Code | Segment | Modules recommandés |
|---|---|---|
| `SERVICE_PROVIDER` | Prestataires de services | CRM, CATALOG, SALES, EXPENSES, PROJECTS, DOCUMENTS + Network Suite |
| `COMMERCE_DISTRIBUTION` | Commerce / distribution | CATALOG, SALES, PURCHASES, INVENTORY, CASH, EXPENSES, DOCUMENTS + Network Suite |
| `MINING_SUPPLIER_B2B` | Fournisseur minier / B2B | CRM, CATALOG, SALES, PURCHASES, DOCUMENTS, INVENTORY optionnel + Network Suite |
| `SMALL_INDUSTRY` | Petite industrie | CATALOG, SALES, PURCHASES, INVENTORY, EXPENSES, DOCUMENTS, PROJECTS + Network Suite ; fabrication avancée différée |
| `OTHER` | Activité non encore spécialisée | CATALOG, CRM, SALES, DOCUMENTS + Network Suite |

**Network Suite** est uniquement un raccourci documentaire pour les vrais codes : `NETWORK_PROFILE`, `NETWORK_TRUST`, `NETWORK_DISCOVERY`, `NETWORK_CONNECTIONS`, `NETWORK_INQUIRIES`, `MESSAGING`. Le seed doit stocker les codes réels, jamais `NETWORK_SUITE`.

Un groupe multi-agences n'est pas un business type : c'est une organization possédant plusieurs establishments et une gouvernance adaptée.

## 3. Plans logiciels

### CONNECT
Cible : organisation cherchant visibilité, catalogue et opportunités.

Capacités :
- NETWORK_PROFILE
- NETWORK_TRUST
- NETWORK_DISCOVERY
- NETWORK_CONNECTIONS
- NETWORK_INQUIRIES
- MESSAGING
- CATALOG

Le core organisation/utilisateurs/établissement principal est toujours disponible.

### OPERATIONS
CONNECT +
- CRM
- SALES
- EXPENSES
- DOCUMENTS
- INTELLIGENCE_BASIC

### BUSINESS
OPERATIONS +
- PURCHASES
- INVENTORY
- CASH
- PROJECTS

Le plan autorise plusieurs établissements selon quota.

### ENTERPRISE
Tous les modules MVP + quotas/gouvernance configurables, support et infrastructure renforcés selon contrat.

### MANAGED
`Managed` est traité comme **overlay de service humain** sur une subscription CONNECT/OPERATIONS/BUSINESS/ENTERPRISE, et non comme duplication technique d'un plan. Le champ `managed_service` décrit cette offre.

## 4. Quotas initiaux

Codes possibles :
- `MAX_USERS`
- `MAX_ESTABLISHMENTS`
- `STORAGE_BYTES`
- `MAX_ACTIVE_PROJECTS`
- `MONTHLY_NETWORK_INQUIRIES`

Une absence de quota signifie "non borné par ce mécanisme", pas nécessairement illimité contractuellement.

Les quotas distinguent explicitement deux modes :

- `CAPACITY` : capacité simultanée, stockée dans le compteur canonique `CURRENT` et jamais réinitialisée par la période de facturation (`MAX_USERS`, `MAX_ESTABLISHMENTS`) ;
- `PERIODIC` : consommation de flux, partitionnée par mois ou par année selon le plan (`MONTHLY_*`, `YEARLY_*`).

## 5. Résolution d'un entitlement

Pour un module M :

1. vérifier organization ACTIVE ;
2. charger subscription active ;
3. calculer `baseAllowed` depuis `PlanModule(M)` ;
4. appliquer l'override actif : `ALLOW` force allowed, `DENY` force denied, `LIMIT_OVERRIDE` conserve `baseAllowed`; les overrides sont interdits sur les modules core et un override de limite ne s'applique qu'au module propriétaire du quota ;
5. résoudre les limites effectives depuis plan puis override ;
6. vérifier dépendances du module ;
7. vérifier `OrganizationModuleActivation(M)` ;
8. appliquer RBAC et establishment scope.

### Précédence

- `DENY` explicite interdit ;
- `ALLOW` explicite peut ouvrir un module hors plan si l'opérateur de plateforme l'accorde ;
- `LIMIT_OVERRIDE` ne change jamais le booléen d'accès, seulement les limites ;
- un override avec limites peut accompagner `ALLOW` lorsque nécessaire ;
- suspension tenant interdit toutes les capacités métier sauf endpoints de compte/support explicitement autorisés.

## 6. Activation

Un admin tenant peut :
- désactiver un module autorisé ;
- réactiver un module autorisé.

Il ne peut pas :
- s'accorder un module non entitled ;
- augmenter ses quotas ;
- modifier son plan ;
- contourner les dépendances.

## 7. Preset à l'onboarding

Lors de la création :
1. business type choisi ;
2. plan assigné ;
3. intersection entre preset métier et modules autorisés par le plan ;
4. modules `default_enabled` activés ;
5. établissement principal créé ;
6. capabilities calculées.

Le preset peut être modifié ensuite sans changer le business type.

## 8. Versionnement

Une version de plan utilisée par un client n'est pas mutée de manière destructive. Une nouvelle version est créée puis les subscriptions sont migrées explicitement.

Les `module_code` sont stables et ne sont pas recyclés.

## 9. Évolution normative FairScale V1

Les prix et capacités historiques de cette section sont décrits dans [Docs/89](89_FAIRSCALE_V1_NORMATIVE_SPEC.md) et l'[ADR-038](94_ADR_038_FAIRSCALE.md). Pour les nouvelles offres Monarque Connect, ces règles commerciales sont **remplacées** par l'[ADR commercial du 05/12/2026](ADR_CONNECT_COMMERCIAL_POLICY_2026-12-05.md). Conserver les versions historiques, contrats et écritures existants ; ne pas réinterpréter les montants passés.

- Tarifs mensuels actuels : CONNECT 0 USD, OPERATIONS 25 USD, BUSINESS 55 USD et ENTERPRISE 150 USD. Annuel prépayé : 12 mensualités au même tarif unitaire. Aucune réduction, promotion ou remise n'est active.
- Capacités publiées dans la politique actuelle : membres internes actifs 2/3/8/20 et établissements actifs 1/1/3/5, dans le même ordre de plans. Les extensions payantes demeurent soumises aux gates économiques et commerciaux ; elles ne sont pas implicitement disponibles.
- Le partage des plafonds entre produits utilise la capacité effective explicitement configurée la plus élevée, sans additionner les quotas et sans que CONNECT réduise la capacité supérieure d'un autre produit. La livraison et ses limites sont suivies dans [Docs/158](158_CONNECT_COMMERCIAL_TARIFF_V2_PROGRESS.md), notamment la PR #303.
- Les entitlements restent la frontière des fonctions. Le secteur, la taille ou l'effectif n'impose pas le plan. Le catalogue déployé ne signifie pas que le checkout payant ou la commercialisation est activé.
- La politique historique FairScale reste pertinente pour les données et engagements déjà créés ; elle ne doit pas être modifiée rétroactivement pour simuler les nouvelles offres.


## Projet ZAMUREK — complément planifié, non implémenté

La convergence ([ADR-039](104_ADR_039_SHARED_COMMERCE_CORE_ZAMUREK.md), [phase 10A.5](105_PHASE_10A5_CONVERGENCE_EXECUTION_SPEC.md)) conserve des **produits commercialisés distincts**, sans refaire les plans FairScale. Les hypothèses commerciales des ADR-0026/0027 et de la PR ZAMUREK #14 sont historiques et remplacées pour les futures offres ZAMUREK par l'[ADR-0029 du 05/12/2026](https://github.com/jupi-z/ZAMUREK/blob/main/docs/decisions/0029-sustainable-commerce-pricing-and-transaction-fees.md) : Départ 19, Activité 39, Croissance 79 USD/mois/organisation, avec commissions numériques 3 %/2 %/1 % selon plan. Cette cible est **ACCEPTED, mais NON IMPLEMENTED et NON COMMERCIALISABLE** jusqu'aux preuves et gates de cet ADR ; ne pas seed, facturer ou annoncer ces plans. Les souscriptions `MONARQUE_CONNECT` et `ZAMUREK` peuvent coexister sur une même organisation avec une **unicité temporelle par couple (organizationId, productCode)**, pas deux moteurs Billing. Une suspension ZAMUREK ne modifie pas le statut global d'organisation ni une souscription Connect indépendante. Les droits restent calculés côté serveur par produit, plan versionné, permission et établissement. La souscription ZAMUREK n'accorde pas le CRM/achats/projets ni les modules Enterprise Connect. Le réseau CONNECT reste gratuit, opt-in et distinct des abonnements commerciaux ZAMUREK.

**Frontière de capacité interproduit :** les droits ZAMUREK et Connect sont indépendants, mais les quotas de membres et d'établissements sont partagés au niveau organisation selon le maximum des capacités effectives configurées, sans les additionner (livré par la PR Core #303). Les capacités commerciales ZAMUREK ne sont pas définies par les anciens plafonds FairScale ni par ce document ; les lire dans l'ADR-0029 actuel et ne pas en inventer. Les extensions Connect restent soumises à la politique et aux gates économiques de l'ADR du 05/12/2026.
