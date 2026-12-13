import { randomUUID } from "node:crypto";
import { mkdtemp, rename, rm, symlink, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import postgres from "postgres";
import sharp from "sharp";
import { expect, test } from "vitest";
import { app } from "../packages/server/src/app.js";
import { migrate, service } from "../packages/server/src/db.js";
import { catalog } from "../packages/server/src/tools.js";

test("T02 à T05 et T14 — migrations, isolation, reprise MCP, baux et incidents", async () => {
	const url = process.env.TEST_DATABASE_URL;
	if (!url || new URL(url).pathname !== "/studio_test")
		throw Error("TEST_DATABASE_URL doit viser studio_test");
	const schema = `test_${randomUUID().replaceAll("-", "")}`;
	const open = () =>
		postgres(url, { onnotice: () => {}, connection: { search_path: schema } });
	let sql = open();
	await sql`create schema ${sql(schema)}`;
	try {
		await migrate(sql, 1);
		const brandId = randomUUID(),
			other = randomUUID(),
			principal = randomUUID();
		for (const b of [brandId, other]) {
			await sql`insert into brands(id,slug,name) values(${b},${b},'Fiction')`;
			await sql`insert into brand_versions(brand_id,number,charter) values(${b},1,'Charte fictive')`;
			for (const network of ["facebook", "instagram"])
				await sql`insert into destinations(brand_id,network,postiz_integration_id,enabled) values(${b},${network},${randomUUID()},true)`;
		}
		await Promise.all([migrate(sql), migrate(sql)]);
		await sql`update destinations set account_type=case network when 'facebook' then 'page' else 'instagram_account' end,account_id='demo-'||network,display_name='Atelier fictif'`;
		const studio = service(sql, brandId, principal);

		const token = randomUUID();
		const server = app({ studio, token });
		const ids = (await studio.brand(brandId)).destinations.map((row) =>
			String(row.id),
		);
		const payload = {
			brandId,
			brief: "Canapé",
			startDate: "2027-01-01",
			endDate: "2027-01-02",
			destinationIds: ids,
		};
		const headers = {
			authorization: `Bearer ${token}`,
			"idempotency-key": randomUUID(),
		};
		const post = {
			method: "POST" as const,
			url: "/v1/campaigns",
			headers,
			payload,
		};
		expect((await server.inject({ ...post, headers: {} })).statusCode).toBe(
			401,
		);
		const [a, b] = await Promise.all([
			server.inject(post),
			server.inject(post),
		]);
		expect(a.statusCode, a.body).toBe(201);
		expect(b.json()).toEqual(a.json());
		expect(
			(
				await server.inject({
					...post,
					payload: { ...payload, brief: "Autre" },
				})
			).statusCode,
		).toBe(409);
		const { campaignId } = a.json();
		expect(
			(
				await server.inject({ headers, url: `/v1/campaigns/${campaignId}` })
			).json(),
		).toMatchObject(payloadWithSortedIds());
		function payloadWithSortedIds() {
			return { ...payload, destinationIds: [...ids].sort() };
		}
		expect(
			(
				await server.inject({
					...post,
					url: `/v1/campaigns/${campaignId}/schedule`,
				})
			).statusCode,
		).toBe(404);
		await server.close();
		await sql.end();
		sql = open();
		await migrate(sql);
		expect(await sql`select * from schema_migrations`).toHaveLength(7);
		expect(await sql`select * from audit_events`).toHaveLength(1);
		await expect(
			service(sql, other, randomUUID()).get(campaignId),
		).rejects.toMatchObject({ status: 404 });
		const mcp = catalog(service(sql, brandId, randomUUID()));
		const client = new Client({ name: "test", version: "1" });
		const [left, right] = InMemoryTransport.createLinkedPair();
		await mcp.connect(right);
		await client.connect(left);
		expect((await client.listTools()).tools).toHaveLength(17);
		const read = await client.callTool({
			name: "campaign_get",
			arguments: { campaignId },
		});
		expect(JSON.stringify(read.content)).toContain("Canapé");
		const created = await client.callTool({
			name: "campaign_create",
			arguments: { ...payload, requestId: randomUUID() },
		});
		expect(JSON.stringify(created.content)).toContain("draft");
		await client.close();
		const root = await mkdtemp(join(tmpdir(), "studio-"));
		try {
			await checkMedia(sql, brandId, other, root);
			await checkJobs(sql, brandId, other, campaignId, root);
			await checkPortrait(sql, brandId, other, root);
			await checkRemote(service(sql, brandId, principal, root), brandId, other);
		} finally {
			await rm(root, { recursive: true, force: true });
		}
	} finally {
		await sql`drop schema ${sql(schema)} cascade`;
		await sql.end();
	}
}, 45000);

async function checkMedia(
	sql: postgres.Sql,
	brandId: string,
	other: string,
	root: string,
) {
	const studio = service(sql, brandId, randomUUID(), root);
	const token = randomUUID();
	const server = app({ studio, token, allowMedia: true });
	const headers = {
		authorization: `Bearer ${token}`,
		"idempotency-key": randomUUID(),
		"content-type": "multipart/form-data; boundary=studio",
	};
	const upload = (data: Buffer) =>
		server.inject({
			method: "POST",
			url: "/v1/uploads",
			headers,
			payload: Buffer.concat([
				Buffer.from(
					' --studio\r\nContent-Disposition: form-data; name="file"; filename="../test.png"\r\nContent-Type: image/png\r\n\r\n'.trimStart(),
				),
				data,
				Buffer.from("\r\n--studio--\r\n"),
			]),
		});
	expect((await server.inject("/health/ready")).statusCode).toBe(200);
	expect((await upload(Buffer.from("instruction interdite"))).statusCode).toBe(
		415,
	);
	expect((await upload(Buffer.alloc(5242881))).statusCode).toBe(413);
	const png = await sharp({
		create: { width: 24, height: 18, channels: 3, background: "green" },
	})
		.withMetadata()
		.png()
		.toBuffer();
	const response = await upload(png);
	expect(response.statusCode, response.body).toBe(201);
	const { uploadId } = response.json();
	expect((await upload(png)).json()).toEqual({ uploadId });
	const input = {
		brandId,
		uploadId,
		requestId: randomUUID(),
		kind: "reference" as const,
	};
	const foreign = service(sql, other, randomUUID(), root);
	await expect(
		foreign.media.importAsset({ ...input, brandId: other }),
	).rejects.toMatchObject({ status: 404 });
	const client = new Client({ name: "media", version: "1" });
	const [a, b] = InMemoryTransport.createLinkedPair();
	await catalog(service(sql, brandId, randomUUID(), root)).connect(b);
	await client.connect(a);
	const imported = await client.callTool({
		name: "asset_import",
		arguments: input,
	});
	const { assetId } = JSON.parse(
		(imported.content as { text: string }[])[0]?.text ?? "{}",
	);
	expect(assetId).toBeTruthy();
	await expect(foreign.media.preview(assetId)).rejects.toMatchObject({
		status: 404,
	});
	expect((await studio.media.references(brandId)).items).toHaveLength(0);
	const { metadata } = await studio.media.preview(assetId);
	await expect(
		foreign.media.review(assetId, "approved", metadata.sha256),
	).rejects.toMatchObject({ status: 404 });
	await studio.media.review(assetId, "approved", metadata.sha256);
	expect((await studio.media.references(brandId)).items).toHaveLength(1);
	expect((await foreign.media.references(other)).items).toHaveLength(0);
	const url = `/v1/assets/${assetId}`;
	const limited = app({ studio, token });
	expect((await limited.inject({ url, headers })).statusCode).toBe(403);
	await limited.close();
	const image = await server.inject({ url, headers });
	expect(image.statusCode, image.body).toBe(200);
	expect((await sharp(image.rawPayload).metadata()).exif).toBeUndefined();
	const result = await client.callTool({
		name: "visual_preview",
		arguments: { assetId },
	});
	expect(result.content).toContainEqual({
		type: "image",
		mimeType: "image/png",
		data: image.rawPayload.toString("base64"),
	});
	const file = join(root, uploadId);
	await rename(file, `${file}.original`);
	await symlink(root, file, "junction");
	expect((await server.inject({ url, headers })).statusCode).toBe(404);
	await unlink(file);
	await rename(`${file}.original`, file);
	await client.close();
	await server.close();
}

import { checkJobs } from "./jobs.js";
import { checkPortrait } from "./portrait.js";
import { checkRemote } from "./remote.js";
