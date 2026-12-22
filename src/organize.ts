import { z } from "zod/v4";
import { numericId } from "./config.js";
import { InputError, type ToolContext } from "./tools.js";

const tagName = z.string().trim().min(1).max(200);
const fileType = z.enum([
	"0",
	"101",
	"102",
	"103",
	"104",
	"105",
	"all",
	"image",
	"document",
	"media",
	"compressed",
	"others",
]);

export function register(ctx: ToolContext) {
	if (!ctx.writable) return;
	const { tool, box, message, confirm } = ctx;
	const tag = {
		...box,
		...confirm,
		tagName,
		tagColor: z
			.string()
			.trim()
			.min(1)
			.max(20)
			.describe("Color code, e.g. #FF5733"),
	};
	tool(
		"create_tag",
		"Create a shared mailbox tag",
		tag,
		({ mailbox, tagName, tagColor }) =>
			ctx.request(mailbox, {
				method: "POST",
				path: "/tags",
				body: { tagName, tagColor },
			}),
		true,
	);
	tool(
		"update_tag",
		"Set the name and color of an existing shared mailbox tag",
		{ ...tag, tagId: tagName.describe("Existing numeric tag ID or tag name") },
		({ mailbox, tagId, tagName, tagColor }) =>
			ctx.request(mailbox, {
				method: "PUT",
				path: `/tags/${encodeURIComponent(tagId)}`,
				body: { tagName, tagColor },
			}),
		true,
	);

	const attachment = {
		...message,
		...confirm,
		attachmentId: numericId,
		fileType: fileType.default("0"),
	};
	tool(
		"set_attachment_tags",
		"Add or remove shared attachment tags. Provide either tagIds or tagNames.",
		{
			...attachment,
			add: z.boolean(),
			tagIds: z.array(numericId).min(1).max(50).optional(),
			tagNames: z.array(tagName).min(1).max(50).optional(),
		},
		({ mailbox, messageId, attachmentId, add, tagIds, tagNames, fileType }) => {
			if (Boolean(tagIds) === Boolean(tagNames))
				throw new InputError("Specify exactly one tag list");
			return ctx.request(mailbox, {
				method: "PUT",
				path: `/messages/${messageId}/attachments/${attachmentId}/tags/${add ? "add" : "remove"}`,
				query: { fileType },
				body: tagIds ? { tagIds } : { tagNames },
			});
		},
		true,
	);
	tool(
		"set_attachment_favorite",
		"Mark or unmark a shared message attachment as a favorite",
		{ ...attachment, favorite: z.boolean() },
		({ mailbox, messageId, attachmentId, favorite, fileType }) =>
			ctx.request(mailbox, {
				method: "PUT",
				path: `/messages/${messageId}/attachments/${attachmentId}/${favorite ? "favorite" : "unfavorite"}`,
				query: { fileType },
			}),
		true,
	);

	tool(
		"mark_all_read",
		"Mark every message in the shared mailbox as read",
		{ ...box, ...confirm },
		({ mailbox }) =>
			ctx.request(mailbox, { method: "PUT", path: "/messages/read-all" }),
		true,
	);
	const target = { ...message, ...confirm };
	function update(mailbox: string, messageId: string, action: string) {
		return ctx.request(mailbox, {
			method: "PUT",
			path: `/messages/${messageId}/${action}`,
		});
	}
	tool(
		"set_followed",
		"Follow or unfollow a shared message",
		{ ...target, followed: z.boolean() },
		(a) => update(a.mailbox, a.messageId, a.followed ? "follow" : "unfollow"),
		true,
	);
	tool(
		"set_liked",
		"Like or unlike a shared message",
		{ ...target, liked: z.boolean() },
		(a) => update(a.mailbox, a.messageId, a.liked ? "like" : "unlike"),
		true,
	);
	tool(
		"set_spam",
		"Mark a shared message as spam or not spam",
		{ ...target, spam: z.boolean() },
		(a) => update(a.mailbox, a.messageId, a.spam ? "spam" : "notspam"),
		true,
	);
	tool(
		"set_trashed",
		"Move a shared message to trash or restore it from trash",
		{ ...target, trashed: z.boolean() },
		(a) =>
			update(a.mailbox, a.messageId, a.trashed ? "trash" : "trash/restore"),
		true,
	);
}
