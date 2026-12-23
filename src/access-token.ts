import { parseStrictJson } from "./strict-json.js";

export function parseOAuthResponse(raw: string) {
	return parseStrictJson(raw, (key, value, context) => {
		// Check the original literal before a fractional lifetime can round to an integer.
		if (key === "expires_in" && typeof value === "number")
			return context?.source;
		return value;
	});
}

export type Token = { value: string; expiresAt: number };

export function validTokenValue(value: unknown): value is string {
	return typeof value === "string" && /^[\x21-\x7e]+$/.test(value);
}

export function accessToken(
	value: unknown,
	expiresAt: unknown,
): Token | undefined {
	const now = Date.now();
	if (
		validTokenValue(value) &&
		typeof expiresAt === "number" &&
		Number.isSafeInteger(expiresAt) &&
		expiresAt > now &&
		expiresAt <= now + 3_600_000
	)
		return { value, expiresAt };
}

export function oauthToken(value: unknown, lifetime: unknown, started: number) {
	const seconds =
		typeof lifetime === "string" && /^[1-9]\d*$/.test(lifetime)
			? Number(lifetime)
			: lifetime;
	if (
		typeof seconds !== "number" ||
		!Number.isSafeInteger(seconds) ||
		seconds <= 0
	)
		return;
	const capped = Math.min(seconds, 3600);
	return accessToken(
		value,
		started + capped * 1000 - Math.min(60_000, capped * 100),
	);
}
