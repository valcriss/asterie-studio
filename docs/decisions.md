# Journal des décisions

Le [cadrage](cadrage.md) définit le produit. Les propositions servent de base technique révisable.

| ID | État au 13 décembre 2026 | Choix et conséquence |
| --- | --- | --- |
| D01 | Remplacé par D21 pour le client | Pilotage MCP dans Codex Desktop. Postiz fournit le calendrier. Aucun frontend Studio. |
| D02 | Retenu | Le Budget, Facebook et Instagram en premier. Isoler les données par marque. |
| D03 | Retenu | Validation humaine du contenu exact et instruction de programmation. Aucun déclencheur autonome de diffusion. |
| D04 | Retenu | Abonnements personnels uniquement. Copilot exclu. Aucun repli automatique sur une API IA facturée. |
| D05 | Proposé | Node.js LTS, TypeScript strict, Fastify, SDK MCP officiel, Zod, Vitest et npm workspaces. Mutualiser types et tests. Verrouiller les versions compatibles en P1. |
| D06 | Proposé | PostgreSQL pour état et file, fichiers sur volumes. Réexaminer si la concurrence dégrade les performances. |
| D07 | Proposé | Deux workers isolés. Claude pour le texte, Codex pour l’image. Import manuel si un moteur est indisponible. |
| D08 | Proposé | Sharp pour le traitement et Playwright pour les compositions typographiques si nécessaire. Commencer par un modèle portrait. |
| D09 | Proposé | Une seule voie d’écriture vers Postiz par le serveur. n8n prépare. Éviter les écritures concurrentes par MCP Postiz. |
| D10 | Ouvert | Vérifier les conditions d’usage, quotas, authentification distante MCP, version Postiz et autorisations Meta avant usage réel. |

Ajouter une entrée datée à chaque changement durable avec options, motif, conséquences et preuve. Marquer l’ancienne décision comme remplacée en conservant son historique. Actualiser la [roadmap](roadmap.md).

## D11 — 13 décembre 2026

D05 et D06 retenus pour le prototype avec Biome et postgres.js. Le verrou npm et les tests PostgreSQL 17 matérialisent ces choix. Pour tester avant le choix OAuth, limiter MCP à stdio local et HTTP à la boucle locale avec un jeton par processus. Marque et identité fixes par processus. Le transport HTTPS distant reste ouvert en D10. Aucun droit de diffusion.

## D12 — 13 décembre 2026

Sharp retenu pour décoder et réencoder les PNG sans métadonnées privées. Conserver les originaux sur volume privé pour préserver les sources. La validation des références passe par une commande locale liée à leur empreinte, séparée des droits HTTP de préparation. Preuve dans tests/integration.test.ts. Les autres formats et la purge des dépôts expirés restent à traiter.

## D13 — 13 décembre 2026

Pour P5 simulé, retenir une instance HTTP par rôle avec identité fixe et jeton distinct. Les workers utilisent uniquement la boucle locale HTTP. Modéliser la dépendance texte vers illustration directement dans jobs, puisque le parcours actuel exige un seul préalable. Réexaminer une table de dépendances pour un graphe plus complexe. Preuve dans tests/jobs.ts avec deux processus simulés. D10 reste ouvert.

## D14 — 13 décembre 2026

D08 retenu pour portrait-v1 avec Sharp et tracés OpenType de Nunito 900 fournie par Fontsource. Les tracés évitent la dépendance aux polices système et à un navigateur. L’image tient dans un cadre 1080 × 810 sans recadrage. Les textes trop larges sont refusés. La reproductibilité est vérifiée localement à versions constantes, sans garantie binaire entre plateformes. Voir [la fiche technique](../examples/portrait/portrait.json).

## D15 — 13 décembre 2026

L’utilisateur confirme que la seule destination Facebook de Le Budget est sa Page. Les profils personnels sont exclus. Pour P7, afficher le nom et l’identifiant de la Page dans le récapitulatif de validation. Pour P8, vérifier la correspondance avec l’intégration Postiz avant tout envoi. Voir T18.

## D16 — 13 décembre 2026

Séparer la préparation des publications de la génération. Une tâche tardive reste consultable, sans remplacement automatique. La préparation associe explicitement tâche et rendu à une position libre. Pour D03, tant que le client MCP ne prouve pas une interaction humaine, post_approve affiche le récapitulatif et une commande locale interactive enregistre l’accord. Un agent ou un worker ne doit pas effectuer cette confirmation à la place du titulaire. La diffusion reste désactivée. Voir tests/posts.ts.

