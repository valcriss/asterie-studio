import { randomUUID } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { Sql } from "postgres";
import { expect } from "vitest";
import { service } from "../packages/server/src/db.js";

export async function checkPosts(
	sql: Sql,
	brand: string,
	other: string,
	root: string,
	campaignId: string,
	images: string[],
) {
	const actor = randomUUID();
	const studio = service(sql, brand, actor, root);
	const { posts } = studio;
	const brandVersionId = String((await studio.brand(brand)).brandVersionId);
	const items = [];
	for (const imageJobId of images) {
		const { result } = await studio.jobs.status(imageJobId);
		const { assetId } = await studio.compose({
			sourceId: result.assetId,
			brandVersionId,
			requestId: randomUUID(),
			category: "Série",
			title: `Sujet ${items.length + 1}`,
			subtitle: "Votre budget",
			signature: "Atelier démo",
		});
		items.push({ imageJobId, renderId: assetId });
	}
	const input = { requestId: randomUUID(), campaignId, items };
	const batch = await posts.prepare(input);
	expect(batch.posts).toHaveLength(6);
	expect(await posts.prepare(input)).toEqual(batch);
	const before = await studio.get(campaignId);
	const pair = before.topics[0]?.posts;
	const fb = pair?.[0],
		ig = pair?.[1];
	if (!fb || !ig) throw Error("Déclinaisons absentes");
	expect(fb.destination).toMatchObject({
		name: "Atelier fictif",
		type: "page",
		accountId: "demo-facebook",
	});
	expect(ig.destination.type).toBe("instagram_account");
	const args = (post: typeof fb) => ({
		postId: post.postId,
		expectedVersion: post.version,
		contentHash: post.contentHash,
		requestId: randomUUID(),
	});
	const facebook = args(fb),
		instagram = args(ig);
	await expect(
		posts.checkApproval(facebook, randomUUID()),
	).rejects.toMatchObject({ code: "APPROVAL_REQUIRED" });
	await expect(
		posts.approve({ ...instagram, contentHash: "0".repeat(64) }),
	).rejects.toMatchObject({ code: "VERSION_CONFLICT" });
	const client = new Client({ name: "reprise", version: "1" });
	const [schema] = await sql`select current_schema() as name`;
	if (!schema || !/^test_[a-f0-9]+$/.test(schema.name))
		throw Error("Schéma de test absent");
	const dbUrl = new URL(String(process.env.TEST_DATABASE_URL));
	dbUrl.searchParams.set("search_path", schema.name);
	const transport = () =>
		new StdioClientTransport({
			command: process.execPath,
			args: ["dist/packages/server/src/mcp.js"],
			env: {
				DATABASE_URL: dbUrl.toString(),
				BRAND_ID: brand,
				PRINCIPAL_ID: randomUUID(),
				MEDIA_DIR: root,
			},
		});
	const initial = new Client({ name: "initial", version: "1" });
	await initial.connect(transport());
	await initial.close();
	await client.connect(transport());
	try {
		const history = await client.callTool({
			name: "campaign_history",
			arguments: { brandId: brand },
		});
		expect(JSON.stringify(history.content)).toContain(campaignId);
		const read = await client.callTool({
			name: "campaign_get",
			arguments: { campaignId },
		});
		expect(
			JSON.parse((read.content as { text: string }[])[0]?.text ?? "{}"),
		).toEqual(before);
		const review = await client.callTool({
			name: "post_approve",
			arguments: facebook,
		});
		const blocks = review.content as { type: string; data?: string }[];
		expect(blocks[1]?.type).toBe("image");
		expect(
			Buffer.from(blocks[1]?.data ?? "", "base64")
				.subarray(1, 4)
				.toString(),
		).toBe("PNG");
		await expect(
			posts.checkApproval(facebook, randomUUID()),
		).rejects.toMatchObject({ code: "APPROVAL_REQUIRED" });
		expect(
			await sql`select a.* from approvals a join post_versions v on v.id=a.version_id join posts p on p.id=v.post_id where p.campaign_id=${campaignId}`,
		).toHaveLength(0);
	} finally {
		await client.close();
	}
	await checkDeliveries(sql, brand, campaignId, studio);
	const accepted = await posts.approve(facebook);
	const old = await posts.approve(instagram);
	expect(await posts.approve(facebook)).toEqual(accepted);
	const approved = await studio.get(campaignId);
	expect(approved.topics[0]?.posts[1]?.approvalId).toBe(old.approvalId);
	const correction = {
		postId: ig.postId,
		expectedVersion: 1,
		requestId: randomUUID(),
		caption: "La nouvelle accroche Instagram !",
	};
	await expect(
		service(sql, other, randomUUID(), root).posts.update(correction),
	).rejects.toMatchObject({ status: 404 });
	const change = await posts.update(correction);
	expect(change.version).toBe(2);
	expect(await posts.update(correction)).toEqual(change);
	await expect(
		posts.prepare({ ...input, requestId: randomUUID() }),
	).rejects.toMatchObject({ code: "VERSION_CONFLICT" });
	await expect(
		posts.update({ ...correction, requestId: randomUUID(), caption: "Retard" }),
	).rejects.toMatchObject({ code: "VERSION_CONFLICT" });
	const after = await studio.get(campaignId);
	expect(after.topics[0]?.posts[0]).toEqual(approved.topics[0]?.posts[0]);
	expect(after.topics[0]?.posts[1]).toMatchObject({
		version: 2,
		caption: correction.caption,
		approvalId: null,
	});
	expect(after.topics.slice(1)).toEqual(approved.topics.slice(1));
	await expect(
		posts.checkApproval(instagram, old.approvalId),
	).rejects.toMatchObject({ code: "VERSION_CONFLICT" });
	await posts.checkApproval(facebook, accepted.approvalId);
	expect(
		await sql`select * from approvals where id=${old.approvalId} and revoked_at is not null`,
	).toHaveLength(1);
	const mediaChange = {
		postId: ig.postId,
		expectedVersion: 2,
		requestId: randomUUID(),
		assetIds: [fb.assetIds[0] ?? "", items[1]?.renderId ?? ""],
	};
	const revised = await posts.update(mediaChange);
	const reversed = await posts.update({
		...mediaChange,
		expectedVersion: 3,
		requestId: randomUUID(),
		assetIds: [...mediaChange.assetIds].reverse(),
	});
	expect(revised.contentHash).not.toBe(reversed.contentHash);
	const concurrent = await Promise.allSettled(
		["Premier", "Second"].map((caption) =>
			posts.update({
				...correction,
				expectedVersion: 4,
				requestId: randomUUID(),
				caption,
			}),
		),
	);
	expect(concurrent.filter((x) => x.status === "fulfilled")).toHaveLength(1);
	expect(concurrent.find((x) => x.status === "rejected")).toMatchObject({
		reason: { code: "VERSION_CONFLICT" },
	});
	await sql`update destinations set account_id='autre' where id=${fb.destination.destinationId}`;
	await expect(
		posts.checkApproval(facebook, accepted.approvalId),
	).rejects.toMatchObject({ code: "VERSION_CONFLICT" });
	expect(
		(await studio.get(campaignId)).topics[0]?.posts[0]?.approvalId,
	).toBeNull();
	await expect(
		posts.update({ ...correction, postId: fb.postId, requestId: randomUUID() }),
	).rejects.toMatchObject({ code: "VERSION_CONFLICT" });
	await sql`update destinations set account_type=null where id=${fb.destination.destinationId}`;
	await expect(posts.review(facebook)).rejects.toMatchObject({
		code: "DESTINATION_UNVERIFIED",
	});
	await expect(
		sql`update destinations set account_type='profile' where id=${fb.destination.destinationId}`,
	).rejects.toMatchObject({ code: "23514" });
}

import { checkDeliveries } from "./deliveries.js";
