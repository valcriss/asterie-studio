import { readFile, writeFile } from "node:fs/promises";
import sharp from "sharp";
import { renderPortrait } from "./portrait.js";

const dir = "examples/portrait/";
const { data, spec } = await renderPortrait(
	await readFile(`${dir}source.png`),
	{
		category: "LES ABONNEMENTS",
		title: "Vous les avez oubliés.",
		subtitle: "Eux, ils se souviennent de vous.",
		signature: "Atelier démo",
		monthlyCents: 999,
	},
);
await writeFile(`${dir}portrait.png`, data);
await sharp(data).resize(360).png().toFile(`${dir}mobile.png`);
await writeFile(`${dir}portrait.json`, `${JSON.stringify(spec, null, 2)}\n`);
