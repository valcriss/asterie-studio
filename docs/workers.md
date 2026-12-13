# Workers de rédaction et d’illustration

## Essai à reproduire en P0

Les tests Windows sont décrits dans le [cadrage](cadrage.md). Ne pas présumer que les mêmes fonctions sont accessibles dans un conteneur. Avant d’automatiser, consigner les versions, les conditions d’usage applicables et le mode de connexion autorisé pour chaque compte.

1. Monter un espace temporaire isolé par tâche et un volume de session privé par moteur. Connexion initiale par le titulaire du compte. Vérifier l’absence de clé de facturation et de configuration de secours.
2. Pour Claude Code, vérifier les options de la version installée avant de lancer `claude -p` sans outils ni MCP. Demander un objet contenant `scenario` et deux légendes `facebook` et `instagram`. Rejeter les sorties invalides sans les interpréter comme des commandes.
3. Pour Codex, tester `codex exec` non interactif avec trois images jointes, génération native et consigne du [cas du canapé](cadrage.md). Demander un seul PNG brut sans texte. Ne pas contourner les restrictions si l’outil est absent.
4. Capturer l’identifiant d’exécution et privilégier une sortie structurée liée à la tâche. Si le PNG reste dans le répertoire natif, accepter uniquement un fichier attribuable à cette exécution sous une racine autorisée. Refuser liens symboliques, chemins ambigus et sélection globale du dernier PNG.
5. Contrôler signature PNG, décodage, dimensions, poids et empreinte. Vérifier le couple, les trois tickets et l’espace de titre. Relancer après redémarrage avec une nouvelle tâche pour exclure la réutilisation accidentelle.
6. Consigner durée, résultat, limites et consommation si visible dans un rapport expurgé. Tester le mode import si le moteur ne convient pas.

## Exécution

Lancer le processus avec une liste d’arguments sans interpolation shell. Fournir un environnement minimal, une entrée bornée et un répertoire neuf. Aucun accès aux autres missions. Un traitement simultané par moteur au départ.

États proposés — `queued`, `running`, `succeeded`, `failed`, `blocked`, `cancelled`. Réserver via [l’API](api.md). Bail initial de 90 secondes renouvelé toutes les 30 secondes, délai maximal configurable de 10 minutes par génération. Ces valeurs sont à mesurer en P0. Arrêter les processus enfants si le bail est perdu.

| Incident | Réponse |
| --- | --- |
| Session expirée | Bloquer le moteur concerné et demander une reconnexion hors des logs |
| Quota épuisé | Suspendre les nouvelles tâches, indiquer l’échéance si connue |
| Fichier absent ou ambigu | Conserver le diagnostic, proposer un import manuel |
| Interruption avant lancement confirmé | Deux reprises au maximum avec délai croissant |
| Résultat inconnu après lancement | Vérifier les artefacts avant toute nouvelle génération |
| Nouvelle version créée entre-temps | Conserver le résultat en proposition sans écrasement |

Le runner ne possède ni autorisation de programmation ni identifiants sociaux. Les tests continus utilisent des exécutables simulés.

## P5 simulé

Voir le [démarrage local](../README.md). Les processus exécutent des doublures déterministes. Aucun adaptateur Claude ou Codex réel. Un bail actif par marque et moteur, 90 secondes renouvelables toutes les 30 secondes, plafond de 10 minutes par tentative. La prochaine réservation récupère les baux expirés. Une interruption NOT_STARTED autorise deux reprises après 5 puis 10 secondes. UNKNOWN_RESULT exige un examen manuel. SESSION_EXPIRED et QUOTA_EXHAUSTED suspendent le moteur de la marque jusqu’à engine_resume.

Les PNG sont transmis directement par multipart. Un fichier ambigu identifié par le moteur est signalé par AMBIGUOUS_PNG. Le simulateur ne recherche aucun fichier sur disque. La classification des sorties CLI réelles et la récupération après expiration de session restent à vérifier en P0.

## Adaptateur Claude pour le texte

`WORKER_MODE=claude` remplace la doublure de rédaction, pour le rôle texte seulement. Le worker lance `claude -p` sans outils, MCP ni réglages, dans un répertoire vide, avec la charte et le brief sur l’entrée standard et un schéma JSON imposé. Seules les variables nécessaires au processus sont transmises. La présence d’`ANTHROPIC_API_KEY` ou d’`ANTHROPIC_AUTH_TOKEN` refuse le démarrage (D04). Délai maximal de 5 minutes. Voir D22 pour les réserves sur les conditions d’usage.

Session absente et quota épuisé suspendent le moteur, une sortie non conforme échoue, un résultat incertain exige un examen et un exécutable absent est repris comme NOT_STARTED. Le message de quota de Claude n’a pas été observé en réel, sa reconnaissance reste à confirmer.

Non déployé. La stack reste en simulation : il faudra une image contenant le CLI, un volume de session privé et une sortie réseau pour le seul worker texte.

## Essai P0 de l’image sous Linux

Le 13 décembre 2026, `codex exec --skip-git-repo-check --sandbox read-only --json -i <référence>` a produit un PNG sous `~/.codex/generated_images/<thread_id>/`, où `thread_id` figure dans le premier événement JSON. L’adaptateur doit accepter uniquement un fichier unique de ce répertoire.

Par défaut, la connexion ChatGPT charge dans le conteneur les extensions du compte, dont la messagerie et le stockage. L’adaptateur doit passer `--disable` pour `apps`, `plugins`, `remote_plugin`, `plugin_sharing`, `browser_use`, `browser_use_external`, `browser_use_full_cdp_access`, `in_app_browser`, `computer_use` et `shell_tool`. `features list` confirme ces désactivations et conserve `image_generation`. Une génération avec l’adaptateur compilé a réussi dans cette configuration.

## Adaptateur Codex pour l’image

`WORKER_MODE=codex` sert le rôle image. Le worker récupère les références de sa tâche, les place dans un répertoire vide, lance `codex exec` avec les désactivations ci-dessus, puis dépose l’unique PNG de cette exécution. Fichier absent, multiple, trop lourd ou non PNG produit un incident typé. La présence d’une clé API ou d’un jeton refuse le démarrage. Délai maximal de 8 minutes.

Le message de session absente a été observé en réel, celui de quota une fois avant l’adaptateur. Non déployé : image contenant le CLI, volume de session privé, sortie réseau pour le seul worker image et purge des PNG natifs restent à faire.

## Visuel complet (D24)

Quand la rédaction fournit `visual` (titre, suite, accroche, deux étiquettes au plus, nom et site facultatifs), la consigne Codex demande un portrait 4:5 avec exactement ces textes, dans le style des références jointes. La tâche image rend `assetId` (PNG natif) et `renderId` (1080 × 1350, spécification `generated-v1`). `visual_preview` puis `campaign_prepare` s’utilisent directement, sans `visual_compose`. Pour corriger un texte après préparation : nouvelle génération, puis `post_update` avec le nouveau rendu. Sans `visual`, par exemple après un import manuel de texte, Codex produit une illustration seule en 4:3 pour le gabarit.

Essai du 14 décembre 2026 sur abonnements, avec une image de référence : rédaction puis dessin réussis, textes et montants relus exacts, PNG 1122 × 1402. Un seul essai ne mesure pas le taux d’erreur.
