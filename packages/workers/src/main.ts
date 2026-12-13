import { readFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { runOne } from "./simulate.js";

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
let count = 0;
if (host === "127.0.0.1") {
	while (await runOne(port, token)) count++;
	console.log("Tâches simulées terminées", count);
} else {
	if (process.env.WORKER_MODE !== "simulated")
		throw Error("Mode worker invalide");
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
				(await runOne(port, token, host))
			)
				continue;
		} catch {
			console.error("Worker simulé indisponible. Nouvelle tentative différée.");
		}
		await delay(5000);
	}
}
