import { z } from "zod";
import { id } from "./index.js";
export const kind = z.enum(["text", "image"]);
export type Kind = z.infer<typeof kind>;
export const generation = z.strictObject({
	topicCount: z.int().min(1).max(3),
	referenceIds: z
		.array(id)
		.max(3)
		.refine((a) => new Set(a).size === a.length),
});
export const generate = generation.extend({ campaignId: id, requestId: id });
export const job = z.strictObject({ jobId: id });
const field = z
	.string()
	.trim()
	.min(1)
	.max(4000)
	.regex(/^[^\0]+$/);
export const copy = z.strictObject({
	scenario: field,
	facebook: field,
	instagram: field,
});
export const incident = z.strictObject({
	code: z.enum([
		"SESSION_EXPIRED",
		"QUOTA_EXHAUSTED",
		"INVALID_PNG",
		"AMBIGUOUS_PNG",
		"MISSING_PNG",
		"INVALID_TEXT",
		"NOT_STARTED",
		"UNKNOWN_RESULT",
	]),
});
export const manual = job.extend({
	requestId: id,
	result: z.union([copy, z.strictObject({ assetId: id })]),
});
export const resume = z.strictObject({ kind, requestId: id });
export const lease = z.string().regex(/^[a-f0-9]{64}$/);