## D17 — 13 décembre 2026

Retenir D09 pour la simulation. Une instance HTTP locale contrôlée par Studio et un calendrier fictif persistant permettent de tester les interruptions avec une nouvelle connexion sans accès externe. Les propositions MCP restent séparées de la confirmation interactive locale. Les appels réels restent exclus en attendant le contrôle de D10 et une demande explicite. Preuves dans tests/deliveries.ts et tests/unit.test.ts.

## D18 — 13 décembre 2026

Pour T15, choisir deux projets Compose isolés sans ports publiés. Séparer l’image serveur de celle de maintenance, seule à recevoir la clé de sauvegarde. Conserver la source intacte et restaurer le couple base et médias sur une cible vide. Utiliser pg_dump au format personnalisé, un manifeste SHA-256 et une archive AES-256-GCM plafonnée à 96 Mio. Conserver le schéma public fourni par PostgreSQL, sans élever les droits du rôle Studio. L’exercice valide le retour à la même version sur une autre infrastructure locale. Le déploiement et la rotation des sauvegardes restent à définir dans Infrastructure. Voir tests/recovery.ts.

## D19 — 13 décembre 2026

Séparer Studio et Postiz dans Infrastructure. Publier les images Linux AMD64 dans GHCR après validation des tests de stack et de reprise. Autoriser l’import vérifié depuis une archive privée GitHub Actions de courte durée quand le serveur ne peut pas lire les paquets. Garder les réseaux Traefik distincts. Limiter le MCP distant à une identité OAuth et une marque en simulation, sans planification. Fermer l’accès en l’absence de correspondance et protéger la première inscription Postiz.

## D20 — 13 décembre 2026

Publier les deux images sur les tags de version, avec leur nom de version exact et le SHA du commit. Garder la publication manuelle par SHA sur main. Les contrôles sont partagés avec la CI ordinaire. Le dépôt public et les paquets conservent leurs réglages de visibilité indépendants.

## D21 — 13 décembre 2026

L’utilisateur choisit Claude comme client MCP à la place de Codex Desktop. Le reste de D01 est conservé. L’accès distant utilise un fournisseur OAuth2 Authentik dédié : client public avec PKCE, identifiant égal à l’URL du MCP, retour vers claude.ai, consentement explicite, portées studio:prepare et offline_access, application réservée au titulaire. Cela ne change pas D03 ni D07 : aucune approbation ni programmation à distance. Essai depuis Claude à réaliser.

## D22 — 13 décembre 2026

L’utilisateur maintient les moteurs Claude et Codex sur ses abonnements personnels après avoir été informé des réserves : les conditions grand public d’Anthropic restreignent l’accès automatisé hors clé API et, dans la version lue, l’usage commercial ; OpenAI recommande une clé API pour l’automatisation et ses conditions européennes restreignent l’extraction programmée. Options écartées : rédaction en conversation avec dépôt manuel des illustrations, ou clés API contraires à D04. Le risque porté sur les comptes est accepté, sans constituer un avis juridique. Lancements uniquement à la demande du titulaire, sans contournement de quota ni de restriction, avec import manuel en secours. D10 reste ouvert. Pages consultées : https://www.anthropic.com/legal/consumer-terms, https://openai.com/policies/terms-of-use/.

## D23 — 13 décembre 2026

Construire les images des workers réels sur l’hôte depuis le dépôt, sans les publier : elles embarquent Claude Code, dont la redistribution dans un registre public n’est pas prévue. Base Debian comme lors des essais P0, versions des CLI épinglées. Chaque worker reçoit son volume de session et son propre réseau sortant, fermé par défaut. La simulation reste le comportement par défaut. Voir deploy/workers.Dockerfile et le guide de déploiement.

## D24 — 14 décembre 2026

