import { z } from "zod";
import { id } from "./index.js";
import { account } from "./posts.js";

const item = z.strictObject({
	postId: id,
	expectedVersion: z.int().positive(),
	approvalId: id,
});
const timed = item.extend({
	scheduledAt: z.iso
		.datetime({ offset: true, precision: 0 })
		.regex(/\+0[12]:00$/),
	timezone: z.literal("Europe/Paris"),
});
const base = z.strictObject({ requestId: id, campaignId: id });
export const schedule = base.extend({ items: z.array(timed).min(1).max(6) });
export const draft = base.extend({ items: z.array(item).min(1).max(6) });
export const delivery = z.strictObject({
	deliveryId: id,
	postId: id,
	versionId: id,
	status: z.string(),
	scheduledAt: z.string().nullable(),
	timezone: z.string(),
	remoteId: z.string().nullable(),
	errorCode: z.string().nullable(),
	simulation: z.boolean(),
});
export const payload = z.strictObject({
	mode: z.enum(["draft", "schedule"]),
	integrationId: z.string().min(1),
	destination: account,
	caption: z.string(),
	media: z.array(z.string().regex(/^[a-f0-9]{64}$/)).min(1),
	instant: z.string().nullable(),
});
export type Payload = z.infer<typeof payload>;
export type Request = z.infer<typeof schedule> | z.infer<typeof draft>;
