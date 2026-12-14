import { createHash, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import type { Sql } from "postgres";
import type { CampaignInput } from "../../contracts/src/index.js";
import { deliveries } from "./deliveries.js";
import { queue } from "./jobs.js";
import { media } from "./media.js";
import { portraits } from "./portraits.js";
import { editorial } from "./posts.js";

const files = [
	"001_brands.sql",
	"002_campaigns.sql",
	"003_media.sql",
	"004_jobs.sql",
	"005_portraits.sql",
	"006_posts.sql",
	"007_deliveries.sql",
	"008_postiz.sql",
];
const hash = (value: string) =>
	createHash("sha256").update(value).digest("hex");

export async function migrate(sql: Sql, target = files.length) {
	await sql.begin(async (tx) => {
		await tx`select pg_advisory_xact_lock(8274961)`;
		await tx`create table if not exists schema_migrations(name text primary key, checksum text not null)`;
		const rows = await tx`select * from schema_migrations order by name`;
		if (rows.length > target) throw Error("Schéma plus récent que le serveur");
		for (const [index, name] of files.slice(0, target).entries()) {
			const source = (await readFile(`migrations/${name}`, "utf8")).replaceAll(
				"\r\n",
				"\n",
			);
			const checksum = hash(source);
			const previous = rows[index];
			if (previous) {
				if (previous.name !== name || previous.checksum !== checksum)
					throw Error("Migration modifiée");
				continue;
			}
			await tx.unsafe(source);
			await tx`insert into schema_migrations values(${name},${checksum})`;
		}
	});
}

export class Failure extends Error {
	constructor(
		readonly status: number,
		readonly code: string,
		message: string,
	) {
		super(message);
	}
}
function missing(): never {
	throw new Failure(404, "NOT_FOUND", "Ressource introuvable");
}
export function service(
	sql: Sql,
	brandId: string,
	principal: string,
	root?: string,
	defaultReferences: string[] = [],
) {
	const storage = media(sql, brandId, principal, root);
	const deliveryService = deliveries(sql, brandId, principal, storage);
	const posts = editorial(sql, brandId, principal, storage);
	return {
		posts,
		deliveries: deliveryService,
		media: storage,
		compose: portraits(sql, brandId, principal, storage),
		jobs: queue(sql, brandId, principal, storage, defaultReferences),
		async brand(requested: string) {
			if (requested !== brandId) missing();
			const [brand] =
				await sql`select b.id,b.name,b.timezone,v.id as "brandVersionId",v.number,v.charter from brands b join brand_versions v on b.id=v.brand_id where b.id=${brandId} order by v.number desc limit 1`;
			if (!brand) missing();
			const destinations =
				await sql`select id,network,account_type as type,account_id as "accountId",display_name as name from destinations where brand_id=${brandId} and enabled order by network`;
			return {
				...brand,
				brandVersionId: String(brand.brandVersionId),
				destinations,
			};
		},
		async create(input: CampaignInput, key: string) {
			if (input.brandId !== brandId) missing();
			const ids = [...input.destinationIds].sort();
			const digest = hash(
				JSON.stringify([
					brandId,
					input.brief,
					input.startDate,
					input.endDate,
					ids,
				]),
			);
			return sql.begin(async (tx) => {
				await tx`select pg_advisory_xact_lock(hashtextextended(${principal + key},0))`;
				const [prior] =
					await tx`select * from requests where principal_id=${principal} and operation='campaign_create' and idempotency_key=${key}`;
				if (prior) {
					if (prior.payload_hash !== digest)
						throw new Failure(
							409,
							"IDEMPOTENCY_CONFLICT",
							"Clé déjà utilisée pour une autre demande",
						);
					return { campaignId: String(prior.result_ref), status: "draft" };
				}
				const [version] =
					await tx`select id from brand_versions where brand_id=${brandId} order by number desc limit 1`;
				const accounts =
					await tx`select id from destinations where brand_id=${brandId} and enabled and id in ${tx(ids)} for share`;
				if (!version || accounts.length !== ids.length) missing();
				const campaignId = randomUUID();
				await tx`insert into campaigns(id,brand_id,brand_version_id,brief,period_start,period_end) values (${campaignId},${brandId},${version.id},${input.brief},${input.startDate},${input.endDate})`;
				for (const id of ids)
					await tx`insert into campaign_destinations values(${brandId},${campaignId},${id})`;
				await tx`insert into requests values(${principal},'campaign_create',${key},${digest},${brandId},${campaignId})`;
				await tx`insert into audit_events(actor_id,action,entity_id,correlation_id,details) values(${principal},'campaign_create',${campaignId},${key},${tx.json({ digest, status: "draft" })})`;
				return { campaignId, status: "draft" };
			});
		},
		async get(id: string) {
			const [row] =
				await sql`select id as "campaignId",brief,brand_id as "brandId",brand_version_id as "brandVersionId",
 to_char(period_start,'YYYY-MM-DD') as "startDate",to_char(period_end,'YYYY-MM-DD') as "endDate",
 array(select destination_id from campaign_destinations where campaign_id=c.id order by destination_id) as "destinationIds"
 from campaigns c where id=${id} and brand_id=${brandId}`;
			if (!row) missing();
			return {
				...row,
				status: "draft",
				topics: await posts.topics(id),
				deliveries: await deliveryService.list(id),
			};
		},
	};
}
export type Studio = ReturnType<typeof service>;
