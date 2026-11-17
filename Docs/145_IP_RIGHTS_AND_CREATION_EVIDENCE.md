# Matrice de titularité déclarée et preuves de création — Monarque Connect

**État au 18/11/2026 :** dossier de preuves techniques et déclarations du créateur; aucune certification juridique de titularité. Les statuts fournis ne sont pas reproduits dans le dépôt. Voir [ADR-040](143_ADR_040_PERSONAL_IP_AND_COMMERCIAL_LICENSE.md).

## 1. Matrice des droits et rôles

| Élément | Déclaration / constat | Preuve disponible | Limite / suite requise |
|---|---|---|---|
| Créateur humain | Ameno Kizele Mwine déclare être l’unique développeur humain, de nationalité congolaise (RDC), établi à Lubumbashi, et conserver personnellement les droits qu’il détient sur ses créations originales. Il indique avoir utilisé des outils IA sous son contrôle. | Déclarations écrites confirmées par le créateur le 18/11/2026; historique Git et compte GitHub consultés. | Les déclarations ne sont pas une vérification indépendante de l’identité, de la capacité ou du titre. Aucun document d’identité ni adresse privée n’est conservé dans Git. |
| Identité de commit observée | Le commit initial enregistre `Ameno Kizele <99096653+jupi-z@users.noreply.github.com>`; d’autres commits sont signés `jupi-z`. | Commit initial `ebffe2859182dc90f12b9c4df0795e7792f337d9` du 06/10/2026; contribution GitHub observée pour `jupi-z`. | Une identité de commit et un pseudonyme ne prouvent pas l’identité civile ni, seuls, la titularité juridique. |
| Collaborateurs humains visibles dans GitHub | L’API contributors consultée sur le `main` de référence listait `jupi-z` et `github-actions[bot]`; l’examen des PR accessibles attribuait les PR recensées à `jupi-z`. Aucun commit ou PR de `@Gabby344` n’a été trouvé dans les données examinées. | Sorties API GitHub et historique du dépôt consultés le 17/11/2026; état actuel du dépôt privé. | Cela ne couvre pas les apports hors Git, contrats, messages, médias ou copies locales. `Docs/22` mentionne un accès retiré; accès et droits restent distincts. |
| MonarQue Group S.A.S. | Société exploitante et licencié exclusif envisagé; aucune titularité par transfert ou apport n’est revendiquée. | Statuts notariés datés du 19/05/2026 fournis par le créateur, qui confirme qu’ils sont actuels et inchangés; lecture visuelle des pages pertinentes. | Cette lecture ne certifie pas l’authenticité notariale ni le registre. Pouvoirs de signature et procédure obligatoire du contrat futur s’appliquent au moment de sa conclusion. Aucun contrat signé n’est établi par ce dépôt. |
| Statuts et absence d’apport | L’article 7 énumère des apports en nature matériels et ne nomme pas Monarque Connect ni des droits logiciels. L’article 32 vise les actifs développés, acquis, financés ou exploités pour le compte de la société. | Constat visuel du texte fourni; le créateur confirme qu’aucun de ces actes n’a concerné Monarque Connect et qu’il n’a pas été développé pour le compte de la société. | Le texte et les déclarations ne constituent pas un avis juridique sur le contrat futur. Aucun acte de transfert ou de régularisation n’est préparé. |
| Notices historiques | `LICENSE` attribuait explicitement le copyright à Monarque Group; `README`, `CONTRIBUTING`, Docs/89 et gouvernance reprenaient ou laissaient entendre cette attribution. | État Git avant la présente branche; `LICENSE` a été ajouté dans le commit `18e7b4d` par l’identité GitHub associée à `jupi-z`. | Le motif provisoire et la révocation sont la déclaration du créateur; l’historique Git ne démontre pas le contexte de rédaction. Historique préservé. |
| Outils IA | Le créateur indique que des agents IA étaient des outils utilisés sous son contrôle. | Déclaration expresse du créateur. | Aucun inventaire exhaustif des prompts, fournisseurs, sorties ou conditions n’est établi ici; vérifier les usages et les termes fournisseurs si nécessaire. |
| Tiers | Dépendances npm, Noto Sans, Actions et images/outils de CI ont des titulaires et conditions distincts. | [SBOM](../sbom/npm-dependencies.cdx.json), [inventaire tiers](146_THIRD_PARTY_COMPONENTS_AND_SBOM.md), lockfile, notices locales. | L’inventaire logiciel ne couvre pas à lui seul les logiciels installés chez les clients ou les services d’hébergement choisis ultérieurement. |

## 2. Chaîne de création enregistrée

| Repère | SHA / date | Portée constatée |
|---|---|---|
| Premier commit Git | `ebffe2859182dc90f12b9c4df0795e7792f337d9`, 06/10/2026 | Initialisation et premiers fichiers du dépôt; auteur Git « Ameno Kizele » avec adresse `jupi-z` noreply. |
| Notice historique | `18e7b4dc314bc76a19fc30753266839b6cf512e4`, 06/10/2026 | Création de la notice provisoire qui attribuait le copyright à Monarque Group; le diff demeure dans l’historique Git inchangé. |
| Baseline documentaire examinée | `15f090a8eff24e0182218ed909ae91fc2bd3a9c4`, 17/11/2026 | Main de départ de la PR #223. Les mises à jour de propriété intellectuelle sont documentaires et ne réécrivent pas cette baseline. |
| Références d’audit | [GitHub contributors](https://github.com/jupi-z/Monarque-Connect/graphs/contributors), [historique du dépôt](https://github.com/jupi-z/Monarque-Connect/commits/main/) | Registres de plateforme consultés à la préparation de cette matrice; observations datées, non certificat de droits. |

Le commit Git conserve qui a enregistré un changement sous quelle identité technique, et à quelle date. Il ne prouve pas à lui seul la création matérielle, la capacité civile, l’absence d’accord parallèle, le statut d’emploi, les conditions de l’outil IA, ni la validité d’un droit dans un territoire donné. Le PDF des statuts et ses pages rendues restent hors du dépôt GitHub.

## 3. Portée et suites limitées au contrat futur

1. Pour le contrat futur, identifier la version et les œuvres effectivement couvertes dans l’Annexe A; les SHA Git ne certifient pas à eux seuls un titre juridique.
2. Traiter l’article 32 dans le texte définitif sans reconnaître un transfert antérieur : le créateur déclare qu’aucune commande, prestation, contribution, acquisition, financement, apport ou cession de Monarque Connect à la société n’a eu lieu.
3. Appliquer les articles 34 des statuts et 853-14 AUSCGIE si cette convention entre dans leur champ : les personnes intéressées ne prennent alors pas part au vote et leurs actions ne sont pas comptées pour le quorum et la majorité. L’exception de l’article 853-15 pour les opérations courantes à conditions normales n’est pas présumée applicable à cette licence exclusive.
4. Le projet demeure non signé et sans effet jusqu’aux approbations effectivement requises et à la signature par les parties habilitées. Ces suites relèvent du contrat futur et ne sont pas une condition supplémentaire de clôture documentaire de cette PR.

## 4. Préservation

Aucun historique Git n’est réécrit. Les anciennes déclarations restent observables dans les commits antérieurs, mais les fichiers actuels les remplacent par la décision documentaire déclarée et ses limites. La présente matrice est un registre d’éléments consultés, pas un certificat, une expertise judiciaire ou une garantie d’éviction.
