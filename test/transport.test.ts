import assert from "node:assert/strict";
import test from "node:test";
import { createRequest, OAuthRateLimitError } from "../src/transport.js";

const config = {
	dc: "eu",
	clientId: "fixture",
	clientSecret: "fake&client",
	refreshToken: "fake+refresh",
};
const path = "/api/accounts";
const limit = 5 * 1024 * 1024;
const oauth = () =>
	Response.json({ access_token: "fixture", expires_in: 3600 });

function withMail(reply: () => Response) {
	return createRequest({
		...config,
		fetcher: async (url) =>
			String(url).startsWith("https://accounts.") ? oauth() : reply(),
	});
}

test("EU form refresh is shared and cached; V2 cursors and integer literals survive", async () => {
	let refreshes = 0;
	const request = createRequest({
		...config,
		fetcher: async (url, init) => {
			assert.equal(init?.redirect, "error");
			if (String(url) === "https://accounts.zoho.eu/oauth/v2/token") {
				refreshes++;
				assert.equal(init.method, "POST");
				assert.ok(init.body instanceof URLSearchParams);
				assert.deepEqual(Object.fromEntries(init.body), {
					grant_type: "refresh_token",
					client_id: config.clientId,
					client_secret: config.clientSecret,
					refresh_token: config.refreshToken,
				});
				return oauth();
			}
			assert.equal(
				String(url),
				"https://mail.zoho.eu/api/v2/sharedmailbox/1/messages/all?pageToken=a%2Bb%3D",
			);
			assert.equal(
				new Headers(init.headers).get("authorization"),
				"Zoho-oauthtoken fixture",
			);
			return new Response(
				'{"data":{"messages":[{"messageId":1234567890123456789,"count":3}],"nextPageToken":"a","previousPageToken":"b"}}',
			);
		},
	});
	const load = () =>
		request({
			path: "/api/v2/sharedmailbox/1/messages/all",
			query: { pageToken: "a+b=" },
		});
	const [result] = await Promise.all([load(), load()]);
	assert.deepEqual(result, {
		messages: [{ messageId: "1234567890123456789", count: 3 }],
		nextPageToken: "a",
		previousPageToken: "b",
	});
	await load();
	assert.equal(refreshes, 1);
});

test("concurrent GETs wait for invalidation and a late 401 preserves the replacement", async () => {
	const started = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	const late = Promise.withResolvers<Response>();
	const invalidated: string[] = [];
	let reads = 0;
	let oldCalls = 0;
	let refreshed = 0;
	let valid = true;
	const request = createRequest({
		...config,
		tokenCache: {
			async get(refresh) {
				reads++;
				if (valid) return { value: "old", expiresAt: Date.now() + 60_000 };
				return refresh();
			},
			async invalidate(value) {
				invalidated.push(value);
				started.resolve();
				await release.promise;
				valid = false;
			},
		},
		fetcher: async (url, init) => {
			if (String(url).startsWith("https://accounts.")) {
				refreshed++;
				return oauth();
			}
			const auth = new Headers(init?.headers).get("authorization");
			if (auth === "Zoho-oauthtoken old") {
				if (++oldCalls === 1) return late.promise;
				return new Response(null, { status: 401 });
			}
			assert.equal(auth, "Zoho-oauthtoken fixture");
			return Response.json(true);
		},
	});
	const slow = request({ path });
	const fast = request({ path });
	await started.promise;
	const concurrent = request({ path });
	await Promise.resolve();
	assert.equal(reads, 1);
	release.resolve();
	assert.deepEqual(await Promise.all([fast, concurrent]), [true, true]);
	late.resolve(new Response(null, { status: 401 }));
	assert.equal(await slow, true);
	assert.equal(await request({ path }), true);
	assert.deepEqual(invalidated, ["old"]);
	assert.equal(reads, 2);
	assert.equal(refreshed, 1);
	assert.equal(oldCalls, 2);
});

test("com retries GET once on HTTP 401", async () => {
	let refreshes = 0;
	let calls = 0;
	const request = createRequest({
		...config,
		dc: "com",
		fetcher: async (url, init) => {
			if (String(url) === "https://accounts.zoho.com/oauth/v2/token") {
				return Response.json({
					access_token: `fake${++refreshes}`,
					expires_in: 3600,
				});
			}
			calls++;
			assert.equal(String(url), "https://mail.zoho.com/api/accounts");
			assert.equal(init?.method, "GET");
			assert.equal(
				new Headers(init.headers).get("authorization"),
				`Zoho-oauthtoken fake${refreshes}`,
			);
			if (calls === 2)
				return Response.json({ status: { code: 200 }, data: false });
			return new Response("private", { status: 401 });
		},
	});
	assert.equal(await request({ path }), false);
	assert.equal(refreshes, 2);
	await assert.rejects(request({ path }), /HTTP 401/);
	assert.equal(calls, 4);
});

