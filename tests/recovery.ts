import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { maxBytes, unseal } from "../packages/server/src/ops/archive.js";

const secrets = await mkdtemp(join(tmpdir(), "asterie-ops-"));
const key = randomBytes(32);
const suffix = randomBytes(8).toString("hex");
const source = `as_source_${suffix}`,
	target = `as_restore_${suffix}`;
function docker(args: string[], input?: Buffer) {
	return execFileSync("docker", args, {
		env: { ...process.env, STUDIO_SECRETS_DIR: secrets },
		input,
		stdio: ["pipe", "pipe", "pipe"],
		maxBuffer: maxBytes,
		timeout: 120000,
		windowsHide: true,
	});
}
function compose(project: string, args: string[], input?: Buffer) {
	return docker(
		[
			"compose",
			"--profile",
			"simulation",
			"--profile",
			"maintenance",
			"-p",
			project,
			"-f",
			"deploy/compose.yaml",
			...args,
		],
		input,
	);
}
function ops(project: string, action: string, input?: Buffer) {
	return compose(
		project,
		["run", "--rm", "--no-deps", "-T", "ops", action],
		input,
	);
}
function checkIsolation(project: string) {
	const ids = compose(project, ["ps", "-q"]).toString().trim().split(/\s+/);
	assert.equal(ids.length, 2);
	for (const id of ids) {
		const state = JSON.parse(
			docker([
				"inspect",
				"--format",
				"{{json .State.Health.Status}}",
				id,
			]).toString(),
		);
		assert.equal(state, "healthy");
		const bindings = docker([
			"inspect",
			"--format",
			"{{json .HostConfig.PortBindings}}",
			id,
		])
			.toString()
			.trim();
		assert.ok(["null", "{}"].includes(bindings));
		const networks = JSON.parse(
			docker([
				"inspect",
				"--format",
				"{{json .NetworkSettings.Networks}}",
				id,
			]).toString(),
		);
		assert.deepEqual(Object.keys(networks), [`${project}_private`]);
	}
	assert.equal(
		docker([
			"network",
			"inspect",
			"--format",
			"{{.Internal}}",
			`${project}_private`,
		])
			.toString()
			.trim(),
		"true",
	);
}
try {
	for (const name of [
		"studio_password",
		"admin_password",
		"http_token",
		"backup_key",
	]) {
		await writeFile(
			join(secrets, name),
			(name === "backup_key" ? key : randomBytes(32)).toString("hex"),
			{ mode: 0o644 },
		);
	}
	for (const project of [source, target])
		compose(project, ["up", "-d", "--wait", "postgres"]);
	console.log("Initialisation des données fictives");
	const initial = JSON.parse(ops(source, "seed").toString());
	assert.equal(initial.campaigns, 1);
	assert.equal(initial.posts, 1);
	assert.equal(initial.media, 2);
	assert.equal(initial.simulatedCalendar, 0);
	const start = (project: string) => {
		compose(project, ["up", "-d", "--no-build", "--wait", "server"]);
		checkIsolation(project);
	};
	start(source);
	compose(source, ["stop", "server"]);
	console.log("Sauvegarde chiffrée et vérification du manifeste");
	const archive = join(secrets, "test.asterie");
	const local = (action: string, project: string) =>
		execFileSync(
			process.execPath,
			["dist/packages/server/src/ops/local.js", action, project, archive],
			{
				env: { ...process.env, STUDIO_SECRETS_DIR: secrets },
				windowsHide: true,
				stdio: "pipe",
			},
		);
	local("backup", source);
	const bytes = await readFile(archive);
	const snapshot = unseal(bytes, key);
	assert.equal(snapshot.files.length, 2);
	assert.throws(() => unseal(bytes, randomBytes(32)));
	assert.throws(() => unseal(bytes.subarray(0, bytes.length - 1), key));
	const corrupt = Buffer.from(bytes);
	corrupt[40] = (corrupt[40] ?? 0) ^ 1;
	assert.throws(() => ops(target, "restore", corrupt));
	console.log("Restauration à blanc");
	const restored = JSON.parse(local("restore", target).toString());
	assert.deepEqual(restored, initial);
	assert.throws(() => ops(target, "restore", bytes));
	start(target);
	assert.deepEqual(JSON.parse(ops(target, "check").toString()), initial);
	compose(target, ["stop", "server"]);
	start(source);
	assert.deepEqual(JSON.parse(ops(source, "check").toString()), initial);
	console.log("T15 réussi. Retour sur la source vérifié.", initial);
} catch (error) {
	if (error && typeof error === "object" && "stderr" in error)
		console.error(String(error.stderr).slice(-1200));
	throw new Error(String(error).slice(-360));
} finally {
	try {
		compose(target, ["down", "--volumes"]);
	} finally {
		try {
			compose(source, ["down", "--volumes"]);
		} finally {
			await rm(secrets, { recursive: true, force: true });
		}
	}
}
