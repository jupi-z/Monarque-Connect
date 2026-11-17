# C7 — Public & Merchant API Façade — Closure Evidence

**État vérifié : 17 novembre 2026**  
**Verdict technique : DONE** sur `main@50a6d1db38350af8f25b9a007aec3f0a452d4660`.  
**CI post-fusion exacte :** [Backend CI #44163396469](https://github.com/jupi-z/Monarque-Connect/actions/runs/44163396469) — succès sur le SHA ci-dessus.

Ce rapport clôt le périmètre technique C7. Il ne déclare pas les gates de commercialisation, d’identité externe ou d’exploitation publique satisfaits. C8 n’est pas commencé.

## 1. Livraisons et preuves GitHub

| Lot | PR / head | Merge SHA | CI PR | CI post-fusion |
|---|---|---|---|---|
| C7.1 — frontières et contrat | [#218](https://github.com/jupi-z/Monarque-Connect/pull/218), `4185a30927fa38869c6b0b0b3b2c3e1f0c06c5e8` | `912d1fc891eda99b3c0eb370bd99d0b75fe36ccc` | [#44130012163](https://github.com/jupi-z/Monarque-Connect/actions/runs/44130012163) | [#44131611641](https://github.com/jupi-z/Monarque-Connect/actions/runs/44131611641) |
| C7.2 — catalogue public | [#219](https://github.com/jupi-z/Monarque-Connect/pull/219), `9fa662dad018cb49f7ef820a8d81e3448dd30c84` | `cd6d6efe4e55fdefd08ce03797db2af8516a8811` | [#44147225822](https://github.com/jupi-z/Monarque-Connect/actions/runs/44147225822) | [#44149424773](https://github.com/jupi-z/Monarque-Connect/actions/runs/44149424773) |
| C7.3 — contrat Merchant versionné | [#220](https://github.com/jupi-z/Monarque-Connect/pull/220), `e062f42d1454fbbeea943b710105781de909c428` | `0a6dc759fdc1b0c0e901be2f2bfbf84efcb1e6b4` | [#44153940438](https://github.com/jupi-z/Monarque-Connect/actions/runs/44153940438) | [#44155988673](https://github.com/jupi-z/Monarque-Connect/actions/runs/44155988673) |
| C7.4 — sécurité et clôture | [#221](https://github.com/jupi-z/Monarque-Connect/pull/221), `74f66cc73eba20ab4f12f3edede3cf061e2dd7bc` | `50a6d1db38350af8f25b9a007aec3f0a452d4660` | [#44161312280](https://github.com/jupi-z/Monarque-Connect/actions/runs/44161312280) | [#44163396469](https://github.com/jupi-z/Monarque-Connect/actions/runs/44163396469) |

La CI complète réutilisable Backend CI a réussi sur chacun des heads acceptés et après chaque fusion. La CI post-fusion actuelle a été vérifiée directement sur le dernier `main`. La PR #221 est la livraison finale du lot C7.4; le présent document synchronise les preuves et ne remplace pas cette validation.

## 2. API livrée

### Catalogue public

Les opérations runtime anonymes sont :

- `GET /api/v1/public/v1/products/{productCode}/organizations/{organizationId}/establishments/{establishmentId}/catalog/offers`
- `GET /api/v1/public/v1/products/{productCode}/organizations/{organizationId}/establishments/{establishmentId}/catalog/offers/{offerId}`

La publication explicite et son retrait par établissement utilisent les commandes staff existantes :

- `PUT /api/v1/organizations/{organizationId}/catalog/offers/{offerId}/publications/{establishmentId}`
- `DELETE /api/v1/organizations/{organizationId}/catalog/offers/{offerId}/publications/{establishmentId}`

La projection anonyme n’inclut que les champs publics autorisés, le prix courant et les métadonnées de publication. Les publications sont opt-in par offre et établissement. L’API vérifie à chaque lecture l’état de l’organisation, du produit, de l’abonnement/entitlement, de l’établissement, de l’offre, des références catalogue et du prix. Les identifiants de tenant, produit, établissement, offre ou canal ne constituent pas des preuves d’autorisation. Le Network historique reste indépendant.

Les lectures sont paginées par curseur borné et n’écrivent pas dans le ledger de quotas. Aucun cache partagé n’a été introduit; le retrait, le repricing, la désactivation ou la suspension deviennent visibles à la lecture suivante.

### API Merchant

`contracts/phase10a5-c7-merchant.openapi.yaml` publie un contrat versionné `1.0.0` issu d’une allowlist de 62 `operationId` du document canonique OpenAPI. Un générateur et les tests de contrat vérifient que chaque opération est copiée sans altération et que le document généré reste synchronisé. Le contrat exige Bearer auth et conserve les métadonnées de permissions existantes.

Ce contrat décrit les API staff du Core déjà existantes — catalogue et tarifs, Pricing quotes, Sales, factures/paiements, Cash, POS et Documents. Il n’ajoute pas d’arborescence `/merchant`, de route financière alias, de backend, de moteur de permission ou de ledger. L’autorisation runtime reste détenue par les contrôleurs et services du Core.

## 3. Changements de schéma

C7.2 a introduit deux migrations additives et la relation de publication :

- `20261117100000_c7_public_catalog_publications`
- `20261117110000_c7_public_catalog_receipt_resource_type`

La seconde migration élargit le contrôle SQL des types de reçus d’idempotence sans réécrire les anciennes migrations ni les reçus historiques. C7.3 et C7.4 n’ajoutent aucune migration. Les preuves base vide et mise à niveau sont fournies par les exécutions Backend CI listées ci-dessus; aucune base de production n’a été utilisée.

## 4. Vérifications de sécurité et non-régression

Les tests HTTP E2E vérifient notamment :

- deux organisations marchandes indépendantes, plusieurs établissements et des offres publiées seulement dans leur propre portée;
- deux clients anonymes distincts et l’ignorance d’un en-tête client forgé;
- absence de champs privés et financiers dans la projection;
- refus des publications non autorisées, anonymes, étrangères ou mal formées;
- retrait immédiat, idempotence et réutilisation divergente de clé refusée;
- rejet de curseur forgé ou provenant d’un autre scope et limite de page;
- affichage immédiat du prix versionné courant;
- masquage immédiat d’une offre inactive, d’un produit suspendu ou d’une organisation globalement suspendue;
- aucune écriture au ledger de quotas lors de lectures publiques.

Les changements temporaires d’état utilisés par le scénario de suspension sont restaurés avec `finally`. Les E2E sont configurés séquentiellement sur une base isolée par run CI. Le workflow complet de PR #221 est vert sur son SHA final, puis à nouveau après fusion sur `main`.

### Échecs intermédiaires corrigés

- PR #220, run [#44152915891](https://github.com/jupi-z/Monarque-Connect/actions/runs/44152915891) : ESLint a détecté un paramètre de test inutilisé. Correction dans le head final; run PR [#44153940438](https://github.com/jupi-z/Monarque-Connect/actions/runs/44153940438) puis post-fusion verts.
- PR #221, run [#44160041540](https://github.com/jupi-z/Monarque-Connect/actions/runs/44160041540) : ESLint a refusé cinq accès non typés aux réponses Supertest. Le test a été typé avec la projection publique; le cleanup PostgreSQL/S3 de ce run a réussi. Le head final a passé le run complet [#44161312280](https://github.com/jupi-z/Monarque-Connect/actions/runs/44161312280) et le run post-fusion [#44163396469](https://github.com/jupi-z/Monarque-Connect/actions/runs/44163396469).

Aucun de ces échecs n’a été masqué par retry ou suppression de test. Aucun changement d’autorisation, d’assertion métier, de migration historique ou de comportement financier n’a été fait pour obtenir une CI verte.

## 5. Capacités non livrées et gates restants

Ces éléments ne sont ni implémentés ni validés par C7 :

- identité/connexion Buyer vérifiée, OIDC et runtime Monarque Auth;
- checkout Buyer, commandes web, réservation ou créneaux;
- authentificateur d’agents ou runtime IA;
- PSP sandbox/live et règlement externe;
- fiscalisation officielle ou certification d’un document fiscal;
- limitation distribuée par IP ou politique de gateway vérifiée;
- déploiement public de production, supervision opérationnelle et approbation commerciale.

En particulier, aucun rate limiter distribué n’est livré. Une exposition publique non bornée n’est pas approuvée pour la production; il faut un limiter partagé testé ou une politique de gateway effectivement vérifiée. La CI et les simulations ne valent pas preuve de fournisseur, de conformité ou d’exploitation réelle. Le dépôt ZAMUREK et son application n’ont pas été modifiés.

## 6. Suivi GitHub et décision de phase

L’inventaire GitHub consulté le 17/11/2026 ne montre pas d’issue dédiée C7 à fermer. Les preuves sont rattachées aux PR #218–#221 et à ce rapport. Les issues historiques C6–C4 restent indépendantes et inchangées.

**C7 : DONE techniquement.** Les opérations catalogues public et le contrat Merchant sont livrés et couverts par CI sur PR et sur `main`. Les gates externes listés restent ouverts et empêchent toute affirmation de préparation commerciale ou de production.

**Verdict : GO pour commencer C8 uniquement.** Cette décision autorise la prochaine phase de preuves d’intégration, compatibilité et readiness selon son propre cadrage; C8 n’est pas exécutée dans ce rapport. Elle n’autorise ni lancement payant, ni déploiement public, ni développement ZAMUREK, Monarque Auth ou C7 hors critères.
