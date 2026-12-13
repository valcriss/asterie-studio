import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { claudeWriter } from "./claude.js";
import { codexIllustrator } from "./codex.js";
import { type Engine, runOne } from "./simulate.js";

const port = z.coerce
	.number()
	.int()
	.min(1)
	.max(65535)
	.parse(process.env.WORKER_PORT);
const host = z
	.enum(["127.0.0.1", "text-api", "image-api"])
	.default("127.0.0.1")
	.parse(process.env.WORKER_HOST);
const token = z
	.string()
	.trim()
	.min(32)
	.parse(
		process.env.WORKER_TOKEN_FILE
			? await readFile(process.env.WORKER_TOKEN_FILE, "utf8")
			: process.env.WORKER_TOKEN,
	);
const mode = z
	.enum(["simulated", "claude", "codex"])
	.optional()
	.parse(process.env.WORKER_MODE);
// Les moteurs réels utilisent les abonnements : toute clé facturée bloque le démarrage.
const billed = [
	"ANTHROPIC_API_KEY",
	"ANTHROPIC_AUTH_TOKEN",
	"OPENAI_API_KEY",
	"CODEX_API_KEY",
	"CODEX_ACCESS_TOKEN",
];
if (
	(mode === "claude" || mode === "codex") &&
	billed.some((name) => process.env[name])
)
	throw Error("Les moteurs réels n’acceptent aucune clé API");
if (
	(mode === "claude" && host === "image-api") ||
	(mode === "codex" && host === "text-api")
)
	throw Error("Moteur incompatible avec ce rôle");
const engine: Engine | undefined =
	mode === "claude"
		? { text: claudeWriter() }
		: mode === "codex"
			? { image: codexIllustrator() }
			: undefined;
let count = 0;
if (host === "127.0.0.1") {
	while (await runOne(port, token, host, engine)) count++;
	console.log("Tâches terminées", count);
} else {
	if (!mode) throw Error("Mode worker invalide");
	while (true) {
		try {
			const response = await fetch(
				`http://${host}:${port}/v1/worker/available`,
				{
					headers: { authorization: `Bearer ${token}` },
					redirect: "error",
					signal: AbortSignal.timeout(5000),
				},
			);
			if (!response.ok) throw Error();
			if (
				z.object({ available: z.boolean() }).parse(await response.json())
					.available &&
				(await runOne(port, token, host, engine))
			)
				continue;
		} catch {
			console.error("Worker indisponible. Nouvelle tentative différée.");
		}
		await delay(5000);
	}
}
