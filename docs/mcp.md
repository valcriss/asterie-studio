# Contrat MCP cible

Transport distant Streamable HTTP sans session via POST sur `https://studio.asterie.eu/mcp`. Démarrage avec `npm run mcp:remote`. Découverte sur `/.well-known/oauth-protected-resource/mcp`. Le serveur attend un JWT RS256 dont l’émetteur est `MCP_ISSUER` (avec barre finale, clés sous `jwks/`), l’audience est l’URL complète du MCP et la portée inclut `studio:prepare`. Le client (`azp` ou `client_id`) et le sujet doivent correspondre à `MCP_CLIENT_ID` et `MCP_SUBJECT`. La configuration associe ce sujet à `PRINCIPAL_ID` et `BRAND_ID`. Tant que le fournisseur Authentik et le sujet ne sont pas configurés, l’accès reste fermé. `studio_context` fournit la marque. `post_approve` prépare une prévisualisation et la planification reste exclue du transport distant.

L’identité et les droits proviennent de la session authentifiée. Les outils ne prennent ni commande système, ni chemin local, ni secret. Les noms sont ceux de Studio.

## Conventions

Identifiants UUID, dates ISO 8601, versions entières positives. Chaque mutation exige un `requestId` unique. Rejouer la même requête rend le résultat enregistré. Réutiliser la clé avec un autre contenu produit `IDEMPOTENCY_CONFLICT`. Refuser les champs inconnus.

| Outil | Entrées métier | Résultat |
| --- | --- | --- |
| brand_get | brandId | charte, version, destinations accessibles |
| references_list | brandId, filtre et curseur facultatifs | médias validés, aperçu et curseur suivant |
| campaign_create | brandId, brief, startDate, endDate, destinationIds | campaignId, état brouillon |
| campaign_generate | campaignId, topicCount, referenceIds | jobIds et dépendances |
| generation_status | jobId | état, progression connue, résultat ou erreur |
| campaign_get | campaignId | sujets, versions, textes, médias, validations et envois |
| campaign_history | brandId, curseur facultatif | campagnes récentes et sujets déjà abordés |
| asset_import | brandId, uploadId, kind | assetId après contrôle du [dépôt HTTP](api.md) |
| visual_preview | assetId | image intégrée au message MCP et dimensions, empreinte du rendu original |
| visual_regenerate | postId, expectedVersion, instructions, referenceIds | jobId, source préservée |
| post_update | postId, expectedVersion, caption ou assetIds ou les deux | nouvelle version, empreinte et accord révoqué |
| post_approve | postId, expectedVersion, contentHash | approvalId et horodatage |
| campaign_schedule | campaignId, items | résultat par publication, créneau, état, référence externe si disponible |

## Consentement

Présenter le compte et le réseau, le texte complet et le visuel final avant approbation. La programmation exige une instruction utilisateur explicite et un récapitulatif des horaires. Une même réponse humaine peut autoriser les deux opérations. Enregistrer séparément les deux actes. Refuser aux identités techniques les droits d’approbation et d’envoi. Un booléen généré par un modèle ne prouve pas une validation. Vérifier la capacité du client à exiger une confirmation humaine avant d’activer les écritures distantes. À défaut, limiter la sortie aux brouillons.

Exemple de structure de `items`, avec identifiants fictifs.

```json
[{
  "postId": "11111111-1111-4111-8111-111111111111",
  "expectedVersion": 3,
  "approvalId": "22222222-2222-4222-8222-222222222222",
  "scheduledAt": "2027-01-18T18:30:00+01:00",
  "timezone": "Europe/Paris"
}]
```

Vérifier l’appartenance de chaque ligne à la campagne. Rejeter les doublons dans une même demande. Ne jamais programmer les publications absentes de la liste. Une erreur métier est renvoyée avec `isError`, code stable, message français et identifiant de corrélation. Pour un succès partiel, renvoyer chaque résultat explicitement. Voir [Postiz](postiz.md).

## Prototype local

Transport stdio avec brand_get, campaign_create et campaign_get. requestId UUID obligatoire pour créer. Un brouillon renvoie status draft, la sélection destinationIds et topics vide à la lecture. Les résultats sont sérialisés en JSON dans un bloc texte. Voir le [démarrage](../README.md).

Le prototype inclut aussi asset_import, visual_preview et references_list. Voir le [parcours de revue](../README.md). visual_preview fournit un bloc image PNG et un bloc texte JSON avec assetId, width, height, sha256 de l’original et exportSha256 du PNG transmis. references_list retourne items et nextCursor par pages de 20 références validées, sans filtre supplémentaire ni miniature.

## Génération simulée et secours

campaign_generate accepte campaignId, requestId, topicCount de 1 à 3 et referenceIds de 0 à 3 références validées distinctes. La réponse contient jobIds et dependencies. generation_status reçoit jobId et fournit état, tentative, moteur suspendu éventuel, préalable, erreur et résultat. Quand la rédaction fournit visual, le résultat image contient aussi renderId : visuel final avec ses textes, à relire puis préparer sans visual_compose ([D24](decisions.md)). Avec referenceIds vide, les références par défaut configurées sur le serveur sont utilisées.

