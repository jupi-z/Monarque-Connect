# Phase 10A.5 — suivi et progression (modèle)

## État courant C8 — 18/11/2026

C0–C7 sont techniquement clôturés; C6 est couvert par [Docs/140](140_C6_CLOSURE_EVIDENCE.md), la CI post-fusion #43870092138 et l'issue #212 fermée. C7.1–C7.4 ont été fusionnés par PR #218–#221 sur `main@50a6d1db38350af8f25b9a007aec3f0a452d4660`; leurs CI PR et post-fusion sont vertes, voir [Docs/142](142_C7_CLOSURE_EVIDENCE.md). La maintenance post-C7 est une correction de contrat/intégrité sans réouverture de phase. C8 a livré la preuve synthétique de restauration CI par PR #227 (`main@49690adfcb67ecd0f8af30de6e43d428e1fb239e`) et la passation/preuves par PR #229 (`main@f656ec85806e615ae3d5dee099a690db0746c701`); CI #44227284838 verte sur le dernier SHA. C8 reste `INCOMPLETE` au regard des critères globaux; voir [Docs/151](151_C8_RELEASE_INTEGRATION_PROOF.md) et [Docs/150](150_C8_BACKEND_TO_FRONTEND_PILOT_HANDOFF.md). Décision propriétaire: pilote limité sur un environnement unique, sans staging; absence de sauvegarde/restauration non bloquante pour le déploiement mais risque explicitement accepté et capacité non prouvée. Aucun déploiement ni développement frontend n'est inclus.

## État historique après clôture C6 et avant livraison C7 — 16/11/2026 (remplacé par l'état courant ci-dessus)

C6.1–C6.3 et la clôture documentaire sont intégrés sur `main@599d31d15d57355fecc45c5b352c4b98b15f4e88`; CI post-fusion #43870092138 verte et issue #212 fermée. Les preuves sont dans [Docs/140](140_C6_CLOSURE_EVIDENCE.md). À cette date, C6 était `DONE`, le runtime IA non configuré, et C7 venait d'être autorisé; cet état intermédiaire est remplacé par l'état courant ci-dessus. C8 reste non commencé.

## Addendum C5 — état vérifié le 16/11/2026

