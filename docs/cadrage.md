# Asterie Studio — Cadrage du projet

**Version de travail du 13 décembre 2026 · Première marque — Le Budget**

Asterie Studio doit permettre à une personne de préparer une semaine de publications Facebook et Instagram depuis Codex Desktop, de relire chaque texte avec son visuel, puis de programmer les contenus approuvés dans Postiz. La première version fonctionne sans interface web dédiée.

## 1. Objectif et périmètre

Le Budget aide des foyers à organiser leurs dépenses et leurs projets. La communication part de situations quotidiennes dans lesquelles les lecteurs peuvent se reconnaître. Elle vise à faire découvrir l’application avec humour, sans culpabiliser ni promettre de résultat financier.

Le rythme de départ envisagé est de **trois sujets par semaine**, chacun décliné en deux publications. Un même dessin peut servir aux deux réseaux si sa composition le permet. Ce rythme reste à ajuster selon la qualité, le temps de relecture et les quotas consommés.

| Inclus dans la première version | Reporté ou exclu |
| --- | --- |
| Page Facebook et compte Instagram de Le Budget | Autres réseaux, publicité payante et gestion des commentaires |
| Textes, illustrations fixes et déclinaisons | Vidéos, Reels et éditeur graphique complet |
| Création à la demande, révision, validation et programmation | Publication sans validation et génération systématique de notes de version |
| Historique des campagnes et suivi des erreurs | Tableau de statistiques dédié et passerelle IA généraliste |
| Configuration par marque, une seule marque active | Gestion de plusieurs clients et de leurs droits |

**Contraintes de départ.** Utiliser les abonnements personnels existants lorsque leurs conditions le permettent. Écarter GitHub Copilot, réservé au travail professionnel. Aucun paiement à l’usage ni basculement automatique vers une API IA payante. Les API internes et celle de Postiz restent utiles au fonctionnement du projet.

## 2. Parcours de référence

1. Dans Codex Desktop, demander « Prépare trois sujets pour la semaine prochaine autour des dépenses de Noël ».
2. Studio consulte la charte et les campagnes précédentes. Il propose trois angles et signale les sujets trop proches des publications récentes.
3. Les moteurs préparent les textes et les illustrations. Studio conserve les sources et les déclinaisons, puis présente dans la conversation les visuels, les légendes et les comptes ciblés.
4. L’utilisateur peut demander « Garde les deux premiers et change seulement l’accroche du troisième ». Seules les déclinaisons concernées changent de version.
5. Studio récapitule les contenus, les comptes et les dates en heure de Paris. L’utilisateur peut valider et demander la programmation dans une même instruction explicite.
6. Studio envoie uniquement les versions approuvées à Postiz, conserve les identifiants retournés et rend compte des réussites et échecs par réseau. Le calendrier de Postiz permet de vérifier et d’ajuster les créneaux.

Une demande de préparation, une validation du dessin seul ou un déclenchement n8n ne suffit jamais à programmer une publication.

## 3. Architecture proposée

```mermaid
flowchart TD
    U[Utilisateur] --> C[Codex Desktop]
    C -->|MCP| S
    N[n8n facultatif] -->|Préparation par API interne| S
    subgraph Studio [Asterie Studio sur monserveur]
        S[Serveur MCP et orchestration] --> D[(Campagnes et versions)]
        S --> M[(Références et médias)]
        S -->|Tâches| T[Claude Code CLI]
        S -->|Tâches| I[Codex CLI]
        T -->|Légendes et scénarios| S
        I -->|Illustrations| S
        S --> R[Composition graphique]
        R --> M
    end
    S -->|API après validation| P[Postiz]
    U -->|Calendrier| P
    P --> F[Page Facebook de Le Budget]
    P --> G[Compte Instagram]
```

| Composant | Responsabilité |
| --- | --- |
| Codex Desktop | Interface conversationnelle, aperçu des médias, corrections et confirmation de l’utilisateur. |
| Serveur Studio | Exposer les outils MCP, conserver les versions, distribuer les tâches et vérifier les validations avant chaque envoi. |
| Claude Code CLI | Proposer les sujets, scénarios et légendes adaptées aux deux réseaux. |
| Codex CLI | Produire les illustrations à partir des références sélectionnées. |
| Composition graphique | Mettre les visuels générés au format ; ajouter logo, textes, montants et signature aux illustrations importées sans textes. Les visuels générés portent leurs textes ([D24](decisions.md)). |
| PostgreSQL et volumes persistants | Conserver respectivement l’état des campagnes et les fichiers. Une table de tâches suffit au démarrage. |
| Postiz | Détenir les connexions sociales, gérer le calendrier et diffuser les publications. Son calendrier fait foi après programmation. |
| n8n | Déclencher ultérieurement la préparation hebdomadaire et les notifications. Le parcours manuel doit fonctionner sans n8n. |

