import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { Sql } from "postgres";
import sharp from "sharp";
import { expect } from "vitest";
import { service } from "../packages/server/src/db.js";
import { catalog } from "../packages/server/src/tools.js";

export async function checkPortrait(
	sql: Sql,
	brand: string,
	other: string,
	root: string,
) {
	const actor = randomUUID();
	const studio = service(sql, brand, actor, root);
	const { uploadId } = await studio.media.upload(
		await readFile("examples/portrait/source.png"),
		randomUUID(),
	);
	const { assetId: sourceId } = await studio.media.importAsset({
		brandId: brand,
		kind: "source",
		uploadId,
		requestId: randomUUID(),
	});
	const input = {
		sourceId,
		brandVersionId: String((await studio.brand(brand)).brandVersionId),
		requestId: randomUUID(),
		category: "LES ABONNEMENTS",
		title: "Vous les avez oubliés.",
		subtitle: "Eux, ils se souviennent de vous.",
		signature: "Atelier démo",
		monthlyCents: 999,
	};
	const client = new Client({ name: "portrait", version: "1" });
	const [a, b] = InMemoryTransport.createLinkedPair();
	await catalog(studio).connect(b);
	await client.connect(a);
	try {
		const result = await client.callTool({
			name: "visual_compose",
			arguments: input,
		});
		const { assetId, spec } = JSON.parse(
			(result.content as { text: string }[])[0]?.text ?? "{}",
		);
		expect(spec).toMatchObject({
			demo: true,
			version: "portrait-v1",
			amount: "9,99 € / mois",
			sourceId,
		});
		const preview = await client.callTool({
			name: "visual_preview",
			arguments: { assetId },
		});
		const data = (preview.content as { data: string }[])[1]?.data ?? "";
		expect(await sharp(Buffer.from(data, "base64")).metadata()).toMatchObject({
			width: 1080,
			height: 1350,
			format: "png",
		});
		const fresh = service(sql, brand, actor, root);
		expect(await fresh.compose(input)).toEqual({ assetId, spec });
		expect((await fresh.media.preview(assetId)).metadata.sha256).toBe(
			spec.outputSha256,
		);
		await expect(
			studio.compose({ ...input, title: "Modification" }),
		).rejects.toMatchObject({ status: 409 });
		await expect(
			studio.compose({ ...input, requestId: randomUUID(), sourceId: assetId }),
		).rejects.toMatchObject({ status: 404 });
		const foreign = service(sql, other, randomUUID(), root);
		await expect(
			foreign.compose({
				...input,
				brandVersionId: String((await foreign.brand(other)).brandVersionId),
			}),
		).rejects.toMatchObject({ status: 404 });
		await expect(foreign.media.preview(assetId)).rejects.toMatchObject({
			status: 404,
		});
	} finally {
		await client.close();
	}
}