C4 CASH V1 est clos (issue #190). C5.1–C5.4 sont `DONE` techniquement : code PR #210 au commit `478120546efb31a0f1051f9472b40ce3dbebce9b`, CI post-fusion [#43843194439](https://github.com/jupi-z/Monarque-Connect/actions/runs/43843194439); clôture documentaire PR #211 au `main@f351ef396069eb0be2f11a33b521332e09642d2c`, CI post-fusion [#43846312062](https://github.com/jupi-z/Monarque-Connect/actions/runs/43846312062). Issue #204 fermée. Les preuves sont dans [Docs/138](138_C5_4_HARDENING_CLOSURE_EVIDENCE.md), le statut dans [Docs/134](134_C5_EXECUTION_STATUS.md) et le contrat dans [Docs/133](133_C5_COMMERCIAL_DOCUMENTS_CONTRACT.md). Fiscalisation officielle, PSP, stockage de production, résidence/rétention, sauvegarde/restauration réelle, impression physique et commercialisation demeurent des gates externes non validés.

## Addendum C6 — démarrage contractuel au 16/11/2026

C6 est ouvert sous l’issue [#212](https://github.com/jupi-z/Monarque-Connect/issues/212), à partir du `main` ci-dessus dont la CI post-fusion #43846312062 est verte. Le périmètre de référence est [Docs/139](139_C6_SHARED_AI_EVENTS_CONTRACT.md). C6 fournit d’abord des contrats d’outils, de propositions, de décisions, d’approbations, de gateway et de provenance Event Fabric. Le runtime d’inférence, les fournisseurs IA et l’exécution d’agents restent `NOT_CONFIGURED` et hors C6.

### État historique après livraison C6.1/C6.2 — 16/11/2026 (remplacé par l'addendum de clôture C6 ci-dessus)

C6.1 contrats AI/Event Fabric est `DONE` : PR #213, head `5f150ae7fd1e4d59cfa91ff155ab551351715ba7`, fusionnée dans `main@d5f311f7b7ae1b3f269dc2f852599005aca29e42`; CI PR #43851038257 et CI post-fusion #43852735002 réussies. C6.2, provenance produit nullable des événements Outbox, est `DONE` : PR #214, head `ba7a57135f71ee9f77fe5c40e7487ec4f11b1e8a`, merge `d08a0c35285db8d9e834993303d91fb831e023a0`, CI PR #43856265649 et post-fusion #43857634858 réussies. C6.3, intégrité de référence produit au niveau PostgreSQL, est `IN_PROGRESS`; ses preuves restent `NOT_RUN` jusqu’à CI.

## Addendum de suivi C4 — 15/11/2026

C4.3 à C4.5 et C4.7 sont techniquement `DONE` pour le parcours POS local CASH V1; PR #199, #200, #201 et #202 sont fusionnées. Pour C4.5, CI PR [run 43721535528](https://github.com/jupi-z/Monarque-Connect/actions/runs/43721535528) et post-fusion [run 43722489486](https://github.com/jupi-z/Monarque-Connect/actions/runs/43722489486) réussies. Pour C4.7, CI PR [run 43723700967](https://github.com/jupi-z/Monarque-Connect/actions/runs/43723700967) et post-fusion [run 43724577036](https://github.com/jupi-z/Monarque-Connect/actions/runs/43724577036) réussies sur les SHAs exacts; le commit de clôture documentaire C4 est `290a8414ecf09c82a6c95404fc718f79611bd73f`, CI post-fusion [#43726475285](https://github.com/jupi-z/Monarque-Connect/actions/runs/43726475285) verte. C4.6 PSP demeure `EXTERNAL_PENDING` / `NOT_CONFIGURED`; aucun paiement électronique live ou sandbox n'est prétendu livré. Voir [Docs/131](131_C4_5_POS_REFUNDS_STATUS.md) et [Docs/132](132_C4_7_POS_HARDENING_STATUS.md). Les états antérieurs ci-dessous sont conservés comme historique.

## Addendum d'état historique — 15/11/2026 (avant livraison C4.5–C4.7)

La mention initiale ci-dessous de C4.3 « IN_PROGRESS » et de C4.4–C4.7 « PLANNED » est historique et remplacée par cet addendum. C4.3 a été fusionné par la PR #199 sur `main@4c0caad1c1317fdcc71122b691c7eed98627ff8d`; sa CI post-fusion [run 43673480492](https://github.com/jupi-z/Monarque-Connect/actions/runs/43673480492) est réussie sur ce SHA. C4.4 est en développement dans la PR #200. Ses runs [43711207229](https://github.com/jupi-z/Monarque-Connect/actions/runs/43711207229), [43711399339](https://github.com/jupi-z/Monarque-Connect/actions/runs/43711399339) et [43711832821](https://github.com/jupi-z/Monarque-Connect/actions/runs/43711832821) ont échoué au lint, au typecheck puis à l'E2E POS; les causes constatées ont été corrigées et doivent repasser sur le dernier SHA avant acceptation. C4.5 et C4.7 restent `PLANNED`; C4.6 PSP réel reste `EXTERNAL_PENDING` / `NOT_CONFIGURED`. C5–C8 restent `PLANNED`. Les portes FX live, fiscalité, sauvegardes opérationnelles et commercialisation demeurent non satisfaites.

Le rapport [d'audit C0](115_PHASE_10A5_C0_CODEBASE_AUDIT.md) documente le code examiné à la baseline `main@0df3c09` et ses arbitrages; son addendum enregistre les preuves actuelles. Le cadrage C0 est fusionné au commit `78b91675e26a83e15be1539f7b3cc4f2a058a0b6`; la CI post-fusion a réussi et l'issue #153 est close. C1.1–C1.4 sont livrés selon leurs preuves PR et post-fusion, consignées dans [Docs/117](117_C1_EXECUTION_STATUS.md) et [Docs/118](118_C1_CLOSURE_EVIDENCE.md). C2.1–C2.4 sont clôturés; l'issue #163 est close, les preuves sont dans [Docs/120](120_C2_EXECUTION_STATUS.md) et [Docs/121](121_C2_CLOSURE_EVIDENCE.md). La CI post-fusion C2.4 #559 a réussi sur `bef5d7fa92522f71466b9933917853ed96796dd7`; la clôture documentaire PR #169 est sur le `main` actuel vérifié `7e724fb7d07669d6c1e66342e0222f4bd81c77f9`, avec CI #561 réussie ([run](https://github.com/jupi-z/Monarque-Connect/actions/runs/40609732641)).

Mise à jour après cette clôture historique : la synchronisation documentaire C2 PR #170 est fusionnée; le `main` observé pour l'ouverture C3 est `2dff07eae662d8de186d6f23cf831dd72c1dfec9`, avec CI post-fusion [run 40635438412](https://github.com/jupi-z/Monarque-Connect/actions/runs/40635438412) réussie. La ligne ci-dessus conserve l'état vérifié à l'époque de la PR #169.

**État historique au 15/11/2026 (non courant) : Phase 10A.5 IN_PROGRESS. C0=CLOSED; C1=DONE; C2=DONE; C3=DONE techniquement / issue #171 CLOSED; C4.1=CONTRACT FROZEN; C4.2a, C4.2b.1 et C4.2b.2=DONE selon PR #193, #195 et #196; C4.3=IN_PROGRESS sur branche dédiée, CI NOT_RUN; C4.4–C4.7=PLANNED; C5–C8=PLANNED.** Référence de départ C4 : `main@4876b9a1b743ecef617708dad5acc65726e31c84`, CI post-fusion #198 [run 43666357745](https://github.com/jupi-z/Monarque-Connect/actions/runs/43666357745) réussie. C4.1 PR #191, C4.2a PR #193, C4.2b.1 PR #195 et C4.2b.2 PR #196 sont documentées ci-dessous dans leur état initial vérifié. Ce relevé est conservé comme historique; il est remplacé par l'addendum de suivi C4 en tête du fichier. Les gates externes (fournisseur FX live, validation fiscale, PSP, sauvegarde/restauration opérationnelle, commercialisation) demeurent distincts.

| Lot | Poids | Dépendances |
|---|---:|---|
| C0 audit/mapping/ADRs | 10 | 10A clôturée |
| C1 product catalog/entitlements | 12 | C0 |
| C2 identity/tenancy/clients | 12 | C0; DONE, preuves Docs/120–121 |
| C3 prix, catalogue, FX/unités | 12 | C1/C2; C3.1–C3.4 techniquement DONE, preuves Docs/122–127 et CI PR/main; aucun C4/POS inclus |
| C4 Sales/POS/Cash transactionnel | 20 | C2/C3; C4.1 gelé; C4.2a et C4.2b modèles livrés; runtime C4.3 en PR, non encore validé |
| C5 documents/impression/fiscalité | 10 | C4; DONE techniquement, gates externes ouverts |
| C6 AI/events contrats partagés | 8 | C0/C2; DONE techniquement, preuves Docs/140; issue #212 à clore après cette synchronisation |
| C7 façade publique/merchant | 8 | C1–C6 selon endpoint |
| C8 intégration/CI/compatibilité | 8 | toutes |
| **Total** | **100** | |

Chaque lot a tâches atomiques `id, owner, state, criterion, tests, evidence`; progression `sum(weight × accepted_acceptance_criteria / total_acceptance_criteria)` : les tests prouvent les critères, leur quantité n'augmente pas artificiellement l'avancement. Zéro crédit pour `PLANNED, IMPLEMENTED_NOT_TESTED, NOT_RUN, BLOCKED` ; documenter les `EXTERNAL_PENDING` indépendamment du pourcentage technique. Un échec P0 bloque la clôture malgré % élevé. Les preuves de restauration, de charge et RPO/RTO restent des gates d'exploitation C8, pas un prérequis de conformité architecturale C0.

**Protection du projet :** modifications par branche/PR, CI exigées, migrations additives, rollback testé, pas d'altération silencieuse des ADR et contrats pré-10A ; ne pas toucher aux secrets, DNS, production, PSP ni compte commerçant réel sans autorisation.
