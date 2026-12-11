# C9 — Pilote Connect : déploiement et preuves opérationnelles

**État : `PILOT_LIVE — FREE / LIMITED`**  
**Vérifié le : 2026-11-18**  
**Code déployé : `main@2627ce7`**

Ce document décrit un pilote gratuit limité sur un seul VPS. Il ne constitue
pas une qualification de production commerciale, fiscale ou réglementée.

## Environnement

- `connect.monarquegrp.com` et `connect.staging.monarquegrp.com` pointent vers
  le pilote unique ; ils ne représentent pas deux environnements isolés.
- Nginx termine TLS avec un certificat SAN Let’s Encrypt valide jusqu’au
  2027-02-16 et reverse-proxy vers l’API sur un port interne filtré par UFW.
- L’API et le worker tournent dans des conteneurs Node 24 dédiés.
- PostgreSQL utilise une base et un rôle dédiés au pilote.
- Les documents utilisent un bucket MinIO privé dédié, limité à loopback, avec
  un volume local mono-disque.
- Les clés JWT sont montées depuis des fichiers secrets en lecture seule ;
  elles ne sont pas stockées dans Git ni dans l’environnement Docker.

## Vérifications exécutées

| Preuve | Résultat |
|---|---|
| DNS des deux domaines | `187.77.175.51`, vérifié depuis le poste de contrôle |
| `/api/v1/health/live` public | HTTP `200` sur les deux domaines |
| `/api/v1/health/ready` public | `{"status":"ok"}` |
| Route protégée sans jeton | HTTP `401` |
| Migrations Prisma | 78 appliquées sur la base pilote |
| Préflight stockage réel | écriture, lecture, taille, SHA-256, métadonnées et nettoyage réussis |
| Drill PostgreSQL | dump 273 ms, restauration 1 489 ms, 78 migrations retrouvées |
| Drill objet | suppression puis récupération, 279 ms, SHA-256 vérifié |
| Charge interne | 26 221 requêtes / 10 s, 0 réseau, 0 5xx, p95 45,97 ms |
| Charge TLS public | 7 359 requêtes / 10 s, 0 réseau, 0 5xx, p95 155,16 ms |
| Redémarrage API | `/health/ready` rétabli en 13 649 ms |
| Supervision locale | timer systemd chaque minute, alerte journal niveau critique |
| Sauvegarde récurrente | quotidienne, dump PostgreSQL + miroir objet, rétention 14 jours |

Les durées sont des mesures de cette instance et de cette charge ; elles ne
sont ni un SLA ni une garantie de RPO/RTO pour une panne de VPS.

## Garde-fous du pilote gratuit

`PILOT_FREE_MODE=true` et `FAIRSCALE_BILLING_PROVIDER=DISABLED`. Le backend
bloque explicitement checkout, tentatives de paiement, webhooks fournisseur,
renouvellements, dunning et changements commerciaux. Aucun provider live,
PSP, rapprochement, fiscalité ou conversion payante n’est activé.

## Limites restantes

- Le stockage objet et les sauvegardes sont sur le même VPS ; une perte de
  l’hôte peut donc perdre la base et les documents malgré les drills réussis.
- L’alerte est actuellement locale au journal systemd ; aucun canal externe
  de notification n’est configuré.
- Buyer/OIDC, checkout public, runtime agent et usages fiscaux/réglementés
  restent hors périmètre du pilote.
- L’API de charge testée est la surface health ; les p95 métier et un soak
  prolongé restent à mesurer avec un scénario représentatif.

La décision de passage en commercial doit rester bloquée jusqu’à preuve
indépendante des gates externes applicables et mise en place d’une copie de
sauvegarde hors VPS.

## Mise à jour de déploiement — 2026-12-06

Cette mise à jour complète la preuve historique ci-dessus sans modifier ses
constats du 18 novembre. Le pilote a reçu les versions suivantes après
validation GitHub-hosted :

- Core backend : `main` à `d6f5517f64f5855b43afb1ddc9c947ab887c4b25`.
- Frontend : `main` à `e885d06eb49c50efcc8a61492275b7249c176b19`.
- CI Core post-fusion : [run #47678929333](https://github.com/jupi-z/Monarque-Connect/actions/runs/47678929333), succès sur le SHA Core.
- Artefact Core : [run #47680810697](https://github.com/jupi-z/Monarque-Connect/actions/runs/47680810697), succès.
- CI frontend : [run #47678088833](https://github.com/jupi-z/Monarque-Connect-Frontend/actions/runs/47678088833), succès sur le SHA frontend.
- Bundle frontend complet (lint, typecheck, unit, build et Playwright E2E) : [run #47680811022](https://github.com/jupi-z/Monarque-Connect-Frontend/actions/runs/47680811022), succès.

Les migrations Prisma 85 et 86 (`20261206090000_add_quota_period_basis` et
`20261206100000_document_product_provenance`) ont été appliquées au pilote.
Prisma confirme 86 migrations et une base à jour. Elles ajoutent la base de
période des quotas et la provenance produit documentaire avec une valeur par
défaut `MONARQUE_CONNECT`; elles ne modifient pas les historiques financiers.
Le déploiement a conservé `PILOT_FREE_MODE=true`,
`FAIRSCALE_BILLING_PROVIDER=DISABLED` et
`FAIRSCALE_BILLING_LIVE_ENABLED=false`.

Après bascule, `/api/v1/health/live` et `/api/v1/health/ready` répondent HTTP
200. La racine, `/icon.svg` et les routes applicatives principales testées
répondent HTTP 200. Les 23 SVG de marque et d’icônes du bundle ont été
comparés octet pour octet avec ceux servis publiquement. Ces vérifications
HTTP ne constituent pas une recette authentifiée de tous les parcours métier,
un essai de charge métier, une validation commerciale, ni une preuve de
sauvegarde/restauration hors VPS. Les PSP et l’exploitation commerciale
restent désactivés.
