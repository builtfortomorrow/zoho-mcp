import { withCacheLock } from "./cache-lock.js";
import { encodeGrant, loginMode } from "./grant.js";
import { authorize } from "./oauth.js";
import { credentials, organization, readProfile } from "./profile.js";
import { createRequest } from "./transport.js";

const command = process.argv[2];
try {
	if (command === "logout") {
		await withCacheLock((mutate) => mutate("remove"));
		console.log(
			"Local login removed. Disconnect running MCP sessions. This does not revoke authorization at Zoho.",
		);
	} else if (command === "login") {
		const client = credentials(process.env);
		const profile = readProfile(process.env);
		const selection = loginMode(process.argv.slice(3), profile);
		const refreshToken = await authorize(client, selection);
		const grant = encodeGrant(selection, refreshToken, profile);
		// Check identity before persisting a grant from a possibly unrelated browser session.
		await organization(
			createRequest({ ...client, dc: "eu", refreshToken }),
			profile,
		);
		await withCacheLock((mutate) => mutate("save", grant));
		console.log(
			`Zoho EU login saved in Keychain (${selection.mode}; writable: ${selection.writable.join(", ") || "none"}). Shared mailbox access has not been tested.`,
		);
	} else {
		throw new Error("Unexpected command");
	}
} catch {
	console.error(
		command === "logout"
			? "Cannot remove Zoho login from Keychain."
			: "Zoho login failed. Check AI_MCP_ZOHO_PROFILE, mailbox selection, OAuth settings, browser account, consent and Keychain access.",
	);
	process.exitCode = 1;
}
