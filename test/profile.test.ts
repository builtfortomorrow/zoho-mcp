import assert from "node:assert/strict";
import test from "node:test";
import type { Mutate } from "../src/cache-lock.js";
import { decodeGrant, encodeGrant, loginMode, scopes } from "../src/grant.js";
import {
	credentials,
	euConnections,
	organization,
	readProfile,
} from "../src/profile.js";

const primary = "user@example.com";
const accountId = "1234567890123456789";
const alias = "alias@example.com";
const shared = { support: "support@example.com" };
const profile = { primary, aliases: [alias], shared };
const env = {
	AI_MCP_ZOHO_CLIENT_ID: "id",
	AI_MCP_ZOHO_CLIENT_SECRET: "secret",
	AI_MCP_ZOHO_PROFILE: JSON.stringify(profile),
};

test("profile requires only a primary address", () => {
	assert.deepEqual(
		readProfile({ AI_MCP_ZOHO_PROFILE: JSON.stringify({ primary }) }),
		{ primary, aliases: [], shared: {} },
	);
	assert.deepEqual(readProfile(env), profile);
});

test("profile rejects escaped and nonadjacent duplicates at either level", () => {
	for (const raw of [
		'{"primary":"other@example.com","aliases":[],"prim\\u0061ry":"user@example.com"}',
		'{"shared":{"support":"first@example.com"},"primary":"user@example.com","shared":{}}',
		'{"shared":{"\\u0073upport":"first@example.com","sales":"sales@example.com","support":"support@example.com"},"primary":"user@example.com"}',
		'{"primary":"user@example.com","shared":{"\\u005f_proto__":"alias@example.com"}}',
	]) {
		assert.throws(
			() => readProfile({ AI_MCP_ZOHO_PROFILE: raw }),
			/^Error: Invalid AI_MCP_ZOHO_PROFILE$/,
		);
	}
});

test("distinct objects can reuse keys and escaped names retain their grant", () => {
	const expected = { ...profile, shared: { primary: shared.support } };
	const stored = encodeGrant(
		loginMode(["--manage", "primary"], expected),
		"original",
		expected,
	);
	const parsed = readProfile({
		AI_MCP_ZOHO_PROFILE:
			'{"shared":{"prim\\u0061ry":"support@example.com"},"aliases":["alias@example.com"],"primary":"user@example.com"}',
	});
	assert.deepEqual(parsed, expected);
	assert.deepEqual(decodeGrant(stored, parsed).writable, ["primary"]);
});

test("rejects malformed profiles, invalid names and duplicate names or targets", () => {
	for (const raw of [
		undefined,
		"{",
		"null",
		"{}",
		'{"primary":"user@example.com","shared":{"a":"first@example.com","a":"second@example.com"}}',
		'{"primary":"user@example.com","shared":{"__proto__":"alias@example.com"}}',
		...[
			{ primary: "invalid" },
			{ name: "custom" },
			{ aliases: ["invalid"] },
			{ aliases: alias },
			{ shared: [] },
			{ shared: { support: "invalid" } },
			{ aliases: [primary.toUpperCase()] },
			{ aliases: [alias, alias.toUpperCase()] },
			{ shared: { support: primary } },
			{ shared: { support: alias.toUpperCase() } },
			{ shared: { ...shared, sales: shared.support.toUpperCase() } },
			{ shared: { ...shared, SUPPORT: "second@example.com" } },
			...["", "Personal", "a/b", "a b", "a".repeat(65)].map((name) => ({
				shared: { [name]: shared.support },
			})),
		].map((changes) => JSON.stringify({ ...profile, ...changes })),
	])
		assert.throws(
			() => readProfile({ AI_MCP_ZOHO_PROFILE: raw }),
			/AI_MCP_ZOHO_PROFILE/,
		);
});

test("a grant cannot follow a remapped mailbox, changed primary or changed aliases", async (t) => {
	const stored = encodeGrant(
		loginMode(["--manage", "support"], profile),
		"original",
		profile,
	);
	const fetcher = t.mock.method(globalThis, "fetch", async () => {
		throw new Error("unexpected request");
	});
	for (const changes of [
		{ shared: { support: "other@example.com" } },
		{ shared: { sales: shared.support } },
		{ primary: "other@example.com" },
		{ aliases: [] },
	]) {
		await assert.rejects(
			euConnections(
				{
					...env,
					AI_MCP_ZOHO_PROFILE: JSON.stringify({ ...profile, ...changes }),
				},
				{
					readToken: async () => stored,
					readAccess: async () => undefined,
					lock: async () => {
						throw new Error("unexpected lock");
					},
				},
			),
			/profile grant/,
		);
	}
	assert.equal(fetcher.mock.callCount(), 0);
	for (const writable of [
		["missing"],
		["support", "support"],
		[],
		["toString"],
	]) {
		assert.throws(() =>
			decodeGrant(JSON.stringify({ ...JSON.parse(stored), writable }), profile),
		);
	}
});

