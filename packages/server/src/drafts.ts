import { randomUUID } from "node:crypto";
import type { Sql } from "postgres";
import { z } from "zod";
import { id } from "../../contracts/src/index.js";
import { Failure, type Studio } from "./db.js";
import { confirmationHash, parisTime } from "./deliveries.js";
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

type Post = Awaited<
	ReturnType<Studio["get"]>
>["topics"][number]["posts"][number];
export type Ready = Post & { scheduledAt: string | null; replaces: boolean };

const local = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(\+0[12]:00)?$/;

/** Heure de Paris saisie par le titulaire, avec décalage obligatoire si elle est double. */
export function slot(value: string, now = Date.now()) {
	const [, time, offset] = local.exec(value) ?? [];
	const found = (offset ? [offset] : ["+01:00", "+02:00"])
		.map((zone) => `${time}:00${zone}`)
		.filter(
			(text) =>
				Number.isFinite(Date.parse(text)) && parisTime(new Date(text)) === text,
		);
	const [result, double] = found;
	if (!result || double || Date.parse(result) < now + 5 * 60_000)
		throw new Failure(
			409,
			"INVALID_TIME",
			`Créneau ${value} refusé : saisissez une heure de Paris future, au format 2027-01-13T18:00, suivie de +01:00 ou +02:00 si elle existe deux fois`,
		);
	return result;
}

/**
 * Sépare les publications envoyables de celles écartées, avec le motif.
 * Sans créneaux : nouveaux brouillons. Avec `at` : programmation des publications
 * pour lesquelles il rend une date, y compris des brouillons encore intacts.
 */
export async function sendable(
	sql: Sql,
	brand: string,
	studio: Studio,
	api: Postiz,
	campaignId: string,
	at: ((post: Post, topic: number) => string | null) | null = null,
) {
	const campaign = await studio.get(id.parse(campaignId));
	const ready: Ready[] = [];
	const skipped: { postId: string; network: string; reason: string }[] = [];
	for (const [index, topic] of campaign.topics.entries())
		for (const post of topic.posts) {
			const scheduledAt = at ? at(post, index) : null;
			if (at && !scheduledAt) continue;
			const skip = (reason: string) =>
				skipped.push({
					postId: post.postId,
					network: post.destination.network,
					reason,
				});
			const active = campaign.deliveries.find(
				(d) =>
					d.postId === post.postId &&
					!["failed", "cancelled"].includes(d.status),
			);
			const convertible =
				at && active?.status === "draft" && !active.simulation;
			if (active && !convertible) {
				skip(`envoi existant à l’état ${active.status}`);
				continue;
			}
			const [destination] =
				await sql`select postiz_integration_id as "integrationId",account_id as "accountId" from destinations where brand_id=${brand} and id=${post.destination.destinationId} and enabled`;
			const data = {
				mode: "draft" as const,
				integrationId: String(destination?.integrationId),
				destination: post.destination,
				caption: post.caption,
				media: [],
				instant: null,
			};
			if (
				destination?.accountId !== post.destination.accountId ||
				!(await api.matches(data))
			) {
				skip("destination non reliée à un compte vérifié dans Postiz");
				continue;
			}
			let replaces = false;
			if (active) {
				const [remote] = await api.find(
					active.deliveryId,
					data,
					active.remoteId,
				);
				if (!remote) await studio.deliveries.release(active.deliveryId);
				else if (
					remote.state !== "draft" ||
					remote.payload.caption !== post.caption
				) {
					skip("publication déjà programmée ou modifiée dans Postiz");
					continue;
				} else replaces = true;
			}
			ready.push({ ...post, scheduledAt, replaces });
		}
	return { ready, skipped };
}

/** À n'appeler qu'après l'accord explicite du titulaire sur les publications affichées. */
export async function send(
	studio: Studio,
	api: Postiz,
	campaignId: string,
	posts: Ready[],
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
			...(post.scheduledAt
				? {
						scheduledAt: post.scheduledAt,
						timezone: "Europe/Paris" as const,
					}
				: {}),
		});
	}
	const plan = await studio.deliveries.propose(
		{ campaignId, requestId: randomUUID(), items },
		posts.some((post) => post.scheduledAt) ? "schedule" : "draft",
		false,
	);
	return studio.deliveries.confirm(
		plan.requestId,
		confirmationHash(plan),
		api,
		true,
	);
}

// Marge qui empêche un agent de provoquer ou de retarder une diffusion imminente.
const notice = 6 * 3_600_000;
export const move = z.strictObject({
	requestId: id,
	campaignId: id,
	items: z
		.array(z.strictObject({ postId: id, scheduledAt: z.string() }))
		.min(1)
		.max(6),
});

/**
 * Change la seule date de publications déjà programmées par le titulaire.
 * Appelable par un agent : ni contenu, ni compte, ni nouvelle publication (D28).
 */
