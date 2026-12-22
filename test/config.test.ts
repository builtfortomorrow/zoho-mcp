import assert from "node:assert/strict";
import test from "node:test";
import { connections, numericId } from "../src/config.js";
import { parseConfigJson } from "../src/config-json.js";
import { replyHeaders } from "../src/reply.js";

const box = { account: "TEAM", kind: "shared", id: "123", name: "sales" };
function load(...entries: unknown[]) {
	return loadRaw(JSON.stringify(entries));
}
function loadRaw(raw: string) {
	return connections({
		AI_MCP_ZOHO_MAILBOXES: raw,
		AI_MCP_ZOHO_TEAM_CLIENT_ID: "fixture",
		AI_MCP_ZOHO_TEAM_CLIENT_SECRET: "fixture",
		AI_MCP_ZOHO_TEAM_REFRESH_TOKEN: "fixture",
	});
}
test("mailboxes reject repeated keys before applying permissions or defaults", () => {
	for (const fields of [
		'"writable":false,"id":"123","writable":true',
		'"writable":true,"id":"123","writ\\u0061ble" : false',
		'"\\u0069d":"456","id":"123"',
	]) {
		const raw = `[{"account":"TEAM","kind":"shared","name":"sales",${fields}}]`;
		assert.throws(() => loadRaw(raw), /Duplicate JSON key/);
	}
});
test("key checks isolate sibling objects and ignore structure inside strings", () => {
	const value = [{ a: '}:{"a":1,\\' }, { a: [{ a: "a" }] }];
	assert.deepEqual(parseConfigJson(JSON.stringify(value)), value);
	assert.throws(
		() => parseConfigJson('{"a":[{"x":1,"b":{},"\\u0078":2}]}'),
		/Duplicate JSON key/,
	);
	assert.throws(() => parseConfigJson('{"a":1,}'), SyntaxError);
});
test("mailboxes default to read only and share one OAuth client per account", () => {
	const [a, b] = load(box, { ...box, id: "2", name: "support" });
	assert.equal(a.mailbox.writable, false);
	assert.equal(a.request, b.request);
});
test("numeric IDs use canonical decimal notation and preserve up to 19 digits", () => {
	for (const id of ["0", "1", "123", "1234567890123456789"]) {
		assert.equal(numericId.parse(id), id);
	}
	for (const id of [
		"",
		"00",
		"0123",
		"-1",
		"+1",
		"1.0",
		"1e2",
		"1".repeat(20),
	]) {
		assert.throws(() => numericId.parse(id));
	}
});
test("leading zeros cannot give a read-only target a writable alias", () => {
	for (const kind of ["personal", "shared"]) {
		const target = { ...box, kind };
		assert.throws(() =>
			load(target, { ...target, name: "other", id: "0123", writable: true }),
		);
	}
});
test("ambiguous configurations and unsafe IDs fail before networking", () => {
	for (const entry of [
		{ id: "2", name: "Sales" },
		{ name: "other", writable: true },
		{ name: "other", dc: "com" },
		{ name: "other", id: "../x" },
		{ id: "2", name: "other", writable: "false" },
	]) {
		assert.throws(() => load(box, { ...box, ...entry }));
	}
	assert.throws(() => load({ ...box, account: "UNKNOWN" }));
});
test("threading uses actual RFC IDs or fails closed", () => {
	const messageId = "<mail@example.org>";
	assert.deepEqual(
		replyHeaders({ messageId, references: "<a@example.org> <b@example.org>" }),
		{
			inReplyTo: messageId,
			refHeader: `<a@example.org> <b@example.org> ${messageId}`,
		},
	);
	for (const id of [null, "123", "<a@example.org>\r\nBcc: other@example.org"]) {
		assert.throws(() => replyHeaders({ messageId: id, references: null }));
	}
});
