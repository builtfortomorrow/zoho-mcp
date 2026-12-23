import assert from "node:assert/strict";
import { test } from "node:test";
import { harness, team } from "./harness.js";

const input = { mailbox: "team", query: "invoice", limit: 2 };
const hit = { message: { content: { title: "Invoice" } } };
const cursor = "opaque+/=";

test("offset pagination stops before returning an unusable continuation", async (t) => {
	const { data, calls } = await harness(t, [team], async () => [hit, hit]);
	const offset = 1_000_000;
	assert.deepEqual(
		await data("search_messages", { ...input, offset, pages: 2 }),
		{
			matches: [hit, hit],
			scanned: 2,
			offset,
			nextOffset: null,
		},
	);
	assert.equal(calls.length, 1);
});

test("list_messages forwards shared cursors without mixing paging modes", async (t) => {
	const { data, calls, error } = await harness(t);
	const args = { mailbox: "team", pageToken: cursor };
	await data("list_messages", args);
	await error("list_messages", { ...args, offset: 1 });
	await error("list_messages", { ...args, mailbox: "me", folderId: "123" });
	assert.equal(calls.length, 1);
	assert.equal(calls[0].request.query?.pageToken, cursor);
	assert.equal(calls[0].request.query?.start, undefined);
});

test("shared search follows a short page by cursor and stops at the page budget", async (t) => {
	const { data, calls } = await harness(t, [team], async ({ query }) =>
		query?.pageToken
			? { messages: [hit], nextPageToken: "resume" }
			: { messages: [{}], nextPageToken: cursor },
	);
	assert.deepEqual(
		await data("search_messages", { ...input, offset: 7, pages: 2 }),
		{
			matches: [hit],
			scanned: 2,
			offset: 7,
			nextOffset: null,
			nextPageToken: "resume",
		},
	);
	assert.deepEqual(
		calls.map(({ request: { query } }) => [query?.start, query?.pageToken]),
		[
			["7", undefined],
			[undefined, cursor],
		],
	);
});

test("shared search resumes from a cursor and stops on a full final page without a token", async (t) => {
	const { data, calls } = await harness(t, [team], async () => ({
		messages: [hit, {}],
	}));
	assert.deepEqual(
		await data("search_messages", { ...input, pageToken: cursor, pages: 3 }),
		{
			matches: [hit],
			scanned: 2,
			offset: 0,
			nextOffset: null,
		},
	);
	assert.equal(calls.length, 1);
	assert.equal(calls[0].request.query?.pageToken, cursor);
	assert.equal(calls[0].request.query?.start, undefined);
});

test("shared search returns the cursor even for an empty bounded page", async (t) => {
	const { data } = await harness(t, [team], async () => ({
		messages: [],
		nextPageToken: cursor,
	}));
	assert.deepEqual(await data("search_messages", input), {
		matches: [],
		scanned: 0,
		offset: 0,
		nextOffset: null,
		nextPageToken: cursor,
	});
});

test("shared search rejects a cursor with a nonzero offset before transport", async (t) => {
	const { data, calls } = await harness(t, [team]);
	await assert.rejects(
		data("search_messages", { ...input, pageToken: cursor, offset: 1 }),
	);
	assert.deepEqual(calls, []);
});