test("EU blocks existing clients after logout or replacement even with a cached access token", async (t) => {
	const fetcher = t.mock.method(globalThis, "fetch", async (url: string) => {
		if (url === "https://accounts.zoho.eu/oauth/v2/token")
			return Response.json({ access_token: "access", expires_in: 3600 });
		if (url === "https://mail.zoho.eu/api/accounts")
			return Response.json({
				data: [{ primaryEmailAddress: primary, accountId }],
			});
		return Response.json({ data: [] });
	});
	let stored = encodeGrant(loginMode([]), "initial", profile);
	let access: string | undefined;
	const store = {
		lock: async <T>(work: (mutate: Mutate) => Promise<T>) =>
			work(async (operation, input) => {
				if (operation === "remove-access") {
					access = undefined;
					return;
				}
				assert.equal(operation, "save-access");
				access = input;
			}),
		readAccess: async () => access,
		readToken: async () => {
			if (!stored) throw new Error("Missing");
			return stored;
		},
	};
	const entries = await euConnections(env, store);
	await euConnections(env, store);
	assert.equal(
		fetcher.mock.calls.filter(({ arguments: args }) =>
			String(args[0]).includes("/oauth/"),
		).length,
		1,
	);
	const options = { path: `/api/accounts/${accountId}/folders` };
	await entries[0].request(options);
	assert.equal(fetcher.mock.callCount(), 4);
	for (stored of ["", "replacement"]) {
		for (const entry of entries) await assert.rejects(entry.request(options));
	}
	assert.equal(fetcher.mock.callCount(), 4);
	for (const args of [
		["--manage", "support"],
		["--manage-signatures", "personal"],
		[],
	]) {
		const selection = loginMode(args, profile);
		stored = encodeGrant(selection, "original", profile);
		const connections = await euConnections(env, store);
		assert.deepEqual(
			connections.filter((c) => c.mailbox.writable).map((c) => c.mailbox.name),
			args.slice(1),
		);
		assert.equal(
			connections[0].mailbox.signatures,
			selection.mode === "manage-signatures" ? "write" : "read",
		);
		const request = fetcher.mock.calls.at(-2)?.arguments[1] as RequestInit;
		assert.equal(
			(request.body as URLSearchParams).get("refresh_token"),
			"original",
		);
		await assert.rejects(entries[0].request(options));
	}
});

test("EU access is read-only unless explicitly selected, never requests deletion", () => {
	assert.equal(loginMode([]).mode, "read");
	assert.throws(() => decodeGrant("legacy", profile));
	assert.throws(() =>
		decodeGrant(
			'{"mode":"read","writable":[],"refreshToken":"legacy"}',
			profile,
		),
	);
	assert.throws(() => loginMode(["--unknown"], profile));
	for (const args of [
		["--manage"],
		["--manage", "all"],
		["--manage", "personal", "personal"],
		["--manage-signatures", "support"],
	])
		assert.throws(() => loginMode(args, profile));
	assert.doesNotMatch(scopes(loginMode([])), /UPDATE|CREATE/);
	assert.doesNotMatch(
		scopes(loginMode(["--manage", "support"], profile)),
		/(accounts|folders|tags)\.(UPDATE|CREATE)/,
	);
	assert.match(
		scopes(loginMode(["--manage", "personal"], profile)),
		/messages\.UPDATE/,
	);
	const full = scopes(loginMode(["--manage-signatures", "personal"], profile));
	assert.match(full, /accounts\.UPDATE/);
	assert.doesNotMatch(full, /ALL|DELETE/);
});

test("EU reads only the two required client settings", () => {
	const env = {
		AI_MCP_ZOHO_CLIENT_ID: "id",
		AI_MCP_ZOHO_CLIENT_SECRET: "secret",
	};
	assert.deepEqual(credentials(env), {
		clientId: "id",
		clientSecret: "secret",
	});
	assert.throws(() => credentials({ ...env, AI_MCP_ZOHO_CLIENT_SECRET: " " }));
	assert.throws(() => credentials({ ...env, AI_MCP_ZOHO_CLIENT_ID: "" }));
});

test("EU grants no writes and maps the verified alias to one personal account", async () => {
	const primaryEmailAddress = primary;
	const fromAddress = alias;
	for (const validated of [true, false]) {
		const entries = await organization(async ({ path }) => {
			assert.equal(path, "/api/accounts");
			return [
				{
					accountId,
					primaryEmailAddress,
					sendMailDetails: [{ fromAddress, status: true, validated }],
				},
			];
		}, profile);
		assert.equal(entries.length, 2);
		assert.ok(
			entries.every(
				(e) => !e.mailbox.writable && e.request === entries[0].request,
			),
		);
		assert.deepEqual(entries[0].mailbox, {
			name: "personal",
			id: accountId,
			kind: "personal",
			from: primaryEmailAddress,
			aliases: validated ? [fromAddress] : [],
			writable: false,
		});
		assert.deepEqual(entries[1].mailbox, {
			kind: "shared",
			name: "support",
			id: shared.support,
			writable: false,
		});
	}
});
