import { expect, test } from "vitest";
import type { Payload } from "../packages/contracts/src/schedule.js";
import { postiz, toHtml, toText } from "../packages/server/src/postiz.js";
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
		).rejects.toThrow("Brouillons uniquement");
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
