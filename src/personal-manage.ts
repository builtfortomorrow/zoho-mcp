import { z } from "zod/v4";
import { numericId } from "./config.js";
import { long } from "./core.js";
import { InputError, type ToolContext } from "./tools.js";

export function register(ctx: ToolContext) {
	ctx.tool(
		"get_folder",
		"Get a personal folder",
		{ ...ctx.box, folderId: numericId },
		({ mailbox, folderId }) =>
			ctx.request(mailbox, { path: `/folders/${folderId}` }),
	);
	ctx.tool("list_labels", "List personal labels", ctx.box, ({ mailbox }) =>
		ctx.request(mailbox, { path: "/labels" }),
	);
	ctx.tool(
		"get_label",
		"Get a personal label",
		{ ...ctx.box, labelId: numericId },
		({ mailbox, labelId }) =>
			ctx.request(mailbox, { path: `/labels/${labelId}` }),
	);

	if (!ctx.writable) return;
	const write = { ...ctx.box, ...ctx.confirm };
	const folderName = z
		.string()
		.trim()
		.min(1)
		.max(255)
		.describe("Use letters and avoid special characters");
	ctx.tool(
		"create_folder",
		"Create a personal folder",
		{
			...write,
			folderName,
			parentFolderId: numericId.optional(),
			parentFolderPath: z.string().trim().min(1).max(1024).optional(),
		},
		({ mailbox, folderName, parentFolderId, parentFolderPath }) => {
			if (parentFolderId && parentFolderPath)
				throw new InputError("Choose one parent by ID or path");
			return ctx.request(mailbox, {
				path: "/folders",
				method: "POST",
				body: {
					folderName,
					...(parentFolderId && { parentFolderId: long(parentFolderId) }),
					...(parentFolderPath && { parentFolderPath }),
				},
			});
		},
		true,
	);
	ctx.tool(
		"rename_folder",
		"Rename a personal folder",
		{ ...write, folderId: numericId, folderName },
		({ mailbox, folderId, folderName }) =>
			ctx.request(mailbox, {
				path: `/folders/${folderId}`,
				method: "PUT",
				body: { mode: "rename", folderName },
			}),
		true,
	);
	ctx.tool(
		"move_folder",
		"Move a personal folder under a parent or position it after another folder",
		{
			...write,
			folderId: numericId,
			parentFolderId: numericId.optional(),
			previousFolderId: numericId.optional(),
		},
		({ mailbox, folderId, parentFolderId, previousFolderId }) => {
			if (!parentFolderId && !previousFolderId)
				throw new InputError("Missing destination");
			if (folderId === parentFolderId || folderId === previousFolderId)
				throw new InputError("Invalid destination");
			return ctx.request(mailbox, {
				path: `/folders/${folderId}`,
				method: "PUT",
				body: {
					mode: "move",
					...(parentFolderId && { parentFolderId: long(parentFolderId) }),
					...(previousFolderId && { previousFolderId: long(previousFolderId) }),
				},
			});
		},
		true,
	);

	const displayName = z.string().trim().min(1).max(255);
	const color = z
		.string()
		.regex(/^#[0-9a-fA-F]{6}$/)
		.optional();
	ctx.tool(
		"create_label",
		"Create a personal label",
		{ ...write, displayName, color },
		({ mailbox, displayName, color }) =>
			ctx.request(mailbox, {
				path: "/labels",
				method: "POST",
				body: { displayName, ...(color && { color }) },
			}),
		true,
	);
	ctx.tool(
		"update_label",
		"Change a personal label's name or color",
		{
			...write,
			labelId: numericId,
			displayName: displayName.optional(),
			color,
		},
		({ mailbox, labelId, displayName, color }) => {
			if (!displayName && !color) throw new InputError("Missing label changes");
			return ctx.request(mailbox, {
				path: `/labels/${labelId}`,
				method: "PUT",
				body: {
					...(displayName && { displayName }),
					...(color && { color }),
				},
			});
		},
		true,
	);

	const message = { ...ctx.message, ...ctx.confirm };
	function update(
		mailbox: string,
		messageId: string,
		changes: Record<string, unknown>,
	) {
		return ctx.request(mailbox, {
			path: "/updatemessage",
			method: "PUT",
			body: { ...changes, messageId: [long(messageId)] },
		});
	}
	ctx.tool(
		"move_message",
		"Move one personal message to a destination folder",
		{ ...message, destinationFolderId: numericId },
		({ mailbox, messageId, destinationFolderId }) =>
			update(mailbox, messageId, {
				mode: "moveMessage",
				destfolderId: long(destinationFolderId),
			}),
		true,
	);
	ctx.tool(
		"set_flag",
		"Flag one personal message or clear with flag_not_set",
		{
			...message,
			flag: z.enum(["info", "important", "followup", "flag_not_set"]),
		},
		({ mailbox, messageId, flag }) =>
			update(mailbox, messageId, { mode: "setFlag", flagid: flag }),
		true,
	);
	ctx.tool(
		"set_label",
		"Apply or remove a label on one personal message",
		{ ...message, labelId: numericId, add: z.boolean() },
		({ mailbox, messageId, labelId, add }) =>
			update(mailbox, messageId, {
				mode: add ? "applyLabel" : "removeLabel",
				labelId: [long(labelId)],
			}),
		true,
	);
	ctx.tool(
		"set_personal_spam",
		"Mark one personal message as spam or not spam",
		{ ...message, spam: z.boolean() },
		({ mailbox, messageId, spam }) =>
			update(mailbox, messageId, {
				mode: spam ? "moveToSpam" : "markNotSpam",
			}),
		true,
	);
}
