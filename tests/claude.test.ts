import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { claudeWriter } from "../packages/workers/src/claude.js";
import { Incident } from "../packages/workers/src/process.js";
import { runOne } from "../packages/workers/src/simulate.js";

// Doublure du CLI : aucun compte réel. Le brief choisit la réponse.
const fake = `
let input = "";
process.stdin.on("data", (c) => (input += c)).on("end", () => {
  const brief = JSON.parse(input.split("\\n").at(-1)).brief;
  const reply = (value) => console.log(JSON.stringify(value));
  const text = JSON.stringify({ args: process.argv.slice(2), key: process.env.ANTHROPIC_API_KEY ?? null });
  if (brief === "ok") reply({ is_error: false, structured_output: { scenario: text, facebook: "limit 401", instagram: "b", visual: { title: "60 €", highlight: "ou 15 € ?", tagline: "Quatre semaines." } } });
  if (brief === "plain") reply({ is_error: false, structured_output: { scenario: "a", facebook: "b", instagram: "c" } });
  if (brief === "session") reply({ is_error: true, result: "Not logged in · Please run /login" });
  if (brief === "quota") reply({ is_error: true, result: "You've hit your usage limit" });
  if (brief === "invalid") reply({ is_error: false, structured_output: { facebook: "a" } });
  if (brief === "garbage") console.log("pas du JSON");
  if (brief === "slow") setInterval(() => {}, 1000);
});
`;
let folder: string;
let command: string[];
beforeAll(async () => {
	folder = await mkdtemp(join(tmpdir(), "fake-claude-"));
	const script = join(folder, "claude.cjs");
	await writeFile(script, fake);
	command = [process.execPath, script];
});
afterAll(() => rm(folder, { recursive: true, force: true }));

const task = (brief: string) => ({ brief, charter: "Charte", position: 1 });
const signal = () => new AbortController().signal;

test("rédaction sans outils, sans MCP et sans clé facturée", async () => {
	process.env.ANTHROPIC_API_KEY = "fictive";
	try {
		const result = await claudeWriter({ command })(task("ok"), signal());
		const seen = JSON.parse(result.scenario);
		expect(seen.key).toBeNull();
		expect(seen.args.slice(0, 3)).toEqual(["-p", "--tools", ""]);
		expect(seen.args).toContain("--strict-mcp-config");
		expect(result.facebook).toBe("limit 401");
		expect(result.visual?.title).toBe("60 €");
	} finally {
		delete process.env.ANTHROPIC_API_KEY;
	}
});
test.each([
	["session", "SESSION_EXPIRED"],
	["quota", "QUOTA_EXHAUSTED"],
	["invalid", "INVALID_TEXT"],
	["plain", "INVALID_TEXT"],
	["garbage", "UNKNOWN_RESULT"],
	["slow", "UNKNOWN_RESULT"],
])("incident %s", async (brief, code) => {
	const write = claudeWriter({ command, timeoutMs: 1500 });
	await expect(write(task(brief), signal())).rejects.toEqual(
		new Incident(code as Incident["code"]),
	);
});
test("exécutable absent : rien n’a été lancé", async () => {
	const write = claudeWriter({ command: [join(folder, "absent")] });
	await expect(write(task("ok"), signal())).rejects.toMatchObject({
		code: "NOT_STARTED",
	});
});
test("le worker signale l’incident au serveur sans envoyer de résultat", async () => {
	const calls: [string, string][] = [];
	const server = createServer((req, res) => {
		let body = "";
		req.on("data", (c) => {
			body += c;
		});
		req.on("end", () => {
			calls.push([req.url ?? "", body]);
			res.setHeader("Content-Type", "application/json");
			res.end(
				JSON.stringify({
					jobId: "11111111-1111-4111-8111-111111111111",
					kind: "text",
					leaseToken: "a".repeat(64),
					input: task("quota"),
				}),
			);
		});
	});
	await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
	try {
		const { port } = server.address() as AddressInfo;
		const write = claudeWriter({ command });
		expect(
			await runOne(port, "t".repeat(32), "127.0.0.1", { text: write }),
		).toBe(true);
		expect(calls.map(([url]) => url.split("/").at(-1))).toEqual([
			"claim",
			"failure",
		]);
		expect(JSON.parse(calls[1]?.[1] ?? "{}")).toEqual({
			code: "QUOTA_EXHAUSTED",
		});
	} finally {
		server.close();
	}
});
