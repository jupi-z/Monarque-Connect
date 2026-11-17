# Monarque Connect

Monarque Connect est un **Business Operating Network** conçu pour aider les entreprises à structurer leurs opérations, développer leurs relations B2B et exploiter progressivement leurs données pour mieux décider.

Le produit combine dans un même écosystème un **réseau économique entre entreprises**, un **Business OS opérationnel**, une **couche d’intelligence** et un **Control Plane SaaS**. Le backend est autonome et **100 % API-first** : les interfaces Web, mobile ou administrateur sont des clients séparés et remplaçables.

> **État du projet au 18 novembre 2026**
> Les phases et lots sont suivis dans [Docs/21](Docs/21_EXECUTION_ROADMAP.md) et leurs preuves dédiées. C0–C7 sont clôturés techniquement selon leurs rapports; C8 est la suite planifiée. Les gates de production, paiements réels et conformité restent distincts et non déclarés satisfaits. Monarque Connect est un dépôt privé et propriétaire; Ameno Kizele Mwine déclare conserver personnellement les droits qu’il détient sur ses créations originales. Son identité, sa capacité et la chaîne des droits restent à vérifier hors dépôt. MonarQue Group S.A.S. est l’exploitant commercial envisagé; une licence exclusive d’exploitation nécessitera un contrat distinct, ses approbations sociales, une revue juridique et les signatures habilitées. Voir [Docs/143](Docs/143_ADR_040_PERSONAL_IP_AND_COMMERCIAL_LICENSE.md). L’accès au dépôt ne confère aucun droit de réutilisation. Les composants tiers restent soumis à leurs propres licences ([SBOM](sbom/npm-dependencies.cdx.json), [inventaire](Docs/146_THIRD_PARTY_COMPONENTS_AND_SBOM.md)). Les modules décrits ci-dessous peuvent représenter une cible, pas une garantie de disponibilité complète.

## Pourquoi Monarque Connect ?

Beaucoup d’entreprises utilisent des outils isolés pour gérer leurs prospects, ventes, achats, stock, dépenses, documents et communications avec leurs partenaires. Les données restent dispersées, les processus sont difficiles à suivre et les relations B2B restent largement déconnectées du système de gestion interne.

Monarque Connect vise à créer une continuité :

~~~text
Découverte B2B
    ↓
Demande commerciale
    ↓
CRM / Opportunité
    ↓
Devis → Commande → Facture → Encaissement
    ↓
Historique opérationnel structuré
    ↓
KPI → Alertes → Prévisions → Recommandations
~~~

La même logique s’applique aux achats :

~~~text
Besoin
  ↓
RFQ fournisseur
  ↓
Commande fournisseur
  ↓
Réception
  ↓
Stock
  ↓
Données exploitables par l’entreprise
~~~

## Les quatre piliers

### 1. Monarque Network

La couche réseau permet aux entreprises de devenir visibles et d’interagir entre elles.

Fonctions prévues :
- profil public d’entreprise ;
- vérification et signaux de confiance publiables ;
- catalogue public de produits et services ;
- découverte d’entreprises ;
- connexions B2B ;
- demandes commerciales ;
- sourcing et RFQ vers des partenaires ;
- messagerie inter-entreprises.

Une interaction réseau peut alimenter directement le CRM et devenir une véritable opportunité commerciale.

### 2. Monarque Business OS

Le Business OS couvre les opérations quotidiennes de l’entreprise.

Périmètre MVP :
- organisations et établissements ;
- utilisateurs, rôles et permissions ;
- clients et fournisseurs ;
- catalogue produits/services ;
- CRM ;
- devis et commandes clients ;
- factures et encaissements constatés ;
- achats et demandes de prix ;
- stock simple ;
- dépenses et caisse ;
- projets légers ;
- documents et pièces métier.

Monarque Connect n’essaie pas de reproduire tout un ERP généraliste dès le départ. Les domaines lourds comme la comptabilité statutaire complète, la paie, le MRP ou la fiscalité automatisée restent hors MVP.

### 3. Monarque Intelligence

Monarque Intelligence transforme les données structurées du système en information exploitable.

La progression cible est :

~~~text
Facts
  → Metrics
  → Rules
  → Predictions
  → Recommendations
  → Agent Proposals
  → Authorized Actions
~~~

Le système commence par des KPI et alertes déterministes, puis pourra introduire progressivement des fonctions probabilistes : prévisions, résumés, détection d’anomalies, recommandations ou assistance conversationnelle.

L’architecture est **AI-native mais pas AI-dependent** : un modèle ne devient jamais la source de vérité d’un paiement, d’un stock, d’une facture, d’une permission ou d’un autre état transactionnel.

### 4. Monarque Control Plane

Le Control Plane permet d’exploiter Monarque Connect comme plateforme SaaS.

Il gère notamment :
- tenants ;
- types d’entreprise ;
- plans ;
- modules ;
- entitlements ;
- quotas ;
- statut et suspension d’une organisation ;
- vérification des entreprises ;
- opérations de support ;
- audit plateforme.

