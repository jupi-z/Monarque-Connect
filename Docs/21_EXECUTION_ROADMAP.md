# 21 — Roadmap d'exécution v1.2

**État vérifié le 18/11/2026 :** C0–C7 sont techniquement clôturés sur leurs périmètres documentés; C8 a été évaluée et reste `INCOMPLETE` au sens strict des gates, voir [Docs/151](151_C8_RELEASE_INTEGRATION_PROOF.md). PR #227 a ajouté la preuve synthétique de restauration CI; PR #229 a publié les preuves C8 et la passation frontend. `main@f656ec85806e615ae3d5dee099a690db0746c701`; CI PR #229 [run 44225973288](https://github.com/jupi-z/Monarque-Connect/actions/runs/44225973288) et post-fusion [run 44227284838](https://github.com/jupi-z/Monarque-Connect/actions/runs/44227284838) réussies. Le runtime IA reste `NOT_CONFIGURED`; 10B–12 ne sont pas commencées. Pour un pilote Connect limité, le propriétaire autorise un seul environnement sans staging séparé et accepte de différer les sauvegardes/restaurations; ces capacités restent non prouvées et le risque de perte est explicite.

**Mise à jour commerciale vérifiée le 07/12/2026 :** la grille Connect `0/25/55/150 USD`, l’absence de réductions et les quotas de capacité approuvés sont publiés dans le catalogue/Core et déployés en production. Le checkout reste bloqué et les autres lots économiques (mesure complète des coûts, extensions, API tierces, frais PSP et rentabilité) restent incomplets. Les preuves et risques sont suivis dans [Docs/158](158_CONNECT_COMMERCIAL_TARIFF_V2_PROGRESS.md). Cette évolution ne modifie pas le pilote gratuit, les prix historiques, les tarifs ZAMUREK ni le statut `INCOMPLETE` des gates C8.

### C7 — façade API publique et marchande — clôture technique

La façade de catalogue public et le contrat Merchant filtré sont livrés sans dupliquer les routes staff ni les moteurs transactionnels. Les opérations publiques exigent une publication explicite et sont revalidées selon le tenant, produit, établissement, prix et état d’abonnement. Voir les preuves vérifiées de PR/CI dans [Docs/142](142_C7_CLOSURE_EVIDENCE.md). Les acheteurs authentifiés, réservations/créneaux, limitation distribuée des requêtes, PSP, fiscalisation officielle et exposition de production restent non livrés ou gated.

## C5 — état de reprise vérifié après clôture C4

C5.1–C5.4 sont techniquement livrés et vérifiés : PR #210 au commit `478120546efb31a0f1051f9472b40ce3dbebce9b`, CI post-fusion [#43843194439](https://github.com/jupi-z/Monarque-Connect/actions/runs/43843194439); PR documentaire #211 sur `main@f351ef396069eb0be2f11a33b521332e09642d2c`, CI post-fusion [#43846312062](https://github.com/jupi-z/Monarque-Connect/actions/runs/43846312062). L’issue #204 est fermée. Les preuves détaillées sont dans [Docs/134](134_C5_EXECUTION_STATUS.md) et [Docs/138](138_C5_4_HARDENING_CLOSURE_EVIDENCE.md). C6 est démarré sous l’issue [#212](https://github.com/jupi-z/Monarque-Connect/issues/212); voir [Docs/139](139_C6_SHARED_AI_EVENTS_CONTRACT.md). Fiscalisation officielle, PSP, configuration de stockage de production, restauration réelle, impression physique et commercialisation restent des gates externes non satisfaits.

## C6 — état vérifié le 16/11/2026

C6.1–C6.3 sont fusionnés sur `main@92604e5055ca5f4be353883d57df1cec2e92aa95`; les PR #213–#215 et leurs CI exactes sont listées dans [Docs/140](140_C6_CLOSURE_EVIDENCE.md). La CI post-fusion #43863104881 est verte. La PR de clôture ajoute un test de frontière et synchronise les preuves avant fermeture de l’issue #212. Aucun runtime d’inférence, fournisseur IA ou agent n’est configuré.

