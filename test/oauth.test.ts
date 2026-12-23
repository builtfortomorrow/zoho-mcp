import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { createHash } from "node:crypto";
import test, { type TestContext } from "node:test";
import type { Mutate } from "../src/cache-lock.js";
import { encodeGrant, loginMode } from "../src/grant.js";
import { saveVerifiedLogin } from "../src/login.js";
import { authorizeLogin } from "../src/oauth.js";
import { euConnections } from "../src/profile.js";

const client = { clientId: "fixture+id", clientSecret: "private&fixture" };
const callback = "http://127.0.0.1:53682/callback";
const localFetch = globalThis.fetch;

function setup(
	t: TestContext,
	reply = () => Response.json({ refresh_token: "fixture-refresh" }),
	mode = loginMode([]),
) {
	const opened = new Promise<[string, string[], unknown]>((resolve) => {
		t.mock.method(
			childProcess,
			"execFile",
			(file: string, args: string[], options: unknown) => {
				resolve([file, args, options]);
			},
		);
	});
	const exchange = t.mock.method(globalThis, "fetch", async () => reply());
	const result = authorizeLogin(client, mode);
	async function browser() {
		const [file, args, options] = await Promise.race([
			opened,
			result.then(() => assert.fail("Expected browser launch")),
		]);
		assert.equal(file, "/usr/bin/open");
		assert.deepEqual(options, {
			timeout: 15_000,
			env: { PATH: "/usr/bin:/bin" },
		});
		assert.equal(args.length, 1);
		const [url] = args;
		assert.ok(url);
		const login = new URL(url);
		const state = login.searchParams.get("state");
		assert.ok(state);
		return { login, state };
	}
	return { browser, exchange, result };
}

test("EU offline login ignores unrelated requests and binds the form exchange to the browser", async (t) => {
	const { browser, exchange, result } = setup(t);
	const { login, state } = await browser();
	assert.equal(
		login.origin + login.pathname,
		"https://accounts.zoho.eu/oauth/v2/auth",
	);
	assert.match(state, /^[\w-]{43}$/);
	const challenge = login.searchParams.get("code_challenge");
	assert.deepEqual(Object.fromEntries(login.searchParams), {
		client_id: client.clientId,
		response_type: "code",
		redirect_uri: callback,
		scope:
			"ZohoMail.accounts.READ,ZohoMail.messages.READ,ZohoMail.folders.READ,ZohoMail.tags.READ",
		access_type: "offline",
		prompt: "consent",
		state,
		code_challenge: challenge,
		code_challenge_method: "S256",
	});
	for (const query of ["", "state=wrong", `state=${state}&state=wrong`]) {
		const response = await localFetch(`${callback}?code=bad&${query}`);
		assert.equal(response.status, 400);
		await response.text();
	}
	assert.equal(exchange.mock.callCount(), 0);
	const url = `${callback}?state=${state}&code=a%2Bb%26c&location=eu&accounts-server=https://accounts.zoho.eu`;
	const [response, token] = await Promise.all([localFetch(url), result]);
	assert.equal(response.status, 200);
	assert.doesNotMatch(await response.text(), /fixture|a\+b&c/);
	assert.deepEqual(token, {
		refreshToken: "fixture-refresh",
		token: undefined,
	});
	assert.equal(exchange.mock.callCount(), 1);
	const [endpoint, init] = exchange.mock.calls[0]?.arguments ?? [];
	assert.equal(endpoint, "https://accounts.zoho.eu/oauth/v2/token");
	assert.equal(init?.method, "POST");
	assert.equal(init?.redirect, "error");
	assert.ok(init?.signal);
	assert.ok(init.body instanceof URLSearchParams);
	const verifier = init.body.get("code_verifier");
	assert.ok(verifier);
	assert.equal(
		createHash("sha256").update(verifier).digest("base64url"),
		challenge,
	);
	assert.deepEqual(Object.fromEntries(init.body), {
		client_id: client.clientId,
		client_secret: client.clientSecret,
		redirect_uri: callback,
		grant_type: "authorization_code",
		code: "a+b&c",
		code_verifier: verifier,
	});
});

for (const query of [
	"error=access_denied",
	"code=a&code=b",
	"code=a&location=us",
	"code=a&accounts-server=https://example.org",
]) {
	test(`rejects callback without exchange: ${query}`, async (t) => {
		const { browser, exchange, result } = setup(t);
		const { state } = await browser();
		const [response] = await Promise.all([
			localFetch(`${callback}?state=${state}&${query}`),
			assert.rejects(result, /denied or invalid/),
		]);
		assert.equal(response.status, 400);
		await response.text();
		assert.equal(exchange.mock.callCount(), 0);
	});
}

