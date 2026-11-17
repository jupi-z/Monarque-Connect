# ADR-040 — Titularité personnelle déclarée et licence commerciale distincte

**Décision documentaire du créateur : 17/11/2026**  
**État :** intention et déclarations du créateur enregistrées; identité civile et titre juridique **NON VÉRIFIÉS**.  
**Périmètre :** Monarque Connect, son code original, ses documents et créations associées, dans la mesure des droits effectivement détenus et hors droits tiers.

## 1. Décision

Le créateur déclare être l’unique développeur humain de Monarque Connect, avoir utilisé des agents IA comme outils sous son contrôle, n’avoir signé aucun acte de cession et n’avoir transféré aucun droit à Monarque Group. Il déclare vouloir conserver personnellement tous les droits qu’il détient sur les créations originales.

Monarque Group est désigné comme société exploitante et bénéficiaire envisagé d’une **licence exclusive d’exploitation commerciale limitée au périmètre qui sera défini dans un contrat séparé**. La société n’est pas présentée ici comme titulaire des droits d’auteur. Aucun droit commercial n’est actuellement accordé par cet ADR, le dépôt, une notice ou le projet de contrat.

Les anciennes mentions d’attribution à Monarque Group dans `LICENSE`, `CONTRIBUTING.md`, `README.md` et les documents normatifs ont, selon la déclaration du créateur, été ajoutées comme brouillons provisoires à sa demande. Il révoque ces mentions comme décision documentaire courante. Cette révision ne supprime ni ne réécrit aucun commit historique. Les notices actuelles reflètent sa déclaration, sans convertir celle-ci en preuve indépendante de titularité.

## 2. Parties et droits distincts

| Partie / élément | Statut documentaire | Limite |
|---|---|---|
| Créateur humain | Titularité personnelle déclarée des droits qu’il détient | Identité civile à compléter; chaîne de titre et contributions externes à vérifier. |
| Monarque Group | Exploitant commercial envisagé | Dénomination, forme juridique, immatriculation, représentant et pouvoirs à vérifier; aucune licence signée ni cession établie par cette documentation. |
| Composants tiers | Titulaires et licences propres aux auteurs/éditeurs concernés | Exclusion de toute revendication de titularité; obligations à respecter selon le SBOM, les notices amont et les artefacts réellement distribués. |
| Contributions futures | Auteur et titulaire selon l’accord écrit applicable | Aucune cession ou licence implicite par dépôt, review, merge ou accès GitHub. Accord préalable obligatoire. |
| Outils d’IA | Outils de développement selon la déclaration du créateur | Leur usage ne transfère pas à Monarque Group les droits du créateur; les conditions fournisseurs et le statut juridique des sorties doivent être examinés séparément. |

## 3. Identité et preuve

La mention légale utilise le champ explicite suivant :

> **[NOM CIVIL COMPLET DU CRÉATEUR — À COMPLÉTER ET À VÉRIFIER]**

Le nom d’auteur « Ameno Kizele », les identifiants Git `jupi-z` et leur association visible dans certaines adresses GitHub ne valent pas vérification d’une identité civile. Voir la matrice de preuves et ses limites dans [Docs/145](145_IP_RIGHTS_AND_CREATION_EVIDENCE.md).

## 4. Arbitrage

1. La visibilité privée du dépôt est une mesure d’accès, pas un titre de propriété.
2. « Propriétaire » dans les documents d’architecture désigne le responsable d’une source de vérité ou d’un domaine, sauf attribution expresse de droits d’auteur. Les Documents 104, 114 et 115 renvoient désormais à cette distinction.
3. Le travail original du créateur reste attribué personnellement selon sa déclaration, sous réserve des éléments effectivement protégeables, des droits tiers, d’éventuelles contributions et du droit applicable.
4. Aucun droit à Monarque Group ne découle de son rôle d’exploitant, d’une facturation SaaS mentionnée dans une spécification ou de l’ancienne notice provisoire.
5. Toute licence commerciale exclusive doit préciser au minimum les œuvres, usages, territoire, durée, rémunération, sous-licences, améliorations, confidentialité, maintenance, résiliation et réversion. Le projet est [Docs/144](144_DRAFT_EXCLUSIVE_COMMERCIAL_EXPLOITATION_LICENSE.md); il est non signé et soumis à revue juridique.
6. Les droits réservés sur le Core, les créations futures et les projets distincts doivent être expressément compatibles avec le champ exclusif final. Toute ambiguïté sur la réutilisation du même code doit être arbitrée dans les annexes signées; la présente ADR n’accorde aucune autorisation de réutilisation à un tiers.

## 5. Base de vérification et limite juridique

WIPO Lex répertorie l’ordonnance-loi RDC n° 86-033 du 5 avril 1986 et en fournit le texte. Celui-ci contient des dispositions sur la création, la titularité initiale et les transferts écrits. Cette référence n’établit pas que le droit congolais gouverne chaque œuvre ou contrat du projet, ne confirme pas l’identité des parties et ne vérifie ni l’absence d’accord externe ni la chaîne complète des droits. Conseil compétent à consulter pour le droit applicable, les règles actuelles, les droits moraux/patrimoniaux, les contributions et la rédaction opposable : [WIPO Lex — texte français](https://www.wipo.int/wipolex/fr/legislation/details/7511).

## 6. Mise en œuvre documentaire

- `LICENSE` devient une notice propriétaire au nom du créateur déclaré, avec identité à compléter; elle n’est pas un contrat et ne concède aucune licence open source.
- `package.json` marque le paquet comme `UNLICENSED`; le lockfile et le SBOM le vérifient.
- `CONTRIBUTING.md` exige un accord écrit individualisé avant toute contribution externe.
- Les anciennes affirmations d’attribution à Monarque Group sont remplacées par la déclaration du créateur et ses limites.
- Le rapport [Docs/145](145_IP_RIGHTS_AND_CREATION_EVIDENCE.md) distingue les preuves Git/GitHub des déclarations non vérifiées hors dépôt.
- Le rapport [Docs/146](146_THIRD_PARTY_COMPONENTS_AND_SBOM.md) et le [SBOM CycloneDX](../sbom/npm-dependencies.cdx.json) isolent les composants tiers et leurs notices.

## 7. Réexamen

Réexaminer cet ADR dès que l’identité civile est documentée, qu’un conseil valide le titre et le droit applicable, que la société exploitante et ses pouvoirs sont vérifiés, qu’un accord est signé, ou qu’une contribution tierce nouvelle est envisagée. Toute révision de l’intention d’exploitation doit être approuvée expressément par le créateur et reflétée dans un instrument signé distinct.
