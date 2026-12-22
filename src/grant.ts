import { z } from "zod/v4";
import type { Profile } from "./profile.js";

const access = z.strictObject({
	mode: z.enum(["read", "manage", "manage-signatures"]),
	writable: z.array(z.string()),
});
const grant = access.extend({
	profile: z.string(),
	refreshToken: z
		.string()
		.min(1)
		.regex(/^[^\s\p{Cc}\p{Cs}]+$/u),
});
type Access = z.infer<typeof access>;

function validate<T extends Access>(value: T, profile: Profile) {
	const { mode, writable } = value;
	if (
		(mode === "read") !== (writable.length === 0) ||
		new Set(writable).size !== writable.length ||
		writable.some(
			(name) => name !== "personal" && !Object.hasOwn(profile.shared, name),
		) ||
		(mode === "manage-signatures" && !writable.includes("personal"))
	)
		throw new Error("Invalid writable mailbox selection");
	return value;
}

export function loginMode(args: string[], profile?: Profile): Access {
	if (!args.length) return { mode: "read", writable: [] };
	const [flag, ...writable] = args;
	if (!profile || (flag !== "--manage" && flag !== "--manage-signatures"))
		throw new Error("Invalid login options");
	return validate(access.parse({ mode: flag.slice(2), writable }), profile);
}

export function scopes({ mode, writable }: Access) {
	const rights = [
		"accounts.READ",
		"messages.READ",
		"folders.READ",
		"tags.READ",
	];
	if (mode !== "read") rights.push("messages.CREATE", "messages.UPDATE");
	if (writable.includes("personal"))
		rights.push(
			"folders.CREATE",
			"folders.UPDATE",
			"tags.CREATE",
			"tags.UPDATE",
		);
	if (mode === "manage-signatures")
		rights.push("accounts.CREATE", "accounts.UPDATE");
	return rights.map((s) => `ZohoMail.${s}`).join(",");
}

// Keep permissions and credentials in the same atomic Keychain item.
export function encodeGrant(
	selection: Access,
	refreshToken: string,
	profile: Profile,
) {
	return JSON.stringify(
		validate(
			grant.parse({
				...selection,
				refreshToken,
				profile: JSON.stringify(profile),
			}),
			profile,
		),
	);
}

export function decodeGrant(
	stored: string,
	profile: Profile,
): z.infer<typeof grant> {
	try {
		const parsed = grant.parse(JSON.parse(stored));
		if (parsed.profile === JSON.stringify(profile))
			return validate(parsed, profile);
	} catch {
		// Never expose Keychain data through JSON or schema errors.
	}
	throw new Error("Invalid or changed Zoho profile grant. Log in again.");
}
