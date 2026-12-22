import assert from "node:assert/strict";
import { test } from "node:test";
import { createRequest } from "../src/transport.js";
import { harness, team } from "./harness.js";

const privateDetail = "not-for-the-client";
const message = { mailbox: team.name, messageId: "123" };

for (const [source, status, expected] of [
	["oauth", 400, /OAuth.*wait/i],
	["oauth", 429, /OAuth.*wait/i],
	["oauth", 401, /client credentials/i],
	["mail", 403, /denied permission/i],
	["mail", 401, /authorization/i],
	["mail", 429, /rate limit/i],
	["mail", 503, /service/i],
	["embedded", 429, /rate limit/i],
	["embedded", 403, /denied permission/i],
	["embedded", 404, /resource/i],
] as const) {
	test(`${source} ${status} gives safe guidance without replaying a write`, async (t) => {
		let attempts = 0;
		const request = createRequest({
			dc: "eu",
			clientId: "client",
			clientSecret: privateDetail,
			refreshToken: "fake",
			fetcher: async (url) => {
				if (String(url).startsWith("https://accounts.")) {
					if (source !== "oauth")
						return Response.json({ access_token: "mock", expires_in: 3600 });
					return Response.json(
						{ error_description: `Too many requests ${privateDetail}` },
						{ status },
					);
				}
				attempts++;
				return Response.json(
					{ status: { code: String(status) }, data: privateDetail },
					{ status: source === "embedded" ? 200 : status },
				);
			},
		});
		const { error } = await harness(t, [team], request);
		const text = await error("set_read", {
			...message,
			read: true,
			confirm: true,
		});
		assert.equal(attempts, source === "oauth" ? 0 : 1);
		assert.doesNotMatch(text, new RegExp(privateDetail));
		assert.match(text, expected);
		assert.match(text, /verify state/i);
	});
}

for (const [name, reply] of Object.entries({
	network: () => {
		throw new Error(privateDetail);
	},
	malformed: () => new Response(`{${privateDetail}`),
	missing: () => new Response('{"access_token":"fake"}'),
	fraction: () =>
		new Response('{"access_token":"fake","expires_in":1.00000000000000001}'),
	duplicate: () =>
		new Response('{"access_token":"fake","expires_in":0,"expires_in":1}'),
	stream: () =>
		new Response(
			new ReadableStream({
				start(controller) {
					controller.error(new Error(privateDetail));
				},
			}),
		),
})) {
	test(`OAuth ${name} failure is sanitized before Mail dispatch`, async (t) => {
		const calls: string[] = [];
		const request = createRequest({
			dc: "eu",
			clientId: "client",
			clientSecret: privateDetail,
			refreshToken: "fake",
			fetcher: async (url) => {
				calls.push(String(url));
				return reply();
			},
		});
		const { error } = await harness(t, [team], request);
		const text = await error("get_message", message);
		assert.deepEqual(calls, ["https://accounts.zoho.eu/oauth/v2/token"]);
		assert.match(text, /OAuth failed/);
		assert.doesNotMatch(text, new RegExp(privateDetail));
	});
}
