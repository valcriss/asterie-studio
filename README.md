<div align="center">

# Asterie Studio

**Préparez vos campagnes sociales en conversation. Gardez la main sur chaque publication.**

[![Vérifications](https://github.com/valcriss/asterie-studio/actions/workflows/ci.yml/badge.svg)](https://github.com/valcriss/asterie-studio/actions/workflows/ci.yml)
![TypeScript strict](https://img.shields.io/badge/TypeScript-strict-3178C6)
![PostgreSQL 17](https://img.shields.io/badge/PostgreSQL-17-4169E1)
![Simulation](https://img.shields.io/badge/Diffusion-simulée-8250DF)

[Démo](#démo) · [Guide local](docs/local.md) · [MCP](docs/mcp.md) · [API HTTP](docs/api.md) · [Feuille de route](docs/roadmap.md)

</div>

Asterie Studio conserve les briefs, les visuels, les légendes et les validations dans PostgreSQL et un espace média privé. Vous pouvez fermer une conversation, en ouvrir une autre et reprendre la campagne à la dernière version enregistrée.

## Démo

<table>
<tr>
<td width="38%" align="center">
<a href="examples/portrait/portrait.png"><img src="examples/portrait/mobile.png" width="300" alt="Visuel de démonstration sur les abonnements oubliés, avec le titre Vous les avez oubliés."></a>
</td>
<td valign="top">

### De l’illustration au portrait

Le brief de cet exemple tient en une phrase. Comment rappeler à quelqu’un qu’un abonnement oublié lui coûte encore 9,99 € par mois ?

Le moteur compose le titre, le sous-titre, le montant et la signature sur une illustration existante. Il produit un portrait **1080 × 1350** et un aperçu pour mobile.

[Illustration source](examples/portrait/source.png) · [Portrait HD](examples/portrait/portrait.png) · [Fiche technique](examples/portrait/portrait.json)

</td>
</tr>
</table>

Pour reproduire ce visuel, installez **Node.js 24 ou 26** avec npm, puis lancez les commandes suivantes. Cette démo fonctionne sans base de données, sans compte social et sans appel à une IA.

```sh
git clone https://github.com/valcriss/asterie-studio.git
cd asterie-studio
npm ci
npm run portrait
```

Ouvrez [mobile.png](examples/portrait/mobile.png) pour vérifier la lisibilité à petite taille. Pour essayer une autre accroche, modifiez le [texte de la démo](packages/renderer/src/demo.ts) et relancez `npm run portrait`.

## Une campagne de bout en bout

| Étape | Ce que vous pouvez faire |
| --- | --- |
| **Préparer** | Définir la marque, le brief, la période et les destinations depuis un client MCP ou l’API HTTP. |
| **Composer** | Simuler les propositions de texte et d’image, puis produire un visuel avec le moteur de rendu. |
| **Relire** | Retrouver la campagne, prévisualiser un portrait et corriger une légende. |
| **Valider** | Examiner la version et les destinations choisies avant confirmation humaine dans le terminal. |
| **Planifier** | Tester les créneaux, les doublons et la reprise après erreur avec une simulation de Postiz. |

> [!IMPORTANT]
> **La diffusion est simulée.** Le connecteur réel reste à valider avec Postiz et Meta. La destination Facebook prévue est une **Page**. Le MCP distant ne peut ni confirmer une approbation ni programmer un envoi.

## Choisir son point d’entrée

- **Développement local** — [Créer une campagne fictive](docs/local.md) avec PostgreSQL 17, puis la retrouver via MCP ou HTTP.
- **Assistant conversationnel** — [Configurer MCP](docs/mcp.md) en local sur stdio ou à distance sur HTTPS avec OAuth.
- **Intégration** — [Explorer le contrat HTTP](docs/api.md) et la [spécification OpenAPI](docs/openapi.json).
- **Exploitation** — [Déployer les deux stacks et tester la restauration](docs/deployment.md). Les deux images GHCR sont publiques.

## Images Docker

Le [workflow de publication](.github/workflows/images.yml) publie deux images Linux AMD64 dans [GitHub Packages](https://github.com/valcriss/asterie-studio/packages) après les tests.

| Image | Usage |
| --- | --- |
| [`ghcr.io/valcriss/asterie-studio`](https://github.com/valcriss/asterie-studio/pkgs/container/asterie-studio) | Serveur MCP, API et workers |
| [`ghcr.io/valcriss/asterie-ops`](https://github.com/valcriss/asterie-studio/pkgs/container/asterie-ops) | Vérification, sauvegarde et restauration |

Chaque image reçoit le tag Git exact et le SHA complet du commit. Consultez le [guide de livraison](docs/deployment.md#publication-dune-version) pour les formats acceptés.

## Vérifier une modification

```sh
npm run lint
npm run typecheck
npm test
npm run build
```

Pour les tests d’intégration, utilisez une base jetable nommée `studio_test`. Le [guide de test](docs/testing.md) détaille les scénarios PostgreSQL, Docker et de reprise après incident.

---

[Architecture](docs/architecture.md) · [Données](docs/database.md) · [Workers](docs/workers.md) · [Postiz](docs/postiz.md) · [Sécurité](docs/security.md) · [Décisions](docs/decisions.md)
