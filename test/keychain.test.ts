import assert from "node:assert/strict";
import childProcess from "node:child_process";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import test, { type TestContext } from "node:test";
import { readAccess, readToken } from "../src/keychain.js";

const fixture = "fixture+abc/123=";

function mockHelper(t: TestContext, output = "", code: number | null = 0) {
	const calls: {
		file: string;
		args: string[];
		options: unknown;
	}[] = [];
	t.mock.method(
		childProcess,
		"spawn",
		(file: string, args: string[], options: unknown) => {
			calls.push({ file, args, options });
			const stdout = new PassThrough();
			const child = Object.assign(new EventEmitter(), { stdout });
			stdout.on("end", () => child.emit("close", code));
			stdout.write(output.slice(0, 3));
			stdout.end(output.slice(3));
			return child;
		},
	);
	return calls;
}

test("standalone reads use only stdout", async (t) => {
	const calls = mockHelper(t, fixture);
	assert.equal(await readToken(), fixture);
	assert.equal(await readAccess(), fixture);
	assert.deepEqual(
		calls.map(({ args }) => args[1]),
		["read", "read-access"],
	);
	for (const { file, args, options } of calls) {
		assert.equal(file, "/usr/bin/swift");
		assert.equal(args.length, 2);
		assert.match(args[0] ?? "", /\/scripts\/keychain\.swift$/);
		assert.ok(!args.join("").includes(fixture));
		assert.deepEqual(options, {
			env: { PATH: "/usr/bin:/bin" },
			stdio: ["ignore", "pipe", "ignore"],
		});
	}
});

test("access reads preserve raw JSON", async (t) => {
	const data = `${JSON.stringify({ token: fixture }, null, 2)}\n`;
	mockHelper(t, data);
	assert.equal(await readAccess(), data);
});

test("only access reads treat a missing item as a cache miss", async (t) => {
	mockHelper(t, fixture, 44);
	assert.equal(await readAccess(), undefined);
	await assert.rejects(readToken(), /not found/);
});

for (const token of ["", " ", "a\nb", "a\0b"]) {
	test(`invalid refresh output ${JSON.stringify(token)} is rejected`, async (t) => {
		mockHelper(t, token);
		await assert.rejects(readToken(), /Invalid/);
	});
}

test("a hung helper is killed and reads reject without waiting for close", async (t) => {
	t.mock.timers.enable({ apis: ["setTimeout"] });
	const signals: string[] = [];
	t.mock.method(childProcess, "spawn", () =>
		Object.assign(new EventEmitter(), {
			stdout: new PassThrough(),
			kill: (signal: string) => signals.push(signal),
		}),
	);
	const token = assert.rejects(readToken(), /Keychain read failed/);
	const access = assert.rejects(readAccess(), /Keychain read-access failed/);
	t.mock.timers.tick(15_000);
	assert.deepEqual(signals, ["SIGKILL", "SIGKILL"]);
	await Promise.all([token, access]);
});

test("failed operations discard helper output", async (t) => {
	mockHelper(t, fixture, 1);
	await assert.rejects(readToken(), { message: "Keychain read failed." });
	await assert.rejects(readAccess(), {
		message: "Keychain read-access failed.",
	});
});

test("spawn errors are sanitized", async (t) => {
	t.mock.method(childProcess, "spawn", () => {
		throw new Error(fixture);
	});
	await assert.rejects(readToken(), {
		message: "Keychain read failed.",
	});
});
