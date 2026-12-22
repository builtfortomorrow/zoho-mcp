import { z } from "zod/v4";
import { type Connection, numericId } from "./config.js";
import type { Mailbox, Request } from "./core.js";

export class InputError extends Error {}

export const box = {
	mailbox: z
		.string()
		.min(1)
		.max(64)
		.describe("Configured alias from list_mailboxes"),
};
export const message = { ...box, messageId: numericId };
export const maxOffset = 1_000_000;
export const page = {
	limit: z.int().min(1).max(100).default(20),
	offset: z.int().min(0).max(maxOffset).default(0),
};
export const confirm = {
	confirm: z
		.literal(true)
		.describe("Only after explicit approval of this action"),
};

type Tool = <S extends z.ZodRawShape>(
	name: string,
	description: string,
	shape: S,
	run: (input: z.output<z.ZodObject<S>>) => unknown,
	write?: boolean,
) => void;

export type ToolContext = ReturnType<typeof toolContext>;

export function toolContext(
	kind: Mailbox["kind"],
	entries: Connection[],
	tool: Tool,
) {
	const allowed = new Map(
		entries
			.filter((e) => e.mailbox.kind === kind)
			.map((e) => [e.mailbox.name, e]),
	);
	return {
		tool,
		box,
		message,
		page,
		confirm,
		writable: [...allowed.values()].some((e) => e.mailbox.writable),
		async request(name: string, options: Parameters<Request>[0]) {
			const entry = allowed.get(name);
			if (!entry) throw new InputError(`Expected configured ${kind} mailbox`);
			if ((options.method ?? "GET") !== "GET" && !entry.mailbox.writable)
				throw new InputError("Mailbox is read-only");
			const base =
				kind === "personal"
					? `/api/accounts/${entry.mailbox.id}`
					: `/api/v2/sharedmailbox/${encodeURIComponent(entry.mailbox.id)}`;
			const path = base + options.path;
			if (
				!options.path.startsWith("/") ||
				new URL(path, "https://mail.zoho.eu").pathname !== path
			)
				throw new InputError("Invalid resource path");
			return entry.request({ ...options, path });
		},
	};
}
