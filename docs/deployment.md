# Déploiement cible

Le profil local ci-dessous sert aux exercices sur données fictives. La topologie de production reste à valider. Le dépôt ne déclenche aucun déploiement par lui-même.

## Installation de simulation sur monserveur

Importer [Studio](../deploy/infrastructure.yaml) avec init.sh et [Postiz](../deploy/postiz.yaml) avec temporal.yaml dans Infrastructure. Traefik joint studio_edge et social_edge. Sa configuration dynamique dirige uniquement /mcp et les deux routes de découverte vers studio-mcp sur le port 8080. Les contrôles de santé restent privés. Le domaine social.asterie.eu rejoint postiz sur le port 5000. Garder la protection postiz-init jusqu’à création du compte propriétaire et vérification de la fermeture des inscriptions. Le mot de passe temporaire du compte HTTP studio est dans ~/store/config/postiz/first-access sur le serveur. Retirer cette protection avant les callbacks Meta et vérifier la destination Page Facebook.

Créer les cinq fichiers admin_password, studio_password, backup_key, image_token et text_token avec des valeurs indépendantes de 32 octets en hexadécimal dans STUDIO_SECRETS_DIR, répertoire privé hors dépôt. Conserver la clé de sauvegarde hors hôte de façon sécurisée. Les variables sensibles Postiz sont gérées par Infrastructure. Les API privées texte et image accèdent à la base. Les workers simulés accèdent uniquement à leur API. Aucun lien de publication entre les deux stacks.

## Activer les moteurs réels

Le serveur Studio déployé convient, seuls les deux workers changent. Leurs images sont construites sur l’hôte et ne sont pas publiées (D23). Depuis monserveur, avec le SHA complet du commit validé :

```sh
SHA=<sha-complet>
for role in text image; do
  docker build -f deploy/workers.Dockerfile --target $role-worker \
    -t asterie-$role-worker:$SHA "https://github.com/valcriss/asterie-studio.git#$SHA"
done
```

La stack exige désormais `TEXT_WORKER_IMAGE` et `IMAGE_WORKER_IMAGE`, y compris en simulation, où elles reprennent la valeur de `STUDIO_IMAGE`. Pour activer un moteur, renseigner ensemble les quatre variables de son rôle.

| Variable | Texte | Image |
| --- | --- | --- |
| `*_WORKER_IMAGE` | `asterie-text-worker:<sha>` | `asterie-image-worker:<sha>` |
| `*_WORKER_PULL_POLICY` | `never` | `never` |
| `*_WORKER_MODE` | `claude` | `codex` |
| `*_EGRESS_INTERNAL` | `false` | `false` |

Après déploiement, le titulaire connecte chaque compte dans son conteneur, sans copier de session depuis un autre poste :

```sh
docker exec -it asterie-studio-text-worker-1 claude auth login
docker exec -it asterie-studio-image-worker-1 codex login --device-auth
```

Une tâche demandée avant la connexion suspend le moteur : utiliser `engine_resume` ensuite. Les sessions vivent dans les volumes `text_session` et `image_session`, hors sauvegarde. La sortie réseau des workers n’est pas filtrée par destination.

Retour arrière : supprimer les variables de mode, de sortie et de politique de tirage, remettre les images des workers sur `STUDIO_IMAGE`, redéployer.

La révision 15 de `asterie-studio`, déployée le 13 décembre 2026, active les deux moteurs avec les images du commit `2879831`. Seuls les workers ont été recréés.

La révision 18, déployée le 14 décembre 2026, met le serveur et les deux workers sur les images du commit `8993f97`, construites sur l’hôte (visuel complet, D24). Retour arrière : remettre `STUDIO_IMAGE` et les deux images de workers de la révision 15.

### Références par défaut

`DEFAULT_REFERENCE_IDS` (studio-mcp, facultative) contient jusqu’à trois `assetId` de références approuvées, séparés par des virgules. Ils sont joints quand `campaign_generate` reçoit `referenceIds` vide. Une référence rejetée ou inconnue dans cette liste fait refuser la génération.

La révision 21, déployée le 14 décembre 2026, met le serveur sur l’image du commit `fbb3e70` et renseigne les trois références par défaut ; les workers restent sur `8993f97`.

