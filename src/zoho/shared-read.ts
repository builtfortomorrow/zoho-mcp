import type { ScopedRequest } from "../core.js";

type Paging = {
	mailbox: string;
	offset: number;
	limit: number;
	pageToken?: string;
	isPrev?: boolean;
	lastModifiedTime?: string;
	fields?: string;
};

type Message = { mailbox: string; messageId: string };

function query(input: Paging) {
	const result: Record<string, string> = {
		start: String(input.offset),
		limit: String(input.limit),
	};
	if (input.pageToken) result.pageToken = input.pageToken;
	if (input.isPrev !== undefined) result.isPrev = String(input.isPrev);
	if (input.lastModifiedTime) result.lastModifiedTime = input.lastModifiedTime;
	if (input.fields) result.fields = input.fields;
	return result;
}

export class SharedRead {
	private readonly request: ScopedRequest;

	constructor({ request }: { request: ScopedRequest }) {
		this.request = request;
	}

	listMessagesByTag(input: Paging & { tagId: string }) {
		return this.request(input.mailbox, {
			path: `/tags/${encodeURIComponent(input.tagId)}/messages`,
			query: query(input),
		});
	}

	listMessagesByAssignee(input: Paging & { assignee: string }) {
		return this.request(input.mailbox, {
			path: `/assigned/${encodeURIComponent(input.assignee)}/messages`,
			query: query(input),
		});
	}

	getTag({
		mailbox,
		tagId,
		fields,
	}: {
		mailbox: string;
		tagId: string;
		fields?: string;
	}) {
		return this.request(mailbox, {
			path: `/tags/${encodeURIComponent(tagId)}`,
			...(fields && { query: { fields } }),
		});
	}

	messageExists({ mailbox, messageId }: Message) {
		return this.request(mailbox, { path: `/messages/${messageId}/exists` });
	}

	getComment({
		mailbox,
		messageId,
		commentId,
		fields,
	}: Message & { commentId: string; fields?: string }) {
		return this.request(mailbox, {
			path: `/messages/${messageId}/comments/${commentId}`,
			...(fields && { query: { fields } }),
		});
	}

	listInvitees({ mailbox, messageId, fields }: Message & { fields?: string }) {
		return this.request(mailbox, {
			path: `/messages/${messageId}/invitees`,
			...(fields && { query: { fields } }),
		});
	}
}