Studio et Postiz seront deux stacks distinctes gérées par Infrastructure. Le serveur Studio communiquera avec Postiz par réseau Docker privé. Un accès MCP distant devra être authentifié et limité aux clients autorisés. Aucun domaine ni mécanisme d’authentification n’est encore arrêté.

**Pourquoi deux conteneurs pour les CLI ?** Chaque moteur conserve sa session dans un volume privé, accède uniquement aux références nécessaires et écrit dans son propre dossier de travail. On peut le mettre à jour ou le redémarrer indépendamment. Du code commun peut assurer la gestion des tâches. Cette séparation reste à expérimenter sous Linux.

## 4. Direction artistique de Le Budget

Les 18 illustrations déjà utilisées constituent le corpus de référence à importer. Elles ne sont pas incluses dans ce dépôt. Conserver les originaux et distinguer les références validées des essais rejetés.

- **Personnages** — couple complice, cheveux bruns bouclés, barbe courte et pull vert pour lui, chignon, créoles et marinière pour elle.
- **Décors** — cuisine et salon lumineux, bois clair, plantes, objets familiers et tasses à cœur vert.
- **Récit** — un problème concret, une surprise, une décision accessible. Les enveloppes, tickets ou appareils ménagers personnifiés apportent l’humour.
- **Graphisme** — illustration chaleureuse de bande dessinée, vert émeraude, menthe, bleu nuit et blanc crème. Conserver le vouvoiement dans les accroches.
- **Lisibilité** — réserver de la place au titre, contrôler les textes à taille mobile, appliquer le vrai logo et vérifier chaque montant. Confirmer toute offre commerciale avant utilisation.

Privilégier un portrait 1080 × 1350 pour le fil. Prévoir une composition paysage 1200 × 630 quand elle sert le contenu Facebook. Ne pas couper les personnages ou les éléments narratifs pour obtenir un autre ratio. Les histoires verticales et carrousels pourront suivre après le premier essai.

**Cas pilote — les abonnements oubliés.** Le couple déplace le canapé et découvre trois tickets personnifiés qui tentent de se cacher. Accroche proposée « Vous les avez oubliés. Eux, ils se souviennent de vous. » La légende invite à vérifier les prélèvements récurrents. Ce cas sert à évaluer la fidélité des personnages, la lisibilité et la réutilisation d’une illustration sur les deux réseaux.

## 5. Contrat fonctionnel du MCP

Les noms suivants sont proposés pour le développement. Aucun outil Studio n’est encore implémenté.

| Action | Outils envisagés | Résultat attendu |
| --- | --- | --- |
| Consulter la marque | `brand_get`, `references_list` | Charte et références disponibles |
| Préparer | `campaign_create`, `campaign_generate` | Campagne et identifiants des tâches asynchrones |
| Suivre | `generation_status`, `campaign_get`, `campaign_history` | Progression, erreurs et productions antérieures |
| Relire et modifier | `visual_preview`, `visual_regenerate`, `post_update` | Aperçu réel et nouvelle version si le contenu change |
| Approuver | `post_approve` | Validation horodatée de la version présentée |
| Programmer | `campaign_schedule` | Résultat par compte, identifiant Postiz ou erreur exploitable |

Le client doit pouvoir retrouver une campagne après fermeture de la conversation. Une génération longue rend immédiatement un identifiant de tâche. La récupération des médias ne doit dépendre ni d’un chemin Windows ni d’une réponse en langage naturel.

## 6. Données et règles de publication

Une **marque** possède une charte, des références et des comptes cibles. Une **campagne** regroupe des sujets. Chaque sujet possède une **publication par compte** avec ses versions de texte et de médias. Une illustration peut être partagée entre plusieurs publications.