## État des livraisons C4 — relevé historique du 15/11/2026

C4.3 est fusionné par PR #199, avec CI post-fusion [run 43673480492](https://github.com/jupi-z/Monarque-Connect/actions/runs/43673480492) verte. C4.4 PR #200 est fusionnée au commit `e93e971ba66e0bf601b77c0c9d55f23a20447b17`; CI PR [run 43715965285](https://github.com/jupi-z/Monarque-Connect/actions/runs/43715965285) et post-fusion [run 43716644341](https://github.com/jupi-z/Monarque-Connect/actions/runs/43716644341) réussies. C4.5 est fusionné par PR #201 au commit `85576e1d2bcfe52e0148dbcfde02f31f3361b6f2`; CI PR [run 43721535528](https://github.com/jupi-z/Monarque-Connect/actions/runs/43721535528) et post-fusion [run 43722489486](https://github.com/jupi-z/Monarque-Connect/actions/runs/43722489486) réussies. C4.7 hardening est fusionné par PR #202 au commit `962fb1fdc09d6f83ae693663d2a826ebc1a8040e`; CI PR [run 43723700967](https://github.com/jupi-z/Monarque-Connect/actions/runs/43723700967) et post-fusion [run 43724577036](https://github.com/jupi-z/Monarque-Connect/actions/runs/43724577036) réussies. Le parcours POS CASH V1 est techniquement terminé. C4.6 PSP demeure `EXTERNAL_PENDING` / `NOT_CONFIGURED`; l'intégration PSP et la commercialisation restent hors du verdict technique. Voir [Docs/131](131_C4_5_POS_REFUNDS_STATUS.md) et [Docs/132](132_C4_7_POS_HARDENING_STATUS.md). Le `main` de référence vaut `962fb1fdc09d6f83ae693663d2a826ebc1a8040e`.

La roadmap est ordonnée pour éviter de construire les modules métier avant les mécanismes qui déterminent **qui peut y accéder, dans quel tenant, dans quel établissement et sous quel plan**.

## Phase 0 — Fondation
Repo, Node/TS/Nest, PostgreSQL, Prisma, Docker, config, health, OpenAPI validation, CI.

## Phase 0.5 — AI-native foundation

Spécification d'exécution : `50_EVENT_FABRIC_IMPLEMENTATION_SPEC.md`.

Avant la première verticale métier :
- Domain Event envelope ;
- transactional outbox ;
- correlation/causation/request IDs ;
- actor types ;
- data classification ;
- provenance metadata ;
- worker/consumer idempotent minimal ;
- aucune intégration fournisseur IA.

**Gate :** un use-case de fondation prouve transaction + outbox atomique + replay idempotent.

## Phase 1 — Identity & tenancy
Auth, users, organizations, business types, establishments, memberships, invitations, RBAC, establishment scopes, tenant isolation.

Chaque mutation significative de cette phase émet les événements définis dans `43_DOMAIN_EVENT_CONTRACT.md`.

**Gate :** deux tenants + deux établissements + scopes testés sans fuite, et événements identity/tenancy prouvés atomiques.

## Phase 2 — Product entitlements
Module catalog, business type presets, plans versionnés, subscriptions, organization entitlements, module activations, quotas, capabilities endpoint.

**Gate :** changement de plan/override prend effet côté serveur sans modification du client.

**État :** terminée et clôturée à 100 %. Le périmètre comprend désormais les overrides organisationnels, presets métier persistés, quotas appliqués aux ressources et invariants PostgreSQL. Voir `59_PHASE_2_CLOSURE_EVIDENCE.md` pour les preuves de migration, concurrence, isolation, audit, E2E HTTP et CI.

