import assert from "node:assert/strict";
import test from "node:test";
import { harness, personal, team } from "./harness.js";

const verified = { ...personal, signatures: "write" as const };
const reader = { ...personal, name: "reader", signatures: "read" as const };
const locked = { ...verified, name: "locked", writable: false };
const shared = {
	...team,
	signatures: "write" as const,
	from: "team@example.org",
};
const template = {
	mailbox: "me",
	confirm: true,
	to: "recipient@example.org",
	subject: "Welcome",
	content: "Hello",
};
const signatureId = "1234567890123456789";
const fields = { name: "Work", content: "<b>Regards</b>", position: 0 };
const signature = { mailbox: "me", confirm: true, ...fields };

test("template saves only with the selected personal mailbox's fixed sender", async (t) => {
	const other = {
		...personal,
		name: "other",
		id: "987",
		from: "other@example.org",
	};
	const { data, error, calls } = await harness(t, [
		personal,
		other,
		shared,
		locked,
		{ ...personal, name: "missing", from: undefined },
	]);
	await data("save_personal_template", { ...template, mailbox: "other" });
	for (const override of [
		{ mode: "send" },
		{ from: personal.from },
		{ fromAddress: personal.from },
		{ confirm: false },
		{ to: undefined },
		{ subject: "Hello\r\nBcc: other@example.org" },
		{ mailbox: "team" },
		{ mailbox: "locked" },
		{ mailbox: "missing" },
		{ mailbox: "unknown" },
	]) {
		await error("save_personal_template", { ...template, ...override });
	}
	assert.deepEqual(calls, [
		{
			mailbox: "other",
			request: {
				path: "/api/accounts/987/messages",
				method: "POST",
				body: {
					mode: "template",
					fromAddress: other.from,
					toAddress: template.to,
					subject: template.subject,
					content: template.content,
					mailFormat: "plaintext",
				},
			},
		},
	]);
});

test("signatures use the user endpoint and preserve long IDs", async (t) => {
	const { data, calls } = await harness(t, [reader, verified]);
	await data("list_signatures", { mailbox: "reader" });
	await data("list_signatures", { mailbox: "me", signatureId });
	await data("create_signature", signature);
	await data("update_signature", { ...signature, signatureId, position: 1 });
	const path = "/api/accounts/signature";
	assert.deepEqual(calls, [
		{ mailbox: "reader", request: { path, method: "GET" } },
		{
			mailbox: "me",
			request: { path, method: "GET", query: { id: signatureId } },
		},
		{ mailbox: "me", request: { path, method: "POST", body: fields } },
		{
			mailbox: "me",
			request: {
				path,
				method: "PUT",
				body: { ...fields, id: signatureId, position: 1 },
			},
		},
	]);
});

test("each signature request checks the selected alias and its own permissions", async (t) => {
	const { data, error, calls } = await harness(t, [
		verified,
		reader,
		locked,
		shared,
		{ ...personal, name: "unverified" },
	]);
	const denied = ["unknown", "team", "unverified"];
	for (const mailbox of denied) await error("list_signatures", { mailbox });
	for (const mailbox of [...denied, "reader", "locked"]) {
		await error("create_signature", { ...signature, mailbox });
		await error("update_signature", { ...signature, mailbox, signatureId });
	}
	for (const override of [
		{ confirm: undefined },
		{ position: 2 },
		{ assignUsers: "other@example.org" },
		{ unassignUsers: "other@example.org" },
	]) {
		await error("create_signature", { ...signature, ...override });
		await error("update_signature", { ...signature, signatureId, ...override });
	}
	await error("update_signature", signature);
	await error("list_signatures", { mailbox: "me", signatureId: "../" });
	assert.deepEqual(calls, []);
	await data("list_signatures", { mailbox: "locked" });
	assert.deepEqual(calls, [
		{
			mailbox: "locked",
			request: { path: "/api/accounts/signature", method: "GET" },
		},
	]);
});

test("tool discovery respects personal capabilities", async (t) => {
	const { client } = await harness(t, [shared, locked]);
	const names = (await client.listTools()).tools.map((tool) => tool.name);
	assert.ok(names.includes("list_signatures"));
	for (const name of [
		"create_signature",
		"update_signature",
		"save_personal_template",
	])
		assert.ok(!names.includes(name));

	const unverified = await harness(t, [personal, shared]);
	const tools = (await unverified.client.listTools()).tools;
	assert.ok(!tools.some((tool) => tool.name.includes("signature")));
});
