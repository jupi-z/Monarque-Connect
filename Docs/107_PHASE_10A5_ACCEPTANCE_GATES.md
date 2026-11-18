# Matrice de recette 10A.5 — critères de fermeture

**État vérifié le 18/11/2026 :** C0–C7 sont `DONE`; les preuves C7 demeurent dans [Docs/142](142_C7_CLOSURE_EVIDENCE.md) et sa maintenance n'a pas rouvert cette phase. C8 est évalué sur le code `main@49690adfcb67ecd0f8af30de6e43d428e1fb239e`; PR #44221715610, post-fusion #44222900569 et runs simultanés #44224262848/#44224272412 sont verts. La conclusion est `INCOMPLETE` au sens strict des critères de clôture: voir les statuts détaillés G-01 à G-14 dans [Docs/151](151_C8_RELEASE_INTEGRATION_PROOF.md). `PARTIAL`, `NOT_RUN` et `EXTERNAL_PENDING` ne valent pas `PASS`. Décision du propriétaire du 18/11/2026 : un pilote limité peut utiliser un environnement unique; l'absence de staging ou de sauvegarde/restauration ne constitue pas, à elle seule, un blocage absolu de déploiement. G-07T reste néanmoins `PARTIAL` jusqu'à preuve réelle; le risque de perte est accepté, pas résolu. La passation frontend est [Docs/150](150_C8_BACKEND_TO_FRONTEND_PILOT_HANDOFF.md). Les gates commerciaux, juridiques et opérationnels réels restent distincts.

**Addendum C6 intermédiaire du 16/11/2026 (remplacé par l’addendum de clôture ci-dessus) :** C6.1 et C6.2 étaient fusionnés; C6.3 était alors en cours. Son état final et les preuves se trouvent dans [Docs/140](140_C6_CLOSURE_EVIDENCE.md).

**Addendum de statut au 16/11/2026 :** C5.1–C5.4 sont clôturés techniquement; PR #210 et #211 sont fusionnées. Les CI post-fusion [#43843194439](https://github.com/jupi-z/Monarque-Connect/actions/runs/43843194439) et [#43846312062](https://github.com/jupi-z/Monarque-Connect/actions/runs/43846312062) sont vertes sur leurs commits de `main`; issue #204 fermée. C6 démarre sous l’issue [#212](https://github.com/jupi-z/Monarque-Connect/issues/212), contrat [Docs/139](139_C6_SHARED_AI_EVENTS_CONTRACT.md). G-09 et G-12 ne sont pas encore satisfaits par cette ouverture; contrats et tests C6 doivent fournir les preuves. Les gates externes C5 demeurent non validés.

**Relevé initial historique : NOT_RUN pour tous les critères, aucun code implémenté par le cadrage de cette matrice.** Les invariants [Docs/114](114_PHASE_10A5_BOUNDARY_INVARIANTS.md) sont des critères **P0** supplémentaires avant migration ; une mise à jour documentaire n'est pas une preuve technique. Les états actuels sont précisés dans les addenda datés ci-dessous.

**État C4 vérifié 15/11/2026 :** C4.3 sessions/terminaux, C4.4 vente CASH, C4.5 remboursement CASH et C4.7 hardening sont fusionnés avec CI post-fusion verte; preuves dans [Docs/108](108_PHASE_10A5_PROGRESS_PLAN.md), [Docs/130](130_C4_4_POS_CASH_SALE_STATUS.md), [Docs/131](131_C4_5_POS_REFUNDS_STATUS.md) et [Docs/132](132_C4_7_POS_HARDENING_STATUS.md). Le parcours local CASH V1 couvre vente, rendu, écritures canoniques, reversal, restitution de stock et rollback injecté à chaque frontière majeure. C4.6 PSP reste `EXTERNAL_PENDING` / `NOT_CONFIGURED`; aucun paiement électronique live/sandbox n'est déclaré. Les états plus anciens de cette matrice sont conservés comme historique.

