import { execFileSync } from "node:child_process";
import { lstat, readFile, writeFile } from "node:fs/promises";
import { z } from "zod";
import { maxBytes, sha } from "./archive.js";

async function run() {
	const [action, project, file] = z
		.tuple([
			z.enum(["backup", "restore"]),
			z.string().regex(/^[a-z0-9][a-z0-9_-]+$/),
			z.string().endsWith(".asterie"),
		])
		.parse(process.argv.slice(2));
	function compose(args: string[], input?: Buffer) {
		return execFileSync(
			"docker",
			[
				"compose",
				"-f",
				process.env.STUDIO_STACK === "infrastructure"
					? "deploy/infrastructure.yaml"
					: "deploy/compose.yaml",
				"--profile",
				"simulation",
				"--profile",
				"maintenance",
				"-p",
				project,
				...args,
			],
			{
				input,
				stdio: ["pipe", "pipe", "inherit"],
				maxBuffer: maxBytes,
				timeout: 120000,
				windowsHide: true,
			},
		);
	}
	const running = compose(["ps", "--services", "--status", "running"])
		.toString()
		.trim();
	if (running !== "postgres") throw Error("Seul PostgreSQL doit être démarré.");
	const command = ["run", "--rm", "--no-deps", "-T", "ops", action];
	if (action === "backup") {
		const bytes = compose(command);
		if (bytes.subarray(0, 8).toString() !== "ASTERIE1")
			throw Error("Format inconnu");
		await writeFile(file, bytes, { flag: "wx", mode: 0o600 });
		console.log("Archive créée. SHA-256", sha(bytes));
	} else {
		const stat = await lstat(file);
		if (!stat.isFile() || stat.size > maxBytes) throw Error("Fichier invalide");
		process.stdout.write(compose(command, await readFile(file)));
	}
}
run().catch(() => {
	console.error(
		"Opération refusée. Vérifiez le projet isolé, son état, le fichier .asterie et les secrets.",
	);
	process.exitCode = 1;
});
