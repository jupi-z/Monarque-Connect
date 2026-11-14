# 31 — Checklist de bootstrap

## Historique du bootstrap — état à l'origine

Les cases ci-dessous consignent l'état déclaré lors du bootstrap; elles ne décrivent pas à elles seules l'état GitHub courant. La visibilité du dépôt et les accès collaborateurs ont depuis évolué.

- [x] dépôt créé avec la visibilité déclarée au bootstrap et notice propriétaire ;
- [x] invitation collaborateur historique acceptée au bootstrap (ce n'est pas un état d'accès actuel) ;
- [x] Node 24 / lockfile reproductible ;
- [x] `npm ci` utilisé en CI ;
- [x] configuration runtime validée fail-fast ;
- [x] PostgreSQL 17 démarre en CI ;
- [x] schéma Prisma validé ;
- [x] Prisma Client générable ;
- [x] lint vert avec toolchain ESLint supportée ;
- [x] typecheck vert ;
- [x] tests unitaires verts ;
- [x] build vert ;
- [x] OpenAPI validée ;
- [x] contrats machine-readable validés ;
- [x] audit HIGH/CRITICAL du graphe runtime sans vulnérabilité atteignable ;
- [x] `/api/v1/health/live` vérifié par HTTP ;
- [x] `/api/v1/health/ready` vérifie réellement PostgreSQL ;
- [x] CI GitHub verte sur la baseline auditée.

## Hardening GitHub

- [ ] Protection native de `main` vérifiée actuellement : non vérifiable le 14/11/2026 via les API GitHub du plan actuel pour un dépôt privé (403). Recontrôler après évolution de l'offre GitHub.

## Décision de lancement

Le socle technique était déclaré prêt lors du bootstrap et la Phase 0.5 Event Fabric est terminée sur `main` (`#13`). Les preuves historiques sont consignées dans `Docs/53_PHASE_0_5_STATUS.md`. La protection native de `main` n'étant pas vérifiée actuellement, elle ne peut pas être invoquée comme contrôle actif.

## État courant vérifié le 14/11/2026

- Visibilité Monarque Connect : privée, décision du propriétaire.
- Collaborateurs recensés : propriétaire seul; l'invitation historique de Gabby344 ne vaut plus accès courant.
- Protection native de `main` : non vérifiée et non déclarée active; voir `Docs/30_GITHUB_GOVERNANCE.md`.