**État C5 vérifié le 15/11/2026 :** C5.1 contrat `DONE` (PR #205, CI PR #43741502527 et post-fusion #43742193273); C5.2 stockage `DONE` (PR #206 fusionnée au commit `41707a811a732e4832b3834111c41f459822ff76`, CI PR #43749450098 et post-fusion #43750624198 réussies; preuves [Docs/135](135_C5_2_STORAGE_CLOSURE_EVIDENCE.md)). C5.3 est `IN_PROGRESS` sur une branche dédiée; le code et les tests sont préparés, mais migration, tests PostgreSQL/E2E, audit runtime et CI hébergée restent `NOT_RUN` jusqu'à preuve sur la PR. C5.4 demeure `PLANNED`. G-07T reste `PARTIAL` jusqu'à la clôture prouvée de C5.3/C5.4. G-07E (fiscalité/homologation) demeure un gate externe qui bloque tout `COMMERCIAL_GO` applicable.

**Clôture C5.3 vérifiée le 15/11/2026 :** PR [#208](https://github.com/jupi-z/Monarque-Connect/pull/208) fusionnée au commit `d0cb1a7703ab4c53cc659fcfda5154081c116f64`. CI PR [#43769148634](https://github.com/jupi-z/Monarque-Connect/actions/runs/43769148634) réussie sur le dernier SHA de PR `2158ab42975d7db7cc09364012cd5d0a01b2a900`; CI post-fusion [#43770074907](https://github.com/jupi-z/Monarque-Connect/actions/runs/43770074907) réussie sur le merge commit. C5.3 est `DONE`; C5.4 reste `PLANNED`, C5 reste ouvert et G-07T n'est pas clos. Voir [Docs/137](137_C5_3_RENDERING_EVIDENCE.md).

| Gate | Priorité | Preuve exigée |
|---|---|---|
| G-01 CI base préservée | P0 | CI main/pr vérifiée sans régression phases 1→10A, migrations base vide + upgrade |
| G-02 Shared boundaries | P0 | ADR-039 + contrat product/entity owners, plus aucun schéma concurrent pour Sales/Cash/Invoice |
| G-03 Cross-product isolation | P0 | BOLA org A/B, establishments E1/E2, acheteur C1/C2, tenant ayant 2 produits |
| G-04 Entitlements | P0 | subscription par produit, resolver legacy MC préservé, suspension ZAMUREK sans suspendre MC, BASIC n'ouvre pas CRM/PURCHASES/Enterprise |
| G-05 Orders/claims | P0 | Sale POS/online partage SalesOrder + Invoice canoniques, PaymentRecord.invoiceId obligatoire, walk-in sans compte public, double retry retourne même résultat |
| G-06 Cash atomicity | P0 | un tender validé = Invoice + PaymentRecord + CashMovement net si espèces, stock/sessions/RBAC, zéro doublon, rendu monnaie exact, clôture caisse |
| G-07T Documents techniques | P0 | Rendu A4/thermique à partir d'un document versionné, stockage durable réel, checksum/récupération, séparation `RECEIPT` / `TAX_INVOICE`, aucune fausse déclaration de fiscalisation ; tests techniques prouvés |
| G-07E Fiscalité et autorisations externes | EXTERNAL | Règles fiscales RDC confirmées, homologation/autorisation du circuit concerné et dossier légal vérifié par les responsables compétents ; bloque `COMMERCIAL_GO`, mais ne transforme pas les tests techniques en `NOT_RUN` |
| G-08 FX | P0 | 125g à 20 USD/kg × 2360 = 5900 CDF, decimal exact ; taux changé ne modifie pas ordre émis |
| G-09 Event Fabric & AI | P0 | EventEnvelope commun, agent cross-tenant refusé, action financière exige confirmation et audit |
| G-10 Venue/vertical adapter | P1 | Deux marchands opt-in; listing public seulement; séparation réelle des commandes et fonds |
| G-11 API compatibility | P0 | contrats OpenAPI versionnés, anciens endpoints Sales/Billing inchangés ou migrations explicites |
| G-12 Resilience | P0 | service LLM indisponible : ventes/caisse marchent ; restore synthétique testée |
| G-13 Documentation | P1 | plan ZAMUREK aligné, rapport phase+% prouvés, tickets tracés, issue follow-up |
| G-14 Security & supply chain | P0 | staff/BUYER/AGENT distincts, POS permissions dédiées, RBAC, données personnelles, OIDC-ready, SBOM/licences, JWT, no secrets et CI scans passés |

**Deux seuils distincts :**
1. **Séquence ZAMUREK selon D-09** : cadrage et recherche UX avant contrats stables; fondations client/SDK et tests contractuels après stabilisation des contrats Core nécessaires; intégration fonctionnelle après livraison des opérations correspondantes; commercialisation après les gates techniques et externes applicables. Les 43 capacités V1 restent requises; cette séquence ne réduit pas le périmètre.
2. **Clôture de 10A.5** : G-01 à G-14 PASS avec preuves effectives (hormis légal commercial externe qui reste BLOQUÉ pour production sans empêcher code terminé). Toutes écritures financières nécessitent G-05/06/07. Les gates externes 9.6 restent ouverts tant que les opérations réelles non prouvées.

Le statut des phases closes reste clos. Pas de « 100% » sans logs/test/commit et environnement enregistrés ; un dossier écrit seul n'est pas un gate PASS.

## Statuts de fermeture distincts — complément normatif

- **TECH_PASS** : critères techniques G-01–G-14 réellement prouvés (commit, migrations, PostgreSQL, tests de sécurité/E2E et CI). `NOT_RUN` ou `BLOCKED` ne devient pas `PASS` par une simple documentation.
- **EXTERNAL_PENDING** : règles/homologation fiscales RDC, PSP réel, mandats, conformité ou validation matérielle non prouvés. Ces faits restent explicitement ouverts et interdisent le **COMMERCIAL_GO** du flux concerné, sans empêcher de reconnaître les critères techniques effectivement passés. Le dossier légal RDC et l'homologation sont suivis comme G-07E externe, pas comme réussite technique G-07T.
- **RELEASE_GO** : décisions distinctes Core, Monarque Connect et ZAMUREK, après prérequis techniques **et** externes applicables. Aucun critère légal n'est réputé rempli faute de preuve.

Avant G-05/06, prouver que `PaymentRecord.invoiceId` demeure non-null, que chaque vente POS réussie a une Invoice canonique, et que les anciens KPI 10A demeurent exacts (Docs/114 B-03). Toute alternative nécessite une nouvelle ADR avant migration. Le contrat public est `ConfirmPosSale` pour finaliser le POS local ; `CapturePosTender` n'est qu'un port interne. Les PSP utilisent une intention durable et une finalisation déclenchée par preuve webhook vérifiée, jamais une capture client.

**C4 gates — état courant :** sous-périmètre POS CASH de G-05/G-06 `TESTED` pour les scénarios livrés, dont rollback PostgreSQL aux failpoints; CI post-fusion #43724577036 verte sur `main@962fb1fdc09d6f83ae693663d2a826ebc1a8040e`. Les gates G-05/G-06 globaux de Phase 10A.5 restent partiels si d'autres parcours applicables ne sont pas livrés. Les PSP électroniques restent `EXTERNAL_PENDING`, pas `PASS`.