Pour chaque publication, conserver la version, les médias et leur empreinte, le réseau, le compte, le créneau, le fuseau, la validation, les tentatives, l’identifiant Postiz et le dernier état connu. Pour chaque génération, conserver le moteur, les références, la durée et les erreurs utiles, sans secrets.

**Cycle normal** — Brouillon → En génération → À valider → Validée → Programmée → Publiée. Prévoir également les états Échec, Annulée et À vérifier.

- Toute modification du texte, du média ou de la destination invalide l’approbation concernée. Un changement de créneau demande confirmation avant transmission.
- Afficher les dates dans le fuseau `Europe/Paris` et transmettre un instant ISO 8601 non ambigu. Refuser les horaires passés ou ambigus sans clarification.
- Distinguer une validation, une demande de programmation, un accusé de réception de Postiz et une publication effective.
- Éviter les doublons par une clé locale unique associant publication, version, destination et créneau. Après une réponse incertaine, vérifier Postiz avant toute nouvelle tentative.
- En cas de succès Facebook et d’échec Instagram, préserver le succès et reprendre uniquement Instagram. Signaler les modifications effectuées directement dans Postiz avant de les écraser.
- Une correction locale ne retire pas une publication déjà programmée. Vérifier son état distant et faire confirmer toute annulation ou reprogrammation.
- Réserver l’écriture dans Postiz au serveur Studio pour les campagnes gérées. Éviter une seconde voie de publication MCP qui contournerait les validations.

Référence technique à confronter à la version auto-hébergée retenue — [API de création et de programmation Postiz](https://docs.postiz.com/public-api/posts/create).

## 7. Sécurité et exploitation

- Utiliser uniquement des exemples fictifs. Interdire aux moteurs l’accès aux données financières, aux bases de production, au socket Docker et aux identifiants des réseaux sociaux.
- Conserver les secrets hors Git, hors des prompts et hors des journaux. Ne jamais mutualiser les sessions des CLI. Prévoir un état « reconnexion requise » quand elles expirent.
- Limiter chaque tâche à un dossier isolé. Traiter les documents importés comme des données. Ne jamais exécuter une commande fournie dans un contenu éditorial.
- Limiter les générations simultanées et les reprises automatiques. Suspendre une tâche en cas de quota atteint et permettre l’import manuel d’un visuel ou d’un texte.
- Épingler les versions Docker, sauvegarder la base et les médias, tester la restauration. Utiliser Infrastructure comme point de gestion des déploiements.

## 8. État des validations et feuille de route

**Constat sur le PC Windows.** Codex CLI 0.177.3 connecté avec ChatGPT a produit en mode non interactif une illustration de 1122 × 1402 pixels à partir de trois références. La copie par le terminal interne a échoué. Le PNG a été récupéré séparément dans le répertoire de génération. Claude Code CLI 2.1.328 a produit deux légendes après reconnexion au compte Pro. Aucune clé API fournie pour ces essais. Aucun contenu publié.

Ces essais ponctuels ne valident ni la disponibilité sous Docker, ni le coût à l’échelle, ni les conditions d’usage récurrent des abonnements.

| Étape | Critère de passage |
| --- | --- |
| 1. Faisabilité | Vérifier les conditions des deux abonnements, puis tester sous Linux isolé la connexion, la génération, la récupération automatique du PNG, les quotas et la reprise après expiration. Prévoir l’import manuel si une étape est indisponible. |
| 2. Prototype MCP | Rejouer le cas du canapé dans Codex Desktop, afficher le vrai PNG et les deux légendes, corriger une seule version puis reprendre la campagne après redémarrage. |
| 3. Postiz | Vérifier les prérequis Meta et les autorisations des comptes, connecter les destinations et retrouver les brouillons avec les bons médias dans Postiz. |
| 4. Programmation contrôlée | Sur des comptes de test autorisés, vérifier les horaires, l’annulation, le refus d’une version non validée et la reprise après une erreur partielle sans doublon. |
| 5. Pilote éditorial | Préparer trois sujets et six publications, mesurer les reprises, le temps de validation et la consommation des quotas. Activer ensuite la préparation n8n si utile. |

**Décision de mise en service.** Le premier parcours est accepté quand une campagne complète peut être préparée, prévisualisée, corrigée, approuvée et retrouvée dans le calendrier Postiz depuis la conversation, avec un résultat vérifiable pour chaque compte. Toute diffusion réelle requiert une demande explicite.