## Phase 3 — Référentiels
Business parties, catalog, warehouses.

**État :** terminée et clôturée à 100 %. Les preuves reproductibles sont dans
`62_PHASE_3_CLOSURE_EVIDENCE.md` ; les contrôles d'entitlement, activation,
permission et scope sont appliqués côté serveur. Les workflows CRM, ventes,
achats et mouvements de stock restent dans les phases suivantes.

## Phase 4 — CRM + Network entry
Leads, opportunities, organization public profiles, verification/trust, discovery, connections, NetworkInquiry → CRM.

**État :** terminée et clôturée à 100 %. Le périmètre livré et les preuves
consolidées sont décrits dans `65_PHASE_4_STATUS.md` et
`70_PHASE_4_CLOSURE_EVIDENCE.md`, avec le suivi GitHub dans l'issue #49.
La Phase 4 ne doit pas être rouverte ; toute évolution ultérieure doit faire
l'objet d'une nouvelle spécification ou d'un correctif explicitement tracé.

## Phase 5 — Sales
Quotes → Sales Orders → Invoices → PaymentRecords.

**État :** terminée et clôturée techniquement à 100 % le 13/10/2026. La
spécification normative est `71_PHASE5_SALES_EXECUTION_SPEC.md`, le statut est
`72_PHASE_5_STATUS.md`, le plan est
`superpowers/plans/2026-10-13-phase-5-sales-plan.md` et la preuve consolidée
est `73_PHASE_5_CLOSURE_EVIDENCE.md`. Les PR #67 à #73 ont livré et validé les
Quotes, Sales Orders, Invoices, PaymentRecords, les conversions idempotentes,
les contrôles d'isolation et les preuves de migrations. Le commit de clôture
de la livraison finale est
`921d329a7c19e64b5f054a49c1d9c6fee7b8d2ba`; les CI PR #210 et post-merge
Backend CI #211 sont vertes. Le suivi GitHub est l'issue #63 et la clôture
documentaire est intégrée sur `main@623fa9e79947e4608f7d2c66d841d053b22684e2`,
avec la CI post-merge Backend #213 verte.

## Phase 6 — Purchases
Supplier RFQ → Purchase Order → Goods Receipt.

**État :** terminée et clôturée à 100 %. La baseline d'ouverture était
`main@623fa9e79947e4608f7d2c66d841d053b22684e2`. La livraison et les preuves
techniques sont intégrées sur
`main@3b7245469a2b9ee2a2ccb19c04f621d1d75497ec`.
La spécification est `74_PHASE6_PURCHASES_EXECUTION_SPEC.md`, le statut final
est `75_PHASE_6_STATUS.md`, la preuve consolidée est
`76_PHASE_6_CLOSURE_EVIDENCE.md` et le plan est
`superpowers/plans/2026-10-13-phase-6-purchases-plan.md`.
Le suivi GitHub est l'[issue #75](https://github.com/jupi-z/Monarque-Connect/issues/75).
Les CI PR #229 et #231 ainsi que les CI post-merge #230 et #232 sont vertes.
La phase ne crée pas de moteur Inventory : les Goods Receipts constatent les
réceptions et publient
des événements ; mouvements, réservations et valorisation de stock restent
réservés à la Phase 7, désormais clôturée dans ses propres preuves.

## Phase 7 — Operations
Inventory, expenses, cash accounts/movements.

