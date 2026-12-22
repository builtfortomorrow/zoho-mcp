import assert from "node:assert/strict";
import test from "node:test";
import { discoverAccount } from "../src/account.js";

const primary = "user@example.com";
const alias = "alias@example.com";
const profile = { primary, aliases: [alias] };
const id = "1234567890123456789";
const account = { accountId: id, primaryEmailAddress: primary };
const sender = { fromAddress: alias, status: true, validated: true };
const other = {
	accountId: "123",
	primaryEmailAddress: "other@example.org",
	mailboxAddress: primary,
	emailAddress: [{ mailId: primary, isConfirmed: true }],
	sendMailDetails: [sender, { ...sender, fromAddress: primary }],
};

test("requests accounts once and returns only approved senders in primary-first order", async () => {
	const calls: unknown[] = [];
	const result = await discoverAccount(async (options) => {
		calls.push(options);
		return [
			other,
			{
				...account,
				primaryEmailAddress: primary.toUpperCase(),
				sendMailDetails: [
					{ ...sender, fromAddress: "other@example.org" },
					{ ...sender, fromAddress: alias.toUpperCase() },
					sender,
				],
			},
		];
	}, profile);
	assert.deepEqual(calls, [{ method: "GET", path: "/api/accounts" }]);
	assert.deepEqual(result, { id, addresses: [primary, alias] });
});

test("keeps verified aliases in configured order and omits unlisted senders", async () => {
	const second = "Second@example.com";
	const sendMailDetails = [
		sender,
		{ ...sender, fromAddress: second.toLowerCase() },
	];
	const request = async () => [{ ...account, sendMailDetails }];
	const result = await discoverAccount(request, {
		primary,
		aliases: [second, "missing@example.com", alias],
	});
	assert.deepEqual(result.addresses, [primary, second, alias]);
	assert.deepEqual(
		(await discoverAccount(request, { primary, aliases: [] })).addresses,
		[primary],
	);
});

test("rejects malformed, missing, wrong and ambiguous primary accounts", async () => {
	for (const response of [
		null,
		{},
		[],
		[null, other],
		[{ ...account, primaryEmailAddress: alias }],
		[account, { primaryEmailAddress: primary.toUpperCase() }],
	]) {
		await assert.rejects(
			discoverAccount(async () => response, profile),
			/Zoho account/,
		);
	}
});

test("rejects missing, lossy or unsafe account IDs", async () => {
	for (const accountId of [undefined, Number(id), "", "0", "123/../456"]) {
		await assert.rejects(
			discoverAccount(async () => [{ ...account, accountId }], profile),
			/Invalid Zoho account ID/,
		);
	}
});

test("ignores other accounts, confirmed aliases and incomplete sender evidence", async () => {
	for (const sendMailDetails of [
		undefined,
		sender,
		[null, { fromAddress: alias, status: true }],
		[
			{ ...sender, status: false },
			{ ...sender, validated: false },
		],
		[{ ...sender, validated: "true" }],
		[{ ...sender, fromAddress: "other@example.org", userName: alias }],
	]) {
		const result = await discoverAccount(
			async () => [
				other,
				{
					...account,
					emailAddress: [{ mailId: alias, isAlias: true, isConfirmed: true }],
					sendMailDetails,
				},
			],
			profile,
		);
		assert.deepEqual(result, { id, addresses: [primary] });
	}
});

test("omits the alias when the account cannot send", async () => {
	for (const flags of [
		{ enabled: false },
		{ status: false },
		{ outgoingBlocked: true },
	]) {
		const result = await discoverAccount(
			async () => [{ ...account, ...flags, sendMailDetails: [sender] }],
			profile,
		);
		assert.deepEqual(result, { id, addresses: [primary] });
	}
});
