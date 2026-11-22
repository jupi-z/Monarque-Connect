# Monarque Connect — Pull Request / Evidence Contract

## Scope et risques
- Objet, issue, lot `G0–G9` s'il concerne ZAMUREK :
- Fichiers modifiés, frontières Core touchées :
- Version de schéma / migrations / compatibilité legacy :
- [ ] Aucun secret/PII/clé/connexion ou donnée réelle ajoutés, aucun changement de visibilité de dépôt
- [ ] Changements de backend transactionnel uniquement dans Monarque Connect ; pas de duplication du moteur financier dans ZAMUREK
- [ ] API `/api/v1`, anciens resolvers/factures et migrations historiques préservés (ou migration additive testée)

## Accès multi-produits et sécurité (si applicable)
- [ ] Source normative [AGENTS.md](../AGENTS.md) + [plan Codex](../Docs/CODEX_ZAMUREK_CONNECT_EXECUTION_HANDOFF.md) consultée
- [ ] `MONARQUE_CONNECT/CONNECT` gratuit accessible depuis ZAMUREK avec `userId`/`organizationId` uniques ; profil public opt-in, relation/trust/permissions pour Messaging
- [ ] Aucun achat ZAMUREK ne confère `OPERATIONS`/`BUSINESS`/`ENTERPRISE` ni un rôle général `INVENTORY`/`CASH`; test action-scoped
- [ ] Quotas Tenancy partagés et Network seats vérifiés si concernés ([Core #259](https://github.com/jupi-z/Monarque-Connect/issues/259)) : pas d'addition automatique ni de droit indu
- [ ] BUYER / STAFF / OPERATOR distincts ; cross-tenant/cross-establishment, BOLA, tokens/SSO négatifs testés
- [ ] Plan ZAMUREK 9/19/39 USD : montants approuvés mais pas de seed, billing live ou encaissement sans gates ; ancien 7 USD non réintroduit
- [ ] Bundle hypothétique 79 USD / `ALL_ACCESS` **non implémenté ni facturé** sans nouvelle décision ([Core #258](https://github.com/jupi-z/Monarque-Connect/issues/258))

## Preuves réelles
- Tests IDs de [matrice](../Docs/CODEX_ZAMUREK_CONNECT_TEST_MATRIX.md) :
- Core HEAD SHA, ZAMUREK HEAD SHA, OpenAPI SHA :
- [ ] `npm run lint`, `npm run typecheck`, `npm run prisma:validate`, `npm run openapi:validate`, `npm run contracts:validate` exécutés / N/A motivé (commandes/exit codes ci-dessous)
- [ ] PostgreSQL réel, tests unit/integration/E2E, concurrency/idempotence, build et migrations pertinentes ; vrai scénario négatif pour droits
- [ ] CI GitHub exécutée réellement ; si jobs à zéro étape / quota dépassé, statut **CI_BLOCKED**, jamais PASS ni contournement par dépôt public
- [ ] Appareils Android/Windows, printer, restore hors VPS ou obligations fiscales évalués seulement si la PR prétend les livrer ; pas de fausse conformité

## Résultat
- Commandes, logs expurgés et exit codes :
- CI URL et conclusion :
- `PASS`, `FAIL`, `NOT_RUN`, `BLOCKED`, `EXTERNAL_PENDING` par gate :
- Effet tenant/produit/établissement, procédures de rollback :
- Issues/blocages restants :

**Aucune PR n'implique automatiquement un go/no-go commercial ou un droit de déployer.**
