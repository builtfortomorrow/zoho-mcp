import assert from "node:assert/strict";
import { test } from "node:test";
import { harness, personal } from "./harness.js";

const message = { mailbox: "me", folderId: "123", messageId: "456" };
const path = "/api/accounts/789/folders/123/messages/456";
const thread = {
	mailbox: "me",
	threadId: "1234567890123456789",
	confirm: true,
};

test("personal headers and metadata use folder-scoped reads", async (t) => {
	const { data, calls } = await harness(t);
	await data("get_message_header", message);
	await data("get_message_header", { ...message, raw: true });
	await data("get_message_metadata", message);
	assert.deepEqual(
		calls.map((c) => c.request),
		[
			{ path: `${path}/header`, query: { raw: "false" } },
			{ path: `${path}/header`, query: { raw: "true" } },
			{ path: `${path}/details` },
		],
	);
});

test("discover inline images and download by cid with or without a filename", async (t) => {
	const info = {
		attachments: [],
		inline: [
			{
				cid: "image.1@example.org",
				attachmentName: "A & B.png",
				attachmentId: "789",
			},
		],
	};
	const { data, calls } = await harness(t, [personal], async (request) =>
		request.binary ? "YWJj" : info,
	);
	const listed = await data("list_attachments", message);
	assert.deepEqual(calls[0].request, {
		path: `${path}/attachmentinfo`,
		query: { includeInline: "true" },
	});
	assert.deepEqual(listed, info);
	const { cid: contentId, attachmentName: fileName } = listed.inline[0];
	for (const query of [{ contentId }, { contentId, fileName }]) {
		assert.deepEqual(
			await data("download_inline_image", { ...message, ...query }),
			{ base64: "YWJj" },
		);
		assert.deepEqual(calls.at(-1)?.request, {
			path: `${path}/inline`,
			binary: true,
			query,
		});
	}
});

test("a writable personal mailbox cannot enable writes on a read-only alias", async (t) => {
	const { data, calls } = await harness(t, [
		personal,
		{ ...personal, name: "readonly", id: "987", writable: false },
	]);
	await assert.rejects(
		data("set_thread_spam", { ...thread, mailbox: "readonly", spam: true }),
	);
	assert.deepEqual(calls, []);
});

test("personal thread actions use fixed PUT modes and exact long IDs", async (t) => {
	const { data, calls } = await harness(t);
	for (const [name, args, mode, extra] of [
		["set_thread_read", { read: true }, "markAsRead", ""],
		["set_thread_read", { read: false }, "markAsUnread", ""],
		["set_thread_spam", { spam: true }, "moveToSpam", ""],
		["set_thread_spam", { spam: false }, "markNotSpam", ""],
		["set_thread_flag", { flagId: "2" }, "setFlag", ',"flagId":"2"'],
		[
			"set_thread_label",
			{ add: true, labelId: "9007199254740993" },
			"applyLabel",
			',"labelId":[9007199254740993]',
		],
		[
			"set_thread_label",
			{ add: false, labelId: "32" },
			"removeLabel",
			',"labelId":[32]',
		],
		["remove_all_thread_labels", {}, "removeAllLabels", ""],
	] as const) {
		await data(name, { ...thread, ...args });
		const request = calls.at(-1)?.request;
		assert.equal(request?.path, "/api/accounts/789/updatethread");
		assert.equal(request?.method, "PUT");
		assert.equal(
			JSON.stringify(request?.body),
			`{"mode":"${mode}"${extra},"threadId":[${thread.threadId}]}`,
		);
	}
	assert.equal(calls.length, 8);
});

test("thread actions preserve folder and archive restrictions", async (t) => {
	const { data, calls } = await harness(t);
	await data("set_thread_read", {
		...thread,
		read: true,
		threadId: "42",
		folderId: "78",
		isArchive: false,
	});
	assert.deepEqual(JSON.parse(JSON.stringify(calls[0].request.body)), {
		mode: "markAsRead",
		threadId: [42],
		folderId: "78",
		isFolderSpecific: true,
		isArchive: false,
	});
});

test("reject wrong mailbox kind, invalid identifiers and unconfirmed or arbitrary writes", async (t) => {
	const { data, calls } = await harness(t);
	await assert.rejects(
		data("get_message_header", { ...message, mailbox: "team" }),
	);
	await assert.rejects(
		data("get_message_metadata", { ...message, folderId: "../" }),
	);
	await assert.rejects(data("download_inline_image", message));
	await assert.rejects(
		data("remove_all_thread_labels", { mailbox: "me", threadId: "42" }),
	);
	await assert.rejects(data("set_thread_flag", { ...thread, flagId: "4" }));
	for (const change of [
		{ mailbox: "team" },
		{ confirm: false },
		{ threadId: "1.5" },
		{ mode: "send" },
	]) {
		await assert.rejects(
			data("set_thread_read", { ...thread, read: true, ...change }),
		);
	}
	assert.deepEqual(calls, []);
});
