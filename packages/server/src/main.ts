import { z } from "zod";
import { kind } from "../../contracts/src/jobs.js";
import { app } from "./app.js";
import { connect } from "./config.js";
import { secret } from "./secrets.js";

try {
	const token =
		process.env.STUDIO_DB_PASSWORD_FILE || process.env.DATABASE_URL
			? z
					.string()
					.regex(/^[!-~]{32,}$/)
					.parse(
						process.env.HTTP_TOKEN_FILE
							? await secret(process.env.HTTP_TOKEN_FILE)
							: process.env.HTTP_TOKEN,
					)
			: undefined;
	const db = token ? await connect() : undefined;
	const server = app(
		db && token
			? {
					studio: db.studio,
					token,
					worker: kind.optional().parse(process.env.WORKER_KIND),
					allowMedia: process.env.HTTP_MEDIA === "1",
				}
			: undefined,
	);
	server.addHook("onClose", async () => {
		await db?.sql.end();
	});
	await server.listen({
		host:
			process.env.WORKER_KIND && process.env.WORKER_LISTEN_PRIVATE === "1"
				? "0.0.0.0"
				: "127.0.0.1",
		port: z.coerce
			.number()
			.int()
			.min(1)
			.max(65535)
			.parse(process.env.HTTP_PORT ?? 8080),
	});
	for (const signal of ["SIGINT", "SIGTERM"])
		process.once(signal, () => server.close());
} catch {
	console.error(
		"Démarrage impossible. Vérifiez la configuration, les migrations et le port.",
	);
	process.exit(1);
}
