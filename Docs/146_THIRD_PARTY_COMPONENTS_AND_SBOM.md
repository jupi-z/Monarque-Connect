# Composants tiers, notices et SBOM

**Baseline inventoriée :** `main@15f090a8eff24e0182218ed909ae91fc2bd3a9c4` et lockfile de la branche de formalisation après ajout du marqueur `UNLICENSED`.
**SBOM :** [CycloneDX JSON 1.5](../sbom/npm-dependencies.cdx.json), généré depuis `package-lock.json`, avec Noto Sans intégré et SHA-256 de la police.
**Produit :** le paquet Monarque Connect est marqué `UNLICENSED`; cela ne modifie ni ne remplace les licences tierces.

## 1. Périmètre et méthode

Le SBOM couvre les dépendances npm résolues dans le lockfile (runtime et développement) et le fichier de police Noto Sans distribué dans les documents. Les entrées du lockfile comptent des répétitions de versions installées à plusieurs chemins; le SBOM représente les composants uniques par nom/version. Le script `npm run sbom:generate` régénère le fichier; `npm run sbom:validate` vérifie le format, le SHA-256 du lockfile, l’ensemble des versions uniques et la présence/licence de la police. La CI GitHub-hosted exécute cette validation après `npm ci`.

Le SBOM est un inventaire technique basé sur les métadonnées du lockfile et des notices identifiées. Il ne prouve ni la conformité juridique de l’application ni le respect automatique de chaque obligation. Les licences/avis complets restent ceux distribués par les auteurs amont; les mentions exigées doivent accompagner toute distribution applicable.

## 2. Registre des composants

| Composant | Version / provenance | Licence déclarée ou notice | Usage / obligations à conserver |
|---|---|---|---|
| Paquet `monarque-connect-api` | `0.1.0`, paquet privé du dépôt | `UNLICENSED` | Aucun droit open source n’est déclaré. Ce statut concerne le paquet du projet uniquement. |
| Dépendances npm runtime et dev | Exactement `package-lock.json`; 504 identités uniques nom/version sur le lockfile audité | CycloneDX détaille chaque entrée. Expressions observées notamment MIT, Apache-2.0, ISC, BSD-2-Clause, BSD-3-Clause, MPL-2.0, EPL-2.0, BlueOak-1.0.0, 0BSD, Unlicense et expressions composées. | Respecter la licence par composant; ne pas amalgamer les droits npm au statut propriétaire du code Monarque. Réexaminer lors de toute modification du lockfile. |
| `busboy@1.6.0` | Lockfile; déclaration legacy `licenses` dans les métadonnées npm | MIT; le SBOM ajoute l’expression MIT et référence la source de métadonnées | Conserver la notice amont selon les conditions MIT. Le champ SPDX moderne absent explique pourquoi une revue spécifique est documentée. |
| `streamsearch@1.1.0` | Lockfile; déclaration legacy `licenses` dans les métadonnées npm | MIT; LICENSE amont consulté | Conserver la notice MIT de Brian White. La sortie SBOM est corrigée par le générateur à partir de cette déclaration legacy. |
| `seq-queue@0.0.5` | Archive npm exacte `https://registry.npmjs.org/seq-queue/-/seq-queue-0.0.5.tgz`; intégrité SHA-512 identique à `package-lock.json`: `sha512-hr3Wtp/GZIc/6DAGPDcV4/9WoZhjrkXsi5B/07QgX8tsdc6ilr7BFM6PM6rbdAX1kFSDYeZGLipIZZKyQP0O5Q==` | Archive extraite le 18/11/2026 : fichier `package/LICENSE` porte le texte MIT et le copyright `2012 Netease, Inc. and other pomelo contributors`. Le SBOM enregistre MIT, l’URL de l’archive et l’intégrité verrouillée. | Conserver le fichier LICENSE exact avec toute redistribution concernée; cette vérification porte sur l’archive lockée, pas sur une garantie générale de conformité du produit. |
| `NotoSans-Variable.ttf` | `src/documents/fonts/NotoSans-Variable.ttf`; hash conservé dans le SBOM | SIL Open Font License 1.1 (`OFL-1.1`), copie dans `src/documents/fonts/OFL.txt` | Conserver copyright et OFL; respecter les clauses de redistribution, nom réservé et dérivés de police. Les documents produits avec la police ne deviennent pas pour autant soumis à l’OFL. |
| GitHub Actions `actions/checkout@v4`, `actions/setup-node@v4` | Workflows CI | Code tiers régi par notices amont; sources [checkout](https://github.com/actions/checkout) et [setup-node](https://github.com/actions/setup-node) | Actions CI uniquement, non incluses dans le paquet Node. Les tags majeurs ne sont pas des SHA immuables; leur version amont et licence doivent être réévaluées lors de mise à jour. |
| Images CI `postgres:17`, `ghcr.io/chrislusf/seaweedfs:4.53` | `docker-compose.dev.yml` et action CI isolée | Notices propres aux images et dépendances de leurs systèmes; non agrégées dans le SBOM npm | Usage développement/CI; aucune image de production n’est affirmée. Pour un déploiement, pinner les digests et générer un SBOM par image. |
| GitHub-hosted `ubuntu-latest`, Node 24, npm | Environnement CI | Environnement fourni par plateforme, versions susceptibles d’évoluer | Outils d’exécution CI non redistribués dans le service applicatif; inventorier séparément si création d’une image de livraison. |

Les références amont consultées pour les déclarations legacy sont les notices [busboy](https://github.com/mscdex/busboy/blob/master/LICENSE), [streamsearch](https://github.com/mscdex/streamsearch/blob/master/LICENSE) et l’archive npm exacte de `seq-queue@0.0.5`. Pour `seq-queue`, l’intégrité de l’archive a été comparée au lockfile puis la notice incluse dans cette archive a été lue. Le générateur refuse une intégrité différente de celle examinée; si la version ou l’intégrité changent, la revue doit être refaite. Les liens vers branches upstream peuvent évoluer et ne remplacent pas l’archive vérifiée.

## 3. Contrôles continus

- Toute mise à jour de dépendances requiert une mise à jour cohérente du lockfile et du SBOM.
- `npm run sbom:validate` échoue si le SBOM ne correspond pas au SHA du lockfile, au nom/version du paquet ou à l’ensemble des composants résolus.
- Les résultats de l’audit de vulnérabilités restent distincts de l’analyse de licences.
- Avant distribution client, vérifier les notices `LICENSE`, `NOTICE`, polices, SDK, images et services réellement inclus dans le livrable.
- Conserver une revue des licences de tous les composants `NOASSERTION`; ne pas les supprimer pour faire passer le contrôle.
- Toute nouvelle Action GitHub ou image/container doit être ajoutée au registre et ses références versionnées/pinnées selon la politique de supply-chain alors approuvée.