for (const method of ["POST", "PUT"] as const) {
	test(`${method} invalidates the token on 401 without replaying the write`, async () => {
		let refreshes = 0;
		const calls: string[] = [];
		const invalidated: string[] = [];
		const request = createRequest({
			...config,
			tokenCache: {
				get: (refresh) => refresh(),
				async invalidate(value) {
					invalidated.push(value);
				},
			},
			fetcher: async (url, init) => {
				if (String(url).startsWith("https://accounts.")) {
					return Response.json({
						access_token: `fake${++refreshes}`,
						expires_in: 3600,
					});
				}
				calls.push(
					`${init?.method} ${new Headers(init?.headers).get("authorization")}`,
				);
				if (init?.method === "GET") return Response.json({ data: true });
				assert.equal(init?.body, '{"subject":"draft"}');
				return new Response(null, { status: 401 });
			},
		});
		await assert.rejects(
			request({ path, method, body: { subject: "draft" } }),
			/HTTP 401/,
		);
		assert.equal(refreshes, 1);
		assert.deepEqual(invalidated, ["fake1"]);
		assert.equal(await request({ path }), true);
		assert.deepEqual(calls, [
			`${method} Zoho-oauthtoken fake1`,
			"GET Zoho-oauthtoken fake2",
		]);
	});
}

test("HTTP 200 cannot mask Zoho status errors", async () => {
	for (const status of [
		{ code: 403 },
		{ code: "500" },
		"error",
		"ERROR",
		"failure",
	]) {
		const request = withMail(() => Response.json({ status, data: "private" }));
		await assert.rejects(request({ path }), {
			message: "Zoho Mail rejected the request",
		});
	}
});

test("refreshes before expiry and recovers after OAuth failure", async (t) => {
	t.mock.timers.enable({ apis: ["Date"], now: 1000 });
	let refreshes = 0;
	const request = createRequest({
		...config,
		fetcher: async (url) => {
			if (String(url).startsWith("https://mail."))
				return new Response(null, { status: 204 });
			if (++refreshes === 1) return Response.json({ error: "private" });
			return oauth();
		},
	});
	await assert.rejects(request({ path }), {
		message: "Zoho OAuth refresh failed",
	});
	assert.equal(await request({ path }), null);
	t.mock.timers.tick(3599_000);
	await request({ path });
	assert.equal(refreshes, 3);
});

test("a slow cache write cannot send a token past its safety boundary", async (t) => {
	t.mock.timers.enable({ apis: ["Date"], now: 1000 });
	let calls = 0;
	const request = createRequest({
		...config,
		fetcher: async () => {
			calls++;
			return Response.json({ access_token: "fixture", expires_in: 1 });
		},
		tokenCache: {
			async get(refresh) {
				const token = await refresh();
				t.mock.timers.tick(900);
				return token;
			},
			async invalidate() {},
		},
	});
	await assert.rejects(request({ path }), /Invalid Zoho access token/);
	assert.equal(calls, 1);
});

test("malformed OAuth responses cannot become Mail authorization headers", async () => {
	for (const fields of [
		...["", "a b", "a\n", "\t", "a\u007f", "é", 1e17, ["a"]].map(
			(access_token) => ({ access_token }),
		),
		...[null, true, [60], 0, -1, 0.1, "1e2", " 60", "Infinity"].map(
			(expires_in) => ({ expires_in }),
		),
		{ error: "private" },
	]) {
		let calls = 0;
		const request = createRequest({
			...config,
			fetcher: async () => {
				calls++;
				return Response.json({
					access_token: "fixture",
					expires_in: 60,
					...fields,
				});
			},
		});
		await assert.rejects(request({ path }), /OAuth refresh failed/);
		assert.equal(calls, 1);
	}
});

test("OAuth lifetime is capped at one hour before the early refresh margin", async (t) => {
	t.mock.timers.enable({ apis: ["Date"], now: 1000 });
	let refreshes = 0;
	const request = createRequest({
		...config,
		fetcher: async (url) => {
			if (String(url).startsWith("https://mail.")) return Response.json(true);
			refreshes++;
			return Response.json({ access_token: "fixture", expires_in: 7200 });
		},
	});
	await request({ path });
	t.mock.timers.tick(3_539_999);
	await request({ path });
	assert.equal(refreshes, 1);
	t.mock.timers.tick(1);
	await request({ path });
	assert.equal(refreshes, 2);
});

