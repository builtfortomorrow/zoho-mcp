import assert from "node:assert/strict";
import { test } from "node:test";
import { harness, personal, team } from "./harness.js";

const messageId = "456";
const attachmentId = "11";
const commentId = "12";
const threadId = "13";
const tag = { tagName: "Review", tagColor: "#FF5733" };
const draft = {
	to: "review@example.org",
	subject: "Review",
	content: "Details",
};
const signature = { name: "Work", content: "Regards", position: 0 };

const common = {
	set_archived: { messageId, archived: true },
	set_read: { messageId, read: true },
};
const sharedWrites = {
	...common,
	assign_message: { messageId, assignee: "42" },
	unassign_message: { messageId },
	set_tag: { messageId, tagId: "21", add: true },
	add_comment: { messageId, content: "Review" },
	edit_comment: { messageId, commentId, content: "Updated" },
	set_comment_liked: { messageId, commentId, liked: true },
	set_comments_enabled: { messageId, enabled: true },
	add_invitees: { messageId, inviteeIds: ["42"] },
	set_invite_access: { messageId, enabled: true },
	create_tag: tag,
	update_tag: { ...tag, tagId: "21" },
	set_attachment_tags: { messageId, attachmentId, add: true, tagIds: ["21"] },
	set_attachment_favorite: { messageId, attachmentId, favorite: true },
	mark_all_read: {},
	set_followed: { messageId, followed: true },
	set_liked: { messageId, liked: true },
	set_spam: { messageId, spam: true },
	set_trashed: { messageId, trashed: true },
};
const personalWrites = {
	...common,
	save_personal_draft: draft,
	save_personal_template: draft,
	create_signature: signature,
	update_signature: { ...signature, signatureId: "22" },
	create_folder: { folderName: "Review" },
	rename_folder: { folderId: "31", folderName: "Review" },
	move_folder: { folderId: "31", parentFolderId: "32" },
	create_label: { displayName: "Review" },
	update_label: { labelId: "41", displayName: "Review" },
	move_message: { messageId, destinationFolderId: "32" },
	set_flag: { messageId, flag: "important" },
	set_label: { messageId, labelId: "41", add: true },
	set_personal_spam: { messageId, spam: true },
	set_thread_read: { threadId, read: true },
	set_thread_spam: { threadId, spam: true },
	set_thread_flag: { threadId, flagId: "2" },
	set_thread_label: { threadId, labelId: "41", add: true },
	remove_all_thread_labels: { threadId },
};

for (const [writable, fixtures] of [
	[team, sharedWrites],
	[{ ...personal, signatures: "write" }, personalWrites],
] as const) {
	test(`${writable.kind} writes require confirmation and a writable alias`, async (t) => {
		const locked = { ...writable, name: "locked", id: "999", writable: false };
		const { client, calls, error } = await harness(t, [writable, locked]);
		const { tools } = await client.listTools();
		const registered = tools
			.filter((tool) => !tool.annotations?.readOnlyHint)
			.map((tool) => tool.name);
		assert.deepEqual(registered.sort(), Object.keys(fixtures).sort());

		for (const [name, fields] of Object.entries(fixtures)) {
			await t.test(name, async () => {
				const args = { ...fields, mailbox: writable.name };
				assert.match(await error(name, args), /confirm/i);
				assert.match(
					await error(name, { ...args, confirm: false }),
					/confirm/i,
				);
				const denial = await error(name, {
					...fields,
					mailbox: locked.name,
					confirm: true,
				});
				assert.match(denial, /read-only|disabled for this mailbox/i);
				assert.deepEqual(calls, []);
			});
		}
	});
}
