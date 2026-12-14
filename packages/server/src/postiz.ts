import { z } from "zod";
import type { Payload } from "../../contracts/src/schedule.js";
import type { Calendar, RemotePost } from "./deliveries.js";

const channel = z.object({
	id: z.string().min(1),
	name: z.string(),
	identifier: z.string(),
	disabled: z.boolean(),
});
const uploaded = z.object({ id: z.string().min(1), path: z.url() });
const created = z
	.array(z.object({ postId: z.string().min(1), integration: z.string() }))
	.length(1);
const listed = z.object({
	posts: z.array(
		z.object({
			id: z.string().min(1),
			content: z.string(),
			state: z.string(),
			integration: z.object({ id: z.string() }),
		}),
	),
});
const states: Record<string, RemotePost["state"]> = {
	DRAFT: "draft",
	QUEUE: "scheduled",
	PUBLISHED: "published",
};
const day = 86_400_000;
// Type de destination attendu et réglages exigés par Postiz pour chaque réseau.
export const networks = {
	facebook: { type: "page", settings: { __type: "facebook" } },
	instagram: {
		type: "instagram_account",
		settings: { __type: "instagram", post_type: "post" },
	},
} as const;

// Une ligne par paragraphe, forme que Postiz reconvertit en texte à la diffusion.
export function toHtml(caption: string) {
	return caption
		.replaceAll("\r\n", "\n")
		.split("\n")
		.map(
			(line) =>
				`<p>${line.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")}</p>`,
		)
		.join("");
}
export function toText(content: string) {
	return content
		.replace(/<\/p>\s*<p[^>]*>/gi, "\n")
		.replace(/<br\s*\/?>/gi, "\n")
		.replace(/<[^>]*>/g, "")
		.replaceAll("&nbsp;", " ")
		.replaceAll("&lt;", "<")
		.replaceAll("&gt;", ">")
		.replaceAll("&quot;", '"')
		.replaceAll("&#39;", "'")
		.replaceAll("&amp;", "&");
}
const comparable = (text: string) =>
	text.replaceAll("\r\n", "\n").replaceAll(" ", " ").trim();

/**
 * Connecteur de l'API publique Postiz, limité aux brouillons Facebook et Instagram.
 * La liste distante ne rend pas les médias : ils ne sont pas revérifiés après envoi.
 */
export function postiz(url: string, key: string, clock = Date.now) {
	const base = `${new URL(url).origin}/api/public/v1`;
	const media = new Map<string, z.infer<typeof uploaded>>();
	function request(path: string, body?: FormData | object) {
		const form = body instanceof FormData;
		return fetch(base + path, {
			method: body ? "POST" : "GET",
			headers: {
				authorization: key,
				...(body && !form ? { "content-type": "application/json" } : {}),
			},
			body: form ? body : body ? JSON.stringify(body) : undefined,
			redirect: "error",
			signal: AbortSignal.timeout(30_000),
		});
	}
	async function read(response: Response) {
		if (!response.ok) throw Error(`Postiz a répondu ${response.status}`);
		return response.json();
	}
	async function channels() {
		return z.array(channel).parse(await read(await request("/integrations")));
	}
	async function find(
		_deliveryId: string,
		data: Payload,
		remoteId: string | null,
	): Promise<RemotePost[]> {
		const range = new URLSearchParams({
			startDate: new Date(clock() - 60 * day).toISOString(),
			endDate: new Date(clock() + 365 * day).toISOString(),
		});
		const { posts } = listed.parse(
			await read(await request(`/posts?${range}`)),
		);
		return posts
			.filter((post) => post.integration.id === data.integrationId)
			.filter((post) =>
				remoteId
					? post.id === remoteId
					: comparable(toText(post.content)) === comparable(data.caption),
			)
			.map((post) => {
				const caption = toText(post.content);
				return {
					id: post.id,
					state: states[post.state] ?? "scheduled",
					payload:
						comparable(caption) === comparable(data.caption)
							? data
							: { ...data, caption },
				};
			});
	}
	return {
		simulation: false,
		channels,
		find,
		async matches(data: Payload) {
			const { destination } = data;
			if (destination.type !== networks[destination.network].type) return false;
			const found = (await channels()).filter(
				(c) => c.id === data.integrationId,
			);
			const account = found[0];
			return (
				found.length === 1 &&
				!!account &&
				account.identifier === destination.network &&
				!account.disabled &&
				account.name === destination.name
			);
		},
		async upload(bytes: Buffer, expected: string) {
			const form = new FormData();
			form.set(
				"file",
				new Blob([new Uint8Array(bytes)], { type: "image/png" }),
				`${expected}.png`,
			);
			media.set(
				expected,
				uploaded.parse(await read(await request("/upload", form))),
			);
		},
		async submit(deliveryId: string, data: Payload) {
			if (data.mode !== "draft") throw Error("Brouillons uniquement");
			const image = data.media.map((hash) => {
				const file = media.get(hash);
				if (!file) throw Error("Média non déposé");
				return { id: file.id, path: file.path };
			});
			const response = await request("/posts", {
				type: "draft",
				shortLink: false,
				date: new Date(clock()).toISOString(),
				tags: [],
				posts: [
					{
						integration: { id: data.integrationId },
						value: [{ content: toHtml(data.caption), image }],
						settings: networks[data.destination.network].settings,
					},
				],
			});
			// Refus démontré : la demande est invalide et rien n'a été créé.
			if (response.status === 400) return null;
			const [result] = created.parse(await read(response));
			if (!result || result.integration !== data.integrationId)
				throw Error("Réponse incertaine");
			const [post] = await find(deliveryId, data, result.postId);
			if (!post) throw Error("Brouillon non relu");
			return post;
		},
	} satisfies Calendar & Record<string, unknown>;
}
export type Postiz = ReturnType<typeof postiz>;
