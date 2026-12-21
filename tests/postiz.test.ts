import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { expect, test } from "vitest";
import type { Payload } from "../packages/contracts/src/schedule.js";
import type { Studio } from "../packages/server/src/db.js";
import { slot } from "../packages/server/src/drafts.js";
import { postiz, toHtml, toText } from "../packages/server/src/postiz.js";
import { catalog, shapeTools } from "../packages/server/src/tools.js";
import { fakePostiz } from "./postiz.js";

const caption = "Été : 600 € & <vous> ?\n\nLigne « deux »";
const data: Payload = {
	mode: "draft",
	integrationId: "fb-1",
	destination: {
		destinationId: "11111111-1111-4111-8111-111111111111",
		network: "facebook",
		type: "page",
		accountId: "123",
		name: "Le Budget",
	},
	caption,
	media: ["a".repeat(64)],
	instant: null,
};

test("conserve les lignes et les caractères de la légende", () => {
	expect(toText(toHtml(caption))).toBe(caption);
});

test("connecteur Postiz : brouillon seul, refus et réponse perdue", async () => {
	const fake = await fakePostiz();
	const api = postiz(fake.url, "cle-de-test");
	try {
		expect(await api.matches(data)).toBe(true);
		expect(
			await api.matches({
				...data,
				destination: { ...data.destination, name: "Autre Page" },
			}),
		).toBe(false);
		await api.upload(Buffer.from("png"), data.media[0] ?? "");
		await expect(
			api.submit("id", { ...data, mode: "schedule" }),
		).rejects.toThrow("Créneau incohérent");
		expect(fake.state.created).toHaveLength(0);
		expect(await api.submit("id", data)).toMatchObject({
			id: "post-1",
			state: "draft",
			payload: data,
		});
		fake.state.mode = "reject";
		expect(await api.submit("id", data)).toBeNull();
		fake.state.mode = "lost";
		await expect(api.submit("id", data)).rejects.toThrow("504");
		// La publication créée malgré la réponse perdue se retrouve par son contenu.
		expect((await api.find("id", data, null)).length).toBe(2);
		fake.state.mode = "ok";
		const insta: Payload = {
			...data,
			integrationId: "ig-1",
			destination: {
				...data.destination,
				network: "instagram",
				type: "instagram_account",
				name: "lebudget",
			},
		};
		expect(await api.matches(insta)).toBe(true);
		expect(await api.matches({ ...insta, integrationId: "fb-1" })).toBe(false);
		await api.submit("id", insta);
		expect(fake.state.created.at(-1)).toMatchObject({
			type: "draft",
			posts: [{ settings: { __type: "instagram", post_type: "post" } }],
		});
		await expect(postiz(fake.url, "mauvaise").channels()).rejects.toThrow(
			"401",
		);
	} finally {
		await fake.close();
	}
});

test("créneaux de Paris : été, hiver, heure absente ou double", () => {
	const now = Date.parse("2026-12-01T00:00:00Z");
	expect(slot("2027-01-13T18:00", now)).toBe("2027-01-13T18:00:00+01:00");
	expect(slot("2027-07-13T18:00", now)).toBe("2027-07-13T18:00:00+02:00");
	// Passage à l'heure d'été : 02:30 n'existe pas. À l'automne elle existe deux fois.
	expect(() => slot("2027-03-28T02:30", now)).toThrow("refusé");
	expect(() => slot("2027-10-31T02:30", now)).toThrow("refusé");
	expect(slot("2027-10-31T02:30+01:00", now)).toBe("2027-10-31T02:30:00+01:00");
	expect(() => slot("2026-11-30T18:00", now)).toThrow("refusé");
	expect(() => slot("demain 18h", now)).toThrow("refusé");
});

test("programmation : met à jour le brouillon et relit la date", async () => {
	const fake = await fakePostiz();
	const api = postiz(fake.url, "cle-de-test");
	const timed: Payload = {
		...data,
		mode: "schedule",
		instant: "2027-01-13T17:00:00.000Z",
	};
	try {
		await api.upload(Buffer.from("png"), data.media[0] ?? "");
		await api.submit("id", data);
		const result = await api.submit("id", timed, "post-1");
		expect(result).toMatchObject({ id: "post-1", state: "scheduled" });
		expect(result?.payload).toEqual(timed);
		expect(fake.state.posts).toHaveLength(1);
		const [remote] = fake.state.posts;
		if (remote) remote.publishDate = "2027-01-14T17:00:00.000Z";
		const [moved] = await api.find("id", timed, "post-1");
		expect(moved?.payload.instant).toBe("2027-01-14T17:00:00.000Z");
	} finally {
		await fake.close();
	}
});

test("outils distants : programmer sans passer par l’approbation locale", async () => {
	const names = async (calendar?: Parameters<typeof catalog>[2]) => {
		const [left, right] = InMemoryTransport.createLinkedPair();
		const client = new Client({ name: "test", version: "1" });
		await catalog({} as Studio, { brandId: "b" }, calendar).connect(right);
		await client.connect(left);
		const list = (await client.listTools()).tools.map((t) => t.name);
		await client.close();
		return list;
	};
	const nothing = async () => null;
	const open = await names({
		publish: nothing,
		reschedule: nothing,
		unschedule: nothing,
	});
	expect(open).toContain("campaign_publish");
	expect(open).not.toContain("post_approve");
	expect(await names()).toContain("post_approve");
});

test("outils distants : description et annotations complètes", async () => {
	const nothing = async () => null;
	const [left, right] = InMemoryTransport.createLinkedPair();
	const client = new Client({ name: "test", version: "1" });
	await catalog(
		{} as Studio,
		{ brandId: "b" },
		{
			publish: nothing,
			reschedule: nothing,
			unschedule: nothing,
		},
	).connect(right);
	await client.connect(left);
	const { tools } = await client.listTools();
	await client.close();
	for (const t of tools) {
		expect(t.description?.length, t.name).toBeGreaterThan(10);
		expect(typeof t.annotations?.readOnlyHint, t.name).toBe("boolean");
		expect(typeof t.annotations?.destructiveHint, t.name).toBe("boolean");
		expect(typeof t.annotations?.openWorldHint, t.name).toBe("boolean");
	}
	const by = (n: string) => tools.find((t) => t.name === n)?.annotations;
	expect(by("campaign_get")?.readOnlyHint).toBe(true);
	expect(by("campaign_publish")?.destructiveHint).toBe(true);
});

test("variantes de diagnostic de tools/list", async () => {
	const [left, right] = InMemoryTransport.createLinkedPair();
	const client = new Client({ name: "test", version: "1" });
	const mcp = catalog({} as Studio, { brandId: "b" });
	shapeTools(mcp, { MCP_TOOLS_LIMIT: "1", MCP_TOOLS_CLEAN: "1" });
	await mcp.connect(right);
	await client.connect(left);
	const { tools } = await client.listTools();
	await client.close();
	expect(tools).toHaveLength(1);
	const text = JSON.stringify(tools[0]);
	for (const key of ["execution", "$schema", '"format"', '"pattern"'])
		expect(text).not.toContain(key);
});
