import { z } from "zod";
import { byBrand, byCampaign, id } from "./index.js";
export const history = byBrand.extend({ cursor: id.optional() });
export const prepare = byCampaign.extend({
	requestId: id,
	items: z
		.array(z.strictObject({ imageJobId: id, renderId: id }))
		.min(1)
		.max(3),
});
const target = z.strictObject({
	postId: id,
	expectedVersion: z.int().positive(),
});
export const approval = target.extend({
	contentHash: z.string().regex(/^[0-9a-f]{64}$/),
	requestId: id,
});
export const update = target
	.extend({
		requestId: id,
		caption: z
			.string()
			.max(4000)
			.regex(/^[^\0]+$/)
			.refine((v) => !!v.trim())
			.optional(),
		assetIds: z
			.array(id)
			.min(1)
			.max(10)
			.refine((a) => new Set(a).size === a.length)
			.optional(),
	})
	.refine((v) => v.caption !== undefined || v.assetIds !== undefined);
export type Prepare = z.infer<typeof prepare>;
export type Update = z.infer<typeof update>;
export type Approval = z.infer<typeof approval>;
export const account = z
	.strictObject({
		destinationId: id,
		network: z.enum(["facebook", "instagram"]),
		type: z.enum(["page", "instagram_account"]),
		accountId: z.string().trim().min(1),
		name: z.string().trim().min(1),
	})
	.refine((d) =>
		d.network === "facebook"
			? d.type === "page"
			: d.type === "instagram_account",
	);
export const topic = z.strictObject({
	topicId: id,
	position: z.int(),
	angle: z.string(),
	posts: z.array(
		z.strictObject({
			postId: id,
			version: z.int(),
			versionId: id,
			caption: z.string(),
			destination: account,
			contentHash: z.string(),
			assetIds: z.array(id),
			approvalId: id.nullable(),
			approvedAt: z.string().nullable(),
		}),
	),
});
