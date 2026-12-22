import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { CallToolResultSchema } from "@modelcontextprotocol/sdk/types.js";
import type { Mailbox, Request } from "../src/core.js";
import { createServer } from "../src/server.js";

export const team: Mailbox = {
	name: "team",
	kind: "shared",
	id: "123",
	writable: true,
};
export const personal: Mailbox = {
	name: "me",
	kind: "personal",
	id: "789",
	writable: true,
	from: "me@example.org",
};

export async function harness(
	t: TestContext,
	mailboxes: Mailbox[] = [team, personal],
	respond: Request = async () => ({}),
) {
	const calls: { mailbox: string; request: Parameters<Request>[0] }[] = [];
	const server = createServer(
		mailboxes.map((mailbox) => ({
			mailbox,
			request: async (request) => {
				calls.push({ mailbox: mailbox.name, request });
				return respond(request);
			},
		})),
	);
	const client = new Client({ name: "integration-test", version: "1" });
	const [local, remote] = InMemoryTransport.createLinkedPair();
	t.after(async () => {
		await client.close();
		await server.close();
	});
	await server.connect(remote);
	await client.connect(local);

	async function call(
		name: string,
		args: Record<string, unknown>,
		expectError = false,
	) {
		const result = CallToolResultSchema.parse(
			await client.callTool({ name, arguments: args }),
		);
		assert.equal(
			result.isError ?? false,
			expectError,
			`${name}: ${JSON.stringify(result.content)}`,
		);
		assert.equal(result.content.length, 1);
		const [item] = result.content;
		assert.equal(item.type, "text");
		return item.text;
	}
	return {
		client,
		calls,
		async data(name: string, args: Record<string, unknown>): Promise<unknown> {
			return JSON.parse(await call(name, args));
		},
		error: (name: string, args: Record<string, unknown>) =>
			call(name, args, true),
	};
}
