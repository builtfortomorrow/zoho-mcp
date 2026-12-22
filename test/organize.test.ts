import assert from "node:assert/strict";
import { test } from "node:test";
import { harness, personal, team } from "./harness.js";

const base = "/api/v2/sharedmailbox/123";
const box = { mailbox: "team", confirm: true };
const message = { ...box, messageId: "456" };
const attachment = { ...message, attachmentId: "789" };
const tag = { tagName: "Review", tagColor: "#FF5733" };

test("a writable personal mailbox cannot enable shared organization tools", async (t) => {
	const { client } = await harness(t, [{ ...team, writable: false }, personal]);
	const { tools } = await client.listTools();
	for (const name of [
		"create_tag",
		"update_tag",
		"set_attachment_tags",
		"set_attachment_favorite",
		"mark_all_read",
		"set_followed",
		"set_liked",
		"set_spam",
		"set_trashed",
	]) {
		assert.ok(!tools.some((tool) => tool.name === name), name);
	}
});

test("shared tag writes send only the new name and color", async (t) => {
	const { data, calls } = await harness(t);
	await data("create_tag", { ...box, ...tag });
	await data("update_tag", { ...box, ...tag, tagId: "Needs review" });
	await data("update_tag", { ...box, ...tag, tagId: "55" });
	assert.deepEqual(
		calls.map((c) => c.request),
		[
			{ method: "POST", path: `${base}/tags`, body: tag },
			{ method: "PUT", path: `${base}/tags/Needs%20review`, body: tag },
			{ method: "PUT", path: `${base}/tags/55`, body: tag },
		],
	);
});

test("attachment updates separate tag lists from file type filters", async (t) => {
	const { data, calls } = await harness(t);
	const path = `${base}/messages/456/attachments/789`;
	const tagIds = ["55", "66"];
	const tagNames = ["Review"];
	await data("set_attachment_tags", { ...attachment, add: true, tagIds });
	await data("set_attachment_tags", {
		...attachment,
		add: false,
		tagNames,
		fileType: "image",
	});
	await data("set_attachment_favorite", {
		...attachment,
		favorite: true,
		fileType: "102",
	});
	await data("set_attachment_favorite", { ...attachment, favorite: false });
	assert.deepEqual(
		calls.map((c) => c.request),
		[
			{
				method: "PUT",
				path: `${path}/tags/add`,
				query: { fileType: "0" },
				body: { tagIds },
			},
			{
				method: "PUT",
				path: `${path}/tags/remove`,
				query: { fileType: "image" },
				body: { tagNames },
			},
			{ method: "PUT", path: `${path}/favorite`, query: { fileType: "102" } },
			{ method: "PUT", path: `${path}/unfavorite`, query: { fileType: "0" } },
		],
	);
});

test("shared message actions use bodyless PUTs, including trash and restore", async (t) => {
	const { data, calls } = await harness(t);
	await data("mark_all_read", box);
	for (const field of ["followed", "liked", "spam", "trashed"]) {
		await data(`set_${field}`, { ...message, [field]: true });
		await data(`set_${field}`, { ...message, [field]: false });
	}
	const actions = [
		"follow",
		"unfollow",
		"like",
		"unlike",
		"spam",
		"notspam",
		"trash",
		"trash/restore",
	];
	assert.deepEqual(
		calls,
		["read-all", ...actions.map((action) => `456/${action}`)].map((path) => ({
			mailbox: "team",
			request: { method: "PUT", path: `${base}/messages/${path}` },
		})),
	);
});

test("organization writes check the selected shared mailbox on every call", async (t) => {
	const { data, error, calls } = await harness(t, [
		team,
		{ ...team, name: "locked", id: "234", writable: false },
		{ ...team, name: "other", id: "345" },
	]);
	await data("mark_all_read", { ...box, mailbox: "other" });
	assert.equal(
		await error("mark_all_read", { ...box, mailbox: "locked" }),
		"Mailbox is read-only",
	);
	await data("mark_all_read", box);
	assert.deepEqual(calls, [
		{
			mailbox: "other",
			request: {
				method: "PUT",
				path: "/api/v2/sharedmailbox/345/messages/read-all",
			},
		},
		{
			mailbox: "team",
			request: { method: "PUT", path: `${base}/messages/read-all` },
		},
	]);
});

test("invalid or unconfirmed writes never reach Zoho", async (t) => {
	const { data, calls } = await harness(t);
	await assert.rejects(data("mark_all_read", { mailbox: "team" }));
	await assert.rejects(data("mark_all_read", { ...box, mailbox: "me" }));
	await assert.rejects(
		data("set_trashed", { ...message, trashed: true, confirm: false }),
	);
	await assert.rejects(
		data("create_tag", { ...box, ...tag, tagColor: "x".repeat(21) }),
	);
	await assert.rejects(data("update_tag", { ...box, ...tag, tagId: ".." }));
	await assert.rejects(
		data("set_attachment_favorite", {
			...attachment,
			attachmentId: "../1",
			favorite: true,
		}),
	);
	for (const fields of [
		{},
		{ tagIds: [] },
		{ tagIds: ["1"], tagNames: ["Review"] },
		{ tagIds: Array(51).fill("1") },
	]) {
		await assert.rejects(
			data("set_attachment_tags", { ...attachment, add: true, ...fields }),
		);
	}
	assert.deepEqual(calls, []);
});
