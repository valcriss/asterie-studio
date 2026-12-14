import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promisify } from "node:util";
import type { Sql } from "postgres";
import { expect } from "vitest";
import { app } from "../packages/server/src/app.js";
import { service } from "../packages/server/src/db.js";
import { runOne } from "../packages/workers/src/simulate.js";

export async function checkJobs(
	sql: Sql,
	brand: string,
	other: string,
	campaignId: string,
	root: string,
) {
	const studio = service(sql, brand, randomUUID(), root);
	const { jobs } = studio;
	const referenceId = String(
		(await studio.media.references(brand)).items[0]?.assetId,
	);
	const input = {
		campaignId,
		topicCount: 3,
		referenceIds: [referenceId],
		requestId: randomUUID(),
	};
	const result = await jobs.generate(input);
	expect(await jobs.generate(input)).toEqual(result);
	expect(result.jobIds).toHaveLength(6);
	await expect(
		service(sql, other, randomUUID()).jobs.generate(input),
	).rejects.toMatchObject({ status: 404 });
	const token = randomUUID();
	expect(await jobs.claim("image", randomUUID(), token)).toBeNull();
	const claims = await Promise.all([
		jobs.claim("text", randomUUID(), token),
		jobs.claim("text", randomUUID(), token),
	]);
	expect(claims.filter(Boolean)).toHaveLength(1);
	const first = claims.find(Boolean);
	if (!first?.jobId) throw Error("Tâche absente");
	const id = first.jobId;
	await jobs.reference("text", id, referenceId, first.leaseToken);
	await expect(
		jobs.reference("text", id, randomUUID(), first.leaseToken),
	).rejects.toMatchObject({ status: 404 });
	await jobs.act("text", id, "heartbeat", randomUUID(), first.leaseToken, null);
	await sql`update jobs set lease_until=now()-interval '1 second' where id=${id}`;
	await expect(
		jobs.reference("text", id, referenceId, first.leaseToken),
	).rejects.toMatchObject({ status: 404 });
	const replacement = await jobs.claim("text", randomUUID(), token);
	if (!replacement || replacement.jobId !== id) throw Error("Reprise absente");
	await expect(
		jobs.act("text", id, "result", randomUUID(), first.leaseToken, {}),
	).rejects.toMatchObject({ code: "LEASE_EXPIRED" });
	const key = randomUUID();
	const block = () =>
		jobs.act("text", id, "failure", key, replacement.leaseToken, {
			code: "SESSION_EXPIRED",
		});
	await block();
	expect(await block()).toMatchObject({ state: "blocked" });
	expect(await jobs.claim("text", randomUUID(), token)).toBeNull();
	const manual = {
		jobId: id,
		requestId: randomUUID(),
		result: { scenario: "Salon", facebook: "Bonjour", instagram: "Coucou" },
	};
	await jobs.manual(manual);
	await jobs.resume("text", randomUUID());
	const text = app({ studio, token, worker: "text" });
	const image = app({ studio, token, worker: "image" });
	try {
		const textUrl = await text.listen({ host: "127.0.0.1", port: 0 });
		const imageUrl = await image.listen({ host: "127.0.0.1", port: 0 });
		const headers = { authorization: `Bearer ${token}` };
		expect(
			(await text.inject({ url: `/v1/campaigns/${campaignId}`, headers }))
				.statusCode,
		).toBe(404);
		const runText = () => runOne(Number(new URL(textUrl).port), token);
		const runImage = () => runOne(Number(new URL(imageUrl).port), token);
		expect(await runText()).toBe(true);
		expect(await runText()).toBe(true);
		expect(await runImage()).toBe(true);
		const source = await jobs.status(result.jobIds[1] ?? "");
		expect(source.state).toBe("succeeded");
		await studio.media.preview(source.result.assetId);
		for (const code of ["INVALID_PNG", "QUOTA_EXHAUSTED"]) {
			const task = await jobs.claim("image", randomUUID(), token);
			if (!task?.jobId) throw Error("Illustration absente");
			const bad = code === "INVALID_PNG";
			await jobs.act(
				"image",
				task.jobId,
				bad ? "result" : "failure",
				randomUUID(),
				task.leaseToken,
				bad ? Buffer.from("non PNG") : { code },
			);
			expect((await jobs.status(task.jobId)).errorCode).toBe(code);
			await jobs.manual({
				jobId: task.jobId,
				requestId: randomUUID(),
				result: { assetId: source.result.assetId },
			});
		}
		await jobs.resume("image", randomUUID());
		expect(await runImage()).toBe(false);
		const user = app({ studio, token });
		try {
			const response = await user.inject({
				method: "POST",
				url: `/v1/campaigns/${campaignId}/generate`,
				headers: { ...headers, "idempotency-key": randomUUID() },
				payload: { topicCount: 1, referenceIds: [] },
			});
			expect(response.statusCode).toBe(202);
			const [writing, drawing] = response.json().jobIds;
			await expect(
				jobs.manual({
					jobId: drawing,
					requestId: randomUUID(),
					result: { assetId: source.result.assetId },
				}),
			).rejects.toMatchObject({ status: 409 });
			await jobs.manual({ ...manual, jobId: writing, requestId: randomUUID() });
			const task = await jobs.claim("image", randomUUID(), token);
			if (!task?.jobId) throw Error("Illustration absente");
			const failure = await image.inject({
				method: "POST",
				url: `/v1/worker/jobs/${drawing}/failure`,
				headers: {
					...headers,
					"idempotency-key": randomUUID(),
					"x-lease-token": task.leaseToken,
				},
				payload: { code: "AMBIGUOUS_PNG" },
			});
			expect(failure.statusCode).toBe(202);
			expect(
				(await user.inject({ url: `/v1/jobs/${drawing}`, headers })).json(),
			).toMatchObject({ state: "failed", errorCode: "AMBIGUOUS_PNG" });
			await jobs.manual({
				jobId: drawing,
				requestId: randomUUID(),
				result: { assetId: source.result.assetId },
			});
		} finally {
			await user.close();
		}
		const batch = await jobs.generate({ ...input, requestId: randomUUID() });
		for (const url of [textUrl, imageUrl]) {
			const { stdout } = await promisify(execFile)(
				process.execPath,
				["dist/packages/workers/src/main.js"],
				{
					env: { WORKER_TOKEN: token, WORKER_PORT: new URL(url).port },
					timeout: 10000,
					windowsHide: true,
				},
			);
			expect(stdout.trim()).toContain("terminées 3");
		}
		for (const jobId of batch.jobIds)
			expect((await jobs.status(jobId)).state).toBe("succeeded");
		const fullStudio = service(sql, brand, randomUUID(), root, [referenceId]);
		const full = await checkFullVisual(fullStudio, brand, token, referenceId);
		await checkPostiz(sql, brand, fullStudio, full);
		await checkPosts(
			sql,
			brand,
			other,
			root,
			campaignId,
			batch.jobIds.filter((_, i) => i % 2 === 1),
		);
	} finally {
		await text.close();
		await image.close();
	}
}

