import { createHash, createHmac, randomUUID } from "node:crypto";
import type { Sql, TransactionSql } from "postgres";
import sharp from "sharp";
import type { z } from "zod";
import {
	copy,
	type generate,
	incident,
	type Kind,
	type manual,
	type Visual,
} from "../../contracts/src/jobs.js";
import { Failure } from "./db.js";
import type { media } from "./media.js";

const hash = (value: string | Buffer) =>
	createHash("sha256").update(value).digest("hex");
function missing(): never {
	throw new Failure(404, "NOT_FOUND", "Ressource introuvable");
}
function expired(): never {
	throw new Failure(409, "LEASE_EXPIRED", "Bail expiré ou invalide");
}
type Action = "heartbeat" | "result" | "failure";
const final = { width: 1080, height: 1350 };
export function queue(
	sql: Sql,
	brand: string,
	actor: string,
	storage: ReturnType<typeof media>,
	defaultReferences: string[] = [],
) {
	async function once<T extends object>(
		op: string,
		key: string,
		input: unknown,
		run: (tx: TransactionSql) => Promise<T>,
	): Promise<T> {
		const digest = hash(JSON.stringify(input));
		return sql.begin(async (tx) => {
			await tx`select pg_advisory_xact_lock(hashtextextended(${brand + actor + op + key},3))`;
			const [prior] =
				await tx`select * from job_requests where brand_id=${brand} and principal_id=${actor} and operation=${op} and request_id=${key}`;
			if (prior) {
				if (prior.digest !== digest)
					throw new Failure(409, "IDEMPOTENCY_CONFLICT", "Clé déjà utilisée");
				return prior.response as T;
			}
			const result = await run(tx);
			await tx`insert into job_requests values(${brand},${actor},${op},${key},${digest},${tx.json(JSON.parse(JSON.stringify(result)))})`;
			await tx`insert into audit_events(actor_id,action,entity_id,correlation_id,details) values(${actor},${op},${brand},${key},${tx.json({ digest })})`;
			return result;
		}) as Promise<T>;
	}
	// Le visuel complet est mis au format publié. Un autre rapport couperait les textes.
	async function finish(
		tx: TransactionSql,
		jobId: string,
		bytes: Buffer,
		sourceId: string,
		brandVersionId: string,
		text: Visual,
	) {
		const meta = await sharp(bytes).metadata();
		if (Math.abs(meta.width / meta.height - final.width / final.height) > 0.02)
			return null;
		const output = await sharp(bytes)
			.resize(final.width, final.height)
			.png()
			.toBuffer();
		const { assetId } = await storage.generated(tx, output, "render");
		const spec = {
			version: "generated-v1",
			...final,
			text,
			sourceId,
			brandVersionId,
			sourceSha256: hash(bytes),
			outputSha256: hash(output),
		};
		await tx`insert into portraits(asset_id,brand_id,source_id,brand_version_id,principal_id,request_id,payload_hash,spec) values(${assetId},${brand},${sourceId},${brandVersionId},${actor},${jobId},${spec.sourceSha256},${tx.json(spec)})`;
		return assetId;
	}
	return {
		generate(input: z.infer<typeof generate>) {
			const { campaignId, topicCount, requestId } = input;
			const referenceIds = input.referenceIds.length
				? input.referenceIds
				: defaultReferences;
			return once("campaign_generate", requestId, input, async (tx) => {
				const [campaign] =
					await tx`select brief,brand_version_id as "versionId",charter from campaigns c join brand_versions v on c.brand_version_id=v.id where c.id=${campaignId} and c.brand_id=${brand}`;
				if (!campaign) missing();
				if (referenceIds.length) {
					const refs =
						await tx`select id from assets where brand_id=${brand} and kind='reference' and review_state='approved' and id in ${tx(referenceIds)} for share`;
					if (refs.length !== referenceIds.length) missing();
				}
				const jobIds: string[] = [],
					dependencies = [];
				for (let position = 1; position <= topicCount; position++) {
					const text = randomUUID(),
						image = randomUUID();
					const data = tx.json({ ...campaign, position, referenceIds });
					await tx`insert into jobs(id,brand_id,campaign_id,kind,input) values(${text},${brand},${campaignId},'text',${data})`;
					await tx`insert into jobs(id,brand_id,campaign_id,kind,input,prerequisite_id) values(${image},${brand},${campaignId},'image',${data},${text})`;
					jobIds.push(text, image);
					dependencies.push({ jobId: image, prerequisiteId: text });
				}
				return { jobIds, dependencies };
			});
		},
		async status(id: string) {
			const [row] =
				await sql`select id as "jobId",campaign_id as "campaignId",kind,state,attempt,prerequisite_id as "prerequisiteId",result,error_code as "errorCode", (select code from engine_pauses p where p.brand_id=j.brand_id and p.kind=j.kind) as "enginePause" from jobs j where brand_id=${brand} and id=${id}`;
			return row ?? missing();
		},
		async available(kind: Kind) {
			const rows =
				await sql`select j.id from jobs j left join jobs p on p.id=j.prerequisite_id
 where j.brand_id=${brand} and j.kind=${kind}
 and ((j.state='queued' and j.available_at<=now()) or (j.state='running' and j.lease_until<=now()))
 and (j.prerequisite_id is null or p.state='succeeded')
 and not exists(select from engine_pauses where brand_id=${brand} and kind=${kind})
 and not exists(select from jobs where brand_id=${brand} and kind=${kind} and state='running' and lease_until>now()) limit 1`;
			return { available: rows.length > 0 };
		},
		async claim(kind: Kind, key: string, secret: string) {
			const token = createHmac("sha256", secret)
				.update(brand + actor + kind + key)
				.digest("hex");
			const answer = await once("claim", key, { kind }, async (tx) => {
				await tx`select pg_advisory_xact_lock(hashtextextended(${brand + kind},4))`;
				await tx`update jobs set state='queued',holder=null,lease_token_hash=null,lease_until=null where brand_id=${brand} and kind=${kind} and state='running' and lease_until<=clock_timestamp()`;
				const [row] =
					await tx`select j.id,j.input,p.result as copy from jobs j left join jobs p on p.id=j.prerequisite_id
 where j.brand_id=${brand} and j.kind=${kind} and j.state='queued' and j.available_at<=now()
 and (j.prerequisite_id is null or p.state='succeeded')
 and not exists(select from engine_pauses where brand_id=${brand} and kind=${kind})
 and not exists(select from jobs where brand_id=${brand} and kind=${kind} and state='running')
 order by j.available_at,j.input->>'position' limit 1 for update of j skip locked`;
				if (!row) return { jobId: null };
				await tx`update jobs set state='running',attempt=attempt+1,holder=${actor},lease_token_hash=${hash(token)},lease_until=clock_timestamp()+interval '90 seconds',deadline=clock_timestamp()+interval '10 minutes' where id=${row.id}`;
				return {
					jobId: String(row.id),
					kind,
					input: row.input,
					copy: row.copy,
				};
			});
			if (!answer.jobId) return null;
			const [valid] =
				await sql`select id from jobs where id=${answer.jobId} and state='running' and lease_token_hash=${hash(token)} and lease_until>clock_timestamp()`;
			if (!valid) expired();
			return { ...answer, leaseToken: token };
		},
		async reference(kind: Kind, id: string, assetId: string, token: string) {
			const [row] =
				await sql`select j.id from jobs j join assets a on a.brand_id=j.brand_id and a.id=${assetId} and a.review_state='approved' and a.kind='reference' where j.brand_id=${brand} and j.id=${id} and j.kind=${kind} and j.state='running' and holder=${actor} and lease_token_hash=${hash(token)} and lease_until>clock_timestamp() and (j.input->'referenceIds') ? ${assetId}`;
			if (!row) missing();
			return storage.preview(assetId);
		},
		act(
			kind: Kind,
			id: string,
			action: Action,
			key: string,
			token: string,
			body: unknown,
		) {
			const proof = hash(token);
			return once(
				action,
				key,
				[kind, id, proof, Buffer.isBuffer(body) ? hash(body) : body],
				async (tx) => {
					const [row] =
						await tx`select attempt,input,(select result from jobs p where p.id=jobs.prerequisite_id) as copy from jobs where brand_id=${brand} and id=${id} and kind=${kind} and state='running' and holder=${actor} and lease_token_hash=${proof} and lease_until>clock_timestamp() for update`;
					if (!row) expired();
					if (action === "heartbeat") {
						const done =
							await tx`update jobs set lease_until=least(deadline,clock_timestamp()+interval '90 seconds') where id=${id} and lease_until>clock_timestamp() returning id`;
						if (!done.length) expired();
						return {};
					}
					let code: string | null = null;
					let result:
						| z.infer<typeof copy>
						| { assetId: string; renderId?: string }
						| null = null;
					if (action === "failure") code = incident.parse(body).code;
					else if (kind === "text") {
						const parsed = copy.safeParse(body);
						if (parsed.success) result = parsed.data;
						else code = "INVALID_TEXT";
					} else if (Buffer.isBuffer(body)) {
						try {
							const source = await storage.generated(tx, body);
							const text: Visual | undefined = row.copy?.visual;
							if (!text) result = source;
							else {
								const renderId = await finish(
									tx,
									id,
									body,
									source.assetId,
									row.input.versionId,
									text,
								);
								if (renderId) result = { ...source, renderId };
								else code = "INVALID_PNG";
							}
						} catch (e) {
							if (!(e instanceof Failure) || ![413, 415].includes(e.status))
								throw e;
							code = "INVALID_PNG";
						}
					} else code = "INVALID_PNG";
					const pause =
						code === "SESSION_EXPIRED" || code === "QUOTA_EXHAUSTED";
					const retry = code === "NOT_STARTED" && row.attempt < 3;
					const state = pause
						? "blocked"
						: retry
							? "queued"
							: code
								? "failed"
								: "succeeded";
					if (pause)
						await tx`insert into engine_pauses values(${brand},${kind},${code})`;
					const done =
						await tx`update jobs set state=${state},error_code=${code},result=${result ? tx.json(result) : null},available_at=clock_timestamp()+${retry ? row.attempt * 5 : 0}*interval '1 second',lease_token_hash=null,holder=null,lease_until=null where id=${id} and lease_until>clock_timestamp() returning id`;
					if (!done.length) expired();
					return { state, errorCode: code };
				},
			);
		},
		manual(input: z.infer<typeof manual>) {
			return once("manual", input.requestId, input, async (tx) => {
				const [row] =
					await tx`select kind,state,prerequisite_id from jobs where brand_id=${brand} and id=${input.jobId} for update`;
				if (!row) missing();
				if (!["blocked", "failed", "queued"].includes(row.state))
					throw new Failure(
						409,
						"VERSION_CONFLICT",
						"Tâche déjà réservée ou terminée",
					);
				if (row.prerequisite_id) {
					const [ready] =
						await tx`select id from jobs where id=${row.prerequisite_id} and state='succeeded'`;
					if (!ready)
						throw new Failure(
							409,
							"VERSION_CONFLICT",
							"Rédaction non terminée",
						);
				}
				const image = "assetId" in input.result;
				if (image !== (row.kind === "image"))
					throw new Failure(400, "INVALID_INPUT", "Résultat incompatible");
				if ("assetId" in input.result) {
					const [asset] =
						await tx`select id from assets where brand_id=${brand} and id=${input.result.assetId} and kind='source'`;
					if (!asset) missing();
					await storage.preview(input.result.assetId);
				}
				await tx`update jobs set state='succeeded',result=${tx.json(input.result)},error_code=null where id=${input.jobId}`;
				return { state: "succeeded" };
			});
		},
		resume(kind: Kind, key: string) {
			return once("resume", key, { kind }, async (tx) => {
				await tx`delete from engine_pauses where brand_id=${brand} and kind=${kind}`;
				await tx`update jobs set state='queued',error_code=null where brand_id=${brand} and kind=${kind} and state='blocked'`;
				return { kind };
			});
		},
	};
}
