import { createServer } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose";
import { expect } from "vitest";
import type { Studio } from "../packages/server/src/db.js";
import { remote, remoteConfig } from "../packages/server/src/remote.js";

export async function checkRemote(
	studio: Studio,
	brand: string,
	other: string,
) {
	const socket = createServer();
	await new Promise<void>((resolve) => socket.listen(0, "127.0.0.1", resolve));
	const address = socket.address();
	if (!address || typeof address === "string") throw Error();
	await new Promise<void>((resolve) => socket.close(() => resolve()));
	const host = `127.0.0.1:${address.port}`;
	const origin = `https://${host}`;
	const issuer = "https://auth.example.test/application/o/studio/";
	const config = remoteConfig.parse({
		BRAND_ID: brand,
		MCP_ORIGIN: origin,
		MCP_ISSUER: issuer,
		MCP_SUBJECT: "alice",
		MCP_CLIENT_ID: "studio-client",
	});
	const { publicKey, privateKey } = await generateKeyPair("RS256");
	const server = remote(
		studio,
		config,
		createLocalJWKSet({ keys: [await exportJWK(publicKey)] }),
	);
	const claims = {
		iss: issuer,
		aud: `${origin}/mcp`,
		sub: "alice",
		azp: "studio-client",
		scope: "studio:prepare",
		exp: Math.floor(Date.now() / 1000) + 120,
	};
	const sign = (overrides: Record<string, unknown> = {}) =>
		new SignJWT({ ...claims, ...overrides })
			.setIssuedAt()
			.setProtectedHeader({ alg: "RS256" })
			.sign(privateKey);
	const token = await sign();
	const post = (value: string, extra = {}) =>
		server.inject({
			method: "POST",
			url: "/mcp",
			headers: { host, authorization: `Bearer ${value}`, ...extra },
			payload: {},
		});
	const client = new Client({ name: "remote-test", version: "1" });
	try {
		await server.listen({ host: "127.0.0.1", port: address.port });
		const url = `http://${host}`;
		const anonymous = await fetch(`${url}/mcp`);
		expect(anonymous.status).toBe(401);
		expect(anonymous.headers.get("www-authenticate")).toContain(
			`${origin}/.well-known/oauth-protected-resource/mcp`,
		);
		expect(
			await (
				await fetch(`${url}/.well-known/oauth-protected-resource/mcp`)
			).json(),
		).toMatchObject({ resource: claims.aud, authorization_servers: [issuer] });
		for (const invalid of [
			{ iss: "https://other.invalid" },
			{ aud: "another" },
			{ exp: 1 },
			{ exp: undefined },
		]) {
			expect((await post(await sign(invalid))).statusCode).toBe(401);
		}
		expect((await post("invalid")).statusCode).toBe(401);
		for (const denied of [
			{ scope: "openid" },
			{ sub: "bob" },
			{ azp: "another" },
		])
			expect((await post(await sign(denied))).statusCode).toBe(403);
		expect(
			(await post(token, { origin: "https://other.invalid" })).statusCode,
		).toBe(403);
		expect((await post(token, { host: "other.invalid" })).statusCode).toBe(403);
		expect((await fetch(`${url}/v1/campaigns`)).status).toBe(404);
		const transport = new StreamableHTTPClientTransport(new URL(`${url}/mcp`), {
			requestInit: { headers: { Authorization: `Bearer ${token}` } },
		});
		await client.connect(transport);
		const names = (await client.listTools()).tools.map((t) => t.name);
		expect(names).toContain("studio_context");
		expect(names).not.toContain("campaign_schedule");
		expect(names).not.toContain("campaign_draft");
		// Proposé seulement avec une clé Postiz.
		expect(names).not.toContain("campaign_reschedule");
		expect(names).not.toContain("campaign_publish");
		const context = await client.callTool({
			name: "studio_context",
			arguments: {},
		});
		expect(JSON.stringify(context.content)).toContain(brand);
		const mutation = {
			name: "campaign_create",
			arguments: {
				brandId: brand,
				requestId: crypto.randomUUID(),
				brief: "Simulation MCP HTTP",
				startDate: "2027-01-11",
				endDate: "2027-01-17",
				destinationIds: (await studio.brand(brand)).destinations.map((d) =>
					String(d.id),
				),
			},
		};
		const created = await client.callTool(mutation);
		expect(created.isError).not.toBe(true);
		expect((await client.callTool(mutation)).content).toEqual(created.content);
		const denied = await client.callTool({
			name: "brand_get",
			arguments: { brandId: other },
		});
		expect(denied.isError).toBe(true);
	} finally {
		await client.close();
		await server.close();
	}
}
