# Matrice d'acceptation exécutable — Core Connect × ZAMUREK

**Statut à la création : tous les scénarios inter-produits ci-dessous sont `NOT_RUN` tant qu'une preuve réelle du scénario exact n'est pas jointe**. Les clôtures historiques de phases Network C1/C7/C9 ne sont pas des tests E2E de ZAMUREK. Voir [le plan](CODEX_ZAMUREK_CONNECT_EXECUTION_HANDOFF.md). Ne pas réduire les [43 capacités V1 ZAMUREK](https://github.com/jupi-z/ZAMUREK/blob/docs/adr0025-commerce-first-gated-pilot-20261122/spec/v1/capabilities.json).

## Fixtures et conditions

- Organismes synthétiques **A** (marchand ZAMUREK-only avec `CONNECT` gratuit), **B** (Connect BUSINESS seul), **C** (double souscription explicite), **D** (CONNECT gratuit sans ZAMUREK), établissements A1/A2/A3/B1, STAFF propriétaire A, caissier A, opérateur B, BUYER sans membership. Aucun compte/numéro/téléphone réel.
- Capacités Connect de référence selon l'ADR du 05/12/2026 : CONNECT 2 membres/1 établissement, OPERATIONS 3/1, BUSINESS 8/3, ENTERPRISE 20/5. Ces limites sont désormais documentées comme capacités configurées ; pour le multi-produit, appliquer le maximum des capacités effectives sans additionner les quotas. Les capacités d'établissement/terminaux propres aux forfaits ZAMUREK doivent être lues dans son ADR-0029 courant et ne doivent pas être inventées depuis cette matrice.
- Figer dans les résultats SHA de chaque dépôt, schema Prisma/migration, OpenAPI, profil appareils, date, commande/CI URL, environnement, fixtures, `PASS|FAIL|BLOCKED|NOT_RUN|EXTERNAL_PENDING`.

| ID | Parcours à tester | Résultat obligatoire / négatifs | Où et gate |
|---|---|---|---|
| **ID-01** | Nouveau marchand arrive depuis ZAMUREK, crée user/org, active catalogue+Network autorisés | **1 seul** `userId`, **1 seul** `organizationId`, plan CONNECT à 0 USD ; retry/concurrence ne duplique aucun tenant, subscription ni événement | Core onboarding G2 |
| **ID-02** | Entreprise déjà Connect s'ouvre à ZAMUREK puis revient à Connect | Même user/org/profil, pas nouvelle inscription/membership implicite ; aucune app ne force l'autre interface | Core+apps G2/G5 |
| **ID-03** | Deux individus distincts ont le même e-mail/alias externe ou se présentent avec jeton d'un autre client | Jamais de fusion par e-mail ni usurpation ; mapping fédération uniquement `issuer+subject` validé ; tokens expirés/révoqués refusés | Auth B-01 G2/G5 |
| **ID-04** | ZAMUREK seul consulte son entitlement et tente CRM/PURCHASES/PROJECTS et inventaire admin Connect | Refus 403/404 sans fuite ; CONNECT Network autorisé selon ses règles ; un `productCode` modifié par client ne contourne aucun droit | C1/G2/G3 |
| **TEN-01** | A est CONNECT gratuit + plan ZAMUREK avec plafond >1 établissement ; créer A2/A3 | Garde-fou Connect gratuit ne bloque pas la capacité ZAM autorisée ; ne débloque pas automatiquement la capacité de services Connect au-delà de son contrat | [#259](https://github.com/jupi-z/Monarque-Connect/issues/259), G1 |
| **TEN-02** | Inviter membres A#2…A#6 et plus selon quota Z, plusieurs caissiers, essais concurrents | La capacité Z ne subit pas blocage par cinq membres CONNECT ; impossible d'obtenir six **sièges de messagerie CONNECT** sans politique explicite ; aucune surconsommation en concurrence | [#259](https://github.com/jupi-z/Monarque-Connect/issues/259), G1 |
| **TEN-03** | Suspension/downgrade Z seul, suspension CONNECT, suppression temporaire de droits | Recalcul sans addition de deux quotas ; aucun effacement silencieux de memberships/établissements ni disparition de données ; interdiction de nouvel usage hors quota ; suspension globale de sécurité prioritaire | G1/G2 |
| **NET-01** | Profil Network initial marchand A ; publication puis révocation | **Privé par défaut** ; publication opt-in allowlistée, retrait effectif, aucun stock privé, PII, facture ou prix confidentiel exposé | Network G3/G4 |
| **NET-02** | A navigue les entreprises, catégories, catalogue public et profils depuis écran ZAMUREK | SDK/app ZAMUREK utilise Core, filtres/pagination/ratelimit, états 401/403, aucun passage obligé par app Connect ; 2 tenants isolés | Network G3/G4 |
| **NET-03** | A demande connexion à B, B accepte, inquiries autorisées, refus/blocage | Relation `ACCEPTED`, droit/visibility/trust validés à chaque commande, idempotence, anti-abus ; aucune requête privée non autorisée | Network G3/G4 |
| **NET-04** | Conversation A-B après connexion acceptée, puis trust expiré, blocage ou retrait de droits | Envoi autorisé seulement à émetteur `VERIFIED` valide avec relation autorisée ; retour 403 sans envoi si vérification expirée/relation bloquée ; conservation lecture historique selon policy | Messaging G3/G4 |
| **NET-05** | Caissier ZAMUREK, BUYER, autre organisation et opérateur malveillant tentent lire messages de A/B | Aucun accès via seul rôle STAFF d'un autre tenant, aucune fuite de conversations/participants/audits ; BUYER jamais admis au Network comme STAFF | Network G3/G4 |
| **APP-01** | Marchand ZAMUREK active accès facultatif à app Connect | Il réutilise identité et organisation, ne crée ni utilisateur ni abonnement ; autorisation revalidée par Core. **Si pas de SSO réel testé, statut BLOCKED, pas PASS** | App/SSO G5 |
| **POS-01** | Vente CASH Z-only avec stock, sans abonnement Connect BUSINESS, sans Inventory admin | Flux idempotent commande+Invoice/PaymentRecord/CashMovement/stock/outbox canonique ; aucun `INVENTORY` général requis pour consommation POS autorisée ; aucun droit transfert/réconciliation non autorisé | [#254](https://github.com/jupi-z/Monarque-Connect/issues/254), G6 |
| **BUY-01** | BUYER numérique commande en ligne et stock partagé avec POS | Identité acheteur non STAFF ; e-mail vérifié ; prix/FX/stock et ownership côté serveur ; commande mono-vendeur, doubles validations résistantes à concurrence. **Ne pas marquer PASS tant que checkout BUYER non livré** | [#228](https://github.com/jupi-z/Monarque-Connect/issues/228), G6 |
| **BILL-01** | Lecture des prix et versions de plan des deux produits | Connect : **0/25/55/150 USD/mois**, annuel à 12 mensualités, sans remise. ZAMUREK ADR-0029 : cible **19/39/79 USD/mois**, commissions numériques **3/2/1 %** ; `PENDING`, non activée/non commercialisable. Aucun paiement, contrat ou commission réelle ne doit être créé par ce test. | G7 |
| **BILL-02** | Suspension Z puis Connect, upgrade/downgrade et même organisation sur deux produits | Entitlements isolés, historique conservé, pas de double prélèvement/facture SaaS/commerce, pas d'override qui ouvre droits payants | G7 |
| **BUND-01** | Tentative d'acquisition d'un bundle Connect × ZAMUREK ou `ALL_ACCESS` | Le plan ZAMUREK Croissance à 79 USD et sa commission cible ne sont pas un bundle. Aucun bundle Connect × ZAMUREK ni droit `ALL_ACCESS` actif ou publié sans décision distincte ; ne pas accorder de droit futur produit ou d'IA illimitée. | [#258](https://github.com/jupi-z/Monarque-Connect/issues/258), G8 |
| **OPS-01** | Trafic simultané catalogue public B2C / découverte B2B / POS / Messaging | Benchmark p95/5xx et usage CPU/DB/files, quotas/rate limits, isolation de file/worker ; mesures sur vrai Core ; **aucun chiffre de capacité sans preuve** | G9 |
| **OPS-02** | Sauvegarde hors hôte, suppression contrôlée de fixture, restauration vérifiée et vérification de confidentialité | Copies hors VPS, restauration réelle sur environnement distinct, intégrité et scope des données/événements, preuve d'exécution, procédures d'incident | G9 |
| **LEGAL-01** | Documents commerciaux/transactions en RDC, fiscalité, paiement SaaS et consentement commercial | Validation par responsable légal/technique sur ce qui est effectivement déployé ; jamais de fiscalité DGI, PSP ou conversion CDF présumée conforme | Gate commercial G9 |
| **REL-01** | PR/CI/backend/apps et go/no-go | CI requise réellement terminée, builds Android/Windows réels, appareils et printer si promis, OpenAPI et tests inter-tenants ; preuve légale/économique ; **NOT_RUN/BLOCKED ne valent pas PASS** | G9 |

## Tests complémentaires critiques

- Assurer des chemins HTTP non autorisés qui tentent **productCode différent**, **establishmentId d'une autre entreprise**, **actor BUYER à la place de STAFF**, **idempotencyKey réutilisée différemment** et **révocation d'accès** pendant l'opération.
- Les prix d'abonnement ne doivent pas être assimilés aux prix produits : le prix source USD des ventes ZAMUREK et la conversion CDF utilisent leurs propres snapshots Core ; le commerce ne facture pas une commande SaaS au travers du ledger du marchand.
- Le rapport de chaque PR doit indiquer `gate IDs`, tests passés, tests non exécutés, risques, logs et liens de preuves ; un test de DTO/mock ne ferme jamais un flux E2E réel.
- Le nombre de sièges Network gratuits **n'est pas nécessairement** le nombre de caissiers ZAMUREK : cette séparation doit être arbitrée et prouvée, pas implicitement doublée.
- La migration d'identité future avec OIDC ne doit pas être nécessaire pour **consommer les API Network dans l'app ZAMUREK** si la session Core actuelle est suffisante et autorisée.

## Livrable de chaque PR

```text
Lot : G# | test IDs couverts : ...
Core SHA : ... | ZAMUREK SHA : ... | OpenAPI SHA : ...
Commandes/tests réels + sorties : ...
CI URL/status : ...
PASS : ... | FAIL : ... | BLOCKED : ... | NOT_RUN : ... | EXTERNAL_PENDING : ...
Données synthétiques/isolement : ...
Migration/version rétrocompatible : ...
Risque restant / prochaine dépendance : ...
```

**Ne pas attribuer `PASS` à une ligne de cette matrice au seul motif de sa présence.**
