# Asterie Studio — Instructions aux agents

## Avant de commencer

1. Lire le [cadrage](docs/cadrage.md), les [décisions](docs/decisions.md) et la [roadmap](docs/roadmap.md). Vérifier `git status -sb`. Préserver les travaux existants.
2. Suivre la demande de l’utilisateur. En autonomie, choisir une tâche prête, avec dépendances vérifiées. Consulter les [tests](docs/testing.md) et la [sécurité](docs/security.md).
3. Lire les spécifications utiles. L’[architecture](docs/architecture.md) répartit les responsabilités, le [modèle de données](docs/database.md) fixe les invariants. [MCP](docs/mcp.md) et [HTTP](docs/api.md) partagent les mêmes services. Voir les [workers](docs/workers.md), [Postiz](docs/postiz.md) et le [déploiement](docs/deployment.md).
4. Signaler les contradictions affectant le consentement, les coûts ou les données. Consigner les choix durables dans le journal des décisions.

## Développement

- TypeScript strict, identifiants anglais, messages utilisateur et documentation en français. Valider les entrées aux frontières. Ajouter un test de régression à chaque correction.
- Le dépôt commence avec de la documentation. Les commandes suivantes sont à créer en P1. Ne pas annoncer leur réussite avant exécution.
- Après création du verrou npm, utiliser `npm ci` puis `npm run lint`, `npm run typecheck`, `npm test`, `npm run build` et `git diff --check`. Avec PostgreSQL de test, ajouter `npm run test:integration`.
- Tests ordinaires sans comptes réels. Aucun secret dans le dépôt. Copilot exclu. Ne pas publier, déployer ou consommer une API payante sur la seule foi de la roadmap.

## Fin de tâche

Actualiser les contrats touchés et la ligne de suivi avec preuve, tests et limites. Une simulation réussie ne valide pas une intégration réelle. Résumer les modifications, les vérifications et la prochaine étape.
