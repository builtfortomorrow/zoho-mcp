import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { EventEmitter, once } from "node:events";
import { PassThrough } from "node:stream";
import test, { type TestContext } from "node:test";
import { setTimeout as delay, setImmediate } from "node:timers/promises";
import { withCacheLock } from "../src/cache-lock.js";

const nativeLock = { skip: process.platform !== "darwin" };

test("a competing process waits until the owner's abrupt death", {
	...nativeLock,
	timeout: 45_000,
}, async (t) => {
	const moduleUrl = new URL("../src/cache-lock.js", import.meta.url);
	const owner = childProcess.spawn(
		process.execPath,
		[
			"--input-type=module",
			"--eval",
			`import { withCacheLock } from ${JSON.stringify(moduleUrl.href)};
			await withCacheLock(async () => {
				process.stdout.write("held");
				await new Promise(() => {});
			});`,
		],
		{ env: { PATH: "/usr/bin:/bin" }, stdio: ["ignore", "pipe", "ignore"] },
	);
	t.after(() => {
		owner.kill("SIGKILL");
	});
	const exited = once(owner, "exit");
	const status = await Promise.race([
		once(owner.stdout, "data").then(([chunk]) => chunk.toString()),
		exited.then(() => "exited"),
	]);
	assert.equal(status, "held");

	const waiting = withCacheLock(async () => "entered");
	try {
		assert.equal(
			await Promise.race([waiting, delay(1500, "waiting")]),
			"waiting",
		);
	} finally {
		owner.kill("SIGKILL");
	}
	assert.equal((await exited)[1], "SIGKILL");
	assert.equal(await waiting, "entered");
});

test(
	"callback errors survive cleanup and the next caller can acquire",
	nativeLock,
	async () => {
		const failure = new Error("work failed");
		await assert.rejects(
			withCacheLock(async () => {
				throw failure;
			}),
			(error) => error === failure,
		);
		assert.equal(await withCacheLock(async () => 42), 42);
	},
);

test("helper startup failures are sanitized and skip work", async (t) => {
	t.mock.method(childProcess, "spawn", () => {
		throw new Error("private diagnostic");
	});
	const work = t.mock.fn(async () => true);
	await assert.rejects(withCacheLock(work), { message: "Cache lock failed." });
	assert.equal(work.mock.callCount(), 0);
});

test("a stuck helper times out and is forcibly cleaned up", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const child = Object.assign(new EventEmitter(), {
		stdin: new PassThrough(),
		stdout: new PassThrough(),
		kill: t.mock.fn((_signal: string) => true),
		unref: t.mock.fn(),
	});
	t.mock.method(childProcess, "spawn", () => child);
	const work = t.mock.fn(async () => true);
	const rejected = assert.rejects(withCacheLock(work), {
		message: "Cache lock failed.",
	});
	t.mock.timers.tick(30_000);
	await setImmediate();
	assert.equal(child.stdin.writableEnded, true);
	t.mock.timers.tick(2_000);
	await rejected;
	assert.equal(work.mock.callCount(), 0);
	assert.deepEqual(child.kill.mock.calls[0].arguments, ["SIGKILL"]);
});

function mockOwner(t: TestContext) {
	const child = Object.assign(new EventEmitter(), {
		stdin: new PassThrough(),
		stdout: new PassThrough(),
	});
	const writes: string[] = [];
	child.stdin.on("data", (chunk) => writes.push(chunk.toString()));
	child.stdin.once("finish", () => child.emit("close", 0));
	const spawn = t.mock.method(childProcess, "spawn", () => child);
	queueMicrotask(() => {
		child.stdout.write("rea");
		child.stdout.write("dy\n");
	});
	return { child, writes, spawn };
}

test("mutations use the lock owner's stdin and wait for each acknowledgment", async (t) => {
	const { child, writes, spawn } = mockOwner(t);
	const done = withCacheLock(async (mutate) => {
		await Promise.all([mutate("save-access", "a\nb"), mutate("remove")]);
	});
	await setImmediate();
	assert.deepEqual(writes, ['{"operation":"save-access","input":"a\\nb"}\n']);
	child.stdout.write("o");
	await setImmediate();
	assert.equal(writes.length, 1);
	child.stdout.write("k\n");
	await setImmediate();
	assert.equal(writes[1], '{"operation":"remove","input":""}\n');
	child.stdout.write("ok\n");
	await done;
	assert.equal(spawn.mock.callCount(), 1);
	const [file, args, options] = spawn.mock.calls[0].arguments;
	assert.equal(file, "/usr/bin/swift");
	assert.ok(args);
	assert.match(args[0], /\/scripts\/keychain\.swift$/);
	assert.equal(args[1], "lock");
	assert.deepEqual(options, {
		env: { PATH: "/usr/bin:/bin" },
		stdio: ["pipe", "pipe", "ignore"],
	});
});

test("owner death during refresh blocks the late save", async (t) => {
	const { child, writes } = mockOwner(t);
	const refresh = Promise.withResolvers<void>();
	const finished = Promise.withResolvers<void>();
	const rejected = assert.rejects(
		withCacheLock(async (mutate) => {
			await refresh.promise;
			await assert.rejects(mutate("save-access", "fixture"), {
				message: "Cache lock failed.",
			});
			finished.resolve();
		}),
		{ message: "Cache lock failed." },
	);
	await setImmediate();
	child.emit("exit", null, "SIGKILL");
	child.emit("close", null, "SIGKILL");
	await rejected;
	refresh.resolve();
	await finished.promise;
	assert.deepEqual(writes, []);
});

test("owner death rejects a pending save and prevents queued writes", async (t) => {
	const { child, writes } = mockOwner(t);
	const rejected = assert.rejects(
		withCacheLock(async (mutate) => {
			await Promise.all([mutate("save", "fixture"), mutate("remove-access")]);
		}),
		{ message: "Cache lock failed." },
	);
	await setImmediate();
	assert.equal(writes.length, 1);
	child.emit("close", 1);
	await rejected;
	assert.equal(writes.length, 1);
});

test("a missing mutation acknowledgment times out", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const { writes } = mockOwner(t);
	const rejected = assert.rejects(
		withCacheLock(async (mutate) => {
			await mutate("remove-access");
		}),
		{ message: "Cache lock failed." },
	);
	await setImmediate();
	assert.equal(writes.length, 1);
	t.mock.timers.tick(15_000);
	await rejected;
});