for (const [name, reply] of Object.entries({
	missing: () => Response.json({ access_token: "private" }),
	invalid: () => Response.json({ refresh_token: "private\n" }),
	error: () => Response.json({ error: "private", refresh_token: "private" }),
	http: () => new Response("private", { status: 400 }),
	malformed: () => new Response("private"),
	duplicate: () =>
		new Response('{"refresh_token":"private","refresh_token":"second"}'),
	network: () => {
		throw new Error("private");
	},
})) {
	test(`sanitizes ${name} exchange failures`, async (t) => {
		const { browser, result } = setup(t, reply);
		const { state } = await browser();
		await Promise.all([
			localFetch(`${callback}?state=${state}&code=fixture`).then((r) =>
				r.text(),
			),
			assert.rejects(result, {
				message:
					/^Zoho EU (token exchange failed|did not return a refresh token)\.$/,
			}),
		]);
	});
}

test("browser launch errors are sanitized", async (t) => {
	t.mock.method(childProcess, "execFile", (...args: unknown[]) => {
		const done = args.at(-1);
		assert.ok(typeof done === "function");
		done(new Error("private browser URL"));
	});
	await assert.rejects(authorizeLogin(client), {
		message: "Could not open the browser for Zoho login.",
	});
});

test("browser timeout closes the listener without exchange", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const { browser, exchange, result } = setup(t);
	await browser();
	t.mock.timers.tick(300_000);
	await assert.rejects(result, /timed out/);
	assert.equal(exchange.mock.callCount(), 0);
});

const profile = { primary: "user@example.com", aliases: [], shared: {} };
const selection = loginMode(["--manage", "personal"], profile);
const env = {
	AI_MCP_ZOHO_CLIENT_ID: client.clientId,
	AI_MCP_ZOHO_CLIENT_SECRET: client.clientSecret,
	AI_MCP_ZOHO_PROFILE: JSON.stringify(profile),
};

for (const [scenario, fields, expected] of [
	["valid", { access_token: "first", expires_in: "3600" }, ["first", "first"]],
	["missing", {}, ["fresh", "fresh"]],
	[
		"unsafe",
		{ access_token: "bad token", expires_in: 3600 },
		["fresh", "fresh"],
	],
	[
		"bad expiry",
		{ access_token: "first", expires_in: true },
		["fresh", "fresh"],
	],
	[
		"401",
		{ access_token: "first", expires_in: 3600 },
		["first", "fresh", "fresh"],
	],
] as const) {
	test(`login then EU startup: ${scenario} exchange access token`, async (t) => {
		const { browser, result, exchange } = setup(
			t,
			() => Response.json({ refresh_token: "refresh", ...fields }),
			selection,
		);
		const { state } = await browser();
		const [tokens] = await Promise.all([
			result,
			localFetch(`${callback}?state=${state}&code=fixture`).then((r) =>
				r.text(),
			),
		]);
		assert.equal(exchange.mock.callCount(), 1);
		exchange.mock.restore();
		let grant = "old";
		let raw: string | undefined;
		const writes: string[][] = [];
		const store = {
			readToken: async () => grant,
			readAccess: async () => raw,
			async lock<T>(work: (mutate: Mutate) => Promise<T>) {
				const operations: string[] = [];
				writes.push(operations);
				return work(async (op, input) => {
					operations.push(op);
					if (op === "save") {
						grant = input ?? "";
						raw = undefined;
					} else if (op === "save-access") raw = input;
					else assert.fail(op);
				});
			},
		};
		let refreshes = 0;
		const headers: string[] = [];
		t.mock.method(
			globalThis,
			"fetch",
			async (url: string, init: RequestInit) => {
				if (url === "https://accounts.zoho.eu/oauth/v2/token") {
					refreshes++;
					assert.ok(init.body instanceof URLSearchParams);
					assert.equal(init.body.get("refresh_token"), "refresh");
					return Response.json({ access_token: "fresh", expires_in: 3600 });
				}
				assert.equal(url, "https://mail.zoho.eu/api/accounts");
				headers.push(new Headers(init.headers).get("Authorization") ?? "");
				if (scenario === "401" && headers.length === 1)
					return new Response(null, { status: 401 });
				return Response.json({
					data: [{ primaryEmailAddress: profile.primary, accountId: "123" }],
				});
			},
		);
		await saveVerifiedLogin({ client, profile, selection, store, ...tokens });
		assert.deepEqual(writes, [["save", "save-access"]]);
		assert.equal(grant, encodeGrant(selection, "refresh", profile));
		assert.ok(raw && !raw.includes("refresh"));
		const entries = await euConnections(env, store);
		assert.equal(entries[0].mailbox.writable, true);
		assert.deepEqual(
			headers,
			expected.map((value) => `Zoho-oauthtoken ${value}`),
		);
		assert.equal(refreshes, scenario === "valid" ? 0 : 1);
		assert.deepEqual(writes[1], []);
	});
}

test("wrong browser identity never mutates the previous login", async (t) => {
	t.mock.method(globalThis, "fetch", async () => Response.json({ data: [] }));
	let locks = 0;
	await assert.rejects(
		saveVerifiedLogin({
			client,
			profile,
			selection,
			refreshToken: "new",
			token: { value: "first", expiresAt: Date.now() + 60_000 },
			store: {
				readToken: async () => "old",
				readAccess: async () => undefined,
				lock: async () => {
					locks++;
					throw new Error("unexpected lock");
				},
			},
		}),
		/primary address/,
	);
	assert.equal(locks, 0);
});
