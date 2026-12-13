# API HTTP interne proposée

Préfixe `/v1`, JSON UTF-8 sauf fichiers. Contrats partagés avec [MCP](mcp.md). Générer OpenAPI à partir des schémas validés et vérifier en CI que le document est à jour.

## Routes minimales

| Méthode et chemin | Droit | Entrée et résultat |
| --- | --- | --- |
| GET /health/live | supervision | 200 si le processus répond |
| GET /health/ready | supervision | 200 si base, schéma et stockage prêts, sinon 503 |
| POST /v1/campaigns | prepare | corps de campaign_create, 201 avec campaignId |
| POST /v1/campaigns/{id}/generate | prepare | topicCount et referenceIds, 202 avec jobIds |
| GET /v1/campaigns/{id} | read | 200 avec la vue de campaign_get |
| GET /v1/jobs/{id} | read | 200 avec état et résultat accessible |
| POST /v1/uploads | import | fichier multipart limité, 201 avec uploadId temporaire lié à la marque |
| GET /v1/assets/{id} | read | média autorisé, type contrôlé et empreinte |
| POST /v1/worker/claim | worker | rôle déduit de l’identité, 200 avec tâche et bail ou 204 |
| POST /v1/worker/jobs/{id}/heartbeat | worker | preuve du bail, 204 après renouvellement |
| POST /v1/worker/jobs/{id}/result | worker | preuve du bail, résultat texte structuré ou PNG multipart, 202 |
| POST /v1/worker/jobs/{id}/failure | worker | preuve du bail, code filtré, 202 |

Une tâche fournit les entrées nécessaires et des accès temporaires aux seuls fichiers associés. Aucune route publique de navigation dans les volumes. n8n dispose uniquement de `prepare` et `read` sur sa marque.

## Appels et erreurs

Chaque POST exige `Idempotency-Key` associé au principal et à l’opération. Générer une nouvelle clé par prise de tâche et par renouvellement. Renvoyer `X-Request-Id` pour le diagnostic. L’identité est validée avant la consultation des résultats en cache.

Exemple de demande de génération après création de campagne.

```json
{"topicCount":3,"referenceIds":["33333333-3333-4333-8333-333333333333"]}
```

| HTTP | Code | Réaction |
| --- | --- | --- |
| 400 / 422 | INVALID_INPUT | Corriger les champs |
| 401 / 403 | AUTH_REQUIRED / FORBIDDEN | Reconnecter ou vérifier les droits |
| 404 | NOT_FOUND | Ne pas révéler une autre marque |
| 409 | VERSION_CONFLICT / LEASE_EXPIRED / IDEMPOTENCY_CONFLICT | Relire avant nouvelle action |
| 413 / 415 | TOO_LARGE / UNSUPPORTED_MEDIA | Corriger le fichier |
| 429 / 503 | RATE_LIMITED / UNAVAILABLE | Respecter Retry-After si fourni |

Chaque erreur contient `code`, `message`, `requestId` et `retryable`. Une interruption réseau ne vaut pas échec définitif. n8n réutilise la même clé, consulte les tâches avec délai croissant et notifie une seule fois à l’état terminal. Aucun droit de publication.

## Prototype local

Clé de création UUID en en-tête uniquement. Un jeton Bearer représente une marque et un principal fixes. Voir le [démarrage](../README.md).

## Évolution médias du 13 décembre 2026

Le [contrat OpenAPI local](openapi.json) couvre les routes implémentées. Le régénérer avec npm run openapi. npm test contrôle sa synchronisation. La disponibilité teste désormais la base migrée et le volume. POST /v1/uploads et GET /v1/assets/{id} exigent HTTP_MEDIA=1. Le second renvoie un PNG réencodé et X-Content-SHA256 calculé sur les octets transmis. Voir les [limites](../README.md).

## Rôles P5

Le serveur de préparation ajoute POST /v1/campaigns/{id}/generate et GET /v1/jobs/{id}. Les instances WORKER_KIND exposent uniquement la santé et les routes worker du contrat OpenAPI. Le rôle provient de la configuration serveur. Envoyer X-Lease-Token pour toute opération sur une tâche réservée, y compris GET /v1/worker/jobs/{id}/references/{assetId}. Le résultat texte est JSON, le PNG utilise un champ multipart file. Vérifier state et errorCode après un 202. Une nouvelle clé est requise à chaque renouvellement.

P7 enrichit GET /v1/campaigns/{id} avec les sujets, versions courantes, destinations, médias et états de validation. Le contrat OpenAPI est actualisé. Les corrections et confirmations restent hors HTTP.

P8 expose les résultats simulés dans deliveries sur GET /v1/campaigns/{id}. Aucun droit de programmation ou d’approbation sur HTTP Studio. Le serveur HTTP de test du connecteur est éphémère et distinct.
