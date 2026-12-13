import { createHash, randomUUID } from "node:crypto";
import {
	access,
	constants,
	lstat,
	open,
	realpath,
	writeFile,
} from "node:fs/promises";
import { join, resolve } from "node:path";
import type { Sql, TransactionSql } from "postgres";
import sharp from "sharp";
import { type ImportInput, id } from "../../contracts/src/index.js";
import { Failure } from "./db.js";

export const limit = 5 * 1024 * 1024;
const digest = (bytes: Buffer) =>
	createHash("sha256").update(bytes).digest("hex");
function missing(): never {
	throw new Failure(404, "NOT_FOUND", "Média introuvable");
}
function conflict(): never {
	throw new Failure(409, "IDEMPOTENCY_CONFLICT", "Clé déjà utilisée");
}
async function decode(bytes: Buffer) {
	if (bytes.length > limit)
		throw new Failure(413, "TOO_LARGE", "Image trop volumineuse");
	try {
		if (bytes.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a")
			throw Error();
		const image = sharp(bytes, {
			limitInputPixels: 12000000,
			failOn: "warning",
		});
		const meta = await image.metadata();
		if (
			meta.format !== "png" ||
			meta.width > 5000 ||
			meta.height > 5000 ||
			(meta.pages ?? 1) > 1
		)
			throw Error();
		return await image.png().toBuffer({ resolveWithObject: true });
	} catch {
		throw new Failure(
			415,
			"UNSUPPORTED_MEDIA",
			"PNG invalide ou dimensions excessives",
		);
	}
}

export function media(
	sql: Sql,
	brand: string,
	principal: string,
	root?: string,
) {
	async function verifiedBytes(storageKey: string, sha256: string) {
		const path = join(await directory(), id.parse(storageKey));
		const stat = await lstat(path);
		if (!stat.isFile() || stat.size > limit || stat.nlink !== 1) missing();
		const file = await open(
			path,
			constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0),
		);
		try {
			const current = await file.stat();
			if (
				current.ino !== stat.ino ||
				current.dev !== stat.dev ||
				!current.isFile()
			)
				missing();
			const bytes = await file.readFile();
			if (digest(bytes) !== sha256) missing();
			return bytes;
		} finally {
			await file.close();
		}
	}
	async function directory() {
		if (!root) throw new Failure(503, "UNAVAILABLE", "Stockage non configuré");
		const path = resolve(root);
		if (!(await lstat(path)).isDirectory() || (await realpath(path)) !== path)
			throw Error("Volume invalide");
		await access(path, constants.R_OK | constants.W_OK);
		return path;
	}
	return {
		verifiedBytes,
		async ready() {
			await directory();
			await sql`select a.id from assets a join uploads u on u.id=a.storage_key limit 0`;
		},
		async generated(
			tx: TransactionSql,
			bytes: Buffer,
			kind: "source" | "render" = "source",
		) {
			const { info } = await decode(bytes);
			const upload = randomUUID(),
				assetId = randomUUID();
			await tx`insert into uploads(id,brand_id,principal_id,request_id,sha256,width,height) values(${upload},${brand},${principal},${randomUUID()},${digest(bytes)},${info.width},${info.height})`;
			await tx`insert into assets(id,brand_id,storage_key,kind,principal_id,request_id) values(${assetId},${brand},${upload},${kind},${principal},${randomUUID()})`;
			await writeFile(join(await directory(), upload), bytes, {
				flag: "wx",
				mode: 0o600,
			});
			return { assetId };
		},
		async upload(bytes: Buffer, key: string) {
			const { info } = await decode(bytes);
			const hash = digest(bytes);
			const dir = await directory();
			return sql.begin(async (tx) => {
				await tx`select pg_advisory_xact_lock(hashtextextended(${principal + key},1))`;
				const [prior] =
					await tx`select * from uploads where principal_id=${principal} and request_id=${key}`;
				if (prior) {
					if (prior.brand_id !== brand || prior.sha256 !== hash) conflict();
					return { uploadId: String(prior.id) };
				}
				const uploadId = randomUUID();
				await tx`insert into uploads(id,brand_id,principal_id,request_id,sha256,width,height) values(${uploadId},${brand},${principal},${key},${hash},${info.width},${info.height})`;
				await writeFile(join(dir, uploadId), bytes, {
					flag: "wx",
					mode: 0o600,
				});
				return { uploadId };
			});
		},
		async importAsset(input: ImportInput) {
			if (input.brandId !== brand) missing();
			const { uploadId, requestId, kind } = input;
			return sql.begin(async (tx) => {
				await tx`select pg_advisory_xact_lock(hashtextextended(${principal + requestId},2))`;
				const [prior] =
					await tx`select * from assets where principal_id=${principal} and request_id=${requestId}`;
				if (prior) {
					if (
						prior.brand_id !== brand ||
						prior.storage_key !== uploadId ||
						prior.kind !== kind
					)
						conflict();
					return { assetId: String(prior.id) };
				}
				const [upload] =
					await tx`select id,sha256 from uploads where brand_id=${brand} and id=${uploadId} and expires_at>now() for update`;
				if (!upload) missing();
				await verifiedBytes(uploadId, upload.sha256);
				const assetId = randomUUID();
				const inserted =
					await tx`insert into assets(id,brand_id,storage_key,kind,principal_id,request_id) values(${assetId},${brand},${uploadId},${kind},${principal},${requestId}) on conflict do nothing returning id`;
				if (!inserted.length)
					throw new Failure(409, "VERSION_CONFLICT", "Dépôt déjà importé");
				await tx`insert into audit_events(actor_id,action,entity_id,correlation_id,details) values(${principal},'asset_import',${assetId},${requestId},${tx.json({ kind })})`;
				return { assetId };
			});
		},
		async review(
			assetId: string,
			state: "approved" | "rejected",
			hash: string,
		) {
			await sql.begin(async (tx) => {
				const rows =
					await tx`update assets a set review_state=${state} from uploads u where a.brand_id=${brand} and a.id=${assetId} and a.kind='reference' and a.storage_key=u.id and u.sha256=${hash} returning a.id`;
				if (!rows.length) missing();
				await tx`insert into audit_events(actor_id,action,entity_id,correlation_id,details) values(${principal},'reference_review',${assetId},${randomUUID()},${tx.json({ state, hash })})`;
			});
		},
		async references(requested: string, cursor?: string) {
			if (requested !== brand) missing();
			const rows =
				await sql`select a.id as "assetId",width,height,sha256 from assets a join uploads u on u.id=a.storage_key where a.brand_id=${brand} and kind='reference' and review_state='approved' and a.id>${cursor ?? "00000000-0000-0000-0000-000000000000"} order by a.id limit 21`;
			return {
				items: rows.slice(0, 20),
				nextCursor: rows.length > 20 ? rows[19]?.assetId : null,
			};
		},
		async preview(assetId: string, db: Sql | TransactionSql = sql) {
			const [row] =
				await db`select storage_key,width,height,sha256 from assets a join uploads u on u.id=a.storage_key where a.id=${assetId} and a.brand_id=${brand}`;
			if (!row) missing();
			const bytes = await verifiedBytes(row.storage_key, row.sha256);
			const { data } = await decode(bytes);
			return {
				data,
				metadata: {
					assetId,
					width: row.width,
					height: row.height,
					sha256: row.sha256,
					exportSha256: digest(data),
				},
			};
		},
	};
}
