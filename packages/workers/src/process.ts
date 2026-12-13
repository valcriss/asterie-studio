import { spawn } from "node:child_process";
import type { z } from "zod";
import type { incident } from "../../contracts/src/jobs.js";

export class Incident extends Error {
	constructor(readonly code: z.infer<typeof incident>["code"]) {
		super(code);
	}
}

const limit = 1024 * 1024;
const common = ["PATH", "HOME", "USERPROFILE", "SystemRoot", "LANG"];

// Lance un CLI sans shell, avec un environnement réduit et des sorties bornées.
export function run({
	command,
	args,
	cwd,
	input,
	signal,
	keep,
	extra = {},
}: {
	command: string[];
	args: string[];
	cwd: string;
	input: string;
	signal: AbortSignal;
	keep: string[];
	extra?: Record<string, string>;
}) {
	const [bin = "", ...prefix] = command;
	const env: NodeJS.ProcessEnv = { ...extra };
	for (const name of common.concat(keep))
		if (process.env[name] !== undefined) env[name] = process.env[name];
	return new Promise<{ stdout: string; stderr: string }>((resolve, reject) => {
		const child = spawn(bin, [...prefix, ...args], {
			cwd,
			env,
			windowsHide: true,
		});
		let stdout = "";
		let stderr = "";
		let started = false;
		const stop = () => child.kill("SIGKILL");
		signal.addEventListener("abort", stop, { once: true });
		child.once("spawn", () => {
			started = true;
			if (signal.aborted) stop();
		});
		child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
			stdout += chunk;
			if (stdout.length > limit) stop();
		});
		child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
			stderr = (stderr + chunk).slice(-4096);
		});
		child.stdin.on("error", () => {});
		child.stdin.end(input);
		child.once("error", () => {
			signal.removeEventListener("abort", stop);
			reject(new Incident(started ? "UNKNOWN_RESULT" : "NOT_STARTED"));
		});
		child.once("close", () => {
			signal.removeEventListener("abort", stop);
			if (signal.aborted || stdout.length > limit)
				reject(new Incident("UNKNOWN_RESULT"));
			else resolve({ stdout, stderr });
		});
	});
}
