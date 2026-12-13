import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import postgres, { type Sql, type TransactionSql } from "postgres";
import sharp from "sharp";
import { migrate, service } from "../db.js";
import { media } from "../media.js";
import { secret } from "../secrets.js";
import { maxBytes, pack, seal, sha, unseal } from "./archive.js";

const directory = "/media-studio";
const brand = "11111111-1111-4111-8111-111111111111";
const actor = "22222222-2222-4222-8222-222222222222";
async function seed(sql: Sql) {
	await migrate(sql);
	await sql.begin(async (tx) => {
		await tx`insert into brands(id,slug,name) values(${brand},'fiction','Marque fictive')`;
		await tx`insert into brand_versions(brand_id,number,charter) values(${brand},1,'Essai de reprise')`;
		await tx`insert into destinations(brand_id,network,postiz_integration_id,enabled,account_type,account_id,display_name) values(${brand},'facebook','simulation',true,'page','demo','Page fictive')`;
	});
	const studio = service(sql, brand, actor, directory);
	const info = await studio.brand(brand);
	const { campaignId } = await studio.create(
		{
			brandId: brand,
			brief: "Restauration à blanc",
			startDate: "2027-01-11",
			endDate: "2027-01-17",
			destinationIds: info.destinations.map((d) => String(d.id)),
		},
		randomUUID(),
	);
	const data = await sharp({
		create: { width: 120, height: 90, channels: 3, background: "#009970" },
	})
		.png()
		.toBuffer();
	const { uploadId } = await studio.media.upload(data, randomUUID());
	const { assetId } = await studio.media.importAsset({
		brandId: brand,
		kind: "source",
		uploadId,
		requestId: randomUUID(),
	});
	const render = await studio.compose({
		requestId: randomUUID(),
		brandVersionId: info.brandVersionId,
		sourceId: assetId,
		category: "Exercice",
		title: "Restauration",
		subtitle: "Données fictives",
		signature: "Démo",
	});
	const { jobIds } = await studio.jobs.generate({
		campaignId,
		requestId: randomUUID(),
		topicCount: 1,
		referenceIds: [],
	});
	const [text, image] = jobIds;
	if (!text || !image) throw Error();
	await studio.jobs.manual({
		jobId: text,
		requestId: randomUUID(),
		result: { scenario: "Démo", facebook: "Été", instagram: "Essai" },
	});
	await studio.jobs.manual({
		jobId: image,
		requestId: randomUUID(),
		result: { assetId },
	});
	await studio.posts.prepare({
		campaignId,
		requestId: randomUUID(),
		items: [{ imageJobId: image, renderId: render.assetId }],
	});
}

async function tables(tx: TransactionSql) {
	const names =
		await tx`select tablename from pg_tables where schemaname='public' order by tablename`;
	if (!names.length) throw Error();
	for (const row of names)
		await tx`lock table ${tx(String(row.tablename))} in share mode`;
	return names;
}

async function input() {
	const chunks: Buffer[] = [];
	let size = 0;
	for await (const chunk of process.stdin) {
		size += chunk.length;
		if (size > maxBytes) throw Error();
		chunks.push(chunk);
	}
	return Buffer.concat(chunks);
}

