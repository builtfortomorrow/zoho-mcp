import { long, type ScopedRequest } from "../core.js";

type Folder = { mailbox: string; folderId: string };
type Label = { mailbox: string; labelId: string };
type Message = { mailbox: string; messageId: string };

export class PersonalManage {
	private readonly request: ScopedRequest;

	constructor({ request }: { request: ScopedRequest }) {
		this.request = request;
	}

	getFolder({ mailbox, folderId }: Folder) {
		return this.request(mailbox, { path: `/folders/${folderId}` });
	}

	listLabels(mailbox: string) {
		return this.request(mailbox, { path: "/labels" });
	}

	getLabel({ mailbox, labelId }: Label) {
		return this.request(mailbox, { path: `/labels/${labelId}` });
	}

	createFolder(input: {
		mailbox: string;
		folderName: string;
		parentFolderId?: string;
		parentFolderPath?: string;
	}) {
		const { mailbox, folderName, parentFolderId, parentFolderPath } = input;
		return this.request(mailbox, {
			path: "/folders",
			method: "POST",
			body: {
				folderName,
				...(parentFolderId && { parentFolderId: long(parentFolderId) }),
				...(parentFolderPath && { parentFolderPath }),
			},
		});
	}

	renameFolder({
		mailbox,
		folderId,
		folderName,
	}: Folder & { folderName: string }) {
		return this.request(mailbox, {
			path: `/folders/${folderId}`,
			method: "PUT",
			body: { mode: "rename", folderName },
		});
	}

	moveFolder(
		input: Folder & { parentFolderId?: string; previousFolderId?: string },
	) {
		const { mailbox, folderId, parentFolderId, previousFolderId } = input;
		return this.request(mailbox, {
			path: `/folders/${folderId}`,
			method: "PUT",
			body: {
				mode: "move",
				...(parentFolderId && { parentFolderId: long(parentFolderId) }),
				...(previousFolderId && { previousFolderId: long(previousFolderId) }),
			},
		});
	}

	createLabel(input: { mailbox: string; displayName: string; color?: string }) {
		const { mailbox, displayName, color } = input;
		return this.request(mailbox, {
			path: "/labels",
			method: "POST",
			body: { displayName, ...(color && { color }) },
		});
	}

	updateLabel(input: Label & { displayName?: string; color?: string }) {
		const { mailbox, labelId, displayName, color } = input;
		return this.request(mailbox, {
			path: `/labels/${labelId}`,
			method: "PUT",
			body: {
				...(displayName && { displayName }),
				...(color && { color }),
			},
		});
	}

	moveMessage(input: Message & { destinationFolderId: string }) {
		return this.updateMessage(input, {
			mode: "moveMessage",
			destfolderId: long(input.destinationFolderId),
		});
	}

	setFlag(
		input: Message & {
			flag: "info" | "important" | "followup" | "flag_not_set";
		},
	) {
		return this.updateMessage(input, { mode: "setFlag", flagid: input.flag });
	}

	setLabel(input: Message & { labelId: string; add: boolean }) {
		return this.updateMessage(input, {
			mode: input.add ? "applyLabel" : "removeLabel",
			labelId: [long(input.labelId)],
		});
	}

	setSpam(input: Message & { spam: boolean }) {
		return this.updateMessage(input, {
			mode: input.spam ? "moveToSpam" : "markNotSpam",
		});
	}

	private updateMessage(
		{ mailbox, messageId }: Message,
		changes: Record<string, unknown>,
	) {
		return this.request(mailbox, {
			path: "/updatemessage",
			method: "PUT",
			body: { ...changes, messageId: [long(messageId)] },
		});
	}
}
