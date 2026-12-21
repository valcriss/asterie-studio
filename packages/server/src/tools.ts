import { randomUUID } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ListToolsRequestSchema } from "@modelcontextprotocol/sdk/types.js";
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

const lecture = {
	readOnlyHint: true,
	destructiveHint: false,
	idempotentHint: true,
	openWorldHint: false,
};
const ecriture = {
	readOnlyHint: false,
	destructiveHint: false,
	idempotentHint: true,
	openWorldHint: false,
};

type Json = Record<string, unknown>;
function simplify(node: unknown): unknown {
	if (Array.isArray(node)) return node.map(simplify);
	if (node === null || typeof node !== "object") return node;
	const out: Json = {};
	for (const [key, value] of Object.entries(node as Json)) {
		if (["$schema", "format", "pattern", "title"].includes(key)) continue;
		out[key] = simplify(value);
	}
	return out;
}

// ChatGPT rejette le tools/list brut du SDK : par défaut, retire execution,
// $schema, format, pattern et title (MCP_TOOLS_CLEAN=0 pour désactiver).
// MCP_TOOLS_LIMIT garde les N premiers outils (diagnostic).
export function shapeTools(
	server: McpServer,
	env: { MCP_TOOLS_LIMIT?: string; MCP_TOOLS_CLEAN?: string },
) {
	const limit = Number(env.MCP_TOOLS_LIMIT ?? 0);
	const clean = env.MCP_TOOLS_CLEAN !== "0";
	if (!limit && !clean) return;
	const handlers = (
		server.server as unknown as {
			_requestHandlers: Map<
				string,
				(request: unknown, extra: unknown) => Promise<{ tools: Json[] }>
			>;
		}
	)._requestHandlers;
	const original = handlers.get("tools/list");
	if (!original) return;
	server.server.setRequestHandler(ListToolsRequestSchema, async (...args) => {
		const result = await original(...(args as [unknown, unknown]));
		let tools = result.tools;
		if (limit) tools = tools.slice(0, limit);
		if (clean)
			tools = tools.map(({ execution: _execution, ...tool }) => ({
				...tool,
				inputSchema: simplify(tool.inputSchema),
			}));
		return { ...result, tools } as never;
	});
}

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
				annotations: {
					readOnlyHint: false,
					destructiveHint: true,
					idempotentHint: false,
					openWorldHint: true,
				},
			},
			(v) => call(async () => ({ results: await calendar.publish(v) })),
		);
		server.registerTool(
			"campaign_unschedule",
			{
				description:
					"Annule la programmation de publications pas encore parties, à la demande de l’utilisateur : elles redeviennent des brouillons dans Postiz.",
				inputSchema: cancellation,
				annotations: {
					readOnlyHint: false,
					destructiveHint: true,
					idempotentHint: true,
					openWorldHint: true,
				},
			},
			(v) => call(async () => ({ results: await calendar.unschedule(v) })),
		);
		server.registerTool(
			"campaign_reschedule",
			{
				description:
					"Change uniquement la date de publications déjà programmées (voir campaign_get), à la demande explicite de l’utilisateur. Heure de Paris au format 2027-01-13T18:00. La date actuelle et la nouvelle doivent être à au moins 6 heures. Ne programme rien de nouveau et ne modifie ni texte ni image.",
				inputSchema: move,
				annotations: {
					readOnlyHint: false,
					destructiveHint: false,
					idempotentHint: true,
					openWorldHint: true,
				},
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
				annotations: lecture,
			},
			() => call(() => studio.brand(remote.brandId)),
		);
	server.registerTool(
		"brand_get",
		{
			description:
				"Consulte la marque, sa charte graphique et ses réglages. Lecture seule.",
			inputSchema: byBrand,
			annotations: lecture,
		},
		(v) => call(() => studio.brand(v.brandId)),
	);
	server.registerTool(
		"campaign_get",
		{
			description:
				"Consulte une campagne : brief, publications, contentHash et programmation. Lecture seule.",
			inputSchema: byCampaign,
			annotations: lecture,
		},
		(v) => call(() => studio.get(v.campaignId)),
	);
	server.registerTool(
		"campaign_create",
		{
			description:
				"Crée une campagne à partir d’un brief. Rejouable avec le même requestId sans doublon.",
			inputSchema: mutation,
			annotations: ecriture,
		},
		({ requestId, ...input }) => call(() => studio.create(input, requestId)),
	);
	server.registerTool(
		"references_list",
		{
			description:
				"Liste les images de référence d’une marque, par pages (cursor). Lecture seule.",
			inputSchema: references,
			annotations: lecture,
		},
		(v) => call(() => studio.media.references(v.brandId, v.cursor)),
	);
	server.registerTool(
		"asset_import",
		{
			description:
				"Importe un fichier déjà téléversé (uploadId) comme référence, source ou logo de la marque. Rejouable avec le même requestId.",
			inputSchema: assetImport,
			annotations: ecriture,
		},
		(v) => call(() => studio.media.importAsset(v)),
	);
	server.registerTool(
		"visual_preview",
		{
			description:
				"Affiche un visuel (image PNG) à partir de son assetId pour le montrer à l’utilisateur. Lecture seule.",
			inputSchema: preview,
			annotations: lecture,
		},
		async (v) => {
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
		},
	);
	server.registerTool(
		"campaign_generate",
		{
			description:
				"Lance rédaction puis image. La tâche image rend renderId, visuel final avec ses textes, à relire avec visual_preview puis à passer à campaign_prepare sans visual_compose. referenceIds vide : les références par défaut de la marque sont utilisées.",
			inputSchema: generate,
			annotations: { ...ecriture, openWorldHint: true },
		},
		(v) => call(() => studio.jobs.generate(v)),
	);
	server.registerTool(
		"generation_status",
		{
			description:
				"Donne l’état d’une tâche de génération (rédaction ou image) à partir de jobId. Lecture seule.",
			inputSchema: job,
			annotations: lecture,
		},
		(v) => call(() => studio.jobs.status(v.jobId)),
	);
	server.registerTool(
		"generation_import",
		{
			description:
				"Enregistre à la main le résultat (texte ou image) d’une tâche de génération en attente. Rejouable avec le même requestId.",
			inputSchema: manual,
			annotations: ecriture,
		},
		(v) => call(() => studio.jobs.manual(v)),
	);
	server.registerTool(
		"engine_resume",
		{
			description:
				"Relance le moteur de génération après une interruption. Rejouable avec le même requestId.",
			inputSchema: resume,
			annotations: ecriture,
		},
		(v) => call(() => studio.jobs.resume(v.kind, v.requestId)),
	);
	server.registerTool(
		"visual_compose",
		{
			description:
				"Compose un visuel final en ajoutant les textes à une image source. Rejouable avec le même requestId.",
			inputSchema: compose,
			annotations: ecriture,
		},
		(v) => call(() => studio.compose(v)),
	);
	server.registerTool(
		"campaign_history",
		{
			description:
				"Liste l’historique des publications d’une marque, par pages (cursor). Lecture seule.",
			inputSchema: history,
			annotations: lecture,
		},
		(v) => call(() => studio.posts.history(v.brandId, v.cursor)),
	);
	server.registerTool(
		"campaign_prepare",
		{
			description:
				"Prépare les publications d’une campagne à partir des textes et images générés. Rejouable avec le même requestId.",
			inputSchema: prepare,
			annotations: ecriture,
		},
		(v) => call(() => studio.posts.prepare(v)),
	);
	server.registerTool(
		"post_update",
		{
			description:
				"Modifie le texte ou le visuel d’une publication non encore programmée. Rejouable avec le même requestId.",
			inputSchema: update,
			annotations: ecriture,
		},
		(v) => call(() => studio.posts.update(v)),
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
				annotations: lecture,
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
			annotations: ecriture,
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
			annotations: ecriture,
		},
		(v) =>
			call(async () => ({
				status: "confirmation_required",
				...(await studio.deliveries.propose(v, "draft")),
			})),
	);
	return server;
}
