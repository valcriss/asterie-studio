import { z } from "zod";
import { create, id } from "./index.js";

import { copy, generation, incident, kind, lease } from "./jobs.js";

import { topic } from "./posts.js";

import { delivery } from "./schedule.js";

const schema = (value: z.ZodType) => z.toJSONSchema(value, { io: "input" });
const json = (value: z.ZodType) => ({
	"application/json": { schema: schema(value) },
});
const key = {
	name: "Idempotency-Key",
	in: "header",
	required: true,
	schema: schema(id),
};
const pathId = { name: "id", in: "path", required: true, schema: schema(id) };
const error = {
	description: "Erreur structurée",
	content: json(
		z.strictObject({
			code: z.string(),
			message: z.string(),
			requestId: id,
			retryable: z.boolean(),
		}),
	),
};
const success = (content: object) => ({ description: "Succès", content });
const live = {
	get: {
		security: [],
		responses: {
			200: success(json(z.strictObject({ status: z.literal("ok") }))),
			default: error,
		},
	},
};
const proof = {
	name: "X-Lease-Token",
	in: "header",
	required: true,
	schema: schema(lease),
};
const empty = { description: "Aucun contenu" };
const accepted = success(
	json(z.strictObject({ state: z.string(), errorCode: z.string().nullable() })),
);
const workerParams = [pathId, key, proof];
const png = { "image/png": { schema: { type: "string", format: "binary" } } };
const draft = { campaignId: id, status: z.literal("draft") };
export const openapi = {
	openapi: "3.1.0",
	info: { title: "Asterie Studio local", version: "0.2.0" },
	components: {
		securitySchemes: { bearer: { type: "http", scheme: "bearer" } },
	},
	security: [{ bearer: [] }],
	paths: {
		"/health/live": live,
		"/v1/campaigns/{id}/generate": {
			post: {
				parameters: [pathId, key],
				requestBody: { required: true, content: json(generation) },
				responses: {
					202: success(
						json(
							z.strictObject({
								jobIds: z.array(id),
								dependencies: z.array(
									z.strictObject({ jobId: id, prerequisiteId: id }),
								),
							}),
						),
					),
					default: error,
				},
			},
		},
		"/v1/jobs/{id}": {
			get: {
				parameters: [pathId],
				responses: {
					200: success(
						json(
							z.strictObject({
								jobId: id,
								campaignId: id,
								kind,
								state: z.string(),
								attempt: z.int(),
								prerequisiteId: id.nullable(),
								result: z
									.union([
										copy,
										z.strictObject({
											assetId: id,
											renderId: id.optional(),
										}),
									])
									.nullable(),
								errorCode: z.string().nullable(),
								enginePause: z.string().nullable(),
							}),
						),
					),
					default: error,
				},
			},
		},
		"/v1/worker/available": {
			get: {
				responses: {
					200: success(json(z.strictObject({ available: z.boolean() }))),
					default: error,
				},
			},
		},
		"/v1/worker/claim": {
			post: {
				parameters: [key],
				responses: {
					200: success(
						json(
							z.strictObject({
								jobId: id,
								kind,
								leaseToken: lease,
								input: z.object({
									position: z.int(),
									referenceIds: z.array(id),
									brief: z.string(),
									charter: z.string(),
									versionId: id,
								}),
								copy: copy.nullable(),
							}),
						),
					),
					204: empty,
					default: error,
				},
			},
		},
		"/v1/worker/jobs/{id}/heartbeat": {
			post: {
				parameters: workerParams,
				responses: { 204: empty, default: error },
			},
		},
		"/v1/worker/jobs/{id}/failure": {
			post: {
				parameters: workerParams,
				requestBody: { required: true, content: json(incident) },
				responses: { 202: accepted, default: error },
			},
		},
		"/v1/worker/jobs/{id}/result": {
			post: {
				parameters: workerParams,
				requestBody: {
					required: true,
					content: {
						...json(copy),
						"multipart/form-data": {
							schema: {
								type: "object",
								required: ["file"],
								properties: { file: { type: "string", format: "binary" } },
							},
						},
					},
				},
				responses: { 202: accepted, default: error },
			},
		},
		"/v1/worker/jobs/{id}/references/{assetId}": {
			get: {
				parameters: [pathId, proof, { ...pathId, name: "assetId" }],
				responses: { 200: success(png), default: error },
			},
		},
		"/health/ready": live,
		"/v1/campaigns": {
			post: {
				parameters: [key],
				requestBody: { required: true, content: json(create) },
				responses: {
					201: success(json(z.strictObject(draft))),
					default: error,
				},
			},
		},
		"/v1/campaigns/{id}": {
			get: {
				parameters: [pathId],
				responses: {
					200: success(
						json(
							z.strictObject({
								...create.shape,
								...draft,
								brandVersionId: id,
								topics: z.array(topic),
								deliveries: z.array(delivery),
							}),
						),
					),
					default: error,
				},
			},
		},
		"/v1/uploads": {
			post: {
				description: "Droit média requis. Un PNG de 5 Mio maximum.",
				parameters: [key],
				requestBody: {
					required: true,
					content: {
						"multipart/form-data": {
							schema: {
								type: "object",
								additionalProperties: false,
								required: ["file"],
								properties: { file: { type: "string", format: "binary" } },
							},
						},
					},
				},
				responses: {
					201: success(json(z.strictObject({ uploadId: id }))),
					default: error,
				},
			},
		},
		"/v1/assets/{id}": {
			get: {
				description: "Droit média requis.",
				parameters: [pathId],
				responses: {
					200: {
						...success({
							"image/png": { schema: { type: "string", format: "binary" } },
						}),
						headers: { "X-Content-SHA256": { schema: { type: "string" } } },
					},
					default: error,
				},
			},
		},
	},
};