**État :** terminée et clôturée à 100 %. La baseline d'ouverture était
`main@3b7245469a2b9ee2a2ccb19c04f621d1d75497ec`. La livraison et la preuve
finales sont intégrées sur
`main@c26f39ce8b57f3213f315ea843688db229acd09e` après la PR corrective #103.
Le périmètre, les frontières GoodsReceipt/Inventory, les invariants et le plan
sont définis dans `77_PHASE7_OPERATIONS_EXECUTION_SPEC.md`,
`78_PHASE_7_STATUS.md`,
`79_PHASE_7_CLOSURE_EVIDENCE.md` et
`superpowers/plans/2026-10-14-phase-7-operations-plan.md`.
Le suivi est l'[issue #84](https://github.com/jupi-z/Monarque-Connect/issues/84).
La PR #101, la CI PR #272 et la CI post-merge #273 sont vertes. La
stabilisation Inventory HTTP est prouvée par la PR #103, la CI PR #278 et la
CI post-merge #279, toutes vertes. La Phase 8 a ensuite été ouverte
formellement et clôturée dans ses propres preuves ; cette clôture ne rouvre
aucune partie de la Phase 7.

## Phase 8 — Projects & documents
Projects, tasks, document linking, media.

  **État :** terminée et clôturée à 100 % sur
  `main@8182fee066b4be516170d6356a71e472729cb1fd`. La livraison initiale est
  complétée par la stabilisation corrective de la PR #112, sans réouverture des
  modèles livrés.
La spécification normative est `82_PHASE8_PROJECTS_DOCUMENTS_EXECUTION_SPEC.md`,
le statut est `83_PHASE_8_STATUS.md`, le plan est
`superpowers/plans/2026-10-14-phase-8-projects-documents-plan.md` et le suivi
GitHub est l'[issue #105](https://github.com/jupi-z/Monarque-Connect/issues/105).
La PR de cadrage #106, la PR d'implémentation #108, la CI PR #291, la CI
post-fusion #292, la PR documentaire #109, sa CI #293 et la CI finale #294
étaient vertes. La stabilisation corrective a été livrée par la PR #112, avec
CI PR #301 et CI post-fusion #302 vertes. Les preuves finales sont
`84_PHASE_8_CLOSURE_EVIDENCE.md` et `85_PHASE_8_DOCUMENTS_HARDENING_EVIDENCE.md`.
Les contrats OpenAPI ont été gelés avant migrations et implémentation. La Phase
8 n'a pas modifié les invariants des Phases 0 à 7.

## Phase 9 — Messaging B2B
Phase clôturée sur `main@6941f9108ce9ff3182201c03f8f0bb8df8342459`. Le périmètre couvre les conversations bilatérales REST, les invitations et participants explicites, les messages immuables et idempotents, le blocage relationnel, l'anti-abus persistant, l'audit et l'Outbox. Les preuves sont regroupées dans `Docs/88_PHASE_9_EXECUTION_EVIDENCE.md`; la CI PR #120 et la CI post-fusion Backend #39224474237 sont vertes. Le suivi GitHub est l'issue #114.

## Phase 9.5 — FairScale V1 : Commercial Core, Pricing et Capacity

**État : clôturée techniquement.** Phase 9.5 est livrée et documentée ; ses invariants servent de prérequis à la facturation 9.6.

Implémenter le modèle monétaire USD versionné, le catalogue tarifaire, les calculs déterministes, l'identité commerciale et l'unicité des promotions, les capacités d'établissements/enseignes et leurs extensions, ainsi que l'absence de plafond commercial d'utilisateurs dans les forfaits payants. Exiger migrations additives, contrats OpenAPI, tests PostgreSQL/E2E, CI et aucune régression des Phases 0–9.

**Gates :** Docs/89, Docs/90, Docs/92 ; clôture documentée dans Docs/93 après CI PR et CI post-fusion.

## Phase 9.6 — FairScale V1 : Billing, Paiements et Control Plane commercial

**État : intégration technique stabilisée sur `main@26cf9c5e71d83674c2c8954f7c3eda00874293ea`.** Les corrections FairScale et l’activation des extensions à la première souscription sont fusionnées ; la CI post-fusion #39397452560 est verte. Les gates live/conformité de [Docs/99](99_PHASE_9_6_OPERATIONAL_CLOSURE_PLAN.md) restent ouverts et bloquent la commercialisation, pas le démarrage de Phase 10A. Une CI verte seule ne constitue pas une autorisation de commercialisation.

