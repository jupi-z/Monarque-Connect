# Pilote frontend — premier parcours CRM et readiness API

**État :** `IN_PROGRESS` — audit du code/API réalisé sur `main` `c21dd1594b072dbff88768c28052b5e36d0bcdec`; correctifs CRM proposés dans la PR de maintenance correspondante.  
**Périmètre :** première tranche de l’interface pilote : connexion, choix d’un espace, accueil, liste et création d’un prospect. Aucun frontend ni déploiement n’est inclus.

## Conclusion produit

Le parcours peut rester très court : **se connecter → choisir l’espace de travail → Accueil → Prospects → Ajouter un prospect → confirmation**. Il n’est intuitif que si le compte pilote est déjà provisionné avec un membership actif et le droit CRM. Le navigateur ne doit jamais déduire ces droits du nom d’un forfait ou d’un identifiant choisi par l’utilisateur.

La création d’un prospect est une opération d’organisation, pas d’établissement : `Lead` ne porte pas `establishmentId`. L’établissement courant peut rester visible dans l’en-tête général, mais ne doit pas être présenté comme modifiant le périmètre des prospects.

Conséquence de sécurité à respecter au provisionnement : l’autorisation CRM est actuellement organisationnelle pour les leads. Un membre avec un scope d’établissements restreint mais la permission `crm:read` peut consulter les leads de l’organisation, car ces enregistrements ne sont pas affectés à un établissement. Pour le pilote, n’accorder ce rôle qu’aux utilisateurs qui doivent avoir accès à l’ensemble des prospects de l’organisation. Le frontend ne doit pas laisser croire qu’un filtre d’établissement restreint ces leads.

## Contrats runtime utiles

L’OpenAPI canonique est `openapi/openapi.yaml`, version `0.2.0`, serveur `/api/v1`, authentification Bearer par défaut.

| Étape de l’interface | Contrat réellement disponible | Comportement attendu du client |
|---|---|---|
| Connexion | `POST /auth/login`, `POST /auth/refresh`, `POST /auth/logout`, `GET /auth/me` | Utiliser l’e-mail et le mot de passe; traiter les réponses `401`; les refresh tokens tournent à chaque renouvellement. |
| Compte sans espace | `POST /auth/register`, `GET /organizations` | L’inscription crée un utilisateur mais aucun membership; la liste d’espaces peut être vide. |
| Choix d’espace | `GET /organizations` | Ne montrer que les organisations retournées par l’API. |
| Chargement des droits | `GET /organizations/{organizationId}/capabilities`; `GET /modules`; `GET /quotas` | Construire navigation et actions à partir des capacités effectives renvoyées; les vérifications serveur restent l’autorité. |
| Établissements | `GET /organizations/{organizationId}/establishments` | La sélection est un contexte d’interface; les routes métier vérifient séparément le scope lorsqu’elles sont établissement-scoped. Les leads ne le sont pas. |
| Liste des prospects | `GET /organizations/{organizationId}/leads` | Recherche `q`, filtre de statut, curseur, limite 1–100 (20 par défaut); la recherche porte sur le nom ou l’e-mail. |
| Création | `POST /organizations/{organizationId}/leads` | Nom requis; e-mail, téléphone et notes facultatifs. Les identifiants internes `partyId` et `networkInquiryId` ne sont pas des champs du formulaire simple. |
| Fiche après création | `GET /organizations/{organizationId}/leads/{leadId}` | Le service valide l’accès CRM et filtre sur l’organisation. Cette route est ajoutée par le correctif de readiness pour rendre le lien « Voir le prospect » rechargeable. |

Les réponses d’erreur métier suivent le format `application/problem+json`. L’interface doit expliquer les cas usuels sans exposer le détail technique : session expirée, accès non accordé, prospect introuvable, formulaire incomplet ou création déjà soumise.

## Préconditions spécifiques au pilote CRM

