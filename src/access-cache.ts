import { createHash } from "node:crypto";
import { accessToken } from "./access-token.js";
import { withCacheLock } from "./cache-lock.js";
import { readAccess, readToken } from "./keychain.js";
import type { Token, TokenCache } from "./transport.js";

export const keychainStore = {
	lock: withCacheLock,
	readToken,
	readAccess,
};

function decode(raw: string, grant: string): Token | undefined {
	try {
		const item = JSON.parse(raw);
		if (item?.grant === grant) return accessToken(item.value, item.expiresAt);
	} catch {
		// Treat malformed Keychain data as a miss, never log it.
	}
}

export class AccessCache implements TokenCache {
	private readonly grant: string;
	private readonly store: typeof keychainStore;
	private readonly refreshToken: string;

	constructor(options: {
		clientId: string;
		refreshToken: string;
		store: typeof keychainStore;
	}) {
		this.store = options.store;
		this.refreshToken = options.refreshToken;
		this.grant = createHash("sha256")
			.update(JSON.stringify(["eu", options.clientId, options.refreshToken]))
			.digest("hex");
	}

	private encode({ value, expiresAt }: Token) {
		return JSON.stringify({ value, expiresAt, grant: this.grant });
	}

	saveLogin(token: Token | undefined) {
		return this.store.lock(async (mutate) => {
			// Saving the encoded grant also clears the previous access entry.
			await mutate("save", this.refreshToken);
			if (token && accessToken(token.value, token.expiresAt))
				await mutate("save-access", this.encode(token));
		});
	}

	get(refresh: () => Promise<Token>) {
		return this.store.lock(async (mutate) => {
			// Login and logout take the same lock. Never repopulate a retired grant.
			if ((await this.store.readToken()) !== this.refreshToken)
				throw new Error("Zoho login changed");
			const raw = await this.store.readAccess();
			if (raw !== undefined) {
				const cached = decode(raw, this.grant);
				if (cached) return cached;
				await mutate("remove-access");
			}
			const fresh = await refresh();
			const token = accessToken(fresh.value, fresh.expiresAt);
			if (!token) throw new Error("Invalid Zoho access token");
			await mutate("save-access", this.encode(token));
			return token;
		});
	}

	invalidate(value: string) {
		return this.store.lock(async (mutate) => {
			const raw = await this.store.readAccess();
			if (raw && decode(raw, this.grant)?.value === value)
				await mutate("remove-access");
		});
	}
}
