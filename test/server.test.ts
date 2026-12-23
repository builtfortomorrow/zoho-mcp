import assert from "node:assert/strict";
import { test } from "node:test";
import { MailboxRegistry } from "../src/mailbox/registry.js";
import { toolContext } from "../src/tools.js";
import { personal, harness as setup, team } from "./harness.js";

const message = { mailbox: "team", messageId: "456" };
const archive = { ...message, archived: true };
const draft = {
	mailbox: "me",
	to: "to@example.org",
	subject: "Review",
	content: "Proposed text",
};
const sharedPath = "/api/v2/sharedmailbox/123/messages";

test("only configured aliases are public and raw mailbox IDs cannot bypass the allowlist", async (t) => {
	const { data, error, calls } = await setup(t, [team, personal]);
	assert.deepEqual(await data("list_mailboxes", {}), [
		{ name: "team", kind: "shared", writable: true, personalDraft: false },
		{ name: "me", kind: "personal", writable: true, personalDraft: true },
	]);
	for (const mailbox of ["123", "unknown", "me@example.org"]) {
		assert.equal(
			await error("get_message", { ...message, mailbox }),
			"Unknown mailbox alias",
		);
	}
	assert.deepEqual(calls, []);
});

test("mailbox discovery only lists senders when draft authors have a choice", async (t) => {
	for (const writable of [false, true]) {
		for (const aliases of [[], ["sales@example.org"]]) {
			const { data } = await setup(t, [{ ...personal, writable, aliases }]);
			const [box] = (await data("list_mailboxes", {})) as {
				addresses?: string[];
			}[];
			assert.deepEqual(
				box.addresses,
				writable && aliases.length ? [personal.from, ...aliases] : undefined,
			);
		}
	}
});

test("mailbox discovery reports effective signature access per personal alias", async (t) => {
	const { data } = await setup(t, [
		{ ...team, signatures: "write" },
		{ ...personal, signatures: "write" },
		{ ...personal, name: "reader", signatures: "read" },
		{ ...personal, name: "locked", writable: false, signatures: "write" },
	]);
	const boxes = (await data("list_mailboxes", {})) as {
		name: string;
		signatures?: string;
	}[];
	assert.deepEqual(
		boxes.map(({ name, signatures }) => [name, signatures]),
		[
			["team", undefined],
			["me", "write"],
			["reader", "read"],
			["locked", "read"],
		],
	);
});

test("tool discovery limits mailbox-specific reads to configured kinds", async (t) => {
	for (const box of [personal, team]) {
		const { client } = await setup(t, [{ ...box, writable: false }]);
		const { tools } = await client.listTools();
		const names = new Set(tools.map(({ name }) => name));
		assert.ok(names.has("get_message"));
		assert.equal(names.has("list_folders"), box.kind === "personal");
		for (const name of [
			"get_mailbox_counts",
			"get_message_timeline",
			"list_comments",
			"list_tags",
		]) {
			assert.equal(names.has(name), box.kind === "shared", name);
		}
	}
});

test("reply drafts fetch RFC IDs from the same account and never post without them", async (t) => {
	const { data, error, calls } = await setup(
		t,
		[personal],
		async ({ path }) => ({
			content: path.includes("/456/")
				? "Message-ID: <a@example.org>\r\n\r\nbody"
				: "Subject: no id\r\n\r\nbody",
		}),
	);
	await error("save_personal_draft", {
		...draft,
		confirm: true,
		replyToMessageId: "457",
	});
	assert.equal(calls.length, 1);
	await data("save_personal_draft", {
		...draft,
		confirm: true,
		replyToMessageId: "456",
	});
	assert.equal(
		calls[1].request.path,
		"/api/accounts/789/messages/456/originalmessage",
	);
	assert.equal(calls[2].request.body?.inReplyTo, "<a@example.org>");
	assert.equal(calls[2].request.body?.mode, "draft");
});

test("draft sender must be allowlisted on the selected personal mailbox", async (t) => {
	const from = "alias@example.org";
	const { data, error, calls } = await setup(t, [
		{ ...personal, aliases: [from] },
	]);
	await error("save_personal_draft", {
		...draft,
		confirm: true,
		from: "unknown@example.org",
		replyToMessageId: "99",
	});
	assert.equal(calls.length, 0);
	await data("save_personal_draft", { ...draft, confirm: true, from });
	await data("save_personal_draft", { ...draft, confirm: true });
	assert.deepEqual(
		calls.map((c) => c.request.body?.fromAddress),
		[from, personal.from],
	);
});

