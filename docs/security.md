# Sécurité et limites de confiance

## Accès minimaux

| Identité | Autorisé | Interdit |
| --- | --- | --- |
| Utilisateur identifié via MCP | Lire et préparer sa marque, confirmer une version et son créneau | Accéder aux secrets ou changer de marque sans droit |
| Agent MCP distant | Programmer à plus d’une heure le contenu présenté, déplacer, annuler (D28, D29) | Publier immédiatement, changer de compte |
| n8n | Créer et suivre une campagne de sa marque | Approuver, programmer, changer de compte |
| Worker Claude ou Codex | Réserver ses tâches, lire leurs entrées et écrire leurs résultats | Consulter les autres tâches, la base, Docker ou Postiz |
| Serveur Studio | Appliquer les règles, conserver les versions et appeler Postiz | Accéder aux données financières de production |
| Postiz | Détenir les connexions sociales et exécuter le calendrier | Accéder aux sessions personnelles des CLI |

## Mesures de mise en service

- Sur le MCP distant, choisir un mécanisme OAuth compatible avec le client. Vérifier signature, émetteur, audience, expiration et droits de marque à chaque requête. Tester la confirmation humaine avec le client réel. Sans preuve suffisante, interdire la programmation.
- Séparer identités techniques, audiences et secrets. Aucun secret dans Git, les images, les paramètres d’URL ou les prompts. Monter les secrets nécessaires au seul service concerné. Stocker les sessions CLI dans des volumes privés séparés.
- Processus non privilégiés, système de fichiers en lecture seule lorsque possible, espaces temporaires bornés. Aucun montage du socket Docker, du répertoire personnel complet ou des données de production. Limiter les sorties réseau par rôle.
- Traiter textes, médias et réponses des modèles comme des données non fiables. Interdire chemins libres et téléchargements arbitraires. Vérifier type réel, taille, dimensions et décodage. Supprimer les métadonnées privées des exports. Ne jamais exécuter une instruction contenue dans une référence.
- N’utiliser que des données fictives et des médias autorisés. Signaler au propriétaire quelles références sont transmises aux fournisseurs IA.
- Journaliser identité, opération, date, cible, empreinte et résultat. Exclure sessions, jetons, corps complets et sorties brutes des CLI. Définir la rétention avant production.

## Incident

Suspendre le moteur ou l’envoi touché, conserver les traces expurgées, révoquer la session compromise et renouveler le secret. Contrôler les publications déjà dans Postiz, qui peuvent partir même si Studio est arrêté. Réconcilier les intentions avant remise en service. Documenter cause et test de non-régression.