- `POST /auth/register` ne crée pas d’organisation ni d’accès CRM.
- `POST /organizations` attribue le plan `CONNECT`; ce plan ne comprend pas CRM. Créer soi-même un espace ne suffit donc pas à démarrer le parcours CRM.
- Les plans seedés `OPERATIONS` et `BUSINESS` comprennent CRM. Un administrateur peut aussi appliquer des droits temporaires selon la procédure de pilote décrite dans [Docs/150](150_C8_BACKEND_TO_FRONTEND_PILOT_HANDOFF.md). L’interface participant ne doit offrir aucun bouton d’auto-attribution de forfait ou d’override.
- Une invitation d’organisation nécessite une authentification et une acceptation explicite; l’API ne fournit pas de boîte de réception d’invitations en attente. Le pilote doit communiquer le lien d’invitation dans son processus d’onboarding.
- Les tokens de connexion sont retournés en JSON. Le frontend devra trancher la gestion sûre de session avant intégration navigateur : ne pas persister le refresh token dans `localStorage`. Une session persistante avec cookie `HttpOnly` demanderait une adaptation backend/BFF et un traitement CSRF; ce n’est pas présumé livré ici.

Un écran « accès en préparation » est préférable à un écran vide ou à un CTA « créer mon organisation » si l’utilisateur inscrit n’a pas encore reçu son invitation. Pour un membre sans CRM, afficher une explication neutre et un contact pilote; ne pas masquer la réponse d’autorisation ni proposer un contournement.

## Simplification de la première interface

1. Navigation initiale limitée à Accueil et Prospects, affichés seulement si `/capabilities` les autorise.
2. Liste lisible avec une recherche, un filtre de statut compact et une action principale « Ajouter un prospect ».
3. Formulaire court : nom obligatoire; contact facultatif; notes dans une section secondaire. Aucun identifiant technique.
4. Validation du nom après suppression des espaces; les erreurs sont affichées près du champ.
5. Après création, confirmer le nom et proposer « Ouvrir la fiche » ainsi que « Retour à la liste »; afficher les données reçues du serveur plutôt que reconstruire un objet côté client.
6. L’état vide présente une phrase explicite et la même action principale. Ne pas inventer des statistiques ou un volume d’activité.
7. Utiliser les libellés de statut compréhensibles (« Nouveau », « Qualifié », « Converti », « Écarté ») tout en conservant les codes API dans la couche d’adaptation.

## Corrections backend de cette tranche

- Le contrat OpenAPI exigeait `Idempotency-Key` pour la création d’un lead, mais le contrôleur et le service l’ignoraient. Le correctif branche le header au service et réutilise `Phase8IdempotencyKey` : même acteur, organisation, opération, clé et payload normalisé donnent le même lead; payload divergent donne `409`. Lead, reçu d’idempotence, audit et Outbox sont écrits dans la même transaction. Les contrôles CRM sont rejoués avant toute restitution.
- La lecture directe d’un lead manquait; le correctif ajoute la route tenant-scoped et son contrat OpenAPI.
- Le DTO validait la longueur avant que le service ne retire les espaces; une valeur blanche pouvait atteindre le service vide. Le trim avant validation ferme cet écart sans changer le texte effectivement persisté pour les noms valides.
- Aucune migration n’est nécessaire : la table et l’unicité d’idempotence existent déjà.

## Limites constatées et suite séparée

- Le contrat OpenAPI annonce aussi des clés d’idempotence sur les commandes Opportunities/status et l’acceptation d’invitation, alors que les contrôleurs correspondants ne les consomment pas. Le premier parcours CRM n’utilise pas ces commandes; aligner ces opérations est un suivi distinct à traiter avant leur exposition dans l’interface.
- La liste utilise actuellement un ordre chronologique croissant. Pour éviter un changement implicite de pagination, cette tranche garde l’ordre existant; la vue de succès doit utiliser la réponse créée et la route de détail, pas supposer que le lead apparaîtra en tête de liste.
- La persistance sécurisée d’une session navigateur, la récupération de mot de passe, le déploiement/staging et les opérations de production ne sont pas ajoutés ni déclarés résolus par cette tranche.
- Le pilote gratuit de 90 jours reste une attribution administrée de droits temporaires; aucun checkout, paiement obligatoire ou conversion automatique n’est introduit.

## Vérifications attendues dans la PR

La CI GitHub-hosted doit valider l’intégration PostgreSQL des cas suivants : header absent/invalide, nom vide après trim, création et lecture dans le tenant, rejeu identique, conflit sur payload divergent, deux créations concurrentes avec la même clé (une seule ligne/audit/Outbox), accès refusé quand CRM est désactivé et échec d’accès inter-tenant. OpenAPI, typecheck, lint, migration checks et suites habituelles restent obligatoires. Aucun test lourd n’est exécuté sur le poste local.

