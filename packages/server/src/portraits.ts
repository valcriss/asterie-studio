import type { Sql, TransactionSql } from "postgres";
import { type Compose, compose } from "../../contracts/src/portrait.js";
import {
	LayoutError,
	renderPortrait,
	sha,
} from "../../renderer/src/portrait.js";
import { Failure } from "./db.js";
import type { media } from "./media.js";

export function portraits(
	sql: Sql,
	brand: string,
	actor: string,
	storage: ReturnType<typeof media>,
) {
	async function asset(id: string, kind: "source" | "logo") {
		const [found] =
			await sql`select id from assets where brand_id=${brand} and id=${id} and kind=${kind} and review_state<>'rejected'`;
		if (!found) throw new Failure(404, "NOT_FOUND", "Média indisponible");
		return storage.preview(id);
	}
	return async (input: Compose) => {
		const { sourceId, brandVersionId, requestId, ...text } =
			compose.parse(input);
		const hash = sha(
			Buffer.from(JSON.stringify([sourceId, brandVersionId, text])),
		);
		const prior = async (db: Sql | TransactionSql) => {
			const [row] =
				await db`select asset_id,spec,payload_hash from portraits where brand_id=${brand} and principal_id=${actor} and request_id=${requestId}`;
			if (!row) return;
			if (row.payload_hash !== hash)
				throw new Failure(409, "IDEMPOTENCY_CONFLICT", "Clé déjà utilisée");
			return { assetId: String(row.asset_id), spec: row.spec };
		};
		const existing = await prior(sql);
		if (existing) return existing;
		const [version] =
			await sql`select logo_asset_id from brand_versions where brand_id=${brand} and id=${brandVersionId}`;
		if (!version) throw new Failure(404, "NOT_FOUND", "Charte introuvable");
		const source = await asset(sourceId, "source");
		const logo = version.logo_asset_id
			? await asset(version.logo_asset_id, "logo")
			: undefined;
		const rendered = await renderPortrait(source.data, text, logo?.data).catch(
			(error) => {
				if (error instanceof LayoutError)
					throw new Failure(422, "INVALID_INPUT", error.message);
				throw error;
			},
		);
		const spec = {
			...rendered.spec,
			sourceId,
			brandVersionId,
			logoId: version.logo_asset_id,
			originalSha256: source.metadata.sha256,
			originalLogoSha256: logo?.metadata.sha256 ?? null,
			demo: !logo,
		};
		return sql.begin(async (tx) => {
			await tx`select pg_advisory_xact_lock(hashtextextended(${brand + actor + requestId},5))`;
			const replay = await prior(tx);
			if (replay) return replay;
			const { assetId } = await storage.generated(tx, rendered.data, "render");
			await tx`insert into portraits(asset_id,brand_id,source_id,brand_version_id,principal_id,request_id,payload_hash,spec) values(${assetId},${brand},${sourceId},${brandVersionId},${actor},${requestId},${hash},${tx.json(spec)})`;
			await tx`insert into audit_events(actor_id,action,entity_id,correlation_id,details) values(${actor},'visual_compose',${assetId},${requestId},${tx.json({ version: spec.version, sha256: spec.outputSha256 })})`;
			return { assetId, spec };
		});
	};
}