import sharp from "sharp";
import { checkPostiz } from "./postiz.js";
import { checkPosts } from "./posts.js";

async function checkFullVisual(
	studio: ReturnType<typeof service>,
	brand: string,
	token: string,
	defaultReference: string,
) {
	const { jobs } = studio;
	const { destinations } = await studio.brand(brand);
	const { campaignId } = await studio.create(
		{
			brandId: brand,
			brief: "Visuel complet",
			startDate: "2027-02-01",
			endDate: "2027-02-07",
			destinationIds: destinations.map((d) => d.id),
		},
		randomUUID(),
	);
	const text = { title: "60 €", highlight: "ou 15 € ?", tagline: "Une." };
	async function draw(width: number, height: number) {
		const [writing, drawing] = (
			await jobs.generate({
				campaignId,
				topicCount: 1,
				referenceIds: [],
				requestId: randomUUID(),
			})
		).jobIds as [string, string];
		await jobs.manual({
			jobId: writing,
			requestId: randomUUID(),
			result: { scenario: "s", facebook: "f", instagram: "i", visual: text },
		});
		const task = await jobs.claim("image", randomUUID(), token);
		if (task?.jobId !== drawing) throw Error("Illustration absente");
		expect(task.input.referenceIds).toEqual([defaultReference]);
		const bytes = await sharp({
			create: { width, height, channels: 3, background: "#00875f" },
		})
			.png()
			.toBuffer();
		await jobs.act(
			"image",
			drawing,
			"result",
			randomUUID(),
			task.leaseToken,
			bytes,
		);
		return jobs.status(drawing);
	}
	expect(await draw(1448, 1086)).toMatchObject({
		state: "failed",
		errorCode: "INVALID_PNG",
	});
	const done = await draw(1122, 1402);
	const { renderId } = done.result;
	expect((await studio.media.preview(renderId)).metadata).toMatchObject({
		width: 1080,
		height: 1350,
	});
	const prepared = await studio.posts.prepare({
		requestId: randomUUID(),
		campaignId,
		items: [{ imageJobId: done.jobId, renderId }],
	});
	expect(prepared.posts).toHaveLength(2);
	return campaignId;
}
