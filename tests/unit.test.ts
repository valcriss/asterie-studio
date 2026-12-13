import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import { mutation } from "../packages/contracts/src/index.js";
import { app } from "../packages/server/src/app.js";

test("T01 contrôle de vie sans configuration", async () => {
	const server = app();
	expect((await server.inject("/health/live")).statusCode).toBe(200);
	expect((await server.inject("/health/ready")).statusCode).toBe(503);
	await server.close();
});
test("contrat strict et période inclusive", () => {
	const input = {
		requestId: randomUUID(),
		brandId: randomUUID(),
		brief: "Canapé",
		startDate: "2027-01-10",
		endDate: "2027-01-10",
		destinationIds: [randomUUID()],
	};
	expect(mutation.parse(input)).toEqual(input);
	for (const change of [
		{ approve: true },
		{ brief: " " },
		{ endDate: "2027-01-09" },
		{ destinationIds: input.destinationIds.concat(input.destinationIds) },
	])
		expect(mutation.safeParse({ ...input, ...change }).success).toBe(false);
});

import { readFile } from "node:fs/promises";
import { openapi } from "../packages/contracts/src/openapi.js";

test("OpenAPI publié à jour", async () => {
	expect(JSON.parse(await readFile("docs/openapi.json", "utf8"))).toEqual(
		openapi,
	);
});

import sharp from "sharp";
import {
	LayoutError,
	renderPortrait,
	sha,
} from "../packages/renderer/src/portrait.js";

test("P6 portrait reproductible, logo, accents et montant exact", async () => {
	const source = await sharp({
		create: { width: 50, height: 80, channels: 3, background: "red" },
	})
		.png()
		.toBuffer();
	const text = {
		category: "Été",
		title: "Café & thé",
		subtitle: "Où êtes-vous ?",
		signature: "Démo",
		monthlyCents: 5,
	};
	const a = await renderPortrait(source, text, source);
	const b = await renderPortrait(source, text, source);
	expect(a.spec.outputSha256).toEqual(sha(b.data));
	expect(a.spec.logoSha256).toEqual(sha(source));
	expect(a.spec.amount).toBe("0,05 € / mois");
	const pixel = await sharp(a.data)
		.extract({ left: 107, top: 1260, width: 1, height: 1 })
		.removeAlpha()
		.raw()
		.toBuffer();
	expect([...pixel]).toEqual([255, 0, 0]);
	await expect(
		renderPortrait(source, { ...text, title: "W".repeat(50) }),
	).rejects.toBeInstanceOf(LayoutError);
	await expect(
		renderPortrait(source, { ...text, title: "<script>" }),
	).rejects.toThrow();
});

import { instant } from "../packages/server/src/deliveries.js";

test("T13 heures de Paris, printemps, automne et passé", () => {
	const now = Date.parse("2027-01-01T00:00:00Z");
	for (const value of [
		"2026-12-31T12:00:00+01:00",
		"2027-03-28T02:30:00+01:00",
		"2027-03-28T02:30:00+02:00",
		"2027-07-14T14:00:00+01:00",
	])
		expect(() => instant(value, now)).toThrow();
	expect(instant("2027-10-31T02:30:00+02:00", now)).toBe(
		"2027-10-31T00:30:00.000Z",
	);
	expect(instant("2027-10-31T02:30:00+01:00", now)).toBe(
		"2027-10-31T01:30:00.000Z",
	);
});
