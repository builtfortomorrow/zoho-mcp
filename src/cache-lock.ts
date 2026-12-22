import childProcess from "node:child_process";
import { fileURLToPath } from "node:url";

const helper = fileURLToPath(
	new URL(
		import.meta.dirname.endsWith("/dist/src")
			? "../../scripts/keychain.swift"
			: "../scripts/keychain.swift",
		import.meta.url,
	),
);
const acquisitionMs = 30_000;
const mutationMs = 15_000;
const cleanupMs = 2_000;

export type Mutate = (
	operation: "save" | "remove" | "save-access" | "remove-access",
	input?: string,
) => Promise<void>;

function lockError() {
	return new Error("Cache lock failed.");
}

function startLock() {
	try {
		return childProcess.spawn("/usr/bin/swift", [helper, "lock"], {
			env: { PATH: "/usr/bin:/bin" },
			stdio: ["pipe", "pipe", "ignore"],
		});
	} catch {
		throw lockError();
	}
}

class LockSession {
	private readonly child = startLock();
	private readonly closed = Promise.withResolvers<boolean>();
	private readonly lost = Promise.withResolvers<never>();
	private releasing = false;
	private failed = false;
	private pending?: { remaining: string; resolve: () => void };
	private timeout?: NodeJS.Timeout;
	private queue = Promise.resolve();

	private fail = () => {
		this.failed = true;
		clearTimeout(this.timeout);
		this.lost.reject(lockError());
	};

	constructor() {
		const { stdin, stdout } = this.child;
		this.child.on("error", this.fail);
		stdin.on("error", this.fail);
		stdout.on("error", this.fail);
		stdout.setEncoding("utf8");
		stdout.on("data", (chunk: string) => {
			const reply = this.pending;
			if (!reply?.remaining.startsWith(chunk)) return this.fail();
			reply.remaining = reply.remaining.slice(chunk.length);
			if (!reply.remaining) {
				clearTimeout(this.timeout);
				this.pending = undefined;
				reply.resolve();
			}
		});
		const checkOwner = () => {
			if (!this.releasing) this.fail();
		};
		stdout.once("end", checkOwner);
		this.child.once("exit", checkOwner);
		this.child.once("close", (code) => {
			checkOwner();
			this.closed.resolve(code === 0);
		});
	}

	private expect(remaining: string, ms: number) {
		const { promise, resolve } = Promise.withResolvers<void>();
		this.pending = { remaining, resolve };
		this.timeout = setTimeout(this.fail, ms);
		return Promise.race([promise, this.lost.promise]);
	}

	private checkActive() {
		if (this.failed || this.releasing) throw lockError();
	}

	// Only the process holding flock can commit a mutation. A refresh may
	// outlive its owner, so check again immediately before every write.
	private mutate: Mutate = (operation, input = "") => {
		this.queue = this.queue.then(async () => {
			this.checkActive();
			const reply = this.expect("ok\n", mutationMs);
			try {
				this.child.stdin.write(`${JSON.stringify({ operation, input })}\n`);
			} catch {
				this.fail();
			}
			await reply;
		});
		// Also observe a queued write if work throws before awaiting it.
		void this.queue.catch(this.fail);
		return this.queue;
	};

	async run<T>(work: (mutate: Mutate) => Promise<T>) {
		await this.expect("ready\n", acquisitionMs);
		this.checkActive();
		const result = await Promise.race([work(this.mutate), this.lost.promise]);
		await this.queue;
		this.checkActive();
		return result;
	}

	async release() {
		this.releasing = true;
		if (this.pending) this.fail();
		this.child.stdin.end();
		const cleanup = setTimeout(() => {
			this.child.kill("SIGKILL");
			this.child.stdin.destroy();
			this.child.stdout.destroy();
			this.child.unref();
			this.closed.resolve(false);
		}, cleanupMs);
		const clean = await this.closed.promise;
		clearTimeout(cleanup);
		return clean && !this.failed;
	}
}

export async function withCacheLock<T>(
	work: (mutate: Mutate) => Promise<T>,
): Promise<T> {
	const session = new LockSession();
	let result: T;
	let released: boolean;
	try {
		result = await session.run(work);
	} finally {
		released = await session.release();
	}
	if (!released) throw lockError();
	return result;
}
