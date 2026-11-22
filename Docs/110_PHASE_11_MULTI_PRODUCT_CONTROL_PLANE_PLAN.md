# Phase 11 — Control Plane multi-produits Monarque Connect × ZAMUREK

**PLANNED — extension de capacités déjà partiellement présentes en FairScale 9.5/9.6.** Ne pas reconstruire Pricing/Billing/Subscriptions existants. **Norme de migration et de compatibilité :** [Docs/114](114_PHASE_10A5_BOUNDARY_INVARIANTS.md) B-02/B-06 ; ne pas modifier le sens des API et resolver legacy.

## Travaux

**Actualisation inter-produits (22/11/2026) :** tout marchand ZAMUREK peut profiter du réseau B2B du forfait `MONARQUE_CONNECT/CONNECT` gratuit **dans les interfaces ZAMUREK**, sans obligation d'ouvrir Connect. L'entreprise peut ensuite ouvrir son espace Connect sans compte/organisation supplémentaire ; SSO et politique de capacité partagée à développer/tester (voir [plan Codex](CODEX_ZAMUREK_CONNECT_EXECUTION_HANDOFF.md) et [#259](https://github.com/jupi-z/Monarque-Connect/issues/259)). Le pack hypothétique Connect BUSINESS + ZAMUREK Croissance à 79 USD/mois **n'est PAS approuvé** ([#258](https://github.com/jupi-z/Monarque-Connect/issues/258)).
1. Catalogue produits `MONARQUE_CONNECT` et `ZAMUREK`, versions de plans/entitlements isolées ; **abonnement effectif unique par (organizationId, productCode)** avec chevauchement entre produits autorisé. Backfill existant = MONARQUE_CONNECT, anciennes PK, factures et `resolveEffective(organizationId)` conservées. Contraintes PostgreSQL et tests d'upgrade depuis 9.6/10A. Ne pas confondre commerce tenant et factures SaaS.
2. Préparer les SKU commerciaux **`ZAMUREK_DEPART` 9, `ZAMUREK_ACTIVITE` 19, `ZAMUREK_CROISSANCE` 39 USD/mois/organisation**, approuvés pour cadrage le 22/11/2026 via [ADR-0026](https://github.com/jupi-z/ZAMUREK/blob/docs/adr0025-commerce-first-gated-pilot-20261122/docs/decisions/0026-zamurek-pricing-unified-identity-connect-network.md). Ancien `ZAMUREK_BASIC` 7 USD rejeté. **Ne seeder ni activer le billing avant arbitrage final des quotas, taxes, support, contrat, collecte et gates**. **Une souscription ZAMUREK ne débloque pas les modules Business/Enterprise**.
3. Provisioning et onboarding multi-canaux : une Organization existante peut activer ZAMUREK, utiliser les **commands POS limités** de Sales/Cash/Invoice tout en conservant le plan MC ; pas d'accès générique `cash:write` ou `sales:invoices:write` par simple souscription, suspension/downgrade produit isolés, suspension organization globale réservée à la sécurité.
4. Administration plateforme par client **Windows installé + VPN/MFA** pour ZAMUREK ; support-safe views, audits, limites, revue des consentements venue et permissions agent.
5. Entitlements consommables en temps réel par middleware/command handlers, scopes établissement, policies par canal ; anti-contournement par clients personnalisés.
6. Éviter double facturation si l'organisation choisit un bundle ; migration/upgrade/downgrade à date et remboursement/exports audités.
7. Externalité 9.6 : paiement provider/reconciliation/conformité toujours gate commercial séparé.

## Recette

**Gates de développement** : essais MC-only, ZAMUREK-only, double produit et anciennes API/client, règle DENY prioritaire, quotas isolés et rétrocompatibilité billing FairScale. Prix de base ZAMUREK 9/19/39 USD **approuvés**, mais aucune activation tant que conditions et gates de commercialisation ne sont pas validés. Le frontend et l'API ne sont jamais source d'autorité sur droits ou prix.

ZAMUREK-only, MC-only, double produit, changement de plan, suspension d'une souscription sans destruction de l'autre produit, staff multi-établissement, quota et override, refus d'accès au module non entitled, taxes/devise SaaS versionnés. Tests des anciennes souscriptions/renouvellements FairScale inchangés. CI + preuves.
