# Feuille de route et suivi

**État initial au 13 décembre 2026.** Cadrage disponible, prototype local de brouillons disponible. Le POC Windows constitue une observation préalable. P0 peut avancer indépendamment du socle simulé. Les phases suivantes désignent des lots de travail et détaillent les jalons du [cadrage](cadrage.md).

| Lot | Dépendances | Travail et preuve attendue | État |
| --- | --- | --- | --- |
| P0 — Faisabilité | Accès personnels pour les essais réels | Vérifier les conditions, reproduire le [protocole CLI](workers.md) sous Linux et rendre un verdict par moteur avec méthode de récupération du PNG | À vérifier |
| P1 — Socle | Aucune | Initialiser workspaces, commandes du [guide](../AGENTS.md), verrou npm et CI sans secrets. Prouver T01 | Vérifié localement, CI à observer |
| P2 — Persistance | P1 | Créer migrations, données fictives et dépôts selon le [modèle](database.md). Prouver T02 | Partiel, brouillons et médias |
| P3 — Interfaces | P2 | Brancher catalogue MCP, HTTP privé, droits et création de campagne. Tester contrats et T03 | Partiel, local avec OpenAPI |
| P4 — Médias | P3 | Importer, contrôler, classer et prévisualiser une référence synthétique. Vérifier T14 et isolation des marques | Vérifié localement sur PNG synthétique |
| P5 — Tâches | P4, P0 pour moteurs réels | Implémenter file, baux, doublures et import manuel. Activer séparément chaque CLI validée. Prouver T04 et T05 | Vérifié en simulation, CLI réelles en attente de P0 |
| P6 — Composition | P5 simulé | Produire un portrait 1080 × 1350 depuis une source fictive avec titre et signature. Vérifier aperçu, version du modèle et contrôle visuel | Vérifié sur référence fictive |
| P7 — Campagnes | P6 | Générer trois sujets, corriger une version et enregistrer les accords. Prouver T06 à T09 | Vérifié en simulation |
| P8 — Postiz | P7 | Brancher le [connecteur](postiz.md) simulé, puis vérifier un brouillon autorisé. Prouver T10 à T13, T16 à T18 | Simulé, brouillon réel non testé |
| P9 — n8n facultatif | P7 | Déclencher une seule campagne malgré deux appels identiques. Vérifier l’absence de droit de programmation | Différé |
| P10 — Exploitation | P8, contrôles réels applicables | Vérifier isolation, sauvegarde, restauration T15, supervision et retour arrière. Déployer uniquement sur instruction | T15 vérifié localement, production en attente |

## Point de départ historique

Commencer par P1 avec un paquet de contrats minimal, une validation de schéma testée et un serveur capable de répondre au contrôle de vie. Vérifier un clone propre en CI. Ne pas attendre les identifiants sociaux pour travailler avec des doublures.

## Règles de suivi

Découper chaque lot en changements testables. À chaque fin de session, ajouter une ligne au journal avec date, tâche, preuve ou commande, résultat, limite et suite. Distinguer « simulé », « vérifié en environnement réel » et « bloqué ». Une absence de preuve ne vaut pas validation.

