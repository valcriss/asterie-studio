import { createHash, randomUUID } from "node:crypto";
import type { Sql, TransactionSql } from "postgres";
import {
	type Approval,
	account,
	type Prepare,
	topic,
	type Update,
} from "../../contracts/src/posts.js";
import { Failure } from "./db.js";
import type { media } from "./media.js";

const digest = (v: unknown) =>
	createHash("sha256").update(JSON.stringify(v)).digest("hex");
function missing(): never {
	throw new Failure(404, "NOT_FOUND", "Publication ou ressource introuvable");
}
function conflict(): never {
	throw new Failure(
		409,
		"VERSION_CONFLICT",
		"Relisez la version et la destination actuelles",
	);
}
function denied(): never {
	throw new Failure(
		409,
		"APPROVAL_REQUIRED",
		"Accord sur la version complète requis",
	);
}

export function editorial(
	sql: Sql,
	brand: string,
	actor: string,
	storage: ReturnType<typeof media>,
) {
	async function mutate<T extends object>(
		op: string,
		input: { requestId: string },
		run: (tx: TransactionSql) => Promise<T>,
	): Promise<T> {
		const hash = digest(input),
			key = input.requestId;
		return sql.begin(async (tx) => {
			await tx`select pg_advisory_xact_lock(hashtextextended(${brand + actor + op + key},6))`;
			const [prior] =
				await tx`select * from editorial_requests where brand_id=${brand} and actor_id=${actor} and operation=${op} and request_id=${key}`;
			if (prior) {
				if (prior.digest !== hash)
					throw new Failure(409, "IDEMPOTENCY_CONFLICT", "Clé déjà utilisée");
				return prior.response as T;
			}
			const result = await run(tx);
			await tx`insert into editorial_requests values(${brand},${actor},${op},${key},${hash},${tx.json(JSON.parse(JSON.stringify(result)))})`;
			await tx`insert into audit_events(actor_id,action,entity_id,correlation_id,details) values(${actor},${op},${"postId" in input ? String(input.postId) : brand},${key},${tx.json({ hash })})`;
			return result;
		}) as Promise<T>;
	}
	async function content(
		tx: TransactionSql,
		destinationId: string,
		version: string,
		caption: string,
		ids: string[],
	) {
		const [row] =
			await tx`select id as "destinationId",network,account_type as type,account_id as "accountId",display_name as name from destinations where brand_id=${brand} and id=${destinationId} and enabled for share`;
		const parsed = account.safeParse(row);
		if (!parsed.success)
			throw new Failure(
				409,
				"DESTINATION_UNVERIFIED",
				"Page Facebook ou compte Instagram non identifié",
			);
		if (!ids.length) denied();
		const hashes: string[] = [];
		for (const id of ids) {
			const [render] =
				await tx`select spec from portraits where brand_id=${brand} and asset_id=${id} and brand_version_id=${version}`;
			if (!render) missing();
			const { metadata } = await storage.preview(id, tx);
			if (metadata.sha256 !== render.spec.outputSha256) conflict();
			hashes.push(metadata.sha256);
		}
		const destination = parsed.data;
		return { destination, contentHash: digest([destination, caption, hashes]) };
	}
	async function save(
		tx: TransactionSql,
		postId: string,
		versionId: string,
		number: number,
		caption: string,
		ids: string[],
		data: Awaited<ReturnType<typeof content>>,
	) {
		await tx`insert into post_versions(id,brand_id,post_id,number,caption,destination,content_hash) values(${versionId},${brand},${postId},${number},${caption},${tx.json(data.destination)},${data.contentHash})`;
		for (const [index, id] of ids.entries())
			await tx`insert into version_assets values(${brand},${versionId},${id},${index + 1})`;
		return {
			postId,
			versionId,
			version: number,
			contentHash: data.contentHash,
		};
	}
	async function current(
		tx: TransactionSql,
		input: { postId: string; expectedVersion: number },
	) {
		const locked =
			await tx`select id from posts where brand_id=${brand} and id=${input.postId} for update`;
		if (!locked.length) missing();
		const [row] =
			await tx`select p.destination_id,c.brand_version_id,v.*,array(select asset_id from version_assets where version_id=v.id order by position) as assets from posts p join campaigns c on c.id=p.campaign_id join post_versions v on v.id=p.current_version_id where p.brand_id=${brand} and p.id=${input.postId}`;
		if (!row) missing();
		if (row.number !== input.expectedVersion) conflict();
		return row;
	}
	async function verify(tx: TransactionSql, input: Approval) {
		const row = await current(tx, input);
		const data = await content(
			tx,
			row.destination_id,
			row.brand_version_id,
			row.caption,
			row.assets,
		);
		if (
			data.contentHash !== row.content_hash ||
			input.contentHash !== row.content_hash
		)
			conflict();
		return {
			postId: input.postId,
			versionId: String(row.id),
			version: input.expectedVersion,
			...data,
			caption: String(row.caption),
			assetIds: row.assets as string[],
		};
	}
	return {
		async history(requested: string, cursor?: string) {
			if (requested !== brand) missing();
			const rows =
				await sql`select id as "campaignId",brief,array(select angle from topics where campaign_id=c.id order by position) as angles from campaigns c where brand_id=${brand} and (${cursor ?? null}::uuid is null or (created_at,id)<(select created_at,id from campaigns where brand_id=${brand} and id=${cursor ?? null})) order by created_at desc,id desc limit 21`;
			return {
				items: rows.slice(0, 20),
				nextCursor: rows.length > 20 ? rows[19]?.campaignId : null,
			};
		},
		async topics(campaignId: string) {
			const rows =
				await sql`select t.id as "topicId",t.position,t.angle,jsonb_agg(jsonb_build_object(
 'postId',p.id,'version',v.number,'versionId',v.id,'caption',v.caption,'destination',v.destination,'contentHash',v.content_hash,
 'assetIds',array(select asset_id from version_assets where version_id=v.id order by position),'approvalId',a.id,'approvedAt',a.approved_at) order by v.destination->>'network') as posts
 from topics t join posts p on p.topic_id=t.id join post_versions v on v.id=p.current_version_id left join approvals a on a.version_id=v.id and a.revoked_at is null
 where t.brand_id=${brand} and t.campaign_id=${campaignId} group by t.id order by t.position`;
			return rows.map((row) => topic.parse(row));
		},
		prepare(input: Prepare) {
			return mutate("campaign_prepare", input, async (tx) => {
				const { campaignId } = input;
				const [campaign] =
					await tx`select brand_version_id from campaigns where id=${campaignId} and brand_id=${brand} for update`;
				if (!campaign) missing();
				const accounts =
					await tx`select destination_id from campaign_destinations where campaign_id=${campaignId} order by destination_id`;
				const posts = [];
				for (const item of input.items) {
					const [job] =
						await tx`select i.input->>'position' as position,t.result as copy from jobs i join jobs t on t.id=i.prerequisite_id join portraits r on r.source_id::text=i.result->>'assetId' where i.brand_id=${brand} and i.campaign_id=${campaignId} and i.id=${item.imageJobId} and i.state='succeeded' and t.state='succeeded' and r.asset_id=${item.renderId}`;
					if (!job) missing();
					const topicId = randomUUID();
					const inserted =
						await tx`insert into topics(id,brand_id,campaign_id,position,angle,image_job_id) values(${topicId},${brand},${campaignId},${job.position},${job.copy.scenario},${item.imageJobId}) on conflict do nothing returning id`;
					if (!inserted.length) conflict();
					for (const dest of accounts) {
						const postId = randomUUID(),
							versionId = randomUUID(),
							ids = [item.renderId];
						const [target] =
							await tx`select network from destinations where id=${dest.destination_id} for share`;
						if (!target) missing();
						const caption = job.copy[target.network];
						const data = await content(
							tx,
							dest.destination_id,
							campaign.brand_version_id,
							caption,
							ids,
						);
						await tx`insert into posts values(${postId},${brand},${campaignId},${topicId},${dest.destination_id},${versionId})`;
						posts.push(
							await save(tx, postId, versionId, 1, caption, ids, data),
						);
					}
				}
				return { posts };
			});
		},
		update(input: Update) {
			return mutate("post_update", input, async (tx) => {
				const row = await current(tx, input);
				const active =
					await tx`select id from deliveries where post_id=${input.postId} and status not in ('failed','cancelled')`;
				if (active.length)
					throw new Failure(
						409,
						"DELIVERY_ACTIVE",
						"Réconcilier la livraison avant modification",
					);
				const caption = input.caption ?? row.caption,
					ids = input.assetIds ?? row.assets;
				const data = await content(
					tx,
					row.destination_id,
					row.brand_version_id,
					caption,
					ids,
				);
				if (digest(account.parse(row.destination)) !== digest(data.destination))
					conflict();
				if (
					data.contentHash === row.content_hash &&
					JSON.stringify(ids) === JSON.stringify(row.assets)
				)
					return {
						postId: input.postId,
						versionId: String(row.id),
						version: input.expectedVersion,
						contentHash: data.contentHash,
					};
				const versionId = randomUUID();
				const result = await save(
					tx,
					input.postId,
					versionId,
					input.expectedVersion + 1,
					caption,
					ids,
					data,
				);
				await tx`update approvals set revoked_at=clock_timestamp() where version_id=${row.id} and revoked_at is null`;
				await tx`update posts set current_version_id=${versionId} where id=${input.postId}`;
				return result;
			});
		},
		review(input: Approval) {
			return sql.begin(async (tx) => verify(tx, input));
		},
		approve(input: Approval) {
			return mutate("post_approve", input, async (tx) => {
				const post = await verify(tx, input);
				await tx`insert into approvals(brand_id,version_id,actor_id,approved_hash) values(${brand},${post.versionId},${actor},${input.contentHash}) on conflict do nothing`;
				const [approval] =
					await tx`select id,approved_at from approvals where version_id=${post.versionId} and revoked_at is null`;
				if (!approval) denied();
				return {
					approvalId: String(approval.id),
					approvedAt: approval.approved_at.toISOString(),
				};
			});
		},
		async checkApproval(input: Approval, approvalId: string) {
			return sql.begin(async (tx) => {
				const post = await verify(tx, input);
				const [found] =
					await tx`select id from approvals where id=${approvalId} and version_id=${post.versionId} and approved_hash=${input.contentHash} and revoked_at is null`;
				if (!found) denied();
				return post;
			});
		},
	};
}
