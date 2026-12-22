import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { createHash } from "node:crypto";
import test, { type TestContext } from "node:test";
import { authorize } from "../src/oauth.js";

const client = { clientId: "fixture+id", clientSecret: "private&fixture" };
const callback = "http://127.0.0.1:53682/callback";
const localFetch = globalThis.fetch;

function setup(
	t: TestContext,
	reply = () => Response.json({ refresh_token: "fixture-refresh" }),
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
	const result = authorize(client);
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
	assert.equal(token, "fixture-refresh");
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
	error: () => Response.json({ error: "private", refresh_token: "private" }),
	http: () => new Response("private", { status: 400 }),
	malformed: () => new Response("private"),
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
	await assert.rejects(authorize(client), {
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
