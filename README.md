# Asterie Studio

Prototype local pour créer et retrouver des campagnes en brouillon. Voir la [roadmap](docs/roadmap.md).

## Démarrage

Depuis la racine, avec Node 24 ou 26 et npm, exécuter `npm ci`, puis `npm run build`. Sans DATABASE_URL, `npm start` expose le contrôle de vie sur http://127.0.0.1:8080/health/live. La disponibilité exige PostgreSQL migré et un répertoire média accessible.

## Essai avec PostgreSQL 17

Fournir TEST_DATABASE_URL dans l’environnement, vers une base jetable nommée studio_test dont le rôle peut créer des schémas. Ne pas utiliser de données réelles.

1. Exécuter `npm run test:integration`. Le test utilise un schéma temporaire.
2. Exécuter `npm run demo`. Chaque lancement ajoute une marque fictive, deux comptes et une campagne dans le schéma par défaut. Conserver les identifiants affichés.
3. Définir DATABASE_URL avec la même URL, BRAND_ID avec brandId et PRINCIPAL_ID avec un UUID propre à chaque client. Les migrations sont appliquées au démarrage depuis le dossier migrations.
4. Pour MCP, lancer directement `node dist/packages/server/src/mcp.js` depuis la racine avec ces variables. Appeler campaign_get avec campaignId. Le processus local hérite des droits de son lanceur.
5. Pour HTTP, ajouter HTTP_TOKEN, un secret aléatoire d’au moins 32 caractères ASCII sans espace, puis lancer `npm start`. Envoyer Authorization Bearer et ce jeton en en-tête. Consulter `GET /v1/campaigns/{campaignId}`. Pour créer un autre brouillon, utiliser `POST /v1/campaigns` avec un en-tête Idempotency-Key UUID et les seuls champs brandId, brief, startDate, endDate et destinationIds du JSON de démonstration.

Ne pas exposer ces processus à distance. Aucune connexion sociale ni génération IA.

## Vérifications

Après `npm ci`, exécuter `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`, `npm run test:integration` et `git diff --check`. Le test PostgreSQL requiert TEST_DATABASE_URL.

## Références locales

Créer un répertoire privé hors du dépôt, sans lien symbolique. Définir MEDIA_DIR avec son chemin absolu pour les processus HTTP, MCP et de revue. Réserver HTTP_MEDIA=1 au serveur HTTP d’import avec un jeton distinct de celui des automatisations.

1. Envoyer un seul champ multipart file à POST /v1/uploads avec le jeton et une nouvelle Idempotency-Key UUID. Le PNG doit faire au plus 5 Mio, 5 000 pixels par côté et 12 mégapixels.
2. Dans l’heure, appeler asset_import via MCP avec brandId, uploadId, requestId UUID et kind égal à reference, source ou logo. Conserver assetId.
3. Appeler visual_preview avec assetId. Examiner le PNG et relever sha256, empreinte de l’original.
4. Pour une référence uniquement, lancer après examen humain `npm run review -- <assetId> approved <sha256>` ou remplacer approved par rejected. Cette commande locale utilise les mêmes variables que MCP. Elle ne donne aucun accord de diffusion.
5. Appeler references_list avec brandId puis éventuellement cursor pour parcourir les références validées.

Les fichiers expirés ou orphelins ne sont pas purgés automatiquement. Réserver le prototype aux essais sur volume privé. Voir [OpenAPI](docs/openapi.json).

## Simuler trois sujets

Après compilation et création de la campagne fictive, utiliser la même base, la même marque et le même volume privé pour les serveurs. Le simulateur produit des légendes fixes et des aplats de couleur, sans appel externe.

1. Appeler campaign_generate par MCP avec campaignId, requestId UUID, topicCount égal à 3 et referenceIds égal à []. Conserver les six jobIds.
2. Démarrer deux instances supplémentaires de npm start. Définir WORKER_KIND=text et HTTP_PORT=8081 pour la première, WORKER_KIND=image et HTTP_PORT=8082 pour la seconde. Donner à chacune son propre PRINCIPAL_ID UUID et un HTTP_TOKEN aléatoire distinct. Ne pas définir WORKER_KIND sur le serveur de préparation.
3. Dans un environnement séparé sans accès à la base ni aux médias, lancer npm run simulate avec WORKER_PORT=8081 et WORKER_TOKEN correspondant au serveur texte. Refaire avec le port 8082 et le jeton image. Chaque processus s’arrête dès que sa file ne propose plus de travail.
4. Appeler generation_status avec chaque jobId. Pour un résultat image, utiliser visual_preview avec result.assetId. Voir le [protocole de secours](docs/mcp.md).