test("read-only configurations expose only read tools", async (t) => {
	const { client } = await setup(t, [
		{ ...team, writable: false },
		{ ...personal, writable: false },
	]);
	const { tools } = await client.listTools();
	assert.ok(tools.some((tool) => tool.name === "get_message"));
	for (const tool of tools) {
		assert.equal(tool.annotations?.readOnlyHint, true, tool.name);
	}
});

test("a writable mailbox never grants writes to a read-only alias", async (t) => {
	const { error, calls } = await setup(t, [
		team,
		personal,
		{ ...team, name: "locked", id: "222", writable: false },
	]);
	assert.equal(
		await error("set_archived", {
			...archive,
			mailbox: "locked",
			confirm: true,
		}),
		"Mailbox is read-only",
	);
	assert.equal(
		await error("save_personal_draft", {
			...draft,
			mailbox: "team",
			confirm: true,
		}),
		"Personal mailbox required",
	);
	assert.deepEqual(calls, []);
});

test("no send tool is advertised and draft callers cannot override the mode", async (t) => {
	const { client, calls, error } = await setup(t, [team, personal]);
	const { tools } = await client.listTools();
	assert.ok(tools.some((tool) => tool.name === "save_personal_draft"));
	for (const tool of tools) assert.doesNotMatch(tool.name, /send/i);
	await error("save_personal_draft", { ...draft, confirm: true, mode: "send" });
	assert.deepEqual(calls, []);
});

test("writes require explicit true confirmation", async (t) => {
	const { calls, error } = await setup(t, [team, personal]);
	await error("set_archived", archive);
	await error("set_archived", { ...archive, confirm: false });
	await error("save_personal_draft", draft);
	assert.deepEqual(calls, []);
});

test("invalid resource IDs are rejected before any request", async (t) => {
	const { calls, error } = await setup(t, [team, personal]);
	for (const messageId of ["../counts", "12345678901234567890", 456]) {
		await error("set_archived", { ...archive, messageId, confirm: true });
	}
	await error("get_message", { ...message, mailbox: "me", folderId: "1/2" });
	for (const attachmentId of ["abc", "01", "12345678901234567890"]) {
		assert.match(
			await error("download_attachment", { ...message, attachmentId }),
			/numeric attachmentId.*list_attachments/i,
		);
	}
	await error("set_tag", { ...message, tagId: "-1", add: true, confirm: true });
	assert.deepEqual(calls, []);
});

test("attachment downloads preserve personal IDs and long shared IDs", async (t) => {
	const { data, calls } = await setup(
		t,
		[team, personal],
		async ({ binary }) => (binary ? "YQ==" : { content: "Yg==" }),
	);
	assert.deepEqual(
		await data("download_attachment", {
			...message,
			mailbox: "me",
			folderId: "1",
			attachmentId: "abc_1-A",
		}),
		{ base64: "YQ==" },
	);
	const attachmentId = "1234567890123456789";
	assert.deepEqual(
		await data("download_attachment", { ...message, attachmentId }),
		{ content: "Yg==" },
	);
	assert.deepEqual(
		calls.map(({ request }) => request.path),
		[
			"/api/accounts/789/folders/1/messages/456/attachments/abc_1-A",
			`${sharedPath}/456/attachments/${attachmentId}`,
		],
	);
});

test("mixed configurations reject cross-kind reads and writes before requests", async (t) => {
	const { calls, error } = await setup(t, [team, personal]);
	await error("list_folders", { mailbox: "team" });
	await error("list_tags", { mailbox: "me" });
	await error("assign_message", {
		...message,
		mailbox: "me",
		assignee: "42",
		confirm: true,
	});
	await error("create_folder", {
		mailbox: "team",
		folderName: "Review",
		confirm: true,
	});
	assert.deepEqual(calls, []);
});

test("toolContext guards kind, writes and paths via the mailbox registry", async () => {
	const calls: string[] = [];
	const context = toolContext(
		"shared",
		new MailboxRegistry({
			entries: [personal, { ...team, writable: false }].map((mailbox) => ({
				mailbox,
				request: async ({ path }) => calls.push(path),
			})),
		}),
		() => {},
	);
	assert.equal(context.writable, false);
	await assert.rejects(
		context.request("me", { path: "/counts" }),
		/Expected configured shared mailbox/,
	);
	await assert.rejects(
		context.request("team", { path: "/tags", method: "POST" }),
		/read-only/,
	);
	await assert.rejects(
		context.request("team", { path: "/../other" }),
		/Invalid resource path/,
	);
	await context.request("team", { path: "/counts" });
	assert.deepEqual(calls, ["/api/v2/sharedmailbox/123/counts"]);
});

