# Matrice de titularité déclarée et preuves de création — Monarque Connect

**État au 18/11/2026 :** dossier de preuves techniques préliminaire; aucune certification juridique de titularité. Voir [ADR-040](143_ADR_040_PERSONAL_IP_AND_COMMERCIAL_LICENSE.md).

## 1. Matrice des droits et rôles

| Élément | Déclaration / constat | Preuve disponible | Limite / suite requise |
|---|---|---|---|
| Créateur humain | Ameno Kizele Mwine déclare être l’unique développeur humain et conserver personnellement les droits qu’il détient sur ses créations originales. | Déclaration écrite du créateur; historique Git et compte GitHub consultés. | Nom communiqué par le créateur, non vérifié par pièce d’identité. Identité, capacité, engagements externes et chaîne de titre à examiner par conseil hors dépôt. |
| Identité de commit observée | Le commit initial enregistre `Ameno Kizele <99096653+jupi-z@users.noreply.github.com>`; d’autres commits sont signés `jupi-z`. | Commit initial `ebffe2859182dc90f12b9c4df0795e7792f337d9` du 06/10/2026; contribution GitHub observée pour `jupi-z`. | Une identité de commit et un pseudonyme ne prouvent pas l’identité civile ni, seuls, la titularité juridique. |
| Collaborateurs humains visibles dans GitHub | L’API contributors consultée sur le `main` de référence listait `jupi-z` et `github-actions[bot]`; l’examen des PR accessibles attribuait les PR recensées à `jupi-z`. Aucun commit ou PR de `@Gabby344` n’a été trouvé dans les données examinées. | Sorties API GitHub et historique du dépôt consultés le 17/11/2026; état actuel du dépôt privé. | Cela ne couvre pas les apports hors Git, contrats, messages, médias ou copies locales. `Docs/22` mentionne un accès retiré; accès et droits restent distincts. |
| MonarQue Group S.A.S. | Société exploitante et bénéficiaire d’une licence exclusive commerciale envisagée. | Déclaration du créateur et page de mentions légales de la société consultée le 18/11/2026. | La page publique publie RCCM, siège et dirigeants, et déclare des extraits du 03/07/2026; les originaux n’ont pas été examinés. Un identifiant national antérieur discordant reste à résoudre par extrait officiel. Statuts, pouvoirs et approbations à vérifier. Aucun contrat signé n’est établi par ce dépôt. |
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

Le commit Git conserve qui a enregistré un changement sous quelle identité technique, et à quelle date. Il ne prouve pas à lui seul la création matérielle, la capacité civile, l’absence d’accord parallèle, le statut d’emploi, les conditions de l’outil IA, ni la validité d’un droit dans un territoire donné.

## 3. Dossier externe à compléter avant déclaration de titularité définitive

1. Vérifier l’identité civile du créateur et relier de façon privée les pseudonymes Git aux pièces; ne pas déposer de pièce d’identité dans le dépôt.
2. Examiner les éventuels contrats de travail, prestation, financement, confidentialité, cession, commande ou licence ainsi que les ressources utilisées; la déclaration du créateur indique qu’aucun transfert n’a été signé.
3. Recenser et résoudre toute contribution tierce hors des commits/PR visibles, notamment les documents, designs, polices, données, images et sorties sous conditions spécifiques.
4. Vérifier le statut légal exact de MonarQue Group S.A.S., ses statuts, le registre des associés, son pouvoir de contracter et la personne habilitée à signer. Voir Docs/147–148; éléments de gouvernance sensibles hors Git.
5. Faire examiner l’ordonnance-loi, le droit applicable, les conventions, la portée des droits logiciels, les réserves futures et la licence exclusive par conseil compétent.
6. Compléter et signer le [projet de licence](144_DRAFT_EXCLUSIVE_COMMERCIAL_EXPLOITATION_LICENSE.md) seulement après l’analyse des annexes et de la chaîne de titre. Le projet n’accorde actuellement aucun droit.

## 4. Préservation

Aucun historique Git n’est réécrit. Les anciennes déclarations restent observables dans les commits antérieurs, mais les fichiers actuels les remplacent par la décision documentaire déclarée et ses limites. La présente matrice est un registre d’éléments consultés, pas un certificat, une expertise judiciaire ou une garantie d’éviction.
