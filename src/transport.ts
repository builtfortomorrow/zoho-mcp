import {
	accessToken,
	oauthToken,
	parseOAuthResponse,
	type Token,
} from "./access-token.js";
import type { Request } from "./core.js";

const maxBytes = 5 * 1024 * 1024;

export type { Token } from "./access-token.js";

export interface TokenCache {
	get(refresh: () => Promise<Token>): Promise<Token>;
	/** Remove the entry only if its current value still matches. */
	invalidate(value: string): Promise<void>;
}

export class TransportError extends Error {
	readonly source: "oauth" | "mail";
	readonly status?: number;

	constructor({
		message,
		source = "mail",
		status,
	}: {
		message: string;
		source?: "oauth" | "mail";
		status?: number;
	}) {
		super(message);
		this.source = source;
		this.status = status;
	}
}

export class OAuthRateLimitError extends TransportError {
	constructor() {
		super({
			message: "Zoho OAuth rate limit exceeded (HTTP 400)",
			source: "oauth",
			status: 400,
		});
		this.name = "OAuthRateLimitError";
	}
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function discard(response: Response) {
	void response.body?.cancel().catch(() => {});
}

async function readBytes(response: Response): Promise<Buffer> {
	if (Number(response.headers.get("content-length")) > maxBytes) {
		discard(response);
		throw new TransportError({ message: "Zoho response exceeds 5 MiB" });
	}
	if (!response.body) return Buffer.alloc(0);

	// Count decoded bytes even for compressed or chunked responses.
	const reader = response.body.getReader();
	const chunks: Uint8Array[] = [];
	let size = 0;
	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) return Buffer.concat(chunks, size);
			size += value.byteLength;
			if (size > maxBytes) {
				void reader.cancel().catch(() => {});
				throw new TransportError({ message: "Zoho response exceeds 5 MiB" });
			}
			chunks.push(value);
		}
	} finally {
		reader.releaseLock();
	}
}

function parseJson(bytes: Buffer): unknown {
	try {
		const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
		return JSON.parse(
			text,
			(_key: string, value: unknown, context?: { source?: string }) => {
				// Node 24 exposes the original literal before IEEE-754 rounding.
				if (
					typeof value === "number" &&
					!Number.isSafeInteger(value) &&
					context?.source &&
					/^-?\d+$/.test(context.source)
				) {
					return context.source;
				}
				return value;
			},
		);
	} catch {
		throw new TransportError({ message: "Invalid Zoho JSON response" });
	}
}

function unwrap(result: unknown): unknown {
	if (!isRecord(result)) return result;
	const status = result.status;
	if (
		result.error ||
		(typeof status === "string" &&
			/^(error|failure|failed)$/i.test(status.trim())) ||
		(isRecord(status) &&
			"code" in status &&
			!/^2\d\d$/.test(String(status.code)))
	) {
		const code = isRecord(status) ? status.code : undefined;
		throw new TransportError({
			message: "Zoho Mail rejected the request",
			status:
				typeof code === "number" || typeof code === "string"
					? Number(code)
					: undefined,
		});
	}
	return "data" in result ? result.data : result;
}

async function isOAuthRateLimit(response: Response): Promise<boolean> {
	try {
		const data = parseJson(await readBytes(response));
		return (
			isRecord(data) &&
			typeof data.error_description === "string" &&
			/too\s+many|limit/i.test(data.error_description)
		);
	} catch {
		return false;
	}
}

