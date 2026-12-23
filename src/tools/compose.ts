import { z } from "zod/v4";
import { numericId } from "../config.js";
import type { MailboxRegistry } from "../mailbox/registry.js";
import { InputError, type ToolContext } from "../tools.js";
import { Compose } from "../zoho/compose.js";

export function register(ctx: ToolContext, registry: MailboxRegistry) {
	const compose = new Compose({ request: ctx.request });
	const capabilities = registry.list();

	const write = { ...ctx.box, ...ctx.confirm };
	const content = z.string().min(1).max(50000);
	if (capabilities.some((m) => m.personalDraft)) {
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
				const fromAddress = registry.resolve(mailbox, true, "personal").mailbox
					.from;
				if (!fromAddress)
					throw new InputError("Templates disabled for this mailbox");
				return compose.saveTemplate({
					mailbox,
					fromAddress,
					to,
					subject,
					content,
				});
			},
			true,
		);
	}

	if (!capabilities.some((m) => m.signatures)) return;
	ctx.tool(
		"list_signatures",
		"List authenticated user signatures or get one by signatureId.",
		{ ...ctx.box, signatureId: numericId.optional() },
		({ mailbox, signatureId }) => {
			const entry = registry.resolve(mailbox, false, "personal");
			if (!entry.mailbox.signatures)
				throw new InputError("Signatures disabled for this mailbox");
			return compose.listSignatures(entry, signatureId);
		},
	);

	if (!capabilities.some((m) => m.signatures === "write")) return;
	const signature = {
		...write,
		name: z.string().trim().min(1).max(255),
		content,
		position: z
			.union([z.literal(0), z.literal(1)])
			.describe("0 below quoted text, 1 above"),
	};
	function writer(mailbox: string) {
		const entry = registry.resolve(mailbox, true, "personal");
		if (entry.mailbox.signatures !== "write")
			throw new InputError("Signature changes disabled for this mailbox");
		return entry;
	}
	ctx.tool(
		"create_signature",
		"Create a signature for the authenticated user without assigning users.",
		signature,
		(a) => compose.createSignature(writer(a.mailbox), a),
		true,
	);
	ctx.tool(
		"update_signature",
		"Update an authenticated user signature without changing assignments.",
		{ ...signature, signatureId: numericId },
		(a) => compose.updateSignature(writer(a.mailbox), a),
		true,
	);
}