test("confirmed shared archive uses only the selected connection", async (t) => {
	const { data, calls } = await setup(t, [personal, team], async () => ({
		archived: true,
	}));
	assert.deepEqual(await data("set_archived", { ...archive, confirm: true }), {
		archived: true,
	});
	assert.deepEqual(calls, [
		{
			mailbox: "team",
			request: { path: `${sharedPath}/456/archive`, method: "PUT" },
		},
	]);
});

test("shared search matches nested fields literally and scans only the requested page", async (t) => {
	const matches = [
		{ message: { content: { title: "Q.1 results" } } },
		{ sender: { senderName: "q.1 team" } },
		{ message: { fromAddress: "q.1@example.org" } },
		{ message: { content: { summary: "See Q.1" } } },
	];
	const messages = [...matches, { message: { title: "QA1", body: "Q.1" } }];
	const { data, calls } = await setup(t, [team], async () => ({ messages }));
	assert.deepEqual(
		await data("search_messages", {
			mailbox: "team",
			query: "q.1",
			view: "unread",
			offset: 10,
			limit: 5,
		}),
		{
			matches,
			scanned: 5,
			offset: 10,
			nextOffset: 15,
		},
	);
	assert.deepEqual(calls, [
		{
			mailbox: "team",
			request: {
				path: `${sharedPath}/unread`,
				query: {
					start: "10",
					limit: "5",
					fields:
						"messageId,title,fromAddress,toAddress,createdAt,unread,senderId,senderName,commentsCount,tags,summary",
				},
			},
		},
	]);
});

test("shared search crosses nonmatching pages and stops at a short page", async (t) => {
	const match = { message: { content: { title: "Invoice" } } };
	const { data, calls, error } = await setup(
		t,
		[team, personal],
		async ({ query }) =>
			query?.start === "3" ? [{}, {}] : { messages: [match] },
	);
	const input = {
		mailbox: "team",
		offset: 3,
		limit: 2,
		pages: 5,
		query: "invoice",
	};
	assert.deepEqual(await data("search_messages", input), {
		matches: [match],
		offset: 3,
		scanned: 3,
		nextOffset: null,
	});
	await error("search_messages", { ...input, pages: 6 });
	await error("search_messages", { ...input, mailbox: "me" });
	assert.deepEqual(
		calls.map((c) => c.request.query?.start),
		["3", "5"],
	);
});

test("shared comments pass the cursor to Zoho", async (t) => {
	const { data, calls } = await setup(t, [team], async () => ({
		comments: [],
	}));
	await data("list_comments", { ...message, pageToken: "next" });
	assert.deepEqual(calls[0]?.request.query, { limit: "10", pageToken: "next" });
});

test("shared message and reply descriptions omit the truncation warning", async (t) => {
	const { client } = await setup(t, [team]);
	const { tools } = await client.listTools();
	for (const name of ["get_message", "prepare_reply"]) {
		const description = tools.find((tool) => tool.name === name)?.description;
		assert.ok(description, name);
		assert.doesNotMatch(description, /snippet|truncat|verify full text/i);
	}
});

test("shared reads and reply previews retain htmlSummary without saving or sending", async (t) => {
	const original = {
		message: {
			content: { summary: "Question...", htmlSummary: "<p>Question?</p>" },
		},
	};
	const { data, calls } = await setup(t, [team], async () =>
		structuredClone(original),
	);
	const input = { ...message, content: "Thanks!" };
	assert.deepEqual(await data("prepare_reply", input), {
		...input,
		status: "preview_only",
		original: { data: original },
	});
	assert.deepEqual(calls, [
		{ mailbox: "team", request: { path: `${sharedPath}/456` } },
	]);
	assert.deepEqual(await data("get_message", message), { data: original });
});

test("confirmed personal draft posts plaintext in draft mode with the configured sender", async (t) => {
	const { data, calls } = await setup(t, [personal]);
	await data("save_personal_draft", { ...draft, confirm: true });
	assert.deepEqual(calls, [
		{
			mailbox: "me",
			request: {
				path: "/api/accounts/789/messages",
				method: "POST",
				body: {
					mode: "draft",
					fromAddress: "me@example.org",
					toAddress: draft.to,
					subject: draft.subject,
					content: draft.content,
					mailFormat: "plaintext",
				},
			},
		},
	]);
});

test("upstream failure details are redacted from the entire MCP result", async (t) => {
	const { client, calls } = await setup(t, [team], async () => {
		throw new Error("private-upstream-detail");
	});
	const result = await client.callTool({
		name: "get_message",
		arguments: message,
	});
	assert.equal(calls.length, 1);
	assert.equal(result.isError, true);
	assert.doesNotMatch(JSON.stringify(result), /private-upstream-detail/);
	assert.match(JSON.stringify(result.content), /Zoho request failed/);
});
