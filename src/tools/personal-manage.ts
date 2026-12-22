import { z } from "zod/v4";
import { numericId } from "../config.js";
import { InputError, type ToolContext } from "../tools.js";
import { PersonalManage } from "../zoho/personal-manage.js";

export function register(ctx: ToolContext) {
	const manage = new PersonalManage({ request: ctx.request });
	ctx.tool(
		"get_folder",
		"Get a personal folder",
		{ ...ctx.box, folderId: numericId },
		(a) => manage.getFolder(a),
	);
	ctx.tool("list_labels", "List personal labels", ctx.box, ({ mailbox }) =>
		manage.listLabels(mailbox),
	);
	ctx.tool(
		"get_label",
		"Get a personal label",
		{ ...ctx.box, labelId: numericId },
		(a) => manage.getLabel(a),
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
		(a) => {
			if (a.parentFolderId && a.parentFolderPath)
				throw new InputError("Choose one parent by ID or path");
			return manage.createFolder(a);
		},
		true,
	);
	ctx.tool(
		"rename_folder",
		"Rename a personal folder",
		{ ...write, folderId: numericId, folderName },
		(a) => manage.renameFolder(a),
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
		(a) => {
			const { folderId, parentFolderId, previousFolderId } = a;
			if (!parentFolderId && !previousFolderId)
				throw new InputError("Missing destination");
			if (folderId === parentFolderId || folderId === previousFolderId)
				throw new InputError("Invalid destination");
			return manage.moveFolder(a);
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
		(a) => manage.createLabel(a),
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
		(a) => {
			if (!a.displayName && !a.color)
				throw new InputError("Missing label changes");
			return manage.updateLabel(a);
		},
		true,
	);

	const message = { ...ctx.message, ...ctx.confirm };
	ctx.tool(
		"move_message",
		"Move one personal message to a destination folder",
		{ ...message, destinationFolderId: numericId },
		(a) => manage.moveMessage(a),
		true,
	);
	ctx.tool(
		"set_flag",
		"Flag one personal message or clear with flag_not_set",
		{
			...message,
			flag: z.enum(["info", "important", "followup", "flag_not_set"]),
		},
		(a) => manage.setFlag(a),
		true,
	);
	ctx.tool(
		"set_label",
		"Apply or remove a label on one personal message",
		{ ...message, labelId: numericId, add: z.boolean() },
		(a) => manage.setLabel(a),
		true,
	);
	ctx.tool(
		"set_personal_spam",
		"Mark one personal message as spam or not spam",
		{ ...message, spam: z.boolean() },
		(a) => manage.setSpam(a),
		true,
	);
}
