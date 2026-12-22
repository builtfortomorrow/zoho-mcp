import { z } from "zod/v4";
import { numericId } from "./config.js";
import { long } from "./core.js";
import type { ToolContext } from "./tools.js";

function messagePath(input: { folderId: string; messageId: string }) {
	return `/folders/${input.folderId}/messages/${input.messageId}`;
}

export function register(ctx: ToolContext) {
	const detail = { ...ctx.message, folderId: numericId };
	ctx.tool(
		"get_message_header",
		"Personal message headers. Set raw to true for the original header text.",
		{ ...detail, raw: z.boolean().default(false) },
		(a) =>
			ctx.request(a.mailbox, {
				path: `${messagePath(a)}/header`,
				query: { raw: String(a.raw) },
			}),
	);
	ctx.tool(
		"get_message_metadata",
		"Read personal message metadata.",
		detail,
		(a) => ctx.request(a.mailbox, { path: `${messagePath(a)}/details` }),
	);
	ctx.tool(
		"download_inline_image",
		"Personal: download a bounded inline image as base64 using list_attachments values.",
		{
			...detail,
			contentId: z.string().trim().min(1).max(1024),
			fileName: z.string().min(1).max(255).optional(),
		},
		async (a) => ({
			base64: await ctx.request(a.mailbox, {
				path: `${messagePath(a)}/inline`,
				query: {
					contentId: a.contentId,
					...(a.fileName && { fileName: a.fileName }),
				},
				binary: true,
			}),
		}),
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
	function update(
		a: z.output<z.ZodObject<typeof thread>>,
		action: Record<string, unknown>,
	) {
		return ctx.request(a.mailbox, {
			path: "/updatethread",
			method: "PUT",
			body: {
				...action,
				threadId: [long(a.threadId)],
				...(a.folderId && { isFolderSpecific: true, folderId: a.folderId }),
				...(a.isArchive !== undefined && { isArchive: a.isArchive }),
			},
		});
	}
	ctx.tool(
		"set_thread_read",
		"Mark a personal thread read or unread.",
		{ ...thread, read: z.boolean() },
		(a) => update(a, { mode: a.read ? "markAsRead" : "markAsUnread" }),
		true,
	);
	ctx.tool(
		"set_thread_spam",
		"Mark a personal thread as spam or not spam.",
		{ ...thread, spam: z.boolean() },
		(a) => update(a, { mode: a.spam ? "moveToSpam" : "markNotSpam" }),
		true,
	);
	ctx.tool(
		"set_thread_flag",
		"Flag a personal thread: 0 remove, 1 info, 2 important, 3 follow-up.",
		{ ...thread, flagId: z.enum(["0", "1", "2", "3"]) },
		(a) => update(a, { mode: "setFlag", flagId: a.flagId }),
		true,
	);
	ctx.tool(
		"set_thread_label",
		"Apply or remove one label on a personal thread.",
		{ ...thread, labelId: numericId, add: z.boolean() },
		(a) =>
			update(a, {
				mode: a.add ? "applyLabel" : "removeLabel",
				labelId: [long(a.labelId)],
			}),
		true,
	);
	ctx.tool(
		"remove_all_thread_labels",
		"Remove all labels from a personal thread.",
		thread,
		(a) => update(a, { mode: "removeAllLabels" }),
		true,
	);
}
