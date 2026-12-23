import assert from "node:assert/strict";
import test from "node:test";
import type { Mailbox, Request } from "../src/core.js";
import { PersonalMail } from "../src/personal.js";

const account = "/api/accounts/123";
const messageId = "1234567890123456789";
const message = `${account}/folders/456/messages/${messageId}`;

function setup(from?: string, data: unknown = { value: "response" }) {
	const mailbox: Mailbox = {
		name: "test",
		kind: "personal",
		id: "123",
		writable: true,
		from,
	};
	const calls: Parameters<Request>[0][] = [];
	const request: Request = async (options) => {
		calls.push(options);
		return options.binary ? "YWJj" : data;
	};
	return { mail: new PersonalMail({ mailbox, request }), calls, data };
}

test("lists folders and messages with one-based pagination", async () => {
	const { mail, calls, data } = setup();
	assert.equal(await mail.folders(), data);
	assert.equal(await mail.list("456", 20, 0), data);
	assert.deepEqual(calls, [
		{ path: `${account}/folders` },
		{
			path: `${account}/messages/view`,
			query: { folderId: "456", limit: "20", start: "1" },
		},
	]);
});

test("search uses the current millisecond cutoff and preserves query and pagination", async (t) => {
	t.mock.method(Date, "now", () => 1711540357880);
	const { mail, calls, data } = setup();
	const query = "subject:Q&A + report";
	assert.equal(await mail.search(query, 10, 20), data);
	assert.deepEqual(calls, [
		{
			path: `${account}/messages/search`,
			query: {
				searchKey: query,
				receivedTime: "1711540357880",
				limit: "10",
				start: "21",
			},
		},
	]);
});

test("retrieves content, attachment info and base64 attachment data", async () => {
	const { mail, calls, data } = setup();
	assert.equal(await mail.get("456", messageId), data);
	assert.equal(await mail.attachments("456", messageId), data);
	assert.equal(await mail.download("456", messageId, "789"), "YWJj");
	assert.deepEqual(calls, [
		{ path: `${message}/content` },
		{ path: `${message}/attachmentinfo`, query: { includeInline: "true" } },
		{ path: `${message}/attachments/789`, binary: true },
	]);
});

test("updates both flags in either direction without rounding long IDs", async () => {
	const { mail, calls, data } = setup();
	assert.equal(await mail.archive(messageId, true), data);
	assert.equal(await mail.archive(messageId, false), data);
	assert.equal(await mail.read(messageId, true), data);
	assert.equal(await mail.read(messageId, false), data);
	const modes = [
		"archiveMails",
		"unArchiveMails",
		"markAsRead",
		"markAsUnread",
	];
	assert.equal(calls.length, modes.length);
	for (const [index, call] of calls.entries()) {
		assert.equal(call.path, `${account}/updatemessage`);
		assert.equal(call.method, "PUT");
		assert.equal(call.body?.mode, modes[index]);
		assert.equal(JSON.stringify(call.body?.messageId), `[${messageId}]`);
	}
});

test("posts only a plaintext draft with the configured sender", async () => {
	const { mail, calls, data } = setup("sender@example.com");
	assert.equal(await mail.draft("to@example.com", "Subject", "<body>"), data);
	assert.deepEqual(calls, [
		{
			path: `${account}/messages`,
			method: "POST",
			body: {
				mode: "draft",
				fromAddress: "sender@example.com",
				toAddress: "to@example.com",
				subject: "Subject",
				content: "<body>",
				mailFormat: "plaintext",
			},
		},
	]);
});

test("reply drafts accept only the two thread fields", async () => {
	const { mail, calls } = setup("sender@example.com");
	const reply = {
		inReplyTo: "<parent@example.com>",
		refHeader: "<first@example.com> <parent@example.com>",
		mode: "send",
		bccAddress: "unexpected@example.com",
	};
	await mail.draft("to@example.com", "Re: S", "C", reply);
	await mail.draft("to@example.com", "Re: S", "C", {
		inReplyTo: reply.inReplyTo,
	});
	const body = {
		mode: "draft",
		fromAddress: "sender@example.com",
		toAddress: "to@example.com",
		subject: "Re: S",
		content: "C",
		mailFormat: "plaintext",
		inReplyTo: reply.inReplyTo,
	};
	assert.deepEqual(
		calls.map((call) => call.body),
		[{ ...body, refHeader: reply.refHeader }, body],
	);
});

test("original returns only RFC thread headers and unfolds references", async () => {
	const content = [
		"Subject: private",
		"Message-Id: <parent@example.com>",
		"REFERENCES: <first@example.com>",
		"\t<second@example.com>",
		"In-Reply-To: <other@example.com>",
		"",
		"private body",
	].join("\r\n");
	const { mail, calls } = setup(undefined, { messageId, content });
	assert.deepEqual(await mail.original(messageId), {
		messageId: "<parent@example.com>",
		references: "<first@example.com> <second@example.com>",
	});
	assert.deepEqual(calls, [
		{ path: `${account}/messages/${messageId}/originalmessage` },
	]);
});

test("original falls back to In-Reply-To without References", async () => {
	const content =
		"Message-ID: <child@example.com>\nin-reply-to:\n\t<parent@example.com>\n\nbody";
	const { mail } = setup(undefined, { content });
	assert.deepEqual(await mail.original(messageId), {
		messageId: "<child@example.com>",
		references: "<parent@example.com>",
	});
});

for (const name of ["Message-ID", "References", "In-Reply-To"]) {
	test(`original rejects duplicate ${name} headers regardless of case`, async () => {
		const headers = [
			`${name}: <first@example.com>`,
			`${name.toLowerCase()}: <second@example.com>`,
		];
		if (name === "In-Reply-To")
			headers.unshift("References: <root@example.com>");
		const { mail } = setup(undefined, {
			content: `${headers.join("\r\n")}\r\n\r\nbody`,
		});
		await assert.rejects(mail.original(messageId), /Duplicate .* header/);
	});
}

test("original ignores headers in the body when thread headers are absent", async () => {
	const content =
		"Subject: S\n\nMessage-ID: <fake@example.com>\nReferences: private";
	const { mail } = setup(undefined, { content });
	assert.deepEqual(await mail.original(messageId), {
		messageId: null,
		references: null,
	});
});

test("original fails closed on malformed source", async () => {
	for (const data of [null, { content: "Message-ID: private" }]) {
		const { mail } = setup(undefined, data);
		await assert.rejects(
			mail.original(messageId),
			/^Error: Missing original message (content|header boundary)$/,
		);
	}
});

test("rejects absent and blank draft senders before requesting", async () => {
	for (const from of [undefined, "  "]) {
		const { mail, calls } = setup(from);
		await assert.rejects(
			mail.draft("to@example.com", "S", "C"),
			/mailbox\.from/,
		);
		assert.equal(calls.length, 0);
	}
});
