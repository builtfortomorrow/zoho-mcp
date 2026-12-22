import { z } from "zod/v4";
import { numericId } from "../config.js";
import type { ToolContext } from "../tools.js";
import { PersonalExtra } from "../zoho/personal-extra.js";

export function register(ctx: ToolContext) {
	const extra = new PersonalExtra({ request: ctx.request });
	const detail = { ...ctx.message, folderId: numericId };
	ctx.tool(
		"get_message_header",
		"Personal message headers. Set raw to true for the original header text.",
		{ ...detail, raw: z.boolean().default(false) },
		(a) => extra.header(a),
	);
	ctx.tool(
		"get_message_metadata",
		"Read personal message metadata.",
		detail,
		(a) => extra.metadata(a),
	);
	ctx.tool(
		"download_inline_image",
		"Personal: download a bounded inline image as base64 using list_attachments values.",
		{
			...detail,
			contentId: z.string().trim().min(1).max(1024),
			fileName: z.string().min(1).max(255).optional(),
		},
		async (a) => ({ base64: await extra.inlineImage(a) }),
	);

	if (!ctx.writable) return;
	const thread = {
		...ctx.box,
		...ctx.confirm,
		threadId: numericId,
		folderId: numericId
			.optional()
			.describe("Limit the action to this folder; omit for the entire thread"),
		isArchive: z
			.boolean()
			.optional()
			.describe("Whether the thread is archived"),
	};
	ctx.tool(
		"set_thread_read",
		"Mark a personal thread read or unread.",
		{ ...thread, read: z.boolean() },
		(a) => extra.setThreadRead(a),
		true,
	);
	ctx.tool(
		"set_thread_spam",
		"Mark a personal thread as spam or not spam.",
		{ ...thread, spam: z.boolean() },
		(a) => extra.setThreadSpam(a),
		true,
	);
	ctx.tool(
		"set_thread_flag",
		"Flag a personal thread: 0 remove, 1 info, 2 important, 3 follow-up.",
		{ ...thread, flagId: z.enum(["0", "1", "2", "3"]) },
		(a) => extra.setThreadFlag(a),
		true,
	);
	ctx.tool(
		"set_thread_label",
		"Apply or remove one label on a personal thread.",
		{ ...thread, labelId: numericId, add: z.boolean() },
		(a) => extra.setThreadLabel(a),
		true,
	);
	ctx.tool(
		"remove_all_thread_labels",
		"Remove all labels from a personal thread.",
		thread,
		(a) => extra.removeAllThreadLabels(a),
		true,
	);
}
