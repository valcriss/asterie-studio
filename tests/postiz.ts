import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import type { Sql } from "postgres";
import { expect } from "vitest";
import type { Studio } from "../packages/server/src/db.js";
import {
	bindAccount,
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
			{
				id: "ig-1",
				name: "lebudget",
				identifier: "instagram",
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
	const destinations = () =>
		sql`select network,postiz_integration_id,account_id,display_name from destinations where brand_id=${brand} order by network`;
	const before = await destinations();
	try {
		await expect(
			bindAccount(sql, brand, actor, api, {
				network: "facebook",
				integrationId: "inconnue",
				accountId: "123",
			}),
		).rejects.toMatchObject({ code: "DESTINATION_UNVERIFIED" });
		// Un compte Instagram ne peut pas devenir la destination Facebook.
		await expect(
			bindAccount(sql, brand, actor, api, {
				network: "facebook",
				integrationId: "ig-1",
				accountId: "123",
			}),
		).rejects.toMatchObject({ code: "DESTINATION_UNVERIFIED" });
		// Avant liaison, rien n'est envoyable.
		expect(
			(await draftable(sql, brand, studio, api, campaignId)).ready,
		).toEqual([]);
		// Les comptes liés reprennent les identités déjà figées dans les publications.
		fake.state.channels = before.map((d) => ({
			id: d.network === "facebook" ? "fb-1" : "ig-1",
			name: d.display_name,
			identifier: d.network,
			disabled: false,
		}));
		for (const d of before) {
			await bindAccount(sql, brand, actor, api, {
				network: d.network,
				integrationId: d.network === "facebook" ? "fb-1" : "ig-1",
				accountId: "123",
			});
			await sql`update destinations set account_id=${d.account_id} where brand_id=${brand} and network=${d.network}`;
		}
		const { ready } = await draftable(sql, brand, studio, api, campaignId);
		expect(ready.map((p) => p.destination.network).sort()).toEqual([
			"facebook",
			"instagram",
		]);
		expect(fake.state.created).toHaveLength(0);
		const results = await createDrafts(studio, api, campaignId, ready);
		expect(results).toMatchObject([
			{ status: "draft", errorCode: null },
			{ status: "draft", errorCode: null },
		]);
		expect(fake.state.created).toHaveLength(2);
		const deliveries = (await studio.get(campaignId)).deliveries.filter(
			(d) => !d.simulation,
		);
		expect(deliveries).toHaveLength(2);
		// Une seconde commande ne crée pas de doublon.
		expect(
			(await draftable(sql, brand, studio, api, campaignId)).ready,
		).toEqual([]);
		const [first] = deliveries;
		const deliveryId = first?.deliveryId ?? "";
		expect(await studio.deliveries.reconcile(deliveryId, api)).toMatchObject({
			status: "draft",
		});
		const remote = fake.state.posts.find((p) => p.id === first?.remoteId);
		if (remote) remote.content = "<p>Texte modifié dans Postiz</p>";
		expect(await studio.deliveries.reconcile(deliveryId, api)).toMatchObject({
			status: "diverged",
		});
	} finally {
		for (const d of before)
			await sql`update destinations set postiz_integration_id=${d.postiz_integration_id},account_id=${d.account_id},display_name=${d.display_name} where brand_id=${brand} and network=${d.network}`;
		await fake.close();
	}
}