Le test d’intégration automatise ce scénario sur PostgreSQL jetable, avec des ports locaux attribués dynamiquement.

## Composer le portrait de démonstration

Après npm ci, exécuter `npm run portrait` depuis la racine. Le moteur réutilise [l’illustration synthétique](examples/portrait/source.png) créée avec imagegen pour le cas du canapé. Aucun appel IA ni accès à la base pendant cette commande. Elle régénère le [PNG 1080 × 1350](examples/portrait/portrait.png), son [aperçu mobile](examples/portrait/mobile.png) et la [fiche technique](examples/portrait/portrait.json).

La fleur, la signature Atelier démo et le montant de 9,99 € sont fictifs. Ce visuel ne représente aucune offre commerciale. Pour composer à partir d’une source importée ou simulée, voir [visual_compose](docs/mcp.md).

## Relire et corriger une campagne

1. Après la simulation, composer chaque source par visual_compose avec la version de charte de la campagne. Conserver les identifiants de tâche image et de rendu.
2. Appeler campaign_prepare selon le [contrat MCP](docs/mcp.md). Retrouver la campagne par campaign_history puis campaign_get. Pour chaque sujet, vérifier les deux légendes, le nom et l’identifiant de la Page Facebook ou du compte Instagram.
3. Corriger une seule déclinaison avec post_update. Relire le résultat avec campaign_get puis post_approve pour voir ensemble texte, destination et PNG.
4. Si vous approuvez ce contenu précis, saisir dans un terminal interactif personnel, avec la configuration du serveur MCP et le principal humain, `npm run approve -- <postId> <version> <contentHash> <requestId>`. Utiliser les valeurs du récapitulatif, vérifier les identifiants et confirmer en saisissant APPROUVER. Consulter ensuite campaign_get. Aucun créneau n’est réservé.

Les anciens jeux de données sans identité sociale restent consultables. Pour tester P7 avec des destinations fictives identifiées, créer une nouvelle campagne avec npm run demo. Aucune Page réelle n’est configurée par ce script.

## Simuler Postiz

Utiliser une nouvelle campagne fictive créée par npm run demo après la migration 007. Suivre la préparation puis la validation locale ci-dessus. Aucun domaine externe, jeton Postiz ou compte Meta nécessaire.

1. Appeler campaign_schedule pour préparer les dates ou campaign_draft pour demander des brouillons sans date. Voir [MCP](docs/mcp.md). Cette étape ne crée aucun envoi.
2. Dans un terminal personnel avec le même principal, la même marque, la même base et le même volume que MCP, définir POSTIZ_SIMULATION=1. Exécuter `npm run schedule -- <requestId>`. Vérifier le mode, la liste exacte des comptes, les légendes, les médias et les horaires puis saisir SIMULER si cette sélection convient.
3. Relire campaign_get et sa liste deliveries. Pour comparer une ligne au calendrier fictif, exécuter `npm run reconcile -- <deliveryId>`. Après interruption, réconcilier avant toute reprise.
4. Si un refus est confirmé, proposer uniquement la ligne échouée avec un nouveau requestId puis confirmer. Une réponse incertaine exige un rapprochement. Un brouillon actif bloque une seconde création.

Le simulateur ne diffuse jamais. Son calendrier persiste en base, sans exécution à l’heure prévue. Les tests utilisent une base jetable et des erreurs injectées. Voir [les limites](docs/postiz.md).

## Vérifier la reprise après incident

Avec Docker Compose, suivre [l’exercice local P10](docs/deployment.md#exercice-local-p10). Après construction des deux images, `npm run test:recovery` vérifie la sauvegarde chiffrée, la restauration sur volumes distincts, la disponibilité et le retour sur la source. Il utilise uniquement des données fictives et des secrets éphémères. Les commandes de maintenance et limites sont décrites dans le guide.
