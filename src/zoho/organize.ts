import type { ScopedRequest } from "../core.js";

type Tag = { mailbox: string; tagName: string; tagColor: string };
type Message = { mailbox: string; messageId: string };
type Attachment = Message & { attachmentId: string; fileType: string };
type AttachmentTags = Attachment & {
	add: boolean;
	tagIds?: string[];
	tagNames?: string[];
};

export class Organize {
	private readonly request: ScopedRequest;

	constructor({ request }: { request: ScopedRequest }) {
		this.request = request;
	}

	createTag({ mailbox, tagName, tagColor }: Tag) {
		return this.request(mailbox, {
			method: "POST",
			path: "/tags",
			body: { tagName, tagColor },
		});
	}

	updateTag({ mailbox, tagId, tagName, tagColor }: Tag & { tagId: string }) {
		return this.request(mailbox, {
			method: "PUT",
			path: `/tags/${encodeURIComponent(tagId)}`,
			body: { tagName, tagColor },
		});
	}

	setAttachmentTags(input: AttachmentTags) {
		const {
			mailbox,
			messageId,
			attachmentId,
			add,
			tagIds,
			tagNames,
			fileType,
		} = input;
		return this.request(mailbox, {
			method: "PUT",
			path: `/messages/${messageId}/attachments/${attachmentId}/tags/${add ? "add" : "remove"}`,
			query: { fileType },
			body: tagIds ? { tagIds } : { tagNames },
		});
	}

	setAttachmentFavorite(input: Attachment & { favorite: boolean }) {
		const { mailbox, messageId, attachmentId, favorite, fileType } = input;
		return this.request(mailbox, {
			method: "PUT",
			path: `/messages/${messageId}/attachments/${attachmentId}/${favorite ? "favorite" : "unfavorite"}`,
			query: { fileType },
		});
	}

	markAllRead(mailbox: string) {
		return this.request(mailbox, { method: "PUT", path: "/messages/read-all" });
	}

	setFollowed(input: Message & { followed: boolean }) {
		return this.update(input, input.followed ? "follow" : "unfollow");
	}

	setLiked(input: Message & { liked: boolean }) {
		return this.update(input, input.liked ? "like" : "unlike");
	}

	setSpam(input: Message & { spam: boolean }) {
		return this.update(input, input.spam ? "spam" : "notspam");
	}

	setTrashed(input: Message & { trashed: boolean }) {
		return this.update(input, input.trashed ? "trash" : "trash/restore");
	}

	private update({ mailbox, messageId }: Message, action: string) {
		return this.request(mailbox, {
			method: "PUT",
			path: `/messages/${messageId}/${action}`,
		});
	}
}