Les droits plateforme sont séparés des droits internes aux entreprises clientes.

## Entreprises ciblées

Monarque Connect est conçu pour rester générique au niveau du Core tout en adaptant l’expérience et les modules proposés au profil de l’entreprise.

Les premiers profils prévus sont :
- **prestataires de services** ;
- **commerce et distribution** ;
- **fournisseurs miniers / B2B** ;
- **petite industrie** ;
- **autres entreprises** via une configuration générique.

Le type d’entreprise sert de **preset initial**, pas de règle rigide. Une organisation peut ensuite activer les capacités auxquelles son plan lui donne droit.

Les entreprises multi-agences utilisent le même modèle grâce aux **établissements** et aux scopes d’accès associés.

## Modèle fonctionnel

La disponibilité d’une fonctionnalité suit plusieurs couches distinctes :

~~~text
Organization
  → Business Type Preset
  → Plan
  → Effective Entitlements
  → Module Activation
  → Establishments
  → Membership
  → Role / Permission
  → Establishment Scope
~~~

Cette séparation évite de créer une variante différente de Monarque Connect pour chaque secteur ou chaque offre commerciale.

## Architecture générale

Monarque Connect utilise un **monolithe modulaire API-first**.

~~~text
Clients
Web / Admin / Mobile / Integrations
                 │
                 ▼
            REST / HTTPS
                 │
                 ▼
        Monarque Connect API
          NestJS / TypeScript
                 │
        ┌────────┴────────┐
        ▼                 ▼
   PostgreSQL       Object Storage
        │
        ▼
 Transactional Outbox
        │
        ▼
      Event Fabric
        │
   ┌────┴───────────────┐
   ▼                    ▼
Metrics / Alerts   Knowledge Projections
   └────────┬───────────┘
            ▼
    Intelligence Engine
            ▼
        AI Gateway
            ▼
     Model Providers
            ▼
     Agent Proposals
            ▼
 Authorized Core Commands
~~~

Le **Core déterministe** reste souverain. Toute action future provenant d’une IA ou d’un agent doit repasser par les mêmes commandes, permissions, entitlements et invariants que les actions humaines.

## API-first

Le backend constitue un produit autonome.

Il doit pouvoir être :
- installé ;
- lancé ;
- testé ;
- administré ;
- intégré ;

sans dépendre d’une interface graphique officielle.

Les clients consomment l’API sous /api/v1 et utilisent le contrat OpenAPI comme référence. Ils ne doivent jamais accéder directement à PostgreSQL ou au stockage objet.

## AI-Native Foundation

L’architecture prépare l’intelligence dès les couches basses :

~~~text
Deterministic Core
      ↓
Event Fabric
      ↓
Knowledge Layer
      ↓
Intelligence Engine
      ↓
Agent Runtime
~~~

La fondation prévoit notamment :
- Domain Events versionnés ;
- transactional outbox ;
- provenance des données ;
- classification de sensibilité ;
- correlation / causation IDs ;
- consumers idempotents ;
- AI Gateway indépendant des fournisseurs ;
- politiques tenant pour l’usage futur de l’IA ;
- confirmation humaine pour les actions à fort impact.

Aucun fournisseur IA, vector database ou agent généraliste n’est nécessaire pour construire le Core.

## Stack backend

| Domaine | Technologie |
|---|---|
| Runtime | Node.js 24 |
| Langage | TypeScript strict |
| Framework | NestJS 12 |
| Base de données | PostgreSQL 17 |
| ORM | Prisma 7 |
| API | REST JSON / OpenAPI 3.1 |
| Auth cible | Argon2id + JWT asymétrique + refresh opaque rotatif |
| Stockage cible | S3-compatible |
| Tests | Vitest + Supertest |
| Conteneurs | Docker |
| CI | GitHub Actions |

Monarque Connect ne repose ni sur ERPNext ni sur Frappe.

## État d’implémentation

### Déjà en place

- structure NestJS ;
- configuration runtime validée au démarrage ;
- PostgreSQL 17 en environnement de développement et CI ;
- Prisma initialisé ;
- endpoints /api/v1/health/live et /api/v1/health/ready ;
- readiness réellement reliée à PostgreSQL ;
- CORS en allowlist ;
- contrat OpenAPI de surface ;
- contrats machine-readable pour Domain Events et propositions d’actions agentiques ;
- validation lint / typecheck / Prisma / OpenAPI / contrats / tests / build en CI ;
- documentation normative v1.2.
- enveloppe Domain Event versionnée et validée ;
- migrations PostgreSQL de l'outbox et des receipts ;
- preuve transactionnelle fact + event ;
- dispatcher versionné, consumer idempotent et worker avec retry/lease.

### Prochaines étapes

1. **Phase 1 — Identity & Tenancy — terminée**
   Auth, utilisateurs, organisations, types d’entreprise, établissements, memberships, invitations, RBAC et isolation multi-tenant.

2. **Phase 2 — Product Entitlements — terminée**
   Plans, modules, subscriptions, overrides d'entitlements, presets métier, quotas appliqués aux ressources, activations et endpoint capabilities. Les preuves de clôture sont dans `Docs/59_PHASE_2_CLOSURE_EVIDENCE.md`.