test("only OAuth HTTP 400 rate limit descriptions produce a sanitized typed error", async () => {
	for (const error_description of [
		"TOO MANY requests: private",
		"Limit exceeded: private",
	]) {
		const request = createRequest({
			...config,
			fetcher: async () =>
				Response.json({ error_description }, { status: 400 }),
		});
		await assert.rejects(request({ path }), (error: unknown) => {
			assert.ok(error instanceof OAuthRateLimitError);
			assert.equal(error.message, "Zoho OAuth rate limit exceeded (HTTP 400)");
			assert.equal(error.cause, undefined);
			return true;
		});
	}
	for (const response of [
		Response.json(
			{ error: "limit", error_description: "private" },
			{ status: 400 },
		),
		new Response("too many private", { status: 400 }),
		Response.json({ error_description: "too many private" }, { status: 403 }),
	]) {
		const request = createRequest({ ...config, fetcher: async () => response });
		await assert.rejects(request({ path }), {
			message: `Zoho OAuth failed (HTTP ${response.status})`,
		});
	}
});

test("invalid destinations fail before fetching", async () => {
	let calls = 0;
	const fetcher: typeof fetch = async () => {
		calls++;
		return oauth();
	};
	assert.throws(() => createRequest({ ...config, dc: "eu.example", fetcher }));
	const request = createRequest({ ...config, fetcher });
	for (const path of [
		"https://example.org",
		"//example.org",
		"/api/%2e%2e/private",
	]) {
		await assert.rejects(request({ path }));
	}
	assert.equal(calls, 0);
});

test("redirects, transport failures, parser errors and API errors stay sanitized", async () => {
	const redirect = () => new Response("private", { status: 302 });
	await assert.rejects(
		createRequest({ ...config, fetcher: async () => redirect() })({ path }),
		{
			message: "Zoho OAuth failed (HTTP 302)",
		},
	);
	for (const reply of [
		redirect,
		() => {
			throw new Error("private");
		},
		() => new Response("private"),
		() =>
			Response.json({
				status: { code: 400, description: "private" },
				data: "private",
			}),
	]) {
		await assert.rejects(withMail(reply)({ path }), (error: Error) => {
			assert.doesNotMatch(error.message, /private/);
			assert.equal(error.cause, undefined);
			return true;
		});
	}
});

test("requests JSON for V2 attachments and leaves binary Accept unset", async () => {
	const accepts: (string | null)[] = [];
	const request = createRequest({
		...config,
		fetcher: async (url, init) => {
			if (String(url).startsWith("https://accounts.")) return oauth();
			accepts.push(new Headers(init?.headers).get("accept"));
			return Response.json({ data: "fixture" });
		},
	});
	await request({ path: "/api/v2/sharedmailbox/1/messages/2/attachments/3" });
	await request({
		path: "/api/accounts/1/messages/2/attachments/3",
		binary: true,
	});
	assert.deepEqual(accepts, ["application/json", null]);
});

test("HTTP 200 inline image errors stay sanitized while JSON attachments keep their bytes", async () => {
	const message = "/api/accounts/1/folders/2/messages/3";
	const json =
		' \n{"status":{"code":400,"description":"private"},"data":"private"}';
	const request = withMail(
		() =>
			new Response(json, {
				headers: { "content-type": "application/json; charset=utf-8" },
			}),
	);
	await assert.rejects(request({ path: `${message}/inline`, binary: true }), {
		message: "Zoho Mail rejected the request",
	});
	assert.equal(
		await request({ path: `${message}/attachments/4`, binary: true }),
		Buffer.from(json).toString("base64"),
	);
});

test("unknown JSON error formats are not returned as inline images", async () => {
	for (const body of ['{"unexpected":true}', '[{"code":500}]']) {
		const request = withMail(() => new Response(body));
		await assert.rejects(
			request({
				path: "/api/accounts/1/folders/2/messages/3/inline",
				binary: true,
			}),
		);
	}
});

test("inline image bytes survive binary downloads", async () => {
	const bytes = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
	const request = withMail(() => new Response(bytes));
	assert.equal(
		await request({
			path: "/api/accounts/1/folders/2/messages/3/inline",
			binary: true,
		}),
		Buffer.from(bytes).toString("base64"),
	);
});

test("binary returns exact base64 and accepts the size boundary", async () => {
	const bytes = new Uint8Array(limit);
	bytes.set([255, 0, 128]);
	const result = await withMail(() => new Response(bytes))({
		path,
		binary: true,
	});
	assert.equal(result, Buffer.from(bytes).toString("base64"));
});

for (const binary of [true, false]) {
	test(`rejects excessive declared and streamed ${binary ? "binary" : "JSON"} bytes`, async () => {
		const declared = withMail(
			() =>
				new Response(null, {
					headers: { "content-length": String(limit + 1) },
				}),
		);
		await assert.rejects(declared({ path, binary }), /5 MiB/);
		let cancelled = false;
		const streamed = withMail(
			() =>
				new Response(
					new ReadableStream({
						start(controller) {
							controller.enqueue(new Uint8Array(limit));
							controller.enqueue(new Uint8Array(1));
						},
						cancel() {
							cancelled = true;
						},
					}),
				),
		);
		await assert.rejects(streamed({ path, binary }), /5 MiB/);
		assert.equal(cancelled, true);
	});
}
