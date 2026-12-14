import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import type { Sql } from "postgres";
import { expect } from "vitest";
import type { Studio } from "../packages/server/src/db.js";
import {
	bindPage,
	createDrafts,
	draftable,
} from "../packages/server/src/drafts.js";
import { postiz } from "../packages/server/src/postiz.js";

type Stored = {
	id: string;
	content: string;
	state: string;
	integration: { id: string };
};

/** Doublure du sous-ensemble de l'API publique Postiz utilisé par le connecteur. */
export async function fakePostiz() {
	const app = Fastify({ bodyLimit: 6 * 1024 * 1024 });
	const state = {
		channels: [
			{
				id: "fb-1",
				name: "Le Budget",
				identifier: "facebook",
				disabled: false,
			},
		],
		posts: [] as Stored[],
		created: [] as Record<string, unknown>[],
		uploads: 0,
		mode: "ok" as "ok" | "reject" | "lost",
	};
	app.addContentTypeParser(
		/^multipart\/form-data/,
		{ parseAs: "buffer" },
		(_req, body, done) => done(null, body),
	);
	app.addHook("onRequest", async (req, reply) => {
		if (req.headers.authorization !== "cle-de-test")
			return reply.code(401).send({});
	});
	app.get("/api/public/v1/integrations", async () => state.channels);
	app.post("/api/public/v1/upload", async () => {
		state.uploads++;
		return {
			id: randomUUID(),
			path: `https://social.test/uploads/${state.uploads}.png`,
		};
	});
	app.get("/api/public/v1/posts", async () => ({ posts: state.posts }));
	app.post("/api/public/v1/posts", async (req, reply) => {
		if (state.mode === "reject") return reply.code(400).send({});
		const body = req.body as {
			type: string;
			posts: {
				integration: { id: string };
				value: { content: string }[];
			}[];
		};
		state.created.push(body);
		const [post] = body.posts;
		const stored = {
			id: `post-${state.created.length}`,
			content: post?.value[0]?.content ?? "",
			state: body.type === "draft" ? "DRAFT" : "QUEUE",
			integration: { id: post?.integration.id ?? "" },
		};
		state.posts.push(stored);
		if (state.mode === "lost") return reply.code(504).send({});
		return reply
			.code(201)
			.send([{ postId: stored.id, integration: stored.integration.id }]);
	});
	const url = await app.listen({ host: "127.0.0.1", port: 0 });
	return { url, state, close: () => app.close() };
}

/** Une campagne avec deux publications Facebook et Instagram pas encore envoyées. */
export async function checkPostiz(
	sql: Sql,
	brand: string,
	studio: Studio,
	campaignId: string,
) {
	const fake = await fakePostiz();
	const api = postiz(fake.url, "cle-de-test");
	const actor = randomUUID();
	try {
		await expect(
			bindPage(sql, brand, actor, api, {
				integrationId: "inconnue",
				pageId: "123",
			}),
		).rejects.toMatchObject({ code: "DESTINATION_UNVERIFIED" });
		// Avant liaison, rien n'est envoyable.
		expect(
			(await draftable(sql, brand, studio, api, campaignId)).ready,
		).toEqual([]);
		const [before] =
			await sql`select postiz_integration_id,account_id,display_name from destinations where brand_id=${brand} and network='facebook'`;
		if (!before) throw Error("Destination absente");
		// La Page liée reprend l'identité déjà figée dans les publications de test.
		fake.state.channels = [
			{
				id: "fb-1",
				name: before.display_name,
				identifier: "facebook",
				disabled: false,
			},
		];
		await bindPage(sql, brand, actor, api, {
			integrationId: "fb-1",
			pageId: before.account_id.replace(/\D/g, "") || "123",
		});
		await sql`update destinations set account_id=${before.account_id} where brand_id=${brand} and network='facebook'`;

		const { ready, skipped } = await draftable(
			sql,
			brand,
			studio,
			api,
			campaignId,
		);
		expect(ready.length).toBeGreaterThanOrEqual(1);
		expect(skipped.some((s) => s.network === "instagram")).toBe(true);
		expect(fake.state.created).toHaveLength(0);
		const [first] = ready;
		if (!first) throw Error("Publication absente");
		const [result] = await createDrafts(studio, api, campaignId, [first]);
		expect(result).toMatchObject({ status: "draft", errorCode: null });
		expect(fake.state.uploads).toBe(first.assetIds.length);
		expect(fake.state.created).toEqual([
			expect.objectContaining({ type: "draft", shortLink: false }),
		]);
		const listed = (await studio.get(campaignId)).deliveries.find(
			(d) => d.postId === first.postId && d.status === "draft",
		);
		expect(listed).toMatchObject({ simulation: false, remoteId: "post-1" });
		// Une seconde commande ne crée pas de doublon.
		const again = await draftable(sql, brand, studio, api, campaignId);
		expect(again.ready.map((p) => p.postId)).not.toContain(first.postId);
		const deliveryId = listed?.deliveryId ?? "";
		expect(await studio.deliveries.reconcile(deliveryId, api)).toMatchObject({
			status: "draft",
		});
		const [remote] = fake.state.posts;
		if (remote) remote.content = "<p>Texte modifié dans Postiz</p>";
		expect(await studio.deliveries.reconcile(deliveryId, api)).toMatchObject({
			status: "diverged",
		});
		await sql`update destinations set postiz_integration_id=${before.postiz_integration_id} where brand_id=${brand} and network='facebook'`;
	} finally {
		await fake.close();
	}
}
