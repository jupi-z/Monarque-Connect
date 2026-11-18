# Phase 10A.5 — Convergence Monarque Connect × ZAMUREK

**État vérifié le 18/11/2026 :** C0–C7 restent techniquement clôturés; C7 n'est pas rouvert par sa maintenance. `main@ba5bb0ca1e4c1045c1bb33ad3314ca9ad74f2792` et sa CI post-fusion [#44218014903](https://github.com/jupi-z/Monarque-Connect/actions/runs/44218014903) ont fourni la baseline. C8 a livré sa preuve de restauration CI dans la PR [#227](https://github.com/jupi-z/Monarque-Connect/pull/227), fusionnée en `main@49690adfcb67ecd0f8af30de6e43d428e1fb239e`; CI PR #44221715610 et post-fusion #44222900569 sont vertes. Deux runs complets simultanés #44224262848 et #44224272412 ont aussi passé sur ce SHA. Le rapport [Docs/151](151_C8_RELEASE_INTEGRATION_PROOF.md) conclut C8 `INCOMPLETE` au sens strict des gates: plusieurs critères runtime et opérationnels restent partiels. Le frontend peut être développé uniquement sur les API réellement livrées; le pilote réel et toute mise en production demeurent conditionnels.

## Addendum C6 — état intermédiaire vérifié le 16/11/2026 (remplacé par l’addendum de clôture ci-dessus)

Baseline `main@d08a0c35285db8d9e834993303d91fb831e023a0`; C6.1 contrats AI/Event Fabric livré par PR #213 (head `5f150ae7fd1e4d59cfa91ff155ab551351715ba7`, merge `d5f311f7b7ae1b3f269dc2f852599005aca29e42`), CI PR #43851038257 et post-fusion #43852735002 vertes. C6.2 provenance Outbox est fusionnée par PR #214, head `ba7a57135f71ee9f77fe5c40e7487ec4f11b1e8a`, merge `d08a0c35285db8d9e834993303d91fb831e023a0`; CI PR #43856265649 et post-fusion #43857634858 vertes. C6.3 ajoute le verrou référentiel SQL vers le catalogue de produits et est en cours. Voir [Docs/139](139_C6_SHARED_AI_EVENTS_CONTRACT.md) et l’issue [#212](https://github.com/jupi-z/Monarque-Connect/issues/212). L’inférence, fournisseur/gateway live, exécution d’agents, consentement runtime et kill switch de production ne sont pas livrés; C7–C8 et 10B restent hors périmètre.

**État historique vérifié le 16/11/2026 avant clôture C6 : C0–C5 sont techniquement clôturés sur `main@f351ef396069eb0be2f11a33b521332e09642d2c`.** C5.4 PR #210 est fusionnée au commit `478120546efb31a0f1051f9472b40ce3dbebce9b`, avec CI post-fusion [#43843194439](https://github.com/jupi-z/Monarque-Connect/actions/runs/43843194439); clôture documentaire PR #211 au commit `f351ef396069eb0be2f11a33b521332e09642d2c`, avec CI post-fusion [#43846312062](https://github.com/jupi-z/Monarque-Connect/actions/runs/43846312062). L'issue C5 #204 est fermée. La clôture C6 est décrite dans l’addendum ci-dessus et [Docs/140](140_C6_CLOSURE_EVIDENCE.md). Les gates externes de fiscalité, PSP, exploitation du stockage, sauvegarde/restauration, impression physique et commercialisation restent distincts et non validés.

## Objectif / résultat
Obtenir **un seul Core transactionnel** intégrable par ZAMUREK, sans rupture des modules déjà livrés. Monarque Connect est le dépôt propriétaire du Core et reste privé selon la décision du propriétaire du 14/11/2026; aucune licence open source n'est accordée. ZAMUREK progresse par étapes : cadrage avant contrats stables; SDK et tests contractuels après stabilisation des contrats Core nécessaires; intégration fonctionnelle après livraison des opérations transactionnelles concernées; commercialisation après les gates techniques et externes applicables. Aucun développement applicatif ZAMUREK n'est inclus dans C0/C1.