Le moteur d’image produit le visuel complet, textes et logo compris, à la demande du titulaire : les compositions par gabarit restaient trop éloignées des références. Claude rédige les textes exacts (champ visual), Codex les dessine en s’appuyant sur les références, Studio met le résultat au format 1080 × 1350 et l’enregistre comme rendu préparable. Un autre rapport d’image est refusé pour ne pas couper les textes. Conséquences acceptées : un mot, un montant ou le logo peuvent être faux, la relecture avant accord est indispensable (D03) et toute correction impose une nouvelle génération. Le gabarit portrait-v1 reste disponible pour les illustrations importées sans textes. Cela remplace, pour les visuels générés, l’ajout des textes par composition prévu au cadrage.

## D25 — 14 décembre 2026

Brancher le Postiz réel pour des brouillons de la Page Facebook uniquement. L’accord et l’envoi restent hors du MCP distant (D03, D21) : une commande interactive sur le serveur affiche les textes, demande le mot BROUILLON, enregistre l’approbation puis crée le brouillon. Option écartée : un outil MCP d’envoi, qui laisserait un agent agir sans preuve d’un accord humain. La programmation et la diffusion ne sont pas développées. L’API publique de Postiz ne rend ni l’identifiant de la Page ni les médias d’une publication : la destination est vérifiée par intégration, type et nom, l’identifiant de Page est saisi par le titulaire, et les images ne sont pas relues après envoi. La clé d’API, qui donne accès à toute l’organisation Postiz, est une variable sensible de studio-mcp ; les workers ne la reçoivent pas et n’atteignent pas Postiz. Preuves dans tests/postiz.ts et tests/postiz.test.ts.

## D26 — 14 décembre 2026

Étendre D25 à Instagram après la connexion du compte par le titulaire. Mêmes règles : liaison explicite par commande interactive, brouillons seuls, accord unique pour les publications affichées, résultat rendu par destination. Cela remplace la limite « Page Facebook uniquement » de D25. Preuves dans tests/postiz.ts et tests/postiz.test.ts.

## D27 — 14 décembre 2026

Développer la programmation depuis Studio à la demande du titulaire. Elle reste hors du MCP distant : la commande interactive affiche comptes, créneaux de Paris et textes, et exige le mot PROGRAMMER, qui vaut approbation et instruction de programmation, enregistrées séparément (D03). `PUBLISH_ENABLED=false` continue de s’appliquer au serveur MCP ; il ne concerne pas cette commande, dont la confirmation tapée est la seule autorisation de diffusion. `now` reste exclu. Un envoi garde une seule publication distante quand un brouillon devient une programmation. Preuves dans tests/postiz.ts et tests/postiz.test.ts.

## D28 — 14 décembre 2026

À la demande du titulaire, ouvrir au MCP distant un seul geste sur la diffusion : changer la date d’une publication réelle qu’il a déjà programmée (`campaign_reschedule`). Texte, visuels, compte et identifiant distant restent ceux approuvés, et rien ne peut être approuvé, programmé pour la première fois, annulé ou publié immédiatement à distance. La date actuelle et la nouvelle doivent être à au moins 6 heures, limite choisie par le titulaire. Une publication déplacée ou modifiée à la main dans Postiz n’est pas touchée. Le serveur ne vérifie pas qu’une demande de l’agent vient bien d’une instruction humaine : ce risque est accepté pour ce seul geste, qui laisse au moins 6 heures pour corriger dans Postiz. L’outil n’est proposé que si le service MCP dispose de la clé Postiz. Preuves dans tests/postiz.ts.

## D29 — 14 décembre 2026

Le titulaire veut tout faire depuis l’agent, dont publier à une date. Après présentation du risque et d’une page de validation écartée, ouvrir au MCP distant la programmation (`campaign_publish`) et son annulation (`campaign_unschedule`). Cela remplace, pour ces deux gestes, l’exigence de D03, D16, D27 et D28 d’une preuve d’interaction humaine : le serveur fait confiance à l’agent, qui pourrait programmer un contenu sans accord. L’accord demandé dans la conversation et la confirmation d’outil du client Claude, si le titulaire la laisse active, sont les seules protections humaines. Le serveur impose : empreinte du contenu présenté, diffusion à au moins une heure, tout ou rien avant le premier envoi, aucune publication immédiate, journal `agent_publication`. L’annulation remet en brouillon une publication pas encore partie. Le délai de 6 heures de `campaign_reschedule` reste, mais annuler puis reprogrammer le contourne jusqu’à une heure. `PUBLISH_ENABLED=false` ne couvre pas ces outils, proposés dès que le service MCP a la clé Postiz. Preuves dans tests/postiz.ts.
