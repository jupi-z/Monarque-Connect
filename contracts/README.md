# Machine-readable contracts

Ce dossier contient les contrats structurants qui doivent rester indépendants d'un fournisseur IA.

## Fichiers

- `domain-event.schema.json` — envelope canonique des DomainEvents, avec provenance produit optionnelle; les événements historiques sans attribution restent sans valeur.
- `agent-action-proposal.schema.json` — proposition structurée d'action agentique future.
- `agent-action-proposal.v2.schema.json` — proposition scoped par tenant/produit, délégation bornée et expiration; le schema v1 reste disponible pour compatibilité.
- `tool-definition.schema.json` — définition versionnée d'un outil autorisé par le Core.
- `policy-decision.schema.json` — résultat versionné de décision, avec refus explicites.
- `human-approval.schema.json` — approbation liée à une proposition exacte, scoped et expirante.
- `model-gateway-port.schema.json` — enveloppe provider-neutral; aucun fournisseur ou runtime n'est livré par ce contrat.

## Gouvernance

- modification incompatible = nouvelle version de contrat/schema ;
- CI valide la structure de base via `npm run contracts:validate` ;
- les implémentations TypeScript doivent être dérivables ou testées contre ces contrats ;
- aucun secret ou détail d'infrastructure fournisseur dans ces schemas.

OpenAPI reste dans `openapi/` pour le contrat HTTP.