export async function reschedule(
	sql: Sql,
	brand: string,
	studio: Studio,
	api: Postiz,
	input: z.infer<typeof move>,
	now = Date.now(),
) {
	const { requestId, campaignId, items } = move.parse(input);
	const campaign = await studio.get(campaignId);
	const posts = campaign.topics.flatMap((topic) => topic.posts);
	const refuse = (message: string): never => {
		throw new Failure(409, "RESCHEDULE_REFUSED", message);
	};
	const soon = "à moins de 6 heures : modifiez cette publication dans Postiz";
	const lines = [];
	for (const item of items) {
		const post = posts.find((p) => p.postId === item.postId);
		const delivery = campaign.deliveries.find(
			(d) =>
				d.postId === item.postId && d.status === "scheduled" && !d.simulation,
		);
		if (!post?.approvalId || !delivery?.scheduledAt || !delivery.remoteId)
			return refuse(
				"Seule une publication déjà programmée peut changer de date",
			);
		const scheduledAt = slot(item.scheduledAt, now);
		const current = Date.parse(delivery.scheduledAt);
		if (current < now + notice) refuse(`Diffusion prévue ${soon}`);
		if (Date.parse(scheduledAt) < now + notice)
			refuse("La nouvelle date doit être à au moins 6 heures");
		const [destination] =
			await sql`select postiz_integration_id as "integrationId" from destinations where brand_id=${brand} and id=${post.destination.destinationId} and enabled`;
		const data = {
			mode: "schedule" as const,
			integrationId: String(destination?.integrationId),
			destination: post.destination,
			caption: post.caption,
			media: [],
			instant: new Date(current).toISOString(),
		};
		const [remote] = await api.find(
			delivery.deliveryId,
			data,
			delivery.remoteId,
		);
		// Une nouvelle demande identique retrouve la date déjà appliquée.
		const applied = current === Date.parse(scheduledAt);
		if (
			!(await api.matches(data)) ||
			remote?.state !== "scheduled" ||
			remote.payload.caption !== post.caption ||
			(!applied && remote.payload.instant !== data.instant)
		)
			refuse("Publication modifiée dans Postiz : agissez depuis Postiz");
		lines.push({
			postId: post.postId,
			expectedVersion: post.version,
			approvalId: post.approvalId,
			scheduledAt,
			timezone: "Europe/Paris" as const,
		});
	}
	const plan = await studio.deliveries.propose(
		{ requestId, campaignId, items: lines },
		"schedule",
		false,
	);
	return studio.deliveries.confirm(
		plan.requestId,
		confirmationHash(plan),
		api,
		true,
		true,
	);
}

// Délai qui laisse au titulaire le temps d'annuler une programmation demandée par un agent.
const lead = 3_600_000;
export const publication = z.strictObject({
	campaignId: id,
	items: z
		.array(
			z.strictObject({
				postId: id,
				contentHash: z.string(),
				scheduledAt: z.string(),
			}),
		)
		.min(1)
		.max(6),
});
export const cancellation = z.strictObject({
	campaignId: id,
	postIds: z.array(id).min(1).max(6),
});

/**
 * Programme, à la demande de l'utilisateur dans sa conversation, exactement les
 * contenus désignés par leur empreinte (D29). Tout ou rien avant le premier envoi.
 */
export async function publish(
	sql: Sql,
	brand: string,
	actor: string,
	studio: Studio,
	api: Postiz,
	input: z.infer<typeof publication>,
	now = Date.now(),
) {
	const { campaignId, items } = publication.parse(input);
	const campaign = await studio.get(campaignId);
	const posts = campaign.topics.flatMap((topic) => topic.posts);
	const refuse = (message: string): never => {
		throw new Failure(409, "PUBLISH_REFUSED", message);
	};
	if (new Set(items.map((i) => i.postId)).size !== items.length)
		refuse("Publication en double");
	const times = new Map<string, string>();
	const done: { postId: string; id: string; status: string }[] = [];
	for (const item of items) {
		const post = posts.find((p) => p.postId === item.postId);
		if (post?.contentHash !== item.contentHash)
			return refuse(
				"Contenu inconnu ou modifié : relisez la campagne et montrez-le de nouveau à l’utilisateur",
			);
		const scheduledAt = slot(item.scheduledAt, now);
		const delivery = campaign.deliveries.find(
			(d) =>
				d.postId === item.postId && d.status === "scheduled" && !d.simulation,
		);
		if (delivery) {
			if (
				delivery.versionId !== post.versionId ||
				Date.parse(delivery.scheduledAt ?? "") !== Date.parse(scheduledAt)
			)
				refuse(
					"Déjà programmée : utilisez campaign_reschedule ou campaign_unschedule",
				);
			done.push({
				postId: item.postId,
				id: delivery.deliveryId,
				status: "scheduled",
			});
			continue;
		}
		if (Date.parse(scheduledAt) < now + lead)
			refuse("La diffusion doit être prévue dans au moins une heure");
		times.set(item.postId, scheduledAt);
	}
	if (!times.size) return done;
	const { ready, skipped } = await sendable(
		sql,
		brand,
		studio,
		api,
		campaignId,
		(post) => times.get(post.postId) ?? null,
	);
	const [first] = skipped;
	if (first) refuse(`Publication ${first.network} : ${first.reason}`);
	const results = await send(studio, api, campaignId, ready);
	for (const result of results)
		if ("id" in result)
			await sql`insert into audit_events(actor_id,action,entity_id,correlation_id,details) values(${actor},'agent_publication',${result.id},${randomUUID()},${sql.json({ status: result.status })})`;
	return [...done, ...results];
}

/** Remet en brouillon des publications programmées pas encore parties. */
export async function unschedule(
	studio: Studio,
	api: Postiz,
	input: z.infer<typeof cancellation>,
) {
	const { campaignId, postIds } = cancellation.parse(input);
	const campaign = await studio.get(campaignId);
	const targets = postIds.map((postId) => {
		const delivery = campaign.deliveries.find(
			(d) => d.postId === postId && d.status === "scheduled" && !d.simulation,
		);
		if (!delivery)
			throw new Failure(
				409,
				"PUBLISH_REFUSED",
				"Seule une publication programmée peut être annulée",
			);
		return { postId, deliveryId: delivery.deliveryId };
	});
	const results = [];
	for (const { postId, deliveryId } of targets) {
		try {
			results.push({
				postId,
				...(await studio.deliveries.unschedule(deliveryId, api)),
			});
		} catch (error) {
			if (!(error instanceof Failure)) throw error;
			results.push({ postId, status: "blocked", errorCode: error.code });
		}
	}
	return results;
}