export function createRequest(options: {
	dc: string;
	clientId: string;
	clientSecret: string;
	refreshToken: string;
	fetcher?: typeof fetch;
	tokenCache?: TokenCache;
}): Request {
	const {
		dc,
		clientId,
		clientSecret,
		refreshToken,
		fetcher = fetch,
		tokenCache,
	} = options;
	if (dc !== "eu" && dc !== "com") {
		throw new TransportError({ message: "Unsupported Zoho data center" });
	}
	let cached: Token | undefined;
	let refreshing: Promise<Token> | undefined;
	let invalidating: Promise<void> | undefined;

	async function send(url: string, init: RequestInit) {
		return fetcher(url, {
			...init,
			redirect: "error",
			signal: AbortSignal.timeout(30_000),
		});
	}

	async function refresh(): Promise<Token> {
		try {
			return await requestToken();
		} catch (error) {
			if (error instanceof TransportError && error.source === "oauth")
				throw error;
			throw new TransportError({
				message: "Zoho OAuth refresh failed",
				source: "oauth",
			});
		}
	}

	async function requestToken(): Promise<Token> {
		const started = Date.now();
		const response = await send(`https://accounts.zoho.${dc}/oauth/v2/token`, {
			method: "POST",
			body: new URLSearchParams({
				grant_type: "refresh_token",
				client_id: clientId,
				client_secret: clientSecret,
				refresh_token: refreshToken,
			}),
		});
		if (!response.ok) {
			if (response.status === 400) {
				if (await isOAuthRateLimit(response)) {
					throw new OAuthRateLimitError();
				}
			} else {
				discard(response);
			}
			throw new TransportError({
				message: `Zoho OAuth failed (HTTP ${response.status})`,
				source: "oauth",
				status: response.status,
			});
		}
		const bytes = await readBytes(response);
		const data = parseOAuthResponse(
			new TextDecoder("utf-8", { fatal: true }).decode(bytes),
		);
		const token =
			isRecord(data) &&
			!("error" in data) &&
			oauthToken(data.access_token, data.expires_in, started);
		if (!token) {
			throw new TransportError({
				message: "Zoho OAuth refresh failed",
				source: "oauth",
			});
		}
		return token;
	}

	async function loadToken() {
		const token = await (tokenCache ? tokenCache.get(refresh) : refresh());
		// The token may have expired while waiting for the cache write.
		cached = accessToken(token.value, token.expiresAt);
		if (!cached)
			throw new TransportError({
				message: "Invalid Zoho access token",
				source: "oauth",
			});
		return cached;
	}

	async function getToken() {
		if (invalidating) await invalidating;
		if (cached && Date.now() < cached.expiresAt) return cached;
		refreshing ??= loadToken().finally(() => {
			refreshing = undefined;
		});
		return refreshing;
	}

	function invalidate(token: Token) {
		// Late 401s join pending invalidation or leave the replacement alone.
		if (cached !== token) return invalidating;
		cached = undefined;
		invalidating = tokenCache?.invalidate(token.value).finally(() => {
			invalidating = undefined;
		});
		return invalidating;
	}

	return async ({ path, method = "GET", query, body, binary }) => {
		try {
			const url = new URL(`https://mail.zoho.${dc}${path}`);
			if (!path.startsWith("/api/") || !url.pathname.startsWith("/api/")) {
				throw new TransportError({ message: "Invalid Zoho Mail API path" });
			}
			for (const [key, value] of Object.entries(query ?? {})) {
				url.searchParams.set(key, value);
			}
			const payload = body === undefined ? undefined : JSON.stringify(body);
			for (let attempt = 0; ; attempt++) {
				const token = await getToken();
				const response = await send(url.href, {
					method,
					headers: {
						Authorization: `Zoho-oauthtoken ${token.value}`,
						...(!binary && { Accept: "application/json" }),
						...(payload !== undefined && {
							"Content-Type": "application/json",
						}),
					},
					body: payload,
				});
				if (!response.ok) {
					discard(response);
					if (response.status === 401) {
						await invalidate(token);
						if (method === "GET" && attempt === 0) continue;
					}
					throw new TransportError({
						message: `Zoho Mail failed (HTTP ${response.status})`,
						status: response.status,
					});
				}
				const bytes = await readBytes(response);
				if (binary) {
					// Zoho can return a JSON error instead of an image, even with HTTP 200.
					// Ordinary file attachments may themselves contain that exact JSON.
					if (
						url.pathname.endsWith("/inline") &&
						(/^application\/(?:[\w.-]+\+)?json\b/i.test(
							response.headers.get("content-type") ?? "",
						) ||
							[0x7b, 0x5b].includes(bytes.find((byte) => byte > 32) ?? 0))
					) {
						throw new TransportError({
							message: "Zoho Mail rejected the request",
						});
					}
					return bytes.toString("base64");
				}
				if (response.status === 204) return null;
				return unwrap(parseJson(bytes));
			}
		} catch (error) {
			if (error instanceof TransportError) throw error;
			// Fetch and stream errors may include URLs, headers or message content.
			throw new TransportError({ message: "Zoho request failed" });
		}
	};
}
