import assert from "node:assert/strict";
import test from "node:test";
import { AccessCache } from "../src/access-cache.js";
import type { Mutate } from "../src/cache-lock.js";

function fixture() {
	let raw: string | undefined;
	let stored = "refresh-fixture";
	let pending = Promise.resolve();
	let calls = 0;
	const store = {
		lock<T>(work: (mutate: Mutate) => Promise<T>) {
			const result = pending.then(() =>
				work(async (operation, input) => {
					if (operation === "save" || operation === "remove") {
						stored = input ?? "";
						raw = undefined;
						return;
					}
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
		readToken: async () => stored,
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

test("queued login supersedes an in-flight refresh and survives a late 401", async () => {
	const { cache, store, refresh } = fixture();
	const replacement = new AccessCache({
		clientId: "client",
		refreshToken: "new",
		store,
	});
	const started = Promise.withResolvers<void>();
	const finish = Promise.withResolvers<void>();
	const old = cache().get(async () => {
		started.resolve();
		await finish.promise;
		return refresh();
	});
	await started.promise;
	const token = { value: "access-1", expiresAt: Date.now() + 60_000 };
	const login = replacement.saveLogin(token);
	const late = cache().invalidate(token.value);
	finish.resolve();
	await Promise.all([old, login, late]);
	await assert.rejects(cache().get(refresh), /login changed/);
	assert.deepEqual(await replacement.get(refresh), token);
	await store.lock((mutate) => mutate("remove"));
	await assert.rejects(replacement.get(refresh), /login changed/);
	assert.equal(await store.readAccess(), undefined);
});

test("expired login seed and malformed cache values cannot be reused", async (t) => {
	t.mock.timers.enable({ apis: ["Date"], now: 1000 });
	const { cache, refresh, store } = fixture();
	const pending = cache().saveLogin({ value: "expired", expiresAt: 1001 });
	t.mock.timers.tick(1);
	await pending;
	assert.equal(await store.readAccess(), undefined);
	await cache().get(refresh);
	const valid = JSON.parse((await store.readAccess()) ?? "{}");
	for (const patch of [
		{ value: "bad token" },
		{ value: "é" },
		{ value: "x\n" },
		{ expiresAt: 2000.5 },
		{ expiresAt: "2000" },
		{ expiresAt: 3601002 },
	]) {
		await store.lock((mutate) =>
			mutate("save-access", JSON.stringify({ ...valid, ...patch })),
		);
		await assert.rejects(
			cache().get(async () => ({ value: "bad token", expiresAt: 2000 })),
			/Invalid Zoho/,
		);
		assert.equal(await store.readAccess(), undefined);
	}
});

test("login stops at the failed write; a missing seed is recoverable on startup", async () => {
	for (const failure of ["save", "save-access"]) {
		const { store, cache, refresh } = fixture();
		await cache().get(refresh);
		const writes: string[] = [];
		const next = new AccessCache({
			clientId: "client",
			refreshToken: "next",
			store: {
				...store,
				lock: (work) =>
					store.lock((mutate) =>
						work(async (op, input) => {
							writes.push(op);
							if (op === failure) throw new Error("write failed");
							await mutate(op, input);
						}),
					),
			},
		});
		await assert.rejects(next.saveLogin(await refresh()), /Keychain|login/);
		if (failure === "save") {
			assert.deepEqual(writes, ["save"]);
			assert.equal(await store.readToken(), "refresh-fixture");
		} else {
			assert.deepEqual(writes, ["save", "save-access"]);
			assert.equal(await store.readAccess(), undefined);
			const startup = new AccessCache({
				clientId: "client",
				refreshToken: "next",
				store,
			});
			assert.equal((await startup.get(refresh)).value, "access-3");
		}
	}
});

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
