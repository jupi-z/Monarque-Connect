# Phase 11 — Control Plane multi-produits Monarque Connect × ZAMUREK

**PLANNED — extension de capacités déjà partiellement présentes en FairScale 9.5/9.6.** Ne pas reconstruire Pricing/Billing/Subscriptions existants. **Norme de migration et de compatibilité :** [Docs/114](114_PHASE_10A5_BOUNDARY_INVARIANTS.md) B-02/B-06 ; ne pas modifier le sens des API et resolver legacy.

## Travaux

**Actualisation inter-produits (05/12/2026) :** le réseau B2B `MONARQUE_CONNECT/CONNECT` demeure gratuit et opt-in dans les interfaces ZAMUREK, sans obligation d'ouvrir l'interface Connect. Identité et organisation restent uniques. La capacité membres/établissements est mutualisée par le maximum des capacités effectives configurées, sans addition (PR Core #303). L'ADR-0029 ZAMUREK approuve une cible de 19/39/79 USD/mois et commissions numériques de 3 %/2 %/1 %, mais la mise en œuvre et la commercialisation sont encore bloquées par ses gates ; ne pas activer ces plans. Le prix 79 USD correspond au forfait ZAMUREK Croissance et ne constitue pas une approbation d'un bundle Connect × ZAMUREK. Tout bundle reste à décider séparément ([Core #258](https://github.com/jupi-z/Monarque-Connect/issues/258)).
1. Catalogue produits `MONARQUE_CONNECT` et `ZAMUREK`, versions de plans/entitlements isolées ; **abonnement effectif unique par (organizationId, productCode)** avec chevauchement entre produits autorisé. Backfill existant = MONARQUE_CONNECT, anciennes PK, factures et `resolveEffective(organizationId)` conservées. Contraintes PostgreSQL et tests d'upgrade depuis 9.6/10A. Ne pas confondre commerce tenant et factures SaaS.
2. Implémenter uniquement après validation des gates l'ADR-0029 approuvé : SKU cible **`ZAMUREK_DEPART` 19, `ZAMUREK_ACTIVITE` 39, `ZAMUREK_CROISSANCE` 79 USD/mois/organisation** ; commissions numériques cibles 3 %/2 %/1 %. L'ADR remplace les anciens tarifs 7 et 9/19/39. L'état actuel reste **PENDING / NON COMMERCIALISABLE** : **ne pas seeder, facturer ou publier** avant implémentation, preuve des coûts, contrats et gates applicables. **Une souscription ZAMUREK ne débloque pas les modules Connect Business/Enterprise**.
3. Provisioning et onboarding multi-canaux : une Organization existante peut activer ZAMUREK, utiliser les **commands POS limités** de Sales/Cash/Invoice tout en conservant le plan MC ; pas d'accès générique `cash:write` ou `sales:invoices:write` par simple souscription, suspension/downgrade produit isolés, suspension organization globale réservée à la sécurité.
4. Administration plateforme par client **Windows installé + VPN/MFA** pour ZAMUREK ; support-safe views, audits, limites, revue des consentements venue et permissions agent.
5. Entitlements consommables en temps réel par middleware/command handlers, scopes établissement, policies par canal ; anti-contournement par clients personnalisés.
6. Éviter double facturation si l'organisation choisit un bundle ; migration/upgrade/downgrade à date et remboursement/exports audités.
7. Externalité 9.6 : paiement provider/reconciliation/conformité toujours gate commercial séparé.

## Recette

**Gates de développement** : essais MC-only, ZAMUREK-only, double produit et anciennes API/client, règle DENY prioritaire, quotas isolés et rétrocompatibilité billing FairScale. La cible ADR-0029 ZAMUREK (19/39/79 USD et commissions 3/2/1 %) reste `PENDING`/non commercialisable ; aucune activation avant implémentation et gates validés. La cible Connect (0/25/55/150 USD, sans promotion) est définie par l'ADR Core du 05/12/2026, checkout payant non activé. Le frontend et l'API ne sont jamais source d'autorité sur droits ou prix.

ZAMUREK-only, MC-only, double produit, changement de plan, suspension d'une souscription sans destruction de l'autre produit, staff multi-établissement, quota et override, refus d'accès au module non entitled, taxes/devise SaaS versionnés. Tests des anciennes souscriptions/renouvellements FairScale inchangés. CI + preuves.
