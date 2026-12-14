import { bootstrap } from "./bootstrap.js";
import { connect } from "./config.js";
import { publish, reschedule, unschedule } from "./drafts.js";
import { postiz } from "./postiz.js";
import { remote, remoteConfig } from "./remote.js";

try {
	const config = remoteConfig.parse(process.env);
	if (
		process.env.PUBLISH_ENABLED !== "false" ||
		process.env.WORKER_MODE !== "simulated" ||
		process.env.POSTIZ_SIMULATION === "1"
	)
		throw Error();
	const db = await connect();
	if (process.env.STUDIO_BOOTSTRAP === "simulation")
		await bootstrap(db.sql, config.BRAND_ID);
	// Sans clé Postiz, aucun outil de diffusion n'est proposé.
	const api = process.env.POSTIZ_API_KEY
		? postiz(String(process.env.POSTIZ_URL), process.env.POSTIZ_API_KEY)
		: null;
	const server = remote(
		db.studio,
		config,
		undefined,
		api
			? {
					publish: (input) =>
						publish(db.sql, config.BRAND_ID, db.actor, db.studio, api, input),
					reschedule: (input) =>
						reschedule(db.sql, config.BRAND_ID, db.studio, api, input),
					unschedule: (input) => unschedule(db.studio, api, input),
				}
			: undefined,
	);
	server.addHook("onClose", async () => {
		await db.sql.end();
	});
	await server.listen({ host: "0.0.0.0", port: 8080 });
	for (const signal of ["SIGINT", "SIGTERM"])
		process.once(signal, () => server.close());
} catch {
	console.error(
		"Démarrage MCP refusé. Vérifiez la configuration OAuth, le mode simulation et PostgreSQL.",
	);
	process.exit(1);
}
