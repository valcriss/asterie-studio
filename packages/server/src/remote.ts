import { randomUUID } from "node:crypto";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import Fastify from "fastify";
import { createRemoteJWKSet, type JWTVerifyGetKey, jwtVerify } from "jose";
import { z } from "zod";
import { id } from "../../contracts/src/index.js";
import type { Studio } from "./db.js";
import { catalog, shapeTools } from "./tools.js";

const https = z.url({ protocol: /^https$/ }).refine((value) => {
	const url = new URL(value);
	return !url.username && !url.password && !url.search && !url.hash;
});
export const remoteConfig = z.object({
	MCP_ORIGIN: https.refine((v) => new URL(v).origin === v),
	MCP_ISSUER: https.refine((v) => v.endsWith("/")),
	MCP_CLIENT_ID: z.string().trim().min(1),
	MCP_SUBJECT: z.string().trim().min(1),
	BRAND_ID: id,
});
type Settings = z.infer<typeof remoteConfig>;
const scope = "studio:prepare";
const metadataPath = "/.well-known/oauth-protected-resource/mcp";

export function remote(
	studio: Studio,
	config: Settings,
	verifyKey?: JWTVerifyGetKey,
	calendar?: Parameters<typeof catalog>[2],
) {
	const { MCP_ORIGIN: origin, MCP_ISSUER: issuer } = config;
	const resource = `${origin}/mcp`;
	const keys =
		verifyKey ??
		createRemoteJWKSet(new URL("jwks/", issuer), { timeoutDuration: 4000 });
	const server = Fastify({
		bodyLimit: 65536,
		requestTimeout: 15000,
		genReqId: () => randomUUID(),
	});
	server.get("/health/live", async () => ({ status: "ok" }));
	server.get("/health/ready", async (_req, reply) => {
		try {
			await studio.media.ready();
			await studio.brand(config.BRAND_ID);
			return { status: "ok" };
		} catch {
			return reply.code(503).send({ status: "unavailable" });
		}
	});
	server.setErrorHandler((err, req, reply) => {
		const status = (err as { statusCode?: number }).statusCode;
		const code =
			status === 413 ? 413 : status === 415 ? 415 : status === 400 ? 400 : 503;
		reply.code(code).send({
			message: code === 503 ? "Service indisponible" : "Requête invalide",
			requestId: req.id,
		});
	});
	server.addHook("onRequest", async (req, reply) => {
		if (req.url.startsWith("/health/")) return;
		reply.raw.once("finish", () => {
			const body = req.body as { method?: unknown } | undefined;
			const header = (name: string) => {
				const value = req.headers[name];
				return typeof value === "string" ? value.slice(0, 120) : undefined;
			};
			console.log(
				JSON.stringify({
					trace: "mcp",
					method: req.method,
					url: req.url.slice(0, 120),
					rpc: typeof body?.method === "string" ? body.method : undefined,
					status: reply.raw.statusCode,
					ua: header("user-agent"),
					origin: header("origin"),
					accept: header("accept"),
					contentType: header("content-type"),
					protocol: header("mcp-protocol-version"),
					session: header("mcp-session-id") ? "oui" : undefined,
					auth: req.headers.authorization ? "oui" : "non",
					responseType: String(reply.raw.getHeader("content-type") ?? ""),
				}),
			);
		});
	});
	server.addHook("onRequest", async (req, reply) => {
		reply.header("Cache-Control", "no-store").header("X-Request-Id", req.id);
		if (req.url === "/health/live" || req.url === "/health/ready") return;
		const wellKnown =
			req.url === metadataPath ||
			req.url === "/.well-known/oauth-protected-resource";
		if (wellKnown) reply.header("Access-Control-Allow-Origin", "*");
		if (
			req.headers.host !== new URL(origin).host ||
			(!wellKnown &&
				req.headers.origin !== undefined &&
				req.headers.origin !== origin)
		)
			return reply.code(403).send({ message: "Origine refusée" });
		if (wellKnown) return;
		if (req.url !== "/mcp")
			return reply.code(404).send({ message: "Route introuvable" });
		const challenge = `Bearer resource_metadata="${origin}${metadataPath}", scope="${scope}"`;
		const token = /^Bearer ([^ ]+)$/i.exec(
			req.headers.authorization ?? "",
		)?.[1];
		if (!token)
			return reply
				.header("WWW-Authenticate", challenge)
				.code(401)
				.send({ message: "Authentification requise" });
		try {
			const { payload } = await jwtVerify(token, keys, {
				issuer,
				audience: resource,
				algorithms: ["RS256"],
				requiredClaims: ["sub", "exp", "iat"],
				clockTolerance: 0,
			});
			const client = payload.azp ?? payload.client_id;
			if (
				payload.sub !== config.MCP_SUBJECT ||
				client !== config.MCP_CLIENT_ID ||
				typeof payload.scope !== "string" ||
				!payload.scope.split(" ").includes(scope)
			) {
				return reply
					.header(
						"WWW-Authenticate",
						`${challenge}, error="insufficient_scope"`,
					)
					.code(403)
					.send({ message: "Accès à cette marque refusé" });
			}
		} catch {
			return reply
				.header("WWW-Authenticate", `${challenge}, error="invalid_token"`)
				.code(401)
				.send({ message: "Jeton invalide ou expiré" });
		}
	});
	for (const path of [metadataPath, "/.well-known/oauth-protected-resource"]) {
		server.get(path, async () => ({
			resource,
			authorization_servers: [issuer],
			scopes_supported: [scope],
			bearer_methods_supported: ["header"],
		}));
	}
	server.route({
		method: ["GET", "DELETE"],
		url: "/mcp",
		handler: async (_req, reply) =>
			reply.header("Allow", "POST").code(405).send(),
	});
	server.post("/mcp", async (req, reply) => {
		const mcp = catalog(studio, { brandId: config.BRAND_ID }, calendar);
		shapeTools(mcp, process.env);
		const transport = new StreamableHTTPServerTransport({
			sessionIdGenerator: undefined,
			enableJsonResponse: true,
		});
		await mcp.connect(transport);
		reply.hijack();
		reply.raw.setHeader("Cache-Control", "no-store");
		reply.raw.setHeader("X-Request-Id", req.id);
		reply.raw.once("close", () => {
			void mcp.close();
		});
		try {
			await transport.handleRequest(req.raw, reply.raw, req.body);
		} catch {
			if (!reply.raw.headersSent) reply.raw.writeHead(500);
			reply.raw.end();
		}
	});
	return server;
}
