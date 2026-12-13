import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { request } from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { connect } from "./dist/packages/server/src/config.js";

const probe = (path) =>
	new Promise((resolve, reject) => {
		const req = request(
			{
				hostname: "127.0.0.1",
				port: 8080,
				path,
				headers: { Host: "studio.asterie.eu" },
			},
			(response) => {
				response.resume();
				resolve(response.statusCode);
			},
		);
		req.on("error", reject);
		req.end();
	});
assert.equal(await probe("/mcp"), 401);
assert.equal(await probe("/.well-known/oauth-protected-resource/mcp"), 200);
assert.equal(await probe("/v1/campaigns"), 404);
const { sql, studio } = await connect();
try {
	const brandId = process.env.BRAND_ID;
	const info = await studio.brand(brandId);
	assert.equal(info.destinations.length, 2);
	const { campaignId } = await studio.create(
		{
			brandId,
			brief: "Test Docker",
			startDate: "2027-01-01",
			endDate: "2027-01-02",
			destinationIds: info.destinations.map((d) => d.id),
		},
		randomUUID(),
	);
	const { jobIds } = await studio.jobs.generate({
		campaignId,
		requestId: randomUUID(),
		topicCount: 1,
		referenceIds: [],
	});
	for (let i = 0; i < 35; i++) {
		const job = await studio.jobs.status(jobIds[1]);
		if (job.state === "succeeded") {
			const { metadata } = await studio.media.preview(job.result.assetId);
			assert.equal(metadata.width, 1080);
			console.log("ok");
			break;
		}
		await delay(1000);
	}
	assert.equal((await studio.jobs.status(jobIds[1])).state, "succeeded");
} finally {
	await sql.end();
}
