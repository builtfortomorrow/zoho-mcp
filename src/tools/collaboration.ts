import { z } from "zod/v4";
import { numericId } from "../config.js";
import { InputError, type ToolContext } from "../tools.js";
import { Collaboration } from "../zoho/collaboration.js";

export function register(ctx: ToolContext) {
	if (!ctx.writable) return;
	const mail = new Collaboration({ request: ctx.request });

	const message = { ...ctx.message, ...ctx.confirm };
	const comment = { ...message, commentId: numericId };
	const content = z.string().min(1).max(10000).regex(/\S/);
	const privacy = {
		isPrivate: z.boolean().optional(),
		privateZuid: numericId.optional(),
	};
	function validatePrivacy(isPrivate?: boolean, privateZuid?: string) {
		if ((isPrivate === true) !== (privateZuid !== undefined))
			throw new InputError(
				"Provide privateZuid exactly when isPrivate is true",
			);
	}

	ctx.tool(
		"add_comment",
		"Comment on a shared message. For a private reply supply isPrivate=true and the recipient's privateZuid.",
		{ ...message, content, ...privacy, replyTo: numericId.optional() },
		(a) => {
			validatePrivacy(a.isPrivate, a.privateZuid);
			return mail.addComment(a);
		},
		true,
	);
	ctx.tool(
		"edit_comment",
		"Edit your own shared message comment. Omit privacy to leave it unchanged. False makes it public; true requires privateZuid.",
		{ ...comment, content: content.optional(), ...privacy },
		(a) => {
			if (a.content === undefined && a.isPrivate === undefined)
				throw new InputError("Specify content or isPrivate");
			validatePrivacy(a.isPrivate, a.privateZuid);
			return mail.editComment(a);
		},
		true,
	);
	ctx.tool(
		"set_comment_liked",
		"Like or unlike a shared message comment.",
		{ ...comment, liked: z.boolean() },
		(a) => mail.setCommentLiked(a),
		true,
	);
	ctx.tool(
		"add_invitees",
		"Add 1–50 invitees to a shared message by IDs or emails. Invite access must be enabled.",
		{
			...message,
			inviteeIds: z.array(numericId).min(1).max(50).optional(),
			inviteeEmails: z.array(z.email()).min(1).max(50).optional(),
		},
		(a) => {
			if (!!a.inviteeIds === !!a.inviteeEmails)
				throw new InputError(
					"Specify exactly one of inviteeIds or inviteeEmails",
				);
			return mail.addInvitees(a);
		},
		true,
	);
	const access = { ...message, enabled: z.boolean() };
	ctx.tool(
		"set_comments_enabled",
		"Allow or prevent new comments on a shared message.",
		access,
		(a) => mail.setCommentsEnabled(a),
		true,
	);
	ctx.tool(
		"set_invite_access",
		"Enable or disable invite access on a shared message (moderator only).",
		access,
		(a) => mail.setInviteAccess(a),
		true,
	);
}
