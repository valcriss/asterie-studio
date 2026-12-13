import { z } from "zod";
import { id } from "./index.js";

const line = z
	.string()
	.trim()
	.min(1)
	.max(56)
	.regex(/^[\p{L}\p{N}\p{P}\p{Zs}€+&=]+$/u)
	.normalize();
export const lettering = z.strictObject({
	category: line,
	title: line,
	subtitle: line,
	signature: line,
	monthlyCents: z.int().min(0).max(999999).optional(),
});
export type Lettering = z.infer<typeof lettering>;
export const compose = lettering.extend({
	sourceId: id,
	brandVersionId: id,
	requestId: id,
});
export type Compose = z.infer<typeof compose>;