| Date | Lot | Preuve et résultat | Suite |
| --- | --- | --- | --- |
| 13 décembre 2026 | Préparation | Essais Windows rapportés dans le cadrage, génération PNG et légendes obtenues séparément | P1 et étude P0 |
| 13 décembre 2026 | P1 à P3 | npm ci, lint, typecheck, test, build et test:integration réussis sur Windows, Node 26 et PostgreSQL 17 jetable. Migration depuis 001, reconnexion, concurrence et refus intermarque vérifiés. Démo relue via SDK stdio. | Observer la CI Linux, compléter le modèle et les contrats OpenAPI, puis T03 avec médias. Aucun essai Codex Desktop ni Postiz. |
| 13 décembre 2026 | P2 à P4 | Migration 003, OpenAPI et import HTTP avec aperçu MCP testés sur PostgreSQL 17 jetable. T03 et T14 couverts pour les routes locales, PNG synthétique, jonction Windows et refus intermarque. npm ci, lint, typecheck, test, build et test:integration réussis. | P5 simulé. CI distante et client Desktop non vérifiés. Purge à prévoir. |
| 13 décembre 2026 | P5 | T04 et T05 simulés sur PostgreSQL 17. Baux concurrents, accès aux références, session, quota, PNG invalide ou ambigu et secours manuel vérifiés. Deux processus HTTP simulés ont terminé six tâches. npm ci, lint, typecheck, test, build, test:integration et git diff --check réussis localement. | P6 portrait fictif. P0, CI distante et moteurs réels non vérifiés. |
| 13 décembre 2026 | P6 | npm run portrait reproduit le même SHA-256. [Portrait](../examples/portrait/portrait.png) et [mobile](../examples/portrait/mobile.png) contrôlés visuellement. npm ci, lint, typecheck, test, build, test:integration et git diff --check réussis. MCP et PostgreSQL 17 locaux. | P7 simulé. Montant, symbole et signature fictifs. Logo officiel, client Desktop et CI distante non vérifiés. |
| 13 décembre 2026 | P7 et P8 — cadrage | Page Facebook de Le Budget confirmée par l’utilisateur. D15 et scénario T18 ajoutés. | Implémenter le contrôle de destination. Identifiant de Page et intégration Postiz non vérifiés. |
| 13 décembre 2026 | P7 | npm ci, lint, typecheck, test, build, test:integration, demo et git diff --check réussis. T06 à T08 sur PostgreSQL 17 et MCP stdio relancé. T09 au niveau du service. D15 testé sur Page fictive. | P8 simulé pour compter les appels et contrôler la destination distante. Confirmation humaine interactive et Codex Desktop non testés. |
| 13 décembre 2026 | P8 | T09 à T13, T16 à T18 sur PostgreSQL 17 et doublure HTTP locale. npm ci, lint, typecheck, test, build, test:integration, demo et git diff --check réussis. | P9 facultatif différé. P10 restauration isolée préparatoire possible. Confirmation interactive, CI distante, Postiz et Meta réels non vérifiés. |
| 13 décembre 2026 | P10 | T15 réussi sur deux projets Docker isolés. 26 tables, deux PNG, une campagne, une publication, calendrier simulé vide. Retour source et contrôles de santé réussis. npm ci, lint, typecheck, test, build, test:integration, audit npm de production, Compose config et build, test:recovery et git diff --check vérifiés localement. | P0 et essais réels en attente. CI distante, sauvegarde à grande échelle et changement de version non testés. Aucun déploiement. |
| 13 décembre 2026 | Déploiement de simulation | Infrastructure confirme asterie-studio r4 et postiz r3 sur monserveur. 12 conteneurs démarrés, 10 contrôles sains, 2 workers sans redémarrage. GHCR aa9f7f6, CI 49143079519, tests de stack et de reprise réussis. Découverte MCP 200, POST anonyme 401, Postiz /auth et /api/auth/can-register 200 derrière la protection temporaire. | Fournisseur Authentik et sujet à configurer, propriétaire Postiz à créer. Aucun compte Meta relié, aucune publication. Lecture GHCR directe refusée sur le serveur. |

| 13 décembre 2026 | Dépôt public | README illustré, guide local et démo portrait reproduite. Export par artefact réservé aux dépôts privés. | Lecture anonyme des images GHCR refusée lors du contrôle. |

| 13 décembre 2026 | Livraison GHCR | Tests Bash des références Docker et actionlint réussis. CI partagée pour branches, PR et tags de version. | Vérifier les deux paquets au premier tag réel. |

| 13 décembre 2026 | 0.1.0-rc.1 | CI 49151186729 réussie. Deux paquets publics liés au dépôt, téléchargement anonyme et empreintes vérifiés. Studio r5 déployé, cinq conteneurs applicatifs sur la nouvelle image, découverte MCP 200 et accès anonyme refusé. Test de stack local réussi. | Ops disponible à la demande. Postiz r3 inchangé, simulation maintenue. |

