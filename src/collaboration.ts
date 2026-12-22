import { z } from "zod/v4";
import { numericId } from "./config.js";
import { InputError, type ToolContext } from "./tools.js";

export function register(ctx: ToolContext) {
	if (!ctx.writable) return;

	const message = { ...ctx.message, ...ctx.confirm };
	const comment = { ...message, commentId: numericId };
	const content = z.string().min(1).max(10000).regex(/\S/);
	const privacy = {
		isPrivate: z.boolean().optional(),
		privateZuid: numericId.optional(),
	};
	function visibility(isPrivate?: boolean, privateZuid?: string) {
		if ((isPrivate === true) !== (privateZuid !== undefined))
			throw new InputError(
				"Provide privateZuid exactly when isPrivate is true",
			);
		if (isPrivate === undefined) return {};
		return isPrivate ? { isPrivate, privateZuid } : { isPrivate };
	}

	ctx.tool(
		"add_comment",
		"Comment on a shared message. For a private reply supply isPrivate=true and the recipient's privateZuid.",
		{ ...message, content, ...privacy, replyTo: numericId.optional() },
		(a) =>
			ctx.request(a.mailbox, {
				method: "POST",
				path: `/messages/${a.messageId}/comments`,
				body: {
					content: a.content,
					...visibility(a.isPrivate, a.privateZuid),
					...(a.replyTo && { replyTo: a.replyTo }),
				},
			}),
		true,
	);
	ctx.tool(
		"edit_comment",
		"Edit your own shared message comment. Omit privacy to leave it unchanged. False makes it public; true requires privateZuid.",
		{ ...comment, content: content.optional(), ...privacy },
		(a) => {
			if (a.content === undefined && a.isPrivate === undefined)
				throw new InputError("Specify content or isPrivate");
			return ctx.request(a.mailbox, {
				method: "PUT",
				path: `/messages/${a.messageId}/comments/${a.commentId}`,
				body: {
					...(a.content && { content: a.content }),
					...visibility(a.isPrivate, a.privateZuid),
				},
			});
		},
		true,
	);
	ctx.tool(
		"set_comment_liked",
		"Like or unlike a shared message comment.",
		{ ...comment, liked: z.boolean() },
		(a) =>
			ctx.request(a.mailbox, {
				method: "PUT",
				path: `/messages/${a.messageId}/comments/${a.commentId}/${a.liked ? "like" : "unlike"}`,
			}),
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
		({ mailbox, messageId, inviteeIds, inviteeEmails }) => {
			if (!!inviteeIds === !!inviteeEmails)
				throw new InputError(
					"Specify exactly one of inviteeIds or inviteeEmails",
				);
			return ctx.request(mailbox, {
				method: "POST",
				path: `/messages/${messageId}/invitees`,
				body: inviteeIds ? { inviteeIds } : { inviteeEmails },
			});
		},
		true,
	);
	for (const [name, resource, description] of [
		[
			"set_comments_enabled",
			"comments",
			"Allow or prevent new comments on a shared message.",
		],
		[
			"set_invite_access",
			"invitees",
			"Enable or disable invite access on a shared message (moderator only).",
		],
	] as const) {
		ctx.tool(
			name,
			description,
			{ ...message, enabled: z.boolean() },
			(a) =>
				ctx.request(a.mailbox, {
					method: "PUT",
					path: `/messages/${a.messageId}/${resource}/${a.enabled ? "enable" : "disable"}`,
				}),
			true,
		);
	}
}
