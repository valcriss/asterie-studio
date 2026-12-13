import { z } from "zod";
import { id } from "../../contracts/src/index.js";
import { connect } from "./config.js";

const [assetId, state, hash] = z
	.tuple([
		id,
		z.enum(["approved", "rejected"]),
		z.string().regex(/^[0-9a-f]{64}$/),
	])
	.parse(process.argv.slice(2));
const { sql, studio } = await connect();
try {
	const { metadata } = await studio.media.preview(assetId);
	if (metadata.sha256 !== hash) throw Error("Empreinte différente");
	await studio.media.review(assetId, state, hash);
	console.log("Revue de la référence enregistrée.");
} finally {
	await sql.end();
}
