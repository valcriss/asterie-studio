import { randomUUID } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { Sql } from "postgres";
import { expect } from "vitest";
import type { Studio } from "../packages/server/src/db.js";
import {
	confirmationHash,
	deliveries,
} from "../packages/server/src/deliveries.js";
import { simulator } from "../packages/server/src/simulator.js";
import { catalog } from "../packages/server/src/tools.js";

export async function checkDeliveries(
	sql: Sql,
	brand: string,
	campaignId: string,
	studio: Studio,
) {
	const actor = randomUUID();
	const local = () =>
		deliveries(sql, brand, actor, studio.media, () =>
			Date.parse("2026-12-01T12:00:00Z"),
		);
	const service = local();
	const campaign = await studio.get(campaignId);
	const [facebook, instagram, third, fourth] = campaign.topics
		.slice(1)
		.flatMap((t) => t.posts);
	if (!facebook || !instagram || !third || !fourth)
		throw Error("Sujets manquants");
	const slot = {
		scheduledAt: "2027-01-13T12:00:00+01:00",
		timezone: "Europe/Paris" as const,
	};
	const item = async (post: typeof facebook) => {
		const { approvalId } = await studio.posts.approve({
			postId: post.postId,
			expectedVersion: post.version,
			contentHash: post.contentHash,
			requestId: randomUUID(),
		});
		return { postId: post.postId, expectedVersion: post.version, approvalId };
	};
	const first = await item(facebook),
		second = await item(instagram);
	const requests = {
		campaignId,
		requestId: randomUUID(),
		items: [
			{ ...first, ...slot },
			{ ...second, ...slot },
		],
	};
	await sql`insert into simulated_accounts select brand_id,postiz_integration_id,network,account_type,account_id,display_name from destinations where brand_id=${brand}`;
	let uploads = 0,
		reject = true,
		lost = false;
	const calls: string[] = [];
	const api = await simulator(sql, brand, {
		onUpload: () => uploads++,
		onCreate: (data) => {
			calls.push(data.destination.network);
			if (lost) return "lost";
			if (reject && data.destination.network === "instagram") return "reject";
			return undefined;
		},
	});
	try {
		const confirm = (plan: Awaited<ReturnType<typeof service.propose>>) =>
			service.confirm(plan.requestId, confirmationHash(plan), api, true);
		const withoutApproval = { ...first, approvalId: randomUUID() };
		await expect(
			service.propose(
				{ ...requests, items: [{ ...withoutApproval, ...slot }] },
				"schedule",
			),
		).rejects.toMatchObject({ code: "APPROVAL_REQUIRED" });
		await expect(
			service.propose(
				{
					...requests,
					items: [
						{ ...first, ...slot },
						{ ...first, ...slot },
					],
				},
				"schedule",
			),
		).rejects.toMatchObject({ code: "INVALID_INPUT" });
		const client = new Client({ name: "simulation", version: "1" });
		const [left, right] = InMemoryTransport.createLinkedPair();
		await catalog({ ...studio, deliveries: service }).connect(right);
		await client.connect(left);
		try {
			const proposal = await client.callTool({
				name: "campaign_schedule",
				arguments: requests,
			});
			expect(JSON.stringify(proposal.content)).toContain(
				"confirmation_required",
			);
			expect(await service.list(campaignId)).toHaveLength(0);
		} finally {
			await client.close();
		}
		const plan = await service.propose(requests, "schedule");
		expect(await service.propose(requests, "schedule")).toEqual(plan);
		await expect(
			service.propose(
				{ ...requests, items: [{ ...first, ...slot }] },
				"schedule",
			),
		).rejects.toMatchObject({ code: "IDEMPOTENCY_CONFLICT" });
		const changed = await service.propose(
			{
				...requests,
				requestId: randomUUID(),
				items: [
					{ ...first, ...slot, scheduledAt: "2027-01-14T12:00:00+01:00" },
				],
			},
			"schedule",
		);
		await expect(
			service.confirm(changed.requestId, confirmationHash(plan), api, true),
		).rejects.toMatchObject({ code: "CONFIRMATION_REQUIRED" });
		await expect(
			service.confirm(plan.requestId, confirmationHash(plan), api, false),
		).rejects.toMatchObject({ code: "DISABLED" });
		const draft = async () =>
			service.propose(
				{ campaignId, requestId: randomUUID(), items: [first] },
				"draft",
			);
		for (const type of ["profile", null, "page"]) {
			await sql`update simulated_accounts set account_type=${type},account_id=${type === "page" ? "other-page" : facebook.destination.accountId} where network='facebook'`;
			expect(await confirm(await draft())).toMatchObject([
				{ status: "failed", errorCode: "DESTINATION_UNVERIFIED" },
			]);
		}
		expect(uploads).toBe(0);
		expect(calls).toHaveLength(0);
		await sql`update simulated_accounts set account_id=${facebook.destination.accountId} where network='facebook'`;
		await Promise.all([confirm(plan), confirm(plan)]);
		const initial = await confirm(plan);
		expect(calls.sort()).toEqual(["facebook", "instagram"]);
		const success = initial.find((r) => r.postId === first.postId);
		expect(success).toMatchObject({ status: "scheduled" });
		expect(initial.find((r) => r.postId === second.postId)).toMatchObject({
			status: "failed",
		});
		reject = false;
		const retry = await confirm(
			await service.propose(
				{ ...requests, requestId: randomUUID() },
				"schedule",
			),
		);
		expect(retry.find((r) => r.postId === first.postId)).toMatchObject({
			status: "scheduled",
			remoteId: success && "remoteId" in success ? success.remoteId : null,
		});
		expect(calls).toEqual(["facebook", "instagram", "instagram"]);
		expect(uploads).toBe(1);
		expect((await studio.get(campaignId)).deliveries).toEqual(
			expect.arrayContaining([
				expect.objectContaining({
					scheduledAt: slot.scheduledAt,
					status: "scheduled",
				}),
			]),
		);
		expect(await confirm(changed)).toMatchObject([
			{ status: "blocked", errorCode: "DELIVERY_ACTIVE" },
		]);
		await expect(
			studio.posts.update({
				postId: first.postId,
				expectedVersion: 1,
				caption: "Correction tardive",
				requestId: randomUUID(),
			}),
		).rejects.toMatchObject({ code: "DELIVERY_ACTIVE" });
		lost = true;
		const single = await service.propose(
			{
				campaignId,
				requestId: randomUUID(),
				items: [{ ...(await item(third)), ...slot }],
			},
			"schedule",
		);
		const [uncertain] = await confirm(single);
		if (!uncertain || !("id" in uncertain)) throw Error("Intention absente");
		expect(uncertain.status).toBe("uncertain");
		await confirm(single);
		expect(calls).toHaveLength(4);
		await sql`update deliveries set status='submitting' where id=${uncertain.id}`;
		const restarted = local();
		expect(await restarted.reconcile(uncertain.id, api)).toMatchObject({
			status: "scheduled",
		});
		await sql`update simulated_calendar set payload=jsonb_set(payload,'{caption}','"Modifié"') where delivery_id=${uncertain.id}`;
		expect(await restarted.reconcile(uncertain.id, api)).toMatchObject({
			status: "diverged",
		});
		await sql`update simulated_calendar set state='cancelled' where delivery_id=${uncertain.id}`;
		expect(await restarted.reconcile(uncertain.id, api)).toMatchObject({
			status: "cancelled",
		});
		await confirm(single);
		expect(calls).toHaveLength(4);
		lost = false;
		const approved = await item(fourth);
		const stale = await service.propose(
			{ campaignId, requestId: randomUUID(), items: [approved] },
			"draft",
		);
		await studio.posts.update({
			postId: fourth.postId,
			expectedVersion: 1,
			requestId: randomUUID(),
			caption: "Après accord",
		});
		expect(await confirm(stale)).toMatchObject([
			{ status: "blocked", errorCode: "APPROVAL_REQUIRED" },
		]);
		expect(calls).toHaveLength(4);
		const updated = (await studio.get(campaignId)).topics[2]?.posts[1];
		if (!updated) throw Error();
		const final = await service.propose(
			{ campaignId, requestId: randomUUID(), items: [await item(updated)] },
			"draft",
		);
		expect(await confirm(final)).toMatchObject([{ status: "draft" }]);
		expect(calls).toHaveLength(5);
		const activeDraft = (await service.list(campaignId)).find(
			(d) => d.status === "draft",
		);
		if (!activeDraft) throw Error("Brouillon absent");
		const [remote] = await api.find(activeDraft.deliveryId);
		expect(remote?.payload).toMatchObject({
			caption: "Après accord",
			mode: "draft",
			instant: null,
			media: final.items[0]?.payload.media,
		});
		expect(
			await confirm(
				await service.propose(
					{
						campaignId,
						requestId: randomUUID(),
						items: [{ ...(await item(updated)), ...slot }],
					},
					"schedule",
				),
			),
		).toMatchObject([{ status: "blocked", errorCode: "DELIVERY_ACTIVE" }]);
		expect(calls).toHaveLength(5);
		expect((await studio.get(campaignId)).deliveries).toEqual(
			expect.arrayContaining([
				expect.objectContaining({ status: "draft", scheduledAt: null }),
				expect.objectContaining({ status: "cancelled" }),
			]),
		);
	} finally {
		await api.close();
	}
}
