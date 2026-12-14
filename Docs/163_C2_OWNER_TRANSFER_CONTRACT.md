# C2 — Contrat de transfert du propriétaire d’organisation

**État :** `IMPLEMENTED — PR #333 fusionnée; preuves CI PR et post-fusion réussies`
**SHA PR :** `1d2053160fdcfb35ef34f628d5f0c50963d75063`
**SHA de fusion / main :** `8c1ac67481a74c2d25a08a09061bbc341ec57a53`
**Preuves CI :** PR run `49363181329` réussie sur le SHA PR; main run `49365855322` réussie sur le SHA de fusion.
**Périmètre :** transfert du rôle `OWNER` entre deux memberships existants et actifs d’une même organisation.

## 1. Règle de gouvernance

Le rôle `OWNER` ne peut être attribué, retiré, rétrogradé ou suspendu par l’endpoint générique de mise à jour de membership. Le transfert suit une commande dédiée en deux actions : un `OWNER` actif initie une demande vers un autre membre actif non-OWNER; le compte du membre destinataire doit accepter explicitement la demande. L’identité destinataire vient du membership résolu côté serveur, jamais d’un email ni d’un identifiant utilisateur fourni séparément.

À l’acceptation, une transaction PostgreSQL unique promeut le destinataire en `OWNER` avec portée `ALL_ESTABLISHMENTS`, supprime ses scopes d’établissement limités et rétrograde l’initiateur en `ADMIN`. Le nombre de memberships actifs ne change pas. Le demandeur reste propriétaire et conserve ses droits jusqu’à l’acceptation.

## 2. Contrat HTTP

Toutes les routes sont sous `/api/v1/organizations/{organizationId}` et nécessitent une session interne authentifiée.

| Opération | Autorisation vérifiée côté serveur | Résultat |
|---|---|---|
| `POST /owner-transfer` | Membership actif `OWNER`; destinataire membership actif non-OWNER du même tenant, autre utilisateur | Crée ou retourne la même demande en attente; une seule demande en attente par organisation; expiration à 7 jours |
| `GET /owner-transfer` | `OWNER` actif ou compte destinataire | Enveloppe `{ transfer: ... }`; la propriété `transfer` vaut `null` si aucune demande en attente non expirée |
| `POST /owner-transfer/{transferId}/accept` | Seul le compte du membership destinataire | Promotion/rétrogradation atomique, idempotente au rejeu du destinataire |
| `POST /owner-transfer/{transferId}/reject` | Seul le compte destinataire | Refus durable et audité |
| `POST /owner-transfer/{transferId}/cancel` | Seul le membership `OWNER` initiateur encore actif | Annulation durable et auditée |

Une demande avec un autre contenu pendant qu’une demande existe produit `409`. Une demande expirée est passée à `EXPIRED` lors de la prochaine création ou tentative d’action. Les anciens identifiants User/Membership ne sont ni recréés ni modifiés.

## 3. Atomicité, concurrence et traçabilité

- Toute création ou transition verrouille d’abord la ligne Organization, ce qui sérialise les transferts concurrents pour ce tenant.
- Les identités source et destinataire sont revalidées dans la transaction; leur membership doit toujours être actif et dans la même organisation.
- Une contrainte unique PostgreSQL partielle autorise au plus une ligne `PENDING` par organisation. Les clés étrangères composites interdisent une relation inter-tenant; une contrainte SQL interdit source = destinataire.
- La transition d’acceptation modifie les deux memberships, les scopes du destinataire, l’état de la demande, l’audit et l’Outbox dans la même transaction.
- Les notifications réseau/e-mail ne sont pas promises par ce contrat. L’interface future doit faire apparaître la demande au destinataire authentifié.
- Les replays d’acceptation/refus/annulation sont idempotents uniquement pour le même acteur habilité et la même transition terminale. Les autres transitions terminales retournent un conflit.

## 4. Événements d’audit et Outbox

Actions d’audit : `OWNER_TRANSFER_REQUESTED`, `OWNER_TRANSFER_ACCEPTED`, `OWNER_TRANSFER_REJECTED`, `OWNER_TRANSFER_CANCELED`, `OWNER_TRANSFER_EXPIRED`.

Événements Outbox correspondants : `membership.owner_transfer.requested`, `.accepted`, `.rejected`, `.canceled`, `.expired`. Les événements sont écrits dans la transaction métier et ne contiennent ni jeton secret, ni adresse e-mail, ni données d’authentification.

## 5. Migration et récupération

La migration crée une table dédiée et un enum, ajoute les valeurs d’audit, des index et une unicité partielle. Elle n’altère pas les memberships existants, les historiques ni les sessions. Retour applicatif : désactiver les nouveaux endpoints et conserver la table/les événements tant que des demandes existent. Forward-fix préféré en cas de défaut. Aucune suppression de données historiques n’est nécessaire.

## 6. Limites

Ce contrat ne livre pas de notifications, parcours frontend, récupération d’organisation en cas de compte inaccessible, impersonation, MFA supplémentaire ni modification générale des rôles. Une récupération sans accès au propriétaire reste une procédure distincte à concevoir et auditer; elle ne doit pas être simulée par une élévation de rôle administrateur.
