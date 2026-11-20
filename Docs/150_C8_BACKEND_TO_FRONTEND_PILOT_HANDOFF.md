# C8 — Passation backend vers frontend pilote

**Version de travail :** 18/11/2026

**État :** `READY_FOR_FRONTEND_IMPLEMENTATION_WITH_LIMITS` — inventaire et validation C8 consignés dans [Docs/151](151_C8_RELEASE_INTEGRATION_PROOF.md). Décision du propriétaire du 18/11/2026 : un pilote limité peut utiliser un seul environnement, sans staging distinct; l'absence de sauvegarde/restauration opérationnelle ne bloque pas à elle seule son déploiement. Ce choix accepte un risque de perte de données et ne constitue pas une preuve de récupération.

**Référence OpenAPI canonique :** [`openapi/openapi.yaml`](../openapi/openapi.yaml), API `0.2.0`, préfixe `/api/v1`.

**Contrat merchant filtré :** [`contracts/phase10a5-c7-merchant.openapi.yaml`](../contracts/phase10a5-c7-merchant.openapi.yaml), version `1.0.0`.
**Preuves C7 conservées :** [Docs/142](142_C7_CLOSURE_EVIDENCE.md).

Ce dossier décrit les interfaces réellement présentes. Il ne constitue ni une spécification de produit complète, ni une preuve de déploiement staging/production.

## 1. Contrats et authentification

- L'OpenAPI canonique définit le contrat versionné des endpoints Core. Le contrat merchant est une allowlist générée depuis l'OpenAPI; il ne crée ni nouvelle route ni moteur parallèle.
- Les endpoints métier staff utilisent le JWT historique Bearer et les permissions vérifiées côté serveur. OIDC/Monarque Auth n'est pas intégré.
- Flux disponibles : `POST /api/v1/auth/register`, `POST /api/v1/auth/login`, `POST /api/v1/auth/refresh`, `POST /api/v1/auth/logout`, `POST /api/v1/auth/password/change`, `GET /api/v1/auth/me`.
- Une réponse d'authentification ne donne pas à elle seule de droits métier : le serveur applique membership, permissions, organisation, établissement, produit et entitlements.
- Les erreurs sont décrites par les réponses OpenAPI existantes; les clients doivent traiter les codes et formats du contrat au lieu de supposer qu'un identifiant fourni par le navigateur autorise l'accès.

## 2. Organisations, établissements et permissions

Parcours disponibles :

1. Enregistrer ou connecter un utilisateur.
2. Lister ses organisations (`GET /api/v1/organizations`), créer une organisation (`POST /api/v1/organizations`) ou lire une organisation à laquelle il a accès.
3. Lister/créer des établissements sous `/organizations/{organizationId}/establishments`.
4. Lire `/organizations/{organizationId}/capabilities`, `/modules` et `/quotas` pour afficher les droits effectifs renvoyés par le serveur.
5. Utiliser les endpoints métier avec l'identifiant d'établissement seulement lorsque le contrat l'exige; chaque opération refait ses vérifications côté serveur.

Le client ne doit pas calculer ou mettre en cache les permissions comme source d'autorité. Un changement de rôle, d'abonnement, de suspension ou de scope peut rendre une action précédente invalide.

## 3. Forfaits et limites réellement seedés

Les valeurs ci-dessous sont les droits de plan seedés dans `prisma/seed.ts`. Les droits effectifs dépendent aussi de la version active, de l'état de l'organisation, des overrides et des règles serveur.

| Plan | Modules inclus | Limites seedées |
|---|---|---|
| CONNECT | Réseau (`NETWORK_PROFILE`, `NETWORK_TRUST`, `NETWORK_DISCOVERY`, `NETWORK_CONNECTIONS`, `NETWORK_INQUIRIES`, `MESSAGING`) et `CATALOG` | 5 utilisateurs, 1 établissement |
| OPERATIONS | CONNECT + `CRM`, `SALES`, `EXPENSES`, `DOCUMENTS`, `INTELLIGENCE_BASIC` | 15 utilisateurs, 3 établissements |
| BUSINESS | OPERATIONS + `PURCHASES`, `INVENTORY`, `CASH`, `PROJECTS` | 50 utilisateurs, 10 établissements |
| ENTERPRISE | BUSINESS avec la gouvernance configurable prévue par le plan | 500 utilisateurs, 100 établissements |

Les versions FairScale USD seedées comportent des établissements inclus par tarif : CONNECT 1, OPERATIONS 1, BUSINESS 3; des extensions tarifaires existent. Ces valeurs commerciales sont distinctes des plafonds `MAX_ESTABLISHMENTS` du plan. Le frontend doit afficher la capacité/limite issue de l'API Billing/entitlements plutôt que déduire une capacité du prix seul.

Le tarif USD seedé et le checkout Billing ne sont pas utilisés par le programme gratuit de 90 jours. Ne pas afficher un moyen de paiement ou convertir automatiquement un participant au terme du pilote.