Depuis le 14 décembre 2026, `social.asterie.eu` est protégé par Authentik (application `postiz`, réservée au titulaire) à la place du mot de passe temporaire. La configuration précédente est conservée sur l’hôte dans `dynamic.yml.avant-social-authentik`. La route Traefik `social-uploads` rend publics en lecture seule les fichiers `.png` et `.jpg` de `/uploads`, que Facebook va chercher par leur adresse ; la configuration précédente est dans `dynamic.yml.avant-social-uploads`.

### Activer les brouillons Postiz

1. Dans Postiz, créer la clé d’API (Settings, Public API). La saisir dans Infrastructure, stack `asterie-studio`, variable sensible `POSTIZ_API_KEY`.
2. Déployer l’image contenant la migration 008 et le réseau `social_edge` sur studio-mcp.
3. Lancer `channels`, puis `page` avec l’intégration de la Page de Le Budget et son identifiant, depuis un terminal interactif.

Retour arrière : l’image précédente refuse de démarrer sur le schéma 008. Retirer la clé désactive les brouillons sans changer d’image.

La révision 23, déployée le 14 décembre 2026, met le serveur sur l’image du commit `1d32295`, avec la migration 008 et le réseau `social_edge` sur studio-mcp. `POSTIZ_API_KEY` reste à renseigner.

## Publication d’une version

Pousser un tag de version, par exemple `1.2.3`, `v1.2.3` ou `1.2.3-rc.1`, sur le commit validé. Les métadonnées SemVer avec + sont exclues. Le workflow images.yml rejoue les contrôles de la CI, y compris PostgreSQL, la stack simulée et la restauration, avant connexion au registre. Il publie les images Linux AMD64 asterie-studio et asterie-ops sous ghcr.io/valcriss, chacune avec le SHA complet et le tag Git exact. Le lancement manuel sur main conserve uniquement le SHA. Aucun alias latest ni déploiement automatique. Le label OCI org.opencontainers.image.source du Dockerfile lie les deux images au dépôt.

Relever les deux empreintes du manifeste. Sur un dépôt public, configurer un accès en lecture aux paquets GHCR privés sur l’hôte. Le workflow export.yml est réservé aux dépôts privés pour éviter de distribuer les images via les artefacts publics. Sur un dépôt privé, en cas de refus du registre par l’hôte, lancer export.yml avec le SHA complet, comparer les deux empreintes aux journaux de publication, vérifier le SHA-256 de studio.tar.gz avant docker load et contrôler les identifiants des images importées. Utiliser alors les tags du SHA complet et ajouter `pull_policy: never` aux services Studio et ops dans la révision Infrastructure. L’archive GitHub expire après un jour. Réimporter avant toute recréation sur un hôte vierge. Avec accès direct au registre, préférer les références par empreinte du modèle.

## État vérifié le 13 décembre 2026

