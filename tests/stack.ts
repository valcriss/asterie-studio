import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const secrets = await mkdtemp(join(tmpdir(), "studio-stack-"));
const project = `studio_test_${randomBytes(8).toString("hex")}`;
const edge = `${project}_edge`;
const social = `${project}_social`;
const env = {
	...process.env,
	STUDIO_IMAGE: "asterie-studio:local",
	STUDIO_OPS_IMAGE: "asterie-ops:local",
	TEXT_WORKER_IMAGE: "asterie-studio:local",
	IMAGE_WORKER_IMAGE: "asterie-studio:local",
	STUDIO_EDGE: edge,
	STUDIO_SOCIAL: social,
	STUDIO_SECRETS_DIR: secrets,
	BRAND_ID: randomUUID(),
	PRINCIPAL_ID: randomUUID(),
	MCP_SUBJECT: "fixture",
	MCP_CLIENT_ID: "test-client",
};
function compose(args: string[], input?: Buffer) {
	return execFileSync(
		"docker",
		["compose", "-f", "deploy/infrastructure.yaml", "-p", project, ...args],
		{
			env,
			input,
			stdio: ["pipe", "pipe", "inherit"],
			timeout: 120000,
			windowsHide: true,
		},
	);
}
try {
	for (const name of [
		"admin_password",
		"studio_password",
		"backup_key",
		"image_token",
		"text_token",
	])
		await writeFile(join(secrets, name), randomBytes(32).toString("hex"), {
			mode: 0o644,
		});
	// Infrastructure ne déduit les identifiants GHCR que des expressions reconnues.
	const template = await readFile("deploy/infrastructure.yaml", "utf8");
	for (const [name, count] of [
		["STUDIO_IMAGE", 3],
		["STUDIO_OPS_IMAGE", 1],
	] as const) {
		assert.equal(template.split(`image: "\${${name}}"`).length - 1, count);
	}
	const studio = compose(["config", "--format", "json"]);
	const postiz = readPostizConfig();
	for (const [config, names] of [
		[studio, ["postgres"]],
		[postiz, ["postiz-db", "temporal-db"]],
	] as const) {
		const { services } = JSON.parse(config.toString());
		for (const name of names) {
			assert.match(
				services[name].healthcheck.start_period,
				/^(10m(0s)?|600s)$/,
			);
			assert.match(services[name].stop_grace_period, /^(10m(0s)?|600s)$/);
			assert.equal(services[name].environment.PGCTLTIMEOUT, "600");
		}
	}
	function readPostizConfig() {
		return execFileSync(
			"docker",
			["compose", "-f", "deploy/postiz.yaml", "config", "--format", "json"],
			{
				env: {
					...env,
					POSTIZ_IMAGE: "fixture/postiz:test",
					POSTIZ_REDIS_IMAGE: "redis:7.2",
					TEMPORAL_DB_IMAGE: "postgres:16",
					TEMPORAL_IMAGE: "temporalio/auto-setup:1.28.1",
					TEMPORAL_SEARCH_IMAGE: "elasticsearch:7.17.27",
					POSTIZ_DB_PASSWORD: randomBytes(32).toString("hex"),
					TEMPORAL_DB_PASSWORD: randomBytes(32).toString("hex"),
					POSTIZ_JWT_SECRET: randomBytes(32).toString("hex"),
				},
				windowsHide: true,
			},
		);
	}
	for (const network of [edge, social])
		execFileSync("docker", ["network", "create", "--internal", network], {
			windowsHide: true,
		});
	try {
		compose(["up", "--pull", "never", "--wait", "--wait-timeout", "60", "-d"]);
		const result = compose(
			["exec", "-T", "studio-mcp", "node", "--input-type=module"],
			await readFile("tests/stack-probe.mjs"),
		);
		assert.equal(result.toString().trim(), "ok");
		console.log("Stack Studio isolée vérifiée avec deux workers simulés.");
	} finally {
		try {
			compose(["down", "--volumes"]);
		} finally {
			execFileSync("docker", ["network", "rm", edge, social], {
				windowsHide: true,
			});
		}
	}
} finally {
	await rm(secrets, { recursive: true, force: true });
}