## 4. Inventaire fonctionnel API utilisable

Les chemins et schémas complets restent ceux de l'OpenAPI canonique et du contrat merchant. Principaux groupes présents :

- **Catalogue et prix :** articles, offres, variantes, politiques versionnées, devis de pricing, contexte fiscal paramétré, FX publié sous privilège plateforme.
- **CRM :** leads et opportunités.
- **Sales :** devis commerciaux, commandes, confirmation/annulation, factures internes et paiements enregistrés selon les permissions.
- **Dépenses :** création, consultation, enregistrement et annulation contrôlée.
- **Achats :** fournisseurs/RFQ, commandes d'achat, réceptions et confirmation.
- **Inventaire :** soldes paginés, mouvements, transferts et réconciliation; les écritures sont pilotées côté serveur.
- **Caisse/POS :** comptes de caisse, mouvements compensatoires, transferts, terminaux, sessions, confirmation de vente CASH et remboursement total selon contrat.
- **Documents :** métadonnées, téléversement contrôlé, complétion, téléchargement autorisé, liens et révocation; le stockage CI synthétique ne prouve pas le stockage de production.
- **Projets :** projets, transitions et tâches, soumis aux permissions/entitlements.
- **Réseau B2B :** profils, découverte, confiance, demandes de connexion, inquiries et conversations selon visibilité et droits.
- **Intelligence :** tableaux de bord, métriques et alertes déterministes disponibles dans le Core; aucun fournisseur IA/LLM ou runtime d'agent n'est configuré.
- **Catalogue public :** lectures publiques d'offres explicitement publiées à une portée établissement/produit; ce n'est pas un checkout ni une API de réservation.

Le préfixe public actuel inclut `/api/v1/public/v1/...`; conserver le chemin déclaré dans OpenAPI jusqu'à une évolution de contrat explicite. Le curseur public est signé et scoped selon les preuves C7. La limitation distribuée par IP/gateway n'est pas prouvée; ne pas exposer un catalogue public à fort trafic sans contrôle de débit opérationnel.

## 5. Parcours frontend prioritaires

Ordre conseillé pour un frontend pilote encadré :

1. Authentification et profil utilisateur.
2. Sélecteur d'organisation/établissement, memberships et affichage des droits effectifs.
3. Parcours CONNECT : profil réseau, catalogue, discovery et inquiry.
4. Parcours OPERATIONS : CRM, devis, commandes, factures internes, dépenses et documents selon permissions.
5. Parcours BUSINESS : achats, inventaire, caisse/POS CASH, projets, tâches et réconciliation selon permissions.
6. Écrans d'erreur 401/403/404/409, pagination, idempotence, limites et suspension.

Le POS CASH correspond au contrat livré; paiements électroniques, acheteur authentifié, commande publique et réservation/slots ne sont pas livrés. Une facture interne n'est pas un document fiscal officiel.

## 6. Pilote gratuit de 90 jours

La création d'organisation attribue CONNECT par défaut. Ce comportement est conservé pour l'inscription ordinaire; il ne constitue pas le provisioning des entreprises pilotes. Les overrides de modules existants ne suffisent pas à accorder ENTERPRISE, car ils ne changent ni le plan ni les capacités `MAX_USERS` et `MAX_ESTABLISHMENTS`.

Le provisioning pilote dédié est une commande de Control Plane réservée aux administrateurs plateforme : `POST /api/v1/platform/organizations/{organizationId}/pilot-access`, avec `Idempotency-Key` et un motif. Elle remplace une souscription CONNECT gratuite active par une souscription ENTERPRISE `TRIALING` de 90 jours, puis planifie le retour au plan CONNECT gratuit à la date exacte d'expiration. Elle est auditée, idempotente, limitée à un grant par organisation/produit et ne crée aucun `BillingSubscriptionTerm`, checkout, paiement ou conversion payante.

La commande refuse les organisations inactives, les abonnements non-CONNECT, les historiques Billing, et les overrides `ALLOW` ou `LIMIT_OVERRIDE` qui dépasseraient le terme du pilote. Les nouvelles dérogations `ALLOW`/`LIMIT_OVERRIDE` ne peuvent pas prolonger les droits au-delà de ce terme. Une commande plateforme distincte permet la révocation anticipée et le retour immédiat à CONNECT. Les suspensions globales restent prioritaires; le retour à CONNECT ne supprime ni utilisateurs, ni établissements, ni données excédant les quotas réduits. Les créations qui dépassent les limites CONNECT seront refusées après l'expiration.

La consultation des droits côté client demeure exclusivement `/capabilities`, `/modules` et `/quotas`; le frontend ne peut ni choisir un plan, ni lancer, prolonger ou révoquer un grant pilote. Avant tout grant sur une vraie entreprise, vérifier l'organisation et le résultat effectif sur ces projections avec l'administrateur. Aucun moyen de paiement ne doit être demandé aux participants.

