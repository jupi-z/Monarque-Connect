# C8 — Release, integration, compatibility et preuves

**État : `INCOMPLETE` — revue et validation C8 exécutées; plusieurs gates fonctionnels et de preuve restent partiels. Décision du propriétaire du 18/11/2026 : absence de staging et de sauvegarde/restauration opérationnelle n'est pas, à elle seule, un blocage absolu pour un déploiement pilote limité sur un environnement unique. Cette acceptation de risque ne transforme pas ces éléments en preuves réussies.**

**Baseline :** `main@ba5bb0ca1e4c1045c1bb33ad3314ca9ad74f2792`, CI post-fusion #44218014903 réussie.

**PR d'infrastructure C8 :** [#227](https://github.com/jupi-z/Monarque-Connect/pull/227), head `158a781927f8a8b9aa3a58ba0bb8f9efc354e934`, fusionnée en squash sur `main@49690adfcb67ecd0f8af30de6e43d428e1fb239e`. CI PR [#44221715610](https://github.com/jupi-z/Monarque-Connect/actions/runs/44221715610) réussie en 8m22; CI post-fusion [#44222900569](https://github.com/jupi-z/Monarque-Connect/actions/runs/44222900569) réussie en 10m40 sur le merge SHA.

**Concurrence workflow :** deux validations `workflow_dispatch` simultanées sur le même merge SHA, [#44224262848](https://github.com/jupi-z/Monarque-Connect/actions/runs/44224262848) (7m59) et [#44224272412](https://github.com/jupi-z/Monarque-Connect/actions/runs/44224272412) (8m49), toutes deux réussies.
**Passation frontend :** [Docs/150](150_C8_BACKEND_TO_FRONTEND_PILOT_HANDOFF.md).
**Suivi des gates pilotes et release :** [issue #228](https://github.com/jupi-z/Monarque-Connect/issues/228).

C8 ne rouvre pas C0–C7 et n'implémente pas de nouvelle capacité métier. Les statuts ci-dessous distinguent les comportements vérifiés des capacités non livrées et des prérequis d'exploitation.

## 1. Vérifications exécutées sur GitHub-hosted

Le workflow `Backend CI` tourne sur `ubuntu-latest` avec PostgreSQL et stockage S3-compatible isolés par `run_id-attempt`. Sur le SHA de PR, le job complet a réussi en 8 min 22 s et a exécuté :

- SBOM, audit runtime, Prisma generate/validate, lint et typecheck.
- Preuves de migrations depuis base vide et états historiques pris en charge, puis `prisma migrate deploy`.
- Validation OpenAPI et contrats.
- Tests unitaires sans URL de base, intégration PostgreSQL, suite HTTP E2E sur base distincte.
- Dix répétitions CRM et Phase 1 en alternant l'ordre des deux suites.
- Build de production et smoke tests `/health/live` et `/health/ready`.
- Nettoyage PostgreSQL/S3 vérifié par l'étape `if: always()`.

La PR #227 ajoute après les E2E une répétition synthétique `pg_dump` → `pg_restore` dans une base neuve du conteneur isolé. La PR a restauré le marqueur `44221715610-1`; la CI post-fusion a restauré son propre marqueur. Les deux runs concurrents ont respectivement restauré `44224262848-1` et `44224272412-1`. Chaque restauration a compté **78 migrations appliquées**; les runs complets ont tous réussi, y compris leur nettoyage.

Cette preuve valide le mécanisme PostgreSQL dans un conteneur CI éphémère; elle ne prouve ni une sauvegarde de production, ni la restauration des objets d'un stockage durable, ni un objectif RPO/RTO.

## 2. Matrice G-01 à G-14

| Gate | Statut | Éléments vérifiés et limites |
|---|---|---|
| G-01 — CI de base et migrations | **PASS** | CI PR #44221715610 et post-fusion #44222900569 vertes; migrations base vide/historiques, unitaires, intégration et E2E exécutés; 10 répétitions CRM/Phase 1; deux workflows simultanés verts sur le même SHA. |
| G-02 — Frontières du Core | **PASS** | ADR-039 et contrats Docs/104–108; modèles canoniques Sales, Invoice, Payment, Cash, Inventory; Docs/115 et preuves C3–C7 ne montrent pas de ledgers concurrents. |
| G-03 — Isolation tenant/produit/établissement/acheteur | **PARTIAL** | Tests d'isolation STAFF, tenants/établissements, produits et façade catalogue publique documentés dans Docs/119–121 et Docs/142. L'authentification BUYER et l'autorisation de ressources privées acheteur ne sont pas livrées; ces scénarios runtime restent `NOT_RUN`. |
| G-04 — Entitlements | **PASS** | Résolution par produit, compatibilité du resolver historique, quotas et suspensions séparées couverts par les tests C1 et C2; aucun fallback produit silencieux documenté. |
| G-05 — Commandes et paiements canoniques | **PARTIAL** | POS CASH local réutilise SalesOrder/Invoice/PaymentRecord avec `invoiceId` obligatoire et idempotence; la commande publique/online et l'identité Buyer ne sont pas livrées. |
| G-06 — Atomicité CASH | **PASS** | C4.3–C4.7 et tests PostgreSQL POS prouvent session, tender, rendu, mouvement net, stock, rollback, remboursements supportés et idempotence; preuves historiques dans Docs/130–132. Le PSP reste hors périmètre/configuration. |
| G-07T — Documents techniques | **PARTIAL** | Rendu, snapshots, checksums et adaptateur S3-compatible ont des tests synthétiques C5; restauration DB synthétique prouvée par #44221715610. Stockage durable de production, sauvegarde/restauration des objets et expérience réelle de récupération ne sont pas prouvés. Le propriétaire accepte de différer ces essais pour le pilote limité; ce gate reste partiel et le risque de perte est explicite, mais il ne bloque pas à lui seul le déploiement de ce pilote. |
| G-07E — Fiscalité et autorisations externes | **EXTERNAL_PENDING** | Aucune homologation, règle fiscale validée ou autorisation externe n'est prouvée. Cela bloque l'usage commercial réglementé correspondant. |
| G-08 — Exactitude FX | **PASS** | Tests C3 couvrent calcul décimal `0,125 × 20 × 2360 = 5900 CDF`, provenance du taux et immuabilité des snapshots (Docs/122–127). Aucun taux fournisseur live n'est affirmé. |
| G-09 — Event Fabric et IA | **PARTIAL** | Enveloppes, provenance, évaluation de policy et tests de rejet cross-tenant sont livrés (Docs/139–140). Runtime agent, authentificateur AGENT, exécution d'approbation et fournisseur IA ne sont pas configurés; aucune action agent runtime n'est déclarée. |
| G-10 — Façade verticale/marchands | **PARTIAL** | Catalogue public opt-in, plusieurs marchands/établissements et absence de fuite sont testés (Docs/142); transactions POS restent canoniques. Réservation/créneaux et liaison d'un parcours public jusqu'à une commande ne sont pas livrés. |
| G-11 — Compatibilité API | **PASS** | OpenAPI canonique `0.2.0`, contrat merchant filtré `1.0.0`, générateur/validation et contrats legacy exécutés dans la CI PR #44221715610; aucun diff de contrat métier n'est dans la PR C8. |
| G-12 — Résilience | **PASS, scope synthétique** | Dump/restauration PostgreSQL CI vérifiés avec marqueur et migrations; tests Core-independence et suite commerce passent sans runtime LLM configuré. Une panne réelle de fournisseur IA n'a pas été injectée, car aucun runtime/provider n'existe; restauration de production et RPO/RTO restent non prouvés. |
| G-13 — Documentation/suivi | **PASS** | Docs/105, 107, 108 synchronisés; passation frontend Docs/150; suivi résiduel ouvert dans issue #228. Les roadmaps décrivent les capacités absentes comme telles. |
| G-14 — Sécurité et chaîne logistique | **PARTIAL** | Tests auth/RBAC/tenant/POS/public, JWT, audit SBOM et dépendances réussis dans la CI. BUYER/AGENT authentifiés, OIDC runtime et sécurité opérationnelle/staging ne sont pas disponibles; ces aspects restent `NOT_RUN`/`PLANNED`. |

## 3. Résilience, performance et reprise

- **Répétabilité CI :** les suites CRM et Phase 1 passent dix fois chacune, dans les deux ordres, sur des bases préparées par la stratégie CI actuelle; les ressources sont uniques par run/attempt.
- **Concurrence entre workflows :** deux workflows complets ont tourné en parallèle sur le même SHA et réussi. Les marqueurs/restaurations étaient propres à chaque run; les conteneurs PostgreSQL/S3 et ports sont isolés par identifiant de run. Le nettoyage des deux runners a réussi.
- **Performance :** pas de campagne charge/soak sur staging ni de profil représentatif des trois à cinq entreprises; p95/p99 métier non mesurés. Les objectifs de Docs/25 et RPO ≤ 15 min / RTO ≤ 4 h restent des objectifs, pas des résultats.
- **Environnements :** le pilote peut utiliser un environnement unique; aucun staging séparé n'est exigé par la décision du propriétaire. La CI utilise un service S3-compatible éphémère et ne démontre pas la durabilité, la résidence, la rétention ni la récupération du stockage objet réel.
- **Sauvegardes et restauration :** aucune sauvegarde/restauration opérationnelle de l'environnement pilote n'est démontrée. Le propriétaire a décidé que cela ne bloquera pas à lui seul le déploiement initial; le risque de perte irréversible est accepté et ces essais restent différés, sans prétention de RPO/RTO atteint.

## 4. Statut de préparation du backend

La base CI et l'essentiel des parcours métier déjà livrés sont stables sur le run PR complet. **Le gel fonctionnel peut être préparé pour le périmètre déjà livré**, avec maintenance corrective et sans interpréter les tests synthétiques comme une qualification de staging.

**La décision d'architecture autorise un pilote limité sur un seul environnement, sans staging distinct, et sans faire de la sauvegarde/restauration un préalable absolu au déploiement.** Cette décision accepte le risque que des données ou documents ne puissent pas être récupérés; la capacité de récupération reste non vérifiée et RPO/RTO non démontrés. Elle ne vaut ni preuve de disponibilité d'un environnement, ni constat de sécurité opérationnelle, ni autorisation de déployer par ce rapport. Le pilote reste gratuit 90 jours, sans checkout, paiement ni conversion automatique. Les overrides sont temporaires, administrés et auditables; aucun workflow commercial autonome de trial n'est exposé. Les fonctions hors périmètre (notamment commandes publiques, Buyer/OIDC et agents) restent exclues du pilote.

**GO conditionnel pour commencer le frontend pilote** sur contrats mockés/synthétiques et endpoints effectivement livrés, en gardant les parcours non livrés cachés ou clairement hors périmètre. Le déploiement ultérieur dans un environnement unique n'est pas bloqué uniquement par l'absence de staging ou de sauvegarde/restauration, conformément à la décision du propriétaire; cette décision devra rester visible comme risque accepté. L'absence de Buyer/OIDC, checkout public, PSP et fiscalisation limite les parcours possibles et bloque les usages qui en dépendent. Ce document ne déclenche pas le déploiement.

## 5. Risques et suite tracée

### Tranche C8 — corrélation HTTP et observabilité de base

La tranche de readiness ajoutée après la baseline expose `X-Request-Id` et `X-Correlation-Id` sur chaque requête HTTP. Les identifiants UUID entrants valides sont conservés; les valeurs arbitraires sont rejetées et remplacées par des identifiants générés par le backend. Un événement JSON `http.request.completed` est écrit à la fin de chaque requête avec méthode, route, statut, durée et corrélation. Les query strings, corps de requête, en-têtes d'authentification et payloads métier ne sont pas journalisés. Cette instrumentation est un contrat de logs stdout destiné à être collecté par l'environnement d'exécution; elle ne constitue pas encore une métrique persistée, une alerte ou une preuve d'observabilité de production.

### Tranche C8 — smoke de disponibilité HTTP

La CI exécute désormais une baseline bornée de 50 workers virtuels pendant 10 secondes sur `/api/v1/health/live`, avec échec si une erreur réseau survient, si le taux HTTP 5xx atteint 1 %, ou si le p95 dépasse 400 ms. Cette mesure vérifie uniquement la disponibilité et le coût minimal de la surface health dans le runner CI; elle ne remplace pas une campagne de charge métier sur staging, ne prouve pas les objectifs p95 des lectures/écritures métier et ne constitue pas une preuve RPO/RTO.

### Tranche C8 — préflight opérationnel du stockage documentaire

La CI exécute aussi un préflight S3-compatible isolé : création temporaire d’un bucket dédié, écriture d’un objet de probe hors préfixe métier, lecture, vérification de la taille, du hash SHA-256 et des métadonnées, puis suppression de l’objet et du bucket. La commande `documents:storage:preflight` peut être exécutée contre un bucket existant en staging/production sans créer de bucket (`DOCUMENT_S3_EPHEMERAL` absent ou `false`); elle ne journalise aucun secret et échoue fermement si la configuration ou le round-trip sont invalides. Ce contrôle prouve l’accessibilité et l’intégrité du chemin configuré, mais pas la durabilité fournisseur, la rétention, les sauvegardes externes ou un RPO/RTO réel.

### Tranche C8 — drill synthétique de récupération objet

La suite d’intégration S3-compatible couvre désormais un round-trip de récupération : lecture vérifiée et capture des octets, suppression de l’objet, constat d’indisponibilité, restauration de l’objet avec métadonnées SHA-256, puis lecture complète avec vérification de taille, checksum S3 et hash de contenu. Ce drill est exécuté sur le stockage éphémère isolé de la CI. Il prouve le contrat d’intégrité de l’adaptateur et le chemin de restauration synthétique; il ne prouve ni la durabilité d’un bucket de production, ni sa rétention, ni un RPO/RTO réel.

Issue [#228](https://github.com/jupi-z/Monarque-Connect/issues/228) suit les écarts techniques et d'exploitation : BUYER/OIDC et commande publique; runtime agent; stockage durable et restauration; observabilité; charge métier; fiscalité, PSP et rapprochement applicables. L'absence de staging et de restauration est suivie comme risque différé accepté pour un pilote limité, et non comme préalable absolu de déploiement. Aucun de ces éléments n'est déclaré techniquement résolu par cette décision.

**Décision C8 :** la validation et la passation sont produites; C8 reste `INCOMPLETE` au sens strict de Docs/107, car G-03, G-05, G-07T, G-09, G-10 et G-14 sont `PARTIAL`. La finalisation de C8 exige soit la livraison/test des critères techniques applicables, soit un arbitrage normatif explicite qui les requalifie sans masquer une fonctionnalité absente. Cette clôture ne démarre aucune phase ultérieure.
