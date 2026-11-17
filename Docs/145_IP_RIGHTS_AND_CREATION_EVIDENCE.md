# Matrice de titularité déclarée et preuves de création — Monarque Connect

**État au 17/11/2026 :** dossier de preuves techniques préliminaire; aucune certification juridique de titularité. Voir [ADR-040](143_ADR_040_PERSONAL_IP_AND_COMMERCIAL_LICENSE.md).

## 1. Matrice des droits et rôles

| Élément | Déclaration / constat | Preuve disponible | Limite / suite requise |
|---|---|---|---|
| Créateur humain | Le créateur déclare être l’unique développeur humain et conserver personnellement les droits qu’il détient sur ses créations originales. | Déclaration écrite dans la présente mission; historique Git et compte GitHub consultés. | Déclaration non corroborée par pièce d’identité, entretien de chaîne de titre ou revue juridique. Inscrire `[NOM CIVIL COMPLET — À COMPLÉTER ET À VÉRIFIER]`. |
| Identité de commit observée | Le commit initial enregistre `Ameno Kizele <99096653+jupi-z@users.noreply.github.com>`; d’autres commits sont signés `jupi-z`. | Commit initial `ebffe2859182dc90f12b9c4df0795e7792f337d9` du 06/10/2026; contribution GitHub observée pour `jupi-z`. | Une identité de commit et un pseudonyme ne prouvent pas l’identité civile ni, seuls, la titularité juridique. |
| Collaborateurs humains visibles dans GitHub | L’API contributors consultée sur le `main` de référence listait `jupi-z` et `github-actions[bot]`; l’examen des PR accessibles attribuait les PR recensées à `jupi-z`. Aucun commit ou PR de `@Gabby344` n’a été trouvé dans les données examinées. | Sorties API GitHub et historique du dépôt consultés le 17/11/2026; état actuel du dépôt privé. | Cela ne couvre pas les apports hors Git, contrats, messages, médias ou copies locales. `Docs/22` mentionne un accès retiré; accès et droits restent distincts. |
| Monarque Group | Société exploitante et bénéficiaire d’une licence exclusive commerciale envisagée. | Décision expresse du créateur dans la demande de formalisation; rôle commercial décrit dans des documents métier. | Dénomination/formes, immatriculation et pouvoirs du signataire non vérifiés. Aucun contrat signé n’est présent dans le dépôt; cette absence ne prouve pas qu’aucun document n’existe hors dépôt. |
| Notices historiques | `LICENSE` attribuait explicitement le copyright à Monarque Group; `README`, `CONTRIBUTING`, Docs/89 et gouvernance reprenaient ou laissaient entendre cette attribution. | État Git avant la présente branche; `LICENSE` a été ajouté dans le commit `18e7b4d` par l’identité GitHub associée à `jupi-z`. | Le motif provisoire et la révocation sont la déclaration du créateur; l’historique Git ne démontre pas le contexte de rédaction. Historique préservé. |
| Outils IA | Le créateur indique que des agents IA étaient des outils utilisés sous son contrôle. | Déclaration expresse du créateur. | Aucun inventaire exhaustif des prompts, fournisseurs, sorties ou conditions n’est établi ici; vérifier les usages et les termes fournisseurs si nécessaire. |
| Tiers | Dépendances npm, Noto Sans, Actions et images/outils de CI ont des titulaires et conditions distincts. | [SBOM](../sbom/npm-dependencies.cdx.json), [inventaire tiers](146_THIRD_PARTY_COMPONENTS_AND_SBOM.md), lockfile, notices locales. | L’inventaire logiciel ne couvre pas à lui seul les logiciels installés chez les clients ou les services d’hébergement choisis ultérieurement. |

## 2. Chaîne de création enregistrée

| Repère | SHA / date | Portée constatée |
|---|---|---|
| Premier commit Git | `ebffe2859182dc90f12b9c4df0795e7792f337d9`, 06/10/2026 | Initialisation et premiers fichiers du dépôt; auteur Git « Ameno Kizele » avec adresse `jupi-z` noreply. |
| Notice historique | `18e7b4dc314bc76a19fc30753266839b6cf512e4`, 06/10/2026 | Création de la notice provisoire qui attribuait le copyright à Monarque Group; le diff demeure dans l’historique Git inchangé. |
| Baseline de C7 | `15f090a8eff24e0182218ed909ae91fc2bd3a9c4`, 17/11/2026 | Main après C7 et sa preuve de clôture; CI post-fusion #44168642966 réussie. |
| Références d’audit | [GitHub contributors](https://github.com/jupi-z/Monarque-Connect/graphs/contributors), [historique du dépôt](https://github.com/jupi-z/Monarque-Connect/commits/main/) | Registres de plateforme consultés à la préparation de cette matrice; observations datées, non certificat de droits. |

Le commit Git conserve qui a enregistré un changement sous quelle identité technique, et à quelle date. Il ne prouve pas à lui seul la création matérielle, la capacité civile, l’absence d’accord parallèle, le statut d’emploi, les conditions de l’outil IA, ni la validité d’un droit dans un territoire donné.

## 3. Dossier externe à compléter avant déclaration de titularité définitive

1. Vérifier l’identité civile du créateur et relier de façon privée les pseudonymes Git aux pièces; ne pas déposer de pièce d’identité dans le dépôt.
2. Examiner les éventuels contrats de travail, prestation, financement, confidentialité, cession, commande ou licence ainsi que les ressources utilisées; la déclaration du créateur indique qu’aucun transfert n’a été signé.
3. Recenser et résoudre toute contribution tierce hors des commits/PR visibles, notamment les documents, designs, polices, données, images et sorties sous conditions spécifiques.
4. Vérifier le statut légal exact de Monarque Group, son pouvoir de contracter et la personne habilitée à signer.
5. Faire examiner l’ordonnance-loi, le droit applicable, les conventions, la portée des droits logiciels, les réserves futures et la licence exclusive par conseil compétent.
6. Compléter et signer le [projet de licence](144_DRAFT_EXCLUSIVE_COMMERCIAL_EXPLOITATION_LICENSE.md) seulement après l’analyse des annexes et de la chaîne de titre.

## 4. Préservation

Aucun historique Git n’est réécrit. Les anciennes déclarations restent observables dans les commits antérieurs, mais les fichiers actuels les remplacent par la décision documentaire déclarée et ses limites. La présente matrice est un registre d’éléments consultés, pas un certificat, une expertise judiciaire ou une garantie d’éviction.