async function main() {
	const action = process.argv[2];
	if (
		process.env.PUBLISH_ENABLED !== "false" ||
		process.env.WORKER_MODE !== "simulated" ||
		process.env.POSTIZ_SIMULATION !== "0"
	)
		throw Error();
	const database = process.env.STUDIO_DATABASE ?? "studio_test";
	if (database !== "studio_test" && database !== "asterie_studio")
		throw Error();
	if (database !== "studio_test" && action === "seed") throw Error();
	const password = await secret("/run/secrets/studio_password");
	const sql = postgres({
		host: "postgres",
		database,
		username: "studio",
		password,
		onnotice: () => {},
		connect_timeout: 5,
	});
	const env = {
		PATH: process.env.PATH,
		PGHOST: "postgres",
		PGDATABASE: database,
		PGUSER: "studio",
		PGPASSWORD: password,
		PGCONNECT_TIMEOUT: "5",
	};
	const key = async () =>
		Buffer.from(await secret("/run/secrets/backup_key"), "hex");
	const storage = media(sql, brand, actor, directory);
	async function inspect(dump: boolean) {
		return sql.begin(async (tx) => {
			await tx`set local lock_timeout='5s'`;
			await tx`select pg_advisory_xact_lock(8274961)`;
			const names = await tables(tx);
			const manifest = [];
			for (const r of names) {
				const name = String(r.tablename);
				const [summary] =
					await tx`select count(*)::int as rows,encode(sha256(convert_to(coalesce(string_agg(to_jsonb(t)::text,E'\\n' order by to_jsonb(t)::text collate "C"),''),'UTF8')),'hex') as digest from ${tx(name)} t`;
				if (!summary) throw Error();
				manifest.push({
					name,
					rows: Number(summary.rows),
					digest: String(summary.digest),
				});
			}
			const uploads =
				await tx`select id,sha256,width,height from uploads order by id`;
			const files = [];
			let size = 0;
			for (const file of uploads) {
				const bytes = await storage.verifiedBytes(file.id, file.sha256);
				const info = await sharp(bytes, {
					limitInputPixels: 12000000,
					failOn: "warning",
				}).metadata();
				if (
					info.format !== "png" ||
					info.width !== file.width ||
					info.height !== file.height
				)
					throw Error();
				size += bytes.length;
				if (size > maxBytes * 0.7) throw Error();
				files.push({ id: String(file.id), ...pack(bytes) });
			}
			const database = dump
				? execFileSync(
						"pg_dump",
						[
							"--format=custom",
							"--no-owner",
							"--no-acl",
							"--schema=public",
							"--lock-wait-timeout=5s",
						],
						{ env, maxBuffer: maxBytes, timeout: 60000 },
					)
				: Buffer.alloc(0);
			return {
				tables: manifest,
				files,
				database: pack(database),
				createdAt: new Date().toISOString(),
			};
		});
	}
	try {
		if (action !== "restore" && action !== "seed") await storage.ready();
		if (action === "seed") await seed(sql);
		else if (action === "backup") {
			const snapshot = await inspect(true);
			process.stdout.write(seal(snapshot, await key()));
			return;
		} else if (action === "restore") {
			const archive = unseal(await input(), await key());
			const existing =
				await sql`select 1 from pg_class where relnamespace='public'::regnamespace limit 1`;
			if (existing.length || (await readdir(directory)).length)
				throw Error("Cible non vide");
			const dump = Buffer.from(archive.database.bytes, "base64");
			const toc = execFileSync("pg_restore", ["--list"], {
				env,
				input: dump,
				encoding: "utf8",
			}).split("\n");
			const selected = toc.filter(
				(entry) =>
					!/^\d+; \d+ \d+ (?:SCHEMA - public |COMMENT - SCHEMA public)/.test(
						entry,
					),
			);
			await writeFile("/tmp/restore.list", selected.join("\n"), {
				flag: "wx",
				mode: 0o600,
			});
			execFileSync(
				"pg_restore",
				[
					`--dbname=${database}`,
					"--use-list=/tmp/restore.list",
					"--single-transaction",
					"--exit-on-error",
					"--no-owner",
					"--no-acl",
				],
				{
					env,
					input: dump,
					timeout: 60000,
				},
			);
			for (const file of archive.files)
				await writeFile(
					join(directory, file.id),
					Buffer.from(file.bytes, "base64"),
					{ flag: "wx", mode: 0o600 },
				);
			const actual = await inspect(false);
			if (
				!isDeepStrictEqual(archive.tables, actual.tables) ||
				!isDeepStrictEqual(archive.files, actual.files)
			)
				throw Error("Écart après restauration");
		} else if (action !== "check") throw Error();
		const { tables: manifest, files } = await inspect(false);
		const [alerts] =
			await sql`select (select count(*)::int from jobs where state in ('blocked','failed')) as incidents,(select count(*)::int from jobs where state='running' and lease_until<=now()) as expired,(select count(*)::int from deliveries where status in ('pending','uncertain','submitting','diverged')) as reconcile`;
		console.log(
			JSON.stringify({
				fingerprint: sha(JSON.stringify(manifest)),
				tables: manifest.length,
				media: files.length,
				campaigns: manifest.find((t) => t.name === "campaigns")?.rows,
				posts: manifest.find((t) => t.name === "posts")?.rows,
				simulatedCalendar: manifest.find((t) => t.name === "simulated_calendar")
					?.rows,
				alerts,
			}),
		);
	} finally {
		await sql.end();
	}
}
main().catch(() => {
	console.error(
		"Opération refusée. Vérifiez la clé, les volumes, la base et l’intégrité de l’archive. La restauration exige une cible vide.",
	);
	process.exitCode = 1;
});
