# C8 — Passation backend vers frontend pilote

**Version de travail :** 18/11/2026

**État :** `READY_FOR_FRONTEND_IMPLEMENTATION_WITH_LIMITS` — inventaire et validation C8 consignés dans [Docs/151](151_C8_RELEASE_INTEGRATION_PROOF.md). La connexion à des entreprises pilotes réelles reste conditionnée aux gates opérationnels indiqués ci-dessous.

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

La création d'organisation attribue le plan CONNECT actif sans échéance, selon le code actuel. Le Core expose également des overrides d'entitlements Monarque Connect à durée bornée, appliqués par un administrateur plateforme et auditables. Cette capacité peut servir à accorder manuellement des modules supplémentaires pour une fenêtre de 90 jours, sous réserve de fixer les modules et limites par participant et de vérifier le résultat via `/capabilities`, `/modules` et `/quotas`.

Ce n'est pas un workflow de « trial » commercial autonome : aucun endpoint public ne crée une souscription OPERATIONS/BUSINESS gratuite de 90 jours; aucun mécanisme ne convertit automatiquement le participant en payant. Pour respecter l'engagement du pilote, ne créer aucun checkout ni paiement, documenter les dates d'expiration des overrides, et retirer/renouveler les droits par décision explicite d'un administrateur. L'activation et la révocation doivent être vérifiées par les permissions et l'audit existants.

Le pilote n'est prêt que si cette procédure manuelle est répétée d'abord en environnement synthétique et si les limites de chaque entreprise sont décidées. Le frontend ne doit jamais permettre à un participant de s'accorder un plan ou une prolongation.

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

### Staging

`staging` est décrit comme environnement cible dans les documents d'architecture, mais aucun endpoint, secret, déploiement, fournisseur de stockage durable, observabilité de production ou test de restauration d'un staging réel n'est prouvé dans cette passation. Les valeurs de `.env.example` sont des exemples seulement. Un responsable doit fournir et valider l'environnement, ses secrets, les sauvegardes et les contrôles d'accès avant toute recette staging.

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
- **Pilote encadré :** exige un staging privé configuré, une procédure d'activation/révocation des overrides temporaires, sauvegarde/restauration éprouvée, supervision, responsables de support, validation des données et acceptation explicite des fonctions indisponibles.
- **Ouverture commerciale générale :** NO-GO tant que PSP/rapprochement, fiscalité/homologation applicable, stockage et récupération de production, sécurité/opérations et contrôles réglementaires pertinents ne sont pas validés.

Ce dossier n'autorise aucun déploiement, paiement, offre nouvelle ou conversion automatique.
