import childProcess from "node:child_process";
import { fileURLToPath } from "node:url";

// The compiler emits dist/src; the Swift source stays in scripts.
const helper = fileURLToPath(
	new URL(
		import.meta.dirname.endsWith("/dist/src")
			? "../../scripts/keychain.swift"
			: "../scripts/keychain.swift",
		import.meta.url,
	),
);

const readTimeoutMs = 15_000;

function runHelper(operation: "read" | "read-access") {
	return new Promise<string | undefined>((resolve, reject) => {
		const fail = () => reject(new Error(`Keychain ${operation} failed.`));
		try {
			const child = childProcess.spawn("/usr/bin/swift", [helper, operation], {
				env: { PATH: "/usr/bin:/bin" },
				stdio: ["ignore", "pipe", "ignore"],
			});
			const timer = setTimeout(() => {
				fail();
				child.kill("SIGKILL");
				child.stdout.destroy();
			}, readTimeoutMs);
			child.on("error", fail);
			child.stdout.on("error", fail);

			let output = "";
			child.stdout.setEncoding("utf8");
			child.stdout.on("data", (chunk: string) => {
				output += chunk;
			});
			child.once("close", (code) => {
				clearTimeout(timer);
				if (code === 44) {
					resolve(undefined);
				} else if (code !== 0) {
					fail();
				} else {
					resolve(output);
				}
			});
		} catch {
			fail();
		}
	});
}

function validateToken(token: string) {
	if (typeof token !== "string" || !token || /[\s\p{Cc}\p{Cs}]/u.test(token)) {
		throw new Error("Invalid Zoho EU token.");
	}
}

export async function readToken(): Promise<string> {
	const token = await runHelper("read");
	if (token === undefined) {
		throw new Error("Zoho EU token not found in Keychain.");
	}
	validateToken(token);
	return token;
}

export function readAccess(): Promise<string | undefined> {
	return runHelper("read-access");
}
