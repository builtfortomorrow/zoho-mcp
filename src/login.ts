import { AccessCache, keychainStore } from "./access-cache.js";
import { accessToken, type Token } from "./access-token.js";
import { encodeGrant, type loginMode } from "./grant.js";
import { organization, type Profile } from "./profile.js";
import { createRequest, type TokenCache } from "./transport.js";

// Keep unverified credentials isolated from the current Keychain login.
class LoginTokens implements TokenCache {
	token?: Token;

	constructor({ token }: { token?: Token }) {
		this.token = token;
	}

	async get(refresh: () => Promise<Token>) {
		const current = this.token;
		this.token =
			(current && accessToken(current.value, current.expiresAt)) ??
			(await refresh());
		return this.token;
	}

	async invalidate(value: string) {
		if (this.token?.value === value) this.token = undefined;
	}
}

export async function saveVerifiedLogin(options: {
	client: { clientId: string; clientSecret: string };
	profile: Profile;
	selection: ReturnType<typeof loginMode>;
	refreshToken: string;
	token?: Token;
	store?: typeof keychainStore;
}) {
	const {
		client,
		profile,
		selection,
		refreshToken,
		token,
		store = keychainStore,
	} = options;
	const grant = encodeGrant(selection, refreshToken, profile);
	const tokenCache = new LoginTokens({ token });
	const request = createRequest({
		...client,
		dc: "eu",
		refreshToken,
		tokenCache,
	});
	await organization(request, profile);
	const cache = new AccessCache({
		clientId: client.clientId,
		refreshToken: grant,
		store,
	});
	await cache.saveLogin(tokenCache.token);
}
