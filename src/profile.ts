import { z } from "zod/v4";
import { AccessCache, keychainStore } from "./access-cache.js";
import { discoverAccount } from "./account.js";
import type { Connection } from "./config.js";
import type { Request } from "./core.js";
import { decodeGrant } from "./grant.js";
import { createRequest } from "./transport.js";

const address = z.email().max(254);
const profileSchema = z.strictObject({
	primary: address,
	aliases: z.array(address).default([]),
	shared: z
		.record(z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/), address)
		.default({}),
});
export type Profile = z.infer<typeof profileSchema>;

export function readProfile(env: NodeJS.ProcessEnv): Profile {
	const raw = env.AI_MCP_ZOHO_PROFILE;
	if (!raw) throw new Error("Missing AI_MCP_ZOHO_PROFILE");
	try {
		const input = JSON.parse(raw);
		const profile = profileSchema.parse(input);
		const { primary, aliases, shared } = profile;
		// Valid names and addresses contain no colons. Extra separators indicate
		// duplicate JSON keys or keys discarded during parsing.
		if (
			raw.split(":").length - 1 !==
			Object.keys(input).length + Object.keys(shared).length
		)
			throw new Error("Duplicate profile key");
		for (const values of [
			["personal", ...Object.keys(shared)],
			[primary, ...aliases, ...Object.values(shared)],
		]) {
			if (
				new Set(values.map((value) => value.toLowerCase())).size !==
				values.length
			)
				throw new Error("Duplicate profile entry");
		}
		return profile;
	} catch {
		throw new Error("Invalid AI_MCP_ZOHO_PROFILE");
	}
}

export function credentials(env: NodeJS.ProcessEnv) {
	const clientId = env.AI_MCP_ZOHO_CLIENT_ID?.trim();
	const clientSecret = env.AI_MCP_ZOHO_CLIENT_SECRET?.trim();
	if (!clientId || !clientSecret)
		throw new Error("Missing Zoho OAuth client settings");
	return { clientId, clientSecret };
}

export async function organization(
	request: Request,
	profile: Profile,
): Promise<Connection[]> {
	const { id, addresses } = await discoverAccount(request, profile);
	const [from, ...aliases] = addresses;
	const entries: Connection[] = [
		{
			request,
			mailbox: {
				kind: "personal",
				name: "personal",
				from,
				aliases,
				id,
				writable: false,
			},
		},
	];
	for (const [name, id] of Object.entries(profile.shared)) {
		entries.push({
			request,
			mailbox: { kind: "shared", name, id, writable: false },
		});
	}
	return entries;
}

export async function euConnections(
	env: NodeJS.ProcessEnv,
	store = keychainStore,
) {
	const client = credentials(env);
	const profile = readProfile(env);
	const stored = await store.readToken();
	const { mode, refreshToken, writable } = decodeGrant(stored, profile);
	const tokenCache = new AccessCache({
		clientId: client.clientId,
		refreshToken: stored,
		store,
	});
	const request = createRequest({
		...client,
		dc: "eu",
		refreshToken,
		tokenCache,
	});
	const entries = await organization(request, profile);
	// A cached access token must not outlive a logout or a replacement login.
	const authorized: Request = async (options) => {
		if ((await store.readToken()) !== stored)
			throw new Error("Zoho login changed");
		return request(options);
	};
	return entries.map(({ mailbox }) => {
		mailbox.writable = writable.includes(mailbox.name);
		if (mailbox.kind === "personal")
			mailbox.signatures = mode === "manage-signatures" ? "write" : "read";
		return { mailbox, request: authorized };
	});
}
