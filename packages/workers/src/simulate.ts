import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { z } from "zod";
import { id } from "../../contracts/src/index.js";
import { copy, kind, lease } from "../../contracts/src/jobs.js";
import type { Writer } from "./claude.js";
import type { Illustrator } from "./codex.js";
import { Incident } from "./process.js";

const assignment = z.object({
	jobId: id,
	kind,
	leaseToken: lease,
	input: z.object({
		position: z.int().min(1).max(3),
		brief: z.string().default(""),
		charter: z.string().default(""),
		referenceIds: z.array(id).max(3).default([]),
	}),
	copy: copy.nullish(),
});
function png(bytes: Uint8Array<ArrayBuffer>) {
	const form = new FormData();
	form.set("file", new Blob([bytes], { type: "image/png" }), "source.png");
	return form;
}
export type Engine = { text?: Writer; image?: Illustrator };
export async function runOne(
	port: number,
	token: string,
	host: "127.0.0.1" | "text-api" | "image-api" = "127.0.0.1",
	engine?: Engine,
) {
	async function post(path: string, proof?: string, body?: FormData | object) {
		const headers = new Headers({
			Authorization: `Bearer ${token}`,
			"Idempotency-Key": randomUUID(),
		});
		if (proof) headers.set("X-Lease-Token", proof);
		if (body && !(body instanceof FormData))
			headers.set("Content-Type", "application/json");
		const response = await fetch(`http://${host}:${port}/v1/worker/${path}`, {
			method: "POST",
			headers,
			body: body instanceof FormData ? body : JSON.stringify(body),
			redirect: "error",
			signal: AbortSignal.timeout(15000),
		});
		if (!response.ok) throw Error("Requête refusée par le serveur Studio");
		return response;
	}
	async function reference(prefix: string, proof: string, assetId: string) {
		const response = await fetch(
			`http://${host}:${port}/v1/worker/${prefix}references/${assetId}`,
			{
				headers: { Authorization: `Bearer ${token}`, "X-Lease-Token": proof },
				redirect: "error",
				signal: AbortSignal.timeout(15000),
			},
		).catch(() => null);
		if (!response?.ok) throw new Incident("NOT_STARTED");
		return new Uint8Array(await response.arrayBuffer());
	}
	const claim = await post("claim");
	if (claim.status === 204) return false;
	const task = assignment.parse(await claim.json());
	const prefix = `jobs/${task.jobId}/`;
	const lease = new AbortController();
	const timer = setInterval(() => {
		void post(`${prefix}heartbeat`, task.leaseToken).catch(() => {
			lease.abort();
		});
	}, 30000);
	async function produce(engine: Engine): Promise<FormData | object> {
		const { input } = task;
		if (task.kind === "text" && engine.text)
			return engine.text(input, lease.signal);
		if (task.kind !== "image" || !engine.image)
			throw Error("Moteur inadapté à cette tâche");
		const references: Uint8Array[] = [];
		for (const assetId of input.referenceIds)
			references.push(await reference(prefix, task.leaseToken, assetId));
		return png(
			await engine.image(
				{
					...input,
					scenario: task.copy?.scenario ?? "",
					visual: task.copy?.visual,
				},
				references,
				lease.signal,
			),
		);
	}
	try {
		const n = task.input.position;
		const topic = ["le canapé", "les courses", "les cadeaux"][n - 1];
		let body: FormData | object;
		if (engine) {
			try {
				body = await produce(engine);
			} catch (error) {
				if (!(error instanceof Incident) || lease.signal.aborted) throw error;
				await post(`${prefix}failure`, task.leaseToken, { code: error.code });
				return true;
			}
		} else if (task.kind === "text") {
			body = {
				scenario: `Scène fictive autour de ${topic}`,
				facebook: `Et si vous prépariez votre budget pour ${topic} ?`,
				instagram: `Votre astuce pour ${topic} ?`,
			};
		} else {
			const data = await sharp({
				create: {
					width: 1080,
					height: 1350,
					channels: 3,
					background: n === 1 ? "#ddfff0" : n === 2 ? "#ffeccc" : "#e0efff",
				},
			})
				.png()
				.toBuffer();
			body = png(new Uint8Array(data));
		}
		if (lease.signal.aborted) throw Error("Bail perdu");
		const response = await post(`${prefix}result`, task.leaseToken, body);
		z.object({ state: z.literal("succeeded") }).parse(await response.json());
		return true;
	} finally {
		clearInterval(timer);
	}
}
