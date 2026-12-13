import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import opentype from "opentype.js";
import sharp from "sharp";
import { type Lettering, lettering } from "../../contracts/src/portrait.js";

const fontData = readFileSync(
	createRequire(import.meta.url).resolve(
		"@fontsource/nunito/files/nunito-latin-900-normal.woff",
	),
);
const font = opentype.parse(Uint8Array.from(fontData).buffer);
export const sha = (bytes: Buffer) =>
	createHash("sha256").update(bytes).digest("hex");
export const template = {
	version: "portrait-v1",
	width: 1080,
	height: 1350,
	font: "Nunito 900 latin",
	fontSha256: sha(fontData),
	sharp: sharp.versions.sharp,
	vips: sharp.versions.vips,
};
const cream = "#fff8e9",
	navy = "#102e3c",
	green = "#00684e",
	mint = "#99f0c2";
export class LayoutError extends Error {}
function line(
	text: string,
	x: number,
	y: number,
	width: number,
	max: number,
	min: number,
	color: string,
) {
	for (const char of text)
		if (!font.charToGlyphIndex(char))
			throw new LayoutError("Caractère absent de la police");
	const size = Math.min(max, width / font.getAdvanceWidth(text, 1));
	if (size < min) throw new LayoutError("Texte trop long pour rester lisible");
	const path = font.getPath(text, 0, 0, size);
	const box = path.getBoundingBox();
	if (box.x2 - box.x1 > width + 2) throw new LayoutError("Texte trop large");
	const dx = x - (box.x1 + box.x2) / 2,
		dy = y - (box.y1 + box.y2) / 2;
	return `<path fill="${color}" transform="translate(${dx} ${dy})" d="${path.toPathData(2)}"/>`;
}
export async function renderPortrait(
	source: Buffer,
	values: Lettering,
	logo?: Buffer,
) {
	const text = lettering.parse(values);
	const cents = text.monthlyCents;
	const amount =
		cents === undefined
			? null
			: `${Math.floor(cents / 100)},${String(cents % 100).padStart(2, "0")} € / mois`;
	const artwork = await sharp(source)
		.resize(1080, 810, { fit: "contain", background: cream })
		.png()
		.toBuffer();
	const mark = logo
		? await sharp(logo)
				.resize(100, 100, { fit: "contain", background: "#00000000" })
				.png()
				.toBuffer()
		: undefined;
	const frame =
		Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1350">
 <rect width="1080" height="1350" fill="${cream}"/>
 <path stroke="${green}" stroke-width="3" d="M66 70H261M819 70H1014"/>
 ${line(text.category, 540, 70, 512, 35, 30, green)}
 ${line(text.title, 540, 173, 970, 98, 63, navy)}
 ${line(text.subtitle, 540, 278, 970, 68, 46, green)}
 <rect y="1170" width="1080" height="180" fill="${navy}"/>
 ${mark ? "" : `<g transform="translate(107 1260)" fill="${mint}">${Array.from({ length: 8 }, (_, i) => `<ellipse cy="-23" rx="13" ry="25" transform="rotate(${i * 45})"/>`).join("")}<circle r="13" fill="${navy}"/></g>`}
 ${line(text.signature, amount ? 376 : 588, 1260, amount ? 400 : 820, 57, 38, cream)}
 ${amount ? `<rect x="617" y="1210" width="405" height="100" rx="50" fill="${mint}"/>${line(amount, 819, 1260, 350, 48, 36, navy)}` : ""}
 </svg>`);
	const data = await sharp(frame)
		.composite([
			{ input: artwork, top: 360, left: 0 },
			...(mark ? [{ input: mark, top: 1210, left: 57 }] : []),
		])
		.png()
		.toBuffer();
	return {
		data,
		spec: {
			...template,
			text,
			amount,
			sourceSha256: sha(source),
			logoSha256: logo ? sha(logo) : null,
			outputSha256: sha(data),
		},
	};
}
