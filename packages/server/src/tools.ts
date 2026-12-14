import { randomUUID } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { z } from "zod";
import {
	assetImport,
	byBrand,
	byCampaign,
	mutation,
	preview,
	references,
} from "../../contracts/src/index.js";
import { generate, job, manual, resume } from "../../contracts/src/jobs.js";
import { compose } from "../../contracts/src/portrait.js";
import {
	approval,
	history,
	prepare,
	update,
} from "../../contracts/src/posts.js";
import { draft, schedule } from "../../contracts/src/schedule.js";
import { failure } from "./app.js";
import type { Studio } from "./db.js";
import { cancellation, move, publication } from "./drafts.js";

async function call(run: () => Promise<unknown>) {
	try {
		return {
			content: [{ type: "text" as const, text: JSON.stringify(await run()) }],
		};
	} catch (error) {
		const e = failure(error);
		return {
			isError: true,
			content: [
				{
					type: "text" as const,
					text: JSON.stringify({
						code: e.code,
						message: e.message,
						requestId: randomUUID(),
					}),
				},
			],
		};
	}
}
export function catalog(
	studio: Studio,
	remote?: { brandId: string },
	calendar?: {
		publish(input: z.infer<typeof publication>): Promise<unknown>;
		reschedule(input: z.infer<typeof move>): Promise<unknown>;
		unschedule(input: z.infer<typeof cancellation>): Promise<unknown>;
	},
) {
	const server = new McpServer({ name: "asterie-studio", version: "0.1.0" });
	if (calendar) {
		server.registerTool(
			"campaign_publish",
			{
				description:
					"Programme la PUBLICATION PUBLIQUE sur Facebook et Instagram. À n’appeler qu’après avoir montré à l’utilisateur, pour chaque publication, le visuel (visual_preview), le texte complet, le compte et la date, et reçu son accord explicite. Aucune approbation préalable ni confirmation sur le serveur : cet outil enregistre l’accord et programme. contentHash est celui de campaign_get pour le contenu montré. Heure de Paris au format 2027-01-13T18:00, à au moins une heure.",
				inputSchema: publication,
				annotations: { destructiveHint: true, openWorldHint: true },
			},
			(v) => call(async () => ({ results: await calendar.publish(v) })),
		);
		server.registerTool(
			"campaign_unschedule",
			{
				description:
					"Annule la programmation de publications pas encore parties, à la demande de l’utilisateur : elles redeviennent des brouillons dans Postiz.",
				inputSchema: cancellation,
			},
			(v) => call(async () => ({ results: await calendar.unschedule(v) })),
		);
		server.registerTool(
			"campaign_reschedule",
			{
				description:
					"Change uniquement la date de publications déjà programmées (voir campaign_get), à la demande explicite de l’utilisateur. Heure de Paris au format 2027-01-13T18:00. La date actuelle et la nouvelle doivent être à au moins 6 heures. Ne programme rien de nouveau et ne modifie ni texte ni image.",
				inputSchema: move,
			},
			(v) => call(async () => ({ results: await calendar.reschedule(v) })),
		);
	}
	if (remote)
		server.registerTool(
			"studio_context",
			{
				description:
					"Consulter la marque autorisée, sa charte et les destinations de simulation.",
				inputSchema: {},
			},
			() => call(() => studio.brand(remote.brandId)),
		);
	server.registerTool("brand_get", { inputSchema: byBrand }, (v) =>
		call(() => studio.brand(v.brandId)),
	);
	server.registerTool("campaign_get", { inputSchema: byCampaign }, (v) =>
		call(() => studio.get(v.campaignId)),
	);
	server.registerTool(
		"campaign_create",
		{ inputSchema: mutation },
		({ requestId, ...input }) => call(() => studio.create(input, requestId)),
	);
	server.registerTool("references_list", { inputSchema: references }, (v) =>
		call(() => studio.media.references(v.brandId, v.cursor)),
	);
	server.registerTool("asset_import", { inputSchema: assetImport }, (v) =>
		call(() => studio.media.importAsset(v)),
	);
	server.registerTool("visual_preview", { inputSchema: preview }, async (v) => {
		try {
			const { data, metadata } = await studio.media.preview(v.assetId);
			return {
				content: [
					{ type: "text" as const, text: JSON.stringify(metadata) },
					{
						type: "image" as const,
						mimeType: "image/png",
						data: data.toString("base64"),
					},
				],
			};
		} catch (error) {
			return call(async () => {
				throw error;
			});
		}
	});
	server.registerTool(
		"campaign_generate",
		{
			description:
				"Lance rédaction puis image. La tâche image rend renderId, visuel final avec ses textes, à relire avec visual_preview puis à passer à campaign_prepare sans visual_compose. referenceIds vide : les références par défaut de la marque sont utilisées.",
			inputSchema: generate,
		},
		(v) => call(() => studio.jobs.generate(v)),
	);
	server.registerTool("generation_status", { inputSchema: job }, (v) =>
		call(() => studio.jobs.status(v.jobId)),
	);
	server.registerTool("generation_import", { inputSchema: manual }, (v) =>
		call(() => studio.jobs.manual(v)),
	);
	server.registerTool("engine_resume", { inputSchema: resume }, (v) =>
		call(() => studio.jobs.resume(v.kind, v.requestId)),
	);
	server.registerTool("visual_compose", { inputSchema: compose }, (v) =>
		call(() => studio.compose(v)),
	);
	server.registerTool("campaign_history", { inputSchema: history }, (v) =>
		call(() => studio.posts.history(v.brandId, v.cursor)),
	);
	server.registerTool("campaign_prepare", { inputSchema: prepare }, (v) =>
		call(() => studio.posts.prepare(v)),
	);
	server.registerTool("post_update", { inputSchema: update }, (v) =>
		call(() => studio.posts.update(v)),
	);
	// Avec la programmation à distance, cette présentation sans effet égarait
	// l’agent : il attendait une confirmation sur le serveur.
	if (!calendar)
		server.registerTool(
			"post_approve",
			{
				description:
					"Présente le contenu pour confirmation locale. Aucun accord enregistré par MCP.",
				inputSchema: approval,
			},
			async (v) => {
				try {
					const post = await studio.posts.review(v);
					const images = await Promise.all(
						post.assetIds.map(async (id) => ({
							type: "image" as const,
							mimeType: "image/png",
							data: (await studio.media.preview(id)).data.toString("base64"),
						})),
					);
					return {
						content: [
							{
								type: "text" as const,
								text: JSON.stringify({
									...post,
									status: "confirmation_required",
									requestId: v.requestId,
								}),
							},
							...images,
						],
					};
				} catch (error) {
					return call(async () => {
						throw error;
					});
				}
			},
		);
	if (remote) return server;
	server.registerTool(
		"campaign_schedule",
		{
			description:
				"Prépare les créneaux pour confirmation interactive locale en simulation uniquement.",
			inputSchema: schedule,
		},
		(v) =>
			call(async () => ({
				status: "confirmation_required",
				...(await studio.deliveries.propose(v, "schedule")),
			})),
	);
	server.registerTool(
		"campaign_draft",
		{
			description:
				"Prépare les brouillons pour confirmation interactive en simulation uniquement.",
			inputSchema: draft,
		},
		(v) =>
			call(async () => ({
				status: "confirmation_required",
				...(await studio.deliveries.propose(v, "draft")),
			})),
	);
	return server;
}
