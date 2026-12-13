import { z } from "zod";
export const id = z.uuid().toLowerCase();
export const byBrand = z.strictObject({ brandId: id });
export const byCampaign = z.strictObject({ campaignId: id });
export const create = byBrand
	.extend({
		brief: z
			.string()
			.trim()
			.min(1)
			.max(4000)
			.regex(/^[^\0]+$/),
		startDate: z.iso.date(),
		endDate: z.iso.date(),
		destinationIds: z
			.array(id)
			.min(1)
			.max(2)
			.refine((ids) => new Set(ids).size === ids.length),
	})
	.refine((v) => v.startDate <= v.endDate && !v.startDate.startsWith("0000"));
export const assetImport = byBrand.extend({
	requestId: id,
	uploadId: id,
	kind: z.enum(["reference", "source", "logo"]),
});
export type ImportInput = z.infer<typeof assetImport>;
export const preview = z.strictObject({ assetId: id });
export const references = byBrand.extend({ cursor: id.optional() });
export const mutation = create.safeExtend({ requestId: id });
export type CampaignInput = z.infer<typeof create>;