Studio r5 utilise les deux images publiques du [tag 0.1.0-rc.1](https://github.com/valcriss/asterie-studio/tree/0.1.0-rc.1). Leurs empreintes ont été vérifiées sur monserveur après téléchargement anonyme et comparées à la [publication CI](https://github.com/valcriss/asterie-studio/actions/runs/49151186729). Ops est chargé à la demande via le profil maintenance. Pour les mises à jour, renseigner STUDIO_IMAGE et STUDIO_OPS_IMAGE dans Infrastructure au format `ghcr.io/valcriss/nom:version@sha256:empreinte`. Utiliser le modèle Compose sur main corrigé après ce tag. Les références simples `${STUDIO_IMAGE}` et `${STUDIO_OPS_IMAGE}` permettent à Infrastructure de détecter le registre. La révision précédente r4 utilisait un import local avec pull_policy never.

La révision r6 renseigne MCP_SUBJECT avec le sujet du titulaire. Le fournisseur Authentik et l’application asterie-studio sont décrits en D21. Le connecteur Claude a été vérifié avec une campagne fictive le 13 décembre 2026.

## Mise à jour de Studio sans build sur le serveur

Ne plus construire l’image Studio sur monserveur : un build sans `--target runtime` produit l’image ops, qui refuse de démarrer. Pousser un tag SemVer sur main (images.yml) puis tirer `ghcr.io/valcriss/asterie-studio:<tag>@sha256:<empreinte du manifeste relevée dans les journaux de publication>`. Sauvegarder le `.env` de la stack, remplacer STUDIO_IMAGE, recréer seulement `studio-mcp text-api image-api` avec le nom de projet existant (`docker compose -p asterie-studio up -d --no-deps …`), vérifier les services sains et la réponse 401 anonyme sur `/mcp`, et conserver l’ancienne valeur pour un retour arrière. Reporter la valeur dans Infrastructure.

Postiz reste en r3. Postiz v2.26.4 et dépendances par empreinte. Les deux réseaux ont été raccordés à chaud à Traefik. La révision manage r31 enregistre ces rattachements pour le prochain déploiement, sans redémarrage de la passerelle existante. Conserver cette modification lors des révisions ultérieures.

Sur disques chargés, laisser finir la synchronisation initiale. Les délais PostgreSQL sont de dix minutes. Le contrôle Docker de Postiz accepte la redirection de la racine avant la disponibilité du backend. Contrôler aussi les réponses 200 de /auth et /api/auth/can-register sous protection HTTP. Ne jamais journaliser une URL de redirection contenant des identifiants.

## Topologie cible avec fournisseurs réels

Deux stacks distinctes dans Infrastructure sur monserveur. Conserver la définition gérée dans Infrastructure comme référence pour la production. Ne jamais lancer une ancienne copie Compose sur le même projet.

| Service Studio | Réseaux logiques | Stockage |
| --- | --- | --- |
| server | accès MCP via Traefik si retenu, backend privé, lien privé Postiz | médias, secrets applicatifs |
| postgres | base privée accessible au serveur seul | données PostgreSQL |
| worker-codex | API interne et sortie fournisseur | session Codex privée, travail temporaire |
| worker-claude | API interne et sortie fournisseur | session Claude privée, travail temporaire |

Le rendu peut rester intégré. Déclarer explicitement chaque réseau partagé dans les stacks concernées, y compris côté Traefik. Aucun port de base ou worker exposé. Vérifier les noms DNS et les collisions d’alias. Choisir les domaines et les contraintes OAuth avant ouverture publique. Distinguer les routes de retour des réseaux sociaux de l’interface d’administration.

## Livraison proposée

1. Créer `deploy/compose.yaml`, un exemple de configuration sans valeurs sensibles et un profil de simulation. Documenter au minimum `STUDIO_IMAGE_TAG`, `STUDIO_TIMEZONE`, `POSTIZ_BASE_URL`, `WORKER_MODE` et `PUBLISH_ENABLED`. Par défaut, simulation et diffusion désactivée. Référencer les secrets par fichiers privés.
2. En CI, vérifier `docker compose -f deploy/compose.yaml config -q` avec paramètres factices. Construire les images, tester les contrôles de santé et scanner les dépendances. Les tests de pull request ne publient aucune image.
3. Sur livraison autorisée, publier sur GHCR une version immuable liée au commit, relever ses empreintes et épingler les images. Aucun tag flottant en production.
4. Sauvegarder la révision active, la base et les médias. Appliquer les migrations une seule fois. Démarrer le serveur, vérifier la disponibilité puis activer les workers un à un.
5. Contrôler depuis le client le catalogue MCP, une campagne fictive, les restrictions n8n et l’accès à Postiz sans diffusion. Confirmer les réseaux et les versions dans Infrastructure après recréation.
6. Activer les écritures uniquement après les tests de consentement et une autorisation explicite. Indiquer dans le suivi version, date et résultat sans secret.

## Sauvegarde et retour arrière

Suspendre les écritures pour obtenir un ensemble cohérent base et médias. Chiffrer les sauvegardes, conserver un manifeste d’empreintes et tester une restauration sur un environnement isolé sans sorties sociales. Les sessions personnelles sont à réauthentifier séparément.

En cas d’échec, désactiver les envois, suspendre les workers et rétablir les images précédentes si le schéma le permet. Sinon restaurer ensemble base et médias après évaluation des changements intervenus. Comparer les envois avec le calendrier Postiz avant reprise. Un retour arrière local ne retire aucune publication distante.

## Exercice local P10

Depuis la racine avec Docker Compose, Node et npm, exécuter npm ci puis les trois commandes suivantes.

```sh
docker compose -f deploy/compose.yaml --profile '*' config -q
docker compose -f deploy/compose.yaml --profile '*' build server ops
npm run test:recovery
```

Le test crée deux projets Compose aléatoires sur des réseaux internes distincts, sans ports publiés. Il génère quatre secrets temporaires, une campagne, une publication, une source et un portrait. Il contrôle la disponibilité HTTP et PostgreSQL, arrête le serveur source, archive la base et ses médias puis restaure sur des volumes différents. Il vérifie la même empreinte logique des tables et les SHA-256 des fichiers, le calendrier vide et le retour sur la source. Il supprime uniquement ses propres projets et volumes jetables. Une clé incorrecte, une archive tronquée ou altérée et une seconde restauration dans la même cible doivent échouer.

### Maintenance manuelle sur une simulation

Le [profil](../deploy/compose.yaml) utilise les variables de [l’exemple](../deploy/example.env) exportées dans le terminal. STUDIO_IMAGE_TAG désigne les images locales, STUDIO_TIMEZONE vaut Europe/Paris. WORKER_MODE est figé à simulated et PUBLISH_ENABLED à false. POSTIZ_BASE_URL est ignoré. Le profil de reprise ne lance ni CLI, ni worker, ni connecteur Postiz. Les services MCP distants et Traefik restent exclus.

Définir STUDIO_SECRETS_DIR hors dépôt, dans un répertoire privé. Y placer quatre fichiers nommés admin_password, studio_password, http_token et backup_key, chacun avec 32 octets aléatoires indépendants encodés en 64 caractères hexadécimaux minuscules sans retour chariot. Autoriser la lecture par les utilisateurs des conteneurs concernés. Sauvegarder la clé séparément des archives. Une restauration utilise la même backup_key et peut utiliser de nouveaux mots de passe dans la cible.

Après compilation TypeScript et construction des images, les commandes suivantes illustrent un exercice local. Utiliser des noms de projets et un fichier d’archive neufs. La commande seed est réservée à une source de démonstration vide.

```sh
docker compose -f deploy/compose.yaml -p studio_source up -d --wait postgres
docker compose -f deploy/compose.yaml -p studio_source run --rm --no-deps -T ops seed
npm run backup -- studio_source ../exercice.asterie
docker compose -f deploy/compose.yaml -p studio_reprise up -d --wait postgres
npm run restore -- studio_reprise ../exercice.asterie
docker compose -f deploy/compose.yaml -p studio_reprise up -d --wait server
docker compose -f deploy/compose.yaml -p studio_reprise run --rm --no-deps -T ops check
```

Suspendre toutes les écritures avant une sauvegarde. Les commandes locales exigent que PostgreSQL soit le seul service actif du projet. Les tables du schéma public sont verrouillées en lecture partagée pendant la capture. L’archive ASTERIE1 contient le dump PostgreSQL 17, les seuls fichiers référencés par uploads, la date et les empreintes. Elle est chiffrée et authentifiée avec AES-256-GCM. Taille totale plafonnée à 96 Mio après encodage, traitement en mémoire réservé aux petits jeux de test. Aucune session de CLI n’est sauvegardée.

### Exploitation et retour arrière

Consulter docker compose ps et la sortie de ops check. Ce contrôle ponctuel relit les tables et fichiers, il peut brièvement bloquer des écritures. incidents compte les tâches bloquées ou échouées, expired les baux expirés et reconcile les envois à examiner. En cas d’écart, garder les envois suspendus et examiner chaque ligne avant reprise.

La restauration suppose un schéma public et un volume de médias vides. Elle conserve le schéma public préexistant et ses droits. Vérifier la sortie finale avant de lancer un serveur. En cas d’échec après import SQL, isoler la cible incomplète et recommencer sur une nouvelle cible vide. La base et le volume ne forment pas une transaction atomique. Pour revenir à la source intacte, arrêter le serveur de reprise, redémarrer le serveur source avec son image compatible et comparer le résultat de ops check. Ne pas supprimer les volumes source. Ce scénario ne teste ni rétrogradation du schéma ni annulation à distance.
