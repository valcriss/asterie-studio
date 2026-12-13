# Architecture technique proposée

Voir le [schéma fonctionnel](cadrage.md) et les [choix techniques](decisions.md).

| Chemin cible | Responsabilité |
| --- | --- |
| `packages/contracts` | Schémas Zod, identifiants, erreurs et événements |
| `packages/domain` | Campagnes, révisions et règles d’envoi indépendantes des CLI |
| `packages/server` | Services applicatifs, MCP, HTTP, PostgreSQL, stockage et client Postiz |
| `packages/workers` | Boucle de tâches et adaptateurs Codex et Claude |
| `packages/renderer` | Composition déterministe à partir des ressources approuvées |
| `migrations` et `deploy` | SQL ordonné et configuration Compose |

Seul le serveur possède les accès à la base et à Postiz. Les workers prennent leurs tâches via [HTTP privé](api.md). Le rendu peut démarrer dans le processus serveur. MCP et HTTP appellent les mêmes services applicatifs.

## Parcours d’une génération

1. Figer la version de charte, les références et la révision source. Créer les tâches et retourner leurs identifiants sans attendre les CLI.
2. Valider le scénario et les deux légendes avant de libérer l’illustration. Chaque sujet progresse indépendamment.
3. Contrôler et archiver le PNG brut. Composer le rendu avec les ressources officielles et conserver police, modèle et empreintes des entrées.
4. Créer une version par destination. Si la source a changé, conserver le résultat en proposition sans écraser les corrections.
5. Présenter le rendu final. Appliquer le [protocole Postiz](postiz.md).

## Pannes et mesures

Moteur indisponible, accepter un import manuel. Base inaccessible, suspendre les tâches. Postiz indisponible, conserver les accords et vérifier tout envoi incertain avant reprise.

Relier les événements par identifiants de campagne, tâche et publication. Mesurer attente, durée, reprises et erreurs par catégorie. Afficher « inconnu » si un quota n’est pas communiqué.
