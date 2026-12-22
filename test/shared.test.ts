import assert from "node:assert/strict";
import { test } from "node:test";
import type { Request } from "../src/core.js";
import { SharedMail } from "../src/shared.js";

const base = "/api/v2/sharedmailbox/123";
const message = `${base}/messages/456`;

function fixture(id = "123", response: unknown = {}) {
	const calls: Parameters<Request>[0][] = [];
	const mail = new SharedMail({
		mailbox: { name: "Team", kind: "shared", id, writable: true },
		request: async (options) => {
			calls.push(options);
			return response;
		},
	});
	return { mail, calls };
}

test("lists a view using the zero-based start and an encoded mailbox address", async () => {
	const { mail, calls } = fixture("help+team@example.org");
	await mail.list("unassigned", 25, 50);
	assert.deepEqual(calls, [
		{
			path: "/api/v2/sharedmailbox/help%2Bteam%40example.org/messages/unassigned",
			query: {
				limit: "25",
				start: "50",
				fields:
					"messageId,title,fromAddress,toAddress,createdAt,unread,senderId,senderName,commentsCount,tags,summary",
			},
		},
	]);
});

test("rejects a message ID or path as a view before making a request", async () => {
	const { mail, calls } = fixture();
	await assert.rejects(mail.list("456", 10, 0), RangeError);
	await assert.rejects(mail.list("../counts", 10, 0), RangeError);
	assert.deepEqual(calls, []);
});

test("reads mailbox and message resources at their respective paths", async () => {
	const { mail, calls } = fixture();
	await mail.counts();
	await mail.tags();
	await mail.get("456");
	await mail.attachments("456");
	await mail.timeline("456");
	assert.deepEqual(calls, [
		{ path: `${base}/counts` },
		{ path: `${base}/tags` },
		{ path: message },
		{ path: `${message}/attachments` },
		{ path: `${message}/timeline` },
	]);
});

test("passes the next comment cursor through unchanged after the first page", async () => {
	const page = { list: [], nextPageToken: "opaque+/=" };
	const { mail, calls } = fixture("123", page);
	assert.equal(await mail.comments("456"), page);
	await mail.comments("456", 25, page.nextPageToken);
	assert.deepEqual(calls, [
		{ path: `${message}/comments`, query: { limit: "10" } },
		{
			path: `${message}/comments`,
			query: { limit: "25", pageToken: "opaque+/=" },
		},
	]);
});

test("returns the JSON attachment with its base64 content intact", async () => {
	const file = { fileName: "note.txt", size: 2, content: "aGk=" };
	const { mail, calls } = fixture("123", file);
	assert.equal(await mail.download("456", "789"), file);
	assert.deepEqual(calls, [{ path: `${message}/attachments/789` }]);
});

test("archive and read state changes use bodyless PUTs", async () => {
	const { mail, calls } = fixture();
	await mail.archive("456", true);
	await mail.archive("456", false);
	await mail.read("456", true);
	await mail.read("456", false);
	assert.deepEqual(calls, [
		{ path: `${message}/archive`, method: "PUT" },
		{ path: `${message}/unarchive`, method: "PUT" },
		{ path: `${message}/read`, method: "PUT" },
		{ path: `${message}/unread`, method: "PUT" },
	]);
});

test("assigns by ID or email and unassigns without a body", async () => {
	const { mail, calls } = fixture();
	const id = "9007199254740993";
	const email = "agent@example.org";
	await mail.assign("456", id, true);
	await mail.assign("456", email, true);
	await mail.assign("456", email, false);
	assert.deepEqual(calls, [
		{ path: `${message}/assign`, method: "PUT", body: { assigneeId: id } },
		{
			path: `${message}/assign`,
			method: "PUT",
			body: { assigneeEmail: email },
		},
		{ path: `${message}/unassign`, method: "PUT" },
	]);
});

test("adds and removes a tag using an array of string IDs", async () => {
	const { mail, calls } = fixture();
	await mail.tag("456", "789", true);
	await mail.tag("456", "789", false);
	const body = { tagIds: ["789"] };
	assert.deepEqual(calls, [
		{ path: `${message}/tags/add`, method: "PUT", body },
		{ path: `${message}/tags/remove`, method: "PUT", body },
	]);
});
