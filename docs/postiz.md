# Connecteur Postiz

Studio prépare et autorise. Postiz détient les comptes sociaux et le calendrier. Après envoi, son état distant fait référence. Les noms d’états ci-dessous sont internes à Studio.

## Avant intégration

Relever la version auto-hébergée, examiner le [contrat de création](https://docs.postiz.com/public-api/posts/create) et vérifier en environnement de test le dépôt des médias, les identifiants retournés, la lecture des états et les paramètres propres à Facebook et Instagram. Conserver des fixtures expurgées. Confirmer les autorisations Meta et le propriétaire de chaque compte. Ne jamais choisir le premier compte trouvé.

## Séquence d’envoi

1. Recevoir uniquement les lignes demandées par [MCP](mcp.md). Vérifier compte actif, empreinte, version courante, approbation et autorisation de programmation. Rejeter créneau passé, heure inexistante ou décalage incompatible avec la zone. Exiger un décalage explicite en cas d’heure double.
2. Créer une intention durable par compte et créneau en UTC. Garder la zone d’affichage. Réutiliser une intention identique déjà connue.
3. Charger les médias approuvés dans Postiz suivant le contrat vérifié. Réutiliser la référence distante si elle reste valide. Ne jamais transmettre un chemin du serveur ou une URL privée inaccessible.
4. Revérifier la version avant envoi. Réserver la publication pour empêcher une modification concurrente. Construire une demande distincte par destination, avec sa légende et ses médias dans l’ordre prévu.
5. Utiliser `draft` pour un brouillon explicitement demandé, `schedule` pour une programmation confirmée. Exclure `now` du MVP. Ne jamais conserver deux copies programmables lors du passage d’un brouillon au calendrier.
6. Enregistrer identifiant distant, créneau et état par compte. Vérifier le calendrier et relire le résultat après l’heure prévue. Signaler toute divergence au lieu de la corriger silencieusement.

## Reprise

| État Studio | Signification et action |
| --- | --- |
| pending | Intention enregistrée, aucun appel de création commencé |
| submitting | Appel en cours, bloquer tout doublon |
| draft | Brouillon distant, aucune date confirmée |
| scheduled | Programmation confirmée par Postiz |
| published | Diffusion confirmée par la source distante |
| uncertain | Réponse perdue ou contradictoire, suspendre les reprises |
| failed | Refus démontré, corriger la cause et reprendre cette seule ligne |
| cancelled | Annulation confirmée à distance |

Un processus interrompu en `submitting` reprend en `uncertain`. Rechercher la publication par référence distante ou comparer compte, date, médias et texte. Si le rapprochement reste ambigu, demander une vérification humaine. Une clé locale seule ne garantit pas l’unicité à distance.

Si Facebook réussit et Instagram échoue, restituer les deux résultats et préserver Facebook. Pour modifier un contenu déjà programmé, demander confirmation du retrait ou du remplacement, vérifier son résultat puis faire approuver la nouvelle version. En cas de publication effective, conserver la trace historique.

## Destination Facebook de Le Budget

Associer explicitement l’intégration Postiz à la Page Facebook de Le Budget. Distinguer l’identifiant de la Page de celui de l’intégration. Avant tout envoi, y compris un brouillon, vérifier le type et l’identité de la destination par rapport à la Page validée. Si la destination est un profil, une autre Page ou reste indéterminée, bloquer l’envoi sans choisir de remplacement.

## P8 simulé localement

Le serveur démarre une doublure HTTP sur un port aléatoire de la boucle locale avec un jeton éphémère. Le protocole est interne au test et ne prétend pas reproduire une version déployée de Postiz. Les comptes fictifs sont initialisés séparément par npm run demo. Vérifier type, nom, identifiant social et intégration avant transfert puis avant création. Le calendrier conserve la légende, les références SHA-256 des PNG transmis dans leur ordre, le compte et l’instant UTC. Aucun fichier supplémentaire n’est conservé côté simulateur.

La confirmation locale porte sur une demande immuable. Chaque ligne est revérifiée avant création. Une intention pending interrompue peut être classée en échec avant création lors du rapprochement. Une ligne submitting ou uncertain sans correspondance unique reste incertaine. Un écart donne diverged et une annulation distante donne cancelled. La vérification est manuelle, sans écriture de correction dans le calendrier. Les changements à distance et les refus sont injectés en test. Conversion d’un brouillon, annulation depuis Studio, publication automatique et connexion réelle ne sont pas implémentées.

## Connecteur réel Facebook et Instagram (D25 à D27)

Studio appelle l’API publique de Postiz (`/api/public/v1`) par le réseau `social_edge`. Il crée des brouillons (`type: draft`), pour lesquels Postiz 2.26.4 ne lance aucune tâche de diffusion (lu dans son code), et des programmations (`type: schedule`). La commande s’exécute dans le conteneur studio-mcp :

| Commande | Effet |
| --- | --- |
| `channels` | Liste les intégrations Postiz, sans écriture |
| `page <intégration> <identifiant de Page>` | Remplace la destination Facebook fictive après le mot RELIER |
| `instagram <intégration> <identifiant du compte>` | Remplace la destination Instagram fictive après le mot RELIER |
| `draft <campagne>` | Affiche les publications prêtes, puis les approuve et crée les brouillons après le mot BROUILLON |
| `schedule <campagne> <créneau>…` | Un créneau par sujet, commun aux deux réseaux. Affiche comptes, dates et textes, puis programme après le mot PROGRAMMER |
| `check <envoi>` | Relit l’état distant sans corriger Postiz |

```powershell
ssh -t monserveur docker exec -it asterie-studio-studio-mcp-1 node dist/packages/server/src/postiz-cli.js channels
```

Les publications préparées avant la liaison de la Page gardent l’ancienne destination fictive : préparer une nouvelle campagne. Un réseau dont la destination n’est pas reliée est écarté avec son motif. Les publications Instagram partent avec `post_type: post`. Un brouillon modifié dans Postiz est signalé `diverged`. Facebook va chercher les images par leur adresse : les fichiers `.png` et `.jpg` de `/uploads` sont lisibles sans authentification.

### Programmation

Un créneau est une heure de Paris, par exemple `2027-01-13T18:00`, à au moins cinq minutes de l’instant présent. Une heure qui existe deux fois demande son décalage (`+01:00` ou `+02:00`), une heure absente est refusée.

Un brouillon encore intact est mis à jour sous le même identifiant avec sa nouvelle date. Changer seulement son statut le publierait aussitôt, sa date étant passée. Un brouillon supprimé dans Postiz est recréé. Une publication déjà programmée ou modifiée dans Postiz est écartée. Déplacer ou annuler une programmation se fait dans Postiz ; `check` signale alors l’écart.
