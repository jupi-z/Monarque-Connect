# 30 — Gouvernance GitHub

## Repository

Privé selon la décision du propriétaire confirmée le 14/11/2026. La visibilité doit rester privée; elle ne remplace ni ne modifie la notice propriétaire de `LICENSE`. Aucune licence open source ne doit être ajoutée sans autorisation explicite. La notice propriétaire existante demeure « draft for legal review ».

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

À la vérification du 14/11/2026, le dépôt ne recensait que son propriétaire comme collaborateur. Toute nouvelle contribution externe doit être explicitement autorisée et limitée à une branche/PR. L'accès au dépôt ne vaut pas transfert de propriété intellectuelle ni droit de réutilisation.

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