## 7. Données synthétiques

Utiliser exclusivement les fixtures/tests existants ou des données fabriquées sans PII réelle :

- deux utilisateurs STAFF et au moins deux organisations;
- deux établissements dans une organisation et un établissement distinct dans l'autre;
- memberships avec rôles/scopes différents, plus un compte utilisateur sans membership;
- catalogue publié/non publié, offres actives/inactives et devis versionnés;
- un scénario CRM, devis → commande → facture interne;
- dépenses, fournisseurs, commandes d'achat, réception et mouvements d'inventaire;
- compte de caisse, terminal, session, vente CASH synthétique (y compris monnaie), remboursement et session de clôture;
- document synthétique stocké dans l'adaptateur de test avec checksum;
- organisations avec CONNECT, OPERATIONS, BUSINESS, overrides expirés et suspension, sans utiliser d'entreprise pilote réelle.

Chaque scénario de sécurité doit vérifier refus inter-tenant, établissement étranger, module absent et replay idempotent. Ne pas importer de données client dans la CI.

## 8. Configuration développeur et staging

### Local

- Node.js `>=24 <25` (voir `package.json`).
- Copier `.env.example` vers un fichier local non versionné; générer des clés/valeurs de développement uniques et conserver toutes les valeurs secrètes hors Git.
- Fournir PostgreSQL local et un stockage S3-compatible synthétique si les tests Documents sont exécutés; configurer `DATABASE_URL`, paramètres JWT et `DOCUMENT_*` selon `.env.example`.
- Installer avec `npm ci`, générer Prisma, appliquer migrations, lancer `npm run start:dev`. Les scripts `test:unit`, `test:integration` et `test:e2e` utilisent des configurations et bases séparées; suivre `vitest.*.config.ts`.
- Ne jamais connecter un test ou un outil de développement à une base de production.

### Environnement pilote unique

Aucun staging distinct n'est requis pour commencer le frontend ou pour un premier déploiement pilote limité. Le choix approuvé est d'utiliser un seul environnement de déploiement pour éprouver Connect en conditions réelles, lorsque l'exploitant le mettra à disposition. Aucun environnement réel, secret, stockage durable ni mécanisme opérationnel de sauvegarde/restauration n'est attesté par ce dossier; les valeurs de `.env.example` sont des exemples uniquement.

La configuration et les essais de sauvegarde/restauration restent importants, mais sont différés selon les ressources disponibles et ne constituent pas un blocage absolu du déploiement pilote. Tant qu'ils ne sont pas exécutés sur l'environnement concerné, la récupération des données et documents est `NOT_VERIFIED`; aucune garantie RPO/RTO ne doit être annoncée. La décision d'avancer sans ces preuves accepte explicitement le risque de perte irréversible de données. Les secrets restent hors Git et les contrôles d'accès applicables au périmètre pilote restent obligatoires.

## 9. Capacités non livrées et gates

- Monarque Auth/OIDC runtime, authentification BUYER et runtime AGENT/LLM : non configurés.
- Checkout public, réservations/créneaux et commande web : non livrés.
- PSP live ou sandbox approuvé : non configuré.
- Fiscalité officielle/homologation, impression physique : non validées.
- Stockage documentaire durable, résidence/rétention et restauration d'infrastructure réelle : à configurer et prouver hors CI.
- Staging, observabilité opérationnelle, rate limiting distribué et validation de charge métier représentative : non démontrés.
- RPO ≤ 15 minutes et RTO ≤ 4 heures : objectifs d'ingénierie, pas des garanties prouvées.

## 10. Seuils de préparation

- **Readiness technique :** contrats, code et CI peuvent soutenir l'implémentation d'un frontend sur les API livrées, dans leurs limites documentées.
- **Pilote limité :** peut démarrer dans un environnement unique sans staging distinct. La sauvegarde/restauration n'est pas un préalable absolu au déploiement selon la décision du propriétaire; elle reste `NOT_VERIFIED` jusqu'à un essai réel et le risque de perte de données est accepté. Les droits temporaires doivent être attribués/révoqués par un administrateur, les parcours utilisés doivent correspondre aux fonctions réellement livrées, et les fonctions indisponibles doivent être acceptées explicitement.
- **Ouverture commerciale générale :** elle reste soumise aux gates PSP/rapprochement, fiscalité/homologation applicable, stockage requis par les fonctions effectivement vendues, sécurité et contrôles réglementaires. Une preuve de sauvegarde/restauration n'est pas un bloqueur absolu de déploiement selon la décision du propriétaire; son absence reste un risque accepté et ne permet aucune garantie de récupération.

Ce dossier ne déclenche aucun déploiement et n'autorise ni paiement ni conversion automatique. Il documente la décision d'exploitation du propriétaire; le déploiement reste une action séparée.
