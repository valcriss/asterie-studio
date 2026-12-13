import { readFile } from "node:fs/promises";
import { z } from "zod";
export async function secret(file: string) {
	return z
		.string()
		.regex(/^[0-9a-f]{64}$/)
		.parse((await readFile(file, "utf8")).trim());
}
export async function databaseUrl() {
	const file = process.env.STUDIO_DB_PASSWORD_FILE;
	const name = z
		.enum(["studio_test", "asterie_studio"])
		.parse(process.env.STUDIO_DATABASE ?? "studio_test");
	return file
		? `postgres://studio:${await secret(file)}@postgres:5432/${name}`
		: process.env.DATABASE_URL;
}
