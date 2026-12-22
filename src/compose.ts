import { z } from "zod/v4";
import { type Connection, numericId } from "./config.js";
import { InputError, type ToolContext } from "./tools.js";

const signaturePath = "/api/accounts/signature";

export function register(ctx: ToolContext, entries: Connection[]) {
	const senders = new Map<string, string>();
	const readers = new Map<string, Connection>();
	const writers = new Map<string, Connection>();
	for (const entry of entries) {
		const { kind, name, writable, from, signatures } = entry.mailbox;
		if (kind !== "personal") continue;
		if (writable && from) senders.set(name, from);
		// Signatures belong to the authenticated user, outside the account path.
		if (signatures === "read" || signatures === "write")
			readers.set(name, entry);
		if (signatures === "write" && writable) writers.set(name, entry);
	}

	const write = { ...ctx.box, ...ctx.confirm };
	const content = z.string().min(1).max(50000);
	if (senders.size) {
		ctx.tool(
			"save_personal_template",
			"Save a plain-text template with the configured sender. Never sends mail.",
			{
				...write,
				to: z.email(),
				subject: z
					.string()
					.min(1)
					.max(998)
					.regex(/^[^\r\n]+$/),
				content,
			},
			({ mailbox, to, subject, content }) => {
				const fromAddress = senders.get(mailbox);
				if (!fromAddress)
					throw new InputError("Templates disabled for this mailbox");
				return ctx.request(mailbox, {
					path: "/messages",
					method: "POST",
					body: {
						mode: "template",
						fromAddress,
						toAddress: to,
						subject,
						content,
						mailFormat: "plaintext",
					},
				});
			},
			true,
		);
	}

	if (!readers.size) return;
	ctx.tool(
		"list_signatures",
		"List authenticated user signatures or get one by signatureId.",
		{ ...ctx.box, signatureId: numericId.optional() },
		({ mailbox, signatureId }) => {
			const entry = readers.get(mailbox);
			if (!entry) throw new InputError("Signatures disabled for this mailbox");
			return entry.request({
				path: signaturePath,
				method: "GET",
				...(signatureId && { query: { id: signatureId } }),
			});
		},
	);

	if (!writers.size) return;
	const signature = {
		...write,
		name: z.string().trim().min(1).max(255),
		content,
		position: z
			.union([z.literal(0), z.literal(1)])
			.describe("0 below quoted text, 1 above"),
	};
	function writer(mailbox: string) {
		const entry = writers.get(mailbox);
		if (!entry)
			throw new InputError("Signature changes disabled for this mailbox");
		return entry;
	}
	ctx.tool(
		"create_signature",
		"Create a signature for the authenticated user without assigning users.",
		signature,
		({ mailbox, name, content, position }) =>
			writer(mailbox).request({
				path: signaturePath,
				method: "POST",
				body: { name, content, position },
			}),
		true,
	);
	ctx.tool(
		"update_signature",
		"Update an authenticated user signature without changing assignments.",
		{ ...signature, signatureId: numericId },
		({ mailbox, signatureId, name, content, position }) =>
			writer(mailbox).request({
				path: signaturePath,
				method: "PUT",
				body: { id: signatureId, name, content, position },
			}),
		true,
	);
}
