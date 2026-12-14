import { randomUUID } from "node:crypto";
import type { Sql } from "postgres";
import { z } from "zod";
import { id } from "../../contracts/src/index.js";
import { Failure, type Studio } from "./db.js";
import { confirmationHash } from "./deliveries.js";
import { networks, type Postiz } from "./postiz.js";

export const account = z.strictObject({
	network: z.enum(["facebook", "instagram"]),
	integrationId: z.string().trim().min(1),
	accountId: z.string().regex(/^[0-9]+$/),
});

/** Remplace une destination fictive par le compte confirmé par le titulaire. */
export async function bindAccount(
	sql: Sql,
	brand: string,
	actor: string,
	api: Postiz,
	input: z.infer<typeof account>,
) {
	const { network, integrationId, accountId } = account.parse(input);
	const channel = (await api.channels()).find((c) => c.id === integrationId);
	if (channel?.identifier !== network || channel.disabled)
		throw new Failure(
			409,
			"DESTINATION_UNVERIFIED",
			`Cette intégration n’est pas un compte ${network} actif dans Postiz`,
		);
	await sql.begin(async (tx) => {
		const [row] =
			await tx`update destinations set postiz_integration_id=${integrationId},account_type=${networks[network].type},account_id=${accountId},display_name=${channel.name},enabled=true where brand_id=${brand} and network=${network} returning id`;
		if (!row) throw new Failure(404, "NOT_FOUND", "Destination introuvable");
		await tx`insert into audit_events(actor_id,action,entity_id,correlation_id,details) values(${actor},'destination_bound',${row.id},${randomUUID()},${tx.json({ network, integrationId, accountId, name: channel.name })})`;
	});
	return { network, name: channel.name, integrationId, accountId };
}

/** Sépare les publications envoyables en brouillon de celles écartées, avec le motif. */
export async function draftable(
	sql: Sql,
	brand: string,
	studio: Studio,
	api: Postiz,
	campaignId: string,
) {
	const campaign = await studio.get(id.parse(campaignId));
	const ready = [];
	const skipped: { postId: string; network: string; reason: string }[] = [];
	for (const post of campaign.topics.flatMap((topic) => topic.posts)) {
		const skip = (reason: string) =>
			skipped.push({
				postId: post.postId,
				network: post.destination.network,
				reason,
			});
		const active = campaign.deliveries.find(
			(d) =>
				d.postId === post.postId && !["failed", "cancelled"].includes(d.status),
		);
		if (active) {
			skip(`envoi existant à l’état ${active.status}`);
			continue;
		}
		const [destination] =
			await sql`select postiz_integration_id as "integrationId",account_id as "accountId" from destinations where brand_id=${brand} and id=${post.destination.destinationId} and enabled`;
		if (
			!destination ||
			destination.accountId !== post.destination.accountId ||
			!(await api.matches({
				mode: "draft",
				integrationId: destination.integrationId,
				destination: post.destination,
				caption: post.caption,
				media: [],
				instant: null,
			}))
		) {
			skip("destination non reliée à un compte vérifié dans Postiz");
			continue;
		}
		ready.push(post);
	}
	return { ready, skipped };
}

/** À n'appeler qu'après l'accord explicite du titulaire sur les publications affichées. */
export async function createDrafts(
	studio: Studio,
	api: Postiz,
	campaignId: string,
	posts: Awaited<ReturnType<typeof draftable>>["ready"],
) {
	const items = [];
	for (const post of posts) {
		const approvalId =
			post.approvalId ??
			(
				await studio.posts.approve({
					postId: post.postId,
					expectedVersion: post.version,
					contentHash: post.contentHash,
					requestId: randomUUID(),
				})
			).approvalId;
		items.push({
			postId: post.postId,
			expectedVersion: post.version,
			approvalId,
		});
	}
	const plan = await studio.deliveries.propose(
		{ campaignId, requestId: randomUUID(), items },
		"draft",
		false,
	);
	return studio.deliveries.confirm(
		plan.requestId,
		confirmationHash(plan),
		api,
		true,
	);
}