generation_import reçoit jobId, requestId et result. Pour le texte, fournir scenario, facebook et instagram dans result. Pour l’image, fournir assetId d’un média source déjà importé dans la marque. La rédaction doit être terminée. Seules les tâches en attente, bloquées ou échouées acceptent cet import. Après résolution d’un incident, engine_resume reçoit kind (text ou image) et requestId. Les tâches déjà remplacées manuellement sont conservées. Aucun de ces outils ne donne un accord de programmation.

## Composition P6

brand_get expose aussi brandVersionId. Utiliser de préférence la version figée retournée par campaign_get. Appeler visual_compose avec requestId, brandVersionId, sourceId (assetId d’une source), category, title, subtitle, signature et éventuellement monthlyCents entier de 0 à 999999. Chaque texte occupe une seule ligne de 56 caractères maximum. Une ligne trop large ou un glyphe absent entraîne INVALID_INPUT.

Le résultat contient assetId et spec. Appeler visual_preview avec cet assetId pour examiner le rendu. Sans logo dans la version de charte, une fleur de démonstration est utilisée et spec.demo vaut true. Un logo référencé indisponible provoque un refus. La composition ne valide ni le contenu ni une publication.

## P7 local

- campaign_history prend brandId et éventuellement cursor. Il retourne les vingt campagnes les plus récentes avec leurs angles et nextCursor.
- campaign_prepare prend campaignId, requestId et items, une à trois paires imageJobId et renderId. Chaque rendu doit provenir de la source de cette tâche et de la charte figée. Une position déjà occupée provoque VERSION_CONFLICT. Les générations ultérieures restent disponibles par generation_status.
- campaign_get fournit topics et leurs posts courants, avec légende exacte, identifiants ordonnés des rendus, destination figée, version, empreinte et éventuel accord. Utiliser visual_preview pour chaque assetId.
- post_update prend postId, expectedVersion, requestId et au moins un champ parmi caption et assetIds. Les champs absents sont conservés. Une correction identique garde la version et son accord.
- post_approve prend postId, expectedVersion, contentHash et requestId. En local, il retourne confirmation_required, le contenu complet et les PNG. Seul le [parcours interactif](../README.md) enregistre l’accord. Le client doit relire campaign_get pour obtenir approvalId et approvedAt. Un accord ne vaut jamais instruction de programmation.

Aucune route HTTP ne permet d’approuver. La validation interactive est une mesure de prototype sur poste de confiance. Elle ne constitue pas une authentification distante.

## P8 simulé

campaign_schedule accepte campaignId, requestId et une à six lignes items selon le format ci-dessus. Indiquer les secondes et le décalage explicite de Paris. campaign_draft utilise les mêmes lignes sans scheduledAt ni timezone. Un doublon, une autre campagne ou un accord invalide bloque la proposition. Les deux outils retournent confirmation_required, simulation et le récapitulatif. Aucun envoi depuis MCP. Voir la [commande de confirmation locale](../README.md).

campaign_get conserve le statut éditorial draft et fournit séparément deliveries. Chaque ligne porte deliveryId, postId, versionId, status, scheduledAt en heure de Paris ou null, timezone, remoteId, errorCode et simulation. Seuls les comptes sélectionnés sont traités.

## Changer la date (D28)

`campaign_reschedule` prend requestId, campaignId et une à six lignes `{postId, scheduledAt}`, avec une heure de Paris comme `2027-01-13T18:00` (ajouter `+01:00` ou `+02:00` si elle existe deux fois). Il n’est proposé que par le serveur distant, avec la clé Postiz. Toutes les lignes sont vérifiées avant le premier envoi ; un refus rend `RESCHEDULE_REFUSED` et ne change rien. Les publications doivent être réelles, au statut `scheduled`, non modifiées dans Postiz, avec une date actuelle et une nouvelle date à au moins 6 heures. L’approbation d’origine est réutilisée. Chaque ligne rend son état ; en cas d’`uncertain`, relire la campagne et vérifier Postiz avant toute autre demande.

## Programmer et annuler (D29)

`campaign_publish` prend campaignId et une à six lignes `{postId, contentHash, scheduledAt}`. Avant de l’appeler, montrer les visuels, les textes complets, les comptes et la date, et obtenir l’accord de l’utilisateur. contentHash est celui lu par campaign_get. La date suit le format de `campaign_reschedule`, à au moins une heure. Un brouillon intact est réutilisé ; une répétition à l’identique ne renvoie rien à Postiz. Un refus rend `PUBLISH_REFUSED`.

`campaign_unschedule` prend campaignId et postIds. Il remet en brouillon des publications `scheduled` non modifiées dans Postiz.

Ces deux outils n’existent que sur le serveur distant avec la clé Postiz. Celui-ci ne propose alors plus `post_approve`, qui renvoyait l’agent vers une confirmation locale. En cas d’`uncertain`, vérifier Postiz avant toute autre demande.

Chaque outil déclare une description et les annotations MCP `readOnlyHint`, `destructiveHint`, `idempotentHint` et `openWorldHint`, comme le MCP d’Infrastructure que ChatGPT accepte : lecture seule pour les consultations, écriture non destructive pour les mutations rejouables par requestId, destructif et ouvert sur l’extérieur pour `campaign_publish` et `campaign_unschedule`. Un test de régression vérifie la présence de ces métadonnées. Les clients qui envoient `server/discover` reçoivent un refus de version de protocole, puis se replient sur `initialize` : comportement du SDK, conservé.
