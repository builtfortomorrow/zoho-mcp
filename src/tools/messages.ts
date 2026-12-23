import { z } from "zod/v4";
import { numericId } from "../config.js";
import type { MailboxRegistry } from "../mailbox/registry.js";
import { PersonalMail } from "../personal.js";
import { replyHeaders } from "../reply.js";
import { searchShared } from "../search.js";
import { SharedMail } from "../shared.js";
import {
	box,
	confirm,
	InputError,
	message,
	page,
	type Tool,
} from "../tools.js";

function folder(id?: string) {
	if (!id) throw new InputError("Choose a folderId from list_folders");
	return id;
}

export function register(registry: MailboxRegistry, tool: Tool) {
	const detail = {
		...message,
		folderId: numericId.optional().describe("Required for personal mail"),
	};
	const view = z.enum([
		"all",
		"unread",
		"assigned",
		"unassigned",
		"archived",
		"spam",
		"trash",
		"sent",
	]);
	function shared(name: string, write = false) {
		const entry = registry.resolve(name, write);
		if (entry.mailbox.kind !== "shared")
			throw new InputError("Shared mailbox required");
		return new SharedMail(entry);
	}
	async function getMessage(a: z.output<z.ZodObject<typeof detail>>) {
		const entry = registry.resolve(a.mailbox);
		if (entry.mailbox.kind === "shared")
			return { data: await new SharedMail(entry).get(a.messageId) };
		return new PersonalMail(entry).get(folder(a.folderId), a.messageId);
	}

	tool("list_mailboxes", "List allowed aliases and capabilities", {}, () =>
		registry.list(),
	);
	if (registry.has("personal")) {
		tool("list_folders", "Personal folders", box, (a) => {
			const entry = registry.resolve(a.mailbox);
			if (entry.mailbox.kind !== "personal")
				throw new InputError("Personal mailbox required");
			return new PersonalMail(entry).folders();
		});
	}
	tool(
		"list_messages",
		"Shared: choose view; continue with nextPageToken as pageToken. Personal: supply folderId. Offset starts at zero.",
		{
			...box,
			...page,
			view: view.optional(),
			folderId: numericId.optional(),
			pageToken: z.string().min(1).max(50000).optional(),
		},
		(a) => {
			const entry = registry.resolve(a.mailbox);
			if (entry.mailbox.kind === "personal") {
				if (a.view || a.pageToken)
					throw new InputError("Views and cursors are shared-only");
				return new PersonalMail(entry).list(
					folder(a.folderId),
					a.limit,
					a.offset,
				);
			}
			if (a.folderId) throw new InputError("Folders are personal-only");
			if (a.offset && a.pageToken)
				throw new InputError("Use pageToken or offset, not both");
			return new SharedMail(entry).list(
				a.view ?? "all",
				a.limit,
				a.offset,
				a.pageToken,
			);
		},
	);
	tool(
		"get_message",
		"Read one message. For shared messages, prefer htmlSummary when available.",
		detail,
		getMessage,
	);
	tool(
		"search_messages",
		"Personal: Zoho query. Shared: literal subject/sender/summary search. Set pages (1–5), limit per page. Continue with nextPageToken as pageToken or else nextOffset, even if no matches.",
		{
			...box,
			...page,
			query: z.string().trim().min(1).max(500),
			view: view.optional(),
			pages: z.int().min(1).max(5).optional(),
			pageToken: z.string().min(1).max(50000).optional(),
		},
		async (a) => {
			const entry = registry.resolve(a.mailbox);
			if (entry.mailbox.kind === "personal") {
				if (a.view || a.pages || a.pageToken)
					throw new InputError("Views, pages and cursors are shared-only");
				return new PersonalMail(entry).search(a.query, a.limit, a.offset);
			}
			if (a.offset && a.pageToken)
				throw new InputError("Use pageToken or offset, not both");
			return searchShared(new SharedMail(entry), a);
		},
	);
	tool("list_attachments", "List attachments", detail, (a) => {
		const entry = registry.resolve(a.mailbox);
		return entry.mailbox.kind === "shared"
			? new SharedMail(entry).attachments(a.messageId)
			: new PersonalMail(entry).attachments(folder(a.folderId), a.messageId);
	});
	tool(
		"download_attachment",
		"Return bounded attachment as base64; never execute it",
		{ ...detail, attachmentId: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/) },
		async (a) => {
			const entry = registry.resolve(a.mailbox);
			if (entry.mailbox.kind === "shared") {
				const id = numericId.safeParse(a.attachmentId);
				if (!id.success)
					throw new InputError(
						"Choose a numeric attachmentId from list_attachments for shared mail",
					);
				return new SharedMail(entry).download(a.messageId, id.data);
			}
			const base64 = await new PersonalMail(entry).download(
				folder(a.folderId),
				a.messageId,
				a.attachmentId,
			);
			return { base64 };
		},
	);
	if (registry.has("shared")) {
		tool("get_mailbox_counts", "Shared mailbox counts", box, (a) =>
			shared(a.mailbox).counts(),
		);
		tool("get_message_timeline", "Shared message activity", message, (a) =>
			shared(a.mailbox).timeline(a.messageId),
		);
		tool(
			"list_comments",
			"Shared message comments. Pass nextPageToken as pageToken for the next page.",
			{
				...message,
				limit: page.limit.default(10),
				pageToken: z.string().min(1).max(50000).optional(),
			},
			(a) => shared(a.mailbox).comments(a.messageId, a.limit, a.pageToken),
		);
		tool("list_tags", "Shared mailbox tags", box, (a) =>
			shared(a.mailbox).tags(),
		);
	}
	tool(
		"prepare_reply",
		"Prepare a reviewable reply in chat only. Supply your proposed text; no save in Zoho, no send.",
		{ ...detail, content: z.string().trim().min(1).max(50000) },
		async (a) => {
			const original = await getMessage(a);
			return {
				status: "preview_only",
				mailbox: a.mailbox,
				messageId: a.messageId,
				content: a.content,
				original,
			};
		},
	);
	if (registry.hasWritable()) {
		const writer = (name: string) => {
			const entry = registry.resolve(name, true);
			return entry.mailbox.kind === "shared"
				? new SharedMail(entry)
				: new PersonalMail(entry);
		};
		tool(
			"set_archived",
			"Archive or restore a message",
			{ ...message, ...confirm, archived: z.boolean() },
			(a) => writer(a.mailbox).archive(a.messageId, a.archived),
			true,
		);
		tool(
			"set_read",
			"Mark read or unread",
			{ ...message, ...confirm, read: z.boolean() },
			(a) => writer(a.mailbox).read(a.messageId, a.read),
			true,
		);
	}
	if (registry.hasWritable("shared")) {
		tool(
			"assign_message",
			"Assign a shared message",
			{ ...message, ...confirm, assignee: z.union([numericId, z.email()]) },
			(a) => shared(a.mailbox, true).assign(a.messageId, a.assignee, true),
			true,
		);
		tool(
			"unassign_message",
			"Clear assignment on a shared message",
			{ ...message, ...confirm },
			(a) => shared(a.mailbox, true).assign(a.messageId, "", false),
			true,
		);
		tool(
			"set_tag",
			"Add or remove existing shared tag",
			{ ...message, ...confirm, tagId: numericId, add: z.boolean() },
			(a) => shared(a.mailbox, true).tag(a.messageId, a.tagId, a.add),
			true,
		);
	}
	if (registry.list().some((mailbox) => mailbox.personalDraft)) {
		tool(
			"save_personal_draft",
			"Request a personal draft (draft mode only). For a reply, provide the original personal message ID and verify recipient and subject. Check Drafts in Zoho before retrying.",
			{
				...box,
				...confirm,
				to: z.email(),
				from: z.email().optional(),
				replyToMessageId: numericId.optional(),
				subject: z
					.string()
					.min(1)
					.max(998)
					.regex(/^[^\r\n]+$/),
				content: z.string().min(1).max(50000),
			},
			async (a) => {
				const entry = registry.resolve(a.mailbox, true);
				const { from, aliases } = entry.mailbox;
				if (entry.mailbox.kind !== "personal")
					throw new InputError("Personal mailbox required");
				if (!from) throw new InputError("Drafts disabled for this mailbox");
				const sender = a.from ?? from;
				if (sender !== from && !aliases?.includes(sender))
					throw new InputError("Unknown sender for this mailbox");
				const client = new PersonalMail({
					...entry,
					mailbox: { ...entry.mailbox, from: sender },
				});
				const reply = a.replyToMessageId
					? replyHeaders(await client.original(a.replyToMessageId))
					: undefined;
				return client.draft(a.to, a.subject, a.content, reply);
			},
			true,
		);
	}
}
