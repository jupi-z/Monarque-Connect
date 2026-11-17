# 22 — Répartition des workstreams

**Portée :** « owner » désigne ici le responsable opérationnel du workstream, pas le titulaire de droits d’auteur. La titularité déclarée, les preuves Git limitées et les droits d’exploitation envisagés sont séparés dans [Docs/143](143_ADR_040_PERSONAL_IP_AND_COMMERCIAL_LICENSE.md) et [Docs/145](145_IP_RIGHTS_AND_CREATION_EVIDENCE.md).

## Backend/API

**Owner : `@jupi-z`**

Périmètre : architecture backend, DB, migrations, auth, tenancy, establishments, entitlements, sécurité, domaines métier, OpenAPI final, tests backend, intelligence backend, control plane backend, observabilité et déploiement.

Ce workstream n'est pas à choisir par un autre contributeur sauf accord explicite.

## Workstreams non attribués

Le retrait de Gabby344 du projet a été confirmé par le propriétaire le 14/11/2026. Aucun workstream ci-dessous n'est actuellement attribué à un collaborateur. Une attribution future exige une invitation et un périmètre explicitement approuvés.

### A — Business Web Client — priorité recommandée
Application principale pour les entreprises. Dépôt séparé. Consomme exclusivement OpenAPI et construit sa navigation depuis `capabilities`.

Attendus initiaux :
- auth/session ;
- organization switcher ;
- establishment switcher ;
- navigation dynamique par module ;
- composants de permissions sans en faire une autorité sécurité ;
- premiers écrans alignés sur les contrats de Phase 1/2.

### B — Platform Admin Client
Console interne Monarque Group pour tenants, plans, entitlements, quotas, support et santé opérationnelle. Dépôt séparé.

### C — Design System / UX implementation
Design tokens, composants et UX commune aux clients.

### D — QA / Contract Testing
Tests consommateurs OpenAPI, scénarios E2E clients, régression UI, matrices capabilities/plans.

### E — Developer Experience / Documentation
SDK généré, mocks OpenAPI, exemples d'intégration, documentation client.

## Procédure

Un futur contributeur choisit, après attribution :
- 1 workstream principal ;
- un périmètre précis ;
- un premier jalon ;
- ses dépendances sur le contrat API.

Aucun frontend ne doit commencer par recopier en dur les plans ou le catalogue de modules.
