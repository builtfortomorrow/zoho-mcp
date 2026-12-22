import assert from "node:assert/strict";
import test from "node:test";
import { LoginPersistenceError } from "../src/access-cache.js";
import { encodeGrant, loginMode } from "../src/grant.js";
import { saveVerifiedLogin } from "../src/login.js";

for (const failure of ["save", "save-access", "release"]) {
	test(`warns about possible permission changes after ${failure} failure`, async (t) => {
		const profile = { primary: "user@example.com", aliases: [], shared: {} };
		const selection = loginMode(["--manage", "personal"], profile);
		t.mock.method(globalThis, "fetch", async () =>
			Response.json({
				data: [{ primaryEmailAddress: profile.primary, accountId: "123" }],
			}),
		);
		const operations: string[] = [];
		let stored = "old";
		await assert.rejects(
			saveVerifiedLogin({
				client: { clientId: "fixture", clientSecret: "private" },
				profile,
				selection,
				refreshToken: "fixture-refresh",
				token: { value: "fixture-access", expiresAt: Date.now() + 60_000 },
				store: {
					readToken: async () => {
						operations.push("read");
						return stored;
					},
					readAccess: async () => {
						operations.push("read-access");
						return undefined;
					},
					async lock(work) {
						const result = await work(async (op, input) => {
							operations.push(op);
							if (op === failure) throw new Error(`private: ${input}`);
							if (op === "save") stored = input ?? "";
						});
						if (failure === "release") throw new Error("private");
						return result;
					},
				},
			}),
			(error) => {
				assert.ok(error instanceof LoginPersistenceError);
				assert.match(
					error.message,
					failure === "save"
						? /Permissions may already have changed/
						: /New permissions are active/,
				);
				assert.match(
					error.message,
					/list_mailboxes.*npm run logout before retrying/,
				);
				assert.doesNotMatch(error.message, /private|fixture/);
				return true;
			},
		);
		assert.deepEqual(
			operations,
			failure === "save" ? ["save"] : ["save", "save-access"],
		);
		assert.equal(
			stored,
			failure === "save"
				? "old"
				: encodeGrant(selection, "fixture-refresh", profile),
		);
	});
}