**Frontières gelées avant migration :** [Docs/114](114_PHASE_10A5_BOUNDARY_INVARIANTS.md), B-00→B-09, décisions D-01→D-10 et contrat C1 dans [Docs/116](116_C1_PRODUCT_CATALOG_AND_ENTITLEMENTS_CONTRACT.md). [L'audit C0](115_PHASE_10A5_C0_CODEBASE_AUDIT.md) décrit l'état inspecté à la baseline `main@0df3c09`; son addendum consigne la clôture et la progression ultérieure. Les migrations C1.2 et C1.3 sont additives et prouvées par CI; C1.4 est validé par CI PR et post-fusion. Les capacités futures (OIDC, POS atomique, FX) ne sont pas déclarées implémentées. C1 préserve APIs, identifiants, devise et snapshots historiques Monarque Connect.

## Tranches ordonnées et dépendances
| Tranche | Livrable obligatoire | Pré-requis / tests |
|---|---|---|
| C0 Audit contractuel | Cartographie réelle des domaines, modèles, contraintes, services transactionnels, compatibilité, produit/identité/POS/FX, décisions et stratégie migration/rollback ([audit C0](115_PHASE_10A5_C0_CODEBASE_AUDIT.md)) | D-01→D-10 acceptées. Clôture après revue du head synchronisé, CI PR et CI post-fusion; issue #153 clôturée après preuve. |
| C1 Shared Product/Entitlements | `productCode=MONARQUE_CONNECT|ZAMUREK`, offres/souscriptions et entitlements résolus par produit ; maintien explicite du resolver legacy Monarque Connect, isolement suspensions produit ; périmètre client vs staff | Test ZAMUREK BASIC ne donne jamais CRM/PURCHASES/Enterprise ; anciens plans intacts |
| C2 Identity, tenant principals & fédération préparatoire | Registre additif `issuer+subject → User.id`; catégories STAFF/BUYER/AGENT/PLATFORM avec provenance vérifiable; STAFF résolu par membership serveur; buyer capability uniquement sur ressources possédées; walk-in exécuté par STAFF. C2 n'active pas de provider OIDC runtime. | Unicité/révocation/concurrence, aucune liaison par email, sessions legacy, falsification actor/tenant/product, BOLA/IDOR établissement/ressource; migration additive |
| C3 Shared pricing/catalog contracts | Contrat normatif [Docs/122](122_C3_SHARED_CATALOG_PRICING_MEASURES_FX_CONTRACT.md); conserver `Item`, offres et prix commerciaux distincts de FairScale; mesures dimensionnelles, variantes, pricing context et snapshots FX/taxes versionnés | Contrat gelé avant migration; test Decimal `125 g × 20 USD/kg × 2360 = 5900 CDF`; snapshots historiques inchangés |
| C4 Sales/POS orchestration seam | Contrat de cadrage en préparation dans [Docs/128](128_C4_POS_TRANSACTION_CONTRACT.md). `ConfirmPosSale` sera l'unique commande publique de finalisation POS locale ; `CapturePosTender` reste interne. Aucun POS runtime, session ou terminal n'est livré à cette étape. | Avant toute migration : contrat gelé, issue dédiée, revue des interfaces transactionnelles et CI du cadrage; ensuite lots C4 avec PostgreSQL/E2E/concurrence |
| C5 Fiscal documents boundary | `CommercialDocumentRenderer`, documents imprimables A4 et 58/80 mm sur stockage persistant réel, impression après commit via clients Kotlin/Rust ; séparation Invoice interne / RECEIPT / TAX_INVOICE et contrôles fiscalité par pays / légalité, sans faux QR DGI | Historique/version/numéro stable, facture non « fiscalisée » à tort |
| C6 AI/Events shared ports | Reprendre Event Fabric 10A, contrats `ToolDefinition/ModelGateway/PolicyDecision/Approval` compatibles ZAMUREK ; aucun second runtime | Tests tool action refusée sans tenant/approval, AI disabled n'affecte commerce |
| C7 Public/merchant API façade | Contrats REST/OpenAPI versionnés, API public catalogue/menu/slot scope limité, API staff POS, tests e2e avec doubles clients et entitlements | Aucun accès factures/clients d'un merchant voisin ni données personnelles venue |
| C8 Release/proof | Migration empty DB + upgrade 10A / 9.6, tests unit/e2e/perf ciblés, documentation et modèle de preuves, DI/compatibilité | CI PR et `main` vertes, aucune régression phases 1–10A, rapport traçable |

**C4 et C5** peuvent être livrés après C0–C3; la **clôture finale de 10A.5** exige les critères techniques applicables C0–C8. Les clients/SDK ZAMUREK peuvent démarrer après stabilisation des contrats Core nécessaires; intégration fonctionnelle après livraison des opérations correspondantes; commercialisation après les gates applicables. Le périmètre final V1 ZAMUREK n'est pas réduit. C2 ne développe ni l'application ZAMUREK ni Monarque Auth.

### État historique d'exécution des lots au 28/10/2026 — remplacé par les addenda de clôture ultérieurs

| Lot | État | Preuve / portée |
|---|---|---|
| C0 | DONE | Issue #153 close; audit et décisions consignés dans Docs/115 et Docs/114. |
| C1.1–C1.4 | DONE | PR #158–#162 fusionnées; preuves dans Docs/118. |
| C2.1–C2.4 | DONE | PR #164–#168 fusionnées; clôture documentaire PR #169; issue #163 close; baseline fonctionnelle `bef5d7fa92522f71466b9933917853ed96796dd7`, CI post-fusion #559 success; baseline documentaire actuelle `7e724fb7d07669d6c1e66342e0222f4bd81c77f9`, CI #561 success. |
| C3 | DONE — clôture technique | C3.1–C3.4 intégrés; PR #187 fusionnée dans `main@46b8b61`; CI PR #40850299703 et post-fusion #40851397121 réussies. Détails et limites dans [Docs/123](123_C3_EXECUTION_STATUS.md) et [Docs/127](127_C3_CLOSURE_EVIDENCE.md). |
| C4.1 | DONE — contract freeze | PR #191 merged at `dc41dd3`; PR CI #43642631800 and post-merge main CI #43643293201 succeeded. Normative contract: Docs/128; proposed OpenAPI remains non-runtime. |
| C4.2 | DESIGN READY FOR IMPLEMENTATION REVIEW | Additive product provenance and POS persistence plan in Docs/129; no schema migration or runtime code started. |
| C4.3–C4.7 | PLANNED / NOT STARTED | Each lot requires its own contract, migration and CI gates. |
| C5 | DONE technique / gates externes ouverts | C5.4 issue #204 close; preuves Docs/138, PR #210/#211, CI post-fusion #43843194439/#43846312062. |
| C6 | IN PROGRESS | Contrats partagés AI/Event Fabric; issue #212. Aucun runtime IA/fournisseur ou agent livré. |
| C7–C8 | PLANNED / NOT AUTHORIZED | Hors périmètre C6. |

## Principes d'intégration

Les chemins critiques C1–C5 doivent satisfaire les invariants B-01→B-07 de Docs/114, et non simplement déclarer les endpoints opérationnels. Paiement PSP externe, imprimante et fournisseur IA **ne participent pas** à la transaction SQL ; finalisation PSP uniquement après preuve signée. Tester anciens clients et ensembles de données migrés.

- Pas de second service `PrismaService` commercial ZAMUREK ni seconde copie des tables monétaires ; une transaction Core atomique. Pas de `POST /order` qui déclenche ensuite deux intégrations asynchrones non compensées.
- Aucun changement global brutal `defaultCurrency` → USD : prix source USD **uniquement** sur canaux/offres ZAMUREK avec policy; Sales anciennes continuent.
- Aucune obligation de compte client en POS physique ; seller/cashier permissions et garde-fou d'unicité des transactions.
- Un achat mall reste **mono-vendeur**, venue voit listings consentis et non mouvements de trésorerie.
- Règles fiscales RDC et catalogue pharmaceutique non licencié = blocage des transactions concernées.
- Réutiliser les contrats OpenAPI / événements déjà existants après cartographie explicite, pas un remplacement unilatéral.

## Validations externes restant ouvertes
Règles fiscales officielles RDC, méthode fournisseur/terminal de fiscalisation, prix/quotas/établissements/marge ZAMUREK, fournisseur PSP, résidence et hébergement de données, et accords commerciaux nommés restent à valider avant les usages concernés. Ces conditions ne bloquent pas le cadrage C0/C1 ni les tests synthétiques. La visibilité publique du dépôt est intentionnelle, mais ne donne aucun droit de réutilisation. Ne jamais simuler des accords LaJoie Mall.

## Rapports par tranche
Pour chaque C0–C8 : état PLANNED/IN_PROGRESS/IMPLEMENTED/TESTED/ACCEPTED/BLOCKED, tests exacts/CI/commit, migration et risques ; progrès global seulement pondéré avec preuves. `Docs/108_PHASE_10A5_PROGRESS_PLAN.md` décrit la grille. Ne pas clore 10A.5 sans CI et intégrations pertinentes.

## Outillage recommandé
NestJS/Prisma/PostgreSQL existants ; contrats JSON Schema/OpenAPI et modules avec frontières strictes ; petites migrations additives. Éviter nouvelle plateforme, ORM ou architecture microservices. Le repo ZAMUREK n'héberge pas de secrets, données réelles ou copie du Core.
