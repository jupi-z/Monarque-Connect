# Connect — capacité des références commerciales catalogue

**Statut : implémentation préparatoire; aucune limite commerciale activée par ce contrat seul.** Cette spécification suit l’ADR [politique commerciale Connect](ADR_CONNECT_COMMERCIAL_POLICY_2026-12-05.md) et réutilise le ledger de quotas existant.

## Définition comptée

Une référence comptée est une `CommercialOffer` active, dans le périmètre d’une organisation et d’un produit. Chaque offre est une référence vendable indépendante, y compris lorsqu’elle précise un établissement, un canal ou une variante. Les `Item` canoniques restent partagés et ne sont pas eux-mêmes imputés à un produit avant d’être proposés dans ce produit.

Le compteur n’est pas une limite de SKU, de variantes ou de publications publiques. Une publication publique d’une offre existante n’ajoute pas de référence. La capacité est organisationnelle et produit-scoped, jamais dérivée d’un `productCode` fourni sans vérification serveur.

## Application

- La création d’une offre active consomme une unité dans la transaction PostgreSQL qui crée l’offre.
- Le rejeu d’une même commande conserve une seule offre et une seule consommation; la clé interne est liée à l’offre et à sa version d’état.
- La désactivation libère une unité dans la même transaction que le changement d’état. La réactivation la consomme de nouveau.
- La réservation atomique du ledger existant arbitre les créations concurrentes, y compris entre instances applicatives.
- Les entrées ledger restent scellées dans la transaction métier; un échec d’écriture fait échouer aussi le changement d’offre.
- L’isolation utilise `organizationId + productCode + quotaCode + CURRENT`.

## Compatibilité et activation

Le service applique cette capacité uniquement si le plan effectif du produit contient explicitement `MAX_CATALOG_REFERENCES` en mode `CAPACITY`. Les versions existantes sans cette ligne conservent leur comportement; aucun prix, abonnement, historique, droit d’accès ou forfait du pilote n’est modifié par cette livraison.

Les plafonds de l’ADR (25, 1 000, 10 000 et 50 000) ne sont pas ajoutés aux versions actives dans cette livraison. Leur publication attend ECON-3 et la validation du catalogue commercial. Toute future activation d’un plan limité doit d’abord prévoir le rapprochement des offres actives existantes, les changements/déclassements de forfait, les éventuels dépassements hérités et une procédure de reprise. Tant que ces contrôles ne sont pas livrés, ces limites restent non configurées.

L’extension payante ne peut pas être déduite d’un dépassement ni facturée automatiquement. Une extension future devra être prépayée, consentie et versionnée selon l’ADR.

## Cas de vérification

La CI doit prouver sur PostgreSQL réel :

1. plan sans quota configuré : aucune consommation ajoutée;
2. limite configurée : une offre active occupe une unité;
3. rejeu idempotent : compteur inchangé;
4. créations simultanées à la capacité restante : une seule réussit;
5. désactivation libérant une unité et réactivation la reprenant;
6. isolation entre organisations et entre `MONARQUE_CONNECT` et `ZAMUREK`;
7. rollback de la création ou du changement d’état si l’écriture du quota échoue.

