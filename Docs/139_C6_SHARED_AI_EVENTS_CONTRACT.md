# C6 — Contrats partagés AI / Event Fabric

**Statut vérifié le 16/11/2026 : C6.1 livré et fusionné; C6.2 en préparation sur une branche dédiée.** C6 prépare une frontière commune pour les produits Core; il ne livre ni inférence, ni fournisseur IA, ni runtime d’agents. C6.1 a été fusionné par la PR [#213](https://github.com/jupi-z/Monarque-Connect/pull/213), head `5f150ae7fd1e4d59cfa91ff155ab551351715ba7`, merge commit `d5f311f7b7ae1b3f269dc2f852599005aca29e42`; CI PR [#43851038257](https://github.com/jupi-z/Monarque-Connect/actions/runs/43851038257) et CI post-fusion [#43852735002](https://github.com/jupi-z/Monarque-Connect/actions/runs/43852735002) réussies. La baseline actuelle de C6.2 est `main@d5f311f7b7ae1b3f269dc2f852599005aca29e42`.

## 1. Source de vérité et compatibilité

Le Core NestJS/PostgreSQL demeure propriétaire des événements, politiques et opérations. L’Event Fabric 0.5 existant reste le seul transport transactionnel : ses producteurs écrivent l’Outbox dans la transaction du domaine et ses consommateurs restent idempotents.

Les contrats existants `domain-event.schema.json` et `agent-action-proposal.schema.json` sont conservés. Les changements incompatibles aux propositions utilisent `agent-action-proposal.v2.schema.json`; ils ne modifient pas silencieusement le format v1.

Les événements historiques dont le produit n’est pas explicitement connu restent sans provenance produit. Ils ne sont pas rétroactivement attribués à un produit par inférence. Le champ `productCode` optionnel au niveau de l’enveloppe et ses règles d’adoption doivent rester compatibles avec les lecteurs historiques. La PR #213 livre les contrats versionnés, les exemples et l’évaluateur fail-closed; elle ne modifie pas l’authentification historique.

## 2. Contrats livrés/prévus par C6

| Contrat | But | Invariant |
|---|---|---|
| `tool-definition.schema.json` | Métadonnées versionnées des outils autorisés par le Core | Classification d’action et permissions viennent du registre serveur, jamais de la proposition client |
| `agent-action-proposal.v2.schema.json` | Intention d’action liée au tenant, produit, établissement, agent, délégation et échéance | Une proposition n’est ni une commande ni une autorisation |
| `human-approval.schema.json` | Approbation d’une proposition exacte | Digest, portée et échéance doivent correspondre; revalidation d’autorisation à l’exécution |
| `policy-decision.schema.json` | Décision explicite et motifs de refus | Refus par défaut lorsque scope, droits ou preuves manquent |
| `model-gateway-port.schema.json` | Enveloppe neutre pour un futur gateway | Aucun fournisseur ni appel réseau introduit par C6 |
| Domain Event Envelope | Provenance et contexte des événements | L’ajout de provenance ne casse pas les événements historiques |

Le code `src/ai-contracts/` ne fournit qu’un contrat de port et un évaluateur pur de politique. L’évaluateur ne s’authentifie pas, ne lit pas PostgreSQL, ne persiste pas d’approbation et n’exécute aucun outil. Les contextes dits trusted ne peuvent être construits qu’après résolution et revalidation par les services propriétaires lors d’une future intégration.

## 3. Règles d’action

- A0/A1 restent soumis aux permissions, au scope, à l’état du tenant et à la délégation côté serveur.
- A2 exige l’approbation lorsque la définition serveur de l’outil la requiert.
- A3 exige toujours une approbation humaine explicite, fraîche et attachée au digest de la proposition exacte.
- A4 est interdit, sans exception d’approbation.
- Toute approbation révoquée, expirée, future, hors tenant/produit/établissement, ou dont l’approbateur n’est plus autorisé est refusée.
- Le contrôle d’action ne remplace jamais la permission transactionnelle du service métier, laquelle doit être refaite dans la transaction exécutée en C6 ultérieur/10B ou dans le lot propriétaire.
- BUYER/AGENT ne deviennent pas des principals HTTP disponibles par la création des contrats.

## 4. Classification, confidentialité et disponibilité

Le contrat de gateway porte tenant, produit, purpose, classification, digest d’entrée et échéance. Le contenu envoyé au modèle devra être minimisé et validé par une politique serveur. `RESTRICTED` ne doit pas être transmis à un fournisseur externe par défaut. Les secrets sont exclus des prompts, traces et journaux. Le consentement, la rétention et les fournisseurs autorisés restent à fixer avant tout runtime.

Tout gateway futur doit pouvoir être désactivé. Une erreur, un délai dépassé ou une désactivation IA doit retourner un état non disponible explicite et ne doit jamais bloquer les transactions Sales, POS, Invoice, Inventory ou Cash.

## 5. Event Fabric et provenance

La provenance produit est facultative pour les événements historiques et obligatoire pour les nouveaux événements dont le contrat ou l’opération est explicitement product-scoped. Un `productCode` reçu d’un client n’est pas une preuve d’accès : le producteur doit le résoudre et le valider côté serveur. Les projections IA ne peuvent pas agréger des organisations sans permission plateforme explicite.

La PR C6.2 ajoute `outbox_events.product_code` comme colonne nullable avec index additif. Aucun backfill n’infère le produit des événements historiques; leur valeur reste `NULL`. Les nouveaux producteurs product-scoped reçoivent le code résolu côté serveur. C6.3 ajoute une clé étrangère vers `product_catalog(code)` pour empêcher la persistance d’un produit non enregistré tout en conservant les valeurs `NULL`. Les payloads métiers, types d’événements historiques, tables de domaine et clés d’idempotence restent inchangés. Les migrations et tests doivent vérifier base vide, upgrade historique, nullabilité, conservation d’une ligne historique, validité référentielle et round-trip writer/worker.

## 6. Tests C6

- Contrats JSON compilés et fixtures représentatives validées.
- Proposition tenant/produit/établissement absente ou altérée : refus.
- Délégation expirée, suspension, outil ou permission non accordés : refus.
- A3 sans approbation ou avec approbation d’un autre digest : refus.
- A3 approuvé puis permission de l’approbateur révoquée : refus à la revalidation.
- A4 toujours refusé.
- Provenance produit absente sur événement historique acceptée par compatibilité; provenance inconnue refusée pour les nouveaux producteurs scoped.
- Tests PostgreSQL si le schéma Outbox est modifié, y compris migration vide/historique et round-trip writer/worker.
- Un test de résilience prouve qu’aucun chemin commercial actuel ne dépend du gateway; les opérations transactionnelles ne sont pas modifiées par C6.

## 7. Éléments hors livraison

`NOT_CONFIGURED`: fournisseurs/modèles, inference runtime, gateway opérationnel, embeddings/retrieval, runtime AGENT, outil exécuté par IA, authenticator BUYER/AGENT, politiques de consentement en production, monitoring coûts IA et kill switch de production. Ces capacités relèvent de 10B/11.5 ou d’une validation externe distincte.

## 8. Décision d’architecture

Les contrats JSON Schema versionnés et ports TypeScript du monolithe sont préférés à un service ou registre déployé séparément. Cela évite une nouvelle frontière réseau et maintient l’autorisation dans le Core. Toute extraction restera conditionnée à un besoin de déploiement indépendant mesuré.
