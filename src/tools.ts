import { z } from "zod/v4";
import { numericId } from "./config.js";
import type { Mailbox, Request } from "./core.js";
import { InputError, type MailboxRegistry } from "./mailbox/registry.js";

export { InputError };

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

export type Tool = <S extends z.ZodRawShape>(
	name: string,
	description: string,
	shape: S,
	run: (input: z.output<z.ZodObject<S>>) => unknown,
	write?: boolean,
) => void;

export type ToolContext = ReturnType<typeof toolContext>;

export function toolContext(
	kind: Mailbox["kind"],
	registry: MailboxRegistry,
	tool: Tool,
) {
	return {
		tool,
		box,
		message,
		page,
		confirm,
		writable: registry.hasWritable(kind),
		async request(name: string, options: Parameters<Request>[0]) {
			const write = (options.method ?? "GET") !== "GET";
			const entry = registry.resolve(name, write, kind);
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
