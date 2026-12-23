import type { ScopedRequest } from "../core.js";

type Message = { mailbox: string; messageId: string };
type Comment = Message & { commentId: string };
type Privacy = { isPrivate?: boolean; privateZuid?: string };
type Access = Message & { enabled: boolean };

function visibility({ isPrivate, privateZuid }: Privacy) {
	if (isPrivate === undefined) return {};
	return isPrivate ? { isPrivate, privateZuid } : { isPrivate };
}

export class Collaboration {
	private readonly request: ScopedRequest;

	constructor({ request }: { request: ScopedRequest }) {
		this.request = request;
	}

	addComment(input: Message & Privacy & { content: string; replyTo?: string }) {
		const { mailbox, messageId, content, replyTo } = input;
		return this.request(mailbox, {
			method: "POST",
			path: `/messages/${messageId}/comments`,
			body: { content, ...visibility(input), ...(replyTo && { replyTo }) },
		});
	}

	editComment(input: Comment & Privacy & { content?: string }) {
		const { mailbox, messageId, commentId, content } = input;
		return this.request(mailbox, {
			method: "PUT",
			path: `/messages/${messageId}/comments/${commentId}`,
			body: { ...(content && { content }), ...visibility(input) },
		});
	}

	setCommentLiked({
		mailbox,
		messageId,
		commentId,
		liked,
	}: Comment & { liked: boolean }) {
		return this.request(mailbox, {
			method: "PUT",
			path: `/messages/${messageId}/comments/${commentId}/${liked ? "like" : "unlike"}`,
		});
	}

	addInvitees(
		input: Message & { inviteeIds?: string[]; inviteeEmails?: string[] },
	) {
		const { mailbox, messageId, inviteeIds, inviteeEmails } = input;
		return this.request(mailbox, {
			method: "POST",
			path: `/messages/${messageId}/invitees`,
			body: inviteeIds ? { inviteeIds } : { inviteeEmails },
		});
	}

	setCommentsEnabled({ mailbox, messageId, enabled }: Access) {
		return this.request(mailbox, {
			method: "PUT",
			path: `/messages/${messageId}/comments/${enabled ? "enable" : "disable"}`,
		});
	}

	setInviteAccess({ mailbox, messageId, enabled }: Access) {
		return this.request(mailbox, {
			method: "PUT",
			path: `/messages/${messageId}/invitees/${enabled ? "enable" : "disable"}`,
		});
	}
}
