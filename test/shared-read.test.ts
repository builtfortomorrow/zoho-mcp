import assert from "node:assert/strict";
import { test } from "node:test";
import { harness } from "./harness.js";

const base = "/api/v2/sharedmailbox/123";
const message = { mailbox: "team", messageId: "456" };

test("shared message filters use Zoho's zero-based start and support forward and backward cursors", async (t) => {
	const page = {
		messages: [],
		nextPageToken: "abc+/=",
		previousPageToken: "prev=",
	};
	const { data, calls } = await harness(t, undefined, async () => page);
	assert.deepEqual(
		await data("list_messages_by_tag", {
			mailbox: "team",
			tagId: "Sales & Support",
		}),
		page,
	);
	await data("list_messages_by_tag", {
		mailbox: "team",
		tagId: "123",
		offset: 200,
		limit: 200,
		pageToken: "abc+/=",
	});
	await data("list_messages_by_assignee", {
		mailbox: "team",
		assignee: "a+b@example.org",
		pageToken: "prev=",
		isPrev: true,
		lastModifiedTime: "1746172800000",
		fields: "messageId,title",
	});
	assert.deepEqual(
		calls.map((c) => c.request),
		[
			{
				path: `${base}/tags/Sales%20%26%20Support/messages`,
				query: { start: "0", limit: "10" },
			},
			{
				path: `${base}/tags/123/messages`,
				query: { start: "200", limit: "200", pageToken: "abc+/=" },
			},
			{
				path: `${base}/assigned/a%2Bb%40example.org/messages`,
				query: {
					start: "0",
					limit: "10",
					pageToken: "prev=",
					isPrev: "true",
					lastModifiedTime: "1746172800000",
					fields: "messageId,title",
				},
			},
		],
	);
});

test("forward paging preserves explicit false and disabled time filtering", async (t) => {
	const { data, calls } = await harness(t);
	await data("list_messages_by_tag", {
		mailbox: "team",
		tagId: "A/B",
		isPrev: false,
		lastModifiedTime: "-1",
	});
	await data("get_tag", { mailbox: "team", tagId: "A/B" });
	assert.deepEqual(
		calls.map((c) => c.request),
		[
			{
				path: `${base}/tags/A%2FB/messages`,
				query: {
					start: "0",
					limit: "10",
					isPrev: "false",
					lastModifiedTime: "-1",
				},
			},
			{ path: `${base}/tags/A%2FB` },
		],
	);
});

test("shared assignee accepts user IDs and both authenticated user aliases", async (t) => {
	const { data, calls } = await harness(t);
	for (const assignee of ["123", "self", "assignedToMe"]) {
		await data("list_messages_by_assignee", { mailbox: "team", assignee });
		assert.equal(
			calls.at(-1)?.request.path,
			`${base}/assigned/${assignee}/messages`,
		);
	}
});

test("shared detail and invitee reads send only documented fields", async (t) => {
	const { data, calls } = await harness(t);
	await data("get_tag", {
		mailbox: "team",
		tagId: "High #1",
		fields: "labelName",
	});
	await data("message_exists", message);
	await data("get_comment", { ...message, commentId: "789", fields: "text" });
	await data("list_invitees", { ...message, fields: "inviteeId" });
	assert.deepEqual(
		calls.map((c) => c.request),
		[
			{ path: `${base}/tags/High%20%231`, query: { fields: "labelName" } },
			{ path: `${base}/messages/456/exists` },
			{ path: `${base}/messages/456/comments/789`, query: { fields: "text" } },
			{ path: `${base}/messages/456/invitees`, query: { fields: "inviteeId" } },
		],
	);
});

test("shared reads reject personal aliases, invalid paths and out-of-range paging before transport", async (t) => {
	const { data, calls } = await harness(t);
	await assert.rejects(data("list_invitees", { ...message, mailbox: "me" }));
	await assert.rejects(data("get_tag", { mailbox: "team", tagId: ".." }));
	await assert.rejects(data("get_comment", { ...message, commentId: "../1" }));
	await assert.rejects(
		data("list_messages_by_assignee", { mailbox: "team", assignee: "other" }),
	);
	for (const invalid of [
		{ offset: -1 },
		{ limit: 0 },
		{ limit: 201 },
		{ pageToken: "" },
		{ pageToken: "x".repeat(50001) },
	]) {
		await assert.rejects(
			data("list_messages_by_tag", {
				mailbox: "team",
				tagId: "123",
				...invalid,
			}),
		);
	}
	assert.deepEqual(calls, []);
});
