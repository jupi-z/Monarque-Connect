# Contribution

## Droits et contributions

Le créateur déclaré, **Ameno Kizele Mwine**, indique conserver personnellement les droits qu’il détient sur ses créations originales. Son identité, sa capacité et la chaîne de titre restent à vérifier hors dépôt dans [Docs/143](Docs/143_ADR_040_PERSONAL_IP_AND_COMMERCIAL_LICENSE.md). MonarQue Group S.A.S. est l’exploitant commercial envisagé; aucun droit d’exploitation ne lui est accordé sans contrat distinct complété, valablement approuvé et signé.

L’accès au dépôt, une invitation, une issue, une revue, un commit ou une fusion ne vaut pas cession de droits. Aucune attribution automatique de droits au créateur, à Monarque Group ou à un autre contributeur ne découle de ces actes.

Avant d’accepter ou de fusionner une contribution externe, le mainteneur doit obtenir un accord écrit distinct qui identifie le contributeur, les œuvres, la titularité retenue, les droits de licence nécessaires, la possibilité de sous-licencier à l’exploitant commercial dans le cadre autorisé, la rémunération éventuelle et les obligations de crédit. Sans accord applicable, la contribution ne doit pas être intégrée. Le contributeur garantit seulement les éléments qu’il est effectivement habilité à fournir; les composants tiers doivent être déclarés avec leurs licences et notices.

Les apports assistés par IA doivent être signalés lorsque cela est pertinent pour établir la provenance. L’outil utilisé ne reçoit pas, du fait de son usage, de droit sur le dépôt; les conditions applicables aux outils, données d’entrée et éléments tiers restent à vérifier séparément.

## Workflow
- `main` doit rester déployable.
- Branche courte : `feature/<scope>`, `fix/<scope>`, `docs/<scope>`.
- Pull Request obligatoire.
- CI verte obligatoire.
- Revue obligatoire pour tout changement de sécurité, schéma, API ou architecture.
- Squash merge recommandé.
- Aucun push direct sur `main`.
- Une branche de travail correspond à une tâche et à une PR. Après fusion vérifiée dans `main`, supprimer sa branche distante et son nom local si aucun commit unique, worktree actif ou travail non enregistré ne doit être conservé. Le réglage GitHub `delete_branch_on_merge` automatise la suppression distante après fusion; le mainteneur vérifie le résultat et nettoie les références locales avec `git fetch --prune`. Pour une branche sans PR fusionnée, incertaine ou encore utilisée, conserver la branche et documenter la raison. Ne jamais supprimer `main`, une branche protégée ni un travail unique.

## Zones
- Backend/API, DB, sécurité, migrations : owner principal `@jupi-z`.
- Les autres workstreams sont attribués explicitement dans `Docs/22_WORKSTREAM_OWNERSHIP.md`.
- Un contributeur ne commence pas une zone non attribuée sans accord.

Les responsabilités de workstream ci-dessus sont opérationnelles et ne déterminent pas la propriété intellectuelle. Voir [Docs/143](Docs/143_ADR_040_PERSONAL_IP_AND_COMMERCIAL_LICENSE.md) et la matrice [Docs/145](Docs/145_IP_RIGHTS_AND_CREATION_EVIDENCE.md).

## Changement normatif
Tout changement de périmètre, contrat, architecture, modèle de données ou sécurité :
1. ouvre un ADR ;
2. identifie les documents impactés ;
3. décrit compatibilité/migration ;
4. met à jour les tests ;
5. incrémente la baseline si nécessaire.

## Definition of Done
Voir `Docs/20_DEFINITION_OF_DONE.md`.
