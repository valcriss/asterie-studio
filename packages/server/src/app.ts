import { randomUUID, timingSafeEqual } from "node:crypto";
import multipart from "@fastify/multipart";
import Fastify, { type FastifyRequest } from "fastify";
import { ZodError } from "zod";
import { create, id } from "../../contracts/src/index.js";
import { generation, type Kind, lease } from "../../contracts/src/jobs.js";
import { Failure, type Studio } from "./db.js";
import { limit } from "./media.js";

export function failure(error: unknown) {
	if (error instanceof Failure) return error;
	if (error instanceof ZodError)
		return new Failure(400, "INVALID_INPUT", "Paramètres invalides");
	return new Failure(503, "UNAVAILABLE", "Service indisponible");
}
export function app(config?: {
	studio: Studio;
	token: string;
	allowMedia?: boolean;
	worker?: Kind;
}) {
	const server = Fastify({ genReqId: () => randomUUID(), bodyLimit: 32768 });
	server.addHook("onRequest", async (req, reply) => {
		reply.header("X-Request-Id", req.id);
		if (req.url.startsWith("/health/")) return;
		if (!config) throw failure(null);
		const expected = Buffer.from(`Bearer ${config.token}`);
		const actual = Buffer.from(req.headers.authorization ?? "");
		if (actual.length !== expected.length || !timingSafeEqual(expected, actual))
			throw new Failure(401, "AUTH_REQUIRED", "Authentification requise");
	});
	server.setErrorHandler((err, req, reply) => {
		const status = (err as { statusCode?: number }).statusCode;
		const e =
			status === 413
				? new Failure(413, "TOO_LARGE", "Corps trop volumineux")
				: status === 415
					? new Failure(415, "UNSUPPORTED_MEDIA", "Format non accepté")
					: status === 400
						? new Failure(400, "INVALID_INPUT", "Corps invalide")
						: failure(err);
		reply.code(e.status).send({
			code: e.code,
			message: e.message,
			requestId: req.id,
			retryable: e.status === 503,
		});
	});
	server.get("/health/live", async () => ({ status: "ok" }));
	server.get("/health/ready", async () => {
		if (!config) throw failure(null);
		await config.studio.media.ready();
		return { status: "ok" };
	});
	server.setNotFoundHandler(() => {
		throw new Failure(404, "NOT_FOUND", "Route introuvable");
	});
	if (config) {
		server.register(multipart, {
			limits: { parts: 2, files: 1, fields: 0, fileSize: limit + 1 },
		});
		function authorizeMedia() {
			if (!config?.allowMedia)
				throw new Failure(403, "FORBIDDEN", "Accès aux médias interdit");
		}
		async function file(req: FastifyRequest) {
			if (!req.isMultipart())
				throw new Failure(
					415,
					"UNSUPPORTED_MEDIA",
					"Formulaire multipart requis",
				);
			let bytes: Buffer | undefined;
			try {
				for await (const part of req.parts()) {
					if (part.type !== "file" || part.fieldname !== "file" || bytes)
						throw new Failure(400, "INVALID_INPUT", "Un fichier requis");
					bytes = await part.toBuffer();
				}
			} catch (error) {
				if ((error as { statusCode?: number }).statusCode === 413) throw error;
				throw new Failure(
					400,
					"INVALID_INPUT",
					"Formulaire multipart invalide",
				);
			}
			if (!bytes) throw new Failure(400, "INVALID_INPUT", "Fichier absent");
			return bytes;
		}
		const jobs = config.studio.jobs;
		const role = config.worker;
		if (role) {
			server.get<{ Params: { id: string; assetId: string } }>(
				"/v1/worker/jobs/:id/references/:assetId",
				async (req, reply) => {
					const { data } = await jobs.reference(
						role,
						id.parse(req.params.id),
						id.parse(req.params.assetId),
						lease.parse(req.headers["x-lease-token"]),
					);
					return reply
						.type("image/png")
						.header("Cache-Control", "private, no-store")
						.send(data);
				},
			);
			server.get("/v1/worker/available", async () => jobs.available(role));
			server.post("/v1/worker/claim", async (req, reply) => {
				const result = await jobs.claim(
					role,
					id.parse(req.headers["idempotency-key"]),
					config.token,
				);
				return result ?? reply.code(204).send();
			});
			for (const action of ["heartbeat", "failure", "result"] as const) {
				server.post<{ Params: { id: string } }>(
					`/v1/worker/jobs/:id/${action}`,
					async (req, reply) => {
						const jobId = id.parse(req.params.id),
							key = id.parse(req.headers["idempotency-key"]),
							proof = lease.parse(req.headers["x-lease-token"]);
						let body = req.body ?? null;
						if (action === "result" && role === "image") {
							try {
								body = await file(req);
							} catch (error) {
								if (
									!(error instanceof Failure) &&
									(error as { statusCode?: number }).statusCode !== 413
								)
									throw error;
								body = null;
							}
						}
						const result = await jobs.act(
							role,
							jobId,
							action,
							key,
							proof,
							body,
						);
						return action === "heartbeat"
							? reply.code(204).send()
							: reply.code(202).send(result);
					},
				);
			}
			return server;
		}
		server.post<{ Params: { id: string } }>(
			"/v1/campaigns/:id/generate",
			async (req, reply) =>
				reply.code(202).send(
					await jobs.generate({
						campaignId: id.parse(req.params.id),
						requestId: id.parse(req.headers["idempotency-key"]),
						...generation.parse(req.body),
					}),
				),
		);
		server.get<{ Params: { id: string } }>("/v1/jobs/:id", async (req) =>
			jobs.status(id.parse(req.params.id)),
		);
		server.post("/v1/uploads", async (req, reply) => {
			authorizeMedia();
			const key = id.parse(req.headers["idempotency-key"]);
			return reply
				.code(201)
				.send(await config.studio.media.upload(await file(req), key));
		});
		server.get<{ Params: { id: string } }>(
			"/v1/assets/:id",
			async (req, reply) => {
				authorizeMedia();
				const { data, metadata } = await config.studio.media.preview(
					id.parse(req.params.id),
				);
				return reply
					.type("image/png")
					.header("Cache-Control", "private, no-store")
					.header("X-Content-SHA256", metadata.exportSha256)
					.send(data);
			},
		);
		server.post("/v1/campaigns", async (req, reply) => {
			const result = await config.studio.create(
				create.parse(req.body),
				id.parse(req.headers["idempotency-key"]),
			);
			return reply.code(201).send(result);
		});
		server.get<{ Params: { id: string } }>("/v1/campaigns/:id", async (req) =>
			config.studio.get(id.parse(req.params.id)),
		);
	}
	return server;
}
