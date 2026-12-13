# Stratégie de test

Les tests reproductibles utilisent une horloge contrôlée, deux marques fictives, deux destinations par marque, une petite image synthétique et des doublures CLI et Postiz. Les essais réels sont distincts et ne s’exécutent jamais par défaut.

## Matrice d’acceptation

| ID | Situation | Résultat observable |
| --- | --- | --- |
| T01 | Installation propre avec verrou npm | Compilation, typage, lint et tests passent dans la CI |
| T02 | Migration à vide, mise à niveau, redémarrage | Données et versions conservées, aucune migration rejouée |
| T03 | Une autre marque demande un média, n8n tente un envoi | Aucun média divulgué, envoi refusé avant appel Postiz |
| T04 | Deux workers revendiquent la même tâche, puis un bail expire | Un seul détenteur, résultat tardif refusé |
| T05 | Session expirée, quota nul, PNG invalide ou ambigu | Tâche bloquée ou échouée, import manuel possible, aucune facturation de secours |
| T06 | Modification Instagram après validation commune | Seule la version Instagram perd son accord, Facebook reste identique |
| T07 | Retard du générateur après correction manuelle | Le résultat en retard ne remplace jamais la version courante |
| T08 | Client MCP relancé après génération | Campagne retrouvée, légendes exactes et PNG visible sans chemin local |
| T09 | Approbation absente, périmée ou limitée au dessin | Zéro appel de programmation, motif exploitable |
| T10 | Même demande envoyée deux fois puis même clé avec texte différent | Un seul envoi, conflit sur la troisième demande |
| T11 | Postiz accepte la création puis perd la réponse | État incertain, réconciliation sans nouvelle création |
| T12 | Facebook programmé, Instagram refusé | Reprise limitée à Instagram, identifiant Facebook conservé |
| T13 | Heure passée, inexistante ou double à Paris | Refus ou demande de décalage explicite, instant accepté affiché correctement |
| T14 | Image trop lourde, lien symbolique ou consigne dans un document | Entrée dangereuse refusée ou traitée comme donnée, aucune commande exécutée |
| T15 | Restauration hors production | Base et médias cohérents, aucun appel de diffusion |
| T16 | Modification ou annulation dans Postiz | Écart visible et aucune réécriture silencieuse |
| T17 | Nouvelle date sans confirmation, ou diffusion désactivée | Aucun envoi, même avec une version approuvée |
| T18 | Profil Facebook, autre Page, type inconnu ou Page attendue | Seule la Page identifiée et validée est admissible. Aucun envoi vers les autres destinations Facebook, même en brouillon. |

## Niveaux

- Unitaires Vitest pour transitions, dates, empreintes et erreurs. Tester les deux changements d’heure avec des dates explicites.
- Intégration avec PostgreSQL jetable, système de fichiers temporaire, serveur HTTP Postiz simulé et processus CLI factices. Vérifier le nombre exact d’appels et les contraintes concurrentes.
- Contrat MCP avec un client de test. Vérifier découverte, schémas, erreurs structurées et aperçu image. Comparer les schémas HTTP au document OpenAPI généré.
- Parcours complet simulé en CI sur trois sujets et six publications. Redémarrer le serveur en cours de campagne et répéter la demande de programmation.

## Essais manuels distincts

P0 vérifie les CLI réelles après contrôle des conditions. P6 vérifie visuellement les caractères accentués, les montants, le logo et les marges sur mobile. P8 utilise d’abord le mode brouillon. Une diffusion sur comptes de test exige une demande explicite. Consigner version, scénario, résultat et limites sans secrets ni données privées.

T15 est automatisé par [tests/recovery.ts](../tests/recovery.ts). Construire les images puis lancer npm run test:recovery selon [le guide](deployment.md#exercice-local-p10). Le test rejoue la restauration dans un deuxième projet isolé, contrôle les refus sur archive invalide et cible occupée, puis redémarre la source. Les tests applicatifs ordinaires restent indépendants de Docker.

Les tests de [transport distant](../tests/remote.ts) utilisent des jetons signés localement. Ils ne valident pas Authentik. Après construction des images, npm run test:stack vérifie la stack Studio avec les workers simulés et la configuration Compose de Postiz. Vérifier séparément le démarrage des dépendances Postiz, le refus anonyme sur /mcp et la découverte OAuth en HTTPS sur le serveur.
