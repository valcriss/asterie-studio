# Modèle de données proposé

PostgreSQL conserve les relations et l’historique. Les fichiers résident sur volume. Clés UUID, dates `timestamptz`, clés étrangères garantissant l’appartenance à la même marque.

| Table | Colonnes structurantes | Contrainte |
| --- | --- | --- |
| brands | slug, name, timezone | slug unique |
| brand_versions | brand_id, number, charter, logo_asset_id | immuable, numéro unique par marque |
| destinations | brand_id, network, postiz_integration_id, enabled | compte unique par marque et réseau |
| assets | brand_id, kind, storage_key, sha256, mime, width, height, review_state | clé opaque unique et contenu immuable |
| campaigns | brand_version_id, brief, period_start, period_end | fin après ou égale au début |
| topics | campaign_id, position, angle | position unique par campagne |
| posts | topic_id, destination_id, current_version_id | unique par sujet et compte |
| post_versions | post_id, number, caption, render_spec, content_hash | unique par publication et numéro |
| version_assets | version_id, asset_id, position | ordre unique, rendu requis avant accord |
| approvals | version_id, actor_id, approved_hash, approved_at, revoked_at | une active par version |
| deliveries | post_id, version_id, approval_id, scheduled_at, timezone, confirmed_by, confirmed_at, status, remote_id, request_key | clé unique et un envoi actif par publication |
| jobs | kind, input, source_version_id, state, attempt, available_at, lease_until, lease_token_hash, result_ref, error_code | index état et disponibilité |
| job_dependencies | job_id, prerequisite_id | sans cycle |
| requests | principal_id, operation, idempotency_key, payload_hash, result_ref | triplet principal, opération et clé unique |
| audit_events | actor_id, action, entity_id, correlation_id, details | ajout seul, détails filtrés |

## Transactions

- Créer publication, première version et pointeur courant ensemble. Une clé composée vérifie que la version appartient à la publication.
- Pour chaque correction, verrouiller la publication et comparer la version attendue. Retourner `VERSION_CONFLICT` si elle diffère. Sinon insérer la révision, révoquer l’accord et déplacer le pointeur. Si une livraison est active, appliquer la [réconciliation](postiz.md).
- Calculer SHA-256 sur une sérialisation canonique du compte, du texte exact et des empreintes ordonnées des médias. Confirmer le créneau séparément.
- Vérifier l’accord actif et enregistrer l’intention avant l’appel réseau. Aucun appel externe dans une transaction ouverte.
- Réserver une tâche éligible avec `FOR UPDATE SKIP LOCKED`. Seul le détenteur du bail courant peut terminer. Ne jamais réattribuer automatiquement une livraison externe incertaine.
- Contrôler les médias temporaires avant déplacement et référencement. Ne jamais supprimer un actif lié à une version.

## Migrations

SQL numéroté, somme de contrôle et verrou exclusif de migration. Tester sur base vide puis sur la version précédente. Prévoir sauvegarde restaurée en test avant changement destructif. Utiliser uniquement des données fictives.

## Sous-ensemble implémenté

001 et 002 couvrent marques, chartes textuelles, destinations, brouillons et journal de création. campaign_destinations conserve la sélection initiale avec clés composées par marque. requests référence uniquement les campagnes pour le moment. Les médias, versions de publications, accords, livraisons et tâches nécessitent des migrations ultérieures.

003 ajoute uploads, assets et le logo facultatif de la charte. Le dépôt conserve empreinte, dimensions et clé UUID du PNG original sur volume privé. L’expiration à une heure limite le premier import. Une référence importée reste liée à son dépôt. Chaque opération possède sa contrainte d’unicité par principal et clé. La revue et l’import sont journalisés. Prévoir la collecte des fichiers abandonnés avant exploitation.

004 crée jobs, engine_pauses et job_requests. Une ligne image possède une seule dépendance texte de la même campagne, garantie par clé composée. Une tâche texte ne peut pas avoir de parent. Les entrées figent charte, version, brief, position et références. La réservation combine verrou par marque et moteur, FOR UPDATE SKIP LOCKED et index unique partiel. Le serveur stocke uniquement l’empreinte du bail. La clé de requête rejoue le résultat, sauf si le bail demandé est devenu invalide. Les fichiers restent hors transaction et peuvent nécessiter une purge en cas d’annulation.

005 autorise les médias render uniquement par composition côté serveur. La table immuable portraits associe chaque rendu à sa source et à la version de charte dans la même marque. Elle garde le texte, les montants, la version du modèle, la police, les empreintes des fichiers originaux, des entrées décodées puis réencodées et du résultat. Unicité par marque, principal et requestId. Les médias sources restent intacts.

006 ajoute topics, posts, post_versions, version_assets, approvals et editorial_requests. La clé différée garantit que le pointeur courant appartient à la publication. Les versions et liens médias sont conservés. Les corrections verrouillent la publication et révoquent l’accord précédent dans la même transaction. SHA-256 porte sur un tableau JSON UTF-8 contenant la destination normalisée, la légende exacte et les empreintes des rendus dans leur ordre.

Les anciennes destinations ont une identité inconnue. Renseigner account_type (page pour Facebook, instagram_account pour Instagram), account_id et display_name avant préparation. Aucune inférence depuis postiz_integration_id. Une modification de destination révoque ses accords actifs. Le contrôle de concordance distante relève de P8.

007 ajoute schedule_requests (sélections immuables), deliveries (intentions et résultats par publication) et delivery_replays (demandes réutilisant une intention). Une seule ligne active par publication. Les accords sont liés à la version et à la marque. La confirmation enregistre acteur, date, sélection et créneau séparément de l’accord. Aucun appel réseau pendant une transaction. Les tables simulated_accounts, simulated_media et simulated_calendar appartiennent exclusivement au simulateur.
