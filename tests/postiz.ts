import { randomUUID } from "node:crypto";
import Fastify from "fastify";
import type { Sql } from "postgres";
import { expect } from "vitest";
import type { Studio } from "../packages/server/src/db.js";
import {
	bindAccount,
	publish,
	reschedule,
	send,
	sendable,
	unschedule,
} from "../packages/server/src/drafts.js";
import { postiz } from "../packages/server/src/postiz.js";

type Stored = {
	id: string;
	content: string;
	state: string;
	publishDate: string;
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
			date: string;
			posts: {
				integration: { id: string };
				value: { id?: string; content: string }[];
			}[];
		};
		state.created.push(body);
		const [post] = body.posts;
		const previous = state.posts.find((p) => p.id === post?.value[0]?.id);
		const stored = {
			id: previous?.id ?? `post-${state.created.length}`,
			content: post?.value[0]?.content ?? "",
			state: body.type === "draft" ? "DRAFT" : "QUEUE",
			publishDate: body.date,
			integration: { id: post?.integration.id ?? "" },
		};
		if (previous) Object.assign(previous, stored);
		else state.posts.push(stored);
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
		expect((await sendable(sql, brand, studio, api, campaignId)).ready).toEqual(
			[],
		);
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
		const { ready } = await sendable(sql, brand, studio, api, campaignId);
		expect(ready.map((p) => p.destination.network).sort()).toEqual([
			"facebook",
			"instagram",
		]);
		expect(fake.state.created).toHaveLength(0);
		const results = await send(studio, api, campaignId, ready);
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
		expect((await sendable(sql, brand, studio, api, campaignId)).ready).toEqual(
			[],
		);
		await checkSchedule(sql, brand, studio, api, fake, campaignId);
		const [first] = (await studio.get(campaignId)).deliveries.filter(
			(d) => d.status === "scheduled",
		);
		const deliveryId = first?.deliveryId ?? "";
		expect(await studio.deliveries.reconcile(deliveryId, api)).toMatchObject({
			status: "scheduled",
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

/** Programme les brouillons existants : mêmes publications distantes, sans doublon. */
async function checkSchedule(
	sql: Sql,
	brand: string,
	studio: Studio,
	api: ReturnType<typeof postiz>,
	fake: Awaited<ReturnType<typeof fakePostiz>>,
	campaignId: string,
) {
	const at = "2099-01-13T18:00:00+01:00";
	const plan = () => sendable(sql, brand, studio, api, campaignId, () => at);
	const [facebook, instagram] = fake.state.posts;
	if (!facebook || !instagram) throw Error("Brouillons absents");
	// Programmée à la main dans Postiz : Studio n'y touche pas.
	instagram.state = "QUEUE";
	let prepared = await plan();
	expect(prepared.ready).toMatchObject([
		{ replaces: true, scheduledAt: "2099-01-13T18:00:00+01:00" },
	]);
	expect(prepared.skipped).toHaveLength(1);
	// Refus démontré : le brouillon reste un brouillon.
	fake.state.mode = "reject";
	expect(await send(studio, api, campaignId, prepared.ready)).toMatchObject([
		{ status: "failed", errorCode: "REMOTE_REJECTED" },
	]);
	fake.state.mode = "ok";
	instagram.state = "DRAFT";
	// Brouillon supprimé dans Postiz : une nouvelle publication est créée.
	fake.state.posts.splice(fake.state.posts.indexOf(instagram), 1);
	prepared = await plan();
	expect(prepared.ready.map((p) => p.replaces).sort()).toEqual([false, true]);
	const results = await send(studio, api, campaignId, prepared.ready);
	expect(results).toMatchObject([
		{ status: "scheduled", errorCode: null },
		{ status: "scheduled", errorCode: null },
	]);
	expect(fake.state.posts).toHaveLength(2);
	expect(fake.state.posts.map((p) => p.state)).toEqual(["QUEUE", "QUEUE"]);
	expect(facebook.publishDate).toBe("2099-01-13T17:00:00.000Z");
	expect((await plan()).ready).toEqual([]);
	await checkReschedule(sql, brand, studio, api, fake, campaignId);
}

/** Déplacement demandé par un agent : la seule date change, avec 6 heures de marge. */
async function checkReschedule(
	sql: Sql,
	brand: string,
	studio: Studio,
	api: ReturnType<typeof postiz>,
	fake: Awaited<ReturnType<typeof fakePostiz>>,
	campaignId: string,
) {
	const posts = (await studio.get(campaignId)).topics.flatMap((t) => t.posts);
	const request = (scheduledAt: string, requestId = randomUUID()) => ({
		requestId,
		campaignId,
		items: posts.map((p) => ({ postId: p.postId, scheduledAt })),
	});
	const run = (input: ReturnType<typeof request>, now?: number) =>
		reschedule(sql, brand, studio, api, input, now);
	const refused = { code: "RESCHEDULE_REFUSED" };
	const current = Date.parse("2099-01-13T18:00:00+01:00");
	const hour = 3_600_000;
	// Diffusion imminente, puis nouvelle date trop proche.
	await expect(
		run(request("2099-01-20T18:00"), current - 5 * hour),
	).rejects.toMatchObject(refused);
	await expect(
		run(request("2099-01-10T18:00"), Date.parse("2099-01-10T13:00:00+01:00")),
	).rejects.toMatchObject(refused);
	const [remote] = fake.state.posts;
	if (!remote) throw Error("Publication absente");
	remote.state = "PUBLISHED";
	await expect(run(request("2099-01-20T18:00"))).rejects.toMatchObject(refused);
	remote.state = "QUEUE";
	// Refus démontré par Postiz : l'ancienne programmation reste.
	fake.state.mode = "reject";
	expect(await run(request("2099-01-20T18:00"))).toMatchObject([
		{ status: "failed" },
		{ status: "failed" },
	]);
	fake.state.mode = "ok";
	const before = fake.state.posts.map((p) => p.id);
	const moved = request("2099-01-20T18:00");
	expect(await run(moved)).toMatchObject([
		{ status: "scheduled", errorCode: null },
		{ status: "scheduled", errorCode: null },
	]);
	expect(fake.state.posts.map((p) => p.id)).toEqual(before);
	expect(fake.state.posts.map((p) => p.publishDate)).toEqual([
		"2099-01-20T17:00:00.000Z",
		"2099-01-20T17:00:00.000Z",
	]);
	const sent = fake.state.created.length;
	expect(await run(moved)).toMatchObject([
		{ status: "scheduled" },
		{ status: "scheduled" },
	]);
	expect(fake.state.created).toHaveLength(sent);
	expect(
		(await studio.get(campaignId)).deliveries
			.filter((d) => d.status === "scheduled")
			.map((d) => d.scheduledAt),
	).toEqual(["2099-01-20T18:00:00+01:00", "2099-01-20T18:00:00+01:00"]);
	await checkPublish(sql, brand, studio, api, fake, campaignId);
}

/** Programmation et annulation demandées depuis la conversation. */
async function checkPublish(
	sql: Sql,
	brand: string,
	studio: Studio,
	api: ReturnType<typeof postiz>,
	fake: Awaited<ReturnType<typeof fakePostiz>>,
	campaignId: string,
) {
	const posts = (await studio.get(campaignId)).topics.flatMap((t) => t.posts);
	const cancel = () =>
		unschedule(studio, api, {
			campaignId,
			postIds: posts.map((p) => p.postId),
		});
	const request = (scheduledAt: string, hash?: string) => ({
		campaignId,
		items: posts.map((p) => ({
			postId: p.postId,
			contentHash: hash ?? p.contentHash,
			scheduledAt,
		})),
	});
	const run = (input: ReturnType<typeof request>, now?: number) =>
		publish(sql, brand, randomUUID(), studio, api, input, now);
	const states = () => fake.state.posts.map((p) => p.state);
	const refused = { code: "PUBLISH_REFUSED" };
	// Déjà programmée à une autre date.
	await expect(run(request("2099-01-21T18:00"))).rejects.toMatchObject(refused);
	expect(await cancel()).toMatchObject([
		{ status: "draft", errorCode: null },
		{ status: "draft", errorCode: null },
	]);
	expect(states()).toEqual(["DRAFT", "DRAFT"]);
	await expect(cancel()).rejects.toMatchObject(refused);
	await expect(run(request("2099-01-20T18:00", "autre"))).rejects.toMatchObject(
		refused,
	);
	await expect(
		run(request("2099-01-20T18:00"), Date.parse("2099-01-20T17:30:00+01:00")),
	).rejects.toMatchObject(refused);
	expect(states()).toEqual(["DRAFT", "DRAFT"]);
	// Le créneau annulé peut être redemandé : il part vraiment.
	const ids = fake.state.posts.map((p) => p.id);
	expect(await run(request("2099-01-20T18:00"))).toMatchObject([
		{ status: "scheduled" },
		{ status: "scheduled" },
	]);
	expect(states()).toEqual(["QUEUE", "QUEUE"]);
	expect(fake.state.posts.map((p) => p.id)).toEqual(ids);
	const sent = fake.state.created.length;
	await run(request("2099-01-20T18:00"));
	expect(fake.state.created).toHaveLength(sent);
	// Annulée à la main dans Postiz puis relue : la même date reste possible.
	for (const post of fake.state.posts) post.state = "DRAFT";
	for (const d of (await studio.get(campaignId)).deliveries)
		if (d.status === "scheduled")
			await studio.deliveries.reconcile(d.deliveryId, api);
	expect(await run(request("2099-01-20T18:00"))).toMatchObject([
		{ status: "scheduled" },
		{ status: "scheduled" },
	]);
	expect(states()).toEqual(["QUEUE", "QUEUE"]);
}
