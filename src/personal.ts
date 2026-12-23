import { long, type Mailbox, type Request } from "./core.js";

function pagination(limit: number, offset: number) {
	return { limit: String(limit), start: String(offset + 1) };
}

export class PersonalMail {
	private readonly account: string;
	private readonly from: string | undefined;
	private readonly request: Request;

	constructor({ mailbox, request }: { mailbox: Mailbox; request: Request }) {
		this.account = `/api/accounts/${mailbox.id}`;
		this.from = mailbox.from?.trim();
		this.request = request;
	}

	async folders() {
		return this.request({ path: `${this.account}/folders` });
	}

	async list(folderId: string, limit: number, offset: number) {
		return this.request({
			path: `${this.account}/messages/view`,
			query: { folderId, ...pagination(limit, offset) },
		});
	}

	async get(folderId: string, messageId: string) {
		return this.request({
			path: `${this.messagePath(folderId, messageId)}/content`,
		});
	}

	async archive(messageId: string, archived: boolean) {
		return this.update(messageId, archived ? "archiveMails" : "unArchiveMails");
	}

	async read(messageId: string, read: boolean) {
		return this.update(messageId, read ? "markAsRead" : "markAsUnread");
	}

	async search(query: string, limit: number, offset: number) {
		return this.request({
			path: `${this.account}/messages/search`,
			query: {
				searchKey: query,
				// Zoho otherwise excludes the most recent two minutes.
				receivedTime: String(Date.now()),
				...pagination(limit, offset),
			},
		});
	}

	async original(messageId: string) {
		const data = await this.request({
			path: `${this.account}/messages/${messageId}/originalmessage`,
		});
		if (
			!data ||
			typeof data !== "object" ||
			!("content" in data) ||
			typeof data.content !== "string"
		) {
			throw new Error("Missing original message content");
		}

		const end = data.content.search(/\r?\n\r?\n/);
		if (end < 0) {
			throw new Error("Missing original message header boundary");
		}
		const headers = data.content.slice(0, end).replace(/\r?\n[ \t]+/g, " ");
		const thread = new Map<string, string>();
		const pattern = /^(Message-ID|References|In-Reply-To)[ \t]*:(.*)$/gim;
		for (const [, name, value] of headers.matchAll(pattern)) {
			const key = name.toLowerCase();
			if (thread.has(key)) {
				throw new Error(`Duplicate ${name} header`);
			}
			thread.set(key, value.trim());
		}
		return {
			messageId: thread.get("message-id") || null,
			references: thread.get("references") || thread.get("in-reply-to") || null,
		};
	}

	async draft(
		to: string,
		subject: string,
		content: string,
		reply?: { inReplyTo: string; refHeader?: string },
	) {
		if (!this.from) {
			throw new Error("Personal drafts require mailbox.from");
		}

		return this.request({
			path: `${this.account}/messages`,
			method: "POST",
			body: {
				mode: "draft",
				fromAddress: this.from,
				toAddress: to,
				subject,
				content,
				mailFormat: "plaintext",
				...(reply && { inReplyTo: reply.inReplyTo }),
				...(reply?.refHeader !== undefined && { refHeader: reply.refHeader }),
			},
		});
	}

	async attachments(folderId: string, messageId: string) {
		return this.request({
			path: `${this.messagePath(folderId, messageId)}/attachmentinfo`,
			query: { includeInline: "true" },
		});
	}

	async download(folderId: string, messageId: string, attachmentId: string) {
		return this.request({
			path: `${this.messagePath(folderId, messageId)}/attachments/${attachmentId}`,
			binary: true,
		});
	}

	private messagePath(folderId: string, messageId: string) {
		return `${this.account}/folders/${folderId}/messages/${messageId}`;
	}

	private update(messageId: string, mode: string) {
		return this.request({
			path: `${this.account}/updatemessage`,
			method: "PUT",
			body: { mode, messageId: [long(messageId)] },
		});
	}
}