3. **Phase 3 — Référentiels — terminée**
   Business parties, catalogue métier et warehouses. Les preuves de clôture sont dans `Docs/62_PHASE_3_CLOSURE_EVIDENCE.md`.

4. **Phase 4 — CRM + Network entry — terminée**
   Leads, opportunités, profils publics, confiance, découverte, connexions et `NetworkInquiry → CRM` sont livrés et prouvés. Voir `Docs/70_PHASE_4_CLOSURE_EVIDENCE.md`.

Les phases ventes, achats, opérations, messagerie, FairScale et **10A Intelligence déterministe** sont clôturées sur leur périmètre documenté. Les validations externes de commercialisation FairScale 9.6 restent ouvertes. **C0 et C1 de la Phase 10A.5 sont acceptés et clos**; C1.1–C1.4 sont livrés avec preuves PR et CI post-fusion. C2 — Identity & Tenant Principals est autorisé et en cours; C3–C8 et les phases 10B, 11, 11.5 et 12 restent à réaliser et nécessitent leur autorisation et leurs gates. Lire [ADR-039](Docs/104_ADR_039_SHARED_COMMERCE_CORE_ZAMUREK.md), [phase 10A.5](Docs/105_PHASE_10A5_CONVERGENCE_EXECUTION_SPEC.md), [contrat C1](Docs/116_C1_PRODUCT_CATALOG_AND_ENTITLEMENTS_CONTRACT.md), [suivi C1](Docs/117_C1_EXECUTION_STATUS.md), [preuves C1](Docs/118_C1_CLOSURE_EVIDENCE.md), [contrat C2](Docs/119_C2_IDENTITY_TENANCY_CONTRACT.md), [suivi C2](Docs/120_C2_EXECUTION_STATUS.md), [roadmap](Docs/21_EXECUTION_ROADMAP.md).

## Démarrage local

### Prérequis

- Node.js 24 ;
- npm ;
- Docker avec Docker Compose.

### Installation

~~~bash
npm ci
cp .env.example .env
docker compose -f docker-compose.dev.yml up -d
npm run prisma:generate
npm run prisma:deploy
npm run start:dev
~~~

Le backend écoute par défaut sur :

~~~text
http://localhost:3000/api/v1
~~~

Vérifications :

~~~bash
curl http://localhost:3000/api/v1/health/live
curl http://localhost:3000/api/v1/health/ready
~~~

### Validation du projet

~~~bash
npm run lint
npm run typecheck
npm run prisma:validate
npm run prisma:generate
npm run prisma:deploy
npm run openapi:validate
npm run contracts:validate
npm test
npm run build
~~~

## Structure du dépôt

~~~text
.
├── Docs/          Documentation normative
├── contracts/     Contrats machine-readable
├── openapi/       Contrat HTTP OpenAPI
├── prisma/        Schéma et migrations Prisma
├── scripts/       Outils de validation
├── src/           Backend NestJS
├── tests/         Tests automatisés
└── .github/       CI et gouvernance GitHub
~~~

## Documentation

La documentation complète se trouve dans [Docs/](Docs/).

Quelques points d’entrée :

- [Index documentaire](Docs/00_README.md)
- [Périmètre et invariants](Docs/01_PRODUCT_SCOPE_AND_INVARIANTS.md)
- [Architecture système](Docs/02_SYSTEM_ARCHITECTURE.md)
- [Modèle produit](Docs/32_PRODUCT_MODEL.md)
- [Types d’entreprise, plans et entitlements](Docs/33_BUSINESS_TYPES_PLANS_ENTITLEMENTS.md)
- [Roadmap d’exécution](Docs/21_EXECUTION_ROADMAP.md)
- [AI-Native Foundation](Docs/42_AI_NATIVE_FOUNDATION.md)
- [Contrat des Domain Events](Docs/43_DOMAIN_EVENT_CONTRACT.md)
- [Spécification Event Fabric](Docs/50_EVENT_FABRIC_IMPLEMENTATION_SPEC.md)
- [ADR-039 — Core partagé avec ZAMUREK](Docs/104_ADR_039_SHARED_COMMERCE_CORE_ZAMUREK.md)
- [Phase intermédiaire 10A.5](Docs/105_PHASE_10A5_CONVERGENCE_EXECUTION_SPEC.md)
- [Contrats inter-produits](Docs/106_SHARED_PRODUCT_CONTRACTS.md)

Pour toute décision normative, les documents de [Docs/](Docs/) font autorité sur ce README de présentation.

## Contribution

Les règles de contribution et de gouvernance du dépôt sont décrites dans [CONTRIBUTING.md](CONTRIBUTING.md).

## Licence

Monarque Connect ne bénéficie d’aucune licence open source. L’avis de droits dans [LICENSE](LICENSE) rapporte une déclaration du créateur et ne remplace pas la vérification juridique du titre. Les contributions futures exigent un accord écrit distinct avant leur intégration; voir [CONTRIBUTING.md](CONTRIBUTING.md).
