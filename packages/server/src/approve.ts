import { createInterface } from "node:readline/promises";
import { approval } from "../../contracts/src/posts.js";
import { connect } from "./config.js";
import { Failure } from "./db.js";

async function main() {
	if (!process.stdin.isTTY || !process.stdout.isTTY)
		throw Error("Terminal interactif requis");
	const [postId, version, contentHash, requestId] = process.argv.slice(2);
	const input = approval.parse({
		postId,
		expectedVersion: Number(version),
		contentHash,
		requestId,
	});
	const { sql, studio } = await connect();
	const terminal = createInterface({
		input: process.stdin,
		output: process.stdout,
	});
	try {
		const post = await studio.posts.review(input);
		console.log(JSON.stringify(post, null, 2));
		const answer = await terminal.question(
			"Après avoir vérifié chaque visuel et le texte dans MCP, saisissez APPROUVER pour valider cette version sans la programmer. ",
		);
		if (answer !== "APPROUVER") {
			console.log("Aucun accord ajouté.");
			return;
		}
		console.log(JSON.stringify(await studio.posts.approve(input)));
	} finally {
		terminal.close();
		await sql.end();
	}
}
main().catch((error) => {
	console.error(
		error instanceof Failure
			? error.message
			: "Validation impossible. Vérifiez le terminal interactif, les paramètres et la configuration.",
	);
	process.exitCode = 1;
});
