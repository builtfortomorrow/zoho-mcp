import { z } from "zod/v4";
import { numericId } from "../config.js";
import { InputError, type ToolContext } from "../tools.js";
import { Organize } from "../zoho/organize.js";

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
	const mail = new Organize({ request: ctx.request });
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
		(a) => mail.createTag(a),
		true,
	);
	tool(
		"update_tag",
		"Set the name and color of an existing shared mailbox tag",
		{ ...tag, tagId: tagName.describe("Existing numeric tag ID or tag name") },
		(a) => mail.updateTag(a),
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
		(a) => {
			if (Boolean(a.tagIds) === Boolean(a.tagNames))
				throw new InputError("Specify exactly one tag list");
			return mail.setAttachmentTags(a);
		},
		true,
	);
	tool(
		"set_attachment_favorite",
		"Mark or unmark a shared message attachment as a favorite",
		{ ...attachment, favorite: z.boolean() },
		(a) => mail.setAttachmentFavorite(a),
		true,
	);

	tool(
		"mark_all_read",
		"Mark every message in the shared mailbox as read",
		{ ...box, ...confirm },
		(a) => mail.markAllRead(a.mailbox),
		true,
	);
	const target = { ...message, ...confirm };
	tool(
		"set_followed",
		"Follow or unfollow a shared message",
		{ ...target, followed: z.boolean() },
		(a) => mail.setFollowed(a),
		true,
	);
	tool(
		"set_liked",
		"Like or unlike a shared message",
		{ ...target, liked: z.boolean() },
		(a) => mail.setLiked(a),
		true,
	);
	tool(
		"set_spam",
		"Mark a shared message as spam or not spam",
		{ ...target, spam: z.boolean() },
		(a) => mail.setSpam(a),
		true,
	);
	tool(
		"set_trashed",
		"Move a shared message to trash or restore it from trash",
		{ ...target, trashed: z.boolean() },
		(a) => mail.setTrashed(a),
		true,
	);
}
