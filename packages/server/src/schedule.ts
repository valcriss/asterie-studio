import { createInterface } from "node:readline/promises";
import { id } from "../../contracts/src/index.js";
import { connect } from "./config.js";
import { Failure } from "./db.js";
import { confirmationHash } from "./deliveries.js";
import { simulator } from "./simulator.js";

async function main() {
	const [action, value] = process.argv.slice(2);
	if (
		process.env.POSTIZ_SIMULATION !== "1" ||
		!["confirm", "reconcile"].includes(action ?? "")
	)
		throw Error();
	const resource = id.parse(value);
	const { studio, sql } = await connect();
	try {
		const api = await simulator(sql, id.parse(process.env.BRAND_ID));
		try {
			if (action === "reconcile") {
				console.log(
					JSON.stringify(await studio.deliveries.reconcile(resource, api)),
				);
				return;
			}
			if (!process.stdin.isTTY || !process.stdout.isTTY) throw Error();
			const plan = await studio.deliveries.load(resource);
			console.log(
				"Simulation locale uniquement. Aucun accès aux réseaux sociaux.",
			);
			console.log(JSON.stringify(plan, null, 2));
			const terminal = createInterface({
				input: process.stdin,
				output: process.stdout,
			});
			try {
				const answer = await terminal.question(
					"Vérifiez les comptes, contenus et créneaux de Paris. Saisissez SIMULER pour confirmer cette sélection. ",
				);
				if (answer !== "SIMULER") {
					console.log("Aucun nouvel envoi.");
					return;
				}
				console.log(
					JSON.stringify(
						await studio.deliveries.confirm(
							resource,
							confirmationHash(plan),
							api,
							true,
						),
						null,
						2,
					),
				);
			} finally {
				terminal.close();
			}
		} finally {
			await api.close();
		}
	} finally {
		await sql.end();
	}
}
main().catch((error) => {
	console.error(
		error instanceof Failure
			? error.message
			: "Simulation impossible. Vérifiez le mode, le terminal, la configuration et les identifiants.",
	);
	process.exitCode = 1;
});
