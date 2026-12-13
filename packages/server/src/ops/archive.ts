import {
	createCipheriv,
	createDecipheriv,
	createHash,
	randomBytes,
} from "node:crypto";
import { z } from "zod";
import { id } from "../../../contracts/src/index.js";

const magic = Buffer.from("ASTERIE1");
export const maxBytes = 96 * 1024 * 1024;
export const sha = (bytes: Buffer | string) =>
	createHash("sha256").update(bytes).digest("hex");
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const blob = z.strictObject({ bytes: z.base64(), sha256: hash });
const snapshot = z.strictObject({
	createdAt: z.iso.datetime(),
	tables: z.array(
		z.strictObject({ name: z.string(), rows: z.int(), digest: hash }),
	),
	database: blob,
	files: z.array(blob.extend({ id })),
});
export type Snapshot = z.infer<typeof snapshot>;
export function pack(data: Buffer) {
	return { bytes: data.toString("base64"), sha256: sha(data) };
}
export function seal(input: Snapshot, key: Buffer) {
	const data = Buffer.from(JSON.stringify(input));
	if (data.length + 36 > maxBytes) throw Error("Archive trop volumineuse");
	const iv = randomBytes(12);
	const cipher = createCipheriv("aes-256-gcm", key, iv);
	cipher.setAAD(magic);
	const body = Buffer.concat([cipher.update(data), cipher.final()]);
	return Buffer.concat([magic, iv, cipher.getAuthTag(), body]);
}
export function unseal(bytes: Buffer, key: Buffer) {
	if (
		bytes.length > maxBytes ||
		bytes.length < 36 ||
		!bytes.subarray(0, 8).equals(magic)
	)
		throw Error("Format invalide");
	const decipher = createDecipheriv("aes-256-gcm", key, bytes.subarray(8, 20));
	decipher.setAAD(magic);
	decipher.setAuthTag(bytes.subarray(20, 36));
	const data = Buffer.concat([
		decipher.update(bytes.subarray(36)),
		decipher.final(),
	]);
	const result = snapshot.parse(JSON.parse(data.toString("utf8")));
	for (const blob of [result.database, ...result.files]) {
		if (sha(Buffer.from(blob.bytes, "base64")) !== blob.sha256)
			throw Error("Empreinte invalide");
	}
	return result;
}
