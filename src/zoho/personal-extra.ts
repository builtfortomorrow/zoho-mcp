import { long, type ScopedRequest } from "../core.js";

type Message = { mailbox: string; folderId: string; messageId: string };
type Thread = {
	mailbox: string;
	threadId: string;
	folderId?: string;
	isArchive?: boolean;
};

function messagePath(input: Message) {
	return `/folders/${input.folderId}/messages/${input.messageId}`;
}

export class PersonalExtra {
	private readonly request: ScopedRequest;

	constructor({ request }: { request: ScopedRequest }) {
		this.request = request;
	}

	header(input: Message & { raw: boolean }) {
		return this.request(input.mailbox, {
			path: `${messagePath(input)}/header`,
			query: { raw: String(input.raw) },
		});
	}

	metadata(input: Message) {
		return this.request(input.mailbox, {
			path: `${messagePath(input)}/details`,
		});
	}

	inlineImage(input: Message & { contentId: string; fileName?: string }) {
		return this.request(input.mailbox, {
			path: `${messagePath(input)}/inline`,
			query: {
				contentId: input.contentId,
				...(input.fileName && { fileName: input.fileName }),
			},
			binary: true,
		});
	}

	setThreadRead(input: Thread & { read: boolean }) {
		return this.update(input, {
			mode: input.read ? "markAsRead" : "markAsUnread",
		});
	}

	setThreadSpam(input: Thread & { spam: boolean }) {
		return this.update(input, {
			mode: input.spam ? "moveToSpam" : "markNotSpam",
		});
	}

	setThreadFlag(input: Thread & { flagId: "0" | "1" | "2" | "3" }) {
		return this.update(input, { mode: "setFlag", flagId: input.flagId });
	}

	setThreadLabel(input: Thread & { labelId: string; add: boolean }) {
		return this.update(input, {
			mode: input.add ? "applyLabel" : "removeLabel",
			labelId: [long(input.labelId)],
		});
	}

	removeAllThreadLabels(input: Thread) {
		return this.update(input, { mode: "removeAllLabels" });
	}

	private update(input: Thread, action: Record<string, unknown>) {
		const { mailbox, threadId, folderId, isArchive } = input;
		return this.request(mailbox, {
			path: "/updatethread",
			method: "PUT",
			body: {
				...action,
				threadId: [long(threadId)],
				...(folderId && { isFolderSpecific: true, folderId }),
				...(isArchive !== undefined && { isArchive }),
			},
		});
	}
}
