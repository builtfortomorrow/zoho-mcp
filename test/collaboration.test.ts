import assert from "node:assert/strict";
import { test } from "node:test";
import { harness, personal, team } from "./harness.js";

const message = { mailbox: "team", messageId: "456", confirm: true };
const comment = { ...message, commentId: "789" };
const base = "/api/v2/sharedmailbox/123/messages/456";

test("comment writes separate routing and confirmation from content and privacy", async (t) => {
	const { data, calls } = await harness(t);
	const reply = {
		content: "Review",
		replyTo: "789",
		isPrivate: true,
		privateZuid: "1234567890123456789",
	};
	await data("add_comment", { ...message, ...reply });
	await data("edit_comment", { ...comment, content: "Updated" });
	await data("edit_comment", { ...comment, isPrivate: false });
	assert.deepEqual(
		calls.map((c) => c.request),
		[
			{ method: "POST", path: `${base}/comments`, body: reply },
			{
				method: "PUT",
				path: `${base}/comments/789`,
				body: { content: "Updated" },
			},
			{
				method: "PUT",
				path: `${base}/comments/789`,
				body: { isPrivate: false },
			},
		],
	);
});

test("privacy-only edits require a recipient exactly for private comments", async (t) => {
	const { error, data, calls } = await harness(t);
	const privateZuid = "1234567890123456789";
	for (const change of [
		{ isPrivate: false, privateZuid },
		{ isPrivate: true },
	]) {
		assert.equal(
			await error("edit_comment", { ...comment, ...change }),
			"Provide privateZuid exactly when isPrivate is true",
		);
	}
	await data("edit_comment", { ...comment, isPrivate: true, privateZuid });
	assert.deepEqual(calls, [
		{
			mailbox: "team",
			request: {
				method: "PUT",
				path: `${base}/comments/789`,
				body: { isPrivate: true, privateZuid },
			},
		},
	]);
});

test("likes, commenting and invite access use bodyless PUTs in both directions", async (t) => {
	const { data, calls } = await harness(t);
	for (const enabled of [true, false]) {
		await data("set_comment_liked", { ...comment, liked: enabled });
		await data("set_comments_enabled", { ...message, enabled });
		await data("set_invite_access", { ...message, enabled });
	}
	assert.deepEqual(
		calls,
		[
			"comments/789/like",
			"comments/enable",
			"invitees/enable",
			"comments/789/unlike",
			"comments/disable",
			"invitees/disable",
		].map((path) => ({
			mailbox: "team",
			request: { method: "PUT", path: `${base}/${path}` },
		})),
	);
});

test("invitees accept either numeric strings or emails", async (t) => {
	const { data, calls } = await harness(t);
	const bodies = [
		{ inviteeIds: ["1234567890123456789", "2"] },
		{ inviteeEmails: ["a@example.org"] },
	];
	for (const body of bodies)
		await data("add_invitees", { ...message, ...body });
	assert.deepEqual(
		calls.map((c) => c.request),
		bodies.map((body) => ({ method: "POST", path: `${base}/invitees`, body })),
	);
});

test("invalid collaboration writes fail before transport", async (t) => {
	const { data, calls } = await harness(t, [
		team,
		personal,
		{ ...team, name: "locked", writable: false },
	]);
	for (const args of [
		{},
		{ inviteeIds: [] },
		{ inviteeIds: ["a"] },
		{ inviteeEmails: ["bad"] },
		{ inviteeIds: ["1"], inviteeEmails: ["a@example.org"] },
		{ inviteeIds: Array.from({ length: 51 }, (_, i) => String(i + 1)) },
	])
		await assert.rejects(data("add_invitees", { ...message, ...args }));
	for (const args of [
		{ confirm: false },
		{ mailbox: "me" },
		{ mailbox: "locked" },
		{ content: " " },
		{ content: "x".repeat(10001) },
		{ isPrivate: true },
		{ privateZuid: "1" },
	])
		await assert.rejects(
			data("add_comment", { ...message, content: "Review", ...args }),
		);
	await assert.rejects(data("edit_comment", comment));
	await assert.rejects(
		data("edit_comment", {
			...comment,
			content: "Edit",
			deleteAttachmentIds: ["1"],
		}),
	);
	await assert.rejects(
		data("set_comment_liked", { ...comment, commentId: "../1", liked: true }),
	);
	assert.deepEqual(calls, []);
});
