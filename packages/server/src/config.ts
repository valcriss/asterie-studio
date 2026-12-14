import postgres from "postgres";
import { z } from "zod";
import { id } from "../../contracts/src/index.js";
import { migrate, service } from "./db.js";
import { databaseUrl } from "./secrets.js";

// Références jointes quand une génération n’en demande aucune.
const defaults = z
	.string()
	.default("")
	.transform((value) => value.split(",").filter(Boolean))
	.pipe(z.array(id).max(3));
export async function connect() {
	const env = z
		.object({
			DATABASE_URL: z.url(),
			BRAND_ID: id,
			PRINCIPAL_ID: id,
			DEFAULT_REFERENCE_IDS: defaults,
		})
		.parse({ ...process.env, DATABASE_URL: await databaseUrl() });
	const sql = postgres(env.DATABASE_URL, {
		onnotice: () => {},
		connect_timeout: 5,
	});
	try {
		await migrate(sql);
		return {
			sql,
			actor: env.PRINCIPAL_ID,
			studio: service(
				sql,
				env.BRAND_ID,
				env.PRINCIPAL_ID,
				process.env.MEDIA_DIR,
				env.DEFAULT_REFERENCE_IDS,
			),
		};
	} catch (error) {
		await sql.end();
		throw error;
	}
}