| 13 décembre 2026 | Accès Claude | Portée, fournisseur et application asterie-studio créés dans Authentik, limités au titulaire (D21). Découverte OpenID et RFC 8414 en 200, clé RS256 publiée, retour claude.ai accepté jusqu’à la connexion, autre adresse refusée en 400. | MCP_SUBJECT renseigné en r6 via Infrastructure : studio-mcp sain, découverte 200, POST anonyme et jeton invalide 401. Connecteur Claude connecté avec le titulaire, compte akadmin refusé. Campagne fictive 02f2898d : génération simulée, composition, aperçu et correction de la seule légende Facebook (version 2), sans accord ni envoi. | Reprise depuis une conversation neuve non vérifiée. Puis Postiz, sauvegardes et P0. |

| 13 décembre 2026 | Compte Postiz | Propriétaire créé par le titulaire. Un utilisateur actif, une organisation, aucune intégration. can-register rend false et une inscription d’essai est refusée en 400. Protection HTTP temporaire conservée. | Sauvegardes avant de relier Meta. Retirer la protection à la préparation des callbacks Meta. |

| 13 décembre 2026 | P0, partiel | Conteneurs d’essai studio-p0-claude et studio-p0-codex sur monserveur, non privilégiés, sessions séparées, sans clé API. Claude Code 2.1.346 : claude -p sans outils ni MCP rend scénario et deux légendes conformes au schéma en 9 s (abonnement Pro). Codex 0.177.4 : connexion ChatGPT valide, génération refusée par quota épuisé, aucun PNG. | Essai image après 22 h 07 UTC. Reprise après expiration de session non testée. Conteneurs et volumes à supprimer ou intégrer après verdict. |

| 13 décembre 2026 | P5, moteur texte | Adaptateur Claude (`WORKER_MODE=claude`) avec incidents typés. lint, typecheck, test (13), build, test:integration et git diff --check réussis. Code compilé exécuté une fois avec le vrai Claude dans le conteneur d’essai : scénario et deux légendes en 7 s. | Non déployé : image avec CLI, volume de session, réseau sortant. Message de quota réel à confirmer. Essai image Codex à refaire. |

| 13 décembre 2026 | P0, image | Codex 0.177.4 sur abonnement, dans le conteneur d’essai : PNG 1122 × 1402 en 91 s depuis la référence synthétique, couple et trois tickets fidèles, sans texte, fichier attribué par l’identifiant d’exécution. Extensions du compte ChatGPT chargées par défaut (Gmail, Drive, Slack, GitHub et autres). | Adaptateur image à écrire avec ces extensions et le shell désactivés. Génération avec désactivation non testée, reprise de session non testée. |

| 13 décembre 2026 | P5, moteur image | Adaptateur Codex (`WORKER_MODE=codex`), extensions, terminal et navigateur désactivés. lint, typecheck, test (21), test:integration et git diff --check réussis. Code compilé exécuté avec le vrai Codex : PNG de 3 Mo en 69 s. | Non déployé. Préparer les images Docker, les sessions et le réseau sortant des deux workers. |

| 13 décembre 2026 | P5, préparation du déploiement | Images text-worker et image-worker construites en local (1,2 et 1,4 Go). test:stack réussi en simulation. Avec les vrais workers sans session : démarrage en lecture seule, SESSION_EXPIRED pour les deux, sans sortie réseau. lint, typecheck, test (22) réussis. | Construire sur monserveur, réviser la stack, connecter les comptes, essayer une campagne réelle. |

**Critère de sortie MVP** — depuis une conversation neuve, retrouver la campagne, afficher les visuels, corriger une légende, approuver une sélection et vérifier les créneaux correspondants dans Postiz. Aucune destination non sélectionnée ne doit recevoir de publication.
