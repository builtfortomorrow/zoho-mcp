import { z } from "zod/v4";

// Only forward simple RFC message IDs; fail closed on ambiguous MIME headers.
const messageId = z
	.string()
	.max(998)
	.regex(/^<[A-Za-z0-9!#$%&'*+/=?^_`{|}~.-]+@[A-Za-z0-9.-]+>$/);

export function replyHeaders(original: {
	messageId: string | null;
	references: string | null;
}) {
	const inReplyTo = messageId.parse(original.messageId);
	const previous =
		original.references?.split(/[ \t]+/).map((id) => messageId.parse(id)) ?? [];
	return { inReplyTo, refHeader: [...previous, inReplyTo].join(" ") };
}
