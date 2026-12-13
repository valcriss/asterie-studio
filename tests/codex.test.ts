import {
	access,
	mkdir,
	mkdtemp,
	readFile,
	rm,
	utimes,
	writeFile,
} from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { codexIllustrator } from "../packages/workers/src/codex.js";
import { Incident } from "../packages/workers/src/process.js";
import { runOne } from "../packages/workers/src/simulate.js";

const png = Buffer.from("89504e470d0a1a0a00", "hex");
// Doublure du CLI : aucun compte réel. Le brief choisit la réponse.
const fake = `
const fs = require("fs"), path = require("path");
let input = "";
process.stdin.on("data", (c) => (input += c)).on("end", () => {
  const { brief, scenario } = JSON.parse(input.split("\\n").at(-1));
  const emit = (event) => console.log(JSON.stringify(event));
  const id = "01a27173-89f8-78f1-b1e5-fd2900a4727a".replace("01a27173", Buffer.from(brief.padEnd(4).slice(0, 4)).toString("hex"));
  emit({ type: "thread.started", thread_id: brief === "evasion" ? "../.." : id });
  if (brief === "session") return console.error("Error: Not logged in. Run \`codex login\`.");
  if (brief === "quota") return emit({ type: "turn.failed", error: { message: "You've hit your usage limit." } });
  const folder = path.join(process.env.CODEX_HOME, "generated_images", id);
  const bytes = Buffer.from(brief === "text" ? "00" : "${png.toString("hex")}", "hex");
  if (brief !== "none") {
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, "a.png"), bytes);
    if (brief === "two") fs.writeFileSync(path.join(folder, "b.png"), bytes);
  }
  if (brief === "args") fs.writeFileSync(path.join(process.env.CODEX_HOME, "args.json"), JSON.stringify({ args: process.argv.slice(2), key: process.env.OPENAI_API_KEY ?? null, scenario, input }));
  emit({ type: "turn.completed" });
});
`;
let folder: string;
let command: string[];
let previous: string | undefined;
beforeAll(async () => {
	folder = await mkdtemp(join(tmpdir(), "fake-codex-"));
	const script = join(folder, "codex.cjs");
	await writeFile(script, fake);
	command = [process.execPath, script];
	previous = process.env.CODEX_HOME;
	process.env.CODEX_HOME = folder;
});
afterAll(async () => {
	if (previous === undefined) delete process.env.CODEX_HOME;
	else process.env.CODEX_HOME = previous;
	await rm(folder, { recursive: true, force: true });
});

const scene = (brief: string) => ({ brief, charter: "C", scenario: "Salon" });
const signal = () => new AbortController().signal;
const draw = () => codexIllustrator({ command, home: folder });

test("image propre à l’exécution, extensions et shell désactivés", async () => {
	process.env.OPENAI_API_KEY = "fictive";
	try {
		const bytes = await draw()(scene("args"), [png], signal());
		expect(Buffer.from(bytes)).toEqual(png);
		const seen = JSON.parse(await readFile(join(folder, "args.json"), "utf8"));
		expect(seen.key).toBeNull();
		// La zone illustrée du gabarit est en paysage et le titre reste hors image.
		expect(seen.input).toContain("Format paysage 4:3");
		expect(seen.input).not.toContain("pour un titre");
		const before = seen.args.slice(0, seen.args.indexOf("exec"));
		for (const feature of ["apps", "plugins", "remote_plugin", "shell_tool"])
			expect(before).toContain(feature);
		expect(
			seen.args.some((a: string) => a.startsWith("--image=")),
		).toBeTruthy();
	} finally {
		delete process.env.OPENAI_API_KEY;
	}
});
test("avec des textes, la consigne demande le visuel complet en 4:5", async () => {
	const visual = { title: "60 €", highlight: "ou 15 € ?", tagline: "Une." };
	await draw()({ ...scene("args"), visual }, [], signal());
	const seen = JSON.parse(await readFile(join(folder, "args.json"), "utf8"));
	expect(seen.input).toContain("portrait 4:5");
	expect(seen.input).not.toContain("aucun texte ni logo");
	expect(JSON.parse(seen.input.split("\n").at(-1)).textes).toEqual(visual);
});
test("les PNG natifs de plus de sept jours sont purgés", async () => {
	const old = join(folder, "generated_images", "ancien");
	await mkdir(old, { recursive: true });
	const past = new Date(Date.now() - 8 * 86400000);
	await utimes(old, past, past);
	await draw()(scene("kept"), [], signal());
	await expect(access(old)).rejects.toThrow();
});
test.each([
	["session", "SESSION_EXPIRED"],
	["quota", "QUOTA_EXHAUSTED"],
	["none", "MISSING_PNG"],
	["two", "AMBIGUOUS_PNG"],
	["text", "INVALID_PNG"],
	["evasion", "UNKNOWN_RESULT"],
])("incident %s", async (brief, code) => {
	await expect(draw()(scene(brief), [], signal())).rejects.toEqual(
		new Incident(code as Incident["code"]),
	);
});
test("le worker transmet références et scénario puis dépose le PNG", async () => {
	const calls: string[] = [];
	const server = createServer((req, res) => {
		const route = (req.url ?? "").split("/").slice(5).join("/") || "claim";
		calls.push(route);
		req.resume().on("end", () => {
			if (route.startsWith("references")) return res.end(png);
			res.setHeader("Content-Type", "application/json");
			if (route === "result") return res.end('{"state":"succeeded"}');
			res.end(
				JSON.stringify({
					jobId: "11111111-1111-4111-8111-111111111111",
					kind: "image",
					leaseToken: "a".repeat(64),
					input: {
						position: 1,
						brief: "args",
						charter: "C",
						referenceIds: ["22222222-2222-4222-8222-222222222222"],
					},
					copy: { scenario: "Cuisine", facebook: "a", instagram: "b" },
				}),
			);
		});
	});
	await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
	try {
		const { port } = server.address() as AddressInfo;
		const done = await runOne(port, "t".repeat(32), "127.0.0.1", {
			image: draw(),
		});
		expect(done).toBe(true);
		expect(calls).toEqual([
			"claim",
			expect.stringContaining("references/"),
			"result",
		]);
	} finally {
		server.close();
	}
});
