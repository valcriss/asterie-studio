import { createHash, randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { Sql, TransactionSql } from "postgres";
import { z } from "zod";
import { id } from "../../contracts/src/index.js";
import {
	delivery,
	draft,
	type Payload,
	payload,
	type Request,
	schedule,
} from "../../contracts/src/schedule.js";
import { Failure } from "./db.js";
import type { media } from "./media.js";

const hash = (value: unknown) =>
	createHash("sha256").update(JSON.stringify(value)).digest("hex");
const line = z.strictObject({
	postId: id,
	versionId: id,
	approvalId: id,
	expectedVersion: z.int(),
	contentHash: z.string(),
	assetIds: z.array(id),
	scheduledAt: z.string().nullable(),
	payload,
});
const plan = z.strictObject({
	campaignId: id,
	requestId: id,
	simulation: z.boolean(),
	items: z.array(line),
});
type Line = z.infer<typeof line>;
export type RemotePost = {
	id: string;
	state: "scheduled" | "draft" | "published" | "cancelled";
	payload: Payload;
};
/** Calendrier distant : la doublure locale ou le connecteur Postiz. */
export type Calendar = {
	simulation: boolean;
	matches(data: Payload): Promise<boolean>;
	upload(bytes: Buffer, sha256: string): Promise<void>;
	/** Avec remoteId, le brouillon distant est mis à jour au lieu d'être doublé. */
	submit(
		deliveryId: string,
		data: Payload,
		remoteId?: string | null,
	): Promise<RemotePost | null>;
	find(
		deliveryId: string,
		data: Payload,
		remoteId: string | null,
	): Promise<RemotePost[]>;
};
function fail(code: string, message: string): never {
	throw new Failure(409, code, message);
}
const paris = new Intl.DateTimeFormat("sv-SE", {
	timeZone: "Europe/Paris",
	year: "numeric",
	month: "2-digit",
	day: "2-digit",
	hour: "2-digit",
	minute: "2-digit",
	second: "2-digit",
	hourCycle: "h23",
});
export function parisTime(date: Date) {
	const local = paris.format(date).replace(" ", "T");
	const offset = (Date.parse(`${local}Z`) - date.getTime()) / 3600000;
	return `${local}+0${offset}:00`;
}
export function instant(value: string, now: number) {
	const ms = Date.parse(value);
	if (
		!Number.isFinite(ms) ||
		ms <= now ||
		paris.format(ms).replace(" ", "T") !== value.slice(0, 19)
	)
		fail("INVALID_TIME", "Créneau passé ou incompatible avec l’heure de Paris");
	return new Date(ms).toISOString();
}
export function deliveries(
	sql: Sql,
	brand: string,
	actor: string,
	storage: ReturnType<typeof media>,
	clock = Date.now,
) {
	async function validate(
		tx: TransactionSql,
		campaignId: string,
		item: Request["items"][number] | Line,
	): Promise<Line> {
		const [locked] =
			await tx`select id from posts where id=${item.postId} and brand_id=${brand} and campaign_id=${campaignId} for update`;
		if (!locked) throw new Failure(404, "NOT_FOUND", "Publication introuvable");
		const [row] =
			await tx`select v.*,d.postiz_integration_id from posts p join post_versions v on v.id=p.current_version_id
 join destinations d on d.id=p.destination_id join approvals a on a.version_id=v.id and a.approved_hash=v.content_hash
 where p.id=${item.postId} and a.id=${item.approvalId} and a.revoked_at is null and d.enabled
 and v.number=${item.expectedVersion} and d.account_type=v.destination->>'type' and d.account_id=v.destination->>'accountId'
 and d.network=v.destination->>'network' and d.display_name=v.destination->>'name' for share of d,a`;
		if (!row)
			fail(
				"APPROVAL_REQUIRED",
				"Accord actuel sur le texte, les médias et la destination requis",
			);
		const assets =
			await tx`select va.asset_id,r.spec from version_assets va join portraits r on r.asset_id=va.asset_id where va.version_id=${row.id} order by va.position`;
		const media: string[] = [],
			assetIds: string[] = [],
			originals: string[] = [];
		for (const asset of assets) {
			const { metadata } = await storage.preview(asset.asset_id, tx);
			if (asset.spec.outputSha256 !== metadata.sha256)
				fail("VERSION_CONFLICT", "Rendu modifié");
			originals.push(metadata.sha256);
			media.push(metadata.exportSha256);
			assetIds.push(asset.asset_id);
		}
		const scheduledAt = "scheduledAt" in item ? item.scheduledAt : null;
		const data = payload.parse({
			destination: row.destination,
			integrationId: row.postiz_integration_id,
			mode: scheduledAt ? "schedule" : "draft",
			instant: scheduledAt ? instant(scheduledAt, clock()) : null,
			caption: row.caption,
			media,
		});
		if (hash([data.destination, data.caption, originals]) !== row.content_hash)
			fail("VERSION_CONFLICT", "Empreinte invalide");
		return line.parse({
			postId: item.postId,
			versionId: row.id,
			approvalId: item.approvalId,
			expectedVersion: item.expectedVersion,
			contentHash: row.content_hash,
			assetIds,
			scheduledAt,
			payload: data,
		});
	}
	async function load(requestId: string) {
		const [row] =
			await sql`select plan from schedule_requests where brand_id=${brand} and request_id=${requestId} and actor_id=${actor}`;
		if (!row) throw new Failure(404, "NOT_FOUND", "Demande introuvable");
		return plan.parse(row.plan);
	}
	async function propose(
		input: Request,
		mode: "draft" | "schedule",
		simulation = true,
	) {
		const request =
			mode === "schedule" ? schedule.parse(input) : draft.parse(input);
		const { campaignId, requestId, items } = request;
		if (new Set(items.map((i) => i.postId)).size !== items.length)
			fail("INVALID_INPUT", "Publication en double");
		const digest = hash([mode, request, ...(simulation ? [] : ["postiz"])]);
		return sql.begin(async (tx) => {
			await tx`select pg_advisory_xact_lock(hashtextextended(${brand + requestId},7))`;
			const [prior] =
				await tx`select * from schedule_requests where brand_id=${brand} and request_id=${requestId}`;
			if (prior) {
				if (prior.payload_hash !== digest || prior.actor_id !== actor)
					fail("IDEMPOTENCY_CONFLICT", "Clé déjà utilisée");
				return plan.parse(prior.plan);
			}
			const lines: Line[] = [];
			for (const i of [...items].sort((a, b) =>
				a.postId.localeCompare(b.postId),
			))
				lines.push(await validate(tx, campaignId, i));
			const result = plan.parse({
				campaignId,
				requestId,
				simulation,
				items: lines,
			});
			await tx`insert into schedule_requests(brand_id,campaign_id,request_id,actor_id,payload_hash,plan) values(${brand},${campaignId},${requestId},${actor},${digest},${tx.json(result)})`;
			return result;
		});
	}
	async function reserve(
		requestId: string,
		campaignId: string,
		item: Line,
		simulation: boolean,
		move: boolean,
	) {
		const key = hash([
			item.postId,
			item.versionId,
			item.approvalId,
			item.payload.integrationId,
			item.payload.instant,
		]);
		return sql.begin(async (tx) => {
			await tx`select pg_advisory_xact_lock(hashtextextended(${item.postId},8))`;
			const [existing] =
				await tx`select d.id,d.status,d.remote_id,d.request_key,d.request_id,d.approval_id,d.version_id,d.simulation,d.scheduled_at,d.error_code from deliveries d
 left join delivery_replays r on r.delivery_id=d.id and r.request_id=${requestId}
 where d.post_id=${item.postId} and d.brand_id=${brand} and (r.delivery_id is not null or d.status not in ('failed','cancelled'))
 order by (r.delivery_id is not null) desc limit 1`;
			// Un brouillon réel à programmer, ou une programmation à déplacer, est mis
			// à jour : une seule publication distante.
			if (
				existing?.status === (move ? "scheduled" : "draft") &&
				existing.request_key !== key &&
				!existing.simulation &&
				!simulation &&
				item.payload.mode === "schedule" &&
				existing.version_id === item.versionId
			) {
				const current = await validate(tx, campaignId, item);
				if (!isDeepStrictEqual(current, item))
					fail("VERSION_CONFLICT", "Demande modifiée");
				return {
					fresh: true as const,
					id: String(existing.id),
					key,
					draft: {
						remoteId: String(existing.remote_id),
						requestId: String(existing.request_id),
						requestKey: String(existing.request_key),
						approvalId: String(existing.approval_id),
						status: String(existing.status),
						scheduledAt: existing.scheduled_at as Date | null,
					},
				};
			}
			if (existing) {
				if (existing.request_key !== key)
					fail(
						"DELIVERY_ACTIVE",
						"Un envoi existe déjà pour cette publication",
					);
				await tx`insert into delivery_replays values(${brand},${requestId},${item.postId},${existing.id}) on conflict do nothing`;
				return {
					fresh: false as const,
					id: String(existing.id),
					status: String(existing.status),
					remoteId: existing.remote_id,
					errorCode: existing.error_code,
				};
			}
			if (move) fail("VERSION_CONFLICT", "Publication plus programmée");
			const current = await validate(tx, campaignId, item);
			if (!isDeepStrictEqual(current, item))
				fail("VERSION_CONFLICT", "Demande modifiée");
			const deliveryId = randomUUID();
			await tx`insert into deliveries(id,brand_id,post_id,version_id,approval_id,request_id,request_key,scheduled_at,confirmed_by,status,simulation) values(${deliveryId},${brand},${item.postId},${item.versionId},${item.approvalId},${requestId},${key},${item.payload.instant},${actor},'pending',${simulation})`;
			await tx`insert into delivery_replays values(${brand},${requestId},${item.postId},${deliveryId})`;
			await tx`insert into audit_events(actor_id,action,entity_id,correlation_id,details) values(${actor},${simulation ? "simulation_confirmed" : "draft_confirmed"},${deliveryId},${requestId},${tx.json({ key })})`;
			return { fresh: true as const, id: deliveryId, key, draft: null };
		});
	}
	async function finish(
		deliveryId: string,
		status: string,
		remoteId: string | null,
		errorCode: string | null,
		previous: string,
	) {
		const [row] =
			await sql`update deliveries set status=${status},remote_id=coalesce(${remoteId},remote_id),error_code=${errorCode},checked_at=clock_timestamp() where brand_id=${brand} and id=${deliveryId} and status=${previous} returning id`;
		if (!row) fail("DELIVERY_ACTIVE", "État modifié, relire la campagne");
		return { id: deliveryId, status, remoteId, errorCode };
	}
	// Sans cela, redemander le même créneau passerait pour une répétition.
	async function forgetSlot(deliveryId: string) {
		await sql`update deliveries set scheduled_at=null,request_key=request_key||':'||${randomUUID()} where brand_id=${brand} and id=${deliveryId} and status='draft'`;
	}
	async function send(
		api: Calendar,
		requestId: string,
		campaignId: string,
		item: Line,
		move: boolean,
	) {
		const intent = await reserve(
			requestId,
			campaignId,
			item,
			api.simulation,
			move,
		);
		if (!intent.fresh) return intent;
		const { id, key, draft: previous } = intent;
		// Tant que rien n'est soumis, la publication distante reste intacte.
		const before = previous?.status ?? "pending";
		let started = false;
		try {
			if (!(await api.matches(item.payload)))
				return await finish(
					id,
					"failed",
					null,
					"DESTINATION_UNVERIFIED",
					before,
				);
			for (const [index, asset] of item.assetIds.entries()) {
				const { data, metadata } = await storage.preview(asset);
				if (metadata.exportSha256 !== item.payload.media[index])
					fail("VERSION_CONFLICT", "Média modifié");
				await api.upload(data, metadata.exportSha256);
			}
			if (!(await api.matches(item.payload)))
				fail("DESTINATION_UNVERIFIED", "Compte modifié");
			await sql.begin(async (tx) => {
				const current = await validate(tx, campaignId, item);
				if (!isDeepStrictEqual(current, item))
					fail("VERSION_CONFLICT", "Accord périmé");
				const rows = previous
					? await tx`update deliveries set status='submitting',request_id=${requestId},request_key=${key},approval_id=${item.approvalId},scheduled_at=${item.payload.instant},confirmed_by=${actor},confirmed_at=clock_timestamp(),error_code=null where id=${id} and status=${previous.status} and request_key=${previous.requestKey} returning id`
					: await tx`update deliveries set status='submitting' where id=${id} and status='pending' returning id`;
				if (!rows.length) fail("DELIVERY_ACTIVE", "Envoi déjà commencé");
				if (previous) {
					await tx`insert into delivery_replays values(${brand},${requestId},${item.postId},${id}) on conflict do nothing`;
					await tx`insert into audit_events(actor_id,action,entity_id,correlation_id,details) values(${actor},${move ? "rescheduled" : "schedule_confirmed"},${id},${requestId},${tx.json({ key })})`;
				}
			});
			started = true;
			const response = await api.submit(id, item.payload, previous?.remoteId);
			if (!response && previous) {
				await sql`update deliveries set status=${previous.status},request_id=${previous.requestId},request_key=${previous.requestKey},approval_id=${previous.approvalId},scheduled_at=${previous.scheduledAt},error_code='REMOTE_REJECTED',checked_at=clock_timestamp() where brand_id=${brand} and id=${id} and status='submitting'`;
				return {
					id,
					status: "failed",
					remoteId: previous.remoteId,
					errorCode: "REMOTE_REJECTED",
				};
			}
			if (!response)
				return await finish(
					id,
					"failed",
					null,
					"REMOTE_REJECTED",
					"submitting",
				);
			if (
				!isDeepStrictEqual(response.payload, item.payload) ||
				response.state !== (item.scheduledAt ? "scheduled" : "draft")
			)
				throw Error();
			return await finish(id, response.state, response.id, null, "submitting");
		} catch (error) {
			if (previous && !started)
				return {
					id,
					status: "failed",
					remoteId: previous.remoteId,
					errorCode:
						error instanceof Failure ? error.code : "PREPARATION_FAILED",
				};
			return finish(
				id,
				started ? "uncertain" : "failed",
				null,
				started
					? "RECONCILE_REQUIRED"
					: error instanceof Failure
						? error.code
						: "PREPARATION_FAILED",
				started ? "submitting" : "pending",
			);
		}
	}
	return {
		propose,
		load,
		async confirm(
			requestId: string,
			confirmedDigest: string,
			api: Calendar,
			enabled: boolean,
			move = false,
		) {
			if (!enabled) fail("DISABLED", "Simulation désactivée");
			const stored = await load(requestId);
			if (stored.simulation !== api.simulation)
				fail(
					"CONFIRMATION_REQUIRED",
					"Demande préparée pour un autre calendrier",
				);
			if (confirmedDigest !== hash(stored))
				fail("CONFIRMATION_REQUIRED", "Créneaux et sélection à confirmer");
			const results = [];
			for (const item of stored.items) {
				try {
					results.push({
						postId: item.postId,
						...(await send(api, requestId, stored.campaignId, item, move)),
					});
				} catch (error) {
					if (!(error instanceof Failure)) throw error;
					results.push({
						postId: item.postId,
						status: "blocked",
						errorCode: error.code,
					});
				}
			}
			return results;
		},
		async reconcile(deliveryId: string, api: Calendar) {
			const [row] =
				await sql`select d.*,s.plan from deliveries d join schedule_requests s using(brand_id,request_id) where d.brand_id=${brand} and d.id=${deliveryId}`;
			if (!row) throw new Failure(404, "NOT_FOUND", "Envoi introuvable");
			if (row.simulation !== api.simulation)
				fail("CONFIRMATION_REQUIRED", "Envoi fait sur un autre calendrier");
			if (["cancelled", "failed"].includes(row.status))
				return { status: row.status };
			const item = plan
				.parse(row.plan)
				.items.find((i) => i.postId === row.post_id);
			if (row.status === "pending")
				return finish(
					deliveryId,
					"failed",
					null,
					"INTERRUPTED_BEFORE_SUBMIT",
					"pending",
				);
			if (!item) fail("VERSION_CONFLICT", "Demande incohérente");
			const matches = await api.find(deliveryId, item.payload, row.remote_id);
			const result = matches[0];
			if (
				!result ||
				matches.length !== 1 ||
				(row.remote_id && result.id !== row.remote_id)
			)
				return finish(
					deliveryId,
					"uncertain",
					row.remote_id,
					"RECONCILE_REQUIRED",
					row.status,
				);
			// Programmation demandée mais publication restée en brouillon : rien ne partira.
			if (
				!api.simulation &&
				item.payload.mode === "schedule" &&
				result.state === "draft" &&
				result.payload.caption === item.payload.caption
			) {
				const state = await finish(
					deliveryId,
					"draft",
					result.id,
					null,
					row.status,
				);
				await forgetSlot(deliveryId);
				return state;
			}
			const changed =
				!isDeepStrictEqual(item.payload, result.payload) ||
				(item.payload.mode === "draft"
					? result.state !== "draft" && result.state !== "cancelled"
					: result.state === "draft");
			return finish(
				deliveryId,
				result.state === "cancelled"
					? "cancelled"
					: changed
						? "diverged"
						: result.state,
				result.id,
				changed ? "REMOTE_CHANGED" : null,
				row.status,
			);
		},
		/** Remet une publication programmée en brouillon : plus rien ne partira. */
		async unschedule(deliveryId: string, api: Calendar) {
			const [row] =
				await sql`select d.status,d.remote_id,d.post_id,d.request_id,d.simulation,s.plan from deliveries d join schedule_requests s using(brand_id,request_id) where d.brand_id=${brand} and d.id=${deliveryId}`;
			const item = row
				? plan.parse(row.plan).items.find((i) => i.postId === row.post_id)
				: undefined;
			if (!item || row?.status !== "scheduled" || row.simulation)
				fail("VERSION_CONFLICT", "Publication plus programmée");
			const data = {
				...item.payload,
				mode: "draft" as const,
				instant: null,
			};
			const [remote] = await api.find(deliveryId, data, row.remote_id);
			if (
				remote?.state !== "scheduled" ||
				remote.payload.caption !== data.caption ||
				!(await api.matches(data))
			)
				fail("REMOTE_CHANGED", "Publication modifiée ou déjà partie");
			for (const [index, asset] of item.assetIds.entries()) {
				const file = await storage.preview(asset);
				if (file.metadata.exportSha256 !== data.media[index])
					fail("VERSION_CONFLICT", "Média modifié");
				await api.upload(file.data, file.metadata.exportSha256);
			}
			const [claimed] =
				await sql`update deliveries set status='submitting' where brand_id=${brand} and id=${deliveryId} and status='scheduled' returning id`;
			if (!claimed) fail("DELIVERY_ACTIVE", "État modifié, relire la campagne");
			try {
				const response = await api.submit(deliveryId, data, row.remote_id);
				if (!response)
					return await finish(
						deliveryId,
						"scheduled",
						null,
						"REMOTE_REJECTED",
						"submitting",
					);
				if (response.state !== "draft") throw Error();
				await finish(deliveryId, "draft", response.id, null, "submitting");
				await forgetSlot(deliveryId);
				await sql`insert into audit_events(actor_id,action,entity_id,correlation_id,details) values(${actor},'unscheduled',${deliveryId},${row.request_id},${sql.json({})})`;
				return {
					id: deliveryId,
					status: "draft",
					remoteId: response.id,
					errorCode: null,
				};
			} catch {
				return finish(
					deliveryId,
					"uncertain",
					null,
					"RECONCILE_REQUIRED",
					"submitting",
				);
			}
		},
		/** Libère un brouillon réel que le titulaire a supprimé dans Postiz. */
		async release(deliveryId: string) {
			await finish(deliveryId, "cancelled", null, "REMOTE_DELETED", "draft");
		},
		async list(campaignId: string) {
			const rows =
				await sql`select d.id as "deliveryId",d.post_id as "postId",d.version_id as "versionId",d.status,d.scheduled_at as "scheduledAt",d.timezone,d.remote_id as "remoteId",d.error_code as "errorCode",d.simulation from deliveries d join posts p on p.id=d.post_id where d.brand_id=${brand} and p.campaign_id=${campaignId} order by d.confirmed_at`;
			return rows.map((row) =>
				delivery.parse({
					...row,
					scheduledAt: row.scheduledAt ? parisTime(row.scheduledAt) : null,
				}),
			);
		},
	};
}
export const confirmationHash = hash;
