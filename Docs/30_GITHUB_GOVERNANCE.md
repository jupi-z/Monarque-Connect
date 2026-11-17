# 30 — Gouvernance GitHub

## Repository

Privé selon la décision du créateur confirmée le 14/11/2026; cette mission ne modifie pas la visibilité. La confidentialité du dépôt ne détermine pas la titularité des droits. La notice `LICENSE` rapporte la déclaration de **Ameno Kizele Mwine**, dont l’identité et la capacité restent à vérifier par conseil; elle n’accorde aucune licence open source. Voir [Docs/143](143_ADR_040_PERSONAL_IP_AND_COMMERCIAL_LICENSE.md). Le projet de licence avec MonarQue Group S.A.S. [Docs/144](144_DRAFT_EXCLUSIVE_COMMERCIAL_EXPLOITATION_LICENSE.md) est non signé et sans effet avant complétion, approbations et signatures.

## Main — politique de travail et état serveur

La liste suivante décrit la politique souhaitée; les protections natives correspondantes ne sont pas vérifiées actives sur GitHub à la date ci-dessus.

- PR obligatoire ;
- check `validate-pr / validate` obligatoire ;
- branche à jour avant merge ;
- force push et suppression interdits ;
- application de la règle aux administrateurs.

**État observé le 14/11/2026 : protection native non vérifiable avec le plan GitHub actuel du dépôt privé.** Les API GitHub ont refusé la lecture des branch protection/rulesets (403, fonctionnalité indisponible pour ce plan en privé). Ne pas présenter la protection comme activée. La politique de travail reste PR + CI + fusion contrôlée; son application serveur doit être recontrôlée après tout changement de plan ou de visibilité.

Ne pas imposer une approbation qui rendrait la fusion impossible sans second approbateur. Les revues techniques restent requises par le processus du projet même si le dépôt ne peut pas les faire appliquer nativement.

Le check requis ne doit pas être renommé sans mettre à jour la règle. Les checks propres au workflow main continuent à s'exécuter après fusion.

## Ownership

`CODEOWNERS` impose la revue de `@jupi-z` sur :
- backend ;
- Prisma/migrations ;
- OpenAPI ;
- contrats machine-readable ;
- scripts ;
- CI ;
- documentation normative.

## Collaboration

L’accès GitHub est une autorisation technique révocable, pas une cession de droits ni une licence de réutilisation. L’historique opérationnel d’accès de `@Gabby344` est distinct de la titularité; l’audit GitHub du `main` de référence n’a trouvé aucun commit ni PR attribué à ce compte. Le créateur déclare qu’aucun apport humain tiers n’a été réalisé et qu’aucun contrat de cession n’a été signé; cette déclaration n’a pas été vérifiée hors du dépôt. Toute contribution future exige l’accord écrit défini dans [CONTRIBUTING.md](../CONTRIBUTING.md) avant intégration.

## Issues

Une issue pour chaque phase, verticale ou bug significatif. Pas de travail important non tracé.

## Branches

- branches courtes ;
- une branche fusionnée ne doit pas rester comme branche de travail active ;
- aucune nouvelle branche longue durée hors décision explicite ;
- les branches obsolètes doivent être supprimées après fusion.

## Commits

Conventional Commits recommandé : `feat`, `fix`, `docs`, `test`, `refactor`, `chore`, `security`.

## Releases

Tags SemVer immuables.