Implémenter cycle souscription payante, échéances, promotion welcome à usage unique, avantage annuel renouvelable, factures SaaS **distinctes de SALES tenant**, encaissements réellement vérifiés et adaptateur de paiement neutre, anti-rejeu, prorata, changements de plan, grâce/relance/annulation, commandes administrateur Billing minimales et scénario E2E complet. Ne pas prétendre livrer tout le Control Plane Phase 11.

**Gates :** Docs/89, Docs/91, Docs/92 ; stabilisation technique documentée dans Docs/100 après fusion PR #139/#140 et CI post-fusion. Les gates externes de commercialisation sont suivis séparément dans Docs/99 et l’issue #123.

## Phase 10 — Intelligence

### 10A — déterministe
**État : clôturée techniquement sur `main@0909e745ba462784080922fa5e8274bb4ac4a061`.** Les 11 KPI déterministes, projections reconstruisibles, règles/alertes et lectures HTTP dashboard, métriques et alertes sont livrés ; les migrations et gates CI PR/post-fusion sont prouvés dans [Docs/103](103_PHASE_10A_CLOSURE_EVIDENCE.md). Le détail du statut figure dans [Docs/102](102_PHASE_10A_STATUS.md). Cette clôture technique n’ouvre pas automatiquement 10B et ne lève aucun gate externe de commercialisation FairScale (#123).

### 10A.5 — Convergence architecturale et Core omnicanal Monarque Connect × ZAMUREK

**État historique vérifié le 15 novembre 2026, avant C4.3–C4.7 (non courant) : C0, C1, C2.1–C2.4 et C3.1–C3.4 techniquement clôturés; C4.1 contrat gelé; C4.2a, C4.2b.1 et C4.2b.2 livrés et vérifiés.** Les preuves de C2 restent dans [Docs/119–121](119_C2_IDENTITY_TENANCY_CONTRACT.md); l'OIDC runtime et les authentificateurs BUYER/AGENT ne sont pas livrés. C3 a été clôturé après PR #187; contrat [Docs/122](122_C3_SHARED_CATALOG_PRICING_MEASURES_FX_CONTRACT.md), suivi [Docs/123](123_C3_EXECUTION_STATUS.md), preuves [Docs/127](127_C3_CLOSURE_EVIDENCE.md). C4.1 PR #191 est fusionnée; CI post-fusion [run 43643293201](https://github.com/jupi-z/Monarque-Connect/actions/runs/43643293201) verte. C4.2a PR #193 est fusionnée; CI PR #43650452436 et post-fusion #43651147283 vertes. C4.2b.1 PR #195 est fusionnée à `main@e1eb152fed9dec28add0a6aa0e511e46c1f7c4e2`; CI post-fusion #43655664637 verte. C4.2b.2 PR #196 est fusionnée à `main@965a67c0ab7b4d2e2ed4d292ab6a0b9f2ef9be4e`; CI PR #43663263092 et post-fusion #43664061935 vertes. La synchronisation documentaire est dans [Docs/129](129_C4_2_PRODUCT_PROVENANCE_AND_POS_SCHEMA_PLAN.md); l'état C4.3–C4.7 courant est indiqué ci-dessus et prouvé dans [Docs/130–132](132_C4_7_POS_HARDENING_STATUS.md). C5–C8 restent planifiés.

Insérée immédiatement après la clôture technique de 10A, **avant d'implémenter 10B**. Créer une seule architecture transactionnelle pour les deux produits, sans reprise des phases closes : vente omnicanale, commande canonique, POS cash transactionnel, paiements/mouvements cohérents, documents imprimables/fiscalité sous gate, tarification canaux, identité publique/walk-in, entitlements produits, scopes tenants/établissements, contrats events/outils IA et APIs versions.

**Séquence inter-dépôts selon D-09** : cadrage UX/documentaire avant contrats stables; SDK et tests contractuels ZAMUREK après stabilisation des contrats Core nécessaires; intégration fonctionnelle après livraison et vérification des opérations transactionnelles concernées; commercialisation après les gates techniques, commerciaux et réglementaires applicables. Le périmètre V1 ZAMUREK et ses 43 capacités ne sont pas réduits. C2 ne développe ni l'application ZAMUREK ni Monarque Auth.

**État historique après clôture C3 et avant le runtime C4 (non courant).** C3 est DONE techniquement; preuves [Docs/122–127](127_C3_CLOSURE_EVIDENCE.md). Aucun fournisseur FX live, aucune homologation fiscale ou commercialisation ne sont réputés établis. C4.1 contract freeze (PR #191), C4.2a (#193), C4.2b.1 (#195) et C4.2b.2 (#196) ont ensuite été livrés; les phrases de cette ancienne section indiquant qu'aucun endpoint ou runtime POS n'existe sont historiques et remplacées par l'état C4 actuel au début de cette section.

### 10B — probabiliste gouverné, commun aux deux produits

**Plan révisé** : [Docs/109](109_PHASE_10B_SHARED_AI_EXECUTION_PLAN.md). Démarrer après validation des interfaces partagées de 10A.5. Une AI Gateway et un Model Registry partagés, policy par tenant et produit, Knowledge Layer minimale, premier assistant réellement évalué, source KPI déterministe 10A ; pas de moteur IA parallèle ZAMUREK. Respecter [Docs/48](48_AI_SECURITY_AND_EVALUATION.md), confidentialité, sécurité des tools, contrôle coût, résilience. Aucun agent généraliste A3 autonome.

## Phase 11 — Control Plane multi-produits

**Plan révisé** : [Docs/110](110_PHASE_11_MULTI_PRODUCT_CONTROL_PLANE_PLAN.md). Étendre les fondations existantes de FairScale 9.5/9.6 (ne pas les dupliquer) afin de commercialiser indépendamment Monarque Connect et ZAMUREK et d'autoriser leur coexistence sur une même organisation. Le prix ZAMUREK de 7 USD/mois/org reste une hypothèse inactive, à valider avec coûts/quotas/fiscalité avant toute activation commerciale. Une souscription ZAMUREK ne donne pas automatiquement accès aux modules ERP avancés. Les gates paiements externes 9.6 restent ouverts.

## Phase 11.5 — Agent readiness partagée

**Plan révisé** : [Docs/111](111_PHASE_11_5_SHARED_AGENT_READINESS_PLAN.md). Un seul runtime propriétaire avec outils déclarés par chaque produit, délégation, policies A0–A4, validations humaines A3, budget/mémoire tenant, journal et replay idempotent. ZAMUREK ne duplique pas l'Agentic Fabric.

## Phase 12 — Hardening/release à deux produits

**Plan révisé** : [Docs/112](112_PHASE_12_DUAL_PRODUCT_HARDENING_PLAN.md). Test de non-régression complet Monarque Connect, vente physique/online ZAMUREK, isolations, migration, sauvegarde/restauration, FX, facturation et protection pharmaceutique ; **gates distincts** pour Core, offre Monarque Connect et ZAMUREK. Clôture technique et conformité juridique externe ne se confondent pas.

## Ordre parallèle frontend

Le frontend Business peut démarrer à partir :
- Phase 1 : shell auth/organization/establishments ;
- Phase 2 : navigation dynamique basée sur capabilities ;
- puis chaque verticale dès que son contrat OpenAPI est gelé.

## Règles

- une phase ne modifie pas silencieusement les invariants des phases précédentes ;
- aucune feature métier n'introduit sa propre logique d'entitlement locale ;
- tout nouveau module reçoit un code catalogue avant ses endpoints ;
- tout nouveau domaine déclare rôle, establishment scope, quota éventuel, événements et audit avant implémentation.
