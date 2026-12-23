import type { Mailbox, Request } from "./core.js";

const views = new Set([
	"all",
	"unread",
	"unassigned",
	"assigned",
	"archived",
	"sent",
	"spam",
	"trash",
]);

export class SharedMail {
	private readonly base: string;
	private readonly request: Request;

	constructor({ mailbox, request }: { mailbox: Mailbox; request: Request }) {
		this.base = `/api/v2/sharedmailbox/${encodeURIComponent(mailbox.id)}`;
		this.request = request;
	}

	private message(messageId: string) {
		return `${this.base}/messages/${messageId}`;
	}

	async list(view: string, limit: number, offset: number, pageToken?: string) {
		if (!views.has(view)) {
			throw new RangeError("Unsupported shared mailbox view");
		}
		return this.request({
			path: `${this.base}/messages/${view}`,
			query: {
				limit: String(limit),
				...(pageToken ? { pageToken } : { start: String(offset) }),
				// Preserve Zoho's documented default projection and add the preview.
				fields:
					"messageId,title,fromAddress,toAddress,createdAt,unread,senderId,senderName,commentsCount,tags,summary",
			},
		});
	}

	async get(messageId: string) {
		return this.request({ path: this.message(messageId) });
	}

	async archive(messageId: string, archived: boolean) {
		return this.request({
			path: `${this.message(messageId)}/${archived ? "archive" : "unarchive"}`,
			method: "PUT",
		});
	}

	async read(messageId: string, read: boolean) {
		return this.request({
			path: `${this.message(messageId)}/${read ? "read" : "unread"}`,
			method: "PUT",
		});
	}

	async assign(messageId: string, assignee: string, assigned: boolean) {
		const path = this.message(messageId);
		if (!assigned) {
			return this.request({ path: `${path}/unassign`, method: "PUT" });
		}
		const body = /^\d+$/.test(assignee)
			? { assigneeId: assignee }
			: { assigneeEmail: assignee };
		return this.request({ path: `${path}/assign`, method: "PUT", body });
	}

	async tags() {
		return this.request({ path: `${this.base}/tags` });
	}

	async tag(messageId: string, tagId: string, add: boolean) {
		return this.request({
			path: `${this.message(messageId)}/tags/${add ? "add" : "remove"}`,
			method: "PUT",
			body: { tagIds: [tagId] },
		});
	}

	async comments(messageId: string, limit = 10, pageToken?: string) {
		const query: Record<string, string> = { limit: String(limit) };
		if (pageToken) {
			query.pageToken = pageToken;
		}
		return this.request({ path: `${this.message(messageId)}/comments`, query });
	}

	async attachments(messageId: string) {
		return this.request({ path: `${this.message(messageId)}/attachments` });
	}

	async download(messageId: string, attachmentId: string) {
		// Shared mailbox downloads return JSON with base64 content and metadata.
		return this.request({
			path: `${this.message(messageId)}/attachments/${attachmentId}`,
		});
	}

	async counts() {
		return this.request({ path: `${this.base}/counts` });
	}

	async timeline(messageId: string) {
		return this.request({ path: `${this.message(messageId)}/timeline` });
	}
}
