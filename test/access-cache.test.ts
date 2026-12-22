import assert from "node:assert/strict";
import test from "node:test";
import { AccessCache } from "../src/access-cache.js";
import type { Mutate } from "../src/cache-lock.js";

function fixture() {
	let raw: string | undefined;
	let pending = Promise.resolve();
	let calls = 0;
	const store = {
		lock<T>(work: (mutate: Mutate) => Promise<T>) {
			const result = pending.then(() =>
				work(async (operation, input) => {
					assert.ok(
						operation === "save-access" || operation === "remove-access",
					);
					raw = operation === "save-access" ? input : undefined;
				}),
			);
			pending = result.then(
				() => {},
				() => {},
			);
			return result;
		},
		readToken: async () => "refresh-fixture",
		readAccess: async () => raw,
	};
	const cache = (clientId = "client") =>
		new AccessCache({ clientId, refreshToken: "refresh-fixture", store });
	const refresh = async () => ({
		value: `access-${++calls}`,
		expiresAt: Date.now() + 3540000,
	});
	return { store, cache, refresh };
}

test("parallel clients refresh once and delayed invalidation preserves the replacement", async () => {
	const { cache, refresh, store } = fixture();
	const tokens = await Promise.all(
		Array.from({ length: 6 }, () => cache().get(refresh)),
	);
	assert.deepEqual(
		tokens.map((t) => t.value),
		Array(6).fill("access-1"),
	);
	assert.ok(!(await store.readAccess())?.includes("refresh-fixture"));
	await cache().invalidate("access-1");
	assert.equal((await cache().get(refresh)).value, "access-2");
	await cache().invalidate("access-1");
	assert.equal((await cache().get(refresh)).value, "access-2");
	assert.equal((await cache("other-client").get(refresh)).value, "access-3");
});

test("expires at the safety boundary; a failed refresh leaves no stale entry", async (t) => {
	t.mock.timers.enable({ apis: ["Date"], now: 1000 });
	const { cache, refresh, store } = fixture();
	await cache().get(refresh);
	t.mock.timers.tick(3539999);
	assert.equal((await cache().get(refresh)).value, "access-1");
	t.mock.timers.tick(1);
	await assert.rejects(
		cache().get(async () => {
			throw new Error("offline");
		}),
		/offline/,
	);
	assert.equal(await store.readAccess(), undefined);
	await store.lock((mutate) => mutate("save-access", "{"));
	assert.equal((await cache().get(refresh)).value, "access-2");
	store.readToken = async () => "replaced";
	await assert.rejects(cache().get(refresh), /login changed/);
});
