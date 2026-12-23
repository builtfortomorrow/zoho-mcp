import assert from "node:assert/strict";
import { test } from "node:test";
import { harness, personal, team } from "./harness.js";

const base = "/api/accounts/789";
const box = { mailbox: "me" };
const write = { ...box, confirm: true };
const messageId = "1234567890123456789";
const message = { ...write, messageId };

test("personal folder and label reads use account paths", async (t) => {
	const { data, calls } = await harness(t);
	await data("get_folder", { ...box, folderId: "10" });
	await data("list_labels", box);
	await data("get_label", { ...box, labelId: "20" });
	assert.deepEqual(
		calls.map((c) => c.request),
		[
			{ path: `${base}/folders/10` },
			{ path: `${base}/labels` },
			{ path: `${base}/labels/20` },
		],
	);
});

test("personal folders support creation, rename and ordered move", async (t) => {
	const { data, calls } = await harness(t);
	await data("create_folder", {
		...write,
		folderName: "Work",
		parentFolderId: "11",
	});
	await data("rename_folder", {
		...write,
		folderId: "10",
		folderName: "Projects",
	});
	await data("move_folder", {
		...write,
		folderId: "10",
		parentFolderId: "12",
		previousFolderId: "13",
	});
	assert.deepEqual(
		calls.map((c) => JSON.parse(JSON.stringify(c.request))),
		[
			{
				path: `${base}/folders`,
				method: "POST",
				body: { folderName: "Work", parentFolderId: 11 },
			},
			{
				path: `${base}/folders/10`,
				method: "PUT",
				body: { mode: "rename", folderName: "Projects" },
			},
			{
				path: `${base}/folders/10`,
				method: "PUT",
				body: { mode: "move", parentFolderId: 12, previousFolderId: 13 },
			},
		],
	);
});

test("folder writes preserve parent paths and exact sibling IDs across aliases", async (t) => {
	const other = { ...personal, name: "other", id: "987" };
	const { data, calls } = await harness(t, [personal, other]);
	await data("create_folder", {
		...write,
		folderName: "Work",
		parentFolderPath: "/Projects",
	});
	const previousFolderId = "9007199254740993";
	await data("move_folder", {
		...write,
		mailbox: other.name,
		folderId: "10",
		previousFolderId,
	});
	assert.deepEqual(calls[0].request.body, {
		folderName: "Work",
		parentFolderPath: "/Projects",
	});
	assert.equal(calls[1].request.path, "/api/accounts/987/folders/10");
	assert.equal(
		JSON.stringify(calls[1].request.body),
		`{"mode":"move","previousFolderId":${previousFolderId}}`,
	);
});

test("label updates send only requested fields", async (t) => {
	const { data, calls } = await harness(t);
	await data("create_label", { ...write, displayName: "Work" });
	await data("update_label", { ...write, labelId: "20", color: "#12aBcF" });
	assert.deepEqual(
		calls.map((c) => c.request),
		[
			{ path: `${base}/labels`, method: "POST", body: { displayName: "Work" } },
			{ path: `${base}/labels/20`, method: "PUT", body: { color: "#12aBcF" } },
		],
	);
});

test("message updates target a single exact JSON long with V1 modes and field casing", async (t) => {
	const { data, calls } = await harness(t);
	await data("move_message", { ...message, destinationFolderId: "10" });
	await data("set_flag", { ...message, flag: "important" });
	await data("set_flag", { ...message, flag: "flag_not_set" });
	for (const add of [true, false])
		await data("set_label", { ...message, labelId: "20", add });
	for (const spam of [true, false])
		await data("set_personal_spam", { ...message, spam });
	const changes = calls.map(({ request }) => {
		assert.equal(request.method, "PUT");
		assert.equal(request.path, `${base}/updatemessage`);
		const { messageId: ids, ...fields } = request.body ?? {};
		assert.equal(JSON.stringify(ids), `[${messageId}]`);
		return JSON.parse(JSON.stringify(fields));
	});
	assert.deepEqual(changes, [
		{ mode: "moveMessage", destfolderId: 10 },
		{ mode: "setFlag", flagid: "important" },
		{ mode: "setFlag", flagid: "flag_not_set" },
		{ mode: "applyLabel", labelId: [20] },
		{ mode: "removeLabel", labelId: [20] },
		{ mode: "moveToSpam" },
		{ mode: "markNotSpam" },
	]);
});

test("invalid or unapproved changes never reach Zoho", async (t) => {
	const { error, calls } = await harness(t);
	await error("get_folder", { mailbox: "team", folderId: "10" });
	await error("set_flag", { ...box, messageId, flag: "info" });
	await error("set_flag", { ...message, flag: "other" });
	await error("set_personal_spam", { ...message, mailbox: "team", spam: true });
	await error("move_message", { ...message, destinationFolderId: "../10" });
	await error("move_folder", { ...write, folderId: "10" });
	await error("move_folder", {
		...write,
		folderId: "10",
		parentFolderId: "10",
	});
	await error("create_folder", {
		...write,
		folderName: "Work",
		parentFolderId: "10",
		parentFolderPath: "/Work",
	});
	await error("update_label", { ...write, labelId: "20" });
	await error("create_label", { ...write, displayName: "Work", color: "red" });
	assert.deepEqual(calls, []);
});

test("shared write access does not expose personal writes", async (t) => {
	const { client } = await harness(t, [team, { ...personal, writable: false }]);
	const names = (await client.listTools()).tools.map((tool) => tool.name);
	assert.ok(names.includes("list_labels"));
	for (const name of [
		"create_folder",
		"rename_folder",
		"move_folder",
		"create_label",
		"update_label",
		"move_message",
		"set_flag",
		"set_label",
		"set_personal_spam",
	]) {
		assert.ok(!names.includes(name), name);
	}
});
