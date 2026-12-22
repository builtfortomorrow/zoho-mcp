import { z } from "zod/v4";
import type { Mailbox, Request } from "./core.js";
import { parseStrictJson } from "./strict-json.js";
import { createRequest } from "./transport.js";

export const numericId = z.string().regex(/^(?:0|[1-9][0-9]{0,18})$/);
const alias = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);
const account = z.string().regex(/^[A-Z][A-Z0-9_]{0,40}$/);
const common = {
	name: alias,
	account,
	dc: z.enum(["eu", "com"]).default("eu"),
	writable: z.boolean().default(false),
};
const configuration = z
	.array(
		z.discriminatedUnion("kind", [
			z.strictObject({
				...common,
				kind: z.literal("shared"),
				id: z.union([numericId, z.email()]),
			}),
			z.strictObject({
				...common,
				kind: z.literal("personal"),
				id: numericId,
				from: z.email().optional(),
				aliases: z.array(z.email()).optional(),
			}),
		]),
	)
	.min(1);

export type Connection = { mailbox: Mailbox; request: Request };

export function connections(env: NodeJS.ProcessEnv): Connection[] {
	const entries = configuration.parse(
		parseStrictJson(env.AI_MCP_ZOHO_MAILBOXES ?? "[]"),
	);
	const names = new Set<string>();
	const targets = new Set<string>();
	const clients = new Map<string, { dc: string; request: Request }>();
	return entries.map(({ account, dc, ...mailbox }) => {
		const key = mailbox.name.toLowerCase();
		if (names.has(key)) throw new Error("Duplicate mailbox alias");
		names.add(key);
		const target = `${dc}:${mailbox.kind}:${mailbox.id.toLowerCase()}`;
		if (targets.has(target)) throw new Error("Duplicate mailbox target");
		targets.add(target);
		let client = clients.get(account);
		if (!client) {
			const required = (suffix: string) => {
				const value = env[`AI_MCP_ZOHO_${account}_${suffix}`];
				if (!value?.trim()) throw new Error("Missing OAuth setting");
				return value;
			};
			client = {
				dc,
				request: createRequest({
					dc,
					clientId: required("CLIENT_ID"),
					clientSecret: required("CLIENT_SECRET"),
					refreshToken: required("REFRESH_TOKEN"),
				}),
			};
			clients.set(account, client);
		}
		if (client.dc !== dc) throw new Error("Conflicting data centers");
		return { mailbox, request: client.request };
	});
}
