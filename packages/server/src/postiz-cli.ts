import { createInterface } from "node:readline/promises";
import { z } from "zod";
import { id } from "../../contracts/src/index.js";
import { connect } from "./config.js";
import { Failure } from "./db.js";
import { account, bindAccount, createDrafts, draftable } from "./drafts.js";
import { postiz } from "./postiz.js";

async function confirm(question: string, word: string) {
	const terminal = createInterface({
		input: process.stdin,
		output: process.stdout,
	});
	try {
		return (await terminal.question(question)) === word;
	} finally {
		terminal.close();
	}
}
async function main() {
	const [action, first, second] = process.argv.slice(2);
	const env = z
		.object({
			POSTIZ_URL: z.url(),
			POSTIZ_API_KEY: z.string().min(1),
			BRAND_ID: id,
			PRINCIPAL_ID: id,
		})
		.parse(process.env);
	const api = postiz(env.POSTIZ_URL, env.POSTIZ_API_KEY);
	if (action === "channels") {
		console.log(JSON.stringify(await api.channels(), null, 2));
		return;
	}
	if (!["page", "instagram", "draft", "check"].includes(action ?? ""))
		throw Error();
	if (action !== "check" && (!process.stdin.isTTY || !process.stdout.isTTY))
		throw Error("Terminal interactif requis");
	const { sql, studio } = await connect();
	try {
		if (action === "check") {
			console.log(
				JSON.stringify(await studio.deliveries.reconcile(id.parse(first), api)),
			);
		} else if (action === "page" || action === "instagram") {
			const network = action === "page" ? "facebook" : "instagram";
			const input = account.parse({
				network,
				integrationId: first,
				accountId: second,
			});
			const channel = (await api.channels()).find(
				(c) => c.id === input.integrationId,
			);
			console.log(
				`Compte ${network} « ${channel?.name ?? "introuvable"} », identifiant ${input.accountId}, intégration ${input.integrationId}.`,
			);
			if (
				!(await confirm(
					`Saisissez RELIER pour en faire la destination ${network} de la marque. `,
					"RELIER",
				))
			) {
				console.log("Destination inchangée.");
				return;
			}
			console.log(
				JSON.stringify(
					await bindAccount(sql, env.BRAND_ID, env.PRINCIPAL_ID, api, input),
				),
			);
		} else {
			const campaignId = id.parse(first);
			const { ready, skipped } = await draftable(
				sql,
				env.BRAND_ID,
				studio,
				api,
				campaignId,
			);
			for (const item of skipped)
				console.log(`Écartée (${item.network}) : ${item.reason}.`);
			if (!ready.length) {
				console.log("Aucune publication à envoyer.");
				return;
			}
			for (const post of ready)
				console.log(
					`\n--- ${post.destination.network} : ${post.destination.name} (${post.destination.accountId}), version ${post.version}, ${post.assetIds.length} visuel(s)\n${post.caption}`,
				);
			if (
				!(await confirm(
					"\nAprès avoir vérifié chaque visuel dans la conversation, saisissez BROUILLON pour approuver ces contenus et les créer en brouillon dans Postiz, sans date de diffusion. ",
					"BROUILLON",
				))
			) {
				console.log("Aucun accord ni envoi.");
				return;
			}
			console.log(
				JSON.stringify(
					await createDrafts(studio, api, campaignId, ready),
					null,
					2,
				),
			);
		}
	} finally {
		await sql.end();
	}
}
main().catch((error) => {
	console.error(
		error instanceof Failure
			? error.message
			: "Commande Postiz impossible. Vérifiez le terminal, la configuration, la clé et l’accès à Postiz.",
	);
	process.exitCode = 1;
});
