import { createHash, randomUUID } from "node:crypto";
import Fastify from "fastify";
import type { Sql } from "postgres";
import { z } from "zod";
import { id } from "../../contracts/src/index.js";
import { type Payload, payload } from "../../contracts/src/schedule.js";

const remote = z.strictObject({
	id,
	state: z.enum(["scheduled", "draft", "published", "cancelled"]),
	payload,
});
const create = z.strictObject({ deliveryId: id, payload });
export type Faults = {
	onCreate?: (data: Payload) => "reject" | "lost" | undefined;
	onUpload?: () => void;
};

// Contrat privé du double HTTP. Aucune adresse de service externe configurable.
export async function simulator(sql: Sql, brand: string, faults: Faults = {}) {
	const app = Fastify({ bodyLimit: 6 * 1024 * 1024 });
	const token = randomUUID();
	app.addHook("onRequest", async (req, reply) => {
		if (req.headers.authorization !== token) return reply.code(403).send();
	});
	app.addContentTypeParser(
		"image/png",
		{ parseAs: "buffer" },
		(_req, body, done) => done(null, body),
	);
	app.get("/accounts", async () =>
		Array.from(
			await sql`select integration_id as "integrationId",network,account_type as type,account_id as "accountId",name from simulated_accounts where brand_id=${brand}`,
		),
	);
	app.get<{ Params: { hash: string } }>("/media/:hash", async (req) => {
		const found =
			await sql`select sha256 from simulated_media where brand_id=${brand} and sha256=${req.params.hash}`;
		return { exists: found.length === 1 };
	});
	app.post("/media", async (req) => {
		faults.onUpload?.();
		const bytes = req.body;
		if (!Buffer.isBuffer(bytes)) throw Error();
		const sha256 = createHash("sha256").update(bytes).digest("hex");
		await sql`insert into simulated_media values(${brand},${sha256}) on conflict do nothing`;
		return { sha256 };
	});
	app.post("/posts", async (req, reply) => {
		const data = create.parse(req.body);
		const fault = faults.onCreate?.(data.payload);
		if (fault === "reject") return reply.code(422).send({ rejected: true });
		const refs =
			await sql`select sha256 from simulated_media where brand_id=${brand} and sha256 in ${sql(data.payload.media)}`;
		if (refs.length !== new Set(data.payload.media).size)
			return reply.code(422).send({ rejected: true });
		const state = data.payload.mode === "draft" ? "draft" : "scheduled";
		const [result] =
			await sql`insert into simulated_calendar(brand_id,delivery_id,payload,state) values(${brand},${data.deliveryId},${sql.json(data.payload)},${state}) returning id,state,payload`;
		if (fault === "lost") return reply.code(504).send();
		return result;
	});
	app.get<{ Params: { id: string } }>("/posts/:id", async (req) =>
		Array.from(
			await sql`select id,state,payload from simulated_calendar where brand_id=${brand} and delivery_id=${id.parse(req.params.id)}`,
		),
	);
	const url = await app.listen({ host: "127.0.0.1", port: 0 });
	function request(path: string, body?: Buffer | object) {
		return fetch(url + path, {
			method: body ? "POST" : "GET",
			headers: {
				authorization: token,
				...(body
					? {
							"content-type": Buffer.isBuffer(body)
								? "image/png"
								: "application/json",
						}
					: {}),
			},
			body: Buffer.isBuffer(body)
				? new Uint8Array(body)
				: body
					? JSON.stringify(body)
					: undefined,
			redirect: "error",
			signal: AbortSignal.timeout(5000),
		});
	}
	return {
		simulation: true,
		close: () => app.close(),
		async matches(data: Payload) {
			const accounts = z
				.array(
					z.object({
						integrationId: z.string(),
						network: z.string(),
						type: z.string().nullable(),
						accountId: z.string().nullable(),
						name: z.string().nullable(),
					}),
				)
				.parse(await (await request("/accounts")).json());
			const rows = accounts.filter(
				(a) => a.integrationId === data.integrationId,
			);
			const account = rows[0],
				expected = data.destination;
			return (
				rows.length === 1 &&
				!!account &&
				account.type === expected.type &&
				account.network === expected.network &&
				account.accountId === expected.accountId &&
				account.name === expected.name
			);
		},
		async upload(bytes: Buffer, expected: string) {
			const lookup = await request(`/media/${expected}`);
			if (
				lookup.ok &&
				z.object({ exists: z.boolean() }).parse(await lookup.json()).exists
			)
				return;
			const response = await request("/media", bytes);
			if (
				!response.ok ||
				z.object({ sha256: z.string() }).parse(await response.json()).sha256 !==
					expected
			)
				throw Error("Média non confirmé");
		},
		async submit(deliveryId: string, data: Payload) {
			const response = await request("/posts", { deliveryId, payload: data });
			if (
				response.status === 422 &&
				z.object({ rejected: z.literal(true) }).safeParse(await response.json())
					.success
			)
				return null;
			if (!response.ok) throw Error("Réponse incertaine");
			return remote.parse(await response.json());
		},
		async find(deliveryId: string) {
			return z
				.array(remote)
				.parse(await (await request(`/posts/${id.parse(deliveryId)}`)).json());
		},
	};
}
export type Simulator = Awaited<ReturnType<typeof simulator>>;
